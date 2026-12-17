import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, toCentihours } from "@fachwerk/schema";
import {
  berechneAbgangsvorschau,
  berechneFachbilanz,
  berechneFachVorschau,
  berechneGanzkursKorridor,
  berechneKollegiumListe,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  pruefeUvAbgleich,
  wendeDeltaVarianteAn,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");

describe("@fachwerk/fach – Die 6 Abfragen des Hauptentwurfs & Musterschule", () => {
  const conn = openFachwerkDb(":memory:");
  const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8")) as Record<string, unknown>;
  importiereMusterschuleJson(conn, raw);
  const abzug = ladePlanAbzugAusDb(conn.db);

  it("Abfrage 1: Fachbilanz Chemie 2026/27-1 (54 Std. Soll, 4 Std. fachfremd, 0 unbesetzt)", () => {
    const bilanz = berechneFachbilanz(abzug, "2026/27-1");
    const chSek1 = bilanz.find((z) => z.aufgabe_id === "A_U_CH_S1");
    const chSek2 = bilanz.find((z) => z.aufgabe_id === "A_U_CH_S2");
    expect(chSek1?.soll_ch).toBe(toCentihours(32));
    expect(chSek1?.ist_ch).toBe(toCentihours(32));
    expect(chSek1?.fachfremd_ch).toBe(toCentihours(4));
    expect(chSek1?.ampel).toBe("hinweis");
    expect(chSek2?.soll_ch).toBe(toCentihours(22));
    expect(chSek2?.fachfremd_ch).toBe(0);
    expect(chSek2?.ampel).toBe("ok");
  });

  it("Abfrage 2: Vorschau Chemie 2028/29-1 nach angekündigtem Abgang HOF (aufrückende 5-Zügigkeit)", () => {
    const vorschau = berechneFachVorschau(abzug, "2026/27-1", "F_CH", "2028-08-01", 2, [
      "feststehend",
      "angekündigt",
    ]);
    // 2026/27: Jg 5-6 fünfzügig -> 2028/29 in Jg 7-8 fünfzügig, Jg 9-10 vierzügig => (5+5+4+4)*2 = 36 Std. Sek I
    expect(vorschau.sek1_bedarf_ch).toBe(toCentihours(36));
    expect(vorschau.sek2_bedarf_ch).toBe(toCentihours(22));
    expect(vorschau.abgaenge.some((a) => a.kuerzel === "HOF")).toBe(true);
    // HOF hielt 16 Std. Sek II + 4 Std. Zuwachs in Sek I = 20 Std. unbesetzt, plus 4 Std. fachfremd = 24 Std.
    expect(vorschau.unbesetzt_ch).toBe(toCentihours(20));
    expect(vorschau.nicht_fachgerecht_ch).toBe(toCentihours(24));
  });

  it("Abfrage 3: Abgangsvorschau HOF erkennt Gefahrstoff-Einzelabhängigkeit ohne Reserve", () => {
    const av = berechneAbgangsvorschau(abzug, "2026/27-1", "P_001");
    const gefahr = av.aufgaben.find((a) => a.aufgabe_id === "A_GVP_GEFAHR");
    expect(gefahr).toBeDefined();
    expect(gefahr?.einzelabhaengig_ohne_reserve).toBe(true);
    expect(gefahr?.qualifizierte_reserve).toHaveLength(0);
    const jufo = av.aufgaben.find((a) => a.aufgabe_id === "A_GVP_JUFO");
    expect(jufo?.interessierte).toEqual(expect.arrayContaining(["P_003", "P_004"]));
  });

  it("Abfragen 4 & 5: UV-Abgleich 2027/28 (inkl. Feb-1-Wechsel) und Delta-Variante V1", () => {
    const hj1 = pruefeUvAbgleich(abzug, "2027/28-1");
    const hj2 = pruefeUvAbgleich(abzug, "2027/28-2");
    expect(hj1.salden.get("P_001")?.soll_ch).toBe(toCentihours(20));
    expect(hj1.salden.get("P_001")?.ist_ch).toBe(toCentihours(23));
    expect(hj1.salden.get("P_001")?.saldo_ch).toBe(toCentihours(3));
    // Wechsel zum 1. Februar: HOF sinkt auf 21,0 Std., P_007 steigt von 8,0 auf 10,0 Std.!
    expect(hj2.salden.get("P_001")?.ist_ch).toBe(toCentihours(21));
    expect(hj2.salden.get("P_007")?.ist_ch).toBe(toCentihours(10));

    // Delta-Variante V1 löst den Konflikt sauber über qualifizierte Mathematiklehrkraft P_055
    const v1Zuteilungen = wendeDeltaVarianteAn(abzug, "2027/28-1-V1");
    const v1Check = pruefeUvAbgleich(abzug, "2027/28-1", { zuteilungenOverride: v1Zuteilungen });
    expect(v1Check.salden.get("P_001")?.ist_ch).toBe(toCentihours(18));
    expect(v1Check.konflikte.filter((k) => k.code === "FACHFREMD")).toHaveLength(0);
  });

  it("Abfrage 6: Ganzkurs-Korridor exakt nach B5 Abschnitt 4.4 (Chemie 22..31 bzw. 22..41 + Mathe +3 sicher)", () => {
    // Beispiel Chemie 2033/34 (+33%): EF 2 GK (40->53), Q1 1 LK (14->19) + 1 GK (18->24), Q2 1 LK (14->19) + 1 GK (18->24)
    const chKorridor = berechneGanzkursKorridor([
      { jahrgang: "EF", kursart: "GK", kurse_ist: 2, schueler_ist: 40, schueler_prog: 53, wochenstunden_je_kurs: 3 },
      { jahrgang: "Q1", kursart: "LK", kurse_ist: 1, schueler_ist: 14, schueler_prog: 19, wochenstunden_je_kurs: 5 },
      { jahrgang: "Q1", kursart: "GK", kurse_ist: 1, schueler_ist: 18, schueler_prog: 24, wochenstunden_je_kurs: 3 },
      { jahrgang: "Q2", kursart: "LK", kurse_ist: 1, schueler_ist: 14, schueler_prog: 19, wochenstunden_je_kurs: 5 },
      { jahrgang: "Q2", kursart: "GK", kurse_ist: 1, schueler_ist: 18, schueler_prog: 24, wochenstunden_je_kurs: 3 },
    ]);
    // Sek I = 32 Std.; Sek II Untergrenze = 22 -> 54; Obergrenze Standard = 31 -> 63; konservativ = 41 -> 73
    expect(chKorridor.untergrenze_std).toBe(22);
    expect(chKorridor.obergrenze_standard_std).toBe(31);
    expect(chKorridor.obergrenze_konservativ_std).toBe(41);

    // Gegenprobe Pflichtfach Mathematik EF: 3 GK à 27 SuS (81 -> 108 SuS) => zwingend 4 GK (+3 Std. sicher)
    const maEf = berechneGanzkursKorridor([
      { jahrgang: "EF", kursart: "GK", kurse_ist: 3, schueler_ist: 81, schueler_prog: 108, wochenstunden_je_kurs: 3 },
    ]);
    expect(maEf.untergrenze_std).toBe(12);
    expect(maEf.obergrenze_standard_std).toBe(12);
  });

  it("Kollegiumsliste & SQLite-Sicht v_einsatz_unterricht rechnen exakt (1418,0 Std. in 2026/27-1)", () => {
    const liste = berechneKollegiumListe(abzug, "2026/27-1");
    expect(liste).toHaveLength(84); // 78 LK + 6 nichtlehrend (Platzhalter erst ab 2027/28)
    const gesamtIst = liste.reduce((a, r) => a + r.unterricht_ist_ch + r.doppelbesetzung_ch, 0);
    expect(gesamtIst).toBe(toCentihours(1418));

    const viewSum = conn.sqlite
      .prepare(
        `SELECT SUM(unterrichtsstunden_ch + doppelbesetzung_ch) AS s FROM v_einsatz_unterricht WHERE plan_id = '2026/27-1'`,
      )
      .get() as { s: number };
    expect(viewSum.s).toBe(toCentihours(1418));

    const hof = liste.find((r) => r.kuerzel === "HOF");
    expect(hof?.unterrichtssoll_ch).toBe(toCentihours(20));
  });

  it("Delta-Variante verarbeitet delete, set (mit ersetzt_person_id) und wirft bei unbekannter Zieltabelle", () => {
    const basis = {
      ...abzug,
      variante_aenderungen: [
        {
          aenderung_id: "A1",
          variante_plan_id: "TEST-V",
          ziel_tabelle: "zuteilung",
          ziel_id: "Z1",
          aktion: "set",
          payload_json: JSON.stringify({
            lerngruppe_id: abzug.zuteilungen[0]!.lerngruppe_id,
            person_id: "P_002",
            ersetzt_person_id: abzug.zuteilungen[0]!.person_id,
            ebene: abzug.zuteilungen[0]!.ebene,
            gilt_ab: abzug.zuteilungen[0]!.gilt_ab,
            gilt_bis: abzug.zuteilungen[0]!.gilt_bis,
            wochenstunden_ch: abzug.zuteilungen[0]!.wochenstunden_ch,
            deputat_stunden_ch: abzug.zuteilungen[0]!.deputat_stunden_ch,
          }),
        },
        {
          aenderung_id: "A2",
          variante_plan_id: "TEST-DEL",
          ziel_tabelle: "zuteilung",
          ziel_id: "Z2",
          aktion: "delete",
          payload_json: JSON.stringify({
            lerngruppe_id: abzug.zuteilungen[0]!.lerngruppe_id,
            person_id: abzug.zuteilungen[0]!.person_id,
            ebene: abzug.zuteilungen[0]!.ebene,
            gilt_ab: abzug.zuteilungen[0]!.gilt_ab,
          }),
        },
        {
          aenderung_id: "A3",
          variante_plan_id: "TEST-BAD",
          ziel_tabelle: "unbekannt",
          ziel_id: "X",
          aktion: "set",
          payload_json: "{}",
        },
      ],
    };
    const nachSet = wendeDeltaVarianteAn(basis, "TEST-V");
    const lgId = abzug.zuteilungen[0]!.lerngruppe_id;
    expect(
      nachSet.filter(
        (z) => z.lerngruppe_id === lgId && z.person_id === abzug.zuteilungen[0]!.person_id,
      ),
    ).toHaveLength(0);
    expect(nachSet.filter((z) => z.lerngruppe_id === lgId && z.person_id === "P_002")).toHaveLength(1);

    const nachDel = wendeDeltaVarianteAn(basis, "TEST-DEL");
    expect(nachDel.length).toBe(abzug.zuteilungen.length - 1);

    expect(() => wendeDeltaVarianteAn(basis, "TEST-BAD")).toThrow(/Nicht unterstützte Zieltabelle/);
  });

  it("Abfrage 5 meldet unbesetzte Lerngruppen, 0-Std.-Ist-Saldo und zählt Wechsel zum 1. Nov. nicht doppelt", () => {
    const mini = {
      ...abzug,
      planstaende: [
        {
          plan_id: "MINI-1",
          halbjahr: "2026/27-1",
          gilt_ab: "2026-08-01",
          gilt_bis: "2027-01-31",
          art: "Planung",
          basis_plan_id: null,
          partner_plan_id: null,
          bezeichnung: "Mini",
          anrechnungskontingent_ch: 0,
          leitungszeit_ch: 0,
        },
      ],
      personen: [
        {
          person_id: "PM1",
          kuerzel: "M1",
          name: "Eins",
          vorname: "A",
          personalgruppe: "Lehrkraft",
          dienstherr: "Land",
          status: "Lebenszeit",
          amt: null,
          befristet_bis: null,
          abgang_voraussichtlich: null,
          abgang_art: null,
          abgang_sicherheit: null,
          ist_platzhalter: false,
        },
        {
          person_id: "PM2",
          kuerzel: "M2",
          name: "Zwei",
          vorname: "B",
          personalgruppe: "Lehrkraft",
          dienstherr: "Land",
          status: "Lebenszeit",
          amt: null,
          befristet_bis: null,
          abgang_voraussichtlich: null,
          abgang_art: null,
          abgang_sicherheit: null,
          ist_platzhalter: false,
        },
      ],
      kapazitaeten: [
        {
          person_id: "PM1",
          plan_id: "MINI-1",
          gilt_ab: "2026-08-01",
          gilt_bis: "2027-01-31",
          einheit: "Unterrichtsstunden",
          umfang_ch: 300,
          ermaessigung_ch: 0,
          abwesenheit_ch: 0,
          mehrleistung_ch: 0,
          einsatzstatus: "nur hier tätig",
          andere_schule_ch: 0,
        },
        {
          person_id: "PM2",
          plan_id: "MINI-1",
          gilt_ab: "2026-08-01",
          gilt_bis: "2027-01-31",
          einheit: "Unterrichtsstunden",
          umfang_ch: 500,
          ermaessigung_ch: 0,
          abwesenheit_ch: 0,
          mehrleistung_ch: 0,
          einsatzstatus: "nur hier tätig",
          andere_schule_ch: 0,
        },
      ],
      einsaetze: [],
      lerngruppen: [
        {
          lerngruppe_id: "LG_WECHSEL",
          plan_id: "MINI-1",
          aufgabe_id: "A_U_CH_S1",
          jahrgang: "07",
          bezeichnung: "07a",
          kursart: "Klassenverband",
          wochenstunden_ch: 300,
          schuelerzahl: 25,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_LEER",
          plan_id: "MINI-1",
          aufgabe_id: "A_U_CH_S1",
          jahrgang: "07",
          bezeichnung: "07b",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 25,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_WECHSEL",
          person_id: "PM1",
          ebene: "Entscheidung der Schulleitung",
          gilt_ab: "2026-08-01",
          gilt_bis: "2026-10-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_WECHSEL",
          person_id: "PM2",
          ebene: "Entscheidung der Schulleitung",
          gilt_ab: "2026-11-01",
          gilt_bis: "2027-01-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
        },
      ],
    };
    const res = pruefeUvAbgleich(mini, "MINI-1");
    // Zum 1.8. zählt nur PM1 (300), PM2 hat 0 Ist (500 Soll -> Blocker -5,0 Std.)!
    expect(res.salden.get("PM1")?.ist_ch).toBe(300);
    expect(res.salden.get("PM2")?.ist_ch).toBe(0);
    expect(res.konflikte.some((k) => k.code === "UNBESETZTE_LERNGRUPPE" && k.lerngruppe_id === "LG_LEER")).toBe(true);
    expect(res.konflikte.some((k) => k.code === "SALDO_BLOCKER" && k.person_id === "PM2")).toBe(true);
  });
});
