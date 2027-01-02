import path from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import {
  ANRECHNUNG_TOPF_WERTE,
  aufgabe,
  bedarf,
  besetzungsvorgang,
  createVerifiedBackup,
  einsatz,
  gvp_fassung,
  newId,
  normalisiereAnrechnungTopf,
  planstand,
  qualifikation,
  schule_einstellung,
  schulprogrammziel,
  toCentihours,
  voraussetzung,
  withImmediateTransaction,
  type Centihours,
  type FachwerkConnection,
  type FachwerkDb,
} from "@fachwerk/schema";
import { ermittleWirksameZuteilungen } from "./abfragen.ts";
import { protokolliere } from "./protokoll.ts";
import {
  gruppiere,
  ladePerson,
  ladePlan,
  nachText,
  nichtGefunden,
  PERSON_KURZ,
  pruefeDaten,
  pruefeDatum,
  schreibe,
} from "./stufe3-intern.ts";
import {
  berechneAnrechnungsanteilCh,
  ermittleAktuellsteNachweise,
  hatEinsatzNachfolge,
  istEinsatzImPlanAktiv,
  istFormaleQualifikation,
  istWunschSichtbarFuerSchulleitung,
  lokalesDatumDe,
  stichtagFuerPlan,
} from "./stufe3-helfer.ts";
import { felder } from "./uv-helfer.ts";
import { addDaysIso, addMonthsIso, Fachfehler } from "./validierung.ts";
import type {
  AufgabeRec,
  BesetzungsvorgangRec,
  GvpFassungRec,
  PersonKurz,
  PlanAbzug,
  PlanstandRec,
  SchulprogrammzielRec,
  WunschRec,
} from "./types.ts";

export const GVP_BEREICHE = [
  "1.1 Schulleitung",
  "1.2 Fachbereichskoordination",
  "1.3 Stufenkoordination",
  "1.4 Büchereien/Sammlungen",
  "1.5 Fächerübergreifende Schwerpunkte",
  "2 Schulspezifische Schwerpunkte",
  "Weitere: Gremien und Wahlämter",
] as const;

export const AUFGABE_ARTEN = [
  "Funktion",
  "Beauftragung mit Rechtspflicht",
  "Klassenleitung",
  "organisatorische Sonderaufgabe",
  "pädagogische Sonderaufgabe",
  "AG",
  "Anrechnung",
] as const;

export const FUNKTIONSARTEN = [
  "Schulleitungsmitglied",
  "Funktionsstelle mit genehmigtem Aufgabenkatalog",
  "Beförderungsamt",
  "dauerhaft übertragen",
  "schriftlich bestellt",
  "Wahlamt",
  "extern/Träger",
] as const;

export const HERKUNFT_ARTEN = [
  "Rechtspflicht",
  "Schulprogramm",
  "Organisation",
  "Gremium",
] as const;

export const ANRECHNUNG_TOEPFE = ANRECHNUNG_TOPF_WERTE;

export interface RechtlichePrueflisteEintrag {
  schluessel: string;
  bezeichnung: string;
  fundstelle: string;
  besetzung_durch: string;
  gvp_bereich: string;
  art: string;
  funktionsart: string;
  qualifikation_entlastung_frist: string;
  hinweis: string;
  pflicht_kategorie: "pflicht" | "bedingt" | "empfohlen";
  default_soll_personen: number;
  default_soll_vertretung: number;
  suchmuster: string[];
}

/** Spalten der Prüfliste in der Reihenfolge von `RechtlichePrueflisteEintrag`. */
type PrueflisteZeile = [
  schluessel: string, bezeichnung: string,
  fundstelle: string, besetzung_durch: string,
  gvp_bereich: string, art: string, funktionsart: string,
  qualifikation_entlastung_frist: string,
  hinweis: string,
  pflicht_kategorie: RechtlichePrueflisteEintrag["pflicht_kategorie"],
  default_soll_personen: number, default_soll_vertretung: number, suchmuster: string[],
];

const PRUEFLISTE_ZEILEN: PrueflisteZeile[] = [
  [
    "RP_SCHULLEITUNG", "Schulleitung und ständige Vertretung",
    "§§ 59, 60 SchulG", "Schulaufsicht",
    "1.1 Schulleitung", "Funktion", "Schulleitungsmitglied",
    "Befähigung für das Lehramt, Leitungszeit nach § 5 VO zu § 93 Abs. 2 SchulG",
    "Gesamtverantwortung, Aufsichts- und Organisationsverantwortung.",
    "pflicht", 2, 1, ["schulleitung", "ständige vertretung", "§ 59", "§ 60 schulg"],
  ],
  [
    "RP_KLASSENLEITUNG", "Klassenleitung",
    "§ 18 ADO, § 71 SchulG", "Schulleitung",
    "1.3 Stufenkoordination", "Klassenleitung", "dauerhaft übertragen",
    "Soll-Köpfe aus Jahrgangsgerüst (Züge Sek I)",
    "Eine Aufgabe im Katalog; einzelne Klassen stehen im Feld detail.",
    "pflicht", 1, 1, ["klassenleitung", "§ 18 ado"],
  ],
  [
    "RP_FACHVORSITZ", "Vorsitz der Fachkonferenzen",
    "§ 70 Abs. 1 SchulG", "Wahl durch Fachkonferenz",
    "Weitere: Gremien und Wahlämter", "Funktion", "Wahlamt",
    "Wahl für ein Schuljahr (§ 64 Abs. 2 SchulG)",
    "Bei Wahlämtern wird nur das Wahlergebnis dokumentiert.",
    "pflicht", 1, 1, ["fachkonferenz", "fachvorsitz", "§ 70"],
  ],
  [
    "RP_LEHRERRAT", "Lehrerrat",
    "§ 69 SchulG", "Wahl durch Lehrerkonferenz",
    "Weitere: Gremien und Wahlämter", "Funktion", "Wahlamt",
    "Wahl für vier Schuljahre; angemessene Entlastung vorgesehen",
    "Beteiligungsgremium der Lehrkräfte.",
    "pflicht", 3, 0, ["lehrerrat", "§ 69 schulg"],
  ],
  [
    "RP_SV_VERBINDUNG", "Verbindungslehrkräfte der Schülervertretung",
    "§ 74 Abs. 7 SchulG", "Wahl durch Schülerrat",
    "Weitere: Gremien und Wahlämter", "pädagogische Sonderaufgabe", "Wahlamt",
    "Bis zu drei Verbindungslehrkräfte, Wahl durch den Schülerrat",
    "Wahlperioden im Blick behalten.",
    "pflicht", 2, 0, ["verbindungslehr", "sv-", "schülervertretung", "§ 74"],
  ],
  [
    "RP_SCHULKONFERENZ", "Vertretung der Lehrkräfte in der Schulkonferenz",
    "§ 68 Abs. 4, § 66 Abs. 1 und 3 SchulG", "Wahl durch Lehrerkonferenz",
    "Weitere: Gremien und Wahlämter", "Funktion", "Wahlamt",
    "Zahl richtet sich nach Größe der Schulkonferenz",
    "Wahl durch die Lehrerkonferenz.",
    "pflicht", 6, 0, ["schulkonferenz", "§ 66"],
  ],
  [
    "RP_STUFENLEITUNG_S2", "Stufenleitung / Jahrgangsstufenleitung Sek II",
    "§ 71 Abs. 4 SchulG, § 19 ADO, § 5 Abs. 2 APO-GOSt", "Schulleitung",
    "1.3 Stufenkoordination", "Funktion", "dauerhaft übertragen",
    "Oberstufenberatung zusammen mit Schulleitung und Oberstufenkoordination",
    "Ab EF 2027/28 lautet die Bezeichnung in § 5 Abs. 2 APO-GOSt „Jahrgangsstufenleitung“.",
    "bedingt", 3, 1, ["stufenleitung", "jahrgangsstufenleitung", "beratungslehrkräfte sek ii", "apo-gost", "oberstufenberatung"],
  ],
  [
    "RP_KOORDINATION_GY", "Koordination von Erprobungs-, Mittel- und Oberstufe sowie Fachbereichen",
    "§ 35 ADO, BASS 21-02 Nr. 5 und Nr. 7", "Schulaufsicht",
    "1.3 Stufenkoordination", "Funktion", "Funktionsstelle mit genehmigtem Aufgabenkatalog",
    "Aufgabenkataloge von Funktionsstellen bedürfen der Genehmigung durch die obere Schulaufsicht",
    "Jährliche Überprüfung des GVP nach BASS 21-02 Nr. 7.",
    "pflicht", 3, 0, ["erprobungsstufe", "mittelstufe", "oberstufenkoordination", "fachbereich", "bass 21-02"],
  ],
  [
    "RP_GLEICHSTELLUNG", "Ansprechpartnerin für Gleichstellungsfragen (mit Stellvertretung)",
    "§ 15a Abs. 1 LGG, § 59 Abs. 5 SchulG", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Bestellung nach Anhörung der Lehrerkonferenz; mindestens eine Stellvertreterin; Fortbildung",
    "§ 21 Abs. 7 ADO nennt noch einen überholten Bestellweg; maßgeblich ist § 15a LGG.",
    "pflicht", 1, 1, ["gleichstellung", "15a lgg"],
  ],
  [
    "RP_SICHERHEIT", "Sicherheitsbeauftragte",
    "§ 22 SGB VII, BASS 18-21 Nr. 1", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Ausbildung durch Unfallversicherungsträger; Lehrerrat und SV zu beteiligen",
    "Freistellung nur als Sollvorschrift.",
    "pflicht", 1, 1, ["sicherheitsbeauftr", "§ 22 sgb vii", "bass 18-21"],
  ],
  [
    "RP_ERSTHELFER", "Ersthelferinnen und Ersthelfer",
    "BASS 18-24 Nr. 1.1", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Fortbildung alle zwei Jahre; im Einvernehmen mit Lehrerkonferenz, Beteiligung Lehrerrat",
    "20 % ist der Kostenübernahme-Umfang der Unfallkasse, keine starre Pflichtquote.",
    "pflicht", 4, 0, ["ersthelfer", "erste hilfe", "bass 18-24"],
  ],
  [
    "RP_AUSBILDUNG", "Ausbildungsbeauftragte (Vorbereitungsdienst)",
    "§ 15 OVP", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "dauerhaft übertragen",
    "Im Benehmen mit Lehrerkonferenz; 2 Anrechnungsstunden je LAA insgesamt (§ 13 Abs. 7 OVP)",
    "Zweckgebundene Zuweisung ist nicht der Ausbildungsbeauftragten allein vorbehalten.",
    "bedingt", 1, 1, ["ausbildungsbeauftr", "§ 15 ovp", "referendar", "vorbereitungsdienst"],
  ],
  [
    "RP_DIGITALISIERUNG", "Digitalisierungsbeauftragte",
    "BASS 12-21 Nr. 20", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Verpflichtende Qualifizierung; 1 Wochenstunde; möglichst im Einvernehmen, Beteiligung Lehrerrat",
    "Ersetzt frühere Medienbeauftragte.",
    "pflicht", 1, 1, ["digitalisierungsbeauftr", "bass 12-21 nr. 20"],
  ],
  [
    "RP_BO", "Koordination der Beruflichen Orientierung",
    "BASS 12-21 Nr. 1", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "dauerhaft übertragen",
    "Benehmen mit Lehrerkonferenz; Entlastung ohne feste Zahl (ab Jahrgangsstufe 8)",
    "Gilt für allgemeinbildende Schulen ab Jg. 8.",
    "pflicht", 1, 1, ["berufliche orientierung", "studien- und berufsorientierung", "berufsorientierung", "bass 12-21 nr. 1"],
  ],
  [
    "RP_BERATUNG", "Beratungslehrkraft",
    "§ 9 Abs. 4 ADO, BASS 12-21 Nr. 4", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "pädagogische Sonderaufgabe", "dauerhaft übertragen",
    "Beratungskompetenz (Fortbildung); bis zu 1 Std. je 200 SuS (max. 5 Std.), kein Anspruch",
    "Nur wenn die Schulkonferenz einen Bedarf feststellt (Einvernehmen mit Lehrerkonferenz).",
    "bedingt", 1, 1, ["beratungslehr", "bass 12-21 nr. 4"],
  ],
  [
    "RP_KRISENTEAM", "Team für Beratung, Gewaltprävention und Krisenintervention",
    "BASS 12-21 Nr. 4", "Schulleitung",
    "2 Schulspezifische Schwerpunkte", "pädagogische Sonderaufgabe", "dauerhaft übertragen",
    "Empfohlen, keine Rechtspflicht",
    "Schulkrisenteam / Prävention.",
    "empfohlen", 2, 0, ["krisenteam", "krisenintervention", "gewaltprävention"],
  ],
  [
    "RP_GEFAHRSTOFFE", "Beauftragung für Gefahrstoffe",
    "RISU-NRW (BASS 18-29 Nr. 5), Abschnitt I – 3.2", "Schulleitung",
    "1.4 Büchereien/Sammlungen", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Schriftlich an nur eine fachkundige Lehrkraft mit Zustimmung; Entlastung aus Leitungszeit",
    "Kann-Übertragung; Gesamtverantwortung bleibt bei der Schulleitung.",
    "bedingt", 1, 0, ["gefahrstoff", "risu-nrw", "bass 18-29"],
  ],
  [
    "RP_STRAHLENSCHUTZ", "Strahlenschutzbeauftragte",
    "§§ 69, 70 StrlSchG, § 48 Abs. 1 StrlSchV, RISU-NRW", "Schulträger",
    "1.4 Büchereien/Sammlungen", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Fachkunde Strahlenschutz; Aktualisierung spätestens alle 5 Jahre (§ 48 Abs. 1 StrlSchV)",
    "Erforderlich, wenn radioaktive Stoffe oder Schulröntgeneinrichtungen genutzt werden.",
    "bedingt", 1, 1, ["strahlenschutz", "strlschg"],
  ],
  [
    "RP_RETTUNGSFAEHIGKEIT", "Rettungsfähigkeit für den Schwimmunterricht",
    "BASS 20-22 Nr. 66", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "schriftlich bestellt",
    "Erneuter Nachweis spätestens alle 4 Jahre (auch für Hilfskräfte/Begleitpersonen)",
    "Nachweis gegenüber der Schulleitung erforderlich, sofern Schwimmunterricht stattfindet.",
    "bedingt", 2, 0, ["rettungsfähigkeit", "schwimmunterricht", "bass 20-22"],
  ],
  [
    "RP_DATENSCHUTZ", "Schulische Ansprechperson Datenschutz / behördlicher DSB",
    "§ 1 Abs. 6 VO-DV II", "Schulaufsicht",
    "1.5 Fächerübergreifende Schwerpunkte", "Beauftragung mit Rechtspflicht", "extern/Träger",
    "Regelmäßig behördlich benannt; nur bei schuleigener Bestellung eigene Aufgabe",
    "Ggf. schulinterne Koordination Datenschutz.",
    "bedingt", 1, 0, ["datenschutz", "vo-dv"],
  ],
  [
    "RP_SCHUTZKONZEPT", "Schutzkonzept gegen Gewalt und sexuellen Missbrauch",
    "§ 42 Abs. 6 SchulG", "Schulleitung",
    "2 Schulspezifische Schwerpunkte", "pädagogische Sonderaufgabe", "dauerhaft übertragen",
    "Pflichtaufgabe ohne eigene vorgeschriebene Funktionsbezeichnung",
    "Zuständigkeit für Entwicklung und Fortschreibung festlegen.",
    "pflicht", 1, 1, ["schutzkonzept", "§ 42 abs. 6"],
  ],
  [
    "RP_FORTBILDUNG", "Koordination der verbindlichen Fortbildungsplanung",
    "§ 59 Abs. 6 SchulG", "Schulleitung",
    "1.5 Fächerübergreifende Schwerpunkte", "organisatorische Sonderaufgabe", "dauerhaft übertragen",
    "Pflicht der Schulleitung je Schuljahr (Rolle im Fortbildungserlass erwähnt)",
    "Kein eigener Entlastungsanspruch aus Erlass.",
    "empfohlen", 1, 0, ["fortbildung", "§ 59 abs. 6"],
  ],
];

/**
 * Rechtliche Prüfliste nach Hauptentwurf Abschnitt 7.7 (am Wortlaut der NRW-Vorschriften geprüft).
 * Bewusst statischer Katalog ohne eigene Datenbanktabelle.
 */
export const RECHTLICHE_PRUEFLISTE: readonly RechtlichePrueflisteEintrag[] = PRUEFLISTE_ZEILEN.map((z) => ({
  schluessel: z[0],
  bezeichnung: z[1],
  fundstelle: z[2],
  besetzung_durch: z[3],
  gvp_bereich: z[4],
  art: z[5],
  funktionsart: z[6],
  qualifikation_entlastung_frist: z[7],
  hinweis: z[8],
  pflicht_kategorie: z[9],
  default_soll_personen: z[10],
  default_soll_vertretung: z[11],
  suchmuster: z[12],
}));

/** P2-e: Vergleicht nur Bezeichnung und Fundstelle, nicht den Beschreibungstext („Beratung der Schulleitung“). */
function passtZuPruefliste(
  eintrag: RechtlichePrueflisteEintrag,
  a: { bezeichnung: string; fundstelle?: string | null },
): boolean {
  const hay = `${a.bezeichnung} ${a.fundstelle ?? ""}`.toLowerCase();
  return eintrag.suchmuster.some((m) => hay.includes(m.toLowerCase()));
}

function normalizeBereich(bereich: string | null | undefined): string {
  const b = (bereich ?? "").trim();
  return b || "Ohne GVP-Bereich";
}

function bereichSortOrder(bereich: string): number {
  const idx = GVP_BEREICHE.indexOf(bereich as (typeof GVP_BEREICHE)[number]);
  return idx >= 0 ? idx : GVP_BEREICHE.length + 1;
}

/** Reihenfolge der GVP-Bereiche nach BASS 21-02 Nr. 7, unbekannte Bereiche am Ende. */
function nachBereich<T>(a: [string, T], b: [string, T]): number {
  return bereichSortOrder(a[0]) - bereichSortOrder(b[0]) || a[0].localeCompare(b[0], "de");
}

function nachGvpSortierung(
  a: { gvp_sortierung: number | null; bezeichnung: string },
  b: { gvp_sortierung: number | null; bezeichnung: string },
): number {
  return (a.gvp_sortierung ?? 9999) - (b.gvp_sortierung ?? 9999) || a.bezeichnung.localeCompare(b.bezeichnung, "de");
}

const istVertretungsrolle = (rolle: string): boolean => rolle.toLowerCase().includes("vertret");

export function istWahlamt(besetzungDurch: string | null | undefined): boolean {
  return (besetzungDurch ?? "").toLowerCase().includes("wahl");
}

function assertPlanNichtAbgeschlossen(art: string, aktion: string) {
  if (art === "abgeschlossen") {
    throw new Fachfehler(`Archiv-Planstand ist abgeschlossen und schreibgeschützt (${aktion}).`, 400, "PLAN_ABGESCHLOSSEN");
  }
  if (art === "Variante") {
    throw new Fachfehler(
      `Aufgabenkatalog und GVP können nicht in einer Arbeitsvariante geändert werden – bitte zum Hauptplan wechseln (${aktion}).`,
      400,
      "STAMMDATEN_IN_VARIANTE_GESPERRT",
    );
  }
}

export interface GvpTraegerItem extends PersonKurz {
  einsatz_id: string;
  rolle: string;
  detail: string;
  anrechnungsstunden_ch: Centihours;
  /** Zeitanteiliger Anrechnungsstunden-Anteil im Halbjahr [gilt_ab, gilt_bis] (N-4) */
  anrechnung_anteil_ch: Centihours;
  anrechnung_aus: string | null;
  beginnt_am: string | null;
  endet_am: string | null;
  wirksam_am_stichtag: boolean;
  zeilenart?: string;
  abgang_voraussichtlich: string | null;
  abgang_sicherheit: string | null;
  befristet_bis: string | null;
  erfahrung_halbjahre: number;
  ruecksprache_bis: string | null;
}

