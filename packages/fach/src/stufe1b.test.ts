import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, toCentihours, zuteilung } from "@fachwerk/schema";
import {
  berechneAusschreibungsgrundlagen,
  berechneFachbilanz,
  berechneKollegiumListe,
  berechneMehrjahresVorschau,
  entferneVarianteDelta,
  erstelleDeltaVariante,
  Fachfehler,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  loeschePrognoseszenario,
  pruefeUvAbgleich,
  speicherePrognoseszenario,
  speichereVarianteZuteilungDelta,
  uebernehmeDeltaVariante,
  vergleicheVarianteMitHauptplan,
  verwerfeDeltaVariante,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");
const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8")) as Record<string, unknown>;

describe("@fachwerk/fach – Stufe 1b inkl. Regressionstests (P0-1, P1-1..P1-5, P2-4..P2-8)", () => {
  it("P0-1 / Probe V-A & V-B: Vorschau === Übernahme über BEIDE Halbjahre, kein Aufreißen im Partner-HJ", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fachwerk-p01-"));
    try {
      // Probe V-A: Variante auf 1. HJ, ganzjährige Lerngruppe LG_0544 nur im 1. HJ umbesetzt
      const connA = openFachwerkDb(path.join(tmpDir, "a.sqlite"));
      importiereMusterschuleJson(connA, raw);
      const abzugA0 = ladePlanAbzugAusDb(connA.db);
      const lg544Zut = abzugA0.zuteilungen.find((z) => z.lerngruppe_id === "LG_0544" && !z.doppelbesetzung)!;
      const altPerson = lg544Zut.person_id;
      const unbesetztHj2Vor = berechneFachbilanz(abzugA0, "2027/28-2").reduce((a, z) => a + z.unbesetzt_ch, 0);

      const vA = erstelleDeltaVariante(connA, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "Nur 1. HJ Test",
        benutzer_kennung: "sl@schule.local",
      });
      speichereVarianteZuteilungDelta(connA, {
        variante_plan_id: vA.variante_plan_id,
        lerngruppe_id: "LG_0544",
        person_id: "P_001",
        ersetzt_person_id: altPerson,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        wochenstunden_ch: lg544Zut.wochenstunden_ch,
        deputat_stunden_ch: lg544Zut.deputat_stunden_ch,
        benutzer_kennung: "sl@schule.local",
      });

      const abzugVorUebernahmeA = ladePlanAbzugAusDb(connA.db);
      const vglA = vergleicheVarianteMitHauptplan(abzugVorUebernahmeA, vA.variante_plan_id)!;
      // Partner-Halbjahr bleibt unberührt!
      expect(vglA.partner_vergleich?.betroffene_faecher).toHaveLength(0);

      uebernehmeDeltaVariante(connA, {
        variante_plan_id: vA.variante_plan_id,
        backup_dir: path.join(tmpDir, "bA"),
        benutzer_kennung: "sl@schule.local",
      });
      const abzugNachA = ladePlanAbzugAusDb(connA.db);
      const unbesetztHj2Nach = berechneFachbilanz(abzugNachA, "2027/28-2").reduce((a, z) => a + z.unbesetzt_ch, 0);
      // Partner-HJ wurde NICHT aufgerissen!
      expect(unbesetztHj2Nach).toBe(unbesetztHj2Vor);
      // Ergebnis im 1. HJ entspricht exakt dem Vergleich
      const hofNachA = berechneKollegiumListe(abzugNachA, "2027/28-1").find((p) => p.person_id === "P_001")!;
      const hofVglA = vglA.betroffene_personen.find((p) => p.person_id === "P_001")!;
      expect(hofNachA.unterricht_ist_ch + hofNachA.doppelbesetzung_ch).toBe(hofVglA.neu_ist_ch);
      connA.sqlite.close();

      // Probe V-B: Variante auf 2. HJ, Wechsel ab 2028-02-01 -> 1. HJ bleibt 100 % intakt!
      const connB = openFachwerkDb(path.join(tmpDir, "b.sqlite"));
      importiereMusterschuleJson(connB, raw);
      const abzugB0 = ladePlanAbzugAusDb(connB.db);
      const unbesetztHj1Vor = berechneFachbilanz(abzugB0, "2027/28-1").reduce((a, z) => a + z.unbesetzt_ch, 0);

      const vB = erstelleDeltaVariante(connB, {
        basis_plan_id: "2027/28-2",
        bezeichnung: "Wechsel ab 2. HJ",
        benutzer_kennung: "sl@schule.local",
      });
      speichereVarianteZuteilungDelta(connB, {
        variante_plan_id: vB.variante_plan_id,
        lerngruppe_id: "LG_0544",
        person_id: "P_001",
        ersetzt_person_id: altPerson,
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: lg544Zut.wochenstunden_ch,
        deputat_stunden_ch: lg544Zut.deputat_stunden_ch,
        benutzer_kennung: "sl@schule.local",
      });

      const vglB = vergleicheVarianteMitHauptplan(ladePlanAbzugAusDb(connB.db), vB.variante_plan_id)!;
      expect(vglB.partner_vergleich?.betroffene_faecher).toHaveLength(0);

      uebernehmeDeltaVariante(connB, {
        variante_plan_id: vB.variante_plan_id,
        backup_dir: path.join(tmpDir, "bB"),
        benutzer_kennung: "sl@schule.local",
      });
      const abzugNachB = ladePlanAbzugAusDb(connB.db);
      const unbesetztHj1Nach = berechneFachbilanz(abzugNachB, "2027/28-1").reduce((a, z) => a + z.unbesetzt_ch, 0);
      // 1. HJ wurde NICHT beschädigt!
      expect(unbesetztHj1Nach).toBe(unbesetztHj1Vor);
      // Und 2. HJ entspricht exakt dem Vergleich
      const hofNachB2 = berechneKollegiumListe(abzugNachB, "2027/28-2").find((p) => p.person_id === "P_001")!;
      const hofVglB2 = vglB.betroffene_personen.find((p) => p.person_id === "P_001")!;
      expect(hofNachB2.unterricht_ist_ch + hofNachB2.doppelbesetzung_ch).toBe(hofVglB2.neu_ist_ch);
      connB.sqlite.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P1-1, P1-2 & P2-4 / Probe V-C & V-D: weist Fremdplan-Lerngruppen, Fantasie-IDs, Konflikte (409) & veraltete Version ab ohne Backup-Flut", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fachwerk-p11-"));
    try {
      const backupDir = path.join(tmpDir, "backups");
      const conn = openFachwerkDb(path.join(tmpDir, "test.sqlite"));
      importiereMusterschuleJson(conn, raw);

      const v = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "Validierungstest",
        benutzer_kennung: "sl@schule.local",
      });

      // Lerngruppe aus gültigem Plan 2026/27-1 abweisen
      expect(() =>
        speichereVarianteZuteilungDelta(conn, {
          variante_plan_id: v.variante_plan_id,
          lerngruppe_id: "LG_0001",
          person_id: "P_001",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          benutzer_kennung: "sl@schule.local",
        }),
      ).toThrow(Fachfehler);

      // Fantasie-IDs und gilt_ab > gilt_bis abweisen
      expect(() =>
        speichereVarianteZuteilungDelta(conn, {
          variante_plan_id: v.variante_plan_id,
          lerngruppe_id: "GIBTSNICHT",
          person_id: "NIEMAND",
          gilt_ab: "2030-01-01",
          gilt_bis: "2020-01-01",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          benutzer_kennung: "sl@schule.local",
        }),
      ).toThrow(Fachfehler);

      // Unbekannte aenderung_id beim Entfernen -> 404 Fachfehler
      expect(() =>
        entferneVarianteDelta(conn, {
          variante_plan_id: v.variante_plan_id,
          aenderung_id: "VA_GIBTSNICHT",
          benutzer_kennung: "sl@schule.local",
        }),
      ).toThrow(Fachfehler);

      // Unbekannte Variante beim Übernehmen -> 404 UND kein Backup angelegt (P2-4)!
      expect(() =>
        uebernehmeDeltaVariante(conn, {
          variante_plan_id: "NICHT_EXISTENT",
          backup_dir: backupDir,
          benutzer_kennung: "sl@schule.local",
        }),
      ).toThrow(Fachfehler);
      expect(fs.existsSync(backupDir)).toBe(false);

      // Probe V-D: Hauptplan-Konflikt verhindert Übernahme mit 409 (keine stille Doppelbesetzung!)
      speichereVarianteZuteilungDelta(conn, {
        variante_plan_id: v.variante_plan_id,
        lerngruppe_id: "LG_0855",
        person_id: "P_055",
        ersetzt_person_id: "P_001",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: 500,
        deputat_stunden_ch: 500,
        benutzer_kennung: "sl@schule.local",
      });
      // Hauptplan ändert zwischenzeitlich P_001 -> P_010 an LG_0855
      conn.db
        .update(zuteilung)
        .set({ person_id: "P_010" })
        .where(and(eq(zuteilung.lerngruppe_id, "LG_0855"), eq(zuteilung.person_id, "P_001")))
        .run();

      const vglKonflikt = vergleicheVarianteMitHauptplan(ladePlanAbzugAusDb(conn.db), v.variante_plan_id)!;
      expect(vglKonflikt.hauptplan_konflikte_anzahl).toBe(1);

      let caught: unknown = null;
      try {
        uebernehmeDeltaVariante(conn, {
          variante_plan_id: v.variante_plan_id,
          backup_dir: backupDir,
          benutzer_kennung: "sl@schule.local",
        });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeInstanceOf(Fachfehler);
      expect((caught as Fachfehler).status).toBe(409);
      expect(fs.existsSync(backupDir)).toBe(false); // P2-4: kein Backup bei Konflikt

      // Veraltete erwartete_basis_version auf V1 -> 409
      let verErr: unknown = null;
      try {
        uebernehmeDeltaVariante(conn, {
          variante_plan_id: "2027/28-1-V1",
          backup_dir: backupDir,
          benutzer_kennung: "sl@schule.local",
          erwartete_basis_version: 999,
        });
      } catch (e) {
        verErr = e;
      }
      expect(verErr).toBeInstanceOf(Fachfehler);
      expect((verErr as Fachfehler).status).toBe(409);

      verwerfeDeltaVariante(conn, { variante_plan_id: v.variante_plan_id, benutzer_kennung: "sl@schule.local" });
      conn.sqlite.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P1-3 / Probe M-A: Mehrjahresvorschau erfüllt bei t=0 exakt die Soll-Invariante (inkl. WP/Förder & VTF/PJK/ZK)", () => {
    const conn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(conn, raw);
    const abzug = ladePlanAbzugAusDb(conn.db);
    const bilanz = berechneFachbilanz(abzug, "2026/27-1");

    for (const fachId of ["F_D", "F_M", "F_E", "F_IF", "F_GE", "F_CH"]) {
      const sollSek1 = bilanz.find((z) => z.fach_id === fachId && z.stufe === "Sek I")?.soll_ch ?? 0;
      const sollSek2 = bilanz.find((z) => z.fach_id === fachId && z.stufe === "Sek II")?.soll_ch ?? 0;
      const v = berechneMehrjahresVorschau(abzug, "2026/27-1", fachId, "sz_5z", 7)!;
      expect(v.jahre[0]!.sek1_bedarf_ch).toBe(sollSek1);
      expect(v.jahre[0]!.sek2_min_ch).toBe(sollSek2);
      expect(v.jahre[0]!.sek2_max_standard_ch).toBe(sollSek2);
      expect(v.jahre[0]!.gesamt_min_ch).toBe(sollSek1 + sollSek2);
    }

    // Szenario-Unterschied 5z vs 4z für Chemie
    const v5 = berechneMehrjahresVorschau(abzug, "2026/27-1", "F_CH", "sz_5z", 7)!;
    const v4 = berechneMehrjahresVorschau(abzug, "2026/27-1", "F_CH", "sz_4z_2027", 7)!;
    expect(v5.jahre[6]!.sek1_bedarf_ch).toBe(toCentihours(40));
    expect(v4.jahre[6]!.sek1_bedarf_ch).toBe(toCentihours(32));
    for (const j of v5.jahre) {
      expect(j.sek2_min_ch).toBeLessThanOrEqual(j.sek2_max_standard_ch);
      expect(j.sek2_max_standard_ch).toBeLessThanOrEqual(j.sek2_max_konservativ_ch);
    }
  });

  it("P1-4 & P2-7/8: Mehrjahresvorschau unterscheidet 1. HJ vs. 2. HJ, meldet Rückfälle und trennt Platzhalter", () => {
    const conn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(conn, raw);
    const abzug = ladePlanAbzugAusDb(conn.db);

    const vHj1 = berechneMehrjahresVorschau(abzug, "2027/28-1", "F_PH", "sz_5z", 3)!;
    const vHj2 = berechneMehrjahresVorschau(abzug, "2027/28-2", "F_PH", "sz_5z", 3)!;
    expect(vHj1.bezugs_halbjahr).toBe("1. HJ");
    expect(vHj2.bezugs_halbjahr).toBe("2. HJ");

    // Randfall ohne Jahrgangsgerüst -> kein NaN, klare Annahmen-Hinweise
    const leerGeruest = { ...abzug, jahrgangsgerueste: [] };
    const vLeer = berechneMehrjahresVorschau(leerGeruest, "2026/27-1", "F_CH", "sz_5z", 3)!;
    expect(vLeer.annahmen_hinweise.length).toBeGreaterThan(0);
    expect(Number.isFinite(vLeer.jahre[3]!.gesamt_min_ch)).toBe(true);
  });

  it("Ausschreibungsgrundlagen schützen Klasse 2 und prüfen Szenario-Validierung inkl. Löschen (P1-5, P2-6, P2-12)", () => {
    const conn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(conn, raw);
    const abzug = ladePlanAbzugAusDb(conn.db);

    const grundlagen = berechneAusschreibungsgrundlagen(abzug, "2026/27-1", "F_CH", "sz_5z", 3)!;
    expect(grundlagen.aufgaben_kritisch.some((a) => a.aufgabe_id === "A_GVP_GEFAHR")).toBe(true);
    for (const a of [...grundlagen.aufgaben_kritisch, ...grundlagen.aufgaben_mit_reserve]) {
      expect(a.interessierte).toHaveLength(0);
    }

    // Ungültiges Schuljahr 2027/99 abweisen
    expect(() =>
      speicherePrognoseszenario(conn, {
        bezeichnung: "Ungültig",
        ist_standard: false,
        kurs_max_gk: 28,
        kurs_max_lk: 24,
        eingangsprognosen: [{ schuljahr: "2027/99", zuege: 4, schuelerzahl: 108, grundlage: "Test" }],
        uebergangsannahmen: [],
        benutzer_kennung: "sl@schule.local",
      }),
    ).toThrow(Fachfehler);

    // Doppelte Jahrgänge "5" und "05" abweisen
    expect(() =>
      speicherePrognoseszenario(conn, {
        bezeichnung: "Doppelt",
        ist_standard: false,
        kurs_max_gk: 28,
        kurs_max_lk: 24,
        eingangsprognosen: [],
        uebergangsannahmen: [
          { ziel_jahrgang: "5", verbleib_faktor: 1, zuzug_extern: 0, grundlage: "A" },
          { ziel_jahrgang: "05", verbleib_faktor: 1, zuzug_extern: 0, grundlage: "B" },
        ],
        benutzer_kennung: "sl@schule.local",
      }),
    ).toThrow(Fachfehler);

    // Gültiges Szenario anlegen und löschen
    const saved = speicherePrognoseszenario(conn, {
      bezeichnung: "Temporäres Vergleichsszenario",
      ist_standard: false,
      kurs_max_gk: 27,
      kurs_max_lk: 22,
      eingangsprognosen: [{ schuljahr: "2027/28", zuege: 3, schuelerzahl: 81, grundlage: "Annahme" }],
      uebergangsannahmen: [{ ziel_jahrgang: "EF", verbleib_faktor: 0.92, zuzug_extern: 15, grundlage: "Mittelwert" }],
      benutzer_kennung: "sl@schule.local",
    });
    expect(ladePlanAbzugAusDb(conn.db).prognoseszenarien?.some((s) => s.szenario_id === saved.szenario_id)).toBe(true);
    loeschePrognoseszenario(conn, { szenario_id: saved.szenario_id, benutzer_kennung: "sl@schule.local" });
    expect(ladePlanAbzugAusDb(conn.db).prognoseszenarien?.some((s) => s.szenario_id === saved.szenario_id)).toBe(false);
  });

  it("Abnahmeprobe Übernahme von 2027/28-1-V1 entspricht bitgenau dem Vergleich", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fachwerk-v1-"));
    try {
      const conn = openFachwerkDb(path.join(tmpDir, "v1.sqlite"));
      importiereMusterschuleJson(conn, raw);
      const abzugVor = ladePlanAbzugAusDb(conn.db);
      const vgl = vergleicheVarianteMitHauptplan(abzugVor, "2027/28-1-V1")!;
      const res = uebernehmeDeltaVariante(conn, {
        variante_plan_id: "2027/28-1-V1",
        backup_dir: path.join(tmpDir, "backups"),
        benutzer_kennung: "sl@schule.local",
      });
      expect(res.angewandte_deltas).toBe(1);
      expect(fs.existsSync(path.join(tmpDir, "backups", res.backup_datei))).toBe(true);

      const abzugNach = ladePlanAbzugAusDb(conn.db);
      const hofNach = berechneKollegiumListe(abzugNach, "2027/28-1").find((p) => p.kuerzel === "HOF")!;
      expect(hofNach.unterricht_ist_ch).toBe(toCentihours(18));
      const checkNach = pruefeUvAbgleich(abzugNach, "2027/28-1");
      expect(checkNach.salden.get("P_001")?.ist_ch).toBe(toCentihours(18));
      expect(vgl.betroffene_personen.find((p) => p.kuerzel === "HOF")?.neu_ist_ch).toBe(toCentihours(18));
      conn.sqlite.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
