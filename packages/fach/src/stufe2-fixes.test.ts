import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import {
  lokalesDatumAusZeitstempelDe as portalLokalesDatumAusZeitstempelDe,
  lokalesDatumDe as portalLokalesDatumDe,
} from "@fachwerk/portal-paket";
import {
  lokalesDatumAusZeitstempelDe as portalClientLokalesDatumAusZeitstempelDe,
  lokalesDatumDe as portalClientLokalesDatumDe,
} from "@fachwerk/portal-paket/client";
import {
  aufgabe,
  fach,
  fachrahmen,
  kapazitaet,
  lerngruppe,
  openFachwerkDb,
  person,
  planstand,
  toCentihours,
  zuteilung,
  type ImportPaketV1,
} from "@fachwerk/schema";
import {
  addDaysIso,
  berechneErweiterteUvKonflikte,
  berechneKollegiumListe,
  berechneLagebild,
  berechnePersonenblatt,
  berechneUvWorkspace,
  berechneWeg1Uebergabeliste,
  EBENE_ENTSCHEIDUNG,
  entferneFachrahmen,
  ermittleJahrespaar,
  ermittleWirksameZuteilungen,
  erstelleDeltaVariante,
  erstelleGvpFassung,
  erstelleUvSnapshot,
  erzeugeFachschaftsExcel,
  Fachfehler,
  importiereMusterschuleJson,
  istGueltigesIsoDatum,
  ladePlanAbzugAusDb,
  lokalesDatumAusZeitstempelDe,
  lokalesDatumDe,
  pruefeFachschaftsExcel,
  pruefeUvAbgleich,
  sammelVorbelegungAusVorgaenger,
  speichereFachrahmen,
  speichereUvEntscheidung,
  speichereVarianteZuteilungDelta,
  standardZeitraumFuerLerngruppe,
  uebernehmeDeltaVariante,
  uebernehmePlanungZuGueltig,
  vergleicheImportPaketMitUvPlan,
  vergleicheVarianteMitHauptplan,
} from "./index.ts";

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

function baueJahrespaarDb(
  artHj1: "gültig" | "Planung" | "abgeschlossen",
  artHj2: "gültig" | "Planung" | "abgeschlossen",
) {
  const conn = openFachwerkDb(":memory:");
  const stand = "2027-08-15";
  const quelle = { erfasst_quelle: "Test", stand };

  conn.db
    .insert(planstand)
    .values([
      {
        plan_id: "2027/28-1",
        halbjahr: "2027/28-1",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        art: artHj1,
        partner_plan_id: null,
        bezeichnung: "HJ1",
        ...quelle,
      },
      {
        plan_id: "2027/28-2",
        halbjahr: "2027/28-2",
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        art: artHj2,
        partner_plan_id: "2027/28-1",
        bezeichnung: "HJ2",
        ...quelle,
      },
    ])
    .run();
  conn.db
    .update(planstand)
    .set({ partner_plan_id: "2027/28-2" })
    .where(eq(planstand.plan_id, "2027/28-1"))
    .run();

  conn.db
    .insert(fach)
    .values([
      { fach_id: "F_M", kuerzel: "M", bezeichnung: "Mathematik", ...quelle },
      { fach_id: "F_CH", kuerzel: "CH", bezeichnung: "Chemie", ...quelle },
    ])
    .run();

  conn.db
    .insert(aufgabe)
    .values([
      { aufgabe_id: "A_M_S1", bezeichnung: "Mathematik Sek I", art: "Unterricht", fach_id: "F_M", stufe: "Sek I", ...quelle },
      { aufgabe_id: "A_M_S2", bezeichnung: "Mathematik Sek II", art: "Unterricht", fach_id: "F_M", stufe: "Sek II", ...quelle },
      { aufgabe_id: "A_CH_S1", bezeichnung: "Chemie Sek I", art: "Unterricht", fach_id: "F_CH", stufe: "Sek I", ...quelle },
    ])
    .run();

  conn.db
    .insert(person)
    .values([
      { person_id: "P1", kuerzel: "ALP", name: "Alpha", vorname: "Alex", personalgruppe: "Lehrkraft", ...quelle },
      { person_id: "P2", kuerzel: "BET", name: "Beta", vorname: "Bettina", personalgruppe: "Lehrkraft", ...quelle },
    ])
    .run();

  conn.db
    .insert(kapazitaet)
    .values([
      {
        person_id: "P1",
        plan_id: "2027/28-1",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        einheit: "Unterrichtsstunden",
        umfang_ch: 600,
        ...quelle,
      },
      {
        person_id: "P2",
        plan_id: "2027/28-1",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        einheit: "Unterrichtsstunden",
        umfang_ch: 300,
        ...quelle,
      },
      {
        person_id: "P1",
        plan_id: "2027/28-2",
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        einheit: "Unterrichtsstunden",
        umfang_ch: 400,
        ...quelle,
      },
      {
        person_id: "P2",
        plan_id: "2027/28-2",
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        einheit: "Unterrichtsstunden",
        umfang_ch: 500,
        ...quelle,
      },
    ])
    .run();

  return conn;
}