export interface GvpAufgabeKnoten {
  aufgabe_id: string;
  bezeichnung: string;
  art: string;
  funktionsart: string | null;
  gvp_bereich: string | null;
  gvp_sortierung: number | null;
  aufgabenbeschreibung: string | null;
  uebergeordnete_aufgabe_id: string | null;
  uebergeordnete_bezeichnung: string | null;
  ziel_id: string | null;
  ziel_bezeichnung: string | null;
  fundstelle: string | null;
  besetzung_durch: string | null;
  ist_wahlamt: boolean;
  fuehrende_quelle: string;
  aktiv: boolean;
  version: number;
  herkunft: string;
  soll_personen: number | null;
  soll_vertretung: number | null;
  anrechnung_vorgesehen_ch: Centihours;
  anrechnung_aus: string | null;
  anrechnung_vergeben_ch: Centihours;
  traeger: GvpTraegerItem[];
  ist_personen: number;
  ist_vertretung: number;
  /** 4 Ein-Personen-Zustände aus Hauptentwurf Abschnitt 4 */
  zustaende: {
    unbesetzt: boolean;
    allein_besetzt: boolean;
    ohne_vertretung: boolean;
    ohne_zweite_qualifizierte_person: boolean;
  };
  nn_rueckfall: {
    aufgabe_id: string;
    bezeichnung: string;
    traeger_text: string;
  } | null;
  voraussetzungen: Array<{
    qualifikation_id: string;
    bezeichnung: string;
    pflicht: boolean;
  }>;
  qualifizierte_reserve: Array<PersonKurz & { ruecksprache_bis: string | null }>;
  wuensche: Array<
    Omit<PersonKurz, "vorname"> & Pick<WunschRec, "wunsch_id" | "richtung" | "sichtbar_fuer">
  >;
  besetzungsvorgang: BesetzungsvorgangRec | null;
  baldig_abgang_traeger: boolean;
}

export interface GvpBereichGruppe {
  bereich: string;
  aufgaben: GvpAufgabeKnoten[];
  summe_anrechnung_vorgesehen_ch: Centihours;
  summe_anrechnung_vergeben_ch: Centihours;
  unbesetzt_anzahl: number;
}

export interface KlassenleitungZeile {
  klasse: string;
  jahrgang: string;
  leitungen: Array<
    Omit<PersonKurz, "vorname"> &
      Pick<GvpTraegerItem, "einsatz_id" | "rolle" | "anrechnungsstunden_ch" | "beginnt_am" | "endet_am"> & {
        unterrichtet_klasse: boolean;
      }
  >;
  hat_leitung: boolean;
  hat_stellvertretung: boolean;
  warnung: string | null;
}

export interface AnrechnungTopfBilanz {
  topf: string;
  budget_ch: Centihours | null; // null bei zweckgebunden / ohne Topf
  vorgesehen_ch: Centihours;
  vergeben_ch: Centihours;
  rest_gegen_vorgesehen_ch: Centihours | null;
  rest_gegen_vergeben_ch: Centihours | null;
  ueberschritten: boolean;
  positionen: Array<{
    aufgabe_id: string;
    bezeichnung: string;
    gvp_bereich: string | null;
    vorgesehen_ch: Centihours;
    vergeben_ch: Centihours;
    traeger_kuerzel: string[];
  }>;
}

export interface SchulprogrammDeckungZeile extends SchulprogrammzielRec {
  status: "gedeckt" | "teilweise" | "ungedeckt_ohne_aufgabe" | "ungedeckt_unbesetzt";
  aufgaben: Array<Pick<GvpAufgabeKnoten, (typeof DECKUNG_FELDER)[number]> & { traeger_kuerzel: string[] }>;
  summe_anrechnung_vorgesehen_ch: Centihours;
  summe_anrechnung_vergeben_ch: Centihours;
}

export interface AufgabenFristEintrag {
  id: string;
  datum: string;
  kategorie: "wahlamt" | "nachweis" | "befristung" | "besetzungsvorgang" | "schulprogramm";
  dringlichkeit: "hoch" | "mittel" | "info";
  titel: string;
  detail: string;
  aufgabe_id?: string;
  person_id?: string;
}

export interface FortbildungsbedarfZeile {
  aufgabe_id: string;
  aufgabe_bezeichnung: string;
  qualifikation_id: string;
  qualifikation_bezeichnung: string;
  qualifizierte_personen_gesamt: number;
  aktuelle_traeger_kuerzel: string[];
  abgang_betroffen: boolean;
  begruendung: string;
}

export interface RechtlichePrueflisteStatus {
  eintrag: RechtlichePrueflisteEintrag;
  status: "besetzt" | "angelegt_unbesetzt" | "fehlt";
  treffer_aufgaben: Array<{ aufgabe_id: string; bezeichnung: string; ist_personen: number }>;
}

export interface GvpPruefHinweis {
  code: string;
  schwere: "warnung" | "hinweis";
  aufgabe_id?: string;
  titel: string;
  detail: string;
}

/** Positivliste der Aufgabenfelder, die in eine unveränderliche GVP-Fassung eingehen. */
const FASSUNG_AUFGABE_FELDER = [
  "aufgabe_id", "bezeichnung", "art", "funktionsart", "gvp_bereich", "gvp_sortierung", "aufgabenbeschreibung",
  "uebergeordnete_aufgabe_id", "uebergeordnete_bezeichnung", "fundstelle", "besetzung_durch", "herkunft",
  "soll_personen", "soll_vertretung", "anrechnung_vorgesehen_ch", "anrechnung_aus",
] as const;
const FASSUNG_VORGANG_FELDER = ["status", "ausschreibung_am", "besetzt_ab", "uebergabe_bis", "notiz"] as const;
const FASSUNG_TRAEGER_FELDER = [
  "person_id", "kuerzel", "name", "vorname", "rolle", "detail", "anrechnungsstunden_ch", "anrechnung_anteil_ch",
  "anrechnung_aus", "beginnt_am", "endet_am", "befristet_bis", "wirksam_am_stichtag",
] as const;
const DECKUNG_FELDER = [
  "aufgabe_id", "bezeichnung", "soll_personen", "ist_personen", "anrechnung_vorgesehen_ch", "anrechnung_vergeben_ch",
] as const;

type FassungTraeger = Pick<GvpTraegerItem, (typeof FASSUNG_TRAEGER_FELDER)[number]>;
/** In älteren Fassungen fehlen Anteil und Stichtagswirkung. */
type SpaeterErgaenzt = "anrechnung_anteil_ch" | "wirksam_am_stichtag";

export interface GvpFassungAbzug {
  schema: "fachwerk-gvp-fassung.v1";
  plan_id: string;
  halbjahr: string;
  plan_art: string;
  schulname: string;
  uebungsdaten_aktiv: boolean;
  stand: string;
  versionsnummer: string;
  toepfe: Pick<PlanstandRec, "anrechnungskontingent_ch" | "leitungszeit_ch">;
  aufgaben: Array<
    Pick<GvpAufgabeKnoten, (typeof FASSUNG_AUFGABE_FELDER)[number]> & {
      nn_rueckfall_text: string | null;
      besetzungsvorgang: Pick<BesetzungsvorgangRec, (typeof FASSUNG_VORGANG_FELDER)[number]> | null;
      traeger: Array<Omit<FassungTraeger, SpaeterErgaenzt> & Partial<Pick<FassungTraeger, SpaeterErgaenzt>>>;
    }
  >;
}

export interface GvpFassungDiffEintrag {
  aufgabe_id: string;
  bezeichnung: string;
  gvp_bereich: string | null;
  art: "neu" | "entfallen" | "geaendert";
  details: string[];
}

export interface AufgabenGvpWorkspaceDaten {
  plan: Pick<PlanstandRec, (typeof WORKSPACE_PLAN_FELDER)[number]> & { partner_gilt_ab: string | null };
  schreibgeschuetzt: boolean;
  stichtag: string;
  selbstauskunft_aktiv: boolean;
  gvp_anrechnung_kollegium: boolean;
  zaehler: {
    gesamt_aktiv: number;
    unbesetzt: number;
    allein_besetzt: number;
    ohne_vertretung: number;
    ohne_zweite_qualifizierte_person: number;
    rechtspflicht: number;
    schulprogramm: number;
    schulprogramm_ungedeckt: number;
    inaktiv: number;
  };
  bereiche: GvpBereichGruppe[];
  inaktive_aufgaben: GvpAufgabeKnoten[];
  alle_aufgaben_optionen: Array<{ aufgabe_id: string; bezeichnung: string; gvp_bereich: string | null }>;
  personen_optionen: Array<PersonKurz & { ist_platzhalter: boolean; ruecksprache_bis: string | null }>;
  qualifikationen_optionen: Array<{ qualifikation_id: string; bezeichnung: string; art: string }>;
  klassenleitungen: {
    aufgabe_id: string | null;
    soll_klassen_aus_geruest: number;
    ist_klassen_mit_leitung: number;
    zeilen: KlassenleitungZeile[];
  };
  anrechnungsbilanz: AnrechnungTopfBilanz[];
  schulprogramm: SchulprogrammDeckungZeile[];
  fristen: AufgabenFristEintrag[];
  fortbildungsbedarf: FortbildungsbedarfZeile[];
  pruefliste: RechtlichePrueflisteStatus[];
  vorab_pruefung: GvpPruefHinweis[];
  fassungen: Array<Omit<GvpFassungRec, "abzug_json"> & { diff_zur_vorfassung: GvpFassungDiffEintrag[] }>;
}

const NACHWEIS_FELDER = ["geprueft_am", "benehmen_am", "genehmigung_am", "aktenzeichen", "bemerkung"] as const;
const WORKSPACE_PLAN_FELDER = [
  "plan_id", "halbjahr", "art", "gilt_ab", "gilt_bis", "anrechnungskontingent_ch", "leitungszeit_ch", "partner_plan_id",
] as const;

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalisiereUnsichtbareZeichen(text: string): string {
  return text.replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, "");
}

function erzeugeUmlautVarianten(term: string): string[] {
  const ascii = term
    .replace(/Ä/g, "Ae")
    .replace(/Ö/g, "Oe")
    .replace(/Ü/g, "Ue")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
  return [...new Set([term, ascii])];
}

interface PersonenTextMuster {
  begriff: string;
  regex: RegExp;
}

/**
 * Erstellt präzise Wortgrenzen-Muster für Personennamen und Kürzel (P1-6, N-5, P2-c, P2-d):
 * - Berücksichtigt aktuellen Personalbestand UND historische Träger aus dem Fassungs-Abzug (N-5).
 * - Nach-/Vornamen werden case-sensitiv (mit großem Anfangsbuchstaben) und außerhalb von Bindestrich-Komposita
 *   gesucht, damit Alltagswörter („schwarz-weiß“, „Klein- und Großgruppen“, „Martin-Luther-Tag“) erhalten bleiben (P2-c).
 * - Unterstützt Genitiv-s sowie ae/oe/ue/ss-Varianten und bereinigt unsichtbare Zeichen (P2-d).
 * - Fachkürzel (z. B. „FRA“, „ENG“) werden nur im Klammer-/Trenn-Kontext geschwärzt, nicht als Fachbezeichnung (P2-c).
 */
const FACH_UND_GVP_ABKUERZUNGEN = new Set([
  "DEU", "ENG", "FRA", "MAT", "BIO", "CHE", "PHY", "SPO", "KUN", "MUS", "GES", "SOW",
  "PHI", "REL", "INF", "LAT", "SPA", "ITA", "RUS", "TUR", "NLD", "POL", "GEO", "ERD",
  "PAE", "PÄD", "WIR", "TEC", "BNE", "MINT", "GVP", "SVWS", "BASS", "ADO", "OVP",
  "LGG", "DSB", "RISU", "APO", "GOST", "SEK", "AG", "GK", "LK", "EF", "Q1", "Q2", "WP",
]);

function bauePersonenTextMuster(abzug: PlanAbzug, snapshot?: GvpFassungAbzug): PersonenTextMuster[] {
  const muster: PersonenTextMuster[] = [];
  const seen = new Set<string>();
  const fachKuerzel = new Set<string>(FACH_UND_GVP_ABKUERZUNGEN);
  for (const f of abzug.faecher) {
    const krz = f.kuerzel.trim().toUpperCase();
    if (krz.length >= 2) fachKuerzel.add(krz);
    const prefix3 = f.bezeichnung.trim().slice(0, 3).toUpperCase();
    if (/^[A-ZÄÖÜ]{3}$/.test(prefix3)) fachKuerzel.add(prefix3);
  }

  const addName = (rawTerm: string, allowHyphenInside: boolean) => {
    const t = rawTerm.trim();
    if (t.length < 3) return;
    // Nur großgeschriebene Eigennamen (vermeidet Alltagswörter wie „schwarz-weiß“ oder „klein“)
    if (!/^\p{Lu}/u.test(t)) return;
    const varianten = new Set<string>(erzeugeUmlautVarianten(t));
    // P2-1: Voll-Großschreibung längerer Namen (>= 4 Zeichen, z. B. „HOFFMANN“) ebenfalls erfassen
    if (t.length >= 4 && !FACH_UND_GVP_ABKUERZUNGEN.has(t.toUpperCase())) {
      for (const v of erzeugeUmlautVarianten(t)) {
        varianten.add(v.toUpperCase());
      }
    }
    for (const variant of varianten) {
      const key = `n::${variant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Bindestrich-Komposita (z. B. „Martin-Luther-Tag“, „Winter-Sportfest“, „Klein- und Großgruppen“) schützen,
      // während volle Doppelnamen aus dem Personenbestand (allowHyphenInside=true) dennoch getroffen werden.
      const boundPre = allowHyphenInside ? `(?<![\\p{L}\\p{N}])` : `(?<![\\p{L}\\p{N}-])`;
      const boundPost = allowHyphenInside ? `(?![\\p{L}\\p{N}])` : `(?![\\p{L}\\p{N}-])`;
      muster.push({
        begriff: variant,
        regex: new RegExp(`${boundPre}${escapeRegex(variant)}(?:s)?${boundPost}`, "gu"),
      });
    }
  };

  const addKuerzel = (krz: string) => {
    const t = krz.trim();
    if (t.length < 2) return;
    const upper = t.toUpperCase();
    const istFachKuerzel = fachKuerzel.has(upper);
    // P2-c: Kollision mit Fachkürzel („FRA“, „ENG“) -> nur im Personen-Klammer-/Schrägstrich-Kontext schwärzen
    const [pre, post] = istFachKuerzel
      ? [`(?<=[(/\\[]\\s*)`, `(?=\\s*[)/\\],;])`]
      : [`(?<![\\p{L}\\p{N}-])`, `(?![\\p{L}\\p{N}-])`];
    for (const variant of new Set([t, upper])) {
      const key = `k::${istFachKuerzel ? "fk" : "all"}::${variant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      muster.push({ begriff: t, regex: new RegExp(`${pre}${escapeRegex(variant)}${post}`, "gu") });
    }
  };

  const verarbeitePerson = (name: string, vorname: string, kuerzel: string) => {
    for (const n of [name, vorname]) {
      addName(n, n.includes("-"));
      if (n.includes(" ") || n.includes("-")) {
        for (const teil of n.split(/[\s-]+/)) {
          if (teil.trim().length >= 3) addName(teil, false);
        }
      }
    }
    addKuerzel(kuerzel);
  };

  for (const p of abzug.personen) {
    if (p.ist_platzhalter) continue;
    verarbeitePerson(p.name, p.vorname, p.kuerzel);
  }

  // N-5: Auch Träger aus archivierten Fassungen berücksichtigen (ausgeschiedene Personen!)
  if (snapshot) {
    for (const t of snapshot.aufgaben.flatMap((a) => a.traeger)) verarbeitePerson(t.name, t.vorname, t.kuerzel);
  }

  // Längere Begriffe zuerst, damit „Müller-Schmitz“ vor „Müller“ ersetzt wird
  return muster.sort((a, b) => b.begriff.length - a.begriff.length);
}

/**
 * A-1: Verdachtsmuster für die Vorab-Prüfung (ohne automatische Schwärzung):
 * Meldet Personennamen auch dann, wenn sie Teil eines Bindestrich-Wortes sind
 * (z. B. „Hoffmann-AG“, „Hoffmann-Team“, „Schulz-Hoffmann“), damit die Schulleitung
 * diese vor der Veröffentlichung von Ausgabe 1 prüft, ohne echte Komposita automatisch zu zerstören.
 */
function bauePersonenVerdachtMuster(abzug: PlanAbzug): PersonenTextMuster[] {
  const muster: PersonenTextMuster[] = [];
  const seen = new Set<string>();

  const addVerdacht = (rawTerm: string) => {
    const t = rawTerm.trim();
    if (t.length < 3 || !/^\p{Lu}/u.test(t)) return;
    for (const variant of erzeugeUmlautVarianten(t)) {
      const key = `v::${variant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      // Trifft insbesondere Bindestrich-Teile (vor oder nach „-“), da reguläre Treffer bereits separat erfasst werden
      muster.push({
        begriff: variant,
        regex: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(variant)}(?:s)?(?![\\p{L}\\p{N}])`, "gu"),
      });
    }
  };

  for (const p of abzug.personen) {
    if (p.ist_platzhalter) continue;
    addVerdacht(p.name);
    for (const teil of p.name.split(/[\s-]+/)) {
      if (teil.trim().length >= 3) addVerdacht(teil);
    }
    addVerdacht(p.vorname);
  }

  return muster.sort((a, b) => b.begriff.length - a.begriff.length);
}

function findePersonenNennungenImText(
  text: string | null | undefined,
  muster: PersonenTextMuster[],
): string[] {
  if (!text) return [];
  const norm = normalisiereUnsichtbareZeichen(text);
  const treffer = new Set<string>();
  for (const m of muster) {
    m.regex.lastIndex = 0;
    if (m.regex.test(norm)) {
      treffer.add(m.begriff);
    }
  }
  return [...treffer];
}

function bereinigeTextFuerStrukturAusgabe(
  text: string | null | undefined,
  muster: PersonenTextMuster[],
): string | null {
  if (text === null || text === undefined) return null;
  let out = normalisiereUnsichtbareZeichen(text);
  for (const m of muster) {
    m.regex.lastIndex = 0;
    out = out.replace(m.regex, "[geschwärzt]");
  }
  out = out.replace(/\b(?:Herrn?|Frau)\s+(?:Dr\.\s+)?\[geschwärzt\]/gi, "[geschwärzt]");
  out = out.replace(/(?:\[geschwärzt\](?:\s*[,;/]\s*|\s+)){2,}/g, "[geschwärzt] ");
  return out.trim();
}

/**
 * Berechnet die vollständigen Daten für den Arbeitsraum „4. Aufgaben & GVP“ (Stufe 3).
 */
function holeDb(connOderDb: FachwerkConnection | FachwerkDb): FachwerkDb {
  return "db" in connOderDb ? connOderDb.db : connOderDb;
}

/** Lädt das vollständige `abzug_json` einer einzelnen GVP-Fassung gezielt aus SQLite (ohne den Planabzug-Cache zu belasten). */
export function ladeGvpFassungAbzug(
  connOderDb: FachwerkConnection | FachwerkDb,
  fassungId: string,
): GvpFassungAbzug | null {
  const row = holeDb(connOderDb)
    .select({ abzug_json: gvp_fassung.abzug_json })
    .from(gvp_fassung)
    .where(eq(gvp_fassung.fassung_id, fassungId))
    .all()[0];
  if (!row) return null;
  return JSON.parse(row.abzug_json) as GvpFassungAbzug;
}

/** Lädt die `abzug_json`-Snapshots mehrerer GVP-Fassungen gebündelt für den Vorfassungs-Vergleich direkt aus SQLite. */
export function ladeGvpFassungAbzuege(
  connOderDb: FachwerkConnection | FachwerkDb,
  fassungIds: readonly string[],
): Map<string, GvpFassungAbzug> {
  const uniqueIds = [...new Set(fassungIds.filter(Boolean))];
  const result = new Map<string, GvpFassungAbzug>();
  if (uniqueIds.length === 0) return result;
  const db = holeDb(connOderDb);
  for (let i = 0; i < uniqueIds.length; i += 500) {
    const chunk = uniqueIds.slice(i, i + 500);
    const rows = db
      .select({ fassung_id: gvp_fassung.fassung_id, abzug_json: gvp_fassung.abzug_json })
      .from(gvp_fassung)
      .where(inArray(gvp_fassung.fassung_id, chunk))
      .all();
    for (const r of rows) {
      try {
        result.set(r.fassung_id, JSON.parse(r.abzug_json) as GvpFassungAbzug);
      } catch {
        // Beschädigtes JSON überspringen, damit andere Fassungen lesbar bleiben
      }
    }
  }
  return result;
}

