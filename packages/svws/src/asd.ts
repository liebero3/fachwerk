/**
 * Katalog-IDs und Zuordnungen für Lehrbefähigungen, Lehrämter und Mehr-/Minderleistungen im
 * rein lesenden SVWS-Extraktor.
 *
 * Katalog-IDs und Bezeichnungen abgeleitet aus dem SVWS-Server-Projekt
 * (© Ministerium für Schule und Bildung NRW, BSD-3-Clause) auf Basis der amtlichen
 * Schulstatistik-Schlüssel NRW (ASD).
 */

export interface AsdKatalogEintrag {
  id: number;
  kuerzel: string;
  schluessel: string;
  text: string;
}

export interface LehramtEintrag extends AsdKatalogEintrag {
  stufen: ReadonlyArray<"Sek I" | "Sek II">;
  /** True, wenn die Sekundarstufen-Zuordnung aus dem Lehramt allein nicht eindeutig ist. */
  hinweis: boolean;
}

const LEHRBEFAEHIGUNG_TUPLES: ReadonlyArray<readonly [number, string, string]> = [
  [174, "AH", "Arbeitslehre / Schwerpunkt Hauswirtschaft"],
  [175, "AL", "Arbeitslehre"],
  [176, "AM", "Arabisch (Herkunftssprache)"],
  [177, "AT", "Arbeitslehre / Schwerpunkt Technik"],
  [178, "AW", "Arbeitslehre / Wirtschaft"],
  [179, "BE", "Betreuung"],
  [180, "BI", "Biologie"],
  [181, "BM", "Bosnisch (Herkunftssprache)"],
  [182, "C", "Chinesisch"],
  [183, "CH", "Chemie"],
  [184, "CM", "Kroatisch (Herkunftssprache)"],
  [185, "D", "Deutsch"],
  [186, "E", "Englisch"],
  [187, "EK", "Erdkunde / Geographie"],
  [188, "EM", "Serbisch (Herkunftssprache)"],
  [189, "ER", "Evangelische Religionslehre"],
  [190, "F", "Französisch"],
  [191, "FP", "Fachpraxis"],
  [192, "G", "Griechisch"],
  [193, "GE", "Geschichte"],
  [194, "GM", "Neugriechisch (Herkunftssprache)"],
  [195, "GP", "Geschichte / Politische Bildung"],
  [196, "GS", "Gestaltung mit Kunst und Textilgestaltung"],
  [197, "GU", "Gesamtunterricht"],
  [198, "H", "Hebräisch"],
  [199, "HA", "Hauswirtschaft"],
  [200, "HR", "Jüdische Religionslehre"],
  [201, "HW", "Hauswirtschaft(-swissenschaft)"],
  [202, "I", "Italienisch"],
  [203, "IF", "Informatik"],
  [204, "IM", "Italienisch (Herkunftssprache)"],
  [205, "IR", "Islamkunde"],
  [206, "K", "Japanisch"],
  [207, "KG", "Kunst / Gestalten"],
  [208, "KR", "Katholische Religionslehre"],
  [209, "KS", "Kurzschrift"],
  [210, "KU", "Kunst"],
  [211, "KW", "Kunstwissenschaft"],
  [212, "L", "Lateinisch"],
  [213, "LI", "Literaturwissenschaft"],
  [214, "LM", "Albanisch (Herkunftssprache)"],
  [215, "LN", "Linguistik"],
  [216, "M", "Mathematik"],
  [217, "MM", "Mazedonisch (Herkunftssprache)"],
  [218, "MS", "Maschinenschreiben"],
  [219, "MU", "Musik"],
  [220, "N", "Niederländisch"],
  [221, "O", "Portugiesisch"],
  [222, "OA", "Ohne Angabe"],
  [223, "OM", "Portugiesisch (Herkunftssprache)"],
  [224, "OR", "Orthodoxe Religionslehre"],
  [225, "PA", "Pädagogik"],
  [226, "PH", "Physik (Astronomie)"],
  [227, "PI", "Philosophie / Praktische Philosophie"],
  [228, "PK", "Politik"],
  [229, "PL", "Philosophie"],
  [230, "PM", "Polnisch (Herkunftssprache)"],
  [231, "PP", "Praktische Philosophie"],
  [232, "PS", "Psychologie"],
  [233, "R", "Russisch"],
  [234, "RM", "Russisch (Herkunftssprache)"],
  [235, "RW", "Rechtswissenschaft"],
  [236, "S", "Spanisch"],
  [237, "SE", "Sozial- und Erziehungswissenschaft"],
  [238, "SF", "Sozialpflege"],
  [239, "SM", "Spanisch (Herkunftssprache)"],
  [240, "SN", "Sonderpädagogik"],
  [241, "SO", "Sozialpädagogik"],
  [242, "SP", "Sport"],
  [243, "SR", "sonstige Sprachen"],
  [244, "SU", "Sachunterricht"],
  [245, "SW", "Sozialwissenschaften"],
  [246, "T", "Türkisch"],
  [247, "TC", "Technik"],
  [248, "TE", "Technologie"],
  [249, "TM", "Türkisch (Herkunftssprache)"],
  [250, "TX", "Textilgestaltung"],
  [251, "UW", "Unterweisung"],
  [252, "W", "Werken / Musisches Werken"],
  [253, "WM", "Slowenisch (Herkunftssprache)"],
  [254, "WP", "Wirtschaftslehre/Politik"],
  [255, "WT", "Technisches Werken"],
  [256, "WW", "Wirtschafts- und Arbeitslehre / Wirtschaftswissenschaften"],
  [257, "XM", "sonstige Herkunftssprache"],
  [258, "YR", "Syrisch-orthodoxe Religionslehre"],
  [259, "Z", "Neugriechisch"],
  [260, "AR", "Alevitische Religionslehre nach den Grundsätzen des AABF"],
  [261, "AE", "Ästhetische Erziehung"],
  [262, "DZ", "Deutsch für Schülerinnen und Schüler mit Zuwanderungsgeschichte"],
  [263, "MG", "Mathematische Grundbildung"],
  [264, "NG", "Natur- und Gesellschaftswissenschaften"],
  [265, "SB", "Sprachliche Grundbildung"],
  [266, "MB", "Religionslehre der mennonitischen Brüdergemeinden in NRW (Lehrerlaubnis)"],
  [267, "VM", "Bulgarisch (Herkunftssprache)"],
  [268, "QM", "Farsi (Herkunftssprache)"],
  [269, "YM", "Koreanisch (Herkunftssprache)"],
  [270, "ZM", "Kurdische Sprachen (Herkunftssprache) (Sorani, Komaci, Zaza)"],
  [271, "NM", "Niederländisch (Herkunftssprache)"],
  [272, "UM", "Rumänisch (Herkunftssprache)"],
  [273, "IL", "Islamische Religionslehre"],
  [274, "A", "Arabisch"],
  [275, "BN", "Braille´sche Punktschrift"],
  [276, "DS", "Darstellen und Gestalten"],
  [277, "EL", "Hauswirtschaft (Konsum / Ernährung / Gesundheit)"],
  [278, "DF", "Design / Fotografie"],
  [279, "GW", "Gesellschaftswissenschaften"],
  [280, "MJ", "Malerei / Grafik / Gestaltung"],
  [281, "NW", "Naturwissenschaften"],
  [282, "SI", "Sozialwesen"],
  [283, "ZB", "Zusatzqualifikation Bilinguales Lernen"],
  [284, "AN", "Aramäisch (Herkunftssprache)"],
  [285, "CN", "Chinesisch (Herkunftssprache)"],
  [286, "FM", "Französisch (Herkunftssprache)"],
  [287, "JM", "Japanisch (Herkunftssprache)"],
  [288, "MN", "Ungarisch (Herkunftssprache)"],
  [289, "RN", "Romanes (Herkunftssprache)"],
  [290, "TN", "Thai (Herkunftssprache)"],
  [291, "UN", "Ukrainisch (Herkunftssprache)"],
  [292, "DG", "Deutsche Gebärdensprache"],
  [293, "IG", "Ingenieurwissenschaft und Ingenieurtechnik"],
  [294, "WK", "Wirtschaft-Politik"],
];

