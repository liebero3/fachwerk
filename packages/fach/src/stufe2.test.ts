import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, toCentihours, type ImportPaketV1 } from "@fachwerk/schema";
import {
  berechneUmbesetzungsVorschau,
  berechneUvFassungsDiff,
  berechneUvWorkspace,
  berechneWeg1Uebergabeliste,
  EBENE_ENTSCHEIDUNG,
  erstelleDeltaVariante,
  erstellePlanungsJahrespaar,
  erstellePlatzhalterPerson,
  erstelleUvFassung,
  erzeugeFachschaftsExcel,
  erzeugeWeg1UebergabelisteCsv,
  erzeugeWeg1UebergabelisteExcel,
  hatRueckgaengigeUvAktion,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  loeschePlatzhalterPerson,
  macheLetzteUvAktionRueckgaengig,
  pruefeFachschaftsExcel,
  sammelVorbelegungAusVorgaenger,
  setzeFachschaftsstatus,
  setzeVorbelegung,
  speichereKonfliktStatus,
  speichereUvEntscheidung,
  speichereVarianteZuteilungDelta,
  tauscheLerngruppenZuteilung,
  uebernehmeDeltaVariante,
  uebernehmeFachschaftsVorschlaege,
  uebernehmePlanungZuGueltig,
  vergleicheImportPaketMitUvPlan,
  vergleicheVarianteMitHauptplan,
} from "./index.ts";

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

function openMusterschuleInMemory() {
  const conn = openFachwerkDb(":memory:");
  importiereMusterschuleJson(conn, musterschuleRaw);
  return conn;
}