export function berechneAufgabenGvpWorkspace(
  abzug: PlanAbzug,
  zielPlanId: string,
  heuteIso = lokalesDatumDe(),
  optionen?: {
    conn?: FachwerkConnection | FachwerkDb;
  },
): AufgabenGvpWorkspaceDaten | null {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  if (!plan) return null;
  const stichtag = stichtagFuerPlan(plan, heuteIso);

  const einstellung = abzug.schule_einstellung;
  const selbstauskunftAktiv = Boolean(einstellung?.selbstauskunft_aktiv);
  const gvpAnrechnungKollegium = Boolean(einstellung?.gvp_anrechnung_kollegium);

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const zielById = new Map((abzug.schulprogrammziele ?? []).map((z) => [z.ziel_id, z]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const imPlan = (x: { plan_id: string }) => x.plan_id === zielPlanId;
  const bedarfByAufgabe = new Map(abzug.bedarfe.filter(imPlan).map((b) => [b.aufgabe_id, b]));
  const vorgangByAufgabe = new Map((abzug.besetzungsvorgaenge ?? []).filter(imPlan).map((v) => [v.aufgabe_id, v]));
  const einsaetzeImPlan = abzug.einsaetze.filter(imPlan);

  // Aktive Personen im Planstand (für Reserve-Berechnung)
  const aktivePersonIds = new Set(
    abzug.kapazitaeten
      .filter((k) => k.plan_id === zielPlanId && k.umfang_ch > k.abwesenheit_ch)
      .map((k) => k.person_id),
  );
  // Fallback für nichtlehrendes Personal ohne Unterrichts-Kapazität, aber mit aktivem Einsatz
  for (const e of einsaetzeImPlan) aktivePersonIds.add(e.person_id);

  // Neutraler rücksprache_bis-Hinweis je Person (nur wenn aktiv >= heute)
  const rueckspracheByPerson = new Map<string, string>();
  for (const vh of abzug.vereinbarung_hinweise ?? []) {
    if (vh.ruecksprache_bis && vh.ruecksprache_bis >= heuteIso) {
      const prev = rueckspracheByPerson.get(vh.person_id);
      if (!prev || vh.ruecksprache_bis > prev) rueckspracheByPerson.set(vh.person_id, vh.ruecksprache_bis);
    }
  }

  // Erfahrung (Anzahl verschiedener Halbjahre je person + aufgabe)
  const einsaetzeByPersonAufgabe = gruppiere(abzug.einsaetze, (e) => `${e.person_id}::${e.aufgabe_id}`);
  const erfahrung = (personId: string, aufgabeId: string) =>
    new Set(einsaetzeByPersonAufgabe.get(`${personId}::${aufgabeId}`)?.map((e) => e.plan_id)).size || 1;

  // Gültige FORMALE Qualifikationen je Person (ohne abgelaufene Pflichtnachweise & ohne Selbstauskunft Klasse 2, P0-1!)
  const gueltigeQualsByPerson = new Map<string, Set<string>>();
  for (const pq of abzug.person_qualifikationen) {
    if (!istFormaleQualifikation(pq)) continue;
    if (pq.gueltig_bis && pq.gueltig_bis < heuteIso) continue;
    const set = gueltigeQualsByPerson.get(pq.person_id) ?? new Set<string>();
    set.add(pq.qualifikation_id);
    gueltigeQualsByPerson.set(pq.person_id, set);
  }

  // Einsätze je Aufgabe im Planstand
  const einsaetzeByAufgabe = gruppiere(einsaetzeImPlan, (e) => e.aufgabe_id);

  // Jahrgangsgerüst Sek I für Klassenleitungen-Soll (umsetzungsplan.md 4.4)
  let geruest = abzug.jahrgangsgerueste.filter(imPlan);
  if (geruest.length === 0 && plan.partner_plan_id) {
    geruest = abzug.jahrgangsgerueste.filter((g) => g.plan_id === plan.partner_plan_id);
  }
  const sollKlassenAusGeruest = geruest.reduce((sum, g) => sum + (g.zuege ?? 0), 0);

  const in18Monaten = addMonthsIso(heuteIso, 18);
  const in6Monaten = addMonthsIso(heuteIso, 6);
  const in12Monaten = addMonthsIso(heuteIso, 12);

  // Hilfsfunktion: NN-Rückfallzuständigkeit über uebergeordnete_aufgabe_id auflösen (zyklussicher, nur am Stichtag wirksame Träger)
  const resolveNnRueckfall = (aufg: AufgabeRec): GvpAufgabeKnoten["nn_rueckfall"] => {
    const visited = new Set<string>([aufg.aufgabe_id]);
    let curId = aufg.uebergeordnete_aufgabe_id ?? null;
    while (curId && !visited.has(curId)) {
      visited.add(curId);
      const parent = aufgabeById.get(curId);
      if (!parent) break;
      const wirksam = (einsaetzeByAufgabe.get(curId) ?? []).filter((e) => istEinsatzImPlanAktiv(e, plan, heuteIso));
      if (wirksam.length > 0) {
        const kuerzel = new Set(wirksam.map((e) => personById.get(e.person_id)?.kuerzel).filter(Boolean));
        return { ...felder(parent, "aufgabe_id", "bezeichnung"), traeger_text: [...kuerzel].join(", ") };
      }
      curId = parent.uebergeordnete_aufgabe_id ?? null;
    }
    const direct = aufg.uebergeordnete_aufgabe_id ? aufgabeById.get(aufg.uebergeordnete_aufgabe_id) : undefined;
    return direct
      ? { ...felder(direct, "aufgabe_id", "bezeichnung"), traeger_text: "N. N. (ebenfalls unbesetzt)" }
      : null;
  };

  const rollenRang = (rolle: string) => (rolle === "Leitung" ? 0 : rolle === "Stellvertretung" ? 1 : 2);
  const nichtUnterrichtAufgaben = abzug.aufgaben.filter((a) => a.art !== "Unterricht");

  /** Aktive Personen (ohne Platzhalter), die alle genannten Qualifikationen gültig nachgewiesen haben. */
  const qualifiziertePersonen = (qualIds: string[]) =>
    abzug.personen.filter(
      (p) =>
        aktivePersonIds.has(p.person_id) &&
        !p.ist_platzhalter &&
        qualIds.every((qid) => gueltigeQualsByPerson.get(p.person_id)?.has(qid)),
    );

  const knotenAlle: GvpAufgabeKnoten[] = [];
  const fortbildungsbedarf: FortbildungsbedarfZeile[] = [];

  for (const a of nichtUnterrichtAufgaben) {
    const aktiv = a.aktiv !== false;
    const b = bedarfByAufgabe.get(a.aufgabe_id);
    const eins = einsaetzeByAufgabe.get(a.aufgabe_id) ?? [];

    const traeger: GvpTraegerItem[] = eins
      .map((e) => {
        const p = personById.get(e.person_id);
        return {
          einsatz_id: e.einsatz_id,
          person_id: e.person_id,
          kuerzel: p?.kuerzel ?? e.person_id,
          name: p?.name ?? e.person_id,
          vorname: p?.vorname ?? "",
          ...felder(e, "rolle", "detail", "anrechnungsstunden_ch"),
          anrechnung_anteil_ch: berechneAnrechnungsanteilCh(e, plan),
          ...felder(e, "anrechnung_aus", "beginnt_am", "endet_am"),
          wirksam_am_stichtag: istEinsatzImPlanAktiv(e, plan, heuteIso),
          abgang_voraussichtlich: p?.abgang_voraussichtlich ?? null,
          abgang_sicherheit: p?.abgang_sicherheit ?? null,
          befristet_bis: p?.befristet_bis ?? null,
          erfahrung_halbjahre: erfahrung(e.person_id, a.aufgabe_id),
          ruecksprache_bis: rueckspracheByPerson.get(e.person_id) ?? null,
        };
      })
      .sort(
        (x, y) =>
          Number(y.wirksam_am_stichtag) - Number(x.wirksam_am_stichtag) ||
          rollenRang(x.rolle) - rollenRang(y.rolle) ||
          x.detail.localeCompare(y.detail, "de") ||
          x.kuerzel.localeCompare(y.kuerzel, "de"),
      );

    // P1-5: Zählung, Ein-Personen-Zustände & Anrechnungssummen nur über am Stichtag wirksame Einsätze
    const wirksameTraeger = traeger.filter((t) => t.wirksam_am_stichtag);
    const uniquePersonIds = new Set(wirksameTraeger.map((t) => t.person_id));
    const istPersonen = uniquePersonIds.size;
    const istVertretung = new Set(
      wirksameTraeger.filter((t) => istVertretungsrolle(t.rolle)).map((t) => t.person_id),
    ).size;

    const sollPersonen =
      a.art === "Klassenleitung" && sollKlassenAusGeruest > 0
        ? sollKlassenAusGeruest
        : (b?.soll_personen ?? null);
    const sollVertretung = b?.soll_vertretung ?? null;

    const vorausList = abzug.voraussetzungen
      .filter((v) => v.aufgabe_id === a.aufgabe_id)
      .map((v) => ({
        qualifikation_id: v.qualifikation_id,
        bezeichnung: qualById.get(v.qualifikation_id)?.bezeichnung ?? v.qualifikation_id,
        pflicht: v.pflicht,
      }));
    const pflichtQualIds = vorausList.filter((v) => v.pflicht).map((v) => v.qualifikation_id);

    // Qualifizierte Personen im Haus (für Reserve & Ein-Personen-Zustand 4)
    const alleQualifiziertenPersonen = pflichtQualIds.length > 0 ? qualifiziertePersonen(pflichtQualIds) : [];

    const reserve = alleQualifiziertenPersonen
      .filter((p) => !uniquePersonIds.has(p.person_id))
      .sort(nachText((p) => p.kuerzel))
      .map((p) => ({
        ...felder(p, ...PERSON_KURZ),
        ruecksprache_bis: rueckspracheByPerson.get(p.person_id) ?? null,
      }));

    // Schutzklasse 2: Wünsche nur wenn Selbstauskunft aktiviert, unverfallen und sichtbar
    const wuensche = selbstauskunftAktiv
      ? abzug.wuensche
          .filter(
            (w) =>
              w.aufgabe_id === a.aufgabe_id &&
              (!w.verfaellt_am || w.verfaellt_am >= heuteIso) &&
              istWunschSichtbarFuerSchulleitung(w.sichtbar_fuer),
          )
          .map((w) => {
            const p = personById.get(w.person_id);
            return {
              wunsch_id: w.wunsch_id,
              person_id: w.person_id,
              kuerzel: p?.kuerzel ?? w.person_id,
              name: p?.name ?? w.person_id,
              ...felder(w, "richtung", "sichtbar_fuer"),
            };
          })
      : [];

    const baldigAbgang = wirksameTraeger.some(
      (t) =>
        t.abgang_voraussichtlich !== null &&
        t.abgang_voraussichtlich <= in18Monaten &&
        (t.abgang_sicherheit === "feststehend" || t.abgang_sicherheit === "angekündigt"),
    );

    const hatBedarfOderSoll = (sollPersonen ?? 0) > 0 || b !== undefined;
    const unbesetzt = aktiv && hatBedarfOderSoll && istPersonen === 0;
    const alleinBesetzt = aktiv && istPersonen === 1 && a.art !== "Klassenleitung";
    const ohneVertretung =
      aktiv &&
      a.art !== "Klassenleitung" &&
      ((sollVertretung !== null && sollVertretung > 0 && istVertretung < sollVertretung) ||
        (sollVertretung === null && (sollPersonen ?? 0) >= 2 && istVertretung === 0 && istPersonen < 2));
    const ohneZweiteQual =
      aktiv && pflichtQualIds.length > 0 && alleQualifiziertenPersonen.length < 2;

    if (aktiv && pflichtQualIds.length > 0 && (alleQualifiziertenPersonen.length < 2 || (baldigAbgang && reserve.length === 0))) {
      for (const v of vorausList.filter((x) => x.pflicht)) {
        const qualCount = qualifiziertePersonen([v.qualifikation_id]).length;
        fortbildungsbedarf.push({
          aufgabe_id: a.aufgabe_id,
          aufgabe_bezeichnung: a.bezeichnung,
          qualifikation_id: v.qualifikation_id,
          qualifikation_bezeichnung: v.bezeichnung,
          qualifizierte_personen_gesamt: qualCount,
          aktuelle_traeger_kuerzel: wirksameTraeger.map((t) => t.kuerzel),
          abgang_betroffen: baldigAbgang,
          begruendung:
            qualCount === 0
              ? "Keine Person im Haus besitzt einen gültigen Pflichtnachweis."
              : qualCount === 1 && baldigAbgang
                ? "Einzige qualifizierte Person scheidet absehbar aus – Nachfolge-Fortbildung dringend."
                : qualCount === 1
                  ? "Nur eine qualifizierte Person im Haus – keine Vertretungs- oder Nachfolgereserve."
                  : "Träger scheidet absehbar aus und keine freie Reserve im Haus.",
        });
      }
    }

    // N-4: Zeitanteiliger Halbjahres-Anrechnungsumfang über alle das Halbjahr berührenden Einsätze (kalendertagsunabhängig)
    const anrVergeben = traeger.reduce((s, t) => s + t.anrechnung_anteil_ch, 0);
    const parent = a.uebergeordnete_aufgabe_id ? aufgabeById.get(a.uebergeordnete_aufgabe_id) : undefined;

    knotenAlle.push({
      ...felder(a, "aufgabe_id", "bezeichnung", "art", "funktionsart", "gvp_bereich", "gvp_sortierung"),
      aufgabenbeschreibung: a.aufgabenbeschreibung ?? null,
      uebergeordnete_aufgabe_id: a.uebergeordnete_aufgabe_id ?? null,
      uebergeordnete_bezeichnung: parent?.bezeichnung ?? null,
      ziel_id: a.ziel_id,
      ziel_bezeichnung: a.ziel_id ? (zielById.get(a.ziel_id)?.bezeichnung ?? a.ziel_id) : null,
      fundstelle: a.fundstelle ?? null,
      besetzung_durch: a.besetzung_durch,
      ist_wahlamt: istWahlamt(a.besetzung_durch),
      fuehrende_quelle: a.fuehrende_quelle,
      aktiv,
      version: a.version ?? 1,
      herkunft: b?.herkunft ?? (a.ziel_id ? "Schulprogramm" : a.fundstelle ? "Rechtspflicht" : "Organisation"),
      soll_personen: sollPersonen,
      soll_vertretung: sollVertretung,
      anrechnung_vorgesehen_ch: b?.anrechnung_vorgesehen_ch ?? 0,
      anrechnung_aus: b?.anrechnung_aus ?? traeger.find((t) => t.anrechnung_aus)?.anrechnung_aus ?? null,
      anrechnung_vergeben_ch: anrVergeben,
      traeger,
      ist_personen: istPersonen,
      ist_vertretung: istVertretung,
      zustaende: {
        unbesetzt,
        allein_besetzt: alleinBesetzt,
        ohne_vertretung: ohneVertretung,
        ohne_zweite_qualifizierte_person: ohneZweiteQual,
      },
      nn_rueckfall: resolveNnRueckfall(a),
      voraussetzungen: vorausList,
      qualifizierte_reserve: reserve,
      wuensche,
      besetzungsvorgang: vorgangByAufgabe.get(a.aufgabe_id) ?? null,
      baldig_abgang_traeger: baldigAbgang,
    });
  }

  const aktiveKnoten = knotenAlle.filter((k) => k.aktiv);
  const inaktiveKnoten = knotenAlle.filter((k) => !k.aktiv).sort(nachText((k) => k.bezeichnung));

  // Nach GVP-Bereichen gruppieren
  const bereiche: GvpBereichGruppe[] = [...gruppiere(aktiveKnoten, (k) => normalizeBereich(k.gvp_bereich))]
    .sort(nachBereich)
    .map(([bereich, list]) => {
      const sorted = [...list].sort(nachGvpSortierung);
      return {
        bereich,
        aufgaben: sorted,
        summe_anrechnung_vorgesehen_ch: sorted.reduce((s, x) => s + x.anrechnung_vorgesehen_ch, 0),
        summe_anrechnung_vergeben_ch: sorted.reduce((s, x) => s + x.anrechnung_vergeben_ch, 0),
        unbesetzt_anzahl: sorted.filter((x) => x.zustaende.unbesetzt).length,
      };
    });

  // Klassenleitungen (Kompakttabelle: P2-10 alle aktiven Klassenleitungs-Aufgaben zusammenführen)
  const klAufgaben = aktiveKnoten.filter((k) => k.art === "Klassenleitung");
  const klAufgabe = klAufgaben[0] ?? null;
  const wirksamUnterricht = ermittleWirksameZuteilungen(abzug, zielPlanId);
  const unterrichtendePersonenJeKlasse = new Map<string, Set<string>>();
  const bekannteKlassen = new Map<string, string>(); // klasse -> jahrgang
  for (const w of wirksamUnterricht) {
    const kl = w.lerngruppe.klassen_kuerzel || (w.lerngruppe.kursart === "Klassenverband" ? w.lerngruppe.bezeichnung : null);
    if (!kl) continue;
    bekannteKlassen.set(kl, w.lerngruppe.jahrgang);
    const set = unterrichtendePersonenJeKlasse.get(kl) ?? new Set<string>();
    set.add(w.zuteilung.person_id);
    unterrichtendePersonenJeKlasse.set(kl, set);
  }
  const klEinsaetze = klAufgaben.flatMap((a) => a.traeger.filter((t) => t.wirksam_am_stichtag));
  for (const e of klEinsaetze) {
    if (e.detail && !bekannteKlassen.has(e.detail)) {
      const m = /^0?(\d+)/.exec(e.detail);
      bekannteKlassen.set(e.detail, m ? m[1]! : "");
    }
  }
  const klZeilen: KlassenleitungZeile[] = [...bekannteKlassen.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "de", { numeric: true }))
    .map(([klasse, jahrgang]) => {
      const persInKlasse = unterrichtendePersonenJeKlasse.get(klasse) ?? new Set<string>();
      const leitungen = klEinsaetze
        .filter((e) => e.detail === klasse)
        .map((e) => ({
          ...felder(e, "einsatz_id", "person_id", "kuerzel", "name", "rolle", "anrechnungsstunden_ch"),
          unterrichtet_klasse: persInKlasse.has(e.person_id),
          ...felder(e, "beginnt_am", "endet_am"),
        }));
      const hatLeitung = leitungen.some((l) => !istVertretungsrolle(l.rolle));
      const hatStellv = leitungen.some((l) => istVertretungsrolle(l.rolle));
      const ohneUnterricht = leitungen.filter((l) => !istVertretungsrolle(l.rolle) && !l.unterrichtet_klasse);
      const warnung = !hatLeitung
        ? "Keine Klassenleitung eingetragen"
        : ohneUnterricht.length > 0 && persInKlasse.size > 0
          ? `Leitung (${ohneUnterricht.map((o) => o.kuerzel).join(", ")}) unterrichtet nicht in Klasse ${klasse}`
          : null;
      return {
        klasse,
        jahrgang,
        leitungen,
        hat_leitung: hatLeitung,
        hat_stellvertretung: hatStellv,
        warnung,
      };
    });

  // Anrechnungsbilanz je Topf (Hauptentwurf Abschnitt 5)
  const topfKeys = ["Anrechnungsstunden der Schule", "Leitungszeit", "zweckgebunden", "Ohne Topf"] as const;
  interface TopfPosition extends Omit<AnrechnungTopfBilanz["positionen"][number], "traeger_kuerzel"> {
    traeger_kuerzel: Set<string>;
  }
  const topfBuckets = new Map<string, Map<string, TopfPosition>>(topfKeys.map((tk) => [tk, new Map()]));

  const normTopf = (t: string | null | undefined): string => {
    const v = normalisiereAnrechnungTopf(t);
    if (v === "Anrechnungsstunden der Schule" || v === "Leitungszeit" || v === "zweckgebunden") return v;
    return "Ohne Topf";
  };

  const topfPosition = (k: GvpAufgabeKnoten, topf: string | null): TopfPosition => {
    const bucket = topfBuckets.get(normTopf(topf))!;
    const entry = bucket.get(k.aufgabe_id) ?? {
      ...felder(k, "aufgabe_id", "bezeichnung", "gvp_bereich"),
      vorgesehen_ch: 0,
      vergeben_ch: 0,
      traeger_kuerzel: new Set<string>(),
    };
    bucket.set(k.aufgabe_id, entry);
    return entry;
  };
  for (const k of aktiveKnoten) {
    if (k.anrechnung_vorgesehen_ch > 0) {
      topfPosition(k, k.anrechnung_aus).vorgesehen_ch += k.anrechnung_vorgesehen_ch;
    }
    for (const t of k.traeger) {
      if (t.anrechnung_anteil_ch <= 0) continue;
      const entry = topfPosition(k, t.anrechnung_aus ?? k.anrechnung_aus);
      entry.vergeben_ch += t.anrechnung_anteil_ch;
      entry.traeger_kuerzel.add(t.kuerzel);
    }
  }

  const anrechnungsbilanz: AnrechnungTopfBilanz[] = topfKeys
    .map((topf) => {
      const bucket = topfBuckets.get(topf)!;
      const positionen = [...bucket.values()]
        .map((p) => ({ ...p, traeger_kuerzel: [...p.traeger_kuerzel].sort((a, b) => a.localeCompare(b, "de")) }))
        .sort((a, b) => b.vergeben_ch - a.vergeben_ch || b.vorgesehen_ch - a.vorgesehen_ch || a.bezeichnung.localeCompare(b.bezeichnung, "de"));
      const vorgesehen = positionen.reduce((s, p) => s + p.vorgesehen_ch, 0);
      const vergeben = positionen.reduce((s, p) => s + p.vergeben_ch, 0);
      const budget =
        topf === "Anrechnungsstunden der Schule"
          ? plan.anrechnungskontingent_ch
          : topf === "Leitungszeit"
            ? plan.leitungszeit_ch
            : null;
      return {
        topf,
        budget_ch: budget,
        vorgesehen_ch: vorgesehen,
        vergeben_ch: vergeben,
        rest_gegen_vorgesehen_ch: budget !== null ? budget - vorgesehen : null,
        rest_gegen_vergeben_ch: budget !== null ? budget - vergeben : null,
        ueberschritten: budget !== null && (vergeben > budget || vorgesehen > budget),
        positionen,
      };
    })
    .filter((t) => t.topf !== "Ohne Topf" || t.positionen.length > 0);

  // Schulprogramm-Deckung
  const schulprogramm: SchulprogrammDeckungZeile[] = (abzug.schulprogrammziele ?? [])
    .map((z) => {
      const verknuepft = aktiveKnoten.filter((k) => k.ziel_id === z.ziel_id);
      const status: SchulprogrammDeckungZeile["status"] =
        verknuepft.length === 0
          ? "ungedeckt_ohne_aufgabe"
          : verknuepft.every((k) => k.ist_personen === 0)
            ? "ungedeckt_unbesetzt"
            : verknuepft.some((k) => k.zustaende.unbesetzt || k.zustaende.ohne_vertretung)
              ? "teilweise"
              : "gedeckt";
      return {
        ...felder(z, "ziel_id", "bezeichnung", "beschlossen_am", "gueltig_bis"),
        status,
        aufgaben: verknuepft.map((k) => ({
          ...felder(k, ...DECKUNG_FELDER),
          traeger_kuerzel: k.traeger.filter((t) => t.wirksam_am_stichtag).map((t) => t.kuerzel),
        })),
        summe_anrechnung_vorgesehen_ch: verknuepft.reduce((s, k) => s + k.anrechnung_vorgesehen_ch, 0),
        summe_anrechnung_vergeben_ch: verknuepft.reduce((s, k) => s + k.anrechnung_vergeben_ch, 0),
      };
    })
    .sort((a, b) => {
      const prio = { ungedeckt_ohne_aufgabe: 0, ungedeckt_unbesetzt: 1, teilweise: 2, gedeckt: 3 };
      return prio[a.status] - prio[b.status] || a.bezeichnung.localeCompare(b.bezeichnung, "de");
    });

  // Fristenliste (Wahlämter, Nachweise, Besetzungsvorgänge, Befristungen, Schulprogramm)
  const einsatzById = new Map(abzug.einsaetze.map((e) => [e.einsatz_id, e]));
  const fristen: AufgabenFristEintrag[] = [];
  for (const k of aktiveKnoten) {
    for (const t of k.traeger) {
      if (!t.endet_am || t.endet_am < heuteIso || t.endet_am > in18Monaten) continue;
      const rawEinsatz = einsatzById.get(t.einsatz_id);
      if (rawEinsatz && hatEinsatzNachfolge(abzug.einsaetze, rawEinsatz, plan.partner_plan_id)) {
        continue;
      }
      fristen.push({
        id: `wahl_${t.einsatz_id}`,
        datum: t.endet_am,
        kategorie: "wahlamt",
        dringlichkeit: t.endet_am <= in6Monaten ? "hoch" : "mittel",
        titel: `${k.ist_wahlamt ? "Wahlamt endet" : "Aufgabe befristet"}: ${k.bezeichnung} (${t.kuerzel})`,
        detail: `Rolle: ${t.rolle}${t.detail ? ` (${t.detail})` : ""} · endet am ${t.endet_am}`,
        aufgabe_id: k.aufgabe_id,
        person_id: t.person_id,
      });
    }
    if (k.besetzungsvorgang) {
      const bv = k.besetzungsvorgang;
      const termin = bv.uebergabe_bis ?? bv.besetzt_ab ?? bv.ausschreibung_am;
      if (termin) {
        fristen.push({
          id: `bv_${bv.vorgang_id}`,
          datum: termin,
          kategorie: "besetzungsvorgang",
          dringlichkeit: termin <= in6Monaten ? "hoch" : "mittel",
          titel: `${bv.status === "in_ausschreibung" ? "Ausschreibung" : "Übergabe"}: ${k.bezeichnung}`,
          detail: [
            bv.ausschreibung_am ? `Ausschreibung ${bv.ausschreibung_am}` : null,
            bv.besetzt_ab ? `Besetzung ab ${bv.besetzt_ab}` : null,
            bv.uebergabe_bis ? `Übergabe bis ${bv.uebergabe_bis}` : null,
            bv.notiz,
          ]
            .filter(Boolean)
            .join(" · "),
          aufgabe_id: k.aufgabe_id,
        });
      }
    }
  }
  // P1-11 & P0-1: Nur aktuellste FORMALE Pflichtnachweise (ohne Selbstauskunft Klasse 2!)
  const aktuellsteNachweise = ermittleAktuellsteNachweise(
    abzug.person_qualifikationen.filter((pq) => istFormaleQualifikation(pq)),
  );
  for (const { neuester: pq } of aktuellsteNachweise.values()) {
    if (!pq.gueltig_bis || !aktivePersonIds.has(pq.person_id) || pq.gueltig_bis > in12Monaten) continue;
    const p = personById.get(pq.person_id);
    const q = qualById.get(pq.qualifikation_id);
    if (!p || !q) continue;
    fristen.push({
      id: `nw_${pq.person_id}_${pq.qualifikation_id}_${pq.gueltig_bis}`,
      datum: pq.gueltig_bis,
      kategorie: "nachweis",
      dringlichkeit: pq.gueltig_bis <= in6Monaten ? "hoch" : "info",
      titel: `${pq.gueltig_bis < heuteIso ? "Pflichtnachweis abgelaufen" : "Pflichtnachweis läuft ab"}: ${q.bezeichnung} (${p.kuerzel})`,
      detail: `Gültig bis ${pq.gueltig_bis} · ${pq.nachweis}`,
      person_id: p.person_id,
    });
  }
  for (const z of abzug.schulprogrammziele ?? []) {
    if (z.gueltig_bis && z.gueltig_bis <= in12Monaten) {
      fristen.push({
        id: `sp_${z.ziel_id}`,
        datum: z.gueltig_bis,
        kategorie: "schulprogramm",
        dringlichkeit: z.gueltig_bis <= in6Monaten ? "mittel" : "info",
        titel: `Schulprogrammziel läuft aus: ${z.bezeichnung}`,
        detail: `Gültig bis ${z.gueltig_bis}`,
      });
    }
  }
  fristen.sort((a, b) => a.datum.localeCompare(b.datum) || a.titel.localeCompare(b.titel, "de"));

  // Rechtliche Prüfliste abgleichen (P2-e: nur Bezeichnung + Fundstelle prüfen, nicht langen Beschreibungstext wie „Beratung der Schulleitung“)
  const pruefliste: RechtlichePrueflisteStatus[] = RECHTLICHE_PRUEFLISTE.map((eintrag) => {
    const treffer = aktiveKnoten.filter((k) => passtZuPruefliste(eintrag, k));
    const status: RechtlichePrueflisteStatus["status"] =
      treffer.length === 0
        ? "fehlt"
        : treffer.some((t) => t.ist_personen > 0)
          ? "besetzt"
          : "angelegt_unbesetzt";
    return {
      eintrag,
      status,
      treffer_aufgaben: treffer.map((t) => felder(t, "aufgabe_id", "bezeichnung", "ist_personen")),
    };
  });

  // Vorab-Prüfliste vor GVP-Ausgabe (Hinweise, keine Sperre – UI/UX 4.4)
  const personenMuster = bauePersonenTextMuster(abzug);
  const personenVerdachtMuster = bauePersonenVerdachtMuster(abzug);
  const vorabPruefung: GvpPruefHinweis[] = [];
  const melde = (
    code: string,
    schwere: GvpPruefHinweis["schwere"],
    k: GvpAufgabeKnoten | null,
    titel: string,
    detail: string,
  ) => vorabPruefung.push({ code, schwere, ...(k ? { aufgabe_id: k.aufgabe_id } : {}), titel, detail });
  for (const k of aktiveKnoten) {
    if (!k.gvp_bereich) {
      melde(
        "OHNE_GVP_BEREICH", "warnung", k,
        `Ohne GVP-Bereich: ${k.bezeichnung}`,
        "Die Aufgabe ist noch keinem Bereich nach BASS 21-02 Nr. 7 zugeordnet.",
      );
    }
    if (
      (k.funktionsart?.includes("Funktionsstelle") || k.funktionsart === "Schulleitungsmitglied") &&
      !(k.aufgabenbeschreibung ?? "").trim()
    ) {
      melde(
        "FUNKTIONSSTELLE_OHNE_BESCHREIBUNG", "warnung", k,
        `Funktionsstelle ohne Beschreibung: ${k.bezeichnung}`,
        "Für Funktionsstellen sollte eine sachliche Aufgabenbeschreibung im GVP stehen.",
      );
    }
    if (k.zustaende.unbesetzt && (k.herkunft === "Rechtspflicht" || k.art === "Beauftragung mit Rechtspflicht")) {
      melde(
        "PFLICHTFUNKTION_UNBESETZT", "warnung", k,
        `Unbesetzte Pflichtfunktion: ${k.bezeichnung}`,
        k.nn_rueckfall
          ? `Aktuell N. N. (Rückfallzuständigkeit: ${k.nn_rueckfall.bezeichnung} – ${k.nn_rueckfall.traeger_text}).`
          : "Aktuell N. N. ohne hinterlegte Rückfallzuständigkeit.",
      );
    }
    if (
      k.baldig_abgang_traeger &&
      k.traeger.some((t) => t.wirksam_am_stichtag && (t.rolle === "Leitung" || t.rolle === "Inhaber"))
    ) {
      melde(
        "LEITUNG_BALD_ABGANG", "hinweis", k,
        `Baldiger Abgang in Leitungsrolle: ${k.bezeichnung}`,
        `Betroffen: ${k.traeger
          .filter((t) => t.wirksam_am_stichtag && t.abgang_voraussichtlich && t.abgang_voraussichtlich <= in18Monaten)
          .map((t) => `${t.kuerzel} (${t.abgang_voraussichtlich})`)
          .join(", ")}.`,
      );
    }
    // P1-6 / A-1 / P2-c / P2-5: Personenbezogene Freitexte & Bindestrich-Verdacht für Ausgabe 1 melden
    const felderMitText: Array<[string, string]> = [
      ["Bezeichnung", k.bezeichnung],
      ...(k.aufgabenbeschreibung ? ([["Beschreibung", k.aufgabenbeschreibung]] as Array<[string, string]>) : []),
      ...(k.fundstelle ? ([["Fundstelle", k.fundstelle]] as Array<[string, string]>) : []),
    ];
    const rawFreitext = felderMitText.map(([, txt]) => txt).join(" · ");
    const freitextTreffer = findePersonenNennungenImText(rawFreitext, personenMuster);
    if (freitextTreffer.length > 0) {
      const betroffenesFeld =
        felderMitText.find(([, txt]) => findePersonenNennungenImText(txt, personenMuster).length > 0) ??
        felderMitText[0]!;
      const vorschau = bereinigeTextFuerStrukturAusgabe(betroffenesFeld[1], personenMuster) ?? betroffenesFeld[1];
      melde(
        "PERSONENDATEN_IN_FREITEXT", "warnung", k,
        `Name oder Kürzel im Freitext: ${k.bezeichnung}`,
        `Gefunden: ${freitextTreffer.slice(0, 4).join(", ")} (${betroffenesFeld[0]}). Vorschau Ausgabe 1: „${vorschau.slice(0, 140)}“. Bitte für sauberen Struktur-GVP sachlich formulieren.`,
      );
    } else {
      const verdachtTreffer = findePersonenNennungenImText(rawFreitext, personenVerdachtMuster);
      if (verdachtTreffer.length > 0) {
        melde(
          "PERSONENDATEN_VERDACHT_IN_FREITEXT", "warnung", k,
          `Verdacht auf Personenname (Bindestrich-Wort): ${k.bezeichnung}`,
          `Möglicher Personenname in zusammengesetztem Wort gefunden (${verdachtTreffer.slice(0, 4).join(", ")}). Zusammengesetzte Wörter werden nicht automatisch geschwärzt – bitte vor Veröffentlichung von Ausgabe 1 prüfen.`,
        );
      }
    }
  }
  // P1-5: Deaktivierte Aufgaben mit noch zugeordneten Anrechnungsstunden transparent melden
  for (const k of inaktiveKnoten) {
    if (k.anrechnung_vergeben_ch > 0) {
      melde(
        "INAKTIVE_AUFGABE_MIT_ANRECHNUNG", "warnung", k,
        `Deaktivierte Aufgabe mit Rest-Anrechnung: ${k.bezeichnung}`,
        `${(k.anrechnung_vergeben_ch / 100).toFixed(1)} Std. sind noch auf einer deaktivierten Aufgabe eingetragen (nicht in Bilanz und Soll gezählt). Bitte Einsätze prüfen oder entfernen.`,
      );
    }
  }
  for (const tb of anrechnungsbilanz) {
    if (tb.ueberschritten) {
      melde(
        "ANRECHNUNGSTOPF_UEBERSCHRITTEN", "warnung", null,
        `Topf überschritten: ${tb.topf}`,
        `Budget ${(tb.budget_ch ?? 0) / 100} Std., vorgesehen ${tb.vorgesehen_ch / 100} Std., vergeben ${tb.vergeben_ch / 100} Std.`,
      );
    }
  }

  // Gespeicherte GVP-Fassungen inkl. automatischer Änderungsliste zur Vorfassung (P1-10: chronologisch nach erstellt_am, nicht lexikografisch nach versionsnummer)
  const alleFassungen = [...(abzug.gvp_fassungen ?? [])]
    .filter((f) => f.plan_id === zielPlanId)
    .sort(
      (a, b) =>
        (a.erstellt_am ?? `${a.stand}T00:00:00.000Z`).localeCompare(
          b.erstellt_am ?? `${b.stand}T00:00:00.000Z`,
        ) || a.fassung_id.localeCompare(b.fassung_id),
    );

  // abzug_json erst dann gezielt per Batch laden, wenn >= 2 Fassungen für diesen Planstand existieren und eine Verbindung übergeben wurde
  let geladeneAbzuege: ReadonlyMap<string, GvpFassungAbzug> | null = null;
  if (alleFassungen.length > 1 && optionen?.conn) {
    const fehlendeIds = alleFassungen
      .filter((f) => !(typeof f.abzug_json === "string" && f.abzug_json.length > 0))
      .map((f) => f.fassung_id);
    if (fehlendeIds.length > 0) {
      geladeneAbzuege = ladeGvpFassungAbzuege(optionen.conn, fehlendeIds);
    }
  }

  const leseFassungAbzug = (f: GvpFassungRec): GvpFassungAbzug | null => {
    const vorab = geladeneAbzuege?.get(f.fassung_id);
    if (vorab) return vorab;
    if (typeof f.abzug_json === "string" && f.abzug_json.length > 0) {
      try {
        return JSON.parse(f.abzug_json) as GvpFassungAbzug;
      } catch {
        return null;
      }
    }
    return null;
  };

  const fassungenMitDiff = alleFassungen
    .map((f, idx) => {
      let diff: GvpFassungDiffEintrag[] = [];
      if (idx > 0) {
        const prev = leseFassungAbzug(alleFassungen[idx - 1]!);
        const cur = leseFassungAbzug(f);
        if (prev && cur) {
          diff = berechneGvpFassungsDiff(prev, cur);
        }
      }
      return {
        ...felder(f, "fassung_id", "plan_id", "versionsnummer", "stand"),
        erstellt_am: f.erstellt_am ?? null,
        ...felder(f, ...NACHWEIS_FELDER),
        diff_zur_vorfassung: diff,
      };
    })
    .reverse();

  const zaehle = (bedingung: (k: GvpAufgabeKnoten) => boolean) => aktiveKnoten.filter(bedingung).length;
  const partnerPlanObj = plan.partner_plan_id
    ? (abzug.planstaende.find((p) => p.plan_id === plan.partner_plan_id) ?? null)
    : null;

  return {
    plan: {
      ...felder(plan, ...WORKSPACE_PLAN_FELDER),
      partner_gilt_ab: partnerPlanObj && partnerPlanObj.gilt_ab > plan.gilt_bis ? partnerPlanObj.gilt_ab : null,
    },
    schreibgeschuetzt: plan.art === "abgeschlossen" || plan.art === "Variante",
    stichtag,
    selbstauskunft_aktiv: selbstauskunftAktiv,
    gvp_anrechnung_kollegium: gvpAnrechnungKollegium,
    zaehler: {
      gesamt_aktiv: aktiveKnoten.length,
      unbesetzt: zaehle((k) => k.zustaende.unbesetzt),
      allein_besetzt: zaehle((k) => k.zustaende.allein_besetzt),
      ohne_vertretung: zaehle((k) => k.zustaende.ohne_vertretung),
      ohne_zweite_qualifizierte_person: zaehle((k) => k.zustaende.ohne_zweite_qualifizierte_person),
      rechtspflicht: zaehle((k) => k.herkunft === "Rechtspflicht" || k.art === "Beauftragung mit Rechtspflicht"),
      schulprogramm: zaehle((k) => k.ziel_id !== null),
      schulprogramm_ungedeckt: schulprogramm.filter((z) => z.status === "ungedeckt_ohne_aufgabe" || z.status === "ungedeckt_unbesetzt").length,
      inaktiv: inaktiveKnoten.length,
    },
    bereiche,
    inaktive_aufgaben: inaktiveKnoten,
    alle_aufgaben_optionen: aktiveKnoten
      .map((k) => felder(k, "aufgabe_id", "bezeichnung", "gvp_bereich"))
      .sort(nachText((k) => k.bezeichnung)),
    personen_optionen: abzug.personen
      .map((p) => ({
        ...felder(p, ...PERSON_KURZ, "ist_platzhalter"),
        ruecksprache_bis: rueckspracheByPerson.get(p.person_id) ?? null,
      }))
      .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de")),
    qualifikationen_optionen: abzug.qualifikationen
      .filter((q) => q.fach_id === null)
      .map((q) => ({ qualifikation_id: q.qualifikation_id, bezeichnung: q.bezeichnung, art: q.art }))
      .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de")),
    klassenleitungen: {
      aufgabe_id: klAufgabe?.aufgabe_id ?? null,
      soll_klassen_aus_geruest: sollKlassenAusGeruest,
      ist_klassen_mit_leitung: klZeilen.filter((z) => z.hat_leitung).length,
      zeilen: klZeilen,
    },
    anrechnungsbilanz,
    schulprogramm,
    fristen,
    fortbildungsbedarf: fortbildungsbedarf.sort(
      (a, b) =>
        Number(b.abgang_betroffen) - Number(a.abgang_betroffen) ||
        a.qualifizierte_personen_gesamt - b.qualifizierte_personen_gesamt ||
        a.aufgabe_bezeichnung.localeCompare(b.aufgabe_bezeichnung, "de"),
    ),
    pruefliste,
    vorab_pruefung: vorabPruefung,
    fassungen: fassungenMitDiff,
  };
}

/** Berechnet die strukturierte Änderungsliste zwischen zwei GVP-Fassungen. */
export function berechneGvpFassungsDiff(
  vorher: GvpFassungAbzug,
  nachher: GvpFassungAbzug,
): GvpFassungDiffEintrag[] {
  const altMap = new Map(vorher.aufgaben.map((a) => [a.aufgabe_id, a]));
  const neuMap = new Map(nachher.aufgaben.map((a) => [a.aufgabe_id, a]));
  const diffs: GvpFassungDiffEintrag[] = [];
  type Eintrag = GvpFassungAbzug["aufgaben"][number];
  const melde = (a: Eintrag, art: GvpFassungDiffEintrag["art"], details: string[]) =>
    diffs.push({ ...felder(a, "aufgabe_id", "bezeichnung", "gvp_bereich"), art, details });
  const traegerText = (a: Eintrag) =>
    a.traeger
      .map((t) => `${t.kuerzel} (${t.rolle}${t.detail ? `/${t.detail}` : ""})`)
      .sort()
      .join(", ");
  const anrechnungSumme = (a: Eintrag) => a.traeger.reduce((s, t) => s + t.anrechnungsstunden_ch, 0);

  for (const [id, neu] of neuMap.entries()) {
    const alt = altMap.get(id);
    if (!alt) {
      const traeger = neu.traeger.map((t) => t.kuerzel).join(", ") || "N. N.";
      melde(neu, "neu", [`Neu aufgenommen (${neu.gvp_bereich ?? "ohne Bereich"}, Träger: ${traeger})`]);
      continue;
    }
    const details: string[] = [];
    if (alt.bezeichnung !== neu.bezeichnung) {
      details.push(`Bezeichnung: „${alt.bezeichnung}“ → „${neu.bezeichnung}“`);
    }
    if ((alt.gvp_bereich ?? "") !== (neu.gvp_bereich ?? "")) {
      details.push(`Bereich: ${alt.gvp_bereich ?? "–"} → ${neu.gvp_bereich ?? "–"}`);
    }
    if ((alt.aufgabenbeschreibung ?? "") !== (neu.aufgabenbeschreibung ?? "")) {
      details.push("Aufgabenbeschreibung aktualisiert");
    }
    const altTraeger = traegerText(alt);
    const neuTraeger = traegerText(neu);
    if (altTraeger !== neuTraeger) {
      details.push(`Zuständigkeit: ${altTraeger || "N. N."} → ${neuTraeger || "N. N."}`);
    }
    const altAnr = anrechnungSumme(alt);
    const neuAnr = anrechnungSumme(neu);
    if (altAnr !== neuAnr) {
      details.push(`Anrechnung vergeben: ${(altAnr / 100).toFixed(1)} → ${(neuAnr / 100).toFixed(1)} Std.`);
    }
    if (details.length > 0) melde(neu, "geaendert", details);
  }

  for (const [id, alt] of altMap.entries()) {
    if (!neuMap.has(id)) melde(alt, "entfallen", ["Aufgabe nicht mehr aktiv im GVP"]);
  }

  return diffs.sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));
}