const SEK1_ONLY: ReadonlyArray<"Sek I" | "Sek II"> = ["Sek I"];
const SEK2_ONLY: ReadonlyArray<"Sek I" | "Sek II"> = ["Sek II"];
const SEK1_UND_2: ReadonlyArray<"Sek I" | "Sek II"> = ["Sek I", "Sek II"];
const KEINE_STUFE: ReadonlyArray<"Sek I" | "Sek II"> = [];

/**
 * Explizite Zuordnung der amtlichen NRW-Lehramt-Katalog-IDs zu Sekundarstufen.
 * Verhindert Fehlzuordnungen (z. B. HRGe/HRS mit Wort „Gesamtschule“ darf NIE Sek II erhalten).
 */
const LEHRAMT_TUPLES: ReadonlyArray<
  readonly [number, string, string, ReadonlyArray<"Sek I" | "Sek II">, boolean]
> = [
  [82, "00", "Primarstufe", KEINE_STUFE, true],
  [83, "01", "Grund- und Hauptschule (Stufenschwerpunkt I)", KEINE_STUFE, true],
  [84, "02", "Grund- und Hauptschule (Stufenschwerpunkt II)", SEK1_ONLY, false],
  [85, "03", "Volksschule (altes Lehramt)", SEK1_ONLY, false],
  [86, "09", "Sonderpädagogik", KEINE_STUFE, true],
  [87, "10", "Sonderschulen (altes Lehramt)", KEINE_STUFE, true],
  [88, "11", "Sonderpädagogik und Primarstufe", KEINE_STUFE, true],
  [89, "12", "Sonderpädagogik und Sekundarstufe I", SEK1_ONLY, false],
  [90, "14", "Sonderpädagogik LPO 03", KEINE_STUFE, true],
  [91, "15", "GHRGe – Schwerpunkt Grundschule", KEINE_STUFE, true],
  [92, "16", "GHRGe – Schwerpunkt Haupt-/Real-/Gesamtschule", SEK1_ONLY, false],
  [93, "19", "Sekundarstufe I und Primarstufe", SEK1_ONLY, false],
  [94, "20", "Sekundarstufe I", SEK1_ONLY, false],
  [95, "21", "Realschule (altes Lehramt)", SEK1_ONLY, false],
  [96, "24", "Sekundarstufe II und Sekundarstufe I", SEK1_UND_2, false],
  [97, "25", "Gymnasium (altes Lehramt)", SEK1_UND_2, false],
  [98, "27", "Gymnasium und Gesamtschule", SEK1_UND_2, false],
  [99, "29", "Sekundarstufe II (ohne berufliche Fachrichtung)", SEK2_ONLY, false],
  [100, "30", "Berufsbildende Schulen (altes Lehramt)", SEK2_ONLY, false],
  [101, "31", "Sekundarstufe II und Sonderpädagogik", SEK2_ONLY, false],
  [102, "32", "Sekundarstufe II (mit beruflicher Fachrichtung)", SEK2_ONLY, false],
  [103, "35", "Berufskolleg", SEK2_ONLY, false],
  [104, "40", "Fachhochschullehrkraft", KEINE_STUFE, true],
  [105, "50", "Fachlehrkraft an Förderschulen", KEINE_STUFE, true],
  [106, "51", "Religionslehrkraft, Geistliche, Katechet", KEINE_STUFE, true],
  [107, "52", "Fachlehrkraft Werkstattlehrer (§ 36 LVO)", KEINE_STUFE, true],
  [108, "53", "Fachlehrkraft", KEINE_STUFE, true],
  [109, "54", "Fachlehrkraft Kurzschrift/Maschinenschreiben", KEINE_STUFE, true],
  [110, "55", "Fachlehrkraft technischer Lehrer BK", KEINE_STUFE, true],
  [111, "56", "Schulkindergärtner/-in", KEINE_STUFE, true],
  [112, "57", "Sozialarbeiter/-in / Sozialpädagoge/-in", KEINE_STUFE, true],
  [113, "58", "Erzieher/-in", KEINE_STUFE, true],
  [114, "59", "Sonstige pädagogische Unterrichtshilfe", KEINE_STUFE, true],
  [115, "60", "Sozialpädagoge/-in mit sonderpäd. Zusatzausbildung", KEINE_STUFE, true],
  [116, "61", "Erzieher/-in mit sonderpäd. Zusatzausbildung", KEINE_STUFE, true],
  [117, "62", "Unterrichtshilfe mit sonderpäd. Zusatzausbildung", KEINE_STUFE, true],
  [118, "96", "Hochschulabschluss ohne 2. Staatsprüfung", KEINE_STUFE, true],
  [119, "97", "Qualifikation außerhalb Geltungsbereich GG", KEINE_STUFE, true],
  [120, "98", "Lehramtsanwärter/-in / Studienreferendar/-in", KEINE_STUFE, true],
  [121, "99", "Sonstige", KEINE_STUFE, true],
  [122, "70", "Schulverwaltungsassistent/-in", KEINE_STUFE, true],
  [123, "04", "Grundschule", KEINE_STUFE, true],
  [124, "17", "Haupt-, Real- und Gesamtschule", SEK1_ONLY, false],
  [125, "08", "Sonderpädagogische Förderung", KEINE_STUFE, true],
  [126, "18", "Haupt-, Real-, Sekundar- und Gesamtschule", SEK1_ONLY, false],
  [127, "49", "Berufskolleg mit einer beruflichen Fachrichtung (§ 40 LVO)", SEK2_ONLY, false],
  [128, "63", "Heilpädagoge/-in", KEINE_STUFE, true],
  [129, "64", "Handwerksmeister/-in", KEINE_STUFE, true],
  [130, "65", "Alltagshelfer/-in", KEINE_STUFE, true],
  [131, "90", "Studierende", KEINE_STUFE, true],
  [132, "52", "Fachlehrkraft Werkstattlehrer (§ 34 LVO)", KEINE_STUFE, true],
];

