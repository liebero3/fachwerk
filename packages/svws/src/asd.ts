import lehrbefaehigungData from "../../../third_party/svws-kataloge/lehrbefaehigung.json" with { type: "json" };
import lehramtData from "../../../third_party/svws-kataloge/lehramt.json" with { type: "json" };

export interface AsdKatalogEintrag {
  id: number;
  kuerzel: string;
  schluessel: string;
  text: string;
}

const lehrbefMap = new Map<number, AsdKatalogEintrag>();
for (const e of lehrbefaehigungData.eintraege as AsdKatalogEintrag[]) {
  lehrbefMap.set(e.id, e);
}

const lehramtMap = new Map<number, AsdKatalogEintrag>();
for (const e of lehramtData.eintraege as AsdKatalogEintrag[]) {
  lehramtMap.set(e.id, e);
}

export function lookupLehrbefaehigung(katalogId: number): AsdKatalogEintrag | undefined {
  return lehrbefMap.get(katalogId);
}

export function lookupLehramt(katalogId: number): AsdKatalogEintrag | undefined {
  return lehramtMap.get(katalogId);
}

/** Ermittelt aus dem Lehramt-Katalogtext die abgedeckten Sekundarstufen (Gymnasium/Sek II -> beide). */
export function stufenAusLehramt(lehramtKatalogId: number | null): Array<"Sek I" | "Sek II"> {
  if (lehramtKatalogId === null) return ["Sek I", "Sek II"];
  const entry = lehramtMap.get(lehramtKatalogId);
  const txt = (entry?.text ?? "").toLowerCase();
  if (txt.includes("gymnasium") || txt.includes("gesamtschule") || txt.includes("sekundarstufe ii")) {
    return ["Sek I", "Sek II"];
  }
  if (txt.includes("sekundarstufe i") || txt.includes("realschule") || txt.includes("hauptschule")) {
    return ["Sek I"];
  }
  return ["Sek I", "Sek II"];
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