/** Erzeugt einen unveränderlichen GVP-Abzug ohne Klasse-2/3-Daten und ohne Geburtsdaten. */
export function baueGvpFassungAbzug(
  abzug: PlanAbzug,
  planId: string,
  versionsnummer: string,
  standIso: string,
): GvpFassungAbzug {
  const ws = berechneAufgabenGvpWorkspace(abzug, planId, standIso);
  if (!ws) {
    throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);
  }
  const einstellung = abzug.schule_einstellung;
  return {
    schema: "fachwerk-gvp-fassung.v1",
    plan_id: ws.plan.plan_id,
    halbjahr: ws.plan.halbjahr,
    plan_art: ws.plan.art,
    schulname: einstellung?.schulname ?? "Fachwerk",
    uebungsdaten_aktiv: Boolean(einstellung?.uebungsdaten_aktiv),
    stand: standIso,
    versionsnummer,
    toepfe: felder(ws.plan, "anrechnungskontingent_ch", "leitungszeit_ch"),
    aufgaben: ws.bereiche
      .flatMap((b) => b.aufgaben)
      .map((k) => ({
        ...felder(k, ...FASSUNG_AUFGABE_FELDER),
        nn_rueckfall_text: k.nn_rueckfall ? `${k.nn_rueckfall.bezeichnung} (${k.nn_rueckfall.traeger_text})` : null,
        besetzungsvorgang: k.besetzungsvorgang ? felder(k.besetzungsvorgang, ...FASSUNG_VORGANG_FELDER) : null,
        traeger: k.traeger.map((t) => felder(t, ...FASSUNG_TRAEGER_FELDER)),
      })),
  };
}