const lehrbefMap = new Map<number, AsdKatalogEintrag>();
for (const [id, kuerzel, text] of LEHRBEFAEHIGUNG_TUPLES) {
  lehrbefMap.set(id, { id, kuerzel, schluessel: kuerzel, text });
}

const lehramtMap = new Map<number, LehramtEintrag>();
for (const [id, kuerzel, text, stufen, hinweis] of LEHRAMT_TUPLES) {
  lehramtMap.set(id, { id, kuerzel, schluessel: kuerzel, text, stufen, hinweis });
}

export function lookupLehrbefaehigung(katalogId: number): AsdKatalogEintrag | undefined {
  return lehrbefMap.get(katalogId);
}

export function lookupLehramt(katalogId: number): LehramtEintrag | undefined {
  return lehramtMap.get(katalogId);
}

/**
 * Ermittelt aus der amtlichen Lehramt-Katalog-ID die gesichert abgedeckten Sekundarstufen.
 * Unbekannte, fehlende oder nicht-gymnasiale Lehrämter erhalten KEINE automatische Sek-II-Freigabe,
 * sondern setzen hinweis=true für die Prüfliste.
 */
export function stufenAusLehramt(lehramtKatalogId: number | null): {
  stufen: ReadonlyArray<"Sek I" | "Sek II">;
  hinweis: boolean;
  bezeichnung: string | null;
} {
  if (lehramtKatalogId === null) {
    return { stufen: KEINE_STUFE, hinweis: true, bezeichnung: null };
  }
  const entry = lehramtMap.get(lehramtKatalogId);
  if (!entry) {
    return { stufen: KEINE_STUFE, hinweis: true, bezeichnung: `Unbekanntes Lehramt #${lehramtKatalogId}` };
  }
  return { stufen: entry.stufen, hinweis: entry.hinweis, bezeichnung: entry.text };
}

