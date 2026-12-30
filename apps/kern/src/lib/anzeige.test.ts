import { describe, expect, it } from "vitest";
import { lerngruppeMitJahrgang, mitKomma } from "./anzeige";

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