export type GvpAusgabeProfil = "struktur" | "kollegium" | "vollfassung";

const AUSGABE_FELDER = [
  "aufgabe_id", "bezeichnung", "funktionsart", "aufgabenbeschreibung", "uebergeordnete_bezeichnung",
] as const;
const AUSGABE_TRAEGER_FELDER = ["kuerzel", "name", "vorname", "rolle", "detail"] as const;

export interface GvpAusgabeDaten {
  profil: GvpAusgabeProfil;
  titel: string;
  untertitel: string;
  fusszeile: string;
  vertraulich_hinweis: string | null;
  wasserzeichen: string | null;
  schulname: string;
  halbjahr: string;
  versionsnummer: string;
  stand: string;
  anrechnung_angezeigt: boolean;
  nachweise: Pick<GvpFassungRec, (typeof NACHWEIS_FELDER)[number]> | null;
  bereiche: Array<{
    bereich: string;
    zeilen: Array<Pick<GvpAufgabeKnoten, (typeof AUSGABE_FELDER)[number]> & {
      besetzungsstatus: string;
      /** In Profil "struktur" strikt leeres Array (keinerlei Personennamen/Kürzel!). */
      zustaendige: Array<
        Pick<GvpTraegerItem, (typeof AUSGABE_TRAEGER_FELDER)[number]> &
          Partial<
            Pick<
              GvpTraegerItem,
              "anrechnungsstunden_ch" | "anrechnung_aus" | "beginnt_am" | "endet_am" | "befristet_bis" | "wirksam_am_stichtag"
            >
          >
      >;
      /** Nur in "vollfassung" und "struktur" (Fundstelle) */
      fundstelle: string | null;
      /** Nur in "vollfassung" */
      anrechnung_vorgesehen_ch?: Centihours;
      anrechnung_aus?: string | null;
      besetzungsvorgang_text?: string | null;
      nn_rueckfall_text?: string | null;
    }>;
  }>;
  /** Nur in "vollfassung" */
  toepfe_zusammenfassung?: GvpFassungAbzug["toepfe"] & {
    vergeben_schule_ch: Centihours;
    vergeben_leitungszeit_ch: Centihours;
    vergeben_zweckgebunden_ch: Centihours;
  };
}

/**
 * Erzeugt eine der drei synchronen GVP-Ausgaben mit striktem Profil- & Verwechslungsschutz:
 * 1. "struktur" – Aufgabenstruktur (ohne Namen): garantiert KEINE Personennamen oder Kürzel
 * 2. "kollegium" – Zuständigkeiten (Kollegium): keine Abgangsdaten/Befristungen/Wünsche, Anrechnung default AUS
 * 3. "vollfassung" – Vollfassung (Schulleitung und Schulaufsicht): vollständig mit Warnhinweis „nicht zur Veröffentlichung“
 */
export function erzeugeGvpAusgabeDaten(
  abzug: PlanAbzug,
  planId: string,
  profil: GvpAusgabeProfil,
  options?: {
    fassungId?: string | null;
    anrechnungAnzeigen?: boolean;
    heuteIso?: string;
    conn?: FachwerkConnection | FachwerkDb;
  },
): GvpAusgabeDaten {
  const heuteIso = options?.heuteIso ?? lokalesDatumDe();
  let snapshot: GvpFassungAbzug;
  let nachweise: GvpAusgabeDaten["nachweise"] = null;

  if (options?.fassungId) {
    const f = (abzug.gvp_fassungen ?? []).find((x) => x.fassung_id === options.fassungId);
    if (!f) {
      throw new Fachfehler(`GVP-Fassung nicht gefunden: ${options.fassungId}`, 404);
    }
    if (f.plan_id !== planId) {
      throw new Fachfehler(
        `GVP-Fassung „${f.versionsnummer}“ gehört zu Planstand ${f.plan_id}, nicht zu ${planId}.`,
        400,
        "GVP_FASSUNG_FALSCHER_PLAN",
      );
    }
    let geladen: GvpFassungAbzug | null = null;
    if (typeof f.abzug_json === "string" && f.abzug_json.length > 0) {
      geladen = JSON.parse(f.abzug_json) as GvpFassungAbzug;
    }
    if (!geladen && options.conn) {
      geladen = ladeGvpFassungAbzug(options.conn, f.fassung_id);
    }
    if (!geladen) {
      throw new Fachfehler(
        `Abzugsdaten der GVP-Fassung ${f.fassung_id} sind nicht geladen (bitte Datenbankverbindung übergeben).`,
        500,
        "GVP_FASSUNG_ABZUG_FEHLT",
      );
    }
    snapshot = geladen;
    // P1-6: In Ausgabe 1 („struktur“) keine Freitextfelder aus Nachweisen ausgeben
    nachweise = {
      ...felder(f, ...NACHWEIS_FELDER),
      ...(profil === "struktur" ? { aktenzeichen: null, bemerkung: null } : {}),
    };
  } else {
    const zielPlan = abzug.planstaende.find((p) => p.plan_id === planId);
    if (!zielPlan) {
      throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);
    }
    if (zielPlan.art === "Variante") {
      throw new Fachfehler(
        "GVP-Ausgaben beziehen sich immer auf den Hauptplan, nicht auf eine Arbeitsvariante.",
        400,
        "GVP_IN_VARIANTE_NICHT_ZULAESSIG",
      );
    }
    snapshot = baueGvpFassungAbzug(abzug, planId, "Arbeitsstand", heuteIso);
  }

  // N-5: Schwärzungsmuster aus aktuellem Personalbestand UND historischen Trägern der Fassung bilden!
  const personenMuster = profil === "struktur" ? bauePersonenTextMuster(abzug, snapshot) : [];

  const istEntwurf = snapshot.plan_art === "Planung";
  const wasserzeichen = [
    istEntwurf ? "ENTWURF (PLANUNG)" : null,
    snapshot.uebungsdaten_aktiv ? "ÜBUNGSDATEN – KEIN PRODUKTIVBESTAND" : null,
  ]
    .filter(Boolean)
    .join(" · ") || null;

  // P1-7: Datenschutz-Schalter gvp_anrechnung_kollegium ist verbindlich – URL-Parameter kann „aus“ nicht übersteuern
  const anrechnungFreigegeben = Boolean(abzug.schule_einstellung?.gvp_anrechnung_kollegium);
  const anrechnungAngezeigt =
    profil === "vollfassung"
      ? true
      : profil === "kollegium"
        ? anrechnungFreigegeben && (options?.anrechnungAnzeigen ?? true)
        : false;

  const titel =
    profil === "struktur"
      ? "Geschäftsverteilungsplan – Aufgabenstruktur (ohne Namen)"
      : profil === "kollegium"
        ? "Geschäftsverteilungsplan – Zuständigkeiten (Kollegium)"
        : "Geschäftsverteilungsplan – Vollfassung (Schulleitung und Schulaufsicht)";

  const untertitel =
    profil === "struktur"
      ? "Funktionsbezogene Gliederung nach BASS 21-02 Nr. 7 ohne personenbezogene Angaben"
      : profil === "kollegium"
        ? anrechnungAngezeigt
          ? "Zuständigkeiten für das Kollegium (mit Anrechnungsstunden, ohne Abgangsdaten und Befristungen)"
          : "Zuständigkeiten für das Kollegium (ohne Anrechnungsstunden, Abgangsdaten und Befristungen)"
        : "Vollständige Arbeits- und Vorlagefassung inkl. Anrechnungstöpfen, Fristen und Ausschreibungsdaten";

  const vertraulichHinweis =
    profil === "vollfassung" ? "VERTRAULICH – NICHT ZUR VERÖFFENTLICHUNG" : null;

  const fusszeile = [
    titel,
    `Fassung: ${snapshot.versionsnummer}`,
    `Stand: ${snapshot.stand}`,
    vertraulichHinweis,
  ]
    .filter(Boolean)
    .join(" · ");

  const bereiche = [...gruppiere(snapshot.aufgaben, (a) => normalizeBereich(a.gvp_bereich))]
    .sort(nachBereich)
    .map(([bereich, list]) => ({
      bereich,
      zeilen: list
        .sort(nachGvpSortierung)
        .map((a) => {
          const wirksameTraeger = a.traeger.filter((t) => t.wirksam_am_stichtag !== false);
          const istBesetzt = wirksameTraeger.length > 0;
          const besetzungsstatus = istBesetzt
            ? "besetzt"
            : a.besetzungsvorgang?.status === "in_ausschreibung"
              ? "N. N. (in Ausschreibung)"
              : "N. N. (unbesetzt)";

          if (profil === "struktur") {
            return {
              aufgabe_id: a.aufgabe_id,
              bezeichnung: bereinigeTextFuerStrukturAusgabe(a.bezeichnung, personenMuster) ?? a.bezeichnung,
              funktionsart: a.funktionsart,
              aufgabenbeschreibung: bereinigeTextFuerStrukturAusgabe(a.aufgabenbeschreibung, personenMuster),
              uebergeordnete_bezeichnung: bereinigeTextFuerStrukturAusgabe(a.uebergeordnete_bezeichnung, personenMuster),
              besetzungsstatus,
              zustaendige: [],
              fundstelle: bereinigeTextFuerStrukturAusgabe(a.fundstelle, personenMuster),
            };
          }

          if (profil === "kollegium") {
            // P1-5 / N-4: Wirksame Zuständigkeiten mit zeitanteiliger Anrechnung (bei Teilzeitraum Zeitraum sichtbar)
            return {
              ...felder(a, ...AUSGABE_FELDER),
              besetzungsstatus,
              zustaendige: wirksameTraeger.map((t) => ({
                ...felder(t, ...AUSGABE_TRAEGER_FELDER),
                ...(t.beginnt_am ? { beginnt_am: t.beginnt_am } : {}),
                ...(anrechnungAngezeigt
                  ? { anrechnungsstunden_ch: t.anrechnung_anteil_ch ?? t.anrechnungsstunden_ch }
                  : {}),
              })),
              fundstelle: null,
            };
          }

          // vollfassung
          const bv = a.besetzungsvorgang;
          const bvText = bv
            ? [
                bv.status === "in_ausschreibung" ? "In Ausschreibung" : "Übergabe läuft",
                bv.ausschreibung_am ? `Ausschr. ${bv.ausschreibung_am}` : null,
                bv.besetzt_ab ? `ab ${bv.besetzt_ab}` : null,
                bv.uebergabe_bis ? `Übergabe bis ${bv.uebergabe_bis}` : null,
                bv.notiz,
              ]
                .filter(Boolean)
                .join(" · ")
            : null;

          return {
            ...felder(a, ...AUSGABE_FELDER),
            besetzungsstatus,
            zustaendige: a.traeger.map((t) => ({
              ...felder(t, ...AUSGABE_TRAEGER_FELDER),
              anrechnungsstunden_ch: t.anrechnung_anteil_ch ?? t.anrechnungsstunden_ch,
              ...felder(t, "anrechnung_aus", "beginnt_am", "endet_am", "befristet_bis"),
              wirksam_am_stichtag: t.wirksam_am_stichtag !== false,
            })),
            fundstelle: a.fundstelle,
            anrechnung_vorgesehen_ch: a.anrechnung_vorgesehen_ch,
            anrechnung_aus: a.anrechnung_aus,
            besetzungsvorgang_text: bvText,
            nn_rueckfall_text: istBesetzt ? null : a.nn_rueckfall_text,
          };
        }),
    }));

  let toepfeZusammenfassung: GvpAusgabeDaten["toepfe_zusammenfassung"];
  if (profil === "vollfassung") {
    let schule = 0;
    let leitung = 0;
    let zweck = 0;
    for (const a of snapshot.aufgaben) {
      for (const t of a.traeger) {
        const anteil = t.anrechnung_anteil_ch ?? (t.wirksam_am_stichtag === false ? 0 : t.anrechnungsstunden_ch);
        if (anteil <= 0) continue;
        const topf = normalisiereAnrechnungTopf(t.anrechnung_aus ?? a.anrechnung_aus);
        if (topf === "Anrechnungsstunden der Schule") schule += anteil;
        else if (topf === "Leitungszeit") leitung += anteil;
        else if (topf === "zweckgebunden") zweck += anteil;
      }
    }
    toepfeZusammenfassung = {
      ...felder(snapshot.toepfe, "anrechnungskontingent_ch", "leitungszeit_ch"),
      vergeben_schule_ch: schule,
      vergeben_leitungszeit_ch: leitung,
      vergeben_zweckgebunden_ch: zweck,
    };
  }

  return {
    profil,
    titel,
    untertitel,
    fusszeile,
    vertraulich_hinweis: vertraulichHinweis,
    wasserzeichen,
    ...felder(snapshot, "schulname", "halbjahr", "versionsnummer", "stand"),
    anrechnung_angezeigt: anrechnungAngezeigt,
    nachweise,
    bereiche,
    toepfe_zusammenfassung: toepfeZusammenfassung,
  };
}