describe("Korrektheits-Fixes (UV-Jahrespaar gemischt, Fachrahmen-Version, lokalesDatumDe)", () => {
  it("Fix 1a: Gemischtes Jahrespaar (1. HJ gültig + 2. HJ Planung) zählt keine Partner-Lerngruppen oder fremden Fachrahmen mit", () => {
    const conn = baueJahrespaarDb("gültig", "Planung");
    const quelle = { erfasst_quelle: "Test", stand: "2027-08-15" };
    try {
      conn.db
        .insert(lerngruppe)
        .values([
          // 1. HJ (gültig): eigener Bestand inkl. beide, nur 1. HJ und einer nicht passenden Epoche nur 2. HJ
          {
            lerngruppe_id: "LG_H1_BEIDE",
            plan_id: "2027/28-1",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_EP1",
            plan_id: "2027/28-1",
            aufgabe_id: "A_CH_S1",
            jahrgang: "7",
            bezeichnung: "7a",
            klassen_kuerzel: "7a",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "nur 1. HJ",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_KURS",
            plan_id: "2027/28-1",
            aufgabe_id: "A_M_S2",
            jahrgang: "EF",
            bezeichnung: "EF-M-GK1",
            kursart: "GK",
            wochenstunden_ch: 300,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_NUR_HJ2",
            plan_id: "2027/28-1",
            aufgabe_id: "A_CH_S1",
            jahrgang: "8",
            bezeichnung: "8x",
            klassen_kuerzel: "8x",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "nur 2. HJ",
            ...quelle,
          },
          // 2. HJ (Planung): eigener Bestand inkl. beide, nur 2. HJ und einer nicht passenden Epoche nur 1. HJ
          {
            lerngruppe_id: "LG_H2_BEIDE",
            plan_id: "2027/28-2",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_EP2",
            plan_id: "2027/28-2",
            aufgabe_id: "A_CH_S1",
            jahrgang: "7",
            bezeichnung: "7b",
            klassen_kuerzel: "7b",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "nur 2. HJ",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_KURS",
            plan_id: "2027/28-2",
            aufgabe_id: "A_M_S2",
            jahrgang: "EF",
            bezeichnung: "EF-M-GK1",
            kursart: "GK",
            wochenstunden_ch: 300,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_NUR_HJ1",
            plan_id: "2027/28-2",
            aufgabe_id: "A_CH_S1",
            jahrgang: "8",
            bezeichnung: "8y",
            klassen_kuerzel: "8y",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "nur 1. HJ",
            ...quelle,
          },
        ])
        .run();

      conn.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG_H1_BEIDE",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_EP1",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 200,
            deputat_stunden_ch: 200,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_KURS",
            person_id: "P2",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 300,
            deputat_stunden_ch: 300,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_BEIDE",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_EP2",
            person_id: "P2",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 200,
            deputat_stunden_ch: 200,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_KURS",
            person_id: "P2",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 300,
            deputat_stunden_ch: 300,
            ...quelle,
          },
        ])
        .run();

      // Je ein abweichender Fachrahmen pro Halbjahr (darf nicht ins jeweils andere Halbjahr durchschlagen)
      conn.db
        .insert(fachrahmen)
        .values([
          {
            person_id: "P1",
            plan_id: "2027/28-1",
            fach_id: "F_M",
            stufe: "alle",
            stunden_soll_ch: 1000,
            toleranz_ch: 0,
            ...quelle,
          },
          {
            person_id: "P2",
            plan_id: "2027/28-2",
            fach_id: "F_M",
            stufe: "alle",
            stunden_soll_ch: 1000,
            toleranz_ch: 0,
            ...quelle,
          },
        ])
        .run();

      const abzug = ladePlanAbzugAusDb(conn.db);

      // 1) Abgleich für 2. HJ (Planung) bei bereits gültigem 1. HJ
      const abgleichHj2 = pruefeUvAbgleich(abzug, "2027/28-2");
      expect(abgleichHj2.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(abgleichHj2.salden.get("P1")).toEqual({ soll_ch: 400, ist_ch: 400, saldo_ch: 0 });
      expect(abgleichHj2.salden.get("P2")).toEqual({ soll_ch: 500, ist_ch: 500, saldo_ch: 0 });

      const wsHj2 = berechneUvWorkspace(abzug, "2027/28-2", "2028-01-15")!;
      expect(wsHj2.lerngruppen.map((l) => l.lerngruppe_id).sort()).toEqual([
        "LG_H2_BEIDE",
        "LG_H2_EP2",
        "LG_H2_KURS",
      ]);
      expect(wsHj2.tafel.klassen).toEqual(["5a", "7b"]);
      expect(wsHj2.kurse.map((k) => k.lerngruppe_id)).toEqual(["LG_H2_KURS"]);
      expect(wsHj2.fachrahmen.map((fr) => fr.person_id)).toEqual(["P2"]);
      expect(wsHj2.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(wsHj2.konflikte.filter((k) => k.code === "FACHRAHMEN_ABWEICHUNG").map((k) => k.person_id)).toEqual([
        "P2",
      ]);
      expect(wsHj2.ausgangslage.bedarf_hj1_ch).toBe(900);
      expect(wsHj2.ausgangslage.bedarf_hj2_ch).toBe(900);
      const p1Hj2 = wsHj2.lehrkraefte.find((l) => l.person_id === "P1")!;
      const p2Hj2 = wsHj2.lehrkraefte.find((l) => l.person_id === "P2")!;
      expect(p1Hj2.ist_aktiv_ch).toBe(400);
      expect(p1Hj2.ist_hj1_ch).toBe(600);
      expect(p2Hj2.ist_aktiv_ch).toBe(500);
      expect(p2Hj2.ist_hj1_ch).toBe(300);

      // 2) Abgleich für 1. HJ (gültig) bei noch in Planung befindlichem 2. HJ
      const abgleichHj1 = pruefeUvAbgleich(abzug, "2027/28-1");
      expect(abgleichHj1.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(abgleichHj1.salden.get("P1")).toEqual({ soll_ch: 600, ist_ch: 600, saldo_ch: 0 });
      expect(abgleichHj1.salden.get("P2")).toEqual({ soll_ch: 300, ist_ch: 300, saldo_ch: 0 });

      const wsHj1 = berechneUvWorkspace(abzug, "2027/28-1", "2027-09-15")!;
      expect(wsHj1.lerngruppen.map((l) => l.lerngruppe_id).sort()).toEqual([
        "LG_H1_BEIDE",
        "LG_H1_EP1",
        "LG_H1_KURS",
      ]);
      expect(wsHj1.tafel.klassen).toEqual(["5a", "7a"]);
      expect(wsHj1.kurse.map((k) => k.lerngruppe_id)).toEqual(["LG_H1_KURS"]);
      expect(wsHj1.fachrahmen.map((fr) => fr.person_id)).toEqual(["P1"]);
      expect(wsHj1.konflikte.filter((k) => k.code === "FACHRAHMEN_ABWEICHUNG").map((k) => k.person_id)).toEqual([
        "P1",
      ]);

      // 3) Kollegiumsliste und Personenblatt bleiben ebenfalls strikt beim aktiven Halbjahr
      const kollHj2 = berechneKollegiumListe(abzug, "2027/28-2");
      expect(kollHj2.find((k) => k.person_id === "P1")?.unterricht_ist_ch).toBe(400);
      const blattHj2 = berechnePersonenblatt(abzug, "2027/28-2", "P1", "2028-02-15")!;
      expect(blattHj2.unterricht.map((u) => u.lerngruppe_id)).toEqual(["LG_H2_BEIDE"]);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Fix 1b: Umgekehrtes gemischtes Jahrespaar (1. HJ Planung + 2. HJ gültig) & reguläres Planungs-Jahrespaar mit Epochen", () => {
    // Fall A: 1. HJ Planung + 2. HJ gültig
    const connGemischt = baueJahrespaarDb("Planung", "gültig");
    const quelle = { erfasst_quelle: "Test", stand: "2027-08-15" };
    try {
      connGemischt.db
        .insert(lerngruppe)
        .values([
          {
            lerngruppe_id: "LG_P1_BEIDE",
            plan_id: "2027/28-1",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_G2_BEIDE",
            plan_id: "2027/28-2",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...quelle,
          },
        ])
        .run();
      connGemischt.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG_P1_BEIDE",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_G2_BEIDE",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...quelle,
          },
        ])
        .run();

      const abzug = ladePlanAbzugAusDb(connGemischt.db);
      expect(pruefeUvAbgleich(abzug, "2027/28-1").konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(pruefeUvAbgleich(abzug, "2027/28-2").konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(berechneUvWorkspace(abzug, "2027/28-1", "2027-06-01")!.lerngruppen.map((l) => l.lerngruppe_id)).toEqual([
        "LG_P1_BEIDE",
      ]);
      expect(berechneUvWorkspace(abzug, "2027/28-2", "2028-02-15")!.lerngruppen.map((l) => l.lerngruppe_id)).toEqual([
        "LG_G2_BEIDE",
      ]);
    } finally {
      connGemischt.sqlite.close();
    }

    // Fall B: Reguläres gekoppeltes Planungs-Jahrespaar (beide Planung) mit Epochen (beide, nur 1. HJ, nur 2. HJ)
    const connPaar = baueJahrespaarDb("Planung", "Planung");
    try {
      connPaar.db
        .insert(lerngruppe)
        .values([
          {
            lerngruppe_id: "LG_BEIDE",
            plan_id: "2027/28-1",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_EP1",
            plan_id: "2027/28-1",
            aufgabe_id: "A_CH_S1",
            jahrgang: "7",
            bezeichnung: "7a",
            klassen_kuerzel: "7a",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "nur 1. HJ",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_EP2",
            plan_id: "2027/28-1",
            aufgabe_id: "A_CH_S1",
            jahrgang: "7",
            bezeichnung: "7b",
            klassen_kuerzel: "7b",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "nur 2. HJ",
            ...quelle,
          },
        ])
        .run();
      connPaar.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG_BEIDE",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_EP1",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 200,
            deputat_stunden_ch: 200,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_EP2",
            person_id: "P2",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 200,
            deputat_stunden_ch: 200,
            ...quelle,
          },
        ])
        .run();

      const abzug = ladePlanAbzugAusDb(connPaar.db);
      const abg1 = pruefeUvAbgleich(abzug, "2027/28-1");
      const abg2 = pruefeUvAbgleich(abzug, "2027/28-2");
      expect(abg1.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(abg2.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
      expect(abg1.salden.get("P1")?.ist_ch).toBe(600);
      expect(abg1.salden.get("P2")?.ist_ch).toBe(0);
      expect(abg2.salden.get("P1")?.ist_ch).toBe(400);
      expect(abg2.salden.get("P2")?.ist_ch).toBe(200);

      const ws1 = berechneUvWorkspace(abzug, "2027/28-1", "2027-06-01")!;
      const ws2 = berechneUvWorkspace(abzug, "2027/28-2", "2027-06-01")!;
      expect(ws1.lerngruppen.map((l) => l.lerngruppe_id).sort()).toEqual(["LG_BEIDE", "LG_EP1", "LG_EP2"]);
      expect(ws2.lerngruppen.map((l) => l.lerngruppe_id).sort()).toEqual(["LG_BEIDE", "LG_EP1", "LG_EP2"]);
      expect(ws1.tafel.klassen).toEqual(["5a", "7a"]);
      expect(ws2.tafel.klassen).toEqual(["5a", "7b"]);
      const erw2 = berechneErweiterteUvKonflikte(abzug, "2027/28-2");
      expect(erw2.konflikte.filter((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toHaveLength(0);
    } finally {
      connPaar.sqlite.close();
    }
  });

  it("Fix 2: speichereFachrahmen und entferneFachrahmen erhöhen planstand.version und prüfen erwartete_version (409)", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const versionVon = (planId: string) =>
        conn.db.select().from(planstand).where(eq(planstand.plan_id, planId)).all()[0]!.version;

      const hatTestRahmen = () =>
        conn.db
          .select()
          .from(fachrahmen)
          .all()
          .some((r) => r.plan_id === "2027/28-1" && r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle");

      const vHj1Start = versionVon("2027/28-1");
      const vHj2Start = versionVon("2027/28-2");

      speichereFachrahmen(conn, {
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: toCentihours(14),
        toleranz_ch: toCentihours(2),
        benutzer_kennung: "test@sl",
        erwartete_version: vHj1Start,
      });

      expect(hatTestRahmen()).toBe(true);
      expect(versionVon("2027/28-1")).toBe(vHj1Start + 1);
      expect(versionVon("2027/28-2")).toBe(vHj2Start + 1);

      // Veraltete erwartete_version beim Speichern -> 409 VERSION_KONFLIKT, keine Änderung
      let errSave: unknown;
      try {
        speichereFachrahmen(conn, {
          plan_id: "2027/28-1",
          person_id: "P_001",
          fach_id: "F_CH",
          stufe: "alle",
          stunden_soll_ch: toCentihours(16),
          toleranz_ch: toCentihours(1),
          benutzer_kennung: "test@sl",
          erwartete_version: vHj1Start,
        });
      } catch (e) {
        errSave = e;
      }
      expect(errSave).toBeInstanceOf(Fachfehler);
      expect((errSave as Fachfehler).status).toBe(409);
      expect((errSave as Fachfehler).code).toBe("VERSION_KONFLIKT");
      expect(versionVon("2027/28-1")).toBe(vHj1Start + 1);

      // Veraltete erwartete_version beim Entfernen -> 409 VERSION_KONFLIKT, Datensatz bleibt bestehen
      let errDel: unknown;
      try {
        entferneFachrahmen(conn, {
          plan_id: "2027/28-1",
          person_id: "P_001",
          fach_id: "F_CH",
          stufe: "alle",
          benutzer_kennung: "test@sl",
          erwartete_version: vHj1Start,
        });
      } catch (e) {
        errDel = e;
      }
      expect(errDel).toBeInstanceOf(Fachfehler);
      expect((errDel as Fachfehler).status).toBe(409);
      expect((errDel as Fachfehler).code).toBe("VERSION_KONFLIKT");
      expect(hatTestRahmen()).toBe(true);

      // Mit aktueller erwartete_version gelingt das Entfernen und erhöht die Version erneut
      entferneFachrahmen(conn, {
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        benutzer_kennung: "test@sl",
        erwartete_version: vHj1Start + 1,
      });
      expect(hatTestRahmen()).toBe(false);
      expect(versionVon("2027/28-1")).toBe(vHj1Start + 2);
      expect(versionVon("2027/28-2")).toBe(vHj2Start + 2);

      // Gemischtes Paar: 1. HJ gültig + 2. HJ Planung -> Fachrahmen in 2. HJ erhöht NUR 2. HJ, nicht das gültige 1. HJ
      conn.db.update(planstand).set({ art: "gültig" }).where(eq(planstand.plan_id, "2027/28-1")).run();
      const vGueltig = versionVon("2027/28-1");
      const vPlanung = versionVon("2027/28-2");
      speichereFachrahmen(conn, {
        plan_id: "2027/28-2",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "Sek II",
        stunden_soll_ch: toCentihours(10),
        toleranz_ch: toCentihours(1),
        benutzer_kennung: "test@sl",
        erwartete_version: vPlanung,
      });
      expect(versionVon("2027/28-1")).toBe(vGueltig);
      expect(versionVon("2027/28-2")).toBe(vPlanung + 1);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Fix 3: lokalesDatumDe liefert zeitzonenfest das deutsche Kalenderdatum (MESZ, MEZ, Jahreswechsel) ohne UTC-Arithmetik zu brechen", () => {
    // Gemeinsame einzige Quelle über Paketgrenzen hinweg (Portal-Client, Portal-Paket, Fach)
    expect(lokalesDatumDe).toBe(portalLokalesDatumDe);
    expect(lokalesDatumDe).toBe(portalClientLokalesDatumDe);

    // Sommerzeit (MESZ = UTC+2): 22:30Z ist in Deutschland bereits 00:30 am Folgetag
    expect(lokalesDatumDe(new Date("2026-06-15T22:30:00Z"))).toBe("2026-06-16");
    expect(lokalesDatumDe(new Date("2026-06-15T21:59:59Z"))).toBe("2026-06-15");

    // Winterzeit (MEZ = UTC+1): 23:30Z ist in Deutschland bereits 00:30 am Folgetag
    expect(lokalesDatumDe(new Date("2026-01-15T23:30:00Z"))).toBe("2026-01-16");
    expect(lokalesDatumDe(new Date("2026-01-15T22:59:59Z"))).toBe("2026-01-15");

    // Jahreswechsel (Silvester 23:30Z = Neujahr 00:30 MEZ)
    expect(lokalesDatumDe(new Date("2026-12-31T23:30:00Z"))).toBe("2027-01-01");

    // Server-Default für heuteIso/stand nutzt zur UTC-Mitternachtsgrenze das deutsche Lokaldatum (nicht UTC-Vortag)
    vi.useFakeTimers();
    const conn = baueJahrespaarDb("Planung", "Planung");
    try {
      vi.setSystemTime(new Date("2026-06-15T22:30:00Z"));
      speichereFachrahmen(conn, {
        plan_id: "2027/28-1",
        person_id: "P1",
        fach_id: "F_M",
        stufe: "alle",
        stunden_soll_ch: 400,
        toleranz_ch: 100,
        benutzer_kennung: "test@sl",
      });
      const planNach = conn.db.select().from(planstand).where(eq(planstand.plan_id, "2027/28-1")).all()[0]!;
      expect(planNach.stand).toBe("2026-06-16");

      const abzug = ladePlanAbzugAusDb(conn.db);
      const lagebild = berechneLagebild(
        {
          ...abzug,
          vereinbarung_fristen: [
            {
              vereinbarung_id: "VER_1",
              person_id: "P1",
              aufgabe_id: "A_M_S1",
              termin: "2026-06-15",
              status: "offen",
              von_beiden_bestaetigt: true,
            },
          ],
        },
        "2027/28-1",
      );
      const verFrist = lagebild.fristen.find((f) => f.id === "ver_VER_1");
      expect(verFrist?.dringlichkeit).toBe("hoch");
    } finally {
      vi.useRealTimers();
      conn.sqlite.close();
    }

    // Reine UTC-Kalenderarithmetik bleibt unverändert stabil (inkl. Schaltjahr & Zeitumstellungstag)
    expect(istGueltigesIsoDatum("2026-02-29")).toBe(false);
    expect(istGueltigesIsoDatum("2028-02-29")).toBe(true);
    expect(addDaysIso("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDaysIso("2026-10-24", 2)).toBe("2026-10-26");
  });

  it("Fix 4: Gemischtes Jahrespaar inkl. abgeschlossen, Schreiboperationen, 31.01.-Abgang, Excel-400, Weg-1-Export & v_einsatz_unterricht-Abgleich", async () => {
    const conn = baueJahrespaarDb("abgeschlossen", "Planung");
    const quelle = { erfasst_quelle: "Test", stand: "2027-08-15" };
    try {
      // Personen: P1 scheidet feststehend am 31.01.2028 aus; P2 nur rechnerisch am 31.01.2028
      conn.db
        .update(person)
        .set({ abgang_voraussichtlich: "2028-01-31", abgang_art: "Ruhestand", abgang_sicherheit: "feststehend" })
        .where(eq(person.person_id, "P1"))
        .run();
      conn.db
        .update(person)
        .set({ abgang_voraussichtlich: "2028-01-31", abgang_art: "Altersgrenze", abgang_sicherheit: "rechnerisch" })
        .where(eq(person.person_id, "P2"))
        .run();

      conn.db
        .insert(lerngruppe)
        .values([
          {
            lerngruppe_id: "LG_H1_ALT",
            plan_id: "2027/28-1",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_VORG_P2",
            plan_id: "2027/28-1",
            aufgabe_id: "A_CH_S1",
            jahrgang: "7",
            bezeichnung: "7a",
            klassen_kuerzel: "7a",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "beide",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_NEU_P1",
            plan_id: "2027/28-2",
            aufgabe_id: "A_M_S1",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            vorgaenger_id: "LG_H1_ALT",
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H2_NEU_P2",
            plan_id: "2027/28-2",
            aufgabe_id: "A_CH_S1",
            jahrgang: "7",
            bezeichnung: "7a",
            klassen_kuerzel: "7a",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            gilt_in: "beide",
            vorgaenger_id: "LG_H1_VORG_P2",
            ...quelle,
          },
        ])
        .run();

      conn.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG_H1_ALT",
            person_id: "P1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...quelle,
          },
          {
            lerngruppe_id: "LG_H1_VORG_P2",
            person_id: "P2",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 200,
            deputat_stunden_ch: 200,
            ...quelle,
          },
        ])
        .run();

      // 1) standardZeitraumFuerLerngruppe liefert bei abgeschlossen+Planung strikt das 2. HJ
      const abzugVor = ladePlanAbzugAusDb(conn.db);
      const paarHj2 = ermittleJahrespaar(abzugVor, "2027/28-2")!;
      const lgH2 = abzugVor.lerngruppen.find((l) => l.lerngruppe_id === "LG_H2_NEU_P1")!;
      const stdZr = standardZeitraumFuerLerngruppe(lgH2, paarHj2);
      expect(stdZr).toEqual({ gilt_ab: "2028-02-01", gilt_bis: "2028-07-31" });

      // 2) sammelVorbelegungAusVorgaenger: 31.01.-Abgang (feststehend) wird im 2. HJ übersprungen; rechnerisch nicht!
      const sammel = sammelVorbelegungAusVorgaenger(conn, {
        plan_id: "2027/28-2",
        lerngruppe_ids: ["LG_H2_NEU_P1", "LG_H2_NEU_P2"],
        benutzer_kennung: "test@sl",
      });
      expect(sammel.vorbelegt).toBe(1);
      expect(sammel.uebersprungen).toBe(1);
      expect(sammel.hinweise.some((h) => h.includes("ALP"))).toBe(true);

      // 3) speichereUvEntscheidung mit Standardzeitraum gelingt; mit paar_ab (2027-08-01) -> 400 PLANSTAND_GUELTIG_GESPERRT
      expect(() =>
        speichereUvEntscheidung(conn, {
          plan_id: "2027/28-2",
          lerngruppe_id: "LG_H2_NEU_P1",
          aktion: "setzen",
          person_id: "P2",
          gilt_ab: paarHj2.paar_ab,
          gilt_bis: paarHj2.paar_bis,
          benutzer_kennung: "test@sl",
        }),
      ).toThrow(/gesperrt/i);

      speichereUvEntscheidung(conn, {
        plan_id: "2027/28-2",
        lerngruppe_id: "LG_H2_NEU_P1",
        aktion: "setzen",
        person_id: "P2",
        gilt_ab: stdZr.gilt_ab,
        gilt_bis: stdZr.gilt_bis,
        benutzer_kennung: "test@sl",
      });

      const abzugNach = ladePlanAbzugAusDb(conn.db);

      // 4) pruefeFachschaftsExcel: 1.-HJ-Excel wird im gemischten 2.-HJ-Plan mit HTTP 400 abgewiesen
      const excelHj1 = await erzeugeFachschaftsExcel(abzugNach, "2027/28-1", "F_M");
      let excelErr: unknown;
      try {
        await pruefeFachschaftsExcel(abzugNach, "2027/28-2", excelHj1.buffer, "F_M");
      } catch (e) {
        excelErr = e;
      }
      expect(excelErr).toBeInstanceOf(Fachfehler);
      expect((excelErr as Fachfehler).status).toBe(400);

      // 5) berechneWeg1Uebergabeliste & vergleicheImportPaketMitUvPlan enthalten strikt nur 2.-HJ-Lerngruppen
      const uebergabe = berechneWeg1Uebergabeliste(abzugNach, "2027/28-2");
      expect(uebergabe.klassenverband.map((k) => k.lerngruppe_id).sort()).toEqual(["LG_H2_NEU_P1", "LG_H2_NEU_P2"]);

      const paketHj2: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2028-02-01T08:00:00.000Z",
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: {
          svws_abschnitt_id: 22,
          schuljahr: "2027/28",
          halbjahr: "2027/28-2",
          gilt_ab: "2028-02-01",
          gilt_bis: "2028-07-31",
        },
        profil: "klassisch",
        faecher: [
          { svws_id: 1, fach_krz: "M", statistik_krz: "M", bezeichnung: "Mathematik", faechergruppe: "MINT", sichtbar: true },
          { svws_id: 2, fach_krz: "CH", statistik_krz: "CH", bezeichnung: "Chemie", faechergruppe: "MINT", sichtbar: true },
        ],
        personen: [
          {
            svws_id: 2,
            kuerzel: "BET",
            name: "Beta",
            vorname: "Bettina",
            person_typ: "LEHRKRAFT",
            status: null,
            amt: null,
            eintritt_schule: null,
            gu_id: null,
            sichtbar: true,
            abgang_vollzogen: null,
            abgang_grund: null,
          },
        ],
        kapazitaeten: [],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [
          {
            svws_key: "KV_5a_M",
            jahrgang: "5",
            bezeichnung: "5a",
            klassen_kuerzel: "5a",
            svws_kurzbez: null,
            fach_krz: "M",
            fach_statistik_krz: "M",
            stufe: "Sek I",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            schuelerzahl: 25,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            zuteilungen: [{ svws_lehrer_id: 2, wochenstunden_ch: 400, deputat_stunden_ch: 400, doppelbesetzung: false }],
          },
          {
            svws_key: "KV_7a_CH",
            jahrgang: "7",
            bezeichnung: "7a",
            klassen_kuerzel: "7a",
            svws_kurzbez: null,
            fach_krz: "CH",
            fach_statistik_krz: "CH",
            stufe: "Sek I",
            kursart: "Klassenverband",
            wochenstunden_ch: 200,
            schuelerzahl: 24,
            gilt_in: "beide",
            kooperation: "nein",
            schiene: null,
            zuteilungen: [{ svws_lehrer_id: 2, wochenstunden_ch: 200, deputat_stunden_ch: 200, doppelbesetzung: false }],
          },
        ],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: {
          unterricht_deputat_gesamt_ch: 600,
          anrechnung_gesamt_ohne_945_ch: 0,
          je_lehrer_unterricht_ch: { BET: 600 },
          je_lehrer_anrechnung_ch: {},
        },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      };
      const rk = vergleicheImportPaketMitUvPlan(abzugNach, "2027/28-2", paketHj2);
      expect(rk.vollstaendig_abgestimmt).toBe(true);
      expect(rk.zaehler.gesamt).toBe(2);
      expect(rk.zaehler.ok).toBe(2);

      // 6) Exakter Abgleich zwischen SQL-View v_einsatz_unterricht und ermittleWirksameZuteilungen (abgeschlossen+Planung & gültig+Planung)
      for (const art1 of ["abgeschlossen", "gültig"] as const) {
        conn.db.update(planstand).set({ art: art1 }).where(eq(planstand.plan_id, "2027/28-1")).run();
        const abzugCheck = ladePlanAbzugAusDb(conn.db);
        for (const pid of ["2027/28-1", "2027/28-2"]) {
          const viewRows = conn.sqlite
            .prepare(
              `SELECT person_id, aufgabe_id, unterrichtsstunden_ch
               FROM v_einsatz_unterricht
               WHERE plan_id = ?
               ORDER BY person_id, aufgabe_id`,
            )
            .all(pid) as Array<{ person_id: string; aufgabe_id: string; unterrichtsstunden_ch: number }>;
          const agg = new Map<string, number>();
          for (const w of ermittleWirksameZuteilungen(abzugCheck, pid)) {
            if (w.zuteilung.doppelbesetzung) continue;
            const k = `${w.zuteilung.person_id}|${w.aufgabe.aufgabe_id}`;
            agg.set(k, (agg.get(k) ?? 0) + w.zuteilung.deputat_stunden_ch);
          }
          const expected = [...agg.entries()]
            .map(([k, ch]) => {
              const [person_id, aufgabe_id] = k.split("|");
              return { person_id: person_id!, aufgabe_id: aufgabe_id!, unterrichtsstunden_ch: ch };
            })
            .sort((a, b) => a.person_id.localeCompare(b.person_id) || a.aufgabe_id.localeCompare(b.aufgabe_id));
          expect(viewRows).toEqual(expected);
        }
      }
    } finally {
      conn.sqlite.close();
    }
  });

  it("Fix 5: Fachrahmen über Partner-HJ ohne Duplikat, Fortbestand nach uebernehmePlanungZuGueltig & Varianten-Konflikt nach Fachrahmen-Änderung", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-fr-uebergang-"));
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // 1) Speichern im 1. HJ spiegelt auf 1. HJ und 2. HJ; Bearbeiten aus 2. HJ erzeugt KEIN Duplikat
      speichereFachrahmen(conn, {
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: toCentihours(12),
        toleranz_ch: toCentihours(1),
        benutzer_kennung: "test@sl",
      });
      speichereFachrahmen(conn, {
        plan_id: "2027/28-2",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "alle",
        stunden_soll_ch: toCentihours(14),
        toleranz_ch: toCentihours(2),
        benutzer_kennung: "test@sl",
      });

      const dbRows = conn.db
        .select()
        .from(fachrahmen)
        .all()
        .filter((r) => r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle");
      expect(dbRows).toHaveLength(2);
      expect(dbRows.every((r) => r.stunden_soll_ch === toCentihours(14) && r.toleranz_ch === toCentihours(2))).toBe(true);

      // Workspace in beiden Halbjahren enthält exakt 1 deduplizierten Eintrag (keine React-Key-Kollision)
      const abzug1 = ladePlanAbzugAusDb(conn.db);
      const ws1 = berechneUvWorkspace(abzug1, "2027/28-1", "2027-06-01")!;
      const ws2 = berechneUvWorkspace(abzug1, "2027/28-2", "2027-06-01")!;
      expect(ws1.fachrahmen.filter((r) => r.person_id === "P_001" && r.fach_id === "F_CH")).toHaveLength(1);
      expect(ws2.fachrahmen.filter((r) => r.person_id === "P_001" && r.fach_id === "F_CH")).toHaveLength(1);

      // 2) Varianten-Konflikt: Variante vor Fachrahmen-Änderung anlegen -> basis_geaendert_seit_erstellung & 409!
      const vVor = conn.db.select().from(planstand).where(eq(planstand.plan_id, "2027/28-1")).all()[0]!.version;
      const { variante_plan_id } = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "Variante vor Fachrahmen",
        benutzer_kennung: "test@sl",
      });
      const lgFuerDelta = ws1.lerngruppen.find((l) => l.wirksam)!;
      const anderePerson = ws1.lehrkraefte.find((p) => p.person_id !== lgFuerDelta.wirksam!.person_id)!;
      speichereVarianteZuteilungDelta(conn, {
        variante_plan_id,
        lerngruppe_id: lgFuerDelta.lerngruppe_id,
        person_id: anderePerson.person_id,
        ersetzt_person_id: lgFuerDelta.wirksam!.person_id,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: lgFuerDelta.wochenstunden_ch,
        deputat_stunden_ch: lgFuerDelta.wochenstunden_ch,
        benutzer_kennung: "test@sl",
      });

      speichereFachrahmen(conn, {
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "Sek I",
        stunden_soll_ch: toCentihours(8),
        toleranz_ch: toCentihours(1),
        benutzer_kennung: "test@sl",
      });

      const vergleich = vergleicheVarianteMitHauptplan(ladePlanAbzugAusDb(conn.db), variante_plan_id)!;
      expect(vergleich.basis_geaendert_seit_erstellung).toBe(true);
      expect(vergleich.basis_erstellt_version).toBe(vVor);
      expect(vergleich.basis_aktuell_version).toBe(vVor + 1);

      let varErr1: unknown;
      try {
        uebernehmeDeltaVariante(conn, {
          variante_plan_id,
          backup_dir: path.join(tmpDir, "backups"),
          benutzer_kennung: "test@sl",
        });
      } catch (e) {
        varErr1 = e;
      }
      expect(varErr1).toBeInstanceOf(Fachfehler);
      expect((varErr1 as Fachfehler).status).toBe(409);
      expect((varErr1 as Fachfehler).code).toBe("BASIS_VERSION_GEAENDERT");

      let varErr2: unknown;
      try {
        uebernehmeDeltaVariante(conn, {
          variante_plan_id,
          backup_dir: path.join(tmpDir, "backups"),
          benutzer_kennung: "test@sl",
          bestaetige_basis_aenderung: true,
          erwartete_basis_version: vVor,
        });
      } catch (e) {
        varErr2 = e;
      }
      expect(varErr2).toBeInstanceOf(Fachfehler);
      expect((varErr2 as Fachfehler).status).toBe(409);
      expect((varErr2 as Fachfehler).code).toBe("VERSION_KONFLIKT");

      // 3) Altbestand-Fachrahmen (nur im 1. HJ in DB) + deterministischer Vorrang für paar.plan.plan_id
      conn.sqlite
        .prepare(`DELETE FROM fachrahmen WHERE person_id = 'P_002' AND fach_id = 'F_CH' AND stufe = 'Sek II'`)
        .run();
      conn.db
        .insert(fachrahmen)
        .values({
          person_id: "P_002",
          plan_id: "2027/28-1",
          fach_id: "F_CH",
          stufe: "Sek II",
          stunden_soll_ch: toCentihours(9),
          toleranz_ch: toCentihours(1),
          erfasst_quelle: "Altbestand",
          stand: "2027-06-01",
        })
        .run();
      // Divergenter Altbestand: 1. HJ hat 14 Std., 2. HJ hat 16 Std. -> jeder Plan sieht seinen eigenen Wert mit Vorrang!
      conn.sqlite
        .prepare(
          `UPDATE fachrahmen SET stunden_soll_ch = ? WHERE plan_id = '2027/28-2' AND person_id = 'P_001' AND fach_id = 'F_CH' AND stufe = 'alle'`,
        )
        .run(toCentihours(16));
      const abzugDiv = ladePlanAbzugAusDb(conn.db);
      expect(
        berechneUvWorkspace(abzugDiv, "2027/28-1", "2027-06-01")!.fachrahmen.find(
          (r) => r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle",
        )?.stunden_soll_ch,
      ).toBe(toCentihours(14));
      expect(
        berechneUvWorkspace(abzugDiv, "2027/28-2", "2027-06-01")!.fachrahmen.find(
          (r) => r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle",
        )?.stunden_soll_ch,
      ).toBe(toCentihours(16));

      // 4) Übergang 1. HJ -> gültig (erzeugt_am an UTC-Mitternacht 22:30Z -> deutsches Datum Folgetag!)
      // Bestehende 2.-HJ-Fachrahmen (16 Std.) bleiben unberührt, reine 1.-HJ-Altbestände (P_002, 9 Std.) werden ins 2. HJ mitgenommen!
      const pktHj1: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2027-08-01T22:30:00.000Z",
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: {
          svws_abschnitt_id: 21,
          schuljahr: "2027/28",
          halbjahr: "2027/28-1",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
        },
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
        summenprobe_quelle: {
          unterricht_deputat_gesamt_ch: 0,
          anrechnung_gesamt_ohne_945_ch: 0,
          je_lehrer_unterricht_ch: {},
          je_lehrer_anrechnung_ch: {},
        },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      };
      const rk1 = vergleicheImportPaketMitUvPlan(ladePlanAbzugAusDb(conn.db), "2027/28-1", pktHj1);
      uebernehmePlanungZuGueltig(conn, pktHj1, {
        uv_plan_id: "2027/28-1",
        backup_dir: path.join(tmpDir, "backups"),
        benutzer_kennung: "test@sl",
        bestaetige_abweichungen: rk1.eintraege.filter((e) => e.status !== "ok").map((e) => e.schluessel),
      });

      const abzugNachUebergang = ladePlanAbzugAusDb(conn.db);
      const plan1Nach = abzugNachUebergang.planstaende.find((p) => p.plan_id === "2027/28-1")!;
      expect(plan1Nach.art).toBe("gültig");
      // 2027-08-01T22:30:00.000Z ist in Deutschland (MESZ) bereits 2027-08-02!
      const plan1Db = conn.db.select().from(planstand).where(eq(planstand.plan_id, "2027/28-1")).all()[0]!;
      expect(plan1Db.stand).toBe("2027-08-02");

      const wsHj2Nach = berechneUvWorkspace(abzugNachUebergang, "2027/28-2", "2028-02-01")!;
      // P_001 behält seinen eigenen 2.-HJ-Wert (16 Std.)
      expect(
        wsHj2Nach.fachrahmen.find((r) => r.person_id === "P_001" && r.fach_id === "F_CH" && r.stufe === "alle")
          ?.stunden_soll_ch,
      ).toBe(toCentihours(16));
      // P_002 (Altbestand nur im 1. HJ) wurde auf das 2. HJ mitgenommen!
      expect(
        wsHj2Nach.fachrahmen.find((r) => r.person_id === "P_002" && r.fach_id === "F_CH" && r.stufe === "Sek II")
          ?.stunden_soll_ch,
      ).toBe(toCentihours(9));
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Fix 6: lokalesDatumDe / lokalesDatumAusZeitstempelDe an DST-Tagen (2026-03-29, 2026-10-25), Lagebild-Zeitstempel & erstelleUvSnapshot an UTC-Mitternacht", () => {
    // Gemeinsame einzige Quelle über Paketgrenzen hinweg
    expect(lokalesDatumAusZeitstempelDe).toBe(portalLokalesDatumAusZeitstempelDe);
    expect(lokalesDatumAusZeitstempelDe).toBe(portalClientLokalesDatumAusZeitstempelDe);

    // Frühjahr-Zeitumstellung 2026-03-29 (MEZ UTC+1 -> MESZ UTC+2 um 01:00Z)
    expect(lokalesDatumDe(new Date("2026-03-28T22:59:59Z"))).toBe("2026-03-28");
    expect(lokalesDatumDe(new Date("2026-03-28T23:00:00Z"))).toBe("2026-03-29");
    expect(lokalesDatumAusZeitstempelDe("2026-03-29T00:30:00Z")).toBe("2026-03-29");
    expect(lokalesDatumAusZeitstempelDe("2026-03-29T01:30:00Z")).toBe("2026-03-29");
    expect(lokalesDatumAusZeitstempelDe("2026-03-29T21:59:59Z")).toBe("2026-03-29");
    expect(lokalesDatumAusZeitstempelDe("2026-03-29T22:00:00Z")).toBe("2026-03-30");

    // Herbst-Zeitumstellung 2026-10-25 (MESZ UTC+2 -> MEZ UTC+1 um 01:00Z)
    expect(lokalesDatumDe(new Date("2026-10-24T21:59:59Z"))).toBe("2026-10-24");
    expect(lokalesDatumDe(new Date("2026-10-24T22:00:00Z"))).toBe("2026-10-25");
    expect(lokalesDatumAusZeitstempelDe("2026-10-25T00:30:00Z")).toBe("2026-10-25");
    expect(lokalesDatumAusZeitstempelDe("2026-10-25T01:30:00Z")).toBe("2026-10-25");
    expect(lokalesDatumAusZeitstempelDe("2026-10-25T22:59:59Z")).toBe("2026-10-25");
    expect(lokalesDatumAusZeitstempelDe("2026-10-25T23:00:00Z")).toBe("2026-10-26");

    // Reine ISO-Daten bleiben unverändert, Date-Instanzen werden konvertiert
    expect(lokalesDatumAusZeitstempelDe("2026-03-29")).toBe("2026-03-29");
    expect(lokalesDatumAusZeitstempelDe(new Date("2026-06-15T22:30:00Z"))).toBe("2026-06-16");

    // erstelleUvSnapshot, erstelleGvpFassung & berechneLagebild an UTC-Mitternacht (2026-06-15T22:30:00Z = 2026-06-16 MESZ)
    vi.useFakeTimers();
    const conn = baueJahrespaarDb("Planung", "Planung");
    try {
      vi.setSystemTime(new Date("2026-06-15T22:30:00.000Z"));
      const abzug = ladePlanAbzugAusDb(conn.db);
      const snap = erstelleUvSnapshot(abzug, "2027/28-1", "Mitternachts-Snapshot", "2026-06-15T22:30:00.000Z");
      expect(snap.erstellt_am).toBe("2026-06-15T22:30:00.000Z");
      expect(lokalesDatumAusZeitstempelDe(snap.erstellt_am)).toBe("2026-06-16");

      const gvpRes = erstelleGvpFassung(conn, abzug, {
        plan_id: "2027/28-1",
        versionsnummer: "2027/28-v-mitternacht",
        benutzer_kennung: "test@sl",
      });
      const gvpRow = conn.sqlite
        .prepare(`SELECT stand, erstellt_am FROM gvp_fassung WHERE fassung_id = ?`)
        .get(gvpRes.fassung_id) as { stand: string; erstellt_am: string };
      expect(gvpRow.erstellt_am).toBe("2026-06-15T22:30:00.000Z");
      expect(gvpRow.stand).toBe("2026-06-16");

      const lagebild = berechneLagebild(
        {
          ...abzug,
          import_entwuerfe: [
            {
              entwurf_id: "IMP_1",
              ziel_plan_id: "2027/28-1",
              modus: "regulaer",
              status: "offen",
              erstellt_am: "2026-06-15T20:00:00.000Z",
              aktualisiert_am: "2026-06-15T22:30:00.000Z",
            },
          ],
          rueckmeldungen: [
            {
              rueckmeldung_id: "RM_1",
              person_id: "P1",
              bezug_typ: "Unterricht",
              bezug_id: "LG_1",
              text_inhalt: "Rückmeldung um 00:30 MESZ",
              status: "offen",
              antwort_text: null,
              erstellt_am: "2026-06-15T22:30:00.000Z",
              erledigt_am: null,
            },
          ],
        },
        "2027/28-1",
        "2026-06-16",
      );
      expect(lagebild.offene_vorgaenge.find((v) => v.id === "IMP_1")?.detail).toContain("2026-06-16");
      expect(lagebild.fristen.find((f) => f.id === "rm_RM_1")?.datum).toBe("2026-06-16");
    } finally {
      vi.useRealTimers();
      conn.sqlite.close();
    }
  });

  it("Fix 7: uebernehmePlanungZuGueltig bereinigt offene Partner-HJ-Varianten und vergleicheVarianteMitHauptplan liefert im gemischten Paar keinen partner_vergleich", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-var-partner-"));
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // Variante auf dem Partner-HJ (2027/28-2) anlegen, solange beide Halbjahre in Planung sind
      const { variante_plan_id: varHj2Id } = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-2",
        bezeichnung: "Partner-Variante HJ2",
        benutzer_kennung: "test@sl",
      });
      const ws2 = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-2", "2027-06-01")!;
      const lgDelta = ws2.lerngruppen.find((l) => l.wirksam)!;
      const andereLk = ws2.lehrkraefte.find((p) => p.person_id !== lgDelta.wirksam!.person_id)!;
      speichereVarianteZuteilungDelta(conn, {
        variante_plan_id: varHj2Id,
        lerngruppe_id: lgDelta.lerngruppe_id,
        person_id: andereLk.person_id,
        ersetzt_person_id: lgDelta.wirksam!.person_id,
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: lgDelta.wochenstunden_ch,
        deputat_stunden_ch: lgDelta.wochenstunden_ch,
        begruendung: "Vertrauliche Partner-Notiz",
        benutzer_kennung: "test@sl",
      });

      // Im vollständig offenen Planungs-Jahrespaar wird partner_vergleich noch berechnet
      const vglOffen = vergleicheVarianteMitHauptplan(ladePlanAbzugAusDb(conn.db), varHj2Id)!;
      expect(vglOffen.partner_vergleich).not.toBeNull();
      expect(vglOffen.partner_vergleich?.halbjahr).toBe("2027/28-1");

      // Im gemischten Paar (1. HJ gültig oder abgeschlossen) darf vergleicheVarianteMitHauptplan KEINEN partner_vergleich liefern
      const abzugVor = ladePlanAbzugAusDb(conn.db);
      for (const artHj1 of ["gültig", "abgeschlossen"] as const) {
        const abzugGemischt = {
          ...abzugVor,
          planstaende: abzugVor.planstaende.map((p) =>
            p.plan_id === "2027/28-1" ? { ...p, art: artHj1 } : p,
          ),
        };
        const vglGemischt = vergleicheVarianteMitHauptplan(abzugGemischt, varHj2Id)!;
        expect(vglGemischt.partner_vergleich).toBeNull();
      }

      // Übergang 1. HJ -> gültig muss auch offene Varianten auf dem Partner-HJ (2027/28-2) samt Deltas bereinigen
      const pktHj1: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2027-08-01T08:00:00.000Z",
        extraktor_version: "0.1.0",
        schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
        abschnitt: {
          svws_abschnitt_id: 21,
          schuljahr: "2027/28",
          halbjahr: "2027/28-1",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
        },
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
        summenprobe_quelle: {
          unterricht_deputat_gesamt_ch: 0,
          anrechnung_gesamt_ohne_945_ch: 0,
          je_lehrer_unterricht_ch: {},
          je_lehrer_anrechnung_ch: {},
        },
        warnungen: [],
        paket_sha256: "0".repeat(64),
      };
      const rk1 = vergleicheImportPaketMitUvPlan(ladePlanAbzugAusDb(conn.db), "2027/28-1", pktHj1);
      uebernehmePlanungZuGueltig(conn, pktHj1, {
        uv_plan_id: "2027/28-1",
        backup_dir: path.join(tmpDir, "backups"),
        benutzer_kennung: "test@sl",
        bestaetige_abweichungen: rk1.eintraege.filter((e) => e.status !== "ok").map((e) => e.schluessel),
      });

      const restVarianten = conn.sqlite
        .prepare(`SELECT plan_id FROM planstand WHERE plan_id = ?`)
        .all(varHj2Id);
      const restDeltas = conn.sqlite
        .prepare(`SELECT aenderung_id FROM variante_aenderung WHERE variante_plan_id = ?`)
        .all(varHj2Id);
      expect(restVarianten).toHaveLength(0);
      expect(restDeltas).toHaveLength(0);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("Fix 8: entferneFachrahmen für nicht vorhandenen Eintrag ist ein echter No-op (kein Versionssprung, kein Protokolleintrag, kein Varianten-Drift)", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const versionVon = (pid: string) =>
        conn.db.select().from(planstand).where(eq(planstand.plan_id, pid)).all()[0]!.version;
      const protokollAnzahl = () =>
        (conn.sqlite.prepare(`SELECT COUNT(*) AS c FROM aenderungsprotokoll`).get() as { c: number }).c;

      const { variante_plan_id } = erstelleDeltaVariante(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "Stabile Variante",
        benutzer_kennung: "test@sl",
      });

      const vHj1Vor = versionVon("2027/28-1");
      const vHj2Vor = versionVon("2027/28-2");
      const protVor = protokollAnzahl();

      const res = entferneFachrahmen(conn, {
        plan_id: "2027/28-1",
        person_id: "P_001",
        fach_id: "F_CH",
        stufe: "Sek II",
        benutzer_kennung: "test@sl",
        erwartete_version: vHj1Vor,
      });

      expect(res).toEqual({ version: vHj1Vor });
      expect(versionVon("2027/28-1")).toBe(vHj1Vor);
      expect(versionVon("2027/28-2")).toBe(vHj2Vor);
      expect(protokollAnzahl()).toBe(protVor);
      const vgl = vergleicheVarianteMitHauptplan(ladePlanAbzugAusDb(conn.db), variante_plan_id)!;
      expect(vgl.basis_geaendert_seit_erstellung).toBe(false);
    } finally {
      conn.sqlite.close();
    }
  });
});
