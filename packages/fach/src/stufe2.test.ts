import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, toCentihours, type ImportPaketV1 } from "@fachwerk/schema";
import {
  berechneFachbilanz,
  berechneFachschaftsVorlageDaten,
  berechneUmbesetzungsVorschau,
  berechneUvFassungsDiff,
  berechneUvWorkspace,
  berechneWeg1Uebergabeliste,
  EBENE_ENTSCHEIDUNG,
  ermittleWirksameZuteilungen,
  erstelleDeltaVariante,
  erstelleImportPruefliste,
  erstellePlanungsJahrespaar,
  erstellePlatzhalterPerson,
  erstelleUvFassung,
  erzeugeFachschaftsExcel,
  erzeugeWeg1UebergabelisteCsv,
  erzeugeWeg1UebergabelisteExcel,
  hatRueckgaengigeUvAktion,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  ladeUvFassungAbzug,
  loeschePlatzhalterPerson,
  macheLetzteUvAktionRueckgaengig,
  pruefeFachschaftsExcel,
  pruefeXlsxZipSicher,
  sammelVorbelegungAusVorgaenger,
  setzeFachschaftsstatus,
  setzeVorbelegung,
  speichereKonfliktStatus,
  speichereUvEntscheidung,
  speichereVarianteZuteilungDelta,
  tauscheLerngruppenZuteilung,
  uebernehmeDeltaVariante,
  uebernehmeFachschaftsVorschlaege,
  uebernehmeImportPaket,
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

      // N4: 2-Jahres-Sprung wird abgewiesen; 1-Jahres-Schritt 2027/28 -> 2028/29 klappt sauber
      expect(() =>
        erstellePlanungsJahrespaar(conn, {
          quell_plan_id: "2026/27-1",
          ziel_schuljahr: "2028/29",
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/Folgejahr/i);

      const neuJahr = erstellePlanungsJahrespaar(conn, {
        quell_plan_id: "2027/28-1",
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

      const diff = berechneUvFassungsDiff(ladePlanAbzugAusDb(conn.db), "2027/28-1", fassung.fassung_id, undefined, {
        conn,
      });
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
        conn,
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

      // Übergang Planung -> gültig: verlangt Bestätigung offener Abweichungen (P1-16),
      // bereinigt temporäre Klärungsnotizen, löst geplante Zeilen ab (P0-1) & legt UV-Fassung ohne Bemerkungen an!
      speichereKonfliktStatus(conn, {
        plan_id: "2027/28-1",
        konflikt_key: "SALDO_TOLERANZ|2027/28-1|P_001",
        status: "in_klaerung",
        notiz: "Wird beim Abschluss gelöscht",
        benutzer_kennung: "test@sl",
      });
      // Ohne Bestätigung offener Abweichungen -> 409 UEBERGANG_ABWEICHUNGEN_OFFEN (P1-16)
      expect(() =>
        uebernehmePlanungZuGueltig(conn, fakePaket, {
          uv_plan_id: "2027/28-1",
          backup_dir: path.join(tmp, "backups"),
          benutzer_kennung: "test@sl",
          uebungsdaten: true,
        }),
      ).toThrow(/bestätigt/i);

      const offeneKeys = rk.eintraege.filter((e) => e.status !== "ok").map((e) => e.schluessel);
      const uebergang = uebernehmePlanungZuGueltig(conn, fakePaket, {
        uv_plan_id: "2027/28-1",
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
        uebungsdaten: true,
        bestaetige_abweichungen: offeneKeys,
      });
      expect(uebergang.fassung_id).toBeTruthy();
      const nachUebergang = ladePlanAbzugAusDb(conn.db);
      expect(nachUebergang.planstaende.find((p) => p.plan_id === "2027/28-1")?.art).toBe("gültig");
      expect(
        (nachUebergang.uv_konflikt_status ?? []).filter((s) => s.plan_id === "2027/28-1"),
      ).toHaveLength(0);
      // P0-1 Beweis: Im gültigen Plan sind NUR die importierten Zuteilungen wirksam (keine Verdopplung!)
      const wirksamGueltig = ermittleWirksameZuteilungen(nachUebergang, "2027/28-1");
      expect(wirksamGueltig).toHaveLength(1);
      const fachBil = berechneFachbilanz(nachUebergang, "2027/28-1").find(
        (b) => b.fach_kuerzel === testLg.fach_kuerzel && b.stufe === "Sek I",
      );
      expect(fachBil?.ist_ch).toBe(testLg.wochenstunden_ch);
      // Und das noch geplante 2. HJ behält seine umgehängten Lerngruppen!
      expect(ermittleWirksameZuteilungen(nachUebergang, "2027/28-2").length).toBeGreaterThan(20);
      // P1-19: UV-Fassung enthält keine temporären Freitext-Bemerkungen
      const gespeicherteFassung = (nachUebergang.uv_fassungen ?? []).find(
        (f) => f.fassung_id === uebergang.fassung_id,
      );
      expect(gespeicherteFassung).toBeDefined();
      expect(gespeicherteFassung?.abzug_json).toBeNull();
      const fSnap = ladeUvFassungAbzug(conn, uebergang.fassung_id)!;
      expect(fSnap.lerngruppen.every((l) => l.bemerkung === null)).toBe(true);
      // P2-18: Offene Delta-Variante auf dem gültig gewordenen Plan wurde aufgeräumt
      expect(nachUebergang.planstaende.some((p) => p.plan_id === "2027/28-1-V1")).toBe(false);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("Review-Regression P0-2, P1-1, P1-2, P1-3, P2-2, P2-3, P2-4: Atomarität, Sperren & sicheres Undo", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-stufe2-reg1-"));
    const conn = openFachwerkDb(path.join(tmp, "kern.sqlite"));
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // P0-2: Übergang Planung -> gültig mit fehlerhaftem Paket (unbekannte SVWS-Lehrkraft) rollt ALLES zurück!
      speichereKonfliktStatus(conn, {
        plan_id: "2027/28-1",
        konflikt_key: "SALDO_TOLERANZ|2027/28-1|P_001",
        status: "in_klaerung",
        notiz: "Muss nach Rollback noch da sein",
        benutzer_kennung: "test@sl",
      });
      const defektesPaket: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2027-08-15T08:00:00.000Z",
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: { svws_abschnitt_id: 20, schuljahr: "2027/28", halbjahr: "2027/28-1", gilt_ab: "2027-08-01", gilt_bis: "2028-01-31" },
        profil: "klassisch",
        faecher: [{ svws_id: 1, fach_krz: "CH", statistik_krz: "CH", bezeichnung: "Chemie", faechergruppe: "", sichtbar: true }],
        personen: [],
        kapazitaeten: [],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [
          {
            svws_key: "KV_ERR",
            fach_statistik_krz: "CH",
            fach_krz: "CH",
            stufe: "Sek I",
            jahrgang: "7",
            bezeichnung: "7a",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            schuelerzahl: 25,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            svws_kurzbez: null,
            klassen_kuerzel: "7a",
            zuteilungen: [{ svws_lehrer_id: 99999, wochenstunden_ch: 200, deputat_stunden_ch: 200, doppelbesetzung: false }],
          },
        ],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: { unterricht_deputat_gesamt_ch: 200, anrechnung_gesamt_ohne_945_ch: 0, je_lehrer_unterricht_ch: { "99999": 200 }, je_lehrer_anrechnung_ch: {} },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      };
      const rkDefekt = vergleicheImportPaketMitUvPlan(ladePlanAbzugAusDb(conn.db), "2027/28-1", defektesPaket);
      expect(() =>
        uebernehmePlanungZuGueltig(conn, defektesPaket, {
          uv_plan_id: "2027/28-1",
          backup_dir: path.join(tmp, "backups"),
          benutzer_kennung: "test@sl",
          bestaetige_abweichungen: rkDefekt.eintraege.filter((e) => e.status !== "ok").map((e) => e.schluessel),
        }),
      ).toThrow(/unbekannte SVWS-Lehrkraft/i);

      const nachRollback = ladePlanAbzugAusDb(conn.db);
      expect(nachRollback.planstaende.find((p) => p.plan_id === "2027/28-1")?.art).toBe("Planung");
      expect((nachRollback.uv_konflikt_status ?? []).filter((s) => s.plan_id === "2027/28-1")).toHaveLength(1);
      expect((nachRollback.uv_fassungen ?? []).filter((f) => f.plan_id === "2027/28-1")).toHaveLength(0);

      // P2-4: Regulärer uebernehmeImportPaket lehnt Planstand im Status Planung ab!
      expect(() => uebernehmeImportPaket(conn, defektesPaket)).toThrow(/Planung/i);

      // P1-2: Entscheidung setzen -> Fachschafts-Rücklauf einlesen -> Strg+Z erhält den neuen Vorschlag!
      const wsStart = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const lgCh = wsStart.lerngruppen.find((l) => l.fach_kuerzel === "CH" && l.ist_klassenverband)!;
      const lkA = wsStart.lehrkraefte[0]!;
      const lkB = wsStart.lehrkraefte[1]!;
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgCh.lerngruppe_id,
        aktion: "setzen",
        person_id: lkA.person_id,
        benutzer_kennung: "test@sl",
      });
      uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: lgCh.fach_id,
        quelle_formular: "Test-FS",
        eintraege: [{ lerngruppe_id: lgCh.lerngruppe_id, person_id: lkB.person_id, bemerkung: "FS-Vorschlag neu" }],
        benutzer_kennung: "test@sl",
      });
      macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" });
      const wsNachUndo = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const lgNachUndo = wsNachUndo.lerngruppen.find((l) => l.lerngruppe_id === lgCh.lerngruppe_id)!;
      expect(lgNachUndo.vorschlag?.person_id).toBe(lkB.person_id);
      expect(lgNachUndo.vorschlag?.bemerkung).toBe("FS-Vorschlag neu");

      // P1-3: Fach CH als entschieden sperren -> Delta-Varianten-Übernahme wird mit FACH_ABGESCHLOSSEN abgelehnt!
      const { variante_plan_id } = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "P1-3 Variante",
        benutzer_kennung: "test@sl",
      });
      speichereVarianteZuteilungDelta(conn, {
        variante_plan_id,
        lerngruppe_id: lgCh.lerngruppe_id,
        person_id: lkA.person_id,
        ersetzt_person_id: lgNachUndo.wirksam?.person_id ?? null,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: lgCh.wochenstunden_ch,
        deputat_stunden_ch: lgCh.wochenstunden_ch,
        benutzer_kennung: "test@sl",
      });
      setzeFachschaftsstatus(conn, {
        plan_id: "2027/28-1",
        fach_id: lgCh.fach_id,
        status: "entschieden",
        benutzer_kennung: "test@sl",
      });
      expect(() =>
        uebernehmeDeltaVariante(conn, {
          variante_plan_id,
          backup_dir: path.join(tmp, "backups"),
          benutzer_kennung: "test@sl",
          bestaetige_basis_aenderung: true,
        }),
      ).toThrow(/entschieden/i);
      setzeFachschaftsstatus(conn, {
        plan_id: "2027/28-1",
        fach_id: lgCh.fach_id,
        status: "eingelesen",
        benutzer_kennung: "test@sl",
      });

      // P2-2: Gelöschter Platzhalter im Undo-Verlauf stürzt nicht mit FK-Fehler ab
      const { person_id: nnId } = erstellePlatzhalterPerson(conn, {
        plan_id: "2027/28-1",
        kuerzel: "NNX",
        bezeichnung: "N. N. Test",
        umfang_hj1_ch: 1000,
        umfang_hj2_ch: 1000,
        fach_ids: [lgCh.fach_id],
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgCh.lerngruppe_id,
        aktion: "setzen",
        person_id: nnId,
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgCh.lerngruppe_id,
        aktion: "setzen",
        person_id: lkA.person_id,
        benutzer_kennung: "test@sl",
      });
      loeschePlatzhalterPerson(conn, { plan_id: "2027/28-1", person_id: nnId, benutzer_kennung: "test@sl" });
      // Strg+Z darf keine rohe SqliteError werfen sondern überspringt die verwaiste Aktion sauber
      expect(() =>
        macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" }),
      ).not.toThrow(/SQLITE_CONSTRAINT/i);

      // P2-3: Mehr als 30 Undo-Schritte in Serie funktionieren sauber
      for (let i = 0; i < 32; i++) {
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-1",
          lerngruppe_id: lgCh.lerngruppe_id,
          aktion: "setzen",
          person_id: i % 2 === 0 ? lkA.person_id : lkB.person_id,
          benutzer_kennung: "test@sl",
        });
      }
      for (let i = 0; i < 32; i++) {
        const u = macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" });
        expect(u.wiederhergestellte_lerngruppen).toBe(1);
      }

      // P1-1: Nach Umstellung des 1. HJ auf gültig darf über 2027/28-2 nicht in das 1. HJ geschrieben werden!
      conn.sqlite.prepare(`UPDATE planstand SET art = 'gültig' WHERE plan_id = '2027/28-1'`).run();
      expect(() =>
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-2",
          lerngruppe_id: lgCh.lerngruppe_id,
          aktion: "setzen",
          person_id: lkA.person_id,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/Planungs-Jahrespaar|gültig|gesperrt/i);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("Review-Regression P1-4, P1-5, P1-6, P1-7, P1-8, P1-14, P1-15, P1-18, P2-9, P2-21: Fachlogik, Aufrücken, Doppelbesetzung, Tausch & Rückkontrolle", () => {
    const conn = openMusterschuleInMemory();
    try {
      const abzug = ladePlanAbzugAusDb(conn.db);
      const ws = berechneUvWorkspace(abzug, "2027/28-1", "2027-05-15")!;

      // P1-8: Kein einziger negativer Saldo darf als 🔴-Blocker gemeldet werden!
      const negativeBlocker = ws.konflikte.filter(
        (k) => k.stufe === "blocker" && k.code === "SALDO_BLOCKER" && k.text.includes("-"),
      );
      expect(negativeBlocker).toHaveLength(0);

      // P1-18: Fachschaftsvorlage enthält KEINE Abgangsdaten
      const fachCh = ws.faecher.find((f) => f.kuerzel === "CH")!;
      const vorlageDaten = berechneFachschaftsVorlageDaten(abzug, "2027/28-1", fachCh.fach_id);
      expect(vorlageDaten.qualifizierte_lehrkraefte.every((lk) => lk.abgang_hinweis === null)).toBe(true);

      // P1-4 & P1-5: Doppelbesetzung über Vorschlag verdrängt die Hauptbesetzung NICHT; gleiche Person -> 409!
      const lgVorsch = ws.lerngruppen.find((l) => l.fach_kuerzel === "CH" && l.vorschlag && !l.entscheidung)!;
      const hauptId = lgVorsch.wirksam!.person_id;
      const doppelId = ws.lehrkraefte.find((lk) => lk.person_id !== hauptId)!.person_id;
      expect(() =>
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-1",
          lerngruppe_id: lgVorsch.lerngruppe_id,
          aktion: "doppelbesetzung_setzen",
          person_id: hauptId,
          deputat_stunden_ch: 100,
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/Hauptbesetzung/i);

      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgVorsch.lerngruppe_id,
        aktion: "doppelbesetzung_setzen",
        person_id: doppelId,
        deputat_stunden_ch: 100,
        benutzer_kennung: "test@sl",
      });
      const wsNachDoppel = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const lgNachDoppel = wsNachDoppel.lerngruppen.find((l) => l.lerngruppe_id === lgVorsch.lerngruppe_id)!;
      expect(lgNachDoppel.wirksam?.person_id).toBe(hauptId);
      expect(lgNachDoppel.doppelbesetzungen.some((d) => d.person_id === doppelId)).toBe(true);
      expect(
        wsNachDoppel.konflikte.some(
          (k) => k.code === "UNBESETZTE_LERNGRUPPE" && k.lerngruppe_id === lgVorsch.lerngruppe_id,
        ),
      ).toBe(false);

      // P1-6: 1:1-Tausch im 2. HJ erhält unterjährige Teilung ab 01.02., Deputat (2,5 Std.) und Bemerkung!
      const chLgs = wsNachDoppel.lerngruppen.filter(
        (l) => l.fach_kuerzel === "CH" && l.gilt_in === "beide" && l.lerngruppe_id !== lgVorsch.lerngruppe_id,
      );
      const lgSplit = chLgs[0]!;
      const lgTauschB = chLgs[1]!;
      const pEins = wsNachDoppel.lehrkraefte[0]!;
      const pZwei = wsNachDoppel.lehrkraefte[1]!;
      const pDrei = wsNachDoppel.lehrkraefte[2]!;
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgSplit.lerngruppe_id,
        aktion: "setzen",
        person_id: pEins.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        deputat_stunden_ch: 250,
        bemerkung: "67,5-Minuten-Takt",
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-2",
        lerngruppe_id: lgSplit.lerngruppe_id,
        aktion: "setzen",
        person_id: pZwei.person_id,
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        deputat_stunden_ch: 250,
        bemerkung: "67,5-Minuten-Takt HJ2",
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgTauschB.lerngruppe_id,
        aktion: "setzen",
        person_id: pDrei.person_id,
        deputat_stunden_ch: 250,
        bemerkung: "Sonderdeputat B",
        benutzer_kennung: "test@sl",
      });
      tauscheLerngruppenZuteilung(conn, {
        plan_id: "2027/28-2",
        lerngruppe_a_id: lgSplit.lerngruppe_id,
        lerngruppe_b_id: lgTauschB.lerngruppe_id,
        benutzer_kennung: "test@sl",
      });
      const abzugNachTausch = ladePlanAbzugAusDb(conn.db);
      const splitZuts = abzugNachTausch.zuteilungen
        .filter((z) => z.lerngruppe_id === lgSplit.lerngruppe_id && z.ebene === EBENE_ENTSCHEIDUNG && !z.doppelbesetzung)
        .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab));
      expect(splitZuts).toHaveLength(2);
      expect(splitZuts[0]?.person_id).toBe(pEins.person_id); // 1. HJ unberührt!
      expect(splitZuts[1]?.person_id).toBe(pDrei.person_id); // 2. HJ getauscht!
      expect(splitZuts[1]?.deputat_stunden_ch).toBe(250);
      expect(splitZuts[1]?.bemerkung).toBe("67,5-Minuten-Takt HJ2");

      // P1-7: Neues Planungs-Jahrespaar rückt Jahrgänge sauber auf (5a -> 6a, neue 5a ohne vorgaenger_id, 2020/21 abgelehnt)
      expect(() =>
        erstellePlanungsJahrespaar(conn, {
          quell_plan_id: "2027/28-1",
          ziel_schuljahr: "2020/21",
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/nach dem Quell-Planstand/i);

      erstellePlanungsJahrespaar(conn, {
        quell_plan_id: "2027/28-1",
        ziel_schuljahr: "2028/29",
        benutzer_kennung: "test@sl",
      });
      const abzug28 = ladePlanAbzugAusDb(conn.db);
      const lgs28 = abzug28.lerngruppen.filter((l) => l.plan_id === "2028/29-1");
      const neue5a = lgs28.find((l) => l.jahrgang === "5" && l.bezeichnung === "5a");
      expect(neue5a).toBeDefined();
      expect(neue5a?.vorgaenger_id).toBeNull();
      const aufgerueckte6a = lgs28.find((l) => l.jahrgang === "6" && l.bezeichnung === "6a" && l.vorgaenger_id !== null);
      expect(aufgerueckte6a).toBeDefined();
      const vorgVon6a = abzug28.lerngruppen.find((l) => l.lerngruppe_id === aufgerueckte6a!.vorgaenger_id);
      expect(vorgVon6a?.jahrgang).toBe("5");

      // P1-14 & P2-21: Unterjähriger Wechsel ab 01.11. wird im Fassungs-Diff erkannt; fremder Plan -> 400!
      const fassung = erstelleUvFassung(conn, {
        plan_id: "2027/28-1",
        bezeichnung: "Basis für P1-14",
        backup_dir: "",
        benutzer_kennung: "test@sl",
      });
      expect(() =>
        berechneUvFassungsDiff(ladePlanAbzugAusDb(conn.db), "2028/29-1", fassung.fassung_id, undefined, { conn }),
      ).toThrow(/gehört zum Planstand/i);
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgTauschB.lerngruppe_id,
        aktion: "setzen",
        person_id: pZwei.person_id,
        gilt_ab: "2027-11-01",
        gilt_bis: "2028-07-31",
        benutzer_kennung: "test@sl",
      });
      const diffWechsel = berechneUvFassungsDiff(ladePlanAbzugAusDb(conn.db), "2027/28-1", fassung.fassung_id, undefined, {
        conn,
      });
      expect(diffWechsel.aenderungen.some((a) => a.lerngruppe_id === lgTauschB.lerngruppe_id)).toBe(true);

      // P1-15: Rückkontrolle erkennt abweichende Teilgruppe und zusätzliche Doppelbesetzung im SVWS (kein falsches „ok“)
      const abzugRk = ladePlanAbzugAusDb(conn.db);
      const wsRk = berechneUvWorkspace(abzugRk, "2027/28-1", "2027-05-15")!;
      const ch7a = wsRk.lerngruppen.find((l) => l.fach_kuerzel === "CH" && l.ist_klassenverband && l.wirksam)!;
      const pktTeilgruppe: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2027-08-15T08:00:00.000Z",
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: { svws_abschnitt_id: 20, schuljahr: "2027/28", halbjahr: "2027/28-1", gilt_ab: "2027-08-01", gilt_bis: "2028-01-31" },
        profil: "klassisch",
        faecher: [{ svws_id: 1, fach_krz: "CH", statistik_krz: "CH", bezeichnung: "Chemie", faechergruppe: "", sichtbar: true }],
        personen: [
          { svws_id: 1, gu_id: null, kuerzel: ch7a.wirksam!.person_kuerzel, name: "A", vorname: "A", person_typ: "LEHRKRAFT", amt: null, status: "Lebenszeit", eintritt_schule: null, abgang_vollzogen: null, abgang_grund: null, sichtbar: true },
          { svws_id: 2, gu_id: null, kuerzel: "QQQ", name: "Q", vorname: "Q", person_typ: "LEHRKRAFT", amt: null, status: "Lebenszeit", eintritt_schule: null, abgang_vollzogen: null, abgang_grund: null, sichtbar: true },
          { svws_id: 3, gu_id: null, kuerzel: "DBL", name: "D", vorname: "D", person_typ: "LEHRKRAFT", amt: null, status: "Lebenszeit", eintritt_schule: null, abgang_vollzogen: null, abgang_grund: null, sichtbar: true },
        ],
        kapazitaeten: [],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [
          {
            svws_key: "KV_TG_1",
            fach_statistik_krz: "CH",
            fach_krz: "CH",
            stufe: "Sek I",
            jahrgang: ch7a.jahrgang,
            bezeichnung: ch7a.klassen_kuerzel || ch7a.bezeichnung,
            kursart: "Klassenverband",
            wochenstunden_ch: ch7a.wochenstunden_ch,
            schuelerzahl: 14,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            svws_kurzbez: null,
            klassen_kuerzel: ch7a.klassen_kuerzel || ch7a.bezeichnung,
            zuteilungen: [{ svws_lehrer_id: 2, wochenstunden_ch: ch7a.wochenstunden_ch, deputat_stunden_ch: ch7a.wochenstunden_ch, doppelbesetzung: false }],
          },
          {
            svws_key: "KV_TG_2",
            fach_statistik_krz: "CH",
            fach_krz: "CH",
            stufe: "Sek I",
            jahrgang: ch7a.jahrgang,
            bezeichnung: ch7a.klassen_kuerzel || ch7a.bezeichnung,
            kursart: "Klassenverband",
            wochenstunden_ch: ch7a.wochenstunden_ch,
            schuelerzahl: 14,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            svws_kurzbez: null,
            klassen_kuerzel: ch7a.klassen_kuerzel || ch7a.bezeichnung,
            zuteilungen: [
              { svws_lehrer_id: 1, wochenstunden_ch: ch7a.wochenstunden_ch, deputat_stunden_ch: ch7a.wochenstunden_ch, doppelbesetzung: false },
              { svws_lehrer_id: 3, wochenstunden_ch: 100, deputat_stunden_ch: 100, doppelbesetzung: true },
            ],
          },
        ],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: { unterricht_deputat_gesamt_ch: ch7a.wochenstunden_ch * 2 + 100, anrechnung_gesamt_ohne_945_ch: 0, je_lehrer_unterricht_ch: {}, je_lehrer_anrechnung_ch: {} },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      };
      const rkTg = vergleicheImportPaketMitUvPlan(abzugRk, "2027/28-1", pktTeilgruppe);
      const klKeyPrefix = `KV|${(ch7a.klassen_kuerzel || ch7a.bezeichnung).toUpperCase()}|CH`;
      const tgEintraege = rkTg.eintraege.filter((e) => e.schluessel.startsWith(klKeyPrefix));
      expect(tgEintraege.length).toBeGreaterThanOrEqual(2);
      expect(tgEintraege.some((e) => e.status !== "ok")).toBe(true);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Review-Regression P1-10, P1-11, P1-12, P1-13, P2-5, P2-19, P2-20, P2-22: Excel-Härtung & CSV-Formelschutz", async () => {
    const conn = openMusterschuleInMemory();
    try {
      // P1-10: ZIP-Bombe (synthetisches ZIP-Central-Directory mit 50 MiB unkomprimiert) wird VOR Entpacken abgewiesen!
      const fakeName = Buffer.from("xl/worksheets/sheet1.xml");
      const cdEntry = Buffer.alloc(46 + fakeName.length);
      cdEntry.writeUInt32LE(0x02014b50, 0);
      cdEntry.writeUInt32LE(4096, 20); // compSize
      cdEntry.writeUInt32LE(50 * 1024 * 1024, 24); // uncompSize = 50 MiB!
      cdEntry.writeUInt16LE(fakeName.length, 28);
      fakeName.copy(cdEntry, 46);
      const localHdr = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0]);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(1, 8);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(cdEntry.length, 12);
      eocd.writeUInt32LE(localHdr.length, 16);
      const zipBomb = Buffer.concat([localHdr, cdEntry, eocd]);
      expect(() => pruefeXlsxZipSicher(zipBomb)).toThrow(/Limit|ZIP/i);

      const abzug = ladePlanAbzugAusDb(conn.db);
      const ws = berechneUvWorkspace(abzug, "2027/28-1", "2027-05-15")!;
      const fachCh = ws.faecher.find((f) => f.kuerzel === "CH")!;
      const lk = ws.lehrkraefte[0]!;
      const { buffer } = await erzeugeFachschaftsExcel(abzug, "2027/28-1", fachCh.fach_id);

      // P1-11, P1-12, P2-20, P2-22: Manipulierte Zellen prüfen
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const sheet = wb.getWorksheet("Fachschaftsvorschlag")!;

      // Zeile 5: Formelzelle in Bemerkung -> struktur_abweichung (kein [object Object]!)
      sheet.getRow(5).getCell(9).value = { formula: "SUM(1,2)", result: 3 };
      // Zeile 6: Rich-Text-Kürzel -> sauber aufgelöst!
      sheet.getRow(6).getCell(8).value = { richText: [{ text: lk.kuerzel.slice(0, 1) }, { text: lk.kuerzel.slice(1) }] };
      // Zeile 7 & 8: Spalten A-I vertauschen, J/K stehenlassen (simuliert Teil-Sortierung, P1-12!)
      const r7Vals = [1, 2, 3, 4, 5].map((c) => sheet.getRow(7).getCell(c).value);
      const r8Vals = [1, 2, 3, 4, 5].map((c) => sheet.getRow(8).getCell(c).value);
      [1, 2, 3, 4, 5].forEach((c, i) => {
        sheet.getRow(7).getCell(c).value = r8Vals[i]!;
        sheet.getRow(8).getCell(c).value = r7Vals[i]!;
      });
      // Zeile 9: Fingerprint geleert (P2-20)
      sheet.getRow(9).getCell(11).value = "";
      // Zeile 10: Bemerkung > 240 Zeichen (P2-22)
      sheet.getRow(10).getCell(9).value = "X".repeat(260);

      const manipBuf = Buffer.from(await wb.xlsx.writeBuffer());
      const pruef = await pruefeFachschaftsExcel(abzug, "2027/28-1", manipBuf, fachCh.fach_id);
      expect(pruef.zeilen[0]?.status).toBe("struktur_abweichung");
      expect(pruef.zeilen[0]?.hinweis).toMatch(/Formel/i);
      expect(pruef.zeilen[1]?.aufgeloest_person_id).toBe(lk.person_id); // Rich Text sauber erkannt!
      expect(pruef.zeilen[2]?.status).toBe("struktur_abweichung"); // P1-12 Teil-Sortierung erkannt!
      expect(pruef.zeilen[4]?.status).toBe("struktur_abweichung"); // P2-20 leerer Fingerprint erkannt!
      expect(pruef.zeilen[5]?.status).toBe("struktur_abweichung"); // P2-22 > 240 Zeichen erkannt!

      // P1-13: Bemerkung ohne Kürzel im Rücklauf löscht bestehenden Vorschlag NICHT und ist idempotent!
      const lgMitVorsch = ws.lerngruppen.find((l) => l.fach_kuerzel === "CH" && l.vorschlag)!;
      const altVorschPid = lgMitVorsch.vorschlag!.person_id;
      const c1 = uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: fachCh.fach_id,
        quelle_formular: "P1-13-Test",
        eintraege: [{ lerngruppe_id: lgMitVorsch.lerngruppe_id, person_id: null, bemerkung: "Rücksprache Fachkonferenz" }],
        benutzer_kennung: "test@sl",
      });
      expect(c1.neu_oder_geaendert).toBe(1);
      const wsDanach = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const lgDanach = wsDanach.lerngruppen.find((l) => l.lerngruppe_id === lgMitVorsch.lerngruppe_id)!;
      expect(lgDanach.vorschlag?.person_id).toBe(altVorschPid);
      expect(lgDanach.vorschlag?.bemerkung).toBe("Rücksprache Fachkonferenz");
      // Zweiter Lauf identisch -> 0 Änderungen!
      const c2 = uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: fachCh.fach_id,
        quelle_formular: "P1-13-Test",
        eintraege: [{ lerngruppe_id: lgMitVorsch.lerngruppe_id, person_id: null, bemerkung: "Rücksprache Fachkonferenz" }],
        benutzer_kennung: "test@sl",
      });
      expect(c2.neu_oder_geaendert).toBe(0);

      // P2-5: CSV entschärft auch führende Leerzeichen vor Formelzeichen
      const ue = berechneWeg1Uebergabeliste(ladePlanAbzugAusDb(conn.db), "2027/28-1");
      ue.klassenleitungen.push({ klasse: "  =CMD()", person_kuerzel: "TST", person_name: "Test", rolle: "Leitung" });
      const csvText = erzeugeWeg1UebergabelisteCsv(ue);
      expect(csvText).toContain("'  =CMD()");
    } finally {
      conn.sqlite.close();
    }
  });

  it("Nach-Review-Regression R1, R2 (echte gefälschte ZIP-Bombe), R3, R4, R5, R6, R7, R9, N1, N3, N5, N6, N7", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-stufe2-nachrev-"));
    const conn = openFachwerkDb(path.join(tmp, "kern.sqlite"));
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // R2: Echte Deflate-Bombe (25 MiB Nullen) mit GEFÄLSCHTER uncompSize=100 in Local Header & Central Directory!
      const rawBomb = Buffer.alloc(25 * 1024 * 1024, 0x41);
      const compBomb = zlib.deflateRawSync(rawBomb);
      const nameBuf = Buffer.from("xl/worksheets/sheet1.xml");
      const lh = Buffer.alloc(30 + nameBuf.length);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(8, 8); // deflate
      lh.writeUInt32LE(compBomb.length, 18);
      lh.writeUInt32LE(100, 22); // GELÜGT: 100 Bytes statt 25 MiB!
      lh.writeUInt16LE(nameBuf.length, 26);
      nameBuf.copy(lh, 30);
      const cd = Buffer.alloc(46 + nameBuf.length);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(8, 10);
      cd.writeUInt32LE(compBomb.length, 20);
      cd.writeUInt32LE(100, 24); // GELÜGT: 100 Bytes statt 25 MiB!
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE(0, 42);
      nameBuf.copy(cd, 46);
      const cdStart = lh.length + compBomb.length;
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(1, 8);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(cd.length, 12);
      eocd.writeUInt32LE(cdStart, 16);
      const forgedBomb = Buffer.concat([lh, compBomb, cd, eocd]);
      expect(() => pruefeXlsxZipSicher(forgedBomb)).toThrow(/Limit|ZIP-Bomben|Größenangabe/i);
      // Auch Präfix-Variante (h) und EOCD-Kommentar (Z1) sofort abgewiesen
      expect(() => pruefeXlsxZipSicher(Buffer.concat([Buffer.from("KOEDER"), forgedBomb]))).toThrow();
      const harmlessBody = zlib.deflateRawSync(Buffer.from("<ok/>"));
      const lhOk = Buffer.alloc(30 + nameBuf.length);
      lhOk.writeUInt32LE(0x04034b50, 0);
      lhOk.writeUInt16LE(20, 4);
      lhOk.writeUInt16LE(8, 8);
      lhOk.writeUInt32LE(harmlessBody.length, 18);
      lhOk.writeUInt32LE(5, 22);
      lhOk.writeUInt16LE(nameBuf.length, 26);
      nameBuf.copy(lhOk, 30);
      const cdOk = Buffer.alloc(46 + nameBuf.length);
      cdOk.writeUInt32LE(0x02014b50, 0);
      cdOk.writeUInt16LE(20, 4);
      cdOk.writeUInt16LE(20, 6);
      cdOk.writeUInt16LE(8, 10);
      cdOk.writeUInt32LE(harmlessBody.length, 20);
      cdOk.writeUInt32LE(5, 24);
      cdOk.writeUInt16LE(nameBuf.length, 28);
      cdOk.writeUInt32LE(0, 42);
      nameBuf.copy(cdOk, 46);
      const commentBuf = Buffer.from("ZIP-Kommentar-Versteck");
      const eocdWithComment = Buffer.alloc(22 + commentBuf.length);
      eocdWithComment.writeUInt32LE(0x06054b50, 0);
      eocdWithComment.writeUInt16LE(1, 8);
      eocdWithComment.writeUInt16LE(1, 10);
      eocdWithComment.writeUInt32LE(cdOk.length, 12);
      eocdWithComment.writeUInt32LE(lhOk.length + harmlessBody.length, 16);
      eocdWithComment.writeUInt16LE(commentBuf.length, 20);
      commentBuf.copy(eocdWithComment, 22);
      expect(() =>
        pruefeXlsxZipSicher(Buffer.concat([lhOk, harmlessBody, cdOk, eocdWithComment])),
      ).toThrow(/Kommentar/i);

      // R5: Neues Jahrespaar 2027/28 -> 2028/29 baut Sek I strikt aus Stundentafel (Jg 7 hat CH/F/L/SW, kein BI, CH Sek I = 34 Std.)
      erstellePlanungsJahrespaar(conn, {
        quell_plan_id: "2027/28-1",
        ziel_schuljahr: "2028/29",
        benutzer_kennung: "test@sl",
      });
      const abzug28 = ladePlanAbzugAusDb(conn.db);
      const lgs28Jg7 = abzug28.lerngruppen.filter((l) => l.plan_id === "2028/29-1" && l.jahrgang === "7");
      const aufgMap = new Map(abzug28.aufgaben.map((a) => [a.aufgabe_id, a]));
      const fachMap = new Map(abzug28.faecher.map((f) => [f.fach_id, f.kuerzel]));
      const jg7Faecher = new Set(lgs28Jg7.map((l) => fachMap.get(aufgMap.get(l.aufgabe_id)?.fach_id ?? "")));
      expect(jg7Faecher.has("CH")).toBe(true);
      expect(jg7Faecher.has("SW")).toBe(true);
      expect(jg7Faecher.has("F")).toBe(true);
      expect(jg7Faecher.has("L")).toBe(true);
      expect(jg7Faecher.has("BI")).toBe(false);
      // 2028/29: Jg. 6(5)->7(5), 7(5)->8(5), 8(4)->9(4), 9(4)->10(4) => 18 Klassen * 2 Std. = 36,0 Std.!
      const chSek1Bedarf28 = abzug28.bedarfe.find(
        (b) => b.plan_id === "2028/29-1" && b.aufgabe_id === "A_U_CH_S1",
      );
      expect(chSek1Bedarf28?.soll_stunden_ch).toBe(3600);

      // R4: Halbjahres-Tausch im 2. HJ bei ganzjähriger Zuteilung lässt das 1. HJ unberührt!
      const ws1 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const chPaar = ws1.lerngruppen.filter((l) => l.fach_kuerzel === "CH" && l.gilt_in === "beide" && l.wirksam);
      const lgA = chPaar[0]!;
      const lgB = chPaar[1]!;
      const pA = ws1.lehrkraefte[0]!;
      const pB = ws1.lehrkraefte[1]!;
      const pC = ws1.lehrkraefte[2]!;
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgA.lerngruppe_id,
        aktion: "setzen",
        person_id: pA.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-2",
        lerngruppe_id: lgA.lerngruppe_id,
        aktion: "setzen",
        person_id: pB.person_id,
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        benutzer_kennung: "test@sl",
      });
      // lgB hat ganzjährige Zuteilung (pC)
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgB.lerngruppe_id,
        aktion: "setzen",
        person_id: pC.person_id,
        benutzer_kennung: "test@sl",
      });
      tauscheLerngruppenZuteilung(conn, {
        plan_id: "2027/28-2",
        lerngruppe_a_id: lgA.lerngruppe_id,
        lerngruppe_b_id: lgB.lerngruppe_id,
        benutzer_kennung: "test@sl",
      });
      const abzugNachR4 = ladePlanAbzugAusDb(conn.db);
      const hj1NachR4 = ermittleWirksameZuteilungen(abzugNachR4, "2027/28-1");
      const hj2NachR4 = ermittleWirksameZuteilungen(abzugNachR4, "2027/28-2");
      expect(hj1NachR4.find((w) => w.lerngruppe.lerngruppe_id === lgA.lerngruppe_id)?.zuteilung.person_id).toBe(pA.person_id);
      expect(hj1NachR4.find((w) => w.lerngruppe.lerngruppe_id === lgB.lerngruppe_id)?.zuteilung.person_id).toBe(pC.person_id);
      expect(hj2NachR4.find((w) => w.lerngruppe.lerngruppe_id === lgA.lerngruppe_id)?.zuteilung.person_id).toBe(pC.person_id);
      expect(hj2NachR4.find((w) => w.lerngruppe.lerngruppe_id === lgB.lerngruppe_id)?.zuteilung.person_id).toBe(pB.person_id);

      // R7 + N5 + N3: Doppelbesetzungs-Wechsel zum 01.11. erscheint vollständig im Workspace & Fassungs-Diff; keine doppelte Zählung derselben Person!
      const pD = ws1.lehrkraefte[3]!;
      const pE = ws1.lehrkraefte[4]!;
      const fassVorR7 = erstelleUvFassung(conn, {
        plan_id: "2027/28-1",
        bezeichnung: "Vor R7",
        backup_dir: "",
        benutzer_kennung: "test@sl",
      });
      // N7: Im 2. HJ-Workspace darf die 1.-HJ-Fassung nicht erscheinen!
      const wsHj2 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-2", "2027-05-15")!;
      expect(wsHj2.fassungen.some((f) => f.fassung_id === fassVorR7.fassung_id)).toBe(false);

      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgB.lerngruppe_id,
        aktion: "doppelbesetzung_setzen",
        person_id: pD.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2027-10-31",
        deputat_stunden_ch: 100,
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgB.lerngruppe_id,
        aktion: "doppelbesetzung_setzen",
        person_id: pE.person_id,
        gilt_ab: "2027-11-01",
        gilt_bis: "2028-07-31",
        deputat_stunden_ch: 100,
        benutzer_kennung: "test@sl",
      });
      // N5: Überlappendes zweites Setzen für pD mit anderem gilt_ab darf keine Doppelzählung erzeugen
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgB.lerngruppe_id,
        aktion: "doppelbesetzung_setzen",
        person_id: pD.person_id,
        gilt_ab: "2027-09-01",
        gilt_bis: "2027-10-31",
        deputat_stunden_ch: 100,
        benutzer_kennung: "test@sl",
      });
      const wsNachR7 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const lgBNachR7 = wsNachR7.lerngruppen.find((l) => l.lerngruppe_id === lgB.lerngruppe_id)!;
      expect(lgBNachR7.doppelbesetzungen.some((d) => d.person_id === pE.person_id)).toBe(true);
      const diffR7 = berechneUvFassungsDiff(ladePlanAbzugAusDb(conn.db), "2027/28-1", fassVorR7.fassung_id, undefined, {
        conn,
      });
      const diffLgB = diffR7.aenderungen.find((a) => a.lerngruppe_id === lgB.lerngruppe_id);
      expect(diffLgB).toBeDefined();
      // Z5: Zeitraum der geänderten Doppelbesetzung erscheint auch in der Änderungsliste
      expect(diffLgB!.detail).toContain("2027-11-01");
      expect(diffLgB!.detail).toContain("2028-07-31");
      // N9: Weg-1-CSV enthält ebenfalls Abschnitt 4 (4_Aenderungsliste) inkl. Detail
      const weg1Delta = berechneWeg1Uebergabeliste(ladePlanAbzugAusDb(conn.db), "2027/28-1", {
        seitFassungId: fassVorR7.fassung_id,
        conn,
      });
      const csvDelta = erzeugeWeg1UebergabelisteCsv(weg1Delta);
      expect(csvDelta).toContain("4_Aenderungsliste;");
      expect(csvDelta).toContain("2027-11-01");
      // Z2: Schwaches Bloom-Filter-Rauschen schlägt NICHT die unveränderte Lehrkraft; ohne Lehrkraft-Match -> TEILGRUPPEN_ZUORDNUNG_UNKLAR
      const z2PlanId = "2026/27-1";
      const z2Basis = "KV_999_77_PUK";
      const bfAlt1 = "000000000000000000000000000000ff"; // 8 Bits (0..7)
      const bfAlt2 = "0000000000000000000000000000ff00"; // 8 Bits (8..15)
      const bfRauschZu2 = "00000000000000000000000000010100"; // 1 Bit in alt2 (Bit 8), 0 in alt1 -> Jaccard 1/9 = 0.11 < 0.35
      const bfRauschZu1 = "00000000000000000000000000020001"; // 1 Bit in alt1 (Bit 0), 0 in alt2 -> Jaccard 1/9 = 0.11 < 0.35
      const lgZ2Id1 = `LG_${z2PlanId}_${z2Basis}_TG_1`;
      const lgZ2Id2 = `LG_${z2PlanId}_${z2Basis}_TG_2`;
      conn.sqlite
        .prepare(
          `INSERT OR REPLACE INTO person_extern (person_id, quelle, extern_id, gu_id)
           VALUES (?, 'SVWS', '9001', NULL), (?, 'SVWS', '9002', NULL), (?, 'SVWS', '9003', NULL)`,
        )
        .run(pA.person_id, pB.person_id, pC.person_id);
      conn.sqlite
        .prepare(
          `INSERT INTO lerngruppe (lerngruppe_id, plan_id, aufgabe_id, jahrgang, bezeichnung, kursart, wochenstunden_ch, schuelerzahl, gilt_in, kooperation, svws_lerngruppe_id, klassen_kuerzel, zeilenart, erfasst_quelle, stand)
           VALUES (?, ?, 'A_U_CH_S1', '7', '7z', 'Klassenverband', 200, 3, 'beide', 'nein', ?, '7z', 'importiert', 'SVWS', '2026-09-01')`,
        )
        .run(lgZ2Id1, z2PlanId, `${z2Basis}_TG_1|BF:${bfAlt1}`);
      conn.sqlite
        .prepare(
          `INSERT INTO lerngruppe (lerngruppe_id, plan_id, aufgabe_id, jahrgang, bezeichnung, kursart, wochenstunden_ch, schuelerzahl, gilt_in, kooperation, svws_lerngruppe_id, klassen_kuerzel, zeilenart, erfasst_quelle, stand)
           VALUES (?, ?, 'A_U_CH_S1', '7', '7z', 'Klassenverband', 200, 3, 'beide', 'nein', ?, '7z', 'importiert', 'SVWS', '2026-09-01')`,
        )
        .run(lgZ2Id2, z2PlanId, `${z2Basis}_TG_2|BF:${bfAlt2}`);
      conn.sqlite
        .prepare(
          `INSERT INTO zuteilung (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, erfasst_quelle, stand)
           VALUES (?, ?, 'Entscheidung der Schulleitung', '2026-08-01', '2027-01-31', 200, 200, 0, 'importiert', 'SVWS', '2026-09-01')`,
        )
        .run(lgZ2Id1, pA.person_id);
      conn.sqlite
        .prepare(
          `INSERT INTO zuteilung (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, erfasst_quelle, stand)
           VALUES (?, ?, 'Entscheidung der Schulleitung', '2026-08-01', '2027-01-31', 200, 200, 0, 'importiert', 'SVWS', '2026-09-01')`,
        )
        .run(lgZ2Id2, pB.person_id);
      const bauZ2Paket = (l1: number, l2: number): ImportPaketV1 => ({
        format: "fachwerk-import.v1",
        erzeugt_am: "2026-09-10T08:00:00.000Z",
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: { svws_abschnitt_id: 1, schuljahr: "2026/27", halbjahr: z2PlanId, gilt_ab: "2026-08-01", gilt_bis: "2027-01-31" },
        profil: "klassisch",
        faecher: [{ svws_id: 10, statistik_krz: "CH", fach_krz: "CH", bezeichnung: "Chemie", faechergruppe: "NW", sichtbar: true }],
        personen: [],
        kapazitaeten: [],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [
          {
            svws_key: `${z2Basis}_TG_1`,
            fach_statistik_krz: "CH",
            fach_krz: "CH",
            stufe: "Sek I",
            jahrgang: "7",
            bezeichnung: "7z",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            schuelerzahl: 3,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            svws_kurzbez: null,
            klassen_kuerzel: "7z",
            teilgruppen_bf: bfRauschZu2,
            zuteilungen: [{ svws_lehrer_id: l1, wochenstunden_ch: 200, deputat_stunden_ch: 200, doppelbesetzung: false }],
          },
          {
            svws_key: `${z2Basis}_TG_2`,
            fach_statistik_krz: "CH",
            fach_krz: "CH",
            stufe: "Sek I",
            jahrgang: "7",
            bezeichnung: "7z",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            schuelerzahl: 3,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            svws_kurzbez: null,
            klassen_kuerzel: "7z",
            teilgruppen_bf: bfRauschZu1,
            zuteilungen: [{ svws_lehrer_id: l2, wochenstunden_ch: 200, deputat_stunden_ch: 200, doppelbesetzung: false }],
          },
        ],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: { unterricht_deputat_gesamt_ch: 400, anrechnung_gesamt_ohne_945_ch: 0, je_lehrer_unterricht_ch: {}, je_lehrer_anrechnung_ch: {} },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      });
      // Fall A: Unveränderte Lehrkräfte (9001, 9002) trotz überkreuztem Bloom-Rauschen -> KEIN Kreuztausch, kein UNKLAR!
      const pruefZ2Stabil = erstelleImportPruefliste(conn.db, bauZ2Paket(9001, 9002));
      expect(pruefZ2Stabil.zu_entscheiden.some((e) => e.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(false);
      // Fall B: Schwaches Bloom-Rauschen + Lehrkraftwechsel -> TEILGRUPPEN_ZUORDNUNG_UNKLAR wird gemeldet!
      const pruefZ2Unklar = erstelleImportPruefliste(conn.db, bauZ2Paket(9003, 9003));
      expect(pruefZ2Unklar.zu_entscheiden.some((e) => e.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(true);
      // Hilfs-Teilgruppen & person_extern wieder aufräumen
      conn.sqlite.prepare(`DELETE FROM zuteilung WHERE lerngruppe_id IN (?, ?)`).run(lgZ2Id1, lgZ2Id2);
      conn.sqlite.prepare(`DELETE FROM lerngruppe WHERE lerngruppe_id IN (?, ?)`).run(lgZ2Id1, lgZ2Id2);
      conn.sqlite.prepare(`DELETE FROM person_extern WHERE extern_id IN ('9001', '9002', '9003')`).run();
      // Z4: Identische Person auf zwei Ebenen (Entscheidung nur 1. HJ über ganzjährigem Vorschlag) erzeugt keinen Schein-Wechsel!
      const lgZ4 = chPaar[3]!;
      uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: lgZ4.fach_id,
        quelle_formular: "Z4-Test",
        eintraege: [{ lerngruppe_id: lgZ4.lerngruppe_id, person_id: pA.person_id }],
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgZ4.lerngruppe_id,
        aktion: "setzen",
        person_id: pA.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        benutzer_kennung: "test@sl",
      });
      const wsZ4 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-05-15")!;
      const lgZ4Nach = wsZ4.lerngruppen.find((l) => l.lerngruppe_id === lgZ4.lerngruppe_id)!;
      expect(lgZ4Nach.hat_zeitwechsel).toBe(false);
      expect(lgZ4Nach.zeitscheiben).toHaveLength(1);
      // N1: Klärungsnotiz nach „geklaert_bleibt_so“ (mit Pflicht-Begründung) wird bei erneutem Rücklauf NICHT wieder geöffnet
      const lgN1 = chPaar[4]!;
      conn.sqlite
        .prepare(`DELETE FROM zuteilung WHERE lerngruppe_id = ?`)
        .run(lgN1.lerngruppe_id);
      uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: lgN1.fach_id,
        quelle_formular: "N1-Run1",
        eintraege: [{ lerngruppe_id: lgN1.lerngruppe_id, person_id: null, bemerkung: "Noch offen in FS" }],
        benutzer_kennung: "test@sl",
      });
      speichereKonfliktStatus(conn, {
        plan_id: "2027/28-1",
        konflikt_key: `UNBESETZTE_LERNGRUPPE|${lgN1.lerngruppe_id}|`,
        lerngruppe_id: lgN1.lerngruppe_id,
        status: "geklaert_bleibt_so",
        notiz: "Bleibt bewusst offen bis Neueinstellung",
        benutzer_kennung: "test@sl",
      });
      const resN1 = uebernehmeFachschaftsVorschlaege(conn, {
        plan_id: "2027/28-1",
        fach_id: lgN1.fach_id,
        quelle_formular: "N1-Run2",
        eintraege: [{ lerngruppe_id: lgN1.lerngruppe_id, person_id: null, bemerkung: "Noch offen in FS" }],
        benutzer_kennung: "test@sl",
      });
      expect(resN1.neu_oder_geaendert).toBe(0);
      expect(resN1.unveraendert).toBe(1);
      const stN1 = (ladePlanAbzugAusDb(conn.db).uv_konflikt_status ?? []).find(
        (s) => s.plan_id === "2027/28-1" && s.konflikt_key === `UNBESETZTE_LERNGRUPPE|${lgN1.lerngruppe_id}|`,
      );
      expect(stN1?.status).toBe("geklaert_bleibt_so");
      // N3: Doppelbesetzung für pB (Hauptbesetzung erst im 2. HJ) über das ganze Jahr -> 409!
      expect(() =>
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-1",
          lerngruppe_id: lgB.lerngruppe_id,
          aktion: "doppelbesetzung_setzen",
          person_id: pB.person_id,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          deputat_stunden_ch: 100,
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/Hauptbesetzung/i);

      // R6: Undo nach Konflikt bleibt NICHT in 409-Sackgasse stecken, ältere Aktion bleibt erreichbar!
      const lgC = chPaar[2]!;
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgC.lerngruppe_id,
        aktion: "setzen",
        person_id: pA.person_id,
        bemerkung: "Geheim-Grund Aeltere Aktion",
        benutzer_kennung: "test@sl",
      });
      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-1",
        lerngruppe_id: lgA.lerngruppe_id,
        aktion: "setzen",
        person_id: pD.person_id,
        bemerkung: "Geheim-Grund Konflikt",
        benutzer_kennung: "test@sl",
      });
      // Zwischenzeitliche Änderung auf lgA (simuliert Delta-Übernahme)
      conn.sqlite
        .prepare(`UPDATE zuteilung SET person_id = ? WHERE lerngruppe_id = ? AND ebene = ? AND doppelbesetzung = 0`)
        .run(pE.person_id, lgA.lerngruppe_id, EBENE_ENTSCHEIDUNG);
      // 1. Strg+Z meldet 409 UNDO_KONFLIKT und räumt den blockierten Eintrag ab
      expect(() => macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" })).toThrow(
        /übersprungen|verändert/i,
      );
      // 2. Strg+Z greift erfolgreich auf die ältere gültige Aktion (lgC) zu!
      const undo2 = macheLetzteUvAktionRueckgaengig(conn, { plan_id: "2027/28-1", benutzer_kennung: "test@sl" });
      expect(undo2.wiederhergestellte_lerngruppen).toBe(1);

      // N6: Platzhalter-Kürzel NFC/NFD-Duplikat wird abgewiesen
      erstellePlatzhalterPerson(conn, {
        plan_id: "2027/28-1",
        kuerzel: "MÜX",
        bezeichnung: "N. N. Umlaut",
        umfang_hj1_ch: 1000,
        umfang_hj2_ch: 1000,
        fach_ids: [lgA.fach_id],
        benutzer_kennung: "test@sl",
      });
      expect(() =>
        erstellePlatzhalterPerson(conn, {
          plan_id: "2027/28-1",
          kuerzel: "MU\u0308X",
          bezeichnung: "N. N. Umlaut 2",
          umfang_hj1_ch: 1000,
          umfang_hj2_ch: 1000,
          fach_ids: [lgA.fach_id],
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/bereits vergeben/i);

      // R9: Varianten-Delta mit Freitext-Begründung anlegen (muss vor Übergang HJ1 erfolgen)
      const { variante_plan_id: varR9 } = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "R9 Variante",
        benutzer_kennung: "test@sl",
      });
      speichereVarianteZuteilungDelta(conn, {
        variante_plan_id: varR9,
        lerngruppe_id: lgA.lerngruppe_id,
        person_id: pB.person_id,
        ersetzt_person_id: pE.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: lgA.wochenstunden_ch,
        deputat_stunden_ch: lgA.wochenstunden_ch,
        begruendung: "Geheim-Grund Variante",
        benutzer_kennung: "test@sl",
      });

      // R1 + R3 + R9: CH entscheiden -> Übergang HJ1 -> Wiederöffnen im HJ2 -> Entscheidung im HJ2 möglich!
      // Platzhalter über HJ2 legt KEINE Kapazität im gültigen HJ1 an!
      // Nach Übergang HJ2 enthält auch aenderungsprotokoll keine „Geheim-Grund“-Bemerkungen mehr!
      setzeFachschaftsstatus(conn, {
        plan_id: "2027/28-1",
        fach_id: lgA.fach_id,
        status: "entschieden",
        benutzer_kennung: "test@sl",
      });
      const leerPaket = (hj: string, ab: string, bis: string): ImportPaketV1 => ({
        format: "fachwerk-import.v1",
        erzeugt_am: `${ab}T08:00:00.000Z`,
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: { svws_abschnitt_id: hj.endsWith("-1") ? 21 : 22, schuljahr: "2027/28", halbjahr: hj, gilt_ab: ab, gilt_bis: bis },
        profil: "klassisch",
        faecher: [],
        personen: [],
        kapazitaeten: [],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: { unterricht_deputat_gesamt_ch: 0, anrechnung_gesamt_ohne_945_ch: 0, je_lehrer_unterricht_ch: {}, je_lehrer_anrechnung_ch: {} },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      });
      const pktHj1 = leerPaket("2027/28-1", "2027-08-01", "2028-01-31");
      const rk1 = vergleicheImportPaketMitUvPlan(ladePlanAbzugAusDb(conn.db), "2027/28-1", pktHj1);
      uebernehmePlanungZuGueltig(conn, pktHj1, {
        uv_plan_id: "2027/28-1",
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
        bestaetige_abweichungen: rk1.eintraege.filter((e) => e.status !== "ok").map((e) => e.schluessel),
      });

      // R1: CH im 2. HJ wieder öffnen -> Entscheidung im 2. HJ muss funktionieren!
      setzeFachschaftsstatus(conn, {
        plan_id: "2027/28-2",
        fach_id: lgA.fach_id,
        status: "eingelesen",
        benutzer_kennung: "test@sl",
      });
      const resR1 = speichereUvEntscheidung(conn, {
        plan_id: "2027/28-2",
        lerngruppe_id: lgA.lerngruppe_id,
        aktion: "setzen",
        person_id: pA.person_id,
        bemerkung: "Geheim-Grund HJ2",
        benutzer_kennung: "test@sl",
      });
      expect(resR1.ok).toBe(true);

      // R3: Platzhalter im 2. HJ schreibt KEINE Kapazität ins gültige 1. HJ!
      const { person_id: nnHj2 } = erstellePlatzhalterPerson(conn, {
        plan_id: "2027/28-2",
        kuerzel: "NNH2",
        bezeichnung: "N. N. Nur HJ2",
        umfang_hj1_ch: 1200,
        umfang_hj2_ch: 1200,
        fach_ids: [lgA.fach_id],
        benutzer_kennung: "test@sl",
      });
      const kapsNnHj2 = conn.sqlite
        .prepare(`SELECT plan_id FROM kapazitaet WHERE person_id = ?`)
        .all(nnHj2) as Array<{ plan_id: string }>;
      expect(kapsNnHj2).toEqual([{ plan_id: "2027/28-2" }]);

      // R9: Übergang HJ2 -> auch im aenderungsprotokoll (alt_wert_json UND neu_wert_json!) keine „Geheim-Grund“-Bemerkungen mehr!
      const pktHj2 = leerPaket("2027/28-2", "2028-02-01", "2028-07-31");
      const rk2 = vergleicheImportPaketMitUvPlan(ladePlanAbzugAusDb(conn.db), "2027/28-2", pktHj2);
      uebernehmePlanungZuGueltig(conn, pktHj2, {
        uv_plan_id: "2027/28-2",
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
        bestaetige_abweichungen: rk2.eintraege.filter((e) => e.status !== "ok").map((e) => e.schluessel),
      });
      const protLeaks = conn.sqlite
        .prepare(
          `SELECT COUNT(*) AS c FROM aenderungsprotokoll
           WHERE alt_wert_json LIKE '%Geheim-Grund%' OR neu_wert_json LIKE '%Geheim-Grund%'`,
        )
        .get() as { c: number };
      expect(protLeaks.c).toBe(0);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