function csvSafeCell(value: string | number | null | undefined): string {
  let s = String(value ?? "");
  const trimmed = s.trimStart();
  if (trimmed.length > 0 && /^[=+\-@\t\r]/.test(trimmed)) {
    s = `'${s}`;
  }
  if (/[;"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Exportiert eine GVP-Ausgabe als sicheres Semikolon-CSV mit Excel-Formelschutz & Verwechslungsschutz (P1-8). */
export function erzeugeGvpCsv(ausgabe: GvpAusgabeDaten): string {
  const rows: string[] = [];
  const zeile = (...zellen: string[]) => rows.push(zellen.map(csvSafeCell).join(";"));
  const stunden = (ch: Centihours) => (ch > 0 ? (ch / 100).toFixed(2).replace(".", ",") : "");
  const ausgabeKennung =
    ausgabe.profil === "vollfassung"
      ? "VERTRAULICH – Vollfassung (nicht zur Veröffentlichung)"
      : ausgabe.profil === "kollegium"
        ? "Zuständigkeiten (Kollegium)"
        : "Aufgabenstruktur (ohne Namen)";

  // Metadaten-Kopfzeilen für durchgängige Kennzeichnung von Ausgabe, Fassung, Stand & Vertraulichkeit
  zeile("# Ausgabe", ausgabe.titel);
  zeile("# Schule / Halbjahr", `${ausgabe.schulname} · ${ausgabe.halbjahr}`);
  zeile("# Fassung / Stand", `${ausgabe.versionsnummer} · Stand ${ausgabe.stand}`);
  if (ausgabe.vertraulich_hinweis) zeile("# Vertraulichkeit", ausgabe.vertraulich_hinweis);
  if (ausgabe.wasserzeichen) zeile("# Hinweis", ausgabe.wasserzeichen);

  const kopf = ["Ausgabe", "Bereich", "Aufgabe", "Funktionsart", "Aufgabenbeschreibung"];
  const mitAnrechnung = ausgabe.anrechnung_angezeigt;
  if (ausgabe.profil === "struktur") {
    zeile(...kopf, "Übergeordnet", "Status", "Fundstelle");
  } else if (ausgabe.profil === "kollegium") {
    zeile(...kopf, "Zuständig", ...(mitAnrechnung ? ["Anrechnung (Std.)"] : []));
  } else {
    zeile(
      ...kopf,
      "Zuständig / Frist",
      "Anrechnung vergeben (Std.)",
      "Anrechnung vorgesehen (Std.)",
      "Topf",
      "Fundstelle",
      "NN / Besetzungsvorgang",
    );
  }

  for (const b of ausgabe.bereiche) {
    for (const z of b.zeilen) {
      const anfang = [ausgabeKennung, b.bereich, z.bezeichnung, z.funktionsart ?? "", z.aufgabenbeschreibung ?? ""];
      if (ausgabe.profil === "struktur") {
        zeile(...anfang, z.uebergeordnete_bezeichnung ?? "", z.besetzungsstatus, z.fundstelle ?? "");
      } else if (ausgabe.profil === "kollegium") {
        const zust = z.zustaendige.map(
          (t) =>
            `${t.name}${t.vorname ? `, ${t.vorname}` : ""} (${t.kuerzel}, ${t.rolle}${t.detail ? ` – ${t.detail}` : ""})`,
        );
        const anrSum = z.zustaendige.reduce((s, t) => s + (t.anrechnungsstunden_ch ?? 0), 0);
        zeile(...anfang, zust.join(" | ") || z.besetzungsstatus, ...(mitAnrechnung ? [stunden(anrSum)] : []));
      } else {
        const zust = z.zustaendige.map(
          (t) =>
            `${t.name} (${t.kuerzel}, ${t.rolle}${t.detail ? `/${t.detail}` : ""}${
              t.beginnt_am ? `, ab ${t.beginnt_am}` : ""
            }${t.endet_am ? `, bis ${t.endet_am}` : ""}${
              t.befristet_bis ? `, befr. ${t.befristet_bis}` : ""
            }${t.wirksam_am_stichtag === false ? ", nicht am Stichtag" : ""})`,
        );
        const anrVerg = z.zustaendige
          .filter((t) => t.wirksam_am_stichtag !== false)
          .reduce((s, t) => s + (t.anrechnungsstunden_ch ?? 0), 0);
        zeile(
          ...anfang,
          zust.join(" | ") || z.besetzungsstatus,
          stunden(anrVerg),
          stunden(z.anrechnung_vorgesehen_ch ?? 0),
          z.anrechnung_aus ?? "",
          z.fundstelle ?? "",
          z.besetzungsvorgang_text ?? z.nn_rueckfall_text ?? "",
        );
      }
    }
  }
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------------------
// Schreibende Mutationen (alle mit BEGIN IMMEDIATE, Validierung & Protokoll)
// ---------------------------------------------------------------------------

const ERLAUBTE_ANRECHNUNG_TOEPFE = new Set<string>(ANRECHNUNG_TOPF_WERTE);

function normalisiereOptionalText(wert: string | null | undefined): string | null {
  const trimmed = (wert ?? "").trim();
  return trimmed || null;
}

function pruefeKatalogWert(
  wert: string | null | undefined,
  erlaubt: readonly string[] | Set<string>,
  feldname: string,
) {
  if (wert === null || wert === undefined) return;
  const ok = erlaubt instanceof Set ? erlaubt.has(wert) : erlaubt.includes(wert);
  if (!ok) {
    throw new Fachfehler(`Ungültiger Wert für ${feldname}: „${wert}“.`, 400, "KATALOGWERT_UNGUELTIG");
  }
}

type Aufgabe = typeof aufgabe.$inferSelect;
type Plan = ReturnType<typeof ladePlan>;

/** Lädt den Planstand und weist Archiv und Arbeitsvariante ab. */
function ladeBearbeitbarenPlan(conn: FachwerkConnection, planId: string, aktion: string): Plan {
  const plan = ladePlan(conn, planId);
  assertPlanNichtAbgeschlossen(plan.art, aktion);
  return plan;
}

function findeAufgabe(conn: FachwerkConnection, aufgabeId: string): Aufgabe | undefined {
  return conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, aufgabeId)).all()[0];
}

/** Lädt eine Aufgabe des GVP-Katalogs; Unterrichtsaufgaben gelten hier als nicht vorhanden. */
function ladeGvpAufgabe(conn: FachwerkConnection, aufgabeId: string): Aufgabe {
  const a = findeAufgabe(conn, aufgabeId);
  if (!a || a.art === "Unterricht") throw nichtGefunden("Aufgabe", aufgabeId);
  return a;
}

function ladeEinsatz(conn: FachwerkConnection, einsatzId: string) {
  const e = conn.db.select().from(einsatz).where(eq(einsatz.einsatz_id, einsatzId)).all()[0];
  if (!e) throw nichtGefunden("Einsatz", einsatzId);
  return e;
}

/** Sucht über den fachlichen Schlüssel des Eindeutigkeitsindex `ux_einsatz_fachlich` (höchstens ein Treffer). */
function findeEinsatz(
  conn: FachwerkConnection,
  s: Pick<typeof einsatz.$inferSelect, "person_id" | "aufgabe_id" | "plan_id" | "rolle" | "detail">,
) {
  return conn.db
    .select()
    .from(einsatz)
    .where(
      and(
        eq(einsatz.person_id, s.person_id),
        eq(einsatz.aufgabe_id, s.aufgabe_id),
        eq(einsatz.plan_id, s.plan_id),
        eq(einsatz.rolle, s.rolle),
        eq(einsatz.detail, s.detail),
      ),
    )
    .all()[0];
}

function istSvwsGesperrt(plan: { art: string } | undefined, aufg: { fuehrende_quelle: string } | undefined): boolean {
  return plan?.art === "gültig" && aufg?.fuehrende_quelle === "SVWS";
}

function svwsGesperrt(text: string): Fachfehler {
  return new Fachfehler(text, 409, "SVWS_GEFUEHRT_GESPERRT");
}

const EINSATZ_VORGABEN = { unterrichtsstunden_ch: 0, doppelbesetzung_ch: 0, zeilenart: "geplant" } as const;
const BEDARF_VORGABEN = { soll_stunden_ch: 0, sicherheit: "feststehend", zeilenart: "geplant", version: 1 } as const;

function pruefeVersion(alt: Aufgabe, erwartet: number): void {
  if (alt.version === erwartet) return;
  throw new Fachfehler(
    `Die Aufgabe „${alt.bezeichnung}“ wurde zwischenzeitlich geändert (Version ${alt.version} statt ${erwartet}). Bitte neu laden.`,
    409,
    "VERSION_KONFLIKT",
  );
}

/** N-2: `aufgabe` gilt planübergreifend, deshalb zählt jeder vorhandene gültige Planstand. */
function hatGueltigenPlan(conn: FachwerkConnection, plan: Plan): boolean {
  return (
    plan.art === "gültig" ||
    conn.sqlite.prepare(`SELECT 1 FROM planstand WHERE art = 'gültig' LIMIT 1`).get() !== undefined
  );
}

function pruefeStunden(wert: number, max: number, text: string): void {
  if (!Number.isFinite(wert) || wert < 0 || wert > max) throw new Fachfehler(text, 400);
}

function pruefeSoll(wert: number | null, max: number, feld: string): void {
  if (wert !== null && (!Number.isInteger(wert) || wert < 0 || wert > max)) {
    throw new Fachfehler(`${feld} muss eine ganze Zahl zwischen 0 und ${max} sein.`, 400);
  }
}

function pruefeKeinAufgabenZyklus(
  conn: FachwerkConnection,
  aufgabeId: string,
  zielUebergeordnetId: string | null,
) {
  if (!zielUebergeordnetId) return;
  if (zielUebergeordnetId === aufgabeId) {
    throw new Fachfehler("Eine Aufgabe kann nicht sich selbst übergeordnet sein.", 400, "AUFGABE_ZYKLUS");
  }
  const rows = conn.db
    .select({ id: aufgabe.aufgabe_id, parent: aufgabe.uebergeordnete_aufgabe_id, art: aufgabe.art })
    .from(aufgabe)
    .all();
  const rowMap = new Map(rows.map((r) => [r.id, r]));
  const zielRow = rowMap.get(zielUebergeordnetId);
  if (!zielRow) throw nichtGefunden("Übergeordnete Aufgabe", zielUebergeordnetId);
  // P2-12: Unterrichtsaufgaben können keine übergeordnete GVP-Aufgabe sein
  if (zielRow.art === "Unterricht") {
    throw new Fachfehler("Eine Unterrichtsaufgabe kann nicht als übergeordnete GVP-Aufgabe gewählt werden.", 400, "AUFGABE_UEBERGEORDNET_UNGUELTIG");
  }
  let cur: string | null | undefined = zielUebergeordnetId;
  const seen = new Set<string>([aufgabeId]);
  while (cur) {
    if (seen.has(cur)) {
      throw new Fachfehler("Zyklus in der Aufgaben-Hierarchie (uebergeordnete_aufgabe_id) nicht zulässig.", 400, "AUFGABE_ZYKLUS");
    }
    seen.add(cur);
    cur = rowMap.get(cur)?.parent ?? null;
  }
}

export interface AufgabeSpeichernInput
  extends Pick<
    GvpAufgabeKnoten,
    | "bezeichnung" | "art" | "funktionsart" | "gvp_bereich" | "gvp_sortierung" | "aufgabenbeschreibung"
    | "uebergeordnete_aufgabe_id" | "ziel_id" | "fundstelle" | "besetzung_durch" | "aktiv" | "herkunft"
    | "soll_personen" | "soll_vertretung" | "anrechnung_aus"
  > {
  aufgabe_id?: string | null;
  plan_id: string;
  benutzer_kennung: string;
  erwartete_version?: number;
  anrechnung_vorgesehen_std: number;
  voraussetzung_ids?: string[];
}

/** Legt eine Nicht-Unterrichts-Aufgabe an oder aktualisiert sie samt Bedarf und Voraussetzungen. */
export function speichereAufgabe(
  conn: FachwerkConnection,
  input: AufgabeSpeichernInput,
): { aufgabe_id: string; version: number } {
  const bezeichnung = input.bezeichnung.trim();
  if (!bezeichnung || bezeichnung.length > 200) {
    throw new Fachfehler("Bezeichnung der Aufgabe muss zwischen 1 und 200 Zeichen lang sein.", 400);
  }
  const art = input.art.trim();
  if (art === "Unterricht") {
    throw new Fachfehler("Unterrichtsaufgaben entstehen über den Fächerkatalog und nicht hier.", 400);
  }
  const funktionsart = normalisiereOptionalText(input.funktionsart);
  const gvpBereich = normalisiereOptionalText(input.gvp_bereich);
  const anrechnungAus = normalisiereOptionalText(input.anrechnung_aus);
  const uebergeordneteAufgabeId = normalisiereOptionalText(input.uebergeordnete_aufgabe_id);
  const zielId = normalisiereOptionalText(input.ziel_id);
  const fundstelle = normalisiereOptionalText(input.fundstelle);
  const aufgabenbeschreibung = normalisiereOptionalText(input.aufgabenbeschreibung);
  const besetzungDurch = normalisiereOptionalText(input.besetzung_durch);

  // P2-8: Katalogwerte prüfen
  pruefeKatalogWert(art, AUFGABE_ARTEN, "Aufgabenart");
  pruefeKatalogWert(funktionsart, FUNKTIONSARTEN, "Funktionsart");
  pruefeKatalogWert(gvpBereich, GVP_BEREICHE, "GVP-Bereich");
  pruefeKatalogWert(anrechnungAus, ERLAUBTE_ANRECHNUNG_TOEPFE, "Anrechnungstopf");

  const herkunft = input.herkunft.trim();
  if (!herkunft) {
    throw new Fachfehler("Keine Aufgabe ohne Herkunft (Hauptentwurf 7.7).", 400, "HERKUNFT_FEHLT");
  }
  pruefeKatalogWert(herkunft, HERKUNFT_ARTEN, "Herkunft");

  if (herkunft === "Rechtspflicht" && !fundstelle) {
    throw new Fachfehler("Bei Herkunft „Rechtspflicht“ muss eine Fundstelle angegeben werden.", 400, "FUNDSTELLE_FEHLT");
  }
  if (herkunft === "Schulprogramm" && !zielId) {
    throw new Fachfehler("Bei Herkunft „Schulprogramm“ muss ein Schulprogrammziel gewählt werden.", 400, "ZIEL_FEHLT");
  }
  pruefeStunden(
    input.anrechnung_vorgesehen_std,
    40,
    "Vorgesehene Anrechnung muss zwischen 0 und 40 Stunden liegen.",
  );
  pruefeSoll(input.soll_personen, 200, "Soll-Personen");
  pruefeSoll(input.soll_vertretung, 50, "Soll-Vertretung");

  const anrCh = toCentihours(input.anrechnung_vorgesehen_std);
  const zielAnrechnungAus = anrCh > 0 ? (anrechnungAus ?? "Anrechnungsstunden der Schule") : anrechnungAus;

  return schreibe(conn, input.benutzer_kennung, ({ stand, protokoll }) => {
    const plan = ladeBearbeitbarenPlan(conn, input.plan_id, "Aufgabe speichern");

    if (zielId) {
      const z = conn.db
        .select({ id: schulprogrammziel.ziel_id })
        .from(schulprogrammziel)
        .where(eq(schulprogrammziel.ziel_id, zielId))
        .all()[0];
      if (!z) throw nichtGefunden("Schulprogrammziel", zielId);
    }

    // P2-13: Voraussetzungen vorab auf Existenz prüfen (404 statt 500)
    const uniqueVorausIds = input.voraussetzung_ids !== undefined ? [...new Set(input.voraussetzung_ids)] : undefined;
    if (uniqueVorausIds && uniqueVorausIds.length > 0) {
      const vorhandeneQuals = new Set(
        conn.db.select({ id: qualifikation.qualifikation_id }).from(qualifikation).all().map((q) => q.id),
      );
      for (const qid of uniqueVorausIds) {
        if (!vorhandeneQuals.has(qid)) throw nichtGefunden("Qualifikation", qid);
      }
    }

    let aufgabeId = input.aufgabe_id?.trim() || "";
    let nextVersion = 1;
    const aufgabeWerte = {
      bezeichnung,
      art,
      funktionsart,
      gvp_bereich: gvpBereich,
      aufgabenbeschreibung,
      uebergeordnete_aufgabe_id: uebergeordneteAufgabeId,
      ziel_id: zielId,
      fundstelle,
      aktiv: input.aktiv,
      stand,
    };

    if (aufgabeId) {
      const alt = findeAufgabe(conn, aufgabeId);
      if (!alt) throw nichtGefunden("Aufgabe", aufgabeId);
      if (alt.art === "Unterricht") {
        throw new Fachfehler("Unterrichtsaufgaben können nicht im GVP-Katalog geändert werden.", 400);
      }
      // P2-11: Optimistische Sperre bei Updates verbindlich prüfen
      if (input.erwartete_version === undefined) {
        throw new Fachfehler(
          "Bei der Aktualisierung einer Aufgabe muss die erwartete Version mitgegeben werden.",
          400,
          "VERSION_FEHLT",
        );
      }
      pruefeVersion(alt, input.erwartete_version);
      // P1-3 / N-2: SVWS-geführte Aufgaben gelten planübergreifend – sobald ein gültiger Planstand existiert,
      // dürfen Bezeichnung, Art und Deaktivierung über KEINEN Planstand (auch keinen Planungsstand!) geändert werden.
      if (
        alt.fuehrende_quelle === "SVWS" &&
        hatGueltigenPlan(conn, plan) &&
        (bezeichnung !== alt.bezeichnung || art !== alt.art || (alt.aktiv && !input.aktiv))
      ) {
        throw svwsGesperrt(
          `„${alt.bezeichnung}“ wird im SVWS geführt (gültiger Planstand aktiv). Bezeichnung, Art und Aktiv-Status können nur im SVWS geändert werden.`,
        );
      }

      pruefeKeinAufgabenZyklus(conn, aufgabeId, uebergeordneteAufgabeId);
      nextVersion = alt.version + 1;

      conn.db
        .update(aufgabe)
        .set({
          ...aufgabeWerte,
          gvp_sortierung: input.gvp_sortierung,
          besetzung_durch: besetzungDurch,
          version: nextVersion,
        })
        .where(eq(aufgabe.aufgabe_id, aufgabeId))
        .run();

      protokoll(
        "aufgabe",
        aufgabeId,
        alt.aktiv && !input.aktiv ? "aufgabe_deaktiviert" : "aufgabe_aktualisiert",
        felder(alt, "bezeichnung", "gvp_bereich", "aktiv", "version"),
        { bezeichnung, gvp_bereich: gvpBereich, aktiv: input.aktiv, version: nextVersion },
      );
    } else {
      aufgabeId = newId("A_GVP");
      pruefeKeinAufgabenZyklus(conn, aufgabeId, uebergeordneteAufgabeId);

      // Sortierung automatisch ans Ende des Bereichs legen, falls nicht angegeben
      let sortierung = input.gvp_sortierung;
      if (sortierung === null && gvpBereich) {
        const maxRow = conn.sqlite
          .prepare(`SELECT MAX(gvp_sortierung) AS m FROM aufgabe WHERE gvp_bereich = ?`)
          .get(gvpBereich) as { m: number | null };
        sortierung = (maxRow?.m ?? 0) + 10;
      }

      conn.db
        .insert(aufgabe)
        .values({
          ...aufgabeWerte,
          aufgabe_id: aufgabeId,
          gvp_sortierung: sortierung,
          fach_id: null,
          stufe: null,
          besetzung_durch: besetzungDurch ?? "Schulleitung",
          fuehrende_quelle: "Werkzeug",
          version: 1,
          erfasst_quelle: "Schulleitung",
        })
        .run();

      protokoll("aufgabe", aufgabeId, "aufgabe_erstellt", null, {
        bezeichnung,
        art,
        gvp_bereich: gvpBereich,
        herkunft,
      });
    }

    // Bedarf im gewählten Planstand anlegen/aktualisieren
    const bedarfZeile = and(eq(bedarf.aufgabe_id, aufgabeId), eq(bedarf.plan_id, input.plan_id));
    const bedarfFelder = {
      ...felder(input, "soll_personen", "soll_vertretung"),
      anrechnung_vorgesehen_ch: anrCh,
      anrechnung_aus: zielAnrechnungAus,
      herkunft,
      stand,
    };
    const altBedarf = conn.db.select().from(bedarf).where(bedarfZeile).all()[0];
    if (altBedarf) {
      conn.db.update(bedarf).set({ ...bedarfFelder, version: altBedarf.version + 1 }).where(bedarfZeile).run();
    } else {
      conn.db
        .insert(bedarf)
        .values({
          ...BEDARF_VORGABEN,
          ...bedarfFelder,
          aufgabe_id: aufgabeId,
          plan_id: input.plan_id,
          erfasst_quelle: "Schulleitung",
        })
        .run();
    }

    // Voraussetzungen optional ersetzen
    if (uniqueVorausIds !== undefined) {
      conn.db.delete(voraussetzung).where(eq(voraussetzung.aufgabe_id, aufgabeId)).run();
      for (const qid of uniqueVorausIds) {
        conn.db
          .insert(voraussetzung)
          .values({
            aufgabe_id: aufgabeId,
            qualifikation_id: qid,
            pflicht: true,
            erfasst_quelle: "Schulleitung",
            stand,
          })
          .run();
      }
    }

    return { aufgabe_id: aufgabeId, version: nextVersion };
  });
}

/**
 * Schaltet den Aktiv-Status einer Aufgabe um, ohne Bedarf/Soll-Werte zu überschreiben (P2-10),
 * mit SVWS-Sperre (P1-3) und optimistischer Versionsprüfung (P2-11).
 */
export function setzeAufgabeAktiv(
  conn: FachwerkConnection,
  params: {
    aufgabe_id: string;
    plan_id: string;
    aktiv: boolean;
    erwartete_version: number;
    benutzer_kennung: string;
  },
): { aufgabe_id: string; aktiv: boolean; version: number } {
  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const aktion = params.aktiv ? "Aufgabe reaktivieren" : "Aufgabe deaktivieren";
    const plan = ladeBearbeitbarenPlan(conn, params.plan_id, aktion);
    const alt = ladeGvpAufgabe(conn, params.aufgabe_id);
    pruefeVersion(alt, params.erwartete_version);
    // N-2: Planübergreifende SVWS-Sperre (aufgabe.aktiv gilt für alle Pläne inkl. des gültigen Plans!)
    if (alt.fuehrende_quelle === "SVWS" && !params.aktiv && hatGueltigenPlan(conn, plan)) {
      throw svwsGesperrt(
        `„${alt.bezeichnung}“ wird im SVWS geführt (gültiger Planstand aktiv) und kann hier nicht deaktiviert werden.`,
      );
    }

    const nextVersion = alt.version + 1;
    conn.db
      .update(aufgabe)
      .set({ aktiv: params.aktiv, version: nextVersion, stand })
      .where(eq(aufgabe.aufgabe_id, params.aufgabe_id))
      .run();

    protokoll(
      "aufgabe",
      params.aufgabe_id,
      params.aktiv ? "aufgabe_reaktiviert" : "aufgabe_deaktiviert",
      felder(alt, "aktiv", "version"),
      { aktiv: params.aktiv, version: nextVersion },
    );

    return { aufgabe_id: params.aufgabe_id, aktiv: params.aktiv, version: nextVersion };
  });
}

/** Verschiebt eine Aufgabe in der GVP-Sortierreihenfolge innerhalb ihres Bereichs nach oben oder unten. */
export function verschiebeAufgabeSortierung(
  conn: FachwerkConnection,
  params: { aufgabe_id: string; richtung: "hoch" | "runter"; benutzer_kennung: string; plan_id?: string },
): { ok: boolean } {
  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    if (params.plan_id) ladeBearbeitbarenPlan(conn, params.plan_id, "GVP-Sortierung ändern");
    const cur = ladeGvpAufgabe(conn, params.aufgabe_id);
    const geschwister = conn.db
      .select()
      .from(aufgabe)
      .all()
      .filter((a) => a.art !== "Unterricht" && a.aktiv && (a.gvp_bereich ?? "") === (cur.gvp_bereich ?? ""))
      .sort(nachGvpSortierung);
    const idx = geschwister.findIndex((g) => g.aufgabe_id === params.aufgabe_id);
    if (idx < 0) return { ok: false };
    const swapIdx = params.richtung === "hoch" ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= geschwister.length) return { ok: true };

    const reordered = [...geschwister];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, moved!);

    reordered.forEach((item, i) => {
      const neueSort = (i + 1) * 10;
      if (item.gvp_sortierung !== neueSort) {
        conn.db
          .update(aufgabe)
          .set({ gvp_sortierung: neueSort, version: item.version + 1, stand })
          .where(eq(aufgabe.aufgabe_id, item.aufgabe_id))
          .run();
      }
    });

    protokoll("aufgabe", params.aufgabe_id, "gvp_sortierung_geaendert", { index: idx }, { index: swapIdx });

    return { ok: true };
  });
}

