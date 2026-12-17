import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, toCentihours } from "@fachwerk/schema";
import {
  berechneAusschreibungsgrundlagen,
  berechneMehrjahresVorschau,
  entferneVarianteDelta,
  erstelleDeltaVariante,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  speicherePrognoseszenario,
  speichereVarianteZuteilungDelta,
  uebernehmeDeltaVariante,
  vergleicheVarianteMitHauptplan,
  verwerfeDeltaVariante,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");

describe("@fachwerk/fach – Stufe 1b (Mehrjahresvorschau, Korridor, Ausschreibung, Delta-Varianten, Szenarien)", () => {
  const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8")) as Record<string, unknown>;

  it("berechnet 7-Jahres-Vorschau Chemie mit Ganzkurs-Korridor und Szenario-Unterschied (5z vs. 4z)", () => {
    const conn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(conn, raw);
    const abzug = ladePlanAbzugAusDb(conn.db);

    const v5 = berechneMehrjahresVorschau(abzug, "2026/27-1", "F_CH", "sz_5z", 7);
    const v4 = berechneMehrjahresVorschau(abzug, "2026/27-1", "F_CH", "sz_4z_2027", 7);
    expect(v5).not.toBeNull();
    expect(v4).not.toBeNull();
    expect(v5!.jahre).toHaveLength(8); // t=0..7
    expect(v5!.hat_stundentafel).toBe(true);
    expect(v5!.hat_sek2_kurse).toBe(true);

    // Jahr +2 (2028/29): Jg 7-8 fünfzügig, Jg 9-10 vierzügig -> (5+5+4+4)*2 = 36 Std. Sek I
    expect(v5!.jahre[2]!.sek1_bedarf_ch).toBe(toCentihours(36));
    // Jahr +6 (2032/33): im 5z-Szenario alle Sek-I-Jahrgänge 5-zügig (40 Std.), im 4z-Szenario wieder 4-zügig (32 Std.)
    expect(v5!.jahre[6]!.sek1_bedarf_ch).toBe(toCentihours(40));
    expect(v4!.jahre[6]!.sek1_bedarf_ch).toBe(toCentihours(32));

    // Ganzkurs-Korridor-Invariante in jedem Jahr
    for (const j of v5!.jahre) {
      expect(j.sek2_min_ch).toBeLessThanOrEqual(j.sek2_max_standard_ch);
      expect(j.sek2_max_standard_ch).toBeLessThanOrEqual(j.sek2_max_konservativ_ch);
    }

    // Abgang HOF (angekündigt) taucht in Abgangsliste auf und erzeugt ab 2028/29 sichere Lücke
    expect(v5!.abgaenge.some((a) => a.kuerzel === "HOF" && a.abgang_sicherheit === "angekündigt")).toBe(true);
    expect(v5!.jahre[2]!.wegfall_angekuendigt_ch).toBeGreaterThan(0);
    expect(v5!.jahre[2]!.luecke_sicher_min_ch).toBeGreaterThan(0);
  });

  it("führt Grundlagen der Ausschreibung (Fach + Sonderaufgaben) zusammen und schützt Klasse 2", () => {
    const conn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(conn, raw);
    const abzug = ladePlanAbzugAusDb(conn.db);

    const grundlagen = berechneAusschreibungsgrundlagen(abzug, "2026/27-1", "F_CH", "sz_5z", 3);
    expect(grundlagen).not.toBeNull();
    expect(grundlagen!.max_luecke_sicher_max_ch).toBeGreaterThan(0);
    expect(
      grundlagen!.aufgaben_kritisch.some(
        (a) => a.aufgabe_id === "A_GVP_GEFAHR" && a.einzelabhaengig_ohne_reserve,
      ),
    ).toBe(true);
    // Selbstauskunft ist standardmäßig aus -> keine Klasse-2-Interessierten
    for (const a of [...grundlagen!.aufgaben_kritisch, ...grundlagen!.aufgaben_mit_reserve]) {
      expect(a.interessierte).toHaveLength(0);
    }
  });

  it("vergleicht, erstellt, übernimmt (mit VACUUM INTO Backup) und verwirft Delta-Varianten", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fachwerk-st1b-"));
    try {
      const dbFile = path.join(tmpDir, "test.sqlite");
      const backupDir = path.join(tmpDir, "backups");
      const conn = openFachwerkDb(dbFile);
      importiereMusterschuleJson(conn, raw);
      const abzug = ladePlanAbzugAusDb(conn.db);

      // Varianten auf gültigem Planstand sind verboten
      expect(() =>
        erstelleDeltaVariante(conn, {
          basis_plan_id: "2026/27-1",
          bezeichnung: "Unzulässig",
          benutzer_kennung: "sl@schule.local",
        }),
      ).toThrow(/Planung/);

      // Vergleich der vorhandenen Musterschul-Variante V1
      const vgl = vergleicheVarianteMitHauptplan(abzug, "2027/28-1-V1");
      expect(vgl).not.toBeNull();
      expect(vgl!.deltas).toHaveLength(1);
      expect(vgl!.betroffene_personen.some((p) => p.kuerzel === "HOF" && p.neu_ist_ch === toCentihours(18))).toBe(true);
      expect(vgl!.betroffene_personen.some((p) => p.kuerzel === "P55" || p.person_id === "P_055")).toBe(true);
      expect(vgl!.geloeste_konflikte.length).toBeGreaterThan(0);

      // Neue Variante anlegen, Delta hinzufügen & wieder entfernen, dann verwerfen
      const neu = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "Testvariante",
        benutzer_kennung: "sl@schule.local",
      });
      const delta = speichereVarianteZuteilungDelta(conn, {
        variante_plan_id: neu.variante_plan_id,
        lerngruppe_id: "LG_0855",
        person_id: "P_055",
        ersetzt_person_id: "P_001",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: toCentihours(5),
        deputat_stunden_ch: toCentihours(5),
        begruendung: "Test",
        benutzer_kennung: "sl@schule.local",
      });
      entferneVarianteDelta(conn, {
        variante_plan_id: neu.variante_plan_id,
        aenderung_id: delta.aenderung_id,
        benutzer_kennung: "sl@schule.local",
      });
      verwerfeDeltaVariante(conn, {
        variante_plan_id: neu.variante_plan_id,
        benutzer_kennung: "sl@schule.local",
      });

      // Übernahme von 2027/28-1-V1 in Hauptplan inkl. Vorab-Backup
      const res = uebernehmeDeltaVariante(conn, {
        variante_plan_id: "2027/28-1-V1",
        backup_dir: backupDir,
        benutzer_kennung: "sl@schule.local",
      });
      expect(res.angewandte_deltas).toBe(1);
      expect(fs.existsSync(path.join(backupDir, res.backup_datei))).toBe(true);

      // Hauptplan trägt nun das übernommene Ergebnis (HOF 18 Std.), Variante ist entfernt
      const abzugNachher = ladePlanAbzugAusDb(conn.db);
      expect(abzugNachher.planstaende.some((p) => p.plan_id === "2027/28-1-V1")).toBe(false);
      const vglNachher = vergleicheVarianteMitHauptplan(abzugNachher, "2027/28-1-V1");
      expect(vglNachher).toBeNull();
      conn.sqlite.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("speichert ein neues Prognoseszenario mit Eingangsprognosen und Übergangsannahmen", () => {
    const conn = openFachwerkDb(":memory:");
    importiereMusterschuleJson(conn, raw);

    const saved = speicherePrognoseszenario(conn, {
      bezeichnung: "Dreizügiger Rückgang",
      beschreibung: "Test-Vergleichsszenario",
      ist_standard: false,
      kurs_max_gk: 27,
      kurs_max_lk: 22,
      eingangsprognosen: [
        { schuljahr: "2027/28", zuege: 3, schuelerzahl: 81, grundlage: "Annahme" },
      ],
      uebergangsannahmen: [
        { ziel_jahrgang: "EF", verbleib_faktor: 0.92, zuzug_extern: 15, grundlage: "Mittelwert" },
      ],
      benutzer_kennung: "sl@schule.local",
    });

    const abzug = ladePlanAbzugAusDb(conn.db);
    expect(abzug.prognoseszenarien?.some((s) => s.szenario_id === saved.szenario_id)).toBe(true);
    expect(abzug.eingangsprognosen?.some((e) => e.szenario_id === saved.szenario_id && e.zuege === 3)).toBe(true);
  });
});
