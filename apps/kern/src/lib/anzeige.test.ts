import { describe, expect, it } from "vitest";
import {
  ersetzeIsoDatenDe,
  formatiereDatumDe,
  formatiereZeitpunktBerlin,
  formatiereZeitraumDe,
  lerngruppeMitJahrgang,
  mitKomma,
} from "./anzeige";

describe("mitKomma", () => {
  it.each([
    ["HOF hat noch 2.5 freie Stunden.", "HOF hat noch 2,5 freie Stunden."],
    ["HOF: Saldo -2.5 Std.", "HOF: Saldo -2,5 Std."],
    ["Ist 3.0 Std. vs. Vorgabe 6.0 ± 1.0 Std.", "Ist 3 Std. vs. Vorgabe 6 ± 1 Std."],
    ["Unterrichtssoll 1. HJ 25.5 → 2. HJ 24.0 Std.", "Unterrichtssoll 1. HJ 25,5 → 2. HJ 24 Std."],
    ["Stunden 3.0 → 4.5; Lehrkraft HOF → KLE", "Stunden 3 → 4,5; Lehrkraft HOF → KLE"],
    ["Bereich 1.1 Schulleitung → 1.2 Verwaltung", "Bereich 1.1 Schulleitung → 1.2 Verwaltung"],
    ["vom 01.02.2028 bis 2028-07-31", "vom 01.02.2028 bis 2028-07-31"],
    ["12.25 Std.", "12,25 Std."],
    [
      "Stunden/Deputat weichen ab: UV = 2.5/2.5 Std. vs. SVWS = 3.0/3.0 Std.",
      "Stunden/Deputat weichen ab: UV = 2,5/2,5 Std. vs. SVWS = 3/3 Std.",
    ],
  ])("%s", (vorher, nachher) => expect(mitKomma(vorher)).toBe(nachher));
});

describe("lerngruppeMitJahrgang", () => {
  it.each([
    ["Q2", "Q2 LK1", "Q2 LK1"],
    ["05", "5a", "5a"],
    ["05", "05a", "05a"],
    ["07", "07a", "07a"],
    ["7", "07a", "07a"],
    ["9", "WP Informatik", "9 WP Informatik"],
  ])("%s und %s", (jahrgang, bezeichnung, text) => expect(lerngruppeMitJahrgang(jahrgang, bezeichnung)).toBe(text));
});

describe("formatiereDatumDe", () => {
  it.each([
    ["2026-08-01", "01.08.2026"],
    ["2027-01-31", "31.01.2027"],
    ["2026-12-17T14:30:05.000Z", "17.12.2026"],
    ["2026-12-17T23:30:00.000Z", "18.12.2026"],
    ["2027-07-31T22:15:00.000Z", "01.08.2027"],
    ["2026-12-17 08:15:00", "17.12.2026"],
    [" 2028-02-29 ", "29.02.2028"],
    ["", "–"],
    ["   ", "–"],
    [null, "–"],
    [undefined, "–"],
    ["unbefristet", "unbefristet"],
    ["2026/27", "2026/27"],
    ["2026-02-30", "2026-02-30"],
    ["2026-02-30T10:00:00Z", "2026-02-30T10:00:00Z"],
    ["2026-13-01", "2026-13-01"],
  ])("%s -> %s", (eingabe, erwartet) => expect(formatiereDatumDe(eingabe)).toBe(erwartet));
});

describe("formatiereZeitraumDe", () => {
  it.each([
    ["2026-08-01", "2027-01-31", "01.08.2026 – 31.01.2027"],
    ["2026-08-01T00:00:00Z", "2027-07-31T23:59:59Z", "01.08.2026 – 01.08.2027"],
    ["2026-08-01", null, "ab 01.08.2026"],
    [null, "2027-01-31", "bis 31.01.2027"],
    [null, undefined, "–"],
    ["", " ", "–"],
  ])("%s bis %s -> %s", (von, bis, erwartet) => expect(formatiereZeitraumDe(von, bis)).toBe(erwartet));
});

describe("formatiereZeitpunktBerlin (Re-Export)", () => {
  it("rechnet UTC-Zeitstempel inkl. Mitternachtswechsel nach Europe/Berlin (MEZ/MESZ) um und unterstützt Sekunden", () => {
    expect(formatiereZeitpunktBerlin("2026-12-17T23:30:05.000Z")).toBe("18.12.2026, 00:30 Uhr");
    expect(formatiereZeitpunktBerlin("2026-12-17T23:30:05.000Z", { mitSekunden: true, mitUhr: false })).toBe(
      "18.12.2026, 00:30:05",
    );
    expect(formatiereZeitpunktBerlin("2026-07-31T22:15:09.000Z")).toBe("01.08.2026, 00:15 Uhr");
    expect(formatiereZeitpunktBerlin("2026-07-31T22:15:09.000Z", { mitSekunden: true })).toBe(
      "01.08.2026, 00:15:09 Uhr",
    );
    expect(formatiereZeitpunktBerlin(null)).toBe("–");
  });
});

describe("ersetzeIsoDatenDe", () => {
  it("wandelt gültige ISO-Daten in Texten um und lässt ungültige sowie Schuljahre unberührt", () => {
    expect(ersetzeIsoDatenDe("Vertragsende am 2027-07-31 (2026/27-2)")).toBe("Vertragsende am 31.07.2027 (2026/27-2)");
    expect(ersetzeIsoDatenDe("Wechsel 2026-08-01 bis 2027-01-31")).toBe("Wechsel 01.08.2026 bis 31.01.2027");
    expect(ersetzeIsoDatenDe("Ungültig: 2026-02-30")).toBe("Ungültig: 2026-02-30");
  });
});