/** Speichert oder aktualisiert einen Aufgaben-Einsatz (Träger/Vertretung/Klassenleitung). */
export function speichereAufgabeEinsatz(
  conn: FachwerkConnection,
  params: {
    einsatz_id?: string | null;
    plan_id: string;
    aufgabe_id: string;
    person_id: string;
    rolle: string;
    detail?: string;
    anrechnungsstunden_std: number;
    anrechnung_aus: string | null;
    beginnt_am: string | null;
    endet_am: string | null;
    benutzer_kennung: string;
  },
): { einsatz_id: string } {
  const anrechnungAus = normalisiereOptionalText(params.anrechnung_aus);
  const beginntAm = normalisiereOptionalText(params.beginnt_am);
  const endetAm = normalisiereOptionalText(params.endet_am);

  pruefeDaten({ "Beginn-Datum": beginntAm, "End-Datum": endetAm });
  if (beginntAm && endetAm && beginntAm > endetAm) {
    throw new Fachfehler("Beginn-Datum darf nicht nach dem End-Datum liegen.", 400);
  }
  pruefeStunden(params.anrechnungsstunden_std, 40, "Anrechnungsstunden müssen zwischen 0 und 40 liegen.");
  pruefeKatalogWert(anrechnungAus, ERLAUBTE_ANRECHNUNG_TOEPFE, "Anrechnungstopf");

  const rolle = params.rolle.trim() || "Leitung";
  const detail = (params.detail ?? "").trim();
  const anrCh = toCentihours(params.anrechnungsstunden_std);
  const zielAnrechnungAus = anrCh > 0 ? (anrechnungAus ?? "Anrechnungsstunden der Schule") : null;

  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const plan = ladeBearbeitbarenPlan(conn, params.plan_id, "Aufgaben-Einsatz speichern");
    // P2-13: Person vorab prüfen (404 statt 500 Foreign-Key-Fehler)
    ladePerson(conn, params.person_id);

    const einsatzWerte = {
      person_id: params.person_id,
      rolle,
      detail,
      anrechnungsstunden_ch: anrCh,
      anrechnung_aus: zielAnrechnungAus,
      beginnt_am: beginntAm,
      endet_am: endetAm,
      stand,
    };
    const pruefeSvwsSperre = (aufg: Aufgabe) => {
      if (!istSvwsGesperrt(plan, aufg)) return;
      throw svwsGesperrt(
        `„${aufg.bezeichnung}“ wird im gültigen Planstand im SVWS geführt. Bitte dort ändern oder im Planungsstand bearbeiten.`,
      );
    };
    // P2-13: Eindeutigkeit (ux_einsatz_fachlich) auch bei Update vorab prüfen (409 statt 500)
    const pruefeEindeutig = (eigeneId: string | null) => {
      const dup = findeEinsatz(conn, { ...felder(params, "person_id", "aufgabe_id", "plan_id"), rolle, detail });
      if (!dup || dup.einsatz_id === eigeneId) return;
      throw new Fachfehler(
        "Diese Person trägt die Aufgabe in derselben Rolle und mit demselben Detail bereits in diesem Planstand.",
        409,
        "EINSATZ_DUPLIKAT",
      );
    };

    const eid = params.einsatz_id?.trim() || "";
    if (eid) {
      const alt = ladeEinsatz(conn, eid);
      if (alt.plan_id !== params.plan_id) {
        throw new Fachfehler("Einsatz gehört zu einem anderen Planstand.", 400);
      }
      // P1-1: Fremde aufgabe_id darf die SVWS-Sperre nicht umgehen!
      if (alt.aufgabe_id !== params.aufgabe_id) {
        throw new Fachfehler(
          "Der Einsatz gehört zu einer anderen Aufgabe als angegeben.",
          400,
          "EINSATZ_AUFGABE_ABWEICHEND",
        );
      }
      pruefeSvwsSperre(ladeGvpAufgabe(conn, alt.aufgabe_id));
      pruefeEindeutig(eid);

      conn.db.update(einsatz).set(einsatzWerte).where(eq(einsatz.einsatz_id, eid)).run();
      protokoll(
        "einsatz",
        eid,
        "einsatz_aktualisiert",
        felder(alt, "person_id", "rolle", "anrechnungsstunden_ch"),
        felder(einsatzWerte, "person_id", "rolle", "anrechnungsstunden_ch"),
      );
      return { einsatz_id: eid };
    }

    const aufg = ladeGvpAufgabe(conn, params.aufgabe_id);
    if (!aufg.aktiv) {
      throw new Fachfehler(`Die Aufgabe „${aufg.bezeichnung}“ ist deaktiviert und kann nicht neu besetzt werden.`, 409, "AUFGABE_INAKTIV");
    }
    pruefeSvwsSperre(aufg);
    pruefeEindeutig(null);

    const newEid = newId("EIN");
    conn.db
      .insert(einsatz)
      .values({
        ...EINSATZ_VORGABEN,
        ...einsatzWerte,
        einsatz_id: newEid,
        aufgabe_id: params.aufgabe_id,
        plan_id: params.plan_id,
        erfasst_quelle: "Schulleitung",
      })
      .run();
    protokoll("einsatz", newEid, "einsatz_erstellt", null, {
      aufgabe_id: params.aufgabe_id,
      ...felder(einsatzWerte, "person_id", "rolle", "detail", "anrechnungsstunden_ch"),
    });

    return { einsatz_id: newEid };
  });
}

/** Entfernt einen Werkzeug-geführten Aufgaben-Einsatz. */
export function entferneAufgabeEinsatz(
  conn: FachwerkConnection,
  params: { einsatz_id: string; benutzer_kennung: string },
): { ok: boolean } {
  return schreibe(conn, params.benutzer_kennung, ({ protokoll }) => {
    const alt = ladeEinsatz(conn, params.einsatz_id);
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, alt.plan_id)).all()[0];
    if (plan) assertPlanNichtAbgeschlossen(plan.art, "Aufgaben-Einsatz entfernen");
    const aufg = findeAufgabe(conn, alt.aufgabe_id);
    if (aufg && istSvwsGesperrt(plan, aufg)) {
      throw svwsGesperrt(
        `„${aufg.bezeichnung}“ wird im gültigen Planstand im SVWS geführt und kann hier nicht gelöscht werden.`,
      );
    }

    conn.db.delete(einsatz).where(eq(einsatz.einsatz_id, params.einsatz_id)).run();
    const altWerte = felder(alt, "aufgabe_id", "person_id", "rolle", "anrechnungsstunden_ch");
    protokoll("einsatz", params.einsatz_id, "einsatz_entfernt", altWerte, null);
    return { ok: true };
  });
}

/**
 * Ein-Klick-Handlung „Wechsel ab Datum / ab 2. HJ“ (UI/UX 4.4, P1-4):
 * - Prüft Halbjahresgrenzen, verhindert Wiederverlängerung bereits beendeter Einsätze und Duplikate (409).
 * - Beendet den bisherigen Einsatz am Vortag und trägt die Nachfolgeperson ab dem Stichtag atomar ein.
 * - Zieht das Partner-Halbjahr konsistent nach (Wechsel im 1. HJ aktualisiert das 2. HJ; Wechsel ab 2. HJ bereinigt die Vorgänger-Zeile im 2. HJ).
 */
export function wechselAufgabeEinsatzAbDatum(
  conn: FachwerkConnection,
  params: {
    einsatz_id: string;
    nachfolge_person_id: string;
    ab_datum: string;
    benutzer_kennung: string;
  },
): { beendet_einsatz_id: string; neuer_einsatz_id: string; partner_nachgezogen: boolean } {
  pruefeDatum("Wechseldatum", params.ab_datum);

  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const alt = ladeEinsatz(conn, params.einsatz_id);
    if (alt.person_id === params.nachfolge_person_id) {
      throw new Fachfehler("Nachfolgeperson muss sich von der bisherigen Person unterscheiden.", 400);
    }
    ladePerson(conn, params.nachfolge_person_id, "Nachfolgeperson");

    const plan = ladeBearbeitbarenPlan(conn, alt.plan_id, "Unterjähriger Aufgabenwechsel");
    const aufg = ladeGvpAufgabe(conn, alt.aufgabe_id);
    if (istSvwsGesperrt(plan, aufg)) {
      throw svwsGesperrt("SVWS-geführte Aufgaben im gültigen Plan bitte im SVWS umbesetzen.");
    }

    const partner = plan.partner_plan_id
      ? (conn.db.select().from(planstand).where(eq(planstand.plan_id, plan.partner_plan_id)).all()[0] ?? null)
      : null;

    // P1-4: Bereits beendeter Einsatz darf nicht nochmals gewechselt / verlängert werden
    const alleEinsaetzeAufgabe = conn.db
      .select()
      .from(einsatz)
      .where(eq(einsatz.aufgabe_id, alt.aufgabe_id))
      .all();
    if (alt.endet_am && hatEinsatzNachfolge(alleEinsaetzeAufgabe, alt, plan.partner_plan_id)) {
      throw new Fachfehler(
        `Für diesen Einsatz wurde bereits ein Wechsel zum ${addDaysIso(alt.endet_am, 1)} durchgeführt.`,
        409,
        "WECHSEL_BEREITS_ERFOLGT",
      );
    }
    if (alt.endet_am && params.ab_datum > alt.endet_am) {
      throw new Fachfehler(
        `Der bisherige Einsatz endet bereits am ${alt.endet_am} und kann nicht erst ab ${params.ab_datum} gewechselt werden.`,
        400,
        "EINSATZ_BEREITS_BEENDET",
      );
    }

    // P1-4: Datum strikt gegen Halbjahresgrenzen (aktueller Plan oder Partner-Halbjahr) prüfen
    const imAktuellenPlan = params.ab_datum >= plan.gilt_ab && params.ab_datum <= plan.gilt_bis;
    const partnerFolgt = partner !== null && partner.gilt_ab > plan.gilt_bis;
    const imPartnerPlan =
      partnerFolgt &&
      params.ab_datum >= partner.gilt_ab &&
      params.ab_datum <= partner.gilt_bis;

    if (!imAktuellenPlan && !imPartnerPlan) {
      const bereichText = partnerFolgt
        ? `${plan.gilt_ab} bis ${partner.gilt_bis}`
        : `${plan.gilt_ab} bis ${plan.gilt_bis}`;
      throw new Fachfehler(
        `Wechseldatum (${params.ab_datum}) liegt außerhalb des gültigen Zeitraums (${bereichText}).`,
        400,
        "WECHSELDATUM_AUSSERHALB_HALBJAHR",
      );
    }

    if (imPartnerPlan && partner) {
      assertPlanNichtAbgeschlossen(partner.art, "Aufgabenwechsel ins Partner-Halbjahr");
      if (istSvwsGesperrt(partner, aufg)) {
        throw svwsGesperrt("SVWS-geführte Aufgaben im gültigen Partner-Halbjahr bitte im SVWS umbesetzen.");
      }
    }

    const zielPlanId = imPartnerPlan && partner ? partner.plan_id : alt.plan_id;
    const vortag = addDaysIso(params.ab_datum, -1);
    const effektivBeginn = alt.beginnt_am ?? plan.gilt_ab;

    if (imAktuellenPlan && params.ab_datum <= effektivBeginn) {
      throw new Fachfehler(
        `Am ersten Geltungstag (${effektivBeginn}) ist kein unterjähriger Wechsel möglich – bitte den bestehenden Einsatz direkt umbesetzen.`,
        400,
        "WECHSELDATUM_ZU_FRUEH",
      );
    }
    if (alt.beginnt_am && vortag < alt.beginnt_am) {
      throw new Fachfehler(`Wechseldatum (${params.ab_datum}) liegt vor Beginn des bisherigen Einsatzes (${alt.beginnt_am}).`, 400);
    }

    // P1-4: Eindeutigkeit auf ux_einsatz_fachlich vorab prüfen -> 409 statt 500
    const schluessel = felder(alt, "aufgabe_id", "rolle", "detail");
    if (findeEinsatz(conn, { ...schluessel, person_id: params.nachfolge_person_id, plan_id: zielPlanId })) {
      throw new Fachfehler(
        "Die Nachfolgeperson trägt diese Aufgabe in derselben Rolle und mit demselben Detail bereits in diesem Halbjahr.",
        409,
        "EINSATZ_DUPLIKAT",
      );
    }

    // Bisherigen Einsatz beenden (im 1. HJ höchstens bis plan.gilt_bis)
    const neuesAltEnde = imPartnerPlan && vortag > plan.gilt_bis ? plan.gilt_bis : vortag;
    conn.db
      .update(einsatz)
      .set({ endet_am: neuesAltEnde, stand })
      .where(eq(einsatz.einsatz_id, alt.einsatz_id))
      .run();

    const neuerId = newId("EIN");
    conn.db
      .insert(einsatz)
      .values({
        ...EINSATZ_VORGABEN,
        ...schluessel,
        ...felder(alt, "anrechnungsstunden_ch", "anrechnung_aus", "endet_am"),
        einsatz_id: neuerId,
        person_id: params.nachfolge_person_id,
        plan_id: zielPlanId,
        beginnt_am: params.ab_datum,
        erfasst_quelle: "Schulleitung",
        stand,
      })
      .run();

    // P1-4: Partner-Halbjahr konsistent nachziehen
    let partnerNachgezogen = false;
    if (
      partner &&
      partnerFolgt &&
      partner.art !== "abgeschlossen" &&
      partner.art !== "Variante" &&
      !istSvwsGesperrt(partner, aufg)
    ) {
      const imPartner = { ...schluessel, plan_id: partner.plan_id };
      const partnerAlt = findeEinsatz(conn, { ...imPartner, person_id: alt.person_id });
      if (partnerAlt) {
        const partnerZeile = eq(einsatz.einsatz_id, partnerAlt.einsatz_id);
        if (imPartnerPlan) {
          // Wechsel direkt ins 2. HJ: ggf. übernommene Vorgängerzeile im 2. HJ bereinigen
          if (params.ab_datum <= (partnerAlt.beginnt_am ?? partner.gilt_ab)) {
            conn.db.delete(einsatz).where(partnerZeile).run();
          } else {
            conn.db.update(einsatz).set({ endet_am: vortag, stand }).where(partnerZeile).run();
          }
          partnerNachgezogen = true;
        } else if (!findeEinsatz(conn, { ...imPartner, person_id: params.nachfolge_person_id })) {
          // Wechsel im 1. HJ: falls Vorgänger auch im 2. HJ steht und Nachfolger dort noch nicht existiert -> im 2. HJ auf Nachfolger umstellen
          conn.db.update(einsatz).set({ person_id: params.nachfolge_person_id, stand }).where(partnerZeile).run();
          partnerNachgezogen = true;
        }
      }
    }

    protokoll(
      "einsatz",
      neuerId,
      "aufgabe_wechsel_ab_datum",
      { einsatz_id: alt.einsatz_id, person_id: alt.person_id, endet_am: neuesAltEnde },
      {
        einsatz_id: neuerId,
        plan_id: zielPlanId,
        person_id: params.nachfolge_person_id,
        beginnt_am: params.ab_datum,
        partner_nachgezogen: partnerNachgezogen,
      },
    );

    return { beendet_einsatz_id: alt.einsatz_id, neuer_einsatz_id: neuerId, partner_nachgezogen: partnerNachgezogen };
  });
}

/** Speichert oder entfernt einen Besetzungsvorgang (Ausschreibung / Übergabe) für eine Aufgabe. */
export function speichereBesetzungsvorgang(
  conn: FachwerkConnection,
  params: {
    aufgabe_id: string;
    plan_id: string;
    status: "in_ausschreibung" | "uebergabe_laeuft" | "entfernen";
    ausschreibung_am: string | null;
    besetzt_ab: string | null;
    uebergabe_bis: string | null;
    notiz: string | null;
    benutzer_kennung: string;
  },
): { ok: boolean; vorgang_id?: string } {
  const ausschreibungAm = normalisiereOptionalText(params.ausschreibung_am);
  const besetztAb = normalisiereOptionalText(params.besetzt_ab);
  const uebergabeBis = normalisiereOptionalText(params.uebergabe_bis);
  pruefeDaten({
    Ausschreibungsdatum: ausschreibungAm,
    "Besetzt-ab-Datum": besetztAb,
    "Übergabe-bis-Datum": uebergabeBis,
  });

  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    ladeBearbeitbarenPlan(conn, params.plan_id, "Besetzungsvorgang");
    ladeGvpAufgabe(conn, params.aufgabe_id);

    const alt = conn.db
      .select()
      .from(besetzungsvorgang)
      .where(and(eq(besetzungsvorgang.aufgabe_id, params.aufgabe_id), eq(besetzungsvorgang.plan_id, params.plan_id)))
      .all()[0];

    if (params.status === "entfernen") {
      if (alt) {
        conn.db.delete(besetzungsvorgang).where(eq(besetzungsvorgang.vorgang_id, alt.vorgang_id)).run();
        const altWerte = { status: alt.status, aufgabe_id: params.aufgabe_id };
        protokoll("besetzungsvorgang", alt.vorgang_id, "besetzungsvorgang_entfernt", altWerte, null);
      }
      return { ok: true };
    }

    const vid = alt?.vorgang_id ?? newId("BV");
    const felder = {
      ausschreibung_am: ausschreibungAm,
      besetzt_ab: besetztAb,
      uebergabe_bis: uebergabeBis,
      status: params.status,
      notiz: params.notiz?.trim() || null,
      stand,
    };
    if (alt) {
      conn.db.update(besetzungsvorgang).set(felder).where(eq(besetzungsvorgang.vorgang_id, vid)).run();
    } else {
      conn.db
        .insert(besetzungsvorgang)
        .values({
          ...felder,
          vorgang_id: vid,
          aufgabe_id: params.aufgabe_id,
          plan_id: params.plan_id,
          erfasst_quelle: "Schulleitung",
        })
        .run();
    }

    protokoll(
      "besetzungsvorgang",
      vid,
      alt ? "besetzungsvorgang_aktualisiert" : "besetzungsvorgang_erstellt",
      alt ? { status: alt.status } : null,
      { status: params.status, aufgabe_id: params.aufgabe_id },
    );

    return { ok: true, vorgang_id: vid };
  });
}

/** Legt ein Schulprogrammziel an oder aktualisiert es. */
export function speichereSchulprogrammziel(
  conn: FachwerkConnection,
  params: {
    ziel_id?: string | null;
    bezeichnung: string;
    beschlossen_am: string | null;
    gueltig_bis: string | null;
    benutzer_kennung: string;
  },
): { ziel_id: string } {
  const bezeichnung = params.bezeichnung.trim();
  const beschlossenAm = normalisiereOptionalText(params.beschlossen_am);
  const gueltigBis = normalisiereOptionalText(params.gueltig_bis);
  if (!bezeichnung || bezeichnung.length > 200) {
    throw new Fachfehler("Bezeichnung des Schulprogrammziels muss zwischen 1 und 200 Zeichen lang sein.", 400);
  }
  pruefeDaten({ Beschlussdatum: beschlossenAm, Laufzeitende: gueltigBis });
  if (beschlossenAm && gueltigBis && beschlossenAm > gueltigBis) {
    throw new Fachfehler("Beschlussdatum darf nicht nach dem Laufzeitende liegen.", 400);
  }

  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const zid = params.ziel_id?.trim() || newId("Z_SP");
    const felder = {
      bezeichnung,
      beschlossen_am: beschlossenAm,
      gueltig_bis: gueltigBis,
      stand,
    };
    const alt = conn.db.select().from(schulprogrammziel).where(eq(schulprogrammziel.ziel_id, zid)).all()[0];
    if (alt) {
      conn.db.update(schulprogrammziel).set(felder).where(eq(schulprogrammziel.ziel_id, zid)).run();
    } else {
      conn.db.insert(schulprogrammziel).values({ ...felder, ziel_id: zid, erfasst_quelle: "Schulkonferenz" }).run();
    }
    protokoll(
      "schulprogrammziel",
      zid,
      alt ? "schulprogrammziel_aktualisiert" : "schulprogrammziel_erstellt",
      alt ? { bezeichnung: alt.bezeichnung } : null,
      { bezeichnung, gueltig_bis: gueltigBis },
    );
    return { ziel_id: zid };
  });
}

/** Aktualisiert Anrechnungskontingent und Leitungszeit auf einem Planstand. */
export function aktualisierePlanAnrechnungstoepfe(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    anrechnungskontingent_std: number;
    leitungszeit_std: number;
    benutzer_kennung: string;
  },
): { ok: boolean } {
  for (const std of [params.anrechnungskontingent_std, params.leitungszeit_std]) {
    pruefeStunden(std, 500, "Kontingent und Leitungszeit müssen zwischen 0 und 500 Stunden liegen.");
  }
  const toepfe = {
    anrechnungskontingent_ch: toCentihours(params.anrechnungskontingent_std),
    leitungszeit_ch: toCentihours(params.leitungszeit_std),
  };

  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const plan = ladeBearbeitbarenPlan(conn, params.plan_id, "Anrechnungstöpfe ändern");

    conn.db
      .update(planstand)
      .set({ ...toepfe, stand })
      .where(eq(planstand.plan_id, params.plan_id))
      .run();
    const alt = felder(plan, "anrechnungskontingent_ch", "leitungszeit_ch");
    protokoll("planstand", params.plan_id, "anrechnungstoepfe_aktualisiert", alt, toepfe);
    return { ok: true };
  });
}

