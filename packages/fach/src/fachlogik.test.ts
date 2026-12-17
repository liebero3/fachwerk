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
});
