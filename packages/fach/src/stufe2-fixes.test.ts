import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { lokalesDatumDe as portalLokalesDatumDe } from "@fachwerk/portal-paket";
import { lokalesDatumDe as portalClientLokalesDatumDe } from "@fachwerk/portal-paket/client";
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
} from "@fachwerk/schema";
import {
  addDaysIso,
  berechneErweiterteUvKonflikte,
  berechneKollegiumListe,
  berechneLagebild,
  berechnePersonenblatt,
  berechneUvWorkspace,
  EBENE_ENTSCHEIDUNG,
  entferneFachrahmen,
  Fachfehler,
  importiereMusterschuleJson,
  istGueltigesIsoDatum,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
  pruefeUvAbgleich,
  speichereFachrahmen,
} from "./index.ts";

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

function baueJahrespaarDb(artHj1: "gültig" | "Planung", artHj2: "gültig" | "Planung") {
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
});