/** Legt mit einem Klick eine Aufgabe aus der rechtlichen Prüfliste (Abschnitt 7.7) an. */
export function erstelleAufgabeAusPruefliste(
  conn: FachwerkConnection,
  params: { plan_id: string; schluessel: string; benutzer_kennung: string },
): { aufgabe_id: string } {
  const eintrag = RECHTLICHE_PRUEFLISTE.find((e) => e.schluessel === params.schluessel);
  if (!eintrag) throw new Fachfehler(`Unbekannter Prüflisten-Schlüssel: ${params.schluessel}`, 404);
  // P2-7 / P2-e: Prüfen, ob bereits eine passende aktive Aufgabe existiert (nur Bezeichnung & Fundstelle, nicht Beschreibungstext!)
  const bereitsVorhanden = conn.db
    .select()
    .from(aufgabe)
    .all()
    .find((a) => a.art !== "Unterricht" && a.aktiv && passtZuPruefliste(eintrag, a));
  if (bereitsVorhanden) {
    throw new Fachfehler(
      `Für „${eintrag.bezeichnung}“ existiert bereits eine aktive Aufgabe („${bereitsVorhanden.bezeichnung}“).`,
      409,
      "PRUEFLISTE_BEREITS_VORHANDEN",
    );
  }
  const res = speichereAufgabe(conn, {
    plan_id: params.plan_id,
    benutzer_kennung: params.benutzer_kennung,
    ...felder(eintrag, "bezeichnung", "art", "funktionsart", "gvp_bereich", "fundstelle", "besetzung_durch"),
    gvp_sortierung: null,
    aufgabenbeschreibung: eintrag.qualifikation_entlastung_frist,
    uebergeordnete_aufgabe_id: null,
    ziel_id: null,
    aktiv: true,
    herkunft: "Rechtspflicht",
    soll_personen: eintrag.default_soll_personen,
    soll_vertretung: eintrag.default_soll_vertretung,
    anrechnung_vorgesehen_std: 0,
    anrechnung_aus: null,
  });
  return { aufgabe_id: res.aufgabe_id };
}

export interface GvpTabellenZeileGeparst {
  zeilennummer: number;
  bezeichnung: string;
  bereich: string;
  kuerzel: string;
  rolle: string;
  anrechnung_std: number;
  topf: string | null;
  herkunft: string;
  fundstelle: string | null;
  fehler: string | null;
}

/** Parst eine einzelne CSV/TSV-Zeile mit Unterstützung für Anführungszeichen, ""-Escaping & Fehlererkennung (P2-9, P2-f). */
function parseTrennZeile(line: string, sep: string): { cols: string[]; unclosedQuote: boolean } {
  const cols: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"' && cur.trim() === "") {
      inQuotes = true;
    } else if (ch === sep) {
      cols.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return { cols, unclosedQuote: inQuotes };
}

/**
 * Parst eingefügten Tabellen-Text (Tab- oder Semikolon-getrennt aus Excel/Calc/Word) für den
 * GVP-Schnelleinstieg (UI/UX-Konzept 4.7: Bezeichnung, Bereich, Kürzel, Rolle, Anrechnung, [Topf], [Herkunft], [Fundstelle]).
 */
export function parseGvpTabellenText(rawText: string): GvpTabellenZeileGeparst[] {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];
  if (lines.length > 300) {
    throw new Fachfehler("Höchstens 300 Zeilen können in einem Vorgang eingefügt werden.", 400);
  }

  const out: GvpTabellenZeileGeparst[] = [];
  lines.forEach((line, idx) => {
    const sep = line.includes("\t") ? "\t" : ";";
    const { cols, unclosedQuote } = parseTrennZeile(line, sep);
    // Kopfzeile überspringen
    if (idx === 0 && cols[0]?.toLowerCase() === "bezeichnung") return;

    const bezeichnung = cols[0] ?? "";
    const bereich = cols[1] || "2 Schulspezifische Schwerpunkte";
    const kuerzel = (cols[2] ?? "").toUpperCase();
    const rolle = cols[3] || "Leitung";
    const rawAnrInput = (cols[4] ?? "").trim();
    const rawAnr = rawAnrInput.replace(",", ".");
    // P2-9: Strikte Zahlenprüfung statt nachsichtigem parseFloat („2 Std“ wird abgelehnt!)
    let anr = 0;
    let anrGueltig = true;
    if (rawAnr !== "") {
      if (!/^\d+(?:\.\d{1,2})?$/.test(rawAnr)) {
        anrGueltig = false;
      } else {
        anr = Number(rawAnr);
      }
    }
    const topf = normalisiereAnrechnungTopf(cols[5]) ?? (anr > 0 ? "Anrechnungsstunden der Schule" : null);
    const herkunft = cols[6] || "Organisation";
    const fundstelle = cols[7] || null;

    let fehler: string | null = null;
    if (unclosedQuote) fehler = "Unausgeglichene Anführungszeichen in dieser Zeile.";
    else if (!bezeichnung) fehler = "Bezeichnung fehlt.";
    else if (bezeichnung.length > 200) fehler = "Bezeichnung darf höchstens 200 Zeichen haben.";
    else if (!GVP_BEREICHE.includes(bereich as (typeof GVP_BEREICHE)[number]))
      fehler = `Unbekannter GVP-Bereich: „${bereich}“.`;
    else if (!anrGueltig || !Number.isFinite(anr) || anr < 0 || anr > 40)
      fehler = `Ungültige Anrechnung: „${cols[4]}“. Bitte Dezimalzahl zwischen 0 und 40 angeben.`;
    else if (topf && !ERLAUBTE_ANRECHNUNG_TOEPFE.has(topf)) fehler = `Unbekannter Anrechnungstopf: „${topf}“.`;
    else if (!HERKUNFT_ARTEN.includes(herkunft as (typeof HERKUNFT_ARTEN)[number]))
      fehler = `Unbekannte Herkunft: „${herkunft}“.`;
    else if (herkunft === "Schulprogramm")
      fehler = "Herkunft „Schulprogramm“ erfordert ein Schulprogrammziel – bitte direkt im Aufgabenblatt anlegen.";
    else if (herkunft === "Rechtspflicht" && !fundstelle) fehler = "Bei Rechtspflicht fehlt die Fundstelle.";

    out.push({
      zeilennummer: idx + 1,
      bezeichnung,
      bereich,
      kuerzel,
      rolle,
      anrechnung_std: anrGueltig && Number.isFinite(anr) ? anr : 0,
      topf,
      herkunft,
      fundstelle,
      fehler,
    });
  });

  return out;
}

/** Übernimmt geprüfte Tabellen-Einfügezeilen atomar in den Aufgabenkatalog und Einsatz-Bestand. */
export function importiereGvpTabelle(
  conn: FachwerkConnection,
  params: { plan_id: string; text: string; benutzer_kennung: string },
): { aufgaben_angelegt: number; einsaetze_angelegt: number; warnungen: string[] } {
  const zeilen = parseGvpTabellenText(params.text);
  if (zeilen.length === 0) {
    throw new Fachfehler("Keine Datenzeilen zum Übernehmen gefunden.", 400);
  }
  const fehlerhafte = zeilen.filter((z) => z.fehler);
  if (fehlerhafte.length > 0) {
    throw new Fachfehler(
      `Zeile ${fehlerhafte[0]!.zeilennummer}: ${fehlerhafte[0]!.fehler}`,
      400,
      "TABELLEN_EINFUEGEN_FEHLER",
    );
  }

  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const plan = ladeBearbeitbarenPlan(conn, params.plan_id, "GVP-Tabellen-Einfügen");

    const allePersonen = conn.sqlite.prepare(`SELECT person_id, UPPER(kuerzel) AS k FROM person`).all() as Array<{
      person_id: string;
      k: string;
    }>;
    const personByKrz = new Map(allePersonen.map((p) => [p.k, p.person_id]));
    const alleAufgaben = conn.db.select().from(aufgabe).all();
    // P1-2: Unterrichtsaufgaben strikt aus dem GVP-Matching heraushalten!
    const unterrichtNamen = new Set(
      alleAufgaben.filter((a) => a.art === "Unterricht").map((a) => a.bezeichnung.trim().toLowerCase()),
    );
    const aufgabeByName = new Map(
      alleAufgaben
        .filter((a) => a.art !== "Unterricht")
        .map((a) => [a.bezeichnung.trim().toLowerCase(), a]),
    );

    // P2-9: Bereichs-Maximum der Sortierung ermitteln statt fixer Basis 100
    const maxSortByBereich = new Map<string, number>();
    for (const a of alleAufgaben) {
      if (a.art === "Unterricht" || !a.gvp_bereich) continue;
      const prev = maxSortByBereich.get(a.gvp_bereich) ?? 0;
      if ((a.gvp_sortierung ?? 0) > prev) maxSortByBereich.set(a.gvp_bereich, a.gvp_sortierung ?? 0);
    }

    let aufgabenAngelegt = 0;
    let einsaetzeAngelegt = 0;
    const warnungen: string[] = [];

    for (const z of zeilen) {
      const key = z.bezeichnung.trim().toLowerCase();
      const topf = z.anrechnung_std > 0 ? (z.topf ?? "Anrechnungsstunden der Schule") : null;
      let existing = aufgabeByName.get(key);
      if (!existing && unterrichtNamen.has(key)) {
        throw new Fachfehler(
          `Zeile ${z.zeilennummer}: „${z.bezeichnung}“ bezeichnet eine Unterrichtsaufgabe und darf nicht über das GVP-Tabellen-Einfügen besetzt werden.`,
          400,
          "UNTERRICHT_NICHT_IM_GVP",
        );
      }
      if (existing) {
        // P1-2: Deaktivierte Aufgaben und SVWS-geführte Aufgaben im gültigen Plan schützen
        if (!existing.aktiv) {
          throw new Fachfehler(
            `Zeile ${z.zeilennummer}: Die Aufgabe „${existing.bezeichnung}“ ist deaktiviert und kann nicht über Tabellen-Einfügen besetzt werden.`,
            409,
            "AUFGABE_INAKTIV",
          );
        }
        if (istSvwsGesperrt(plan, existing)) {
          throw svwsGesperrt(
            `Zeile ${z.zeilennummer}: „${existing.bezeichnung}“ wird im gültigen Planstand im SVWS geführt und ist gesperrt.`,
          );
        }
      } else {
        const aid = newId("A_GVP");
        const nextSort = (maxSortByBereich.get(z.bereich) ?? 0) + 10;
        maxSortByBereich.set(z.bereich, nextSort);
        conn.db
          .insert(aufgabe)
          .values({
            aufgabe_id: aid,
            bezeichnung: z.bezeichnung.trim(),
            art: z.herkunft === "Rechtspflicht" ? "Beauftragung mit Rechtspflicht" : "organisatorische Sonderaufgabe",
            funktionsart: "dauerhaft übertragen",
            gvp_bereich: z.bereich,
            gvp_sortierung: nextSort,
            fundstelle: z.fundstelle,
            besetzung_durch: "Schulleitung",
            fuehrende_quelle: "Werkzeug",
            aktiv: true,
            version: 1,
            erfasst_quelle: "Tabellen-Einfügen",
            stand,
          })
          .run();
        conn.db
          .insert(bedarf)
          .values({
            ...BEDARF_VORGABEN,
            aufgabe_id: aid,
            plan_id: params.plan_id,
            soll_personen: 1,
            soll_vertretung: 0,
            anrechnung_vorgesehen_ch: toCentihours(z.anrechnung_std),
            anrechnung_aus: topf,
            herkunft: z.herkunft,
            erfasst_quelle: "Tabellen-Einfügen",
            stand,
          })
          .onConflictDoNothing()
          .run();
        existing = findeAufgabe(conn, aid)!;
        aufgabeByName.set(key, existing);
        aufgabenAngelegt += 1;
      }

      if (z.kuerzel && z.kuerzel !== "NN" && z.kuerzel !== "N.N.") {
        const pid = personByKrz.get(z.kuerzel);
        if (!pid) {
          warnungen.push(`Zeile ${z.zeilennummer}: Kürzel „${z.kuerzel}“ nicht gefunden – Aufgabe ohne Träger angelegt.`);
          continue;
        }
        const schluessel = {
          person_id: pid,
          aufgabe_id: existing.aufgabe_id,
          plan_id: params.plan_id,
          rolle: z.rolle,
          detail: "",
        };
        if (!findeEinsatz(conn, schluessel)) {
          conn.db
            .insert(einsatz)
            .values({
              ...EINSATZ_VORGABEN,
              ...schluessel,
              einsatz_id: newId("EIN"),
              anrechnungsstunden_ch: toCentihours(z.anrechnung_std),
              anrechnung_aus: topf,
              erfasst_quelle: "Tabellen-Einfügen",
              stand,
            })
            .run();
          einsaetzeAngelegt += 1;
        }
      }
    }

    const angelegt = { aufgaben_angelegt: aufgabenAngelegt, einsaetze_angelegt: einsaetzeAngelegt };
    protokoll("aufgabe", params.plan_id, "gvp_tabelle_eingefuegt", null, angelegt);
    return { ...angelegt, warnungen };
  });
}

/**
 * Hält eine unveränderliche GVP-Fassung (`gvp_fassung`) fest – mit automatischem VACUUM-INTO-Vorab-Backup
 * (umsetzungsplan.md 6.1), Duplikatprüfung vor dem Backup (P1-10) und Protokollierung.
 */
export function erstelleGvpFassung(
  conn: FachwerkConnection,
  abzug: PlanAbzug,
  params: {
    plan_id: string;
    versionsnummer: string;
    bemerkung?: string | null;
    benutzer_kennung: string;
    backupDir?: string;
  },
): { fassung_id: string; versionsnummer: string; backupName: string | null } {
  const version = params.versionsnummer.trim();
  if (!version || version.length > 60) {
    throw new Fachfehler("Versionsnummer muss zwischen 1 und 60 Zeichen lang sein (z. B. „2026/27-v1“).", 400);
  }
  const plan = abzug.planstaende.find((p) => p.plan_id === params.plan_id);
  if (!plan) throw nichtGefunden("Planstand", params.plan_id);
  if (plan.art === "Variante") {
    throw new Fachfehler("GVP-Fassungen werden nur auf dem Hauptplan festgehalten, nicht in einer Variante.", 400);
  }

  // P1-10: Doppelte Versionsnummer VOR dem Backup abweisen (409)
  const pruefeVersionFrei = (zusatz = "") => {
    const dup = conn.db
      .select({ id: gvp_fassung.fassung_id })
      .from(gvp_fassung)
      .where(and(eq(gvp_fassung.plan_id, params.plan_id), eq(gvp_fassung.versionsnummer, version)))
      .all()[0];
    if (!dup) return;
    throw new Fachfehler(
      `Die GVP-Fassung „${version}“ existiert für Planstand ${params.plan_id} bereits.${zusatz}`,
      409,
      "GVP_VERSION_DOPPELT",
    );
  };
  pruefeVersionFrei(" Bitte eine neue Versionsnummer vergeben.");

  const now = new Date();
  const jetzt = now.toISOString();
  const stand = lokalesDatumDe(now);
  const snapshot = baueGvpFassungAbzug(abzug, params.plan_id, version, stand);

  let backupName: string | null = null;
  if (conn.dbPath !== ":memory:" && params.backupDir) {
    const ts = jetzt.replace(/[:.]/g, "-");
    const target = path.join(params.backupDir, `vor-gvp-fassung-${ts}.sqlite`);
    const res = createVerifiedBackup(conn.sqlite, target, { maxBackups: 30, prefix: "vor-gvp-fassung-" });
    backupName = path.basename(res.backupPath);
  }

  const fassungId = newId("GVP");
  withImmediateTransaction(conn.sqlite, () => {
    pruefeVersionFrei();

    conn.db
      .insert(gvp_fassung)
      .values({
        fassung_id: fassungId,
        plan_id: params.plan_id,
        versionsnummer: version,
        stand,
        erstellt_am: jetzt,
        abzug_json: JSON.stringify(snapshot),
        geprueft_am: null,
        benehmen_am: null,
        genehmigung_am: null,
        aktenzeichen: null,
        bemerkung: params.bemerkung?.trim() || null,
      })
      .run();

    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "gvp_fassung",
      datensatz_id: fassungId,
      aktion: "gvp_fassung_erstellt",
      neu: { plan_id: params.plan_id, versionsnummer: version },
    });
  });

  return { fassung_id: fassungId, versionsnummer: version, backupName };
}

/** Aktualisiert Nachweisdaten (Prüfung, Benehmen, Genehmigung, Aktenzeichen) einer GVP-Fassung ohne Änderung von abzug_json. */
export function aktualisiereGvpFassungNachweise(
  conn: FachwerkConnection,
  params: {
    fassung_id: string;
    geprueft_am: string | null;
    benehmen_am: string | null;
    genehmigung_am: string | null;
    aktenzeichen: string | null;
    bemerkung: string | null;
    benutzer_kennung: string;
  },
): { ok: boolean } {
  const geprueftAm = normalisiereOptionalText(params.geprueft_am);
  const benehmenAm = normalisiereOptionalText(params.benehmen_am);
  const genehmigungAm = normalisiereOptionalText(params.genehmigung_am);
  pruefeDaten({
    Prüfdatum: geprueftAm,
    Benehmensdatum: benehmenAm,
    Genehmigungsdatum: genehmigungAm,
  });
  const neu = {
    geprueft_am: geprueftAm,
    benehmen_am: benehmenAm,
    genehmigung_am: genehmigungAm,
    aktenzeichen: params.aktenzeichen?.trim() || null,
    bemerkung: params.bemerkung?.trim() || null,
  };

  return schreibe(conn, params.benutzer_kennung, ({ protokoll }) => {
    const alt = conn.db
      .select({
        geprueft_am: gvp_fassung.geprueft_am,
        benehmen_am: gvp_fassung.benehmen_am,
        genehmigung_am: gvp_fassung.genehmigung_am,
        aktenzeichen: gvp_fassung.aktenzeichen,
        bemerkung: gvp_fassung.bemerkung,
      })
      .from(gvp_fassung)
      .where(eq(gvp_fassung.fassung_id, params.fassung_id))
      .all()[0];
    if (!alt) throw nichtGefunden("GVP-Fassung", params.fassung_id);

    conn.db.update(gvp_fassung).set(neu).where(eq(gvp_fassung.fassung_id, params.fassung_id)).run();
    const altWerte = felder(alt, ...NACHWEIS_FELDER);
    protokoll("gvp_fassung", params.fassung_id, "gvp_fassung_nachweise_aktualisiert", altWerte, neu);
    return { ok: true };
  });
}

/** Aktualisiert Schuleinstellungen (Datenschutz- & GVP-Schalter). */
export function aktualisiereSchuleEinstellungen(
  conn: FachwerkConnection,
  params: {
    gvp_anrechnung_kollegium?: boolean;
    selbstauskunft_aktiv?: boolean;
    probezeit_hinweis?: boolean;
    geburtsdatum_abgang?: boolean;
    schulname?: string;
    benutzer_kennung: string;
  },
): { ok: boolean } {
  return schreibe(conn, params.benutzer_kennung, ({ stand, protokoll }) => {
    const alt = conn.db.select().from(schule_einstellung).limit(1).all()[0];
    const altWerte = {
      gvp_anrechnung_kollegium: alt?.gvp_anrechnung_kollegium ?? false,
      selbstauskunft_aktiv: alt?.selbstauskunft_aktiv ?? false,
      probezeit_hinweis: alt?.probezeit_hinweis ?? false,
      geburtsdatum_abgang: alt?.geburtsdatum_abgang ?? false,
      schulname: alt?.schulname ?? null,
    };
    const neu = {
      gvp_anrechnung_kollegium: params.gvp_anrechnung_kollegium ?? altWerte.gvp_anrechnung_kollegium,
      selbstauskunft_aktiv: params.selbstauskunft_aktiv ?? altWerte.selbstauskunft_aktiv,
      probezeit_hinweis: params.probezeit_hinweis ?? altWerte.probezeit_hinweis,
      geburtsdatum_abgang: params.geburtsdatum_abgang ?? altWerte.geburtsdatum_abgang,
      schulname: params.schulname?.trim() || alt?.schulname || "Muster-Schule",
    };

    if (alt) {
      conn.db.update(schule_einstellung).set({ ...neu, stand }).where(eq(schule_einstellung.id, alt.id)).run();
    } else {
      conn.db.insert(schule_einstellung).values({ ...neu, id: 1, uebungsdaten_aktiv: false, stand }).run();
    }
    protokoll("schule_einstellung", "1", "schule_einstellung_aktualisiert", altWerte, neu);

    return { ok: true };
  });
}