describe("@fachwerk/fach – Stufe 2 (Unterrichtsverteilung, Excel, Weg 1 & Rückkontrolle) + R1", () => {
  it("R1: prüft Basis-Version seit Anlage der Variante und verlangt Bestätigung bei zwischenzeitlicher Änderung", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-r1-"));
    const conn = openFachwerkDb(path.join(tmp, "kern.sqlite"));
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const { variante_plan_id } = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "R1 Testvariante",
        benutzer_kennung: "test@sl",
      });

      const abzug1 = ladePlanAbzugAusDb(conn.db);
      const ws1 = berechneUvWorkspace(abzug1, "2027/28-1", "2027-05-10")!;
      const zielLg = ws1.lerngruppen.find((l) => l.fach_kuerzel === "CH" && l.wirksam)!;
      const anderePerson = ws1.lehrkraefte.find(
        (p) => p.person_id !== zielLg.wirksam!.person_id && p.qualifikationen_je_fach[zielLg.fach_id],
      )!;

      speichereVarianteZuteilungDelta(conn, {
        variante_plan_id,
        lerngruppe_id: zielLg.lerngruppe_id,
        person_id: anderePerson.person_id,
        ersetzt_person_id: zielLg.wirksam!.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: zielLg.wochenstunden_ch,
        deputat_stunden_ch: zielLg.wochenstunden_ch,
        benutzer_kennung: "test@sl",
      });

      // Jetzt eine unabhängige UV-Entscheidung auf einer anderen Lerngruppe im Hauptplan treffen -> erhöht Hauptplan-Version!
      const andereLg = ws1.lerngruppen.find(
        (l) => l.lerngruppe_id !== zielLg.lerngruppe_id && l.wirksam && !l.fach_gesperrt,
      )!;
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: andereLg.lerngruppe_id,
        aktion: "setzen",
        person_id: andereLg.wirksam!.person_id,
        benutzer_kennung: "test@sl",
      });

      const vergleich = vergleicheVarianteMitHauptplan(ladePlanAbzugAusDb(conn.db), variante_plan_id)!;
      expect(vergleich.basis_geaendert_seit_erstellung).toBe(true);
      expect(vergleich.basis_aktuell_version).toBeGreaterThan(vergleich.basis_erstellt_version);

      // Ohne bestaetige_basis_aenderung muss die Übernahme mit 409 BASIS_VERSION_GEAENDERT ablehnen!
      expect(() =>
        uebernehmeDeltaVariante(conn, {
          variante_plan_id,
          backup_dir: path.join(tmp, "backups"),
          benutzer_kennung: "test@sl",
          erwartete_basis_version: vergleich.basis_aktuell_version,
        }),
      ).toThrow(/seit Anlage der Variante verändert/);

      // Mit expliziter Bestätigung gelingt die Übernahme
      const applied = uebernehmeDeltaVariante(conn, {
        variante_plan_id,
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
        erwartete_basis_version: vergleich.basis_aktuell_version,
        bestaetige_basis_aenderung: true,
      });
      expect(applied.angewandte_deltas).toBe(1);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("Bedienprobe auf der 78-Personen-Musterschule: HOF-Konflikt, offene Gruppen, Mathe-Kapazität, Live-Wirkung, 1:1-Tausch & Undo", () => {
    const conn = openMusterschuleInMemory();
    try {
      const abzug = ladePlanAbzugAusDb(conn.db);
      const ws = berechneUvWorkspace(abzug, "2027/28-1", "2027-05-15")!;

      expect(ws.ist_planung).toBe(true);
      expect(ws.tafel.klassen.length).toBeGreaterThanOrEqual(20);
      expect(ws.tafel.faecher.length).toBeGreaterThanOrEqual(8);
      expect(ws.kurse.length).toBeGreaterThan(50);
      expect(ws.lehrkraefte.length).toBeGreaterThanOrEqual(70);

      // Aufgabe 3: Freie Kapazität in Mathematik (negativer Saldo + Mathe-Qualifikation)
      const matheFach = ws.faecher.find((f) => f.kuerzel === "M")!;
      const matheFrei = ws.lehrkraefte
        .filter((lk) => lk.qualifikationen_je_fach[matheFach.fach_id] && lk.saldo_aktiv_ch < 0)
        .sort((a, b) => a.saldo_aktiv_ch - b.saldo_aktiv_ch);
      expect(matheFrei.length).toBeGreaterThan(0);

      // Aufgabe 1: HOF im Planjahr finden & Zwei-Seiten-Live-Wirkung einer Umbesetzung prüfen
      const hof = ws.lehrkraefte.find((lk) => lk.kuerzel === "HOF")!;
      expect(hof).toBeDefined();
      const hofLg = ws.lerngruppen.find((l) => l.wirksam?.person_id === hof.person_id)!;
      const empfaenger = ws.lehrkraefte.find(
        (lk) => lk.person_id !== hof.person_id && lk.qualifikationen_je_fach[hofLg.fach_id],
      )!;

      const vorschau = berechneUmbesetzungsVorschau(abzug, "2027/28-1", {
        lerngruppe_id: hofLg.lerngruppe_id,
        neue_person_id: empfaenger.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
      })!;
      expect(vorschau.abgebende_person?.kuerzel).toBe("HOF");
      expect(vorschau.abgebende_person!.saldo_nachher_ch).toBe(
        vorschau.abgebende_person!.saldo_vorher_ch - hofLg.wochenstunden_ch,
      );
      expect(vorschau.aufnehmende_person?.kuerzel).toBe(empfaenger.kuerzel);
      expect(vorschau.aufnehmende_person!.saldo_nachher_ch).toBe(
        vorschau.aufnehmende_person!.saldo_vorher_ch + hofLg.wochenstunden_ch,
      );

      // Entscheidung speichern -> Undo (Strg+Z) stellt exakten Vorzustand wieder her!
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: hofLg.lerngruppe_id,
        aktion: "setzen",
        person_id: empfaenger.person_id,
        bemerkung: "Entlastung HOF",
        benutzer_kennung: "test@sl",
      });
      expect(hatRueckgaengigeUvAktion(conn, "2027/28-1")).toBe(true);
      const wsNach = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      expect(wsNach.lerngruppen.find((l) => l.lerngruppe_id === hofLg.lerngruppe_id)?.wirksam?.person_id).toBe(
        empfaenger.person_id,
      );

      macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" });
      const wsUndo = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      expect(wsUndo.lerngruppen.find((l) => l.lerngruppe_id === hofLg.lerngruppe_id)?.wirksam?.person_id).toBe(
        hof.person_id,
      );

      // 1:1-Tausch zweier Lerngruppen & Undo
      const lgB = ws.lerngruppen.find(
        (l) => l.lerngruppe_id !== hofLg.lerngruppe_id && l.wirksam && l.wirksam.person_id !== hof.person_id,
      )!;
      const personB = lgB.wirksam!.person_id;
      tauscheLerngruppenZuteilung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_a_id: hofLg.lerngruppe_id,
        lerngruppe_b_id: lgB.lerngruppe_id,
        benutzer_kennung: "test@sl",
      });
      const wsTausch = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      expect(wsTausch.lerngruppen.find((l) => l.lerngruppe_id === hofLg.lerngruppe_id)?.wirksam?.person_id).toBe(
        personB,
      );
      expect(wsTausch.lerngruppen.find((l) => l.lerngruppe_id === lgB.lerngruppe_id)?.wirksam?.person_id).toBe(
        hof.person_id,
      );

      macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" });
      const wsTauschUndo = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      expect(wsTauschUndo.lerngruppen.find((l) => l.lerngruppe_id === hofLg.lerngruppe_id)?.wirksam?.person_id).toBe(
        hof.person_id,
      );
      expect(wsTauschUndo.lerngruppen.find((l) => l.lerngruppe_id === lgB.lerngruppe_id)?.wirksam?.person_id).toBe(
        personB,
      );

      // Aufgabe 2: Unbesetzte Lerngruppe mit Platzhalter besetzen & Blocker abbauen
      const { person_id: nnId } = erstellePlatzhalterPerson(conn, {
        plan_id: "2027/28-1",
        kuerzel: "NN-TEST",
        bezeichnung: "N. N. Teststelle",
        umfang_hj1_ch: toCentihours(25.5),
        umfang_hj2_ch: toCentihours(25.5),
        fach_ids: [matheFach.fach_id],
        benutzer_kennung: "test@sl",
      });
      const blockerVorher = ws.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE");
      if (blockerVorher.length > 0) {
        const offeneLgId = blockerVorher[0]!.lerngruppe_id!;
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-1",
          lerngruppe_id: offeneLgId,
          aktion: "setzen",
          person_id: nnId,
          benutzer_kennung: "test@sl",
        });
        // Solange zugewiesen, darf Platzhalter nicht gelöscht werden!
        expect(() =>
          loeschePlatzhalterPerson(conn, { plan_id: "2027/28-1", person_id: nnId, benutzer_kennung: "test@sl" }),
        ).toThrow(/noch Lerngruppen zugewiesen/);
        const wsOhneBlocker = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
        expect(wsOhneBlocker.konflikte.some((k) => k.code === "UNBESETZTE_LERNGRUPPE" && k.lerngruppe_id === offeneLgId)).toBe(
          false,
        );
      }

      // Halbjahreswechsel ab 1. Februar (Split-Semantik erhält 1. HJ!)
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: hofLg.lerngruppe_id,
        aktion: "setzen",
        person_id: empfaenger.person_id,
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        benutzer_kennung: "test@sl",
      });
      const wsHj1 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const wsHj2 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-2", "2027-05-15")!;
      expect(wsHj1.lerngruppen.find((l) => l.lerngruppe_id === hofLg.lerngruppe_id)?.wirksam?.person_id).toBe(
        hof.person_id,
      );
      expect(wsHj2.lerngruppen.find((l) => l.lerngruppe_id === hofLg.lerngruppe_id)?.wirksam?.person_id).toBe(
        empfaenger.person_id,
      );
    } finally {
      conn.sqlite.close();
    }
  });

  it("Schutzregeln: gültige Pläne & abgeschlossene Fächer sperren Mutationen; Konflikt-Status & Sammel-Vorbelegung", () => {
    const conn = openMusterschuleInMemory();
    try {
      const abzug = ladePlanAbzugAusDb(conn.db);
      const gueltigLg = abzug.lerngruppen.find((l) => l.plan_id === "2026/27-1")!;
      expect(() =>
        speichereUvEntscheidung(conn, {
          plan_id: "2026/27-1",
          lerngruppe_id: gueltigLg.lerngruppe_id,
          aktion: "setzen",
          person_id: "P_001",
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/Planungs-Planständen zulässig/);

      const ws = berechneUvWorkspace(abzug, "2027/28-1", "2027-05-15")!;
      const chLgMitVorg = ws.lerngruppen.find((l) => l.fach_kuerzel === "CH" && l.vorgaenger_person_id)!;
      const sammel = sammelVorbelegungAusVorgaenger(conn, {
        plan_id: "2027/28-1",
        lerngruppe_ids: [chLgMitVorg.lerngruppe_id],
        benutzer_kennung: "test@sl",
      });
      expect(sammel.vorbelegt).toBe(1);

      // Fach abschließen -> Änderung danach gesperrt (409 FACH_ABGESCHLOSSEN) -> Wieder öffnen erlaubt wieder!
      setzeFachschaftsstatus(conn, {
        plan_id: "2027/28-1",
        fach_id: chLgMitVorg.fach_id,
        status: "entschieden",
        benutzer_kennung: "test@sl",
      });
      expect(() =>
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-1",
          lerngruppe_id: chLgMitVorg.lerngruppe_id,
          aktion: "setzen",
          person_id: "P_001",
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/festgeschrieben/);

      setzeFachschaftsstatus(conn, {
        plan_id: "2027/28-1",
        fach_id: chLgMitVorg.fach_id,
        status: "eingelesen",
        benutzer_kennung: "test@sl",
      });
      const resOk = speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: chLgMitVorg.lerngruppe_id,
        aktion: "setzen",
        person_id: chLgMitVorg.vorgaenger_person_id!,
        benutzer_kennung: "test@sl",
      });
      expect(resOk.ok).toBe(true);

      // Konflikt-Status: geklaert_bleibt_so erfordert Begründung
      const ersterKonflikt = ws.konflikte[0]!;
      expect(() =>
        speichereKonfliktStatus(conn, {
          plan_id: "2027/28-1",
          konflikt_key: ersterKonflikt.konflikt_key,
          status: "geklaert_bleibt_so",
          notiz: "",
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/Begründung/);

      speichereKonfliktStatus(conn, {
        plan_id: "2027/28-1",
        konflikt_key: ersterKonflikt.konflikt_key,
        lerngruppe_id: ersterKonflikt.lerngruppe_id ?? null,
        status: "geklaert_bleibt_so",
        notiz: "Ausgleich im 2. HJ vereinbart",
        benutzer_kennung: "test@sl",
      });
      const wsGeklaert = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const gef = wsGeklaert.konflikte.find((k) => k.konflikt_key === ersterKonflikt.konflikt_key);
      expect(gef?.status).toBe("geklaert_bleibt_so");
      expect(gef?.notiz).toBe("Ausgleich im 2. HJ vereinbart");
    } finally {
      conn.sqlite.close();
    }
  });

  it("Excel-Fachschaftsvorlage (exceljs): geschützt, ohne Quer-Stunden, 100 % idempotenter Rücklauf & SL-Entscheidung geschützt", async () => {
    const conn = openMusterschuleInMemory();
    try {
      const abzug = ladePlanAbzugAusDb(conn.db);
      const ws = berechneUvWorkspace(abzug, "2027/28-1", "2027-05-15")!;
      const fachCh = ws.faecher.find((f) => f.kuerzel === "CH")!;
      const chLgs = ws.lerngruppen.filter((l) => l.fach_id === fachCh.fach_id);
      const lgVorb = chLgs[0]!;
      const lgEnts = chLgs[1]!;
      const chLehrkraefte = ws.lehrkraefte.filter((lk) => lk.qualifikationen_je_fach[fachCh.fach_id]);
      const pA = chLehrkraefte[0]!;
      const pB = chLehrkraefte[1]!;

      // Vorbelegung auf lgVorb, SL-Entscheidung auf lgEnts setzen
      setzeVorbelegung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgVorb.lerngruppe_id,
        person_id: pA.person_id,
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgEnts.lerngruppe_id,
        aktion: "setzen",
        person_id: pA.person_id,
        benutzer_kennung: "test@sl",
      });

      const abzugVorExcel = ladePlanAbzugAusDb(conn.db);
      const { buffer, filename, lerngruppen_anzahl } = await erzeugeFachschaftsExcel(
        abzugVorExcel,
        "2027/28-1",
        fachCh.fach_id,
      );
      expect(filename).toContain("CH.xlsx");
      expect(lerngruppen_anzahl).toBe(chLgs.length);

      // Excel öffnen, simulieren dass Fachschaft für lgVorb abweichend pB + Bemerkung und für lgEnts pB einträgt
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheet = wb.getWorksheet("Fachschaftsvorschlag")!;
      const lkSheet = wb.getWorksheet("Fach-Kollegium (Info)")!;

      // Fach-Kollegium-Blatt darf KEINE Gesamtstunden / Quer-Fächer-Spalten enthalten!
      const lkHeader = lkSheet.getRow(1).values as string[];
      expect(lkHeader.join("|")).not.toContain("Saldo");
      expect(lkHeader.join("|")).not.toContain("Soll");

      sheet.eachRow((row, idx) => {
        if (idx < 5) return;
        const id = String(row.getCell(10).value ?? "");
        if (id === lgVorb.lerngruppe_id) {
          row.getCell(8).value = pB.kuerzel;
          row.getCell(9).value = "Fachschaft wünscht Wechsel";
        } else if (id === lgEnts.lerngruppe_id) {
          row.getCell(8).value = pB.kuerzel;
        }
      });
      const editedBuf = Buffer.from(await wb.xlsx.writeBuffer());

      const pruefung1 = await pruefeFachschaftsExcel(abzugVorExcel, "2027/28-1", editedBuf, fachCh.fach_id);
      expect(pruefung1.fehler_anzahl).toBe(0);
      expect(pruefung1.abweichung_vorbelegung_anzahl).toBeGreaterThanOrEqual(1);
      expect(pruefung1.entscheidung_geschuetzt_anzahl).toBeGreaterThanOrEqual(1);

      const commit1 = uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: fachCh.fach_id,
        quelle_formular: "Excel-Test",
        eintraege: pruefung1.zeilen.map((z) => ({
          lerngruppe_id: z.lerngruppe_id,
          person_id: z.aufgeloest_person_id,
          bemerkung: z.bemerkung,
        })),
        benutzer_kennung: "test@sl",
      });
      expect(commit1.neu_oder_geaendert).toBeGreaterThanOrEqual(2);
      expect(commit1.geschuetzte_entscheidungen).toBeGreaterThanOrEqual(1);

      // SL-Entscheidung auf lgEnts blieb durch Ebenen-Überlagerung UNVERÄNDERT bei pA!
      const wsDanach = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      expect(wsDanach.lerngruppen.find((l) => l.lerngruppe_id === lgEnts.lerngruppe_id)?.wirksam?.person_id).toBe(
        pA.person_id,
      );
      expect(wsDanach.lerngruppen.find((l) => l.lerngruppe_id === lgEnts.lerngruppe_id)?.wirksam_ebene).toBe(
        EBENE_ENTSCHEIDUNG,
      );

      // IDEMPOTENZ-BEWEIS: Zweites Einlesen derselben Excel-Datei ändert 0 Zeilen!
      const pruefung2 = await pruefeFachschaftsExcel(ladePlanAbzugAusDb(conn.db), "2027/28-1", editedBuf, fachCh.fach_id);
      expect(pruefung2.neu_oder_geaendert_anzahl).toBe(0);
      const commit2 = uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: fachCh.fach_id,
        quelle_formular: "Excel-Test",
        eintraege: pruefung2.zeilen.map((z) => ({
          lerngruppe_id: z.lerngruppe_id,
          person_id: z.aufgeloest_person_id,
          bemerkung: z.bemerkung,
        })),
        benutzer_kennung: "test@sl",
      });
      expect(commit2.neu_oder_geaendert).toBe(0);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Schritt 6: UV-Fassung + Änderungsliste, Weg-1-Übergabeliste (Excel & CSV), Rückkontrolle erkennt vergessene Änderung & Übergang Planung -> gültig", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-stufe2-s6-"));
    const conn = openFachwerkDb(path.join(tmp, "kern.sqlite"));
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // Neues Planungsjahr 2028/29 testen
      const neuJahr = erstellePlanungsJahrespaar(conn, {
        quell_plan_id: "2026/27-1",
        ziel_schuljahr: "2028/29",
        benutzer_kennung: "test@sl",
      });
      expect(neuJahr.plan_hj1_id).toBe("2028/29-1");
      expect(neuJahr.lerngruppen_erstellt).toBeGreaterThan(100);

      // UV-Fassung 1 auf 2027/28-1 festhalten (inkl. VACUUM INTO Vorab-Backup)
      const fassung = erstelleUvFassung(conn, {
        plan_id: "2027/28-1",
        bezeichnung: "Fassung 1 vom 20.06.",
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
      });
      expect(fassung.backup_datei).toMatch(/^vor-uv-fassung-.*\.sqlite$/);

      // Eine Nachbesserung vornehmen -> Fassungs-Diff muss exakt diese 1 Änderung ausweisen!
      const wsVor = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-06-20")!;
      const testLg = wsVor.lerngruppen.find((l) => l.ist_klassenverband && l.wirksam)!;
      const neuLk = wsVor.lehrkraefte.find((lk) => lk.person_id !== testLg.wirksam!.person_id)!;
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: testLg.lerngruppe_id,
        aktion: "setzen",
        person_id: neuLk.person_id,
        bemerkung: "Stundenplan-Rückkopplung",
        benutzer_kennung: "test@sl",
      });

      const diff = berechneUvFassungsDiff(ladePlanAbzugAusDb(conn.db), "2027/28-1", fassung.fassung_id);
      expect(diff.aenderungen).toHaveLength(1);
      expect(diff.aenderungen[0]?.lerngruppe_id).toBe(testLg.lerngruppe_id);
      expect(diff.aenderungen[0]?.neu_person_kuerzel).toBe(neuLk.kuerzel);

      // Weg 1 Übergabeliste (komplett & Delta) als Excel + CSV
      const uebergabeKomplett = berechneWeg1Uebergabeliste(ladePlanAbzugAusDb(conn.db), "2027/28-1");
      expect(uebergabeKomplett.klassenleitungen.length).toBeGreaterThan(0);
      expect(uebergabeKomplett.kurse.length).toBeGreaterThan(0);
      expect(uebergabeKomplett.klassenverband.length).toBeGreaterThan(0);
      const { buffer: xlBuf } = await erzeugeWeg1UebergabelisteExcel(uebergabeKomplett);
      expect(xlBuf.byteLength).toBeGreaterThan(4000);
      const csv = erzeugeWeg1UebergabelisteCsv(uebergabeKomplett);
      expect(csv).toContain("1_Klassenleitung");
      expect(csv).toContain("2_Kurs");
      expect(csv).toContain("3_Klassenverband");

      const uebergabeDelta = berechneWeg1Uebergabeliste(ladePlanAbzugAusDb(conn.db), "2027/28-1", {
        seitFassungId: fassung.fassung_id,
      });
      expect(uebergabeDelta.klassenverband.length + uebergabeDelta.kurse.length).toBe(1);

      // Rückkontroll-Import: absichtlich vergessene SVWS-Änderung an testLg (im SVWS steht noch die ALTE Lehrkraft!)
      const altLkKrz = testLg.wirksam!.person_kuerzel;
      const fakePaket: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2027-08-15T08:00:00.000Z",
        extraktor_version: "0.1.0",
        schule: {
          schulnummer: "999001",
          schulform: "GY",
          bezeichnung: "Muster-Gymnasium Weststadt",
          svws_revision: 70,
          is_tainted: false,
        },
        abschnitt: {
          svws_abschnitt_id: 20,
          schuljahr: "2027/28",
          halbjahr: "2027/28-1",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
        },
        profil: "klassisch",
        faecher: [
          {
            svws_id: 1,
            fach_krz: testLg.fach_kuerzel,
            statistik_krz: testLg.fach_kuerzel,
            bezeichnung: testLg.fach_bezeichnung,
            faechergruppe: "",
            sichtbar: true,
          },
        ],
        personen: [
          {
            svws_id: 1001,
            gu_id: null,
            kuerzel: altLkKrz,
            name: "Alt",
            vorname: "Test",
            person_typ: "LEHRKRAFT",
            amt: null,
            status: "Lebenszeit",
            eintritt_schule: null,
            abgang_vollzogen: null,
            abgang_grund: null,
            sichtbar: true,
          },
        ],
        kapazitaeten: [
          {
            svws_lehrer_id: 1001,
            einheit: "Unterrichtsstunden",
            umfang_ch: 2550,
            ermaessigung_ch: 0,
            abwesenheit_ch: 0,
            mehrleistung_ch: 0,
            einsatzstatus: "nur hier tätig",
            stammschul_nr: "999001",
            rechtsverhaeltnis: "L",
            beschaeftigungsart: "V",
            svws_pflicht_soll_ch: 2550,
          },
        ],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [
          {
            svws_key: "KV_TEST_1",
            fach_statistik_krz: testLg.fach_kuerzel,
            fach_krz: testLg.fach_kuerzel,
            stufe: "Sek I",
            jahrgang: testLg.jahrgang,
            bezeichnung: testLg.bezeichnung,
            kursart: "Klassenverband",
            wochenstunden_ch: testLg.wochenstunden_ch,
            schuelerzahl: 27,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            svws_kurzbez: null,
            klassen_kuerzel: testLg.klassen_kuerzel || testLg.bezeichnung,
            zuteilungen: [
              {
                svws_lehrer_id: 1001,
                wochenstunden_ch: testLg.wochenstunden_ch,
                deputat_stunden_ch: testLg.wochenstunden_ch,
                doppelbesetzung: false,
              },
            ],
          },
        ],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: {
          unterricht_deputat_gesamt_ch: testLg.wochenstunden_ch,
          anrechnung_gesamt_ohne_945_ch: 0,
          je_lehrer_unterricht_ch: { "1001": testLg.wochenstunden_ch },
          je_lehrer_anrechnung_ch: {},
        },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      };

      const rk = vergleicheImportPaketMitUvPlan(ladePlanAbzugAusDb(conn.db), "2027/28-1", fakePaket);
      expect(rk.vollstaendig_abgestimmt).toBe(false);
      const abw = rk.eintraege.find(
        (e) =>
          e.status === "abweichende_lehrkraft" &&
          e.bezeichnung === (testLg.klassen_kuerzel || testLg.bezeichnung) &&
          e.fach_kuerzel === testLg.fach_kuerzel,
      );
      expect(abw).toBeDefined();
      expect(abw?.uv_lehrkraft).toBe(neuLk.kuerzel.toUpperCase());
      expect(abw?.svws_lehrkraft).toBe(altLkKrz.toUpperCase());

      // Übergang Planung -> gültig bereinigt temporäre Klärungsnotizen & legt UV-Fassung an!
      speichereKonfliktStatus(conn, {
        plan_id: "2027/28-1",
        konflikt_key: "TEST|KLAERUNG",
        status: "in_klaerung",
        notiz: "Wird beim Abschluss gelöscht",
        benutzer_kennung: "test@sl",
      });
      const uebergang = uebernehmePlanungZuGueltig(conn, fakePaket, {
        uv_plan_id: "2027/28-1",
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
        uebungsdaten: true,
      });
      expect(uebergang.fassung_id).toBeTruthy();
      const nachUebergang = ladePlanAbzugAusDb(conn.db);
      expect(nachUebergang.planstaende.find((p) => p.plan_id === "2027/28-1")?.art).toBe("gültig");
      expect(
        (nachUebergang.uv_konflikt_status ?? []).filter((s) => s.plan_id === "2027/28-1"),
      ).toHaveLength(0);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
