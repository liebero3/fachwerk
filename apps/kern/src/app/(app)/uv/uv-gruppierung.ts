import type { UvKonfliktErweitert } from "@fachwerk/fach";

/** Standard-Seitenzahl innerhalb einer aufgeklappten Konfliktgruppe. */
export const GRUPPE_SEITENGROESSE = 25;

export interface KonfliktGruppe {
  schluessel: string;
  stufe: UvKonfliktErweitert["stufe"];
  art: string;
  titel: string;
  eintraege: UvKonfliktErweitert[];
  zaehler: {
    gesamt: number;
    offen: number;
    in_klaerung: number;
    geklaert: number;
  };
}

const STUFE_REIHENFOLGE: Record<UvKonfliktErweitert["stufe"], number> = {
  blocker: 0,
  entscheiden: 1,
  hinweis: 2,
};

const ART_TITEL: Record<string, string> = {
  UNBESETZTE_LERNGRUPPE: "Unbesetzte Lerngruppen",
  PERSON_ABWESEND: "Abwesende oder ausgeschiedene Lehrkräfte",
  UNMOEGLICHER_ZEITSCHNITT: "Unmögliche oder überlappende Zeitschnitte",
  SALDO_BLOCKER: "Starke Deputatsüberdeckung (harte Grenze)",
  FACHFREMD: "Fachfremder Unterricht",
  VORSCHLAG_WEICHT_VON_VORBELEGUNG_AB: "Abweichungen von 📌-Vorbelegungen",
  VORBEREITUNGSDIENST_LIMIT: "Vorbereitungsdienst-Obergrenze überschritten",
  FACHRAHMEN_ABWEICHUNG: "Abweichungen vom Fachrahmen",
  LEHRKRAFTWECHSEL_FORTFUEHRUNG: "Lehrkraftwechsel in fortgeführten Lerngruppen",
  VIELE_KORREKTURGRUPPEN: "Viele Korrekturgruppen",
  DOPPELTE_SCHIENE: "Doppelbelegungen in derselben Schiene",
  KLASSENLEITUNG_OHNE_UNTERRICHT: "Klassenleitungen ohne Unterricht in der Klasse",
};

/** Bestimmt Konfliktart und verständliche Gruppenüberschrift anhand von Stufe, Code und Schlüssel. */
export function konfliktKategorie(k: UvKonfliktErweitert): { schluessel: string; art: string; titel: string } {
  const istUnterdeckung =
    k.code === "SALDO_TOLERANZ" && k.konflikt_key.startsWith("SALDO_UNTERDECKUNG|");
  const art = istUnterdeckung ? "SALDO_UNTERDECKUNG" : k.code;

  let titel: string;
  if (art === "SALDO_UNTERDECKUNG") {
    titel =
      k.stufe === "entscheiden"
        ? "Starke Unterdeckung (freie Stunden)"
        : "Freie Stunden / Halbjahresausgleich";
  } else if (art === "SALDO_TOLERANZ") {
    titel =
      k.stufe === "hinweis"
        ? "Halbjahres-Überdeckung mit Jahresausgleich"
        : "Deputatsüberdeckung außerhalb Toleranz";
  } else {
    titel = ART_TITEL[art] ?? `Weitere Punkte (${art.replace(/_/g, " ")})`;
  }

  return { schluessel: `${k.stufe}::${art}`, art, titel };
}

/**
 * Fasst gleichartige offene Punkte der Unterrichtsverteilung nach Schweregrad und Konfliktart zusammen.
 * Gruppen mit höchster Dringlichkeit und offenen Punkten stehen zuerst; innerhalb einer Gruppe bleibt
 * die ursprüngliche Reihenfolge der Einträge erhalten.
 */
export function gruppiereUvKonflikte(konflikte: readonly UvKonfliktErweitert[]): KonfliktGruppe[] {
  const gruppen = new Map<string, KonfliktGruppe>();

  for (const k of konflikte) {
    const { schluessel, art, titel } = konfliktKategorie(k);
    let gruppe = gruppen.get(schluessel);
    if (!gruppe) {
      gruppe = {
        schluessel,
        stufe: k.stufe,
        art,
        titel,
        eintraege: [],
        zaehler: { gesamt: 0, offen: 0, in_klaerung: 0, geklaert: 0 },
      };
      gruppen.set(schluessel, gruppe);
    }
    gruppe.eintraege.push(k);
    gruppe.zaehler.gesamt += 1;
    if (k.status === "offen") gruppe.zaehler.offen += 1;
    else if (k.status === "in_klaerung") gruppe.zaehler.in_klaerung += 1;
    else gruppe.zaehler.geklaert += 1;
  }

  return [...gruppen.values()].sort(
    (a, b) =>
      STUFE_REIHENFOLGE[a.stufe] - STUFE_REIHENFOLGE[b.stufe] ||
      Number(b.zaehler.offen > 0) - Number(a.zaehler.offen > 0) ||
      b.zaehler.gesamt - a.zaehler.gesamt ||
      a.titel.localeCompare(b.titel, "de"),
  );
}
