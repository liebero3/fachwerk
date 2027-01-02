import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  aenderungsprotokoll,
  bedarf,
  lerngruppe,
  openFachwerkDb,
  planstand,
  stundentafel,
  toCentihours,
  zuteilung,
} from "@fachwerk/schema";
import {
  aktualisierePersonPlanungsdaten,
  berechneFachDetail,
  berechneKollegiumListe,
  berechneLagebild,
  berechnePersonenblatt,
  berechneStundentafelBedarfsVorschau,
  Fachfehler,
  gekoppelterPlanungsPartner,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  leiteStundentafelAusIstAb,
  speichereStundentafelUndBedarf,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");
const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8")) as Record<string, unknown>;

function frischeMusterschule() {
  const conn = openFachwerkDb(":memory:");
  importiereMusterschuleJson(conn, raw);
  return conn;
}

describe("@fachwerk/fach – Stufe 1a inkl. Regressionstests (P0-2, P1-5, P2-6, P2-10)", () => {
  it("P0-2 / Probe S-A & S-C: Stundentafel-Assistent sperrt Bedarfs-Update auf gültig/abgeschlossen und vermeidet doppelte 05-Zeilen", () => {
    const conn = frischeMusterschule();
    const abzugVorher = ladePlanAbzugAusDb(conn.db);
    const vorschlaege = leiteStundentafelAusIstAb(abzugVorher, "2026/27-1");
    expect(vorschlaege.length).toBeGreaterThan(20);
    // Kanonische Jahrgänge ohne führende Null (P2-6)
    expect(vorschlaege.every((v) => !/^0\d$/.test(v.jahrgang))).toBe(true);

    const eintraege = vorschlaege.map((v) => ({
      aufgabe_id: v.aufgabe_id,
      jahrgang: v.jahrgang,
      wochenstunden_ch: v.vorgeschlagen_ch,
      halbjahre: v.halbjahre,
    }));

    // Bedarfs-Update auf gültigem Plan wird abgewiesen
    expect(() =>
      speichereStundentafelUndBedarf(conn, {
        plan_id: "2026/27-1",
        gueltig_ab: "2026-08-01",
        benutzer_kennung: "test@schule.local",
        bedarf_aktualisieren: true,
        eintraege,
      }),
    ).toThrow(Fachfehler);

    // Ohne Bedarfs-Update darf die Stundentafel gespeichert werden, Bedarfe + zeilenart bleiben unangetastet
    const stAnzahlVorher = conn.db.select().from(stundentafel).all().length;
    const bedarfVorher = conn.db.select().from(bedarf).all();
    const res = speichereStundentafelUndBedarf(conn, {
      plan_id: "2026/27-1",
      gueltig_ab: "2026-08-01",
      benutzer_kennung: "test@schule.local",
      bedarf_aktualisieren: false,
      eintraege,
    });
    expect(res.bedarfe_aktualisiert).toBe(0);
    // Keine doppelten 05/5-Einträge entstanden (P2-6)
    const stNachher = conn.db.select().from(stundentafel).all();
    expect(stNachher.every((s) => !/^0\d$/.test(s.jahrgang))).toBe(true);
    expect(stNachher.length).toBeLessThanOrEqual(stAnzahlVorher + eintraege.length);
    // Bedarfe und zeilenart unverändert
    expect(conn.db.select().from(bedarf).all()).toEqual(bedarfVorher);

    // Probe S-C: Plan auf abgeschlossen -> Bedarfs-Update ebenfalls abgewiesen
    conn.db.update(planstand).set({ art: "abgeschlossen" }).where(eq(planstand.plan_id, "2027/28-1")).run();
    expect(() =>
      speichereStundentafelUndBedarf(conn, {
        plan_id: "2027/28-1",
        gueltig_ab: "2027-08-01",
        benutzer_kennung: "test@schule.local",
        bedarf_aktualisieren: true,
        eintraege: eintraege.slice(0, 1),
      }),
    ).toThrow(Fachfehler);
  });

  it("P0-2 / Probe S-B: Bedarfs-Neuberechnung im Planungsstand bewahrt WP/Förder, schützt unveränderte Zeilen und rechnet Partner-HJ mit", () => {
    const conn = frischeMusterschule();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const vorschlaege = leiteStundentafelAusIstAb(abzug, "2027/28-1");
    const eintraege = vorschlaege.map((v) => ({
      aufgabe_id: v.aufgabe_id,
      jahrgang: v.jahrgang,
      wochenstunden_ch: v.vorgeschlagen_ch,
      halbjahre: v.halbjahre,
    }));

    // Vorschau zeigt beide Halbjahre und den WP/Förder-Anteil (z. B. M hat +12 Std. WP/Förder)
    const vorschau = berechneStundentafelBedarfsVorschau(abzug, "2027/28-1", "2027-08-01", eintraege);
    expect(vorschau.some((v) => v.halbjahr === "2027/28-1")).toBe(true);
    expect(vorschau.some((v) => v.halbjahr === "2027/28-2")).toBe(true);
    const mVorschau = vorschau.find((v) => v.plan_id === "2027/28-1" && v.fach_kuerzel === "M");
    expect(mVorschau?.rest_anteil_ch).toBeGreaterThan(0);

    // Wenn wir eine echte Änderung (+1 Std. in CH Jg. 7) eintragen, werden BEIDE Halbjahre im Jahrespaar aktualisiert
    const ch7 = eintraege.find((e) => e.aufgabe_id === "A_U_CH_S1" && e.jahrgang === "7")!;
    const chVorherHj1 = abzug.bedarfe.find((b) => b.plan_id === "2027/28-1" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch;
    const chVorherHj2 = abzug.bedarfe.find((b) => b.plan_id === "2027/28-2" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch;

    const saveRes = speichereStundentafelUndBedarf(conn, {
      plan_id: "2027/28-1",
      gueltig_ab: "2027-08-01",
      benutzer_kennung: "sl@schule.local",
      bedarf_aktualisieren: true,
      eintraege: [{ ...ch7, wochenstunden_ch: ch7.wochenstunden_ch + toCentihours(1) }],
    });
    expect(saveRes.bedarfe_aktualisiert).toBe(2); // Beide Halbjahre!

    const abzugNachher = ladePlanAbzugAusDb(conn.db);
    const chNachherHj1 = abzugNachher.bedarfe.find((b) => b.plan_id === "2027/28-1" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch;
    const chNachherHj2 = abzugNachher.bedarfe.find((b) => b.plan_id === "2027/28-2" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch;
    expect(chNachherHj1).toBeGreaterThan(chVorherHj1);
    expect(chNachherHj2).toBeGreaterThan(chVorherHj2);
  });

  it("P1-5: weist unmögliche Kalenderdaten (2027-02-31, 0000-99-99) bei Person und Stundentafel ab", () => {
    const conn = frischeMusterschule();
    for (const bad of ["2027-02-31", "0000-99-99", "2027-04-31", "1899-01-01"]) {
      expect(() =>
        aktualisierePersonPlanungsdaten(conn, {
          person_id: "P_002",
          benutzer_kennung: "sl@schule.local",
          befristet_bis: bad,
          abgang_voraussichtlich: null,
          abgang_art: null,
          abgang_sicherheit: null,
        }),
      ).toThrow(Fachfehler);
    }

    expect(() =>
      speichereStundentafelUndBedarf(conn, {
        plan_id: "2026/27-1",
        gueltig_ab: "2027-02-31",
        benutzer_kennung: "sl@schule.local",
        bedarf_aktualisieren: false,
        eintraege: [{ aufgabe_id: "A_U_CH_S1", jahrgang: "7", wochenstunden_ch: 200, halbjahre: "beide" }],
      }),
    ).toThrow(Fachfehler);
  });

  it("erkennt Halbjahreswechsel in Kollegium & Personenblatt und schützt Geburtsdaten", () => {
    const conn = frischeMusterschule();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const liste27 = berechneKollegiumListe(abzug, "2027/28-1");
    expect(liste27.some((z) => z.ist_platzhalter)).toBe(true);
    // HOF hat Feb-1-Wechsel (Zuteilung gilt_bis 2028-01-31 vs. Jahrespaar)
    const blattHof26 = berechnePersonenblatt(abzug, "2026/27-1", "P_001", "2026-10-01");
    expect(blattHof26?.kopfrechnung?.unterrichtssoll_ch).toBe(toCentihours(20));
    expect("geburtsdatum" in blattHof26!.person).toBe(false);

    // P2-3: Verdrängte Vorschläge werden als wirksam_zum_beginn = false gekennzeichnet
    const blattHof27 = berechnePersonenblatt(abzug, "2027/28-1", "P_001", "2027-10-01");
    const wirksamSum = blattHof27!.unterricht
      .filter((u) => u.wirksam_zum_beginn)
      .reduce((a, u) => a + u.deputat_stunden_ch, 0);
    expect(wirksamSum).toBe(toCentihours(23));
  });

  it("aktualisiert gültige Planungsdaten einer Person mit Änderungsprotokoll", () => {
    const conn = frischeMusterschule();
    aktualisierePersonPlanungsdaten(conn, {
      person_id: "P_002",
      benutzer_kennung: "sl@schule.local",
      befristet_bis: "2027-07-31",
      abgang_voraussichtlich: "2027-07-31",
      abgang_art: "Befristungsende",
      abgang_sicherheit: "feststehend",
    });
    const neuAbzug = ladePlanAbzugAusDb(conn.db);
    const p2 = neuAbzug.personen.find((p) => p.person_id === "P_002");
    expect(p2?.befristet_bis).toBe("2027-07-31");
    const logs = conn.db.select().from(aenderungsprotokoll).all();
    expect(logs.some((l) => l.tabelle === "person" && l.datensatz_id === "P_002")).toBe(true);
  });

  it("P2-10 & P2-12: Fachdetail zählt Doppelbesetzung als eingesetzt; Lagebild filtert verwaiste Varianten", () => {
    const conn = frischeMusterschule();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const detailVor = berechneFachDetail(abzug, "2026/27-1", "F_CH")!;
    expect(detailVor.gesamt_soll_ch).toBe(toCentihours(54));

    // Eine zusätzlich qualifizierte Person (falls vorhanden) in Doppelbesetzung setzen -> darf nicht mehr unter zusaetzlich_qualifiziert stehen
    const reserve = detailVor.zusaetzlich_qualifiziert[0];
    if (reserve) {
      const chLg = abzug.lerngruppen.find((l) => l.plan_id === "2026/27-1" && l.aufgabe_id === "A_U_CH_S1")!;
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: chLg.lerngruppe_id,
          person_id: reserve.person_id,
          ebene: "Entscheidung der Schulleitung",
          gilt_ab: "2026-08-01",
          gilt_bis: "2027-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
          zeilenart: "geplant",
          erfasst_quelle: "Test",
          stand: "2026-10-15",
        })
        .run();
      const detailNach = berechneFachDetail(ladePlanAbzugAusDb(conn.db), "2026/27-1", "F_CH")!;
      expect(detailNach.eingesetzt.some((p) => p.person_id === reserve.person_id)).toBe(true);
      expect(detailNach.zusaetzlich_qualifiziert.some((p) => p.person_id === reserve.person_id)).toBe(false);
    }

    // Lagebild: wenn Basisplan 2027/28-1 auf gültig gestellt wird, verschwindet verwaiste Variante V1 aus offenen Vorgängen
    conn.db.update(planstand).set({ art: "gültig" }).where(eq(planstand.plan_id, "2027/28-1")).run();
    const lage = berechneLagebild(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-01");
    expect(lage.offene_vorgaenge.some((v) => v.id === "2027/28-1-V1")).toBe(false);
  });

  it("gemischtes Jahrespaar (1. HJ gültig, 2. HJ Planung): Stundentafel-Assistent schlägt nur das Planungs-HJ vor und aktualisiert ausschließlich dieses", () => {
    const conn = frischeMusterschule();
    // Gemischtes Jahrespaar wie nach Übergang 1. HJ Planung -> gültig:
    // 1. HJ 2027/28 ist gültig, 2. HJ 2027/28 bleibt Planung und führt eigene 2.-HJ-Lerngruppen
    conn.db.update(planstand).set({ art: "gültig" }).where(eq(planstand.plan_id, "2027/28-1")).run();
    const lgsHj1 = conn.db
      .select()
      .from(lerngruppe)
      .where(eq(lerngruppe.plan_id, "2027/28-1"))
      .all()
      .filter((lg) => lg.gilt_in !== "nur 1. HJ");
    for (const lg of lgsHj1) {
      conn.db
        .insert(lerngruppe)
        .values({
          ...lg,
          lerngruppe_id: `HJ2_${lg.lerngruppe_id}`,
          plan_id: "2027/28-2",
        })
        .run();
    }

    const abzugVorher = ladePlanAbzugAusDb(conn.db);
    const planHj2 = abzugVorher.planstaende.find((p) => p.plan_id === "2027/28-2")!;
    // Kein gekoppelter Planungs-Partner im gemischten Paar -> gueltigAbDefault bleibt Beginn des 2. HJ (2028-02-01)
    expect(gekoppelterPlanungsPartner(abzugVorher.planstaende, planHj2)).toBeNull();

    const vorschlaege = leiteStundentafelAusIstAb(abzugVorher, "2027/28-2");
    expect(vorschlaege.length).toBeGreaterThan(20);
    const eintraege = vorschlaege.map((v) => ({
      aufgabe_id: v.aufgabe_id,
      jahrgang: v.jahrgang,
      wochenstunden_ch: v.vorgeschlagen_ch,
      halbjahre: v.halbjahre,
    }));

    // Vorschau umfasst ausschließlich das offene Planungs-2. HJ
    const vorschau = berechneStundentafelBedarfsVorschau(abzugVorher, "2027/28-2", "2028-02-01", eintraege);
    expect(vorschau.length).toBeGreaterThan(0);
    expect([...new Set(vorschau.map((z) => z.plan_id))]).toEqual(["2027/28-2"]);

    // Speichern + Bedarf aktualisieren im 2. HJ gelingt trotz gültigem 1. HJ und berührt das 1. HJ nicht
    const ch7 = eintraege.find((e) => e.aufgabe_id === "A_U_CH_S1" && e.jahrgang === "7")!;
    const chVorherHj1 = abzugVorher.bedarfe.find((b) => b.plan_id === "2027/28-1" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch;
    const chVorherHj2 = abzugVorher.bedarfe.find((b) => b.plan_id === "2027/28-2" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch;

    const saveRes = speichereStundentafelUndBedarf(conn, {
      plan_id: "2027/28-2",
      gueltig_ab: "2028-02-01",
      benutzer_kennung: "sl@schule.local",
      bedarf_aktualisieren: true,
      eintraege: [{ ...ch7, wochenstunden_ch: ch7.wochenstunden_ch + toCentihours(1) }],
    });
    expect(saveRes.bedarfe_aktualisiert).toBe(1);

    const abzugNachher = ladePlanAbzugAusDb(conn.db);
    expect(
      abzugNachher.bedarfe.find((b) => b.plan_id === "2027/28-1" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch,
    ).toBe(chVorherHj1);
    expect(
      abzugNachher.bedarfe.find((b) => b.plan_id === "2027/28-2" && b.aufgabe_id === "A_U_CH_S1")!.soll_stunden_ch,
    ).toBeGreaterThan(chVorherHj2);
  });
});