/**
 * Bildet schulspezifische Fremdsprachen-Statistikkürzel (z. B. F6, L6, S0, S8, E5, I0, R8, N0)
 * auf das amtliche Lehrbefähigungs-Basiskürzel (F, L, S, E, I, R, N …) ab.
 */
export function basisFremdspracheKuerzel(fachKrz: string): string {
  const norm = fachKrz.trim().toUpperCase();
  const m = /^([EFGLSIRNCHTKOZA])\d$/.exec(norm);
  return m ? m[1]! : norm;
}

export function mapAnerkennung(
  anerkennungId: number | null,
): {
  art: "Lehrbefähigung" | "Unterrichtserlaubnis" | "Unterrichtspraxis ohne formale Befähigung";
  hinweis: boolean;
} {
  if (anerkennungId === 1) return { art: "Lehrbefähigung", hinweis: false };
  if (anerkennungId === 2) return { art: "Unterrichtserlaubnis", hinweis: false };
  if (anerkennungId === 3) return { art: "Unterrichtspraxis ohne formale Befähigung", hinweis: false };
  return { art: "Unterrichtspraxis ohne formale Befähigung", hinweis: true };
}

export type KapazitaetZielfeld =
  | "umfang_add"
  | "umfang_sub"
  | "ermaessigung"
  | "abwesenheit"
  | "mehrleistung"
  | "pruefliste";

/** Verbindliche Zuordnung aller Mehr- und Minderleistungs-Schlüssel (100–380) gemäß svws-import-export.md. */
export function mapMehrMinderleistung(
  katalog: "mehrleistung" | "minderleistung",
  schluesselRaw: string | null,
): { ziel: KapazitaetZielfeld; prueflisteHinweis: boolean } {
  const code = (schluesselRaw ?? "").trim();
  if (katalog === "mehrleistung") {
    switch (code) {
      case "100":
      case "110":
      case "170":
        return { ziel: "mehrleistung", prueflisteHinweis: false };
      case "150":
        return { ziel: "umfang_add", prueflisteHinweis: false };
      case "160":
      case "165":
        return { ziel: "pruefliste", prueflisteHinweis: true };
      default:
        return { ziel: "pruefliste", prueflisteHinweis: true };
    }
  }
  switch (code) {
    case "200":
    case "210":
    case "220":
      return { ziel: "ermaessigung", prueflisteHinweis: false };
    case "230":
    case "250":
    case "255":
    case "290":
      return { ziel: "abwesenheit", prueflisteHinweis: false };
    case "240":
    case "260":
      return { ziel: "abwesenheit", prueflisteHinweis: true };
    case "270":
    case "275":
    case "300":
    case "370":
    case "380":
      return { ziel: "ermaessigung", prueflisteHinweis: true };
    case "350":
      return { ziel: "umfang_sub", prueflisteHinweis: false };
    case "280":
    case "360":
    case "365":
      return { ziel: "pruefliste", prueflisteHinweis: true };
    default:
      return { ziel: "pruefliste", prueflisteHinweis: true };
  }
}

export function mapEinsatzstatus(
  raw: string | null,
): "nur hier tätig" | "Stammschule hier und auch anderswo tätig" | "Stammschule anderswo" {
  const val = (raw ?? "*").trim().toUpperCase();
  if (val === "A") return "Stammschule hier und auch anderswo tätig";
  if (val === "B") return "Stammschule anderswo";
  return "nur hier tätig";
}

export function mapAnrechnungTopf(
  grundKrz: string,
): "Anrechnungsstunden der Schule" | "Leitungszeit" | "zweckgebundene Zuweisung" {
  const g = grundKrz.trim();
  if (g === "900" || g === "905" || g === "915") return "Leitungszeit";
  if (g === "940" || g === "960" || g === "605" || g === "610") return "zweckgebundene Zuweisung";
  return "Anrechnungsstunden der Schule";
}
