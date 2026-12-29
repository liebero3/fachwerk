import path from "node:path";
import { and, eq, inArray, ne } from "drizzle-orm";
import {
  aenderungsprotokoll,
  ANRECHNUNG_TOPF_WERTE,
  aufgabe,
  bedarf,
  besetzungsvorgang,
  createVerifiedBackup,
  einsatz,
  gvp_fassung,
  newId,
  normalisiereAnrechnungTopf,
  person,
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
import {
  berechneAnrechnungsanteilCh,
  ermittleAktuellsteNachweise,
  hatEinsatzNachfolge,
  istEinsatzImPlanAktiv,
  istFormaleQualifikation,
  lokalesDatumDe,
  stichtagFuerPlan,
} from "./stufe3-helfer.ts";
import { addDaysIso, Fachfehler, istGueltigesIsoDatum } from "./validierung.ts";
import type { AufgabeRec, BesetzungsvorgangRec, GvpFassungRec, PlanAbzug } from "./types.ts";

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

/**
 * Rechtliche Prüfliste nach Hauptentwurf Abschnitt 7.7 (am Wortlaut der NRW-Vorschriften geprüft).
 * Bewusst statischer Katalog ohne eigene Datenbanktabelle.
 */
export const RECHTLICHE_PRUEFLISTE: readonly RechtlichePrueflisteEintrag[] = [
  {
    schluessel: "RP_SCHULLEITUNG",
    bezeichnung: "Schulleitung und ständige Vertretung",
    fundstelle: "§§ 59, 60 SchulG",
    besetzung_durch: "Schulaufsicht",
    gvp_bereich: "1.1 Schulleitung",
    art: "Funktion",
    funktionsart: "Schulleitungsmitglied",
    qualifikation_entlastung_frist: "Befähigung für das Lehramt, Leitungszeit nach § 5 VO zu § 93 Abs. 2 SchulG",
    hinweis: "Gesamtverantwortung, Aufsichts- und Organisationsverantwortung.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 2,
    default_soll_vertretung: 1,
    suchmuster: ["schulleitung", "ständige vertretung", "§ 59", "§ 60 schulg"],
  },
  {
    schluessel: "RP_KLASSENLEITUNG",
    bezeichnung: "Klassenleitung",
    fundstelle: "§ 18 ADO, § 71 SchulG",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.3 Stufenkoordination",
    art: "Klassenleitung",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Soll-Köpfe aus Jahrgangsgerüst (Züge Sek I)",
    hinweis: "Eine Aufgabe im Katalog; einzelne Klassen stehen im Feld detail.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["klassenleitung", "§ 18 ado"],
  },
  {
    schluessel: "RP_FACHVORSITZ",
    bezeichnung: "Vorsitz der Fachkonferenzen",
    fundstelle: "§ 70 Abs. 1 SchulG",
    besetzung_durch: "Wahl durch Fachkonferenz",
    gvp_bereich: "Weitere: Gremien und Wahlämter",
    art: "Funktion",
    funktionsart: "Wahlamt",
    qualifikation_entlastung_frist: "Wahl für ein Schuljahr (§ 64 Abs. 2 SchulG)",
    hinweis: "Bei Wahlämtern wird nur das Wahlergebnis dokumentiert.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["fachkonferenz", "fachvorsitz", "§ 70"],
  },
  {
    schluessel: "RP_LEHRERRAT",
    bezeichnung: "Lehrerrat",
    fundstelle: "§ 69 SchulG",
    besetzung_durch: "Wahl durch Lehrerkonferenz",
    gvp_bereich: "Weitere: Gremien und Wahlämter",
    art: "Funktion",
    funktionsart: "Wahlamt",
    qualifikation_entlastung_frist: "Wahl für vier Schuljahre; angemessene Entlastung vorgesehen",
    hinweis: "Beteiligungsgremium der Lehrkräfte.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 3,
    default_soll_vertretung: 0,
    suchmuster: ["lehrerrat", "§ 69 schulg"],
  },
  {
    schluessel: "RP_SV_VERBINDUNG",
    bezeichnung: "Verbindungslehrkräfte der Schülervertretung",
    fundstelle: "§ 74 Abs. 7 SchulG",
    besetzung_durch: "Wahl durch Schülerrat",
    gvp_bereich: "Weitere: Gremien und Wahlämter",
    art: "pädagogische Sonderaufgabe",
    funktionsart: "Wahlamt",
    qualifikation_entlastung_frist: "Bis zu drei Verbindungslehrkräfte, Wahl durch den Schülerrat",
    hinweis: "Wahlperioden im Blick behalten.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 2,
    default_soll_vertretung: 0,
    suchmuster: ["verbindungslehr", "sv-", "schülervertretung", "§ 74"],
  },
  {
    schluessel: "RP_SCHULKONFERENZ",
    bezeichnung: "Vertretung der Lehrkräfte in der Schulkonferenz",
    fundstelle: "§ 68 Abs. 4, § 66 Abs. 1 und 3 SchulG",
    besetzung_durch: "Wahl durch Lehrerkonferenz",
    gvp_bereich: "Weitere: Gremien und Wahlämter",
    art: "Funktion",
    funktionsart: "Wahlamt",
    qualifikation_entlastung_frist: "Zahl richtet sich nach Größe der Schulkonferenz",
    hinweis: "Wahl durch die Lehrerkonferenz.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 6,
    default_soll_vertretung: 0,
    suchmuster: ["schulkonferenz", "§ 66"],
  },
  {
    schluessel: "RP_STUFENLEITUNG_S2",
    bezeichnung: "Stufenleitung / Jahrgangsstufenleitung Sek II",
    fundstelle: "§ 71 Abs. 4 SchulG, § 19 ADO, § 5 Abs. 2 APO-GOSt",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.3 Stufenkoordination",
    art: "Funktion",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Oberstufenberatung zusammen mit Schulleitung und Oberstufenkoordination",
    hinweis: "Ab EF 2027/28 lautet die Bezeichnung in § 5 Abs. 2 APO-GOSt „Jahrgangsstufenleitung“.",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 3,
    default_soll_vertretung: 1,
    suchmuster: ["stufenleitung", "jahrgangsstufenleitung", "beratungslehrkräfte sek ii", "apo-gost", "oberstufenberatung"],
  },
  {
    schluessel: "RP_KOORDINATION_GY",
    bezeichnung: "Koordination von Erprobungs-, Mittel- und Oberstufe sowie Fachbereichen",
    fundstelle: "§ 35 ADO, BASS 21-02 Nr. 5 und Nr. 7",
    besetzung_durch: "Schulaufsicht",
    gvp_bereich: "1.3 Stufenkoordination",
    art: "Funktion",
    funktionsart: "Funktionsstelle mit genehmigtem Aufgabenkatalog",
    qualifikation_entlastung_frist: "Aufgabenkataloge von Funktionsstellen bedürfen der Genehmigung durch die obere Schulaufsicht",
    hinweis: "Jährliche Überprüfung des GVP nach BASS 21-02 Nr. 7.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 3,
    default_soll_vertretung: 0,
    suchmuster: ["erprobungsstufe", "mittelstufe", "oberstufenkoordination", "fachbereich", "bass 21-02"],
  },
  {
    schluessel: "RP_GLEICHSTELLUNG",
    bezeichnung: "Ansprechpartnerin für Gleichstellungsfragen (mit Stellvertretung)",
    fundstelle: "§ 15a Abs. 1 LGG, § 59 Abs. 5 SchulG",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Bestellung nach Anhörung der Lehrerkonferenz; mindestens eine Stellvertreterin; Fortbildung",
    hinweis: "§ 21 Abs. 7 ADO nennt noch einen überholten Bestellweg; maßgeblich ist § 15a LGG.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["gleichstellung", "15a lgg"],
  },
  {
    schluessel: "RP_SICHERHEIT",
    bezeichnung: "Sicherheitsbeauftragte",
    fundstelle: "§ 22 SGB VII, BASS 18-21 Nr. 1",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Ausbildung durch Unfallversicherungsträger; Lehrerrat und SV zu beteiligen",
    hinweis: "Freistellung nur als Sollvorschrift.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["sicherheitsbeauftr", "§ 22 sgb vii", "bass 18-21"],
  },
  {
    schluessel: "RP_ERSTHELFER",
    bezeichnung: "Ersthelferinnen und Ersthelfer",
    fundstelle: "BASS 18-24 Nr. 1.1",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Fortbildung alle zwei Jahre; im Einvernehmen mit Lehrerkonferenz, Beteiligung Lehrerrat",
    hinweis: "20 % ist der Kostenübernahme-Umfang der Unfallkasse, keine starre Pflichtquote.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 4,
    default_soll_vertretung: 0,
    suchmuster: ["ersthelfer", "erste hilfe", "bass 18-24"],
  },
  {
    schluessel: "RP_AUSBILDUNG",
    bezeichnung: "Ausbildungsbeauftragte (Vorbereitungsdienst)",
    fundstelle: "§ 15 OVP",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Im Benehmen mit Lehrerkonferenz; 2 Anrechnungsstunden je LAA insgesamt (§ 13 Abs. 7 OVP)",
    hinweis: "Zweckgebundene Zuweisung ist nicht der Ausbildungsbeauftragten allein vorbehalten.",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["ausbildungsbeauftr", "§ 15 ovp", "referendar", "vorbereitungsdienst"],
  },
  {
    schluessel: "RP_DIGITALISIERUNG",
    bezeichnung: "Digitalisierungsbeauftragte",
    fundstelle: "BASS 12-21 Nr. 20",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Verpflichtende Qualifizierung; 1 Wochenstunde; möglichst im Einvernehmen, Beteiligung Lehrerrat",
    hinweis: "Ersetzt frühere Medienbeauftragte.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["digitalisierungsbeauftr", "bass 12-21 nr. 20"],
  },
  {
    schluessel: "RP_BO",
    bezeichnung: "Koordination der Beruflichen Orientierung",
    fundstelle: "BASS 12-21 Nr. 1",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Benehmen mit Lehrerkonferenz; Entlastung ohne feste Zahl (ab Jahrgangsstufe 8)",
    hinweis: "Gilt für allgemeinbildende Schulen ab Jg. 8.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["berufliche orientierung", "studien- und berufsorientierung", "berufsorientierung", "bass 12-21 nr. 1"],
  },
  {
    schluessel: "RP_BERATUNG",
    bezeichnung: "Beratungslehrkraft",
    fundstelle: "§ 9 Abs. 4 ADO, BASS 12-21 Nr. 4",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "pädagogische Sonderaufgabe",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Beratungskompetenz (Fortbildung); bis zu 1 Std. je 200 SuS (max. 5 Std.), kein Anspruch",
    hinweis: "Nur wenn die Schulkonferenz einen Bedarf feststellt (Einvernehmen mit Lehrerkonferenz).",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["beratungslehr", "bass 12-21 nr. 4"],
  },
  {
    schluessel: "RP_KRISENTEAM",
    bezeichnung: "Team für Beratung, Gewaltprävention und Krisenintervention",
    fundstelle: "BASS 12-21 Nr. 4",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "2 Schulspezifische Schwerpunkte",
    art: "pädagogische Sonderaufgabe",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Empfohlen, keine Rechtspflicht",
    hinweis: "Schulkrisenteam / Prävention.",
    pflicht_kategorie: "empfohlen",
    default_soll_personen: 2,
    default_soll_vertretung: 0,
    suchmuster: ["krisenteam", "krisenintervention", "gewaltprävention"],
  },
  {
    schluessel: "RP_GEFAHRSTOFFE",
    bezeichnung: "Beauftragung für Gefahrstoffe",
    fundstelle: "RISU-NRW (BASS 18-29 Nr. 5), Abschnitt I – 3.2",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.4 Büchereien/Sammlungen",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Schriftlich an nur eine fachkundige Lehrkraft mit Zustimmung; Entlastung aus Leitungszeit",
    hinweis: "Kann-Übertragung; Gesamtverantwortung bleibt bei der Schulleitung.",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 1,
    default_soll_vertretung: 0,
    suchmuster: ["gefahrstoff", "risu-nrw", "bass 18-29"],
  },
  {
    schluessel: "RP_STRAHLENSCHUTZ",
    bezeichnung: "Strahlenschutzbeauftragte",
    fundstelle: "§§ 69, 70 StrlSchG, § 48 Abs. 1 StrlSchV, RISU-NRW",
    besetzung_durch: "Schulträger",
    gvp_bereich: "1.4 Büchereien/Sammlungen",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Fachkunde Strahlenschutz; Aktualisierung spätestens alle 5 Jahre (§ 48 Abs. 1 StrlSchV)",
    hinweis: "Erforderlich, wenn radioaktive Stoffe oder Schulröntgeneinrichtungen genutzt werden.",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["strahlenschutz", "strlschg"],
  },
  {
    schluessel: "RP_RETTUNGSFAEHIGKEIT",
    bezeichnung: "Rettungsfähigkeit für den Schwimmunterricht",
    fundstelle: "BASS 20-22 Nr. 66",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "schriftlich bestellt",
    qualifikation_entlastung_frist: "Erneuter Nachweis spätestens alle 4 Jahre (auch für Hilfskräfte/Begleitpersonen)",
    hinweis: "Nachweis gegenüber der Schulleitung erforderlich, sofern Schwimmunterricht stattfindet.",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 2,
    default_soll_vertretung: 0,
    suchmuster: ["rettungsfähigkeit", "schwimmunterricht", "bass 20-22"],
  },
  {
    schluessel: "RP_DATENSCHUTZ",
    bezeichnung: "Schulische Ansprechperson Datenschutz / behördlicher DSB",
    fundstelle: "§ 1 Abs. 6 VO-DV II",
    besetzung_durch: "Schulaufsicht",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "Beauftragung mit Rechtspflicht",
    funktionsart: "extern/Träger",
    qualifikation_entlastung_frist: "Regelmäßig behördlich benannt; nur bei schuleigener Bestellung eigene Aufgabe",
    hinweis: "Ggf. schulinterne Koordination Datenschutz.",
    pflicht_kategorie: "bedingt",
    default_soll_personen: 1,
    default_soll_vertretung: 0,
    suchmuster: ["datenschutz", "vo-dv"],
  },
  {
    schluessel: "RP_SCHUTZKONZEPT",
    bezeichnung: "Schutzkonzept gegen Gewalt und sexuellen Missbrauch",
    fundstelle: "§ 42 Abs. 6 SchulG",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "2 Schulspezifische Schwerpunkte",
    art: "pädagogische Sonderaufgabe",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Pflichtaufgabe ohne eigene vorgeschriebene Funktionsbezeichnung",
    hinweis: "Zuständigkeit für Entwicklung und Fortschreibung festlegen.",
    pflicht_kategorie: "pflicht",
    default_soll_personen: 1,
    default_soll_vertretung: 1,
    suchmuster: ["schutzkonzept", "§ 42 abs. 6"],
  },
  {
    schluessel: "RP_FORTBILDUNG",
    bezeichnung: "Koordination der verbindlichen Fortbildungsplanung",
    fundstelle: "§ 59 Abs. 6 SchulG",
    besetzung_durch: "Schulleitung",
    gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
    art: "organisatorische Sonderaufgabe",
    funktionsart: "dauerhaft übertragen",
    qualifikation_entlastung_frist: "Pflicht der Schulleitung je Schuljahr (Rolle im Fortbildungserlass erwähnt)",
    hinweis: "Kein eigener Entlastungsanspruch aus Erlass.",
    pflicht_kategorie: "empfohlen",
    default_soll_personen: 1,
    default_soll_vertretung: 0,
    suchmuster: ["fortbildung", "§ 59 abs. 6"],
  },
];

function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function normalizeBereich(bereich: string | null | undefined): string {
  const b = (bereich ?? "").trim();
  return b || "Ohne GVP-Bereich";
}

function bereichSortOrder(bereich: string): number {
  const idx = GVP_BEREICHE.indexOf(bereich as (typeof GVP_BEREICHE)[number]);
  return idx >= 0 ? idx : GVP_BEREICHE.length + 1;
}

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

export interface GvpTraegerItem {
  einsatz_id: string;
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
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
  qualifizierte_reserve: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    vorname: string;
    ruecksprache_bis: string | null;
  }>;
  wuensche: Array<{
    wunsch_id: string;
    person_id: string;
    kuerzel: string;
    name: string;
    richtung: string;
    sichtbar_fuer: string;
  }>;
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
  leitungen: Array<{
    einsatz_id: string;
    person_id: string;
    kuerzel: string;
    name: string;
    rolle: string;
    anrechnungsstunden_ch: Centihours;
    unterrichtet_klasse: boolean;
    beginnt_am: string | null;
    endet_am: string | null;
  }>;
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

export interface SchulprogrammDeckungZeile {
  ziel_id: string;
  bezeichnung: string;
  beschlossen_am: string | null;
  gueltig_bis: string | null;
  status: "gedeckt" | "teilweise" | "ungedeckt_ohne_aufgabe" | "ungedeckt_unbesetzt";
  aufgaben: Array<{
    aufgabe_id: string;
    bezeichnung: string;
    soll_personen: number | null;
    ist_personen: number;
    anrechnung_vorgesehen_ch: Centihours;
    anrechnung_vergeben_ch: Centihours;
    traeger_kuerzel: string[];
  }>;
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

export interface GvpFassungAbzug {
  schema: "fachwerk-gvp-fassung.v1";
  plan_id: string;
  halbjahr: string;
  plan_art: string;
  schulname: string;
  uebungsdaten_aktiv: boolean;
  stand: string;
  versionsnummer: string;
  toepfe: {
    anrechnungskontingent_ch: Centihours;
    leitungszeit_ch: Centihours;
  };
  aufgaben: Array<{
    aufgabe_id: string;
    bezeichnung: string;
    art: string;
    funktionsart: string | null;
    gvp_bereich: string | null;
    gvp_sortierung: number | null;
    aufgabenbeschreibung: string | null;
    uebergeordnete_aufgabe_id: string | null;
    uebergeordnete_bezeichnung: string | null;
    fundstelle: string | null;
    besetzung_durch: string | null;
    herkunft: string;
    soll_personen: number | null;
    soll_vertretung: number | null;
    anrechnung_vorgesehen_ch: Centihours;
    anrechnung_aus: string | null;
    nn_rueckfall_text: string | null;
    besetzungsvorgang: {
      status: string;
      ausschreibung_am: string | null;
      besetzt_ab: string | null;
      uebergabe_bis: string | null;
      notiz: string | null;
    } | null;
    traeger: Array<{
      person_id: string;
      kuerzel: string;
      name: string;
      vorname: string;
      rolle: string;
      detail: string;
      anrechnungsstunden_ch: Centihours;
      anrechnung_anteil_ch?: Centihours;
      anrechnung_aus: string | null;
      beginnt_am: string | null;
      endet_am: string | null;
      befristet_bis: string | null;
      wirksam_am_stichtag?: boolean;
    }>;
  }>;
}

export interface GvpFassungDiffEintrag {
  aufgabe_id: string;
  bezeichnung: string;
  gvp_bereich: string | null;
  art: "neu" | "entfallen" | "geaendert";
  details: string[];
}

export interface AufgabenGvpWorkspaceDaten {
  plan: {
    plan_id: string;
    halbjahr: string;
    art: string;
    gilt_ab: string;
    gilt_bis: string;
    anrechnungskontingent_ch: Centihours;
    leitungszeit_ch: Centihours;
    partner_plan_id: string | null;
    partner_gilt_ab: string | null;
  };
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
  personen_optionen: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    vorname: string;
    ist_platzhalter: boolean;
    ruecksprache_bis: string | null;
  }>;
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
  fassungen: Array<{
    fassung_id: string;
    plan_id: string;
    versionsnummer: string;
    stand: string;
    erstellt_am?: string | null;
    geprueft_am: string | null;
    benehmen_am: string | null;
    genehmigung_am: string | null;
    aktenzeichen: string | null;
    bemerkung: string | null;
    diff_zur_vorfassung: GvpFassungDiffEintrag[];
  }>;
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalisiereUnsichtbareZeichen(text: string): string {
  return text.replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, "");
}

function erzeugeUmlautVarianten(term: string): string[] {
  const res = new Set<string>([term]);
  const ascii = term
    .replace(/Ä/g, "Ae")
    .replace(/Ö/g, "Oe")
    .replace(/Ü/g, "Ue")
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");
  res.add(ascii);
  return [...res];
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
    for (const variant of new Set([t, upper])) {
      const key = `k::${istFachKuerzel ? "fk" : "all"}::${variant}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (istFachKuerzel) {
        // P2-c: Kollision mit Fachkürzel („FRA“, „ENG“) -> nur im Personen-Klammer-/Schrägstrich-Kontext schwärzen
        muster.push({
          begriff: t,
          regex: new RegExp(`(?<=[(/\\[]\\s*)${escapeRegex(variant)}(?=\\s*[)/\\],;])`, "gu"),
        });
      } else {
        muster.push({
          begriff: t,
          regex: new RegExp(`(?<![\\p{L}\\p{N}-])${escapeRegex(variant)}(?![\\p{L}\\p{N}-])`, "gu"),
        });
      }
    }
  };

  const verarbeitePerson = (name: string, vorname: string, kuerzel: string) => {
    addName(name, name.includes("-"));
    if (name.includes(" ") || name.includes("-")) {
      for (const teil of name.split(/[\s-]+/)) {
        if (teil.trim().length >= 3) addName(teil, false);
      }
    }
    addName(vorname, vorname.includes("-"));
    if (vorname.includes(" ") || vorname.includes("-")) {
      for (const teil of vorname.split(/[\s-]+/)) {
        if (teil.trim().length >= 3) addName(teil, false);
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
    for (const a of snapshot.aufgaben) {
      for (const t of a.traeger) {
        verarbeitePerson(t.name, t.vorname, t.kuerzel);
      }
    }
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
    gvpFassungAbzuege?: ReadonlyMap<string, GvpFassungAbzug>;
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
  const bedarfByAufgabe = new Map(
    abzug.bedarfe.filter((b) => b.plan_id === zielPlanId).map((b) => [b.aufgabe_id, b]),
  );
  const vorgangByAufgabe = new Map(
    (abzug.besetzungsvorgaenge ?? [])
      .filter((v) => v.plan_id === zielPlanId)
      .map((v) => [v.aufgabe_id, v]),
  );

  // Aktive Personen im Planstand (für Reserve-Berechnung)
  const aktivePersonIds = new Set(
    abzug.kapazitaeten
      .filter((k) => k.plan_id === zielPlanId && k.umfang_ch > k.abwesenheit_ch)
      .map((k) => k.person_id),
  );
  // Fallback für nichtlehrendes Personal ohne Unterrichts-Kapazität, aber mit aktivem Einsatz
  for (const e of abzug.einsaetze) {
    if (e.plan_id === zielPlanId) aktivePersonIds.add(e.person_id);
  }

  // Neutraler rücksprache_bis-Hinweis je Person (nur wenn aktiv >= heute)
  const rueckspracheByPerson = new Map<string, string>();
  for (const vh of abzug.vereinbarung_hinweise ?? []) {
    if (vh.ruecksprache_bis && vh.ruecksprache_bis >= heuteIso) {
      const prev = rueckspracheByPerson.get(vh.person_id);
      if (!prev || vh.ruecksprache_bis > prev) {
        rueckspracheByPerson.set(vh.person_id, vh.ruecksprache_bis);
      }
    }
  }

  // Erfahrung (Anzahl verschiedener Halbjahre je person + aufgabe)
  const erfahrungMap = new Map<string, Set<string>>();
  for (const e of abzug.einsaetze) {
    const key = `${e.person_id}::${e.aufgabe_id}`;
    const set = erfahrungMap.get(key) ?? new Set<string>();
    set.add(e.plan_id);
    erfahrungMap.set(key, set);
  }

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
  const einsaetzeByAufgabe = new Map<string, typeof abzug.einsaetze>();
  for (const e of abzug.einsaetze) {
    if (e.plan_id !== zielPlanId) continue;
    const arr = einsaetzeByAufgabe.get(e.aufgabe_id) ?? [];
    arr.push(e);
    einsaetzeByAufgabe.set(e.aufgabe_id, arr);
  }

  // Jahrgangsgerüst Sek I für Klassenleitungen-Soll (umsetzungsplan.md 4.4)
  let geruest = abzug.jahrgangsgerueste.filter((g) => g.plan_id === zielPlanId);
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
      const parentEinsaetze = (einsaetzeByAufgabe.get(parent.aufgabe_id) ?? []).filter((e) =>
        istEinsatzImPlanAktiv(e, plan, heuteIso),
      );
      if (parentEinsaetze.length > 0) {
        const kuerzel = [
          ...new Set(
            parentEinsaetze
              .map((e) => personById.get(e.person_id)?.kuerzel)
              .filter((x): x is string => Boolean(x)),
          ),
        ];
        return {
          aufgabe_id: parent.aufgabe_id,
          bezeichnung: parent.bezeichnung,
          traeger_text: kuerzel.join(", "),
        };
      }
      curId = parent.uebergeordnete_aufgabe_id ?? null;
    }
    if (aufg.uebergeordnete_aufgabe_id) {
      const direct = aufgabeById.get(aufg.uebergeordnete_aufgabe_id);
      if (direct) {
        return {
          aufgabe_id: direct.aufgabe_id,
          bezeichnung: direct.bezeichnung,
          traeger_text: "N. N. (ebenfalls unbesetzt)",
        };
      }
    }
    return null;
  };

  const nichtUnterrichtAufgaben = abzug.aufgaben.filter((a) => a.art !== "Unterricht");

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
          rolle: e.rolle,
          detail: e.detail,
          anrechnungsstunden_ch: e.anrechnungsstunden_ch,
          anrechnung_anteil_ch: berechneAnrechnungsanteilCh(e, plan),
          anrechnung_aus: e.anrechnung_aus,
          beginnt_am: e.beginnt_am,
          endet_am: e.endet_am,
          wirksam_am_stichtag: istEinsatzImPlanAktiv(e, plan, heuteIso),
          abgang_voraussichtlich: p?.abgang_voraussichtlich ?? null,
          abgang_sicherheit: p?.abgang_sicherheit ?? null,
          befristet_bis: p?.befristet_bis ?? null,
          erfahrung_halbjahre: erfahrungMap.get(`${e.person_id}::${a.aufgabe_id}`)?.size ?? 1,
          ruecksprache_bis: rueckspracheByPerson.get(e.person_id) ?? null,
        };
      })
      .sort(
        (x, y) =>
          Number(y.wirksam_am_stichtag) - Number(x.wirksam_am_stichtag) ||
          (x.rolle === "Leitung" ? 0 : x.rolle === "Stellvertretung" ? 1 : 2) -
            (y.rolle === "Leitung" ? 0 : y.rolle === "Stellvertretung" ? 1 : 2) ||
          x.detail.localeCompare(y.detail, "de") ||
          x.kuerzel.localeCompare(y.kuerzel, "de"),
      );

    // P1-5: Zählung, Ein-Personen-Zustände & Anrechnungssummen nur über am Stichtag wirksame Einsätze
    const wirksameTraeger = traeger.filter((t) => t.wirksam_am_stichtag);
    const uniquePersonIds = new Set(wirksameTraeger.map((t) => t.person_id));
    const istPersonen = uniquePersonIds.size;
    const istVertretung = new Set(
      wirksameTraeger.filter((t) => t.rolle.toLowerCase().includes("vertret")).map((t) => t.person_id),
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
    const alleQualifiziertenPersonen =
      pflichtQualIds.length > 0
        ? abzug.personen.filter(
            (p) =>
              aktivePersonIds.has(p.person_id) &&
              !p.ist_platzhalter &&
              pflichtQualIds.every((qid) => gueltigeQualsByPerson.get(p.person_id)?.has(qid)),
          )
        : [];

    const reserve = alleQualifiziertenPersonen
      .filter((p) => !uniquePersonIds.has(p.person_id))
      .sort((x, y) => x.kuerzel.localeCompare(y.kuerzel, "de"))
      .map((p) => ({
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: p.name,
        vorname: p.vorname,
        ruecksprache_bis: rueckspracheByPerson.get(p.person_id) ?? null,
      }));

    // Schutzklasse 2: Wünsche nur wenn Selbstauskunft aktiviert, unverfallen und sichtbar
    const wuensche = selbstauskunftAktiv
      ? abzug.wuensche
          .filter(
            (w) =>
              w.aufgabe_id === a.aufgabe_id &&
              (!w.verfaellt_am || w.verfaellt_am >= heuteIso) &&
              (w.sichtbar_fuer === "nur Schulleitung" ||
                w.sichtbar_fuer === "auch Aufgabenplanung" ||
                w.sichtbar_fuer === "auch die eigene Fachschaft" ||
                w.sichtbar_fuer === "Aufgabenplanung" ||
                w.sichtbar_fuer === "Fachschaft"),
          )
          .map((w) => {
            const p = personById.get(w.person_id);
            return {
              wunsch_id: w.wunsch_id,
              person_id: w.person_id,
              kuerzel: p?.kuerzel ?? w.person_id,
              name: p?.name ?? w.person_id,
              richtung: w.richtung,
              sichtbar_fuer: w.sichtbar_fuer,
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
        const qualCount = abzug.personen.filter(
          (p) =>
            aktivePersonIds.has(p.person_id) &&
            !p.ist_platzhalter &&
            gueltigeQualsByPerson.get(p.person_id)?.has(v.qualifikation_id),
        ).length;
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
      aufgabe_id: a.aufgabe_id,
      bezeichnung: a.bezeichnung,
      art: a.art,
      funktionsart: a.funktionsart,
      gvp_bereich: a.gvp_bereich,
      gvp_sortierung: a.gvp_sortierung,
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
  const inaktiveKnoten = knotenAlle
    .filter((k) => !k.aktiv)
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  // Nach GVP-Bereichen gruppieren
  const gruppeMap = new Map<string, GvpAufgabeKnoten[]>();
  for (const k of aktiveKnoten) {
    const bereich = normalizeBereich(k.gvp_bereich);
    const arr = gruppeMap.get(bereich) ?? [];
    arr.push(k);
    gruppeMap.set(bereich, arr);
  }
  const bereiche: GvpBereichGruppe[] = [...gruppeMap.entries()]
    .sort((a, b) => bereichSortOrder(a[0]) - bereichSortOrder(b[0]) || a[0].localeCompare(b[0], "de"))
    .map(([bereich, list]) => {
      const sorted = [...list].sort(
        (a, b) =>
          (a.gvp_sortierung ?? 9999) - (b.gvp_sortierung ?? 9999) ||
          a.bezeichnung.localeCompare(b.bezeichnung, "de"),
      );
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
          einsatz_id: e.einsatz_id,
          person_id: e.person_id,
          kuerzel: e.kuerzel,
          name: e.name,
          rolle: e.rolle,
          anrechnungsstunden_ch: e.anrechnungsstunden_ch,
          unterrichtet_klasse: persInKlasse.has(e.person_id),
          beginnt_am: e.beginnt_am,
          endet_am: e.endet_am,
        }));
      const hatLeitung = leitungen.some((l) => !l.rolle.toLowerCase().includes("vertret"));
      const hatStellv = leitungen.some((l) => l.rolle.toLowerCase().includes("vertret"));
      const ohneUnterricht = leitungen.filter((l) => !l.rolle.toLowerCase().includes("vertret") && !l.unterrichtet_klasse);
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
  const topfBuckets = new Map<
    string,
    Map<
      string,
      {
        aufgabe_id: string;
        bezeichnung: string;
        gvp_bereich: string | null;
        vorgesehen_ch: Centihours;
        vergeben_ch: Centihours;
        traeger_kuerzel: Set<string>;
      }
    >
  >();
  for (const tk of topfKeys) topfBuckets.set(tk, new Map());

  const normTopf = (t: string | null | undefined): string => {
    const v = normalisiereAnrechnungTopf(t);
    if (v === "Anrechnungsstunden der Schule" || v === "Leitungszeit" || v === "zweckgebunden") return v;
    return "Ohne Topf";
  };

  for (const k of aktiveKnoten) {
    if (k.anrechnung_vorgesehen_ch > 0) {
      const tk = normTopf(k.anrechnung_aus);
      const bucket = topfBuckets.get(tk)!;
      const entry = bucket.get(k.aufgabe_id) ?? {
        aufgabe_id: k.aufgabe_id,
        bezeichnung: k.bezeichnung,
        gvp_bereich: k.gvp_bereich,
        vorgesehen_ch: 0,
        vergeben_ch: 0,
        traeger_kuerzel: new Set<string>(),
      };
      entry.vorgesehen_ch += k.anrechnung_vorgesehen_ch;
      bucket.set(k.aufgabe_id, entry);
    }
    for (const t of k.traeger) {
      if (t.anrechnung_anteil_ch <= 0) continue;
      const tk = normTopf(t.anrechnung_aus ?? k.anrechnung_aus);
      const bucket = topfBuckets.get(tk)!;
      const entry = bucket.get(k.aufgabe_id) ?? {
        aufgabe_id: k.aufgabe_id,
        bezeichnung: k.bezeichnung,
        gvp_bereich: k.gvp_bereich,
        vorgesehen_ch: 0,
        vergeben_ch: 0,
        traeger_kuerzel: new Set<string>(),
      };
      entry.vergeben_ch += t.anrechnung_anteil_ch;
      entry.traeger_kuerzel.add(t.kuerzel);
      bucket.set(k.aufgabe_id, entry);
    }
  }

  const anrechnungsbilanz: AnrechnungTopfBilanz[] = topfKeys
    .map((topf) => {
      const bucket = topfBuckets.get(topf)!;
      const positionen = [...bucket.values()]
        .map((p) => ({
          aufgabe_id: p.aufgabe_id,
          bezeichnung: p.bezeichnung,
          gvp_bereich: p.gvp_bereich,
          vorgesehen_ch: p.vorgesehen_ch,
          vergeben_ch: p.vergeben_ch,
          traeger_kuerzel: [...p.traeger_kuerzel].sort((a, b) => a.localeCompare(b, "de")),
        }))
        .sort((a, b) => b.vergeben_ch - a.vergeben_ch || b.vorgesehen_ch - a.vorgesehen_ch || a.bezeichnung.localeCompare(b.bezeichnung, "de"));
      const vorgesehen = positionen.reduce((s, p) => s + p.vorgesehen_ch, 0);
      const vergeben = positionen.reduce((s, p) => s + p.vergeben_ch, 0);
      const budget =
        topf === "Anrechnungsstunden der Schule"
          ? plan.anrechnungskontingent_ch
          : topf === "Leitungszeit"
            ? plan.leitungszeit_ch
            : null;
      const restVorg = budget !== null ? budget - vorgesehen : null;
      const restVerg = budget !== null ? budget - vergeben : null;
      return {
        topf,
        budget_ch: budget,
        vorgesehen_ch: vorgesehen,
        vergeben_ch: vergeben,
        rest_gegen_vorgesehen_ch: restVorg,
        rest_gegen_vergeben_ch: restVerg,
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
        ziel_id: z.ziel_id,
        bezeichnung: z.bezeichnung,
        beschlossen_am: z.beschlossen_am,
        gueltig_bis: z.gueltig_bis,
        status,
        aufgaben: verknuepft.map((k) => ({
          aufgabe_id: k.aufgabe_id,
          bezeichnung: k.bezeichnung,
          soll_personen: k.soll_personen,
          ist_personen: k.ist_personen,
          anrechnung_vorgesehen_ch: k.anrechnung_vorgesehen_ch,
          anrechnung_vergeben_ch: k.anrechnung_vergeben_ch,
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
    const treffer = aktiveKnoten.filter((k) => {
      const hay = `${k.bezeichnung} ${k.fundstelle ?? ""}`.toLowerCase();
      return eintrag.suchmuster.some((m) => hay.includes(m.toLowerCase()));
    });
    const status: RechtlichePrueflisteStatus["status"] =
      treffer.length === 0
        ? "fehlt"
        : treffer.some((t) => t.ist_personen > 0)
          ? "besetzt"
          : "angelegt_unbesetzt";
    return {
      eintrag,
      status,
      treffer_aufgaben: treffer.map((t) => ({
        aufgabe_id: t.aufgabe_id,
        bezeichnung: t.bezeichnung,
        ist_personen: t.ist_personen,
      })),
    };
  });

  // Vorab-Prüfliste vor GVP-Ausgabe (Hinweise, keine Sperre – UI/UX 4.4)
  const personenMuster = bauePersonenTextMuster(abzug);
  const personenVerdachtMuster = bauePersonenVerdachtMuster(abzug);
  const vorabPruefung: GvpPruefHinweis[] = [];
  for (const k of aktiveKnoten) {
    if (!k.gvp_bereich) {
      vorabPruefung.push({
        code: "OHNE_GVP_BEREICH",
        schwere: "warnung",
        aufgabe_id: k.aufgabe_id,
        titel: `Ohne GVP-Bereich: ${k.bezeichnung}`,
        detail: "Die Aufgabe ist noch keinem Bereich nach BASS 21-02 Nr. 7 zugeordnet.",
      });
    }
    if (
      (k.funktionsart?.includes("Funktionsstelle") || k.funktionsart === "Schulleitungsmitglied") &&
      !(k.aufgabenbeschreibung ?? "").trim()
    ) {
      vorabPruefung.push({
        code: "FUNKTIONSSTELLE_OHNE_BESCHREIBUNG",
        schwere: "warnung",
        aufgabe_id: k.aufgabe_id,
        titel: `Funktionsstelle ohne Beschreibung: ${k.bezeichnung}`,
        detail: "Für Funktionsstellen sollte eine sachliche Aufgabenbeschreibung im GVP stehen.",
      });
    }
    if (k.zustaende.unbesetzt && (k.herkunft === "Rechtspflicht" || k.art === "Beauftragung mit Rechtspflicht")) {
      vorabPruefung.push({
        code: "PFLICHTFUNKTION_UNBESETZT",
        schwere: "warnung",
        aufgabe_id: k.aufgabe_id,
        titel: `Unbesetzte Pflichtfunktion: ${k.bezeichnung}`,
        detail: k.nn_rueckfall
          ? `Aktuell N. N. (Rückfallzuständigkeit: ${k.nn_rueckfall.bezeichnung} – ${k.nn_rueckfall.traeger_text}).`
          : "Aktuell N. N. ohne hinterlegte Rückfallzuständigkeit.",
      });
    }
    if (
      k.baldig_abgang_traeger &&
      k.traeger.some((t) => t.wirksam_am_stichtag && (t.rolle === "Leitung" || t.rolle === "Inhaber"))
    ) {
      vorabPruefung.push({
        code: "LEITUNG_BALD_ABGANG",
        schwere: "hinweis",
        aufgabe_id: k.aufgabe_id,
        titel: `Baldiger Abgang in Leitungsrolle: ${k.bezeichnung}`,
        detail: `Betroffen: ${k.traeger
          .filter((t) => t.wirksam_am_stichtag && t.abgang_voraussichtlich && t.abgang_voraussichtlich <= in18Monaten)
          .map((t) => `${t.kuerzel} (${t.abgang_voraussichtlich})`)
          .join(", ")}.`,
      });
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
      vorabPruefung.push({
        code: "PERSONENDATEN_IN_FREITEXT",
        schwere: "warnung",
        aufgabe_id: k.aufgabe_id,
        titel: `Name oder Kürzel im Freitext: ${k.bezeichnung}`,
        detail: `Gefunden: ${freitextTreffer.slice(0, 4).join(", ")} (${betroffenesFeld[0]}). Vorschau Ausgabe 1: „${vorschau.slice(0, 140)}“. Bitte für sauberen Struktur-GVP sachlich formulieren.`,
      });
    } else {
      const verdachtTreffer = findePersonenNennungenImText(rawFreitext, personenVerdachtMuster);
      if (verdachtTreffer.length > 0) {
        vorabPruefung.push({
          code: "PERSONENDATEN_VERDACHT_IN_FREITEXT",
          schwere: "warnung",
          aufgabe_id: k.aufgabe_id,
          titel: `Verdacht auf Personenname (Bindestrich-Wort): ${k.bezeichnung}`,
          detail: `Möglicher Personenname in zusammengesetztem Wort gefunden (${verdachtTreffer.slice(0, 4).join(", ")}). Zusammengesetzte Wörter werden nicht automatisch geschwärzt – bitte vor Veröffentlichung von Ausgabe 1 prüfen.`,
        });
      }
    }
  }
  // P1-5: Deaktivierte Aufgaben mit noch zugeordneten Anrechnungsstunden transparent melden
  for (const k of inaktiveKnoten) {
    if (k.anrechnung_vergeben_ch > 0) {
      vorabPruefung.push({
        code: "INAKTIVE_AUFGABE_MIT_ANRECHNUNG",
        schwere: "warnung",
        aufgabe_id: k.aufgabe_id,
        titel: `Deaktivierte Aufgabe mit Rest-Anrechnung: ${k.bezeichnung}`,
        detail: `${(k.anrechnung_vergeben_ch / 100).toFixed(1)} Std. sind noch auf einer deaktivierten Aufgabe eingetragen (nicht in Bilanz und Soll gezählt). Bitte Einsätze prüfen oder entfernen.`,
      });
    }
  }
  for (const tb of anrechnungsbilanz) {
    if (tb.ueberschritten) {
      vorabPruefung.push({
        code: "ANRECHNUNGSTOPF_UEBERSCHRITTEN",
        schwere: "warnung",
        titel: `Topf überschritten: ${tb.topf}`,
        detail: `Budget ${(tb.budget_ch ?? 0) / 100} Std., vorgesehen ${tb.vorgesehen_ch / 100} Std., vergeben ${tb.vergeben_ch / 100} Std.`,
      });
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

  // abzug_json erst dann gezielt per Batch laden, wenn >= 2 Fassungen für diesen Planstand existieren und eine Verbindung/Vorgabe übergeben wurde
  let geladeneAbzuege: ReadonlyMap<string, GvpFassungAbzug> | null = optionen?.gvpFassungAbzuege ?? null;
  if (!geladeneAbzuege && alleFassungen.length > 1 && optionen?.conn) {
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
        fassung_id: f.fassung_id,
        plan_id: f.plan_id,
        versionsnummer: f.versionsnummer,
        stand: f.stand,
        erstellt_am: f.erstellt_am ?? null,
        geprueft_am: f.geprueft_am,
        benehmen_am: f.benehmen_am,
        genehmigung_am: f.genehmigung_am,
        aktenzeichen: f.aktenzeichen,
        bemerkung: f.bemerkung,
        diff_zur_vorfassung: diff,
      };
    })
    .reverse();

  const partnerPlanObj = plan.partner_plan_id
    ? (abzug.planstaende.find((p) => p.plan_id === plan.partner_plan_id) ?? null)
    : null;

  return {
    plan: {
      plan_id: plan.plan_id,
      halbjahr: plan.halbjahr,
      art: plan.art,
      gilt_ab: plan.gilt_ab,
      gilt_bis: plan.gilt_bis,
      anrechnungskontingent_ch: plan.anrechnungskontingent_ch,
      leitungszeit_ch: plan.leitungszeit_ch,
      partner_plan_id: plan.partner_plan_id,
      partner_gilt_ab: partnerPlanObj && partnerPlanObj.gilt_ab > plan.gilt_bis ? partnerPlanObj.gilt_ab : null,
    },
    schreibgeschuetzt: plan.art === "abgeschlossen" || plan.art === "Variante",
    stichtag,
    selbstauskunft_aktiv: selbstauskunftAktiv,
    gvp_anrechnung_kollegium: gvpAnrechnungKollegium,
    zaehler: {
      gesamt_aktiv: aktiveKnoten.length,
      unbesetzt: aktiveKnoten.filter((k) => k.zustaende.unbesetzt).length,
      allein_besetzt: aktiveKnoten.filter((k) => k.zustaende.allein_besetzt).length,
      ohne_vertretung: aktiveKnoten.filter((k) => k.zustaende.ohne_vertretung).length,
      ohne_zweite_qualifizierte_person: aktiveKnoten.filter((k) => k.zustaende.ohne_zweite_qualifizierte_person).length,
      rechtspflicht: aktiveKnoten.filter((k) => k.herkunft === "Rechtspflicht" || k.art === "Beauftragung mit Rechtspflicht").length,
      schulprogramm: aktiveKnoten.filter((k) => k.ziel_id !== null).length,
      schulprogramm_ungedeckt: schulprogramm.filter((z) => z.status === "ungedeckt_ohne_aufgabe" || z.status === "ungedeckt_unbesetzt").length,
      inaktiv: inaktiveKnoten.length,
    },
    bereiche,
    inaktive_aufgaben: inaktiveKnoten,
    alle_aufgaben_optionen: aktiveKnoten
      .map((k) => ({ aufgabe_id: k.aufgabe_id, bezeichnung: k.bezeichnung, gvp_bereich: k.gvp_bereich }))
      .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de")),
    personen_optionen: abzug.personen
      .map((p) => ({
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: p.name,
        vorname: p.vorname,
        ist_platzhalter: p.ist_platzhalter,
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

  for (const [id, neu] of neuMap.entries()) {
    const alt = altMap.get(id);
    if (!alt) {
      diffs.push({
        aufgabe_id: id,
        bezeichnung: neu.bezeichnung,
        gvp_bereich: neu.gvp_bereich,
        art: "neu",
        details: [
          `Neu aufgenommen (${neu.gvp_bereich ?? "ohne Bereich"}, Träger: ${
            neu.traeger.map((t) => t.kuerzel).join(", ") || "N. N."
          })`,
        ],
      });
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
    const altTraeger = alt.traeger
      .map((t) => `${t.kuerzel} (${t.rolle}${t.detail ? `/${t.detail}` : ""})`)
      .sort()
      .join(", ");
    const neuTraeger = neu.traeger
      .map((t) => `${t.kuerzel} (${t.rolle}${t.detail ? `/${t.detail}` : ""})`)
      .sort()
      .join(", ");
    if (altTraeger !== neuTraeger) {
      details.push(`Zuständigkeit: ${altTraeger || "N. N."} → ${neuTraeger || "N. N."}`);
    }
    const altAnr = alt.traeger.reduce((s, t) => s + t.anrechnungsstunden_ch, 0);
    const neuAnr = neu.traeger.reduce((s, t) => s + t.anrechnungsstunden_ch, 0);
    if (altAnr !== neuAnr) {
      details.push(`Anrechnung vergeben: ${(altAnr / 100).toFixed(1)} → ${(neuAnr / 100).toFixed(1)} Std.`);
    }
    if (details.length > 0) {
      diffs.push({
        aufgabe_id: id,
        bezeichnung: neu.bezeichnung,
        gvp_bereich: neu.gvp_bereich,
        art: "geaendert",
        details,
      });
    }
  }

  for (const [id, alt] of altMap.entries()) {
    if (!neuMap.has(id)) {
      diffs.push({
        aufgabe_id: id,
        bezeichnung: alt.bezeichnung,
        gvp_bereich: alt.gvp_bereich,
        art: "entfallen",
        details: ["Aufgabe nicht mehr aktiv im GVP"],
      });
    }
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
  const alleAufgaben = ws.bereiche.flatMap((b) => b.aufgaben);
  return {
    schema: "fachwerk-gvp-fassung.v1",
    plan_id: ws.plan.plan_id,
    halbjahr: ws.plan.halbjahr,
    plan_art: ws.plan.art,
    schulname: einstellung?.schulname ?? "Fachwerk",
    uebungsdaten_aktiv: Boolean(einstellung?.uebungsdaten_aktiv),
    stand: standIso,
    versionsnummer,
    toepfe: {
      anrechnungskontingent_ch: ws.plan.anrechnungskontingent_ch,
      leitungszeit_ch: ws.plan.leitungszeit_ch,
    },
    aufgaben: alleAufgaben.map((k) => ({
      aufgabe_id: k.aufgabe_id,
      bezeichnung: k.bezeichnung,
      art: k.art,
      funktionsart: k.funktionsart,
      gvp_bereich: k.gvp_bereich,
      gvp_sortierung: k.gvp_sortierung,
      aufgabenbeschreibung: k.aufgabenbeschreibung,
      uebergeordnete_aufgabe_id: k.uebergeordnete_aufgabe_id,
      uebergeordnete_bezeichnung: k.uebergeordnete_bezeichnung,
      fundstelle: k.fundstelle,
      besetzung_durch: k.besetzung_durch,
      herkunft: k.herkunft,
      soll_personen: k.soll_personen,
      soll_vertretung: k.soll_vertretung,
      anrechnung_vorgesehen_ch: k.anrechnung_vorgesehen_ch,
      anrechnung_aus: k.anrechnung_aus,
      nn_rueckfall_text: k.nn_rueckfall ? `${k.nn_rueckfall.bezeichnung} (${k.nn_rueckfall.traeger_text})` : null,
      besetzungsvorgang: k.besetzungsvorgang
        ? {
            status: k.besetzungsvorgang.status,
            ausschreibung_am: k.besetzungsvorgang.ausschreibung_am,
            besetzt_ab: k.besetzungsvorgang.besetzt_ab,
            uebergabe_bis: k.besetzungsvorgang.uebergabe_bis,
            notiz: k.besetzungsvorgang.notiz,
          }
        : null,
      traeger: k.traeger.map((t) => ({
        person_id: t.person_id,
        kuerzel: t.kuerzel,
        name: t.name,
        vorname: t.vorname,
        rolle: t.rolle,
        detail: t.detail,
        anrechnungsstunden_ch: t.anrechnungsstunden_ch,
        anrechnung_anteil_ch: t.anrechnung_anteil_ch,
        anrechnung_aus: t.anrechnung_aus,
        beginnt_am: t.beginnt_am,
        endet_am: t.endet_am,
        befristet_bis: t.befristet_bis,
        wirksam_am_stichtag: t.wirksam_am_stichtag,
      })),
    })),
  };
}

export type GvpAusgabeProfil = "struktur" | "kollegium" | "vollfassung";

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
  nachweise: {
    geprueft_am: string | null;
    benehmen_am: string | null;
    genehmigung_am: string | null;
    aktenzeichen: string | null;
    bemerkung: string | null;
  } | null;
  bereiche: Array<{
    bereich: string;
    zeilen: Array<{
      aufgabe_id: string;
      bezeichnung: string;
      funktionsart: string | null;
      aufgabenbeschreibung: string | null;
      uebergeordnete_bezeichnung: string | null;
      besetzungsstatus: string;
      /** In Profil "struktur" strikt leeres Array (keinerlei Personennamen/Kürzel!). */
      zustaendige: Array<{
        kuerzel: string;
        name: string;
        vorname: string;
        rolle: string;
        detail: string;
        anrechnungsstunden_ch?: Centihours;
        anrechnung_aus?: string | null;
        beginnt_am?: string | null;
        endet_am?: string | null;
        befristet_bis?: string | null;
        wirksam_am_stichtag?: boolean;
      }>;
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
  toepfe_zusammenfassung?: {
    anrechnungskontingent_ch: Centihours;
    leitungszeit_ch: Centihours;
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
    fassungAbzug?: GvpFassungAbzug;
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
    let geladen: GvpFassungAbzug | null = options.fassungAbzug ?? null;
    if (!geladen && typeof f.abzug_json === "string" && f.abzug_json.length > 0) {
      geladen = JSON.parse(f.abzug_json) as GvpFassungAbzug;
    }
    if (!geladen && options.conn) {
      geladen = ladeGvpFassungAbzug(options.conn, f.fassung_id);
    }
    if (!geladen) {
      throw new Fachfehler(
        `Abzugsdaten der GVP-Fassung ${f.fassung_id} sind nicht geladen (bitte Datenbankverbindung oder Fassungsabzug übergeben).`,
        500,
        "GVP_FASSUNG_ABZUG_FEHLT",
      );
    }
    snapshot = geladen;
    // P1-6: In Ausgabe 1 („struktur“) keine Freitextfelder aus Nachweisen ausgeben
    nachweise =
      profil === "struktur"
        ? {
            geprueft_am: f.geprueft_am,
            benehmen_am: f.benehmen_am,
            genehmigung_am: f.genehmigung_am,
            aktenzeichen: null,
            bemerkung: null,
          }
        : {
            geprueft_am: f.geprueft_am,
            benehmen_am: f.benehmen_am,
            genehmigung_am: f.genehmigung_am,
            aktenzeichen: f.aktenzeichen,
            bemerkung: f.bemerkung,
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

  const byBereich = new Map<string, GvpFassungAbzug["aufgaben"]>();
  for (const a of snapshot.aufgaben) {
    const b = normalizeBereich(a.gvp_bereich);
    const arr = byBereich.get(b) ?? [];
    arr.push(a);
    byBereich.set(b, arr);
  }

  const bereiche = [...byBereich.entries()]
    .sort((a, b) => bereichSortOrder(a[0]) - bereichSortOrder(b[0]) || a[0].localeCompare(b[0], "de"))
    .map(([bereich, list]) => ({
      bereich,
      zeilen: list
        .sort(
          (a, b) =>
            (a.gvp_sortierung ?? 9999) - (b.gvp_sortierung ?? 9999) ||
            a.bezeichnung.localeCompare(b.bezeichnung, "de"),
        )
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
              aufgabe_id: a.aufgabe_id,
              bezeichnung: a.bezeichnung,
              funktionsart: a.funktionsart,
              aufgabenbeschreibung: a.aufgabenbeschreibung,
              uebergeordnete_bezeichnung: a.uebergeordnete_bezeichnung,
              besetzungsstatus,
              zustaendige: wirksameTraeger.map((t) => ({
                kuerzel: t.kuerzel,
                name: t.name,
                vorname: t.vorname,
                rolle: t.rolle,
                detail: t.detail,
                ...(t.beginnt_am ? { beginnt_am: t.beginnt_am } : {}),
                ...(anrechnungAngezeigt
                  ? { anrechnungsstunden_ch: t.anrechnung_anteil_ch ?? t.anrechnungsstunden_ch }
                  : {}),
              })),
              fundstelle: null,
            };
          }

          // vollfassung
          const bvText = a.besetzungsvorgang
            ? [
                a.besetzungsvorgang.status === "in_ausschreibung" ? "In Ausschreibung" : "Übergabe läuft",
                a.besetzungsvorgang.ausschreibung_am ? `Ausschr. ${a.besetzungsvorgang.ausschreibung_am}` : null,
                a.besetzungsvorgang.besetzt_ab ? `ab ${a.besetzungsvorgang.besetzt_ab}` : null,
                a.besetzungsvorgang.uebergabe_bis ? `Übergabe bis ${a.besetzungsvorgang.uebergabe_bis}` : null,
                a.besetzungsvorgang.notiz,
              ]
                .filter(Boolean)
                .join(" · ")
            : null;

          return {
            aufgabe_id: a.aufgabe_id,
            bezeichnung: a.bezeichnung,
            funktionsart: a.funktionsart,
            aufgabenbeschreibung: a.aufgabenbeschreibung,
            uebergeordnete_bezeichnung: a.uebergeordnete_bezeichnung,
            besetzungsstatus,
            zustaendige: a.traeger.map((t) => ({
              kuerzel: t.kuerzel,
              name: t.name,
              vorname: t.vorname,
              rolle: t.rolle,
              detail: t.detail,
              anrechnungsstunden_ch: t.anrechnung_anteil_ch ?? t.anrechnungsstunden_ch,
              anrechnung_aus: t.anrechnung_aus,
              beginnt_am: t.beginnt_am,
              endet_am: t.endet_am,
              befristet_bis: t.befristet_bis,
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
      anrechnungskontingent_ch: snapshot.toepfe.anrechnungskontingent_ch,
      leitungszeit_ch: snapshot.toepfe.leitungszeit_ch,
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
    schulname: snapshot.schulname,
    halbjahr: snapshot.halbjahr,
    versionsnummer: snapshot.versionsnummer,
    stand: snapshot.stand,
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
  const ausgabeKennung =
    ausgabe.profil === "vollfassung"
      ? "VERTRAULICH – Vollfassung (nicht zur Veröffentlichung)"
      : ausgabe.profil === "kollegium"
        ? "Zuständigkeiten (Kollegium)"
        : "Aufgabenstruktur (ohne Namen)";

  // Metadaten-Kopfzeilen für durchgängige Kennzeichnung von Ausgabe, Fassung, Stand & Vertraulichkeit
  rows.push(["# Ausgabe", ausgabe.titel].map(csvSafeCell).join(";"));
  rows.push(["# Schule / Halbjahr", `${ausgabe.schulname} · ${ausgabe.halbjahr}`].map(csvSafeCell).join(";"));
  rows.push(["# Fassung / Stand", `${ausgabe.versionsnummer} · Stand ${ausgabe.stand}`].map(csvSafeCell).join(";"));
  if (ausgabe.vertraulich_hinweis) {
    rows.push(["# Vertraulichkeit", ausgabe.vertraulich_hinweis].map(csvSafeCell).join(";"));
  }
  if (ausgabe.wasserzeichen) {
    rows.push(["# Hinweis", ausgabe.wasserzeichen].map(csvSafeCell).join(";"));
  }

  if (ausgabe.profil === "struktur") {
    rows.push(
      ["Ausgabe", "Bereich", "Aufgabe", "Funktionsart", "Aufgabenbeschreibung", "Übergeordnet", "Status", "Fundstelle"]
        .map(csvSafeCell)
        .join(";"),
    );
    for (const b of ausgabe.bereiche) {
      for (const z of b.zeilen) {
        rows.push(
          [
            ausgabeKennung,
            b.bereich,
            z.bezeichnung,
            z.funktionsart ?? "",
            z.aufgabenbeschreibung ?? "",
            z.uebergeordnete_bezeichnung ?? "",
            z.besetzungsstatus,
            z.fundstelle ?? "",
          ]
            .map(csvSafeCell)
            .join(";"),
        );
      }
    }
  } else if (ausgabe.profil === "kollegium") {
    const header = [
      "Ausgabe",
      "Bereich",
      "Aufgabe",
      "Funktionsart",
      "Aufgabenbeschreibung",
      "Zuständig",
      ...(ausgabe.anrechnung_angezeigt ? ["Anrechnung (Std.)"] : []),
    ];
    rows.push(header.map(csvSafeCell).join(";"));
    for (const b of ausgabe.bereiche) {
      for (const z of b.zeilen) {
        const zust =
          z.zustaendige.length > 0
            ? z.zustaendige
                .map((t) => `${t.name}${t.vorname ? `, ${t.vorname}` : ""} (${t.kuerzel}, ${t.rolle}${t.detail ? ` – ${t.detail}` : ""})`)
                .join(" | ")
            : z.besetzungsstatus;
        const anrSum = z.zustaendige.reduce((s, t) => s + (t.anrechnungsstunden_ch ?? 0), 0);
        const line = [
          ausgabeKennung,
          b.bereich,
          z.bezeichnung,
          z.funktionsart ?? "",
          z.aufgabenbeschreibung ?? "",
          zust,
          ...(ausgabe.anrechnung_angezeigt ? [anrSum > 0 ? (anrSum / 100).toFixed(2).replace(".", ",") : ""] : []),
        ];
        rows.push(line.map(csvSafeCell).join(";"));
      }
    }
  } else {
    rows.push(
      [
        "Ausgabe",
        "Bereich",
        "Aufgabe",
        "Funktionsart",
        "Aufgabenbeschreibung",
        "Zuständig / Frist",
        "Anrechnung vergeben (Std.)",
        "Anrechnung vorgesehen (Std.)",
        "Topf",
        "Fundstelle",
        "NN / Besetzungsvorgang",
      ]
        .map(csvSafeCell)
        .join(";"),
    );
    for (const b of ausgabe.bereiche) {
      for (const z of b.zeilen) {
        const zust =
          z.zustaendige.length > 0
            ? z.zustaendige
                .map(
                  (t) =>
                    `${t.name} (${t.kuerzel}, ${t.rolle}${t.detail ? `/${t.detail}` : ""}${
                      t.beginnt_am ? `, ab ${t.beginnt_am}` : ""
                    }${t.endet_am ? `, bis ${t.endet_am}` : ""}${
                      t.befristet_bis ? `, befr. ${t.befristet_bis}` : ""
                    }${t.wirksam_am_stichtag === false ? ", nicht am Stichtag" : ""})`,
                )
                .join(" | ")
            : z.besetzungsstatus;
        const anrVerg = z.zustaendige
          .filter((t) => t.wirksam_am_stichtag !== false)
          .reduce((s, t) => s + (t.anrechnungsstunden_ch ?? 0), 0);
        rows.push(
          [
            ausgabeKennung,
            b.bereich,
            z.bezeichnung,
            z.funktionsart ?? "",
            z.aufgabenbeschreibung ?? "",
            zust,
            anrVerg > 0 ? (anrVerg / 100).toFixed(2).replace(".", ",") : "",
            (z.anrechnung_vorgesehen_ch ?? 0) > 0
              ? ((z.anrechnung_vorgesehen_ch ?? 0) / 100).toFixed(2).replace(".", ",")
              : "",
            z.anrechnung_aus ?? "",
            z.fundstelle ?? "",
            z.besetzungsvorgang_text ?? z.nn_rueckfall_text ?? "",
          ]
            .map(csvSafeCell)
            .join(";"),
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
  if (!zielRow) {
    throw new Fachfehler(`Übergeordnete Aufgabe nicht gefunden: ${zielUebergeordnetId}`, 404);
  }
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

export interface AufgabeSpeichernInput {
  aufgabe_id?: string | null;
  plan_id: string;
  benutzer_kennung: string;
  erwartete_version?: number;
  bezeichnung: string;
  art: string;
  funktionsart: string | null;
  gvp_bereich: string | null;
  gvp_sortierung: number | null;
  aufgabenbeschreibung: string | null;
  uebergeordnete_aufgabe_id: string | null;
  ziel_id: string | null;
  fundstelle: string | null;
  besetzung_durch: string | null;
  aktiv: boolean;
  herkunft: string;
  soll_personen: number | null;
  soll_vertretung: number | null;
  anrechnung_vorgesehen_std: number;
  anrechnung_aus: string | null;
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
  if (
    !Number.isFinite(input.anrechnung_vorgesehen_std) ||
    input.anrechnung_vorgesehen_std < 0 ||
    input.anrechnung_vorgesehen_std > 40
  ) {
    throw new Fachfehler("Vorgesehene Anrechnung muss zwischen 0 und 40 Stunden liegen.", 400);
  }
  if (input.soll_personen !== null && (!Number.isInteger(input.soll_personen) || input.soll_personen < 0 || input.soll_personen > 200)) {
    throw new Fachfehler("Soll-Personen muss eine ganze Zahl zwischen 0 und 200 sein.", 400);
  }
  if (input.soll_vertretung !== null && (!Number.isInteger(input.soll_vertretung) || input.soll_vertretung < 0 || input.soll_vertretung > 50)) {
    throw new Fachfehler("Soll-Vertretung muss eine ganze Zahl zwischen 0 und 50 sein.", 400);
  }

  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();
  const anrCh = toCentihours(input.anrechnung_vorgesehen_std);
  const zielAnrechnungAus = anrCh > 0 ? (anrechnungAus ?? "Anrechnungsstunden der Schule") : anrechnungAus;

  return withImmediateTransaction(conn.sqlite, () => {
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, input.plan_id)).all()[0];
    if (!plan) {
      throw new Fachfehler(`Planstand nicht gefunden: ${input.plan_id}`, 404);
    }
    assertPlanNichtAbgeschlossen(plan.art, "Aufgabe speichern");

    if (zielId) {
      const z = conn.db
        .select({ id: schulprogrammziel.ziel_id })
        .from(schulprogrammziel)
        .where(eq(schulprogrammziel.ziel_id, zielId))
        .all()[0];
      if (!z) throw new Fachfehler(`Schulprogrammziel nicht gefunden: ${zielId}`, 404);
    }

    // P2-13: Voraussetzungen vorab auf Existenz prüfen (404 statt 500)
    const uniqueVorausIds = input.voraussetzung_ids !== undefined ? [...new Set(input.voraussetzung_ids)] : undefined;
    if (uniqueVorausIds && uniqueVorausIds.length > 0) {
      const vorhandeneQuals = new Set(
        conn.db.select({ id: qualifikation.qualifikation_id }).from(qualifikation).all().map((q) => q.id),
      );
      for (const qid of uniqueVorausIds) {
        if (!vorhandeneQuals.has(qid)) {
          throw new Fachfehler(`Qualifikation nicht gefunden: ${qid}`, 404);
        }
      }
    }

    let aufgabeId = input.aufgabe_id?.trim() || "";
    let nextVersion = 1;

    if (aufgabeId) {
      const alt = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, aufgabeId)).all()[0];
      if (!alt) throw new Fachfehler(`Aufgabe nicht gefunden: ${aufgabeId}`, 404);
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
      if (alt.version !== input.erwartete_version) {
        throw new Fachfehler(
          `Die Aufgabe „${alt.bezeichnung}“ wurde zwischenzeitlich geändert (Version ${alt.version} statt ${input.erwartete_version}). Bitte neu laden.`,
          409,
          "VERSION_KONFLIKT",
        );
      }
      // P1-3 / N-2: SVWS-geführte Aufgaben gelten planübergreifend – sobald ein gültiger Planstand existiert,
      // dürfen Bezeichnung, Art und Deaktivierung über KEINEN Planstand (auch keinen Planungsstand!) geändert werden.
      if (alt.fuehrende_quelle === "SVWS") {
        const hatGueltigenPlan =
          plan.art === "gültig" ||
          conn.sqlite.prepare(`SELECT 1 FROM planstand WHERE art = 'gültig' LIMIT 1`).get() !== undefined;
        if (hatGueltigenPlan && (bezeichnung !== alt.bezeichnung || art !== alt.art || (alt.aktiv && !input.aktiv))) {
          throw new Fachfehler(
            `„${alt.bezeichnung}“ wird im SVWS geführt (gültiger Planstand aktiv). Bezeichnung, Art und Aktiv-Status können nur im SVWS geändert werden.`,
            409,
            "SVWS_GEFUEHRT_GESPERRT",
          );
        }
      }

      pruefeKeinAufgabenZyklus(conn, aufgabeId, uebergeordneteAufgabeId);
      nextVersion = alt.version + 1;

      conn.db
        .update(aufgabe)
        .set({
          bezeichnung,
          art,
          funktionsart,
          gvp_bereich: gvpBereich,
          gvp_sortierung: input.gvp_sortierung,
          aufgabenbeschreibung,
          uebergeordnete_aufgabe_id: uebergeordneteAufgabeId,
          ziel_id: zielId,
          fundstelle,
          besetzung_durch: besetzungDurch,
          aktiv: input.aktiv,
          version: nextVersion,
          stand,
        })
        .where(eq(aufgabe.aufgabe_id, aufgabeId))
        .run();

      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: input.benutzer_kennung,
          tabelle: "aufgabe",
          datensatz_id: aufgabeId,
          aktion: alt.aktiv && !input.aktiv ? "aufgabe_deaktiviert" : "aufgabe_aktualisiert",
          alt_wert_json: JSON.stringify({
            bezeichnung: alt.bezeichnung,
            gvp_bereich: alt.gvp_bereich,
            aktiv: alt.aktiv,
            version: alt.version,
          }),
          neu_wert_json: JSON.stringify({
            bezeichnung,
            gvp_bereich: gvpBereich,
            aktiv: input.aktiv,
            version: nextVersion,
          }),
        })
        .run();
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
          aufgabe_id: aufgabeId,
          bezeichnung,
          art,
          funktionsart,
          gvp_bereich: gvpBereich,
          gvp_sortierung: sortierung,
          aufgabenbeschreibung,
          uebergeordnete_aufgabe_id: uebergeordneteAufgabeId,
          fach_id: null,
          stufe: null,
          ziel_id: zielId,
          fundstelle,
          besetzung_durch: besetzungDurch ?? "Schulleitung",
          fuehrende_quelle: "Werkzeug",
          aktiv: input.aktiv,
          version: 1,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();

      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: input.benutzer_kennung,
          tabelle: "aufgabe",
          datensatz_id: aufgabeId,
          aktion: "aufgabe_erstellt",
          alt_wert_json: null,
          neu_wert_json: JSON.stringify({ bezeichnung, art, gvp_bereich: gvpBereich, herkunft }),
        })
        .run();
    }

    // Bedarf im gewählten Planstand anlegen/aktualisieren
    const altBedarf = conn.db
      .select()
      .from(bedarf)
      .where(and(eq(bedarf.aufgabe_id, aufgabeId), eq(bedarf.plan_id, input.plan_id)))
      .all()[0];
    if (altBedarf) {
      conn.db
        .update(bedarf)
        .set({
          soll_personen: input.soll_personen,
          soll_vertretung: input.soll_vertretung,
          anrechnung_vorgesehen_ch: anrCh,
          anrechnung_aus: zielAnrechnungAus,
          herkunft,
          version: altBedarf.version + 1,
          stand,
        })
        .where(and(eq(bedarf.aufgabe_id, aufgabeId), eq(bedarf.plan_id, input.plan_id)))
        .run();
    } else {
      conn.db
        .insert(bedarf)
        .values({
          aufgabe_id: aufgabeId,
          plan_id: input.plan_id,
          soll_stunden_ch: 0,
          soll_personen: input.soll_personen,
          soll_vertretung: input.soll_vertretung,
          anrechnung_vorgesehen_ch: anrCh,
          anrechnung_aus: zielAnrechnungAus,
          herkunft,
          sicherheit: "feststehend",
          zeilenart: "geplant",
          version: 1,
          erfasst_quelle: "Schulleitung",
          stand,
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
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, params.plan_id)).all()[0];
    if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
    assertPlanNichtAbgeschlossen(plan.art, params.aktiv ? "Aufgabe reaktivieren" : "Aufgabe deaktivieren");

    const alt = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, params.aufgabe_id)).all()[0];
    if (!alt || alt.art === "Unterricht") {
      throw new Fachfehler(`Aufgabe nicht gefunden: ${params.aufgabe_id}`, 404);
    }
    if (alt.version !== params.erwartete_version) {
      throw new Fachfehler(
        `Die Aufgabe „${alt.bezeichnung}“ wurde zwischenzeitlich geändert (Version ${alt.version} statt ${params.erwartete_version}). Bitte neu laden.`,
        409,
        "VERSION_KONFLIKT",
      );
    }
    // N-2: Planübergreifende SVWS-Sperre (aufgabe.aktiv gilt für alle Pläne inkl. des gültigen Plans!)
    if (alt.fuehrende_quelle === "SVWS" && !params.aktiv) {
      const hatGueltigenPlan =
        plan.art === "gültig" ||
        conn.sqlite.prepare(`SELECT 1 FROM planstand WHERE art = 'gültig' LIMIT 1`).get() !== undefined;
      if (hatGueltigenPlan) {
        throw new Fachfehler(
          `„${alt.bezeichnung}“ wird im SVWS geführt (gültiger Planstand aktiv) und kann hier nicht deaktiviert werden.`,
          409,
          "SVWS_GEFUEHRT_GESPERRT",
        );
      }
    }

    const nextVersion = alt.version + 1;
    conn.db
      .update(aufgabe)
      .set({ aktiv: params.aktiv, version: nextVersion, stand })
      .where(eq(aufgabe.aufgabe_id, params.aufgabe_id))
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "aufgabe",
        datensatz_id: params.aufgabe_id,
        aktion: params.aktiv ? "aufgabe_reaktiviert" : "aufgabe_deaktiviert",
        alt_wert_json: JSON.stringify({ aktiv: alt.aktiv, version: alt.version }),
        neu_wert_json: JSON.stringify({ aktiv: params.aktiv, version: nextVersion }),
      })
      .run();

    return { aufgabe_id: params.aufgabe_id, aktiv: params.aktiv, version: nextVersion };
  });
}

/** Verschiebt eine Aufgabe in der GVP-Sortierreihenfolge innerhalb ihres Bereichs nach oben oder unten. */
export function verschiebeAufgabeSortierung(
  conn: FachwerkConnection,
  params: { aufgabe_id: string; richtung: "hoch" | "runter"; benutzer_kennung: string; plan_id?: string },
): { ok: boolean } {
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();
  return withImmediateTransaction(conn.sqlite, () => {
    if (params.plan_id) {
      const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, params.plan_id)).all()[0];
      if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
      assertPlanNichtAbgeschlossen(plan.art, "GVP-Sortierung ändern");
    }
    const cur = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, params.aufgabe_id)).all()[0];
    if (!cur || cur.art === "Unterricht") {
      throw new Fachfehler(`Aufgabe nicht gefunden: ${params.aufgabe_id}`, 404);
    }
    const geschwister = conn.db
      .select()
      .from(aufgabe)
      .all()
      .filter((a) => a.art !== "Unterricht" && a.aktiv && (a.gvp_bereich ?? "") === (cur.gvp_bereich ?? ""))
      .sort(
        (a, b) =>
          (a.gvp_sortierung ?? 9999) - (b.gvp_sortierung ?? 9999) ||
          a.bezeichnung.localeCompare(b.bezeichnung, "de"),
      );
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

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "aufgabe",
        datensatz_id: params.aufgabe_id,
        aktion: "gvp_sortierung_geaendert",
        alt_wert_json: JSON.stringify({ index: idx }),
        neu_wert_json: JSON.stringify({ index: swapIdx }),
      })
      .run();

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

  if (beginntAm && !istGueltigesIsoDatum(beginntAm)) {
    throw new Fachfehler(`Ungültiges Beginn-Datum: „${beginntAm}“.`, 400);
  }
  if (endetAm && !istGueltigesIsoDatum(endetAm)) {
    throw new Fachfehler(`Ungültiges End-Datum: „${endetAm}“.`, 400);
  }
  if (beginntAm && endetAm && beginntAm > endetAm) {
    throw new Fachfehler("Beginn-Datum darf nicht nach dem End-Datum liegen.", 400);
  }
  if (!Number.isFinite(params.anrechnungsstunden_std) || params.anrechnungsstunden_std < 0 || params.anrechnungsstunden_std > 40) {
    throw new Fachfehler("Anrechnungsstunden müssen zwischen 0 und 40 liegen.", 400);
  }
  pruefeKatalogWert(anrechnungAus, ERLAUBTE_ANRECHNUNG_TOEPFE, "Anrechnungstopf");

  const rolle = params.rolle.trim() || "Leitung";
  const detail = (params.detail ?? "").trim();
  const anrCh = toCentihours(params.anrechnungsstunden_std);
  const zielAnrechnungAus = anrCh > 0 ? (anrechnungAus ?? "Anrechnungsstunden der Schule") : null;
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, params.plan_id)).all()[0];
    if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
    assertPlanNichtAbgeschlossen(plan.art, "Aufgaben-Einsatz speichern");

    // P2-13: Person vorab prüfen (404 statt 500 Foreign-Key-Fehler)
    const zielPerson = conn.db
      .select({ id: person.person_id })
      .from(person)
      .where(eq(person.person_id, params.person_id))
      .all()[0];
    if (!zielPerson) {
      throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
    }

    const eid = params.einsatz_id?.trim() || "";
    if (eid) {
      const alt = conn.db.select().from(einsatz).where(eq(einsatz.einsatz_id, eid)).all()[0];
      if (!alt) throw new Fachfehler(`Einsatz nicht gefunden: ${eid}`, 404);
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
      const altAufg = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, alt.aufgabe_id)).all()[0];
      if (!altAufg || altAufg.art === "Unterricht") {
        throw new Fachfehler(`Aufgabe nicht gefunden: ${alt.aufgabe_id}`, 404);
      }
      if (plan.art === "gültig" && altAufg.fuehrende_quelle === "SVWS") {
        throw new Fachfehler(
          `„${altAufg.bezeichnung}“ wird im gültigen Planstand im SVWS geführt. Bitte dort ändern oder im Planungsstand bearbeiten.`,
          409,
          "SVWS_GEFUEHRT_GESPERRT",
        );
      }

      // P2-13: Eindeutigkeit auch bei Update vorab prüfen (409 statt 500)
      const dupUpdate = conn.db
        .select({ id: einsatz.einsatz_id })
        .from(einsatz)
        .where(
          and(
            ne(einsatz.einsatz_id, eid),
            eq(einsatz.person_id, params.person_id),
            eq(einsatz.aufgabe_id, alt.aufgabe_id),
            eq(einsatz.plan_id, params.plan_id),
            eq(einsatz.rolle, rolle),
            eq(einsatz.detail, detail),
          ),
        )
        .all()[0];
      if (dupUpdate) {
        throw new Fachfehler(
          "Diese Person trägt die Aufgabe in derselben Rolle und mit demselben Detail bereits in diesem Planstand.",
          409,
          "EINSATZ_DUPLIKAT",
        );
      }

      conn.db
        .update(einsatz)
        .set({
          person_id: params.person_id,
          rolle,
          detail,
          anrechnungsstunden_ch: anrCh,
          anrechnung_aus: zielAnrechnungAus,
          beginnt_am: beginntAm,
          endet_am: endetAm,
          stand,
        })
        .where(eq(einsatz.einsatz_id, eid))
        .run();

      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: params.benutzer_kennung,
          tabelle: "einsatz",
          datensatz_id: eid,
          aktion: "einsatz_aktualisiert",
          alt_wert_json: JSON.stringify({ person_id: alt.person_id, rolle: alt.rolle, anrechnungsstunden_ch: alt.anrechnungsstunden_ch }),
          neu_wert_json: JSON.stringify({ person_id: params.person_id, rolle, anrechnungsstunden_ch: anrCh }),
        })
        .run();
      return { einsatz_id: eid };
    }

    const aufg = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, params.aufgabe_id)).all()[0];
    if (!aufg || aufg.art === "Unterricht") {
      throw new Fachfehler(`Aufgabe nicht gefunden: ${params.aufgabe_id}`, 404);
    }
    if (!aufg.aktiv) {
      throw new Fachfehler(`Die Aufgabe „${aufg.bezeichnung}“ ist deaktiviert und kann nicht neu besetzt werden.`, 409, "AUFGABE_INAKTIV");
    }
    if (plan.art === "gültig" && aufg.fuehrende_quelle === "SVWS") {
      throw new Fachfehler(
        `„${aufg.bezeichnung}“ wird im gültigen Planstand im SVWS geführt. Bitte dort ändern oder im Planungsstand bearbeiten.`,
        409,
        "SVWS_GEFUEHRT_GESPERRT",
      );
    }

    const newEid = newId("EIN");
    // Eindeutigkeit prüfen (ux_einsatz_fachlich)
    const dup = conn.db
      .select({ id: einsatz.einsatz_id })
      .from(einsatz)
      .where(
        and(
          eq(einsatz.person_id, params.person_id),
          eq(einsatz.aufgabe_id, params.aufgabe_id),
          eq(einsatz.plan_id, params.plan_id),
          eq(einsatz.rolle, rolle),
          eq(einsatz.detail, detail),
        ),
      )
      .all()[0];
    if (dup) {
      throw new Fachfehler(
        "Diese Person trägt die Aufgabe in derselben Rolle und mit demselben Detail bereits in diesem Planstand.",
        409,
        "EINSATZ_DUPLIKAT",
      );
    }

    conn.db
      .insert(einsatz)
      .values({
        einsatz_id: newEid,
        person_id: params.person_id,
        aufgabe_id: params.aufgabe_id,
        plan_id: params.plan_id,
        unterrichtsstunden_ch: 0,
        doppelbesetzung_ch: 0,
        anrechnungsstunden_ch: anrCh,
        anrechnung_aus: zielAnrechnungAus,
        rolle,
        detail,
        beginnt_am: beginntAm,
        endet_am: endetAm,
        zeilenart: "geplant",
        erfasst_quelle: "Schulleitung",
        stand,
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "einsatz",
        datensatz_id: newEid,
        aktion: "einsatz_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({
          aufgabe_id: params.aufgabe_id,
          person_id: params.person_id,
          rolle,
          detail,
          anrechnungsstunden_ch: anrCh,
        }),
      })
      .run();

    return { einsatz_id: newEid };
  });
}

/** Entfernt einen Werkzeug-geführten Aufgaben-Einsatz. */
export function entferneAufgabeEinsatz(
  conn: FachwerkConnection,
  params: { einsatz_id: string; benutzer_kennung: string },
): { ok: boolean } {
  const jetzt = new Date().toISOString();
  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db.select().from(einsatz).where(eq(einsatz.einsatz_id, params.einsatz_id)).all()[0];
    if (!alt) throw new Fachfehler(`Einsatz nicht gefunden: ${params.einsatz_id}`, 404);
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, alt.plan_id)).all()[0];
    if (plan) assertPlanNichtAbgeschlossen(plan.art, "Aufgaben-Einsatz entfernen");
    const aufg = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, alt.aufgabe_id)).all()[0];
    if (plan?.art === "gültig" && aufg?.fuehrende_quelle === "SVWS") {
      throw new Fachfehler(
        `„${aufg.bezeichnung}“ wird im gültigen Planstand im SVWS geführt und kann hier nicht gelöscht werden.`,
        409,
        "SVWS_GEFUEHRT_GESPERRT",
      );
    }

    conn.db.delete(einsatz).where(eq(einsatz.einsatz_id, params.einsatz_id)).run();
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "einsatz",
        datensatz_id: params.einsatz_id,
        aktion: "einsatz_entfernt",
        alt_wert_json: JSON.stringify({
          aufgabe_id: alt.aufgabe_id,
          person_id: alt.person_id,
          rolle: alt.rolle,
          anrechnungsstunden_ch: alt.anrechnungsstunden_ch,
        }),
        neu_wert_json: null,
      })
      .run();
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
  if (!istGueltigesIsoDatum(params.ab_datum)) {
    throw new Fachfehler(`Ungültiges Wechseldatum: „${params.ab_datum}“.`, 400);
  }
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db.select().from(einsatz).where(eq(einsatz.einsatz_id, params.einsatz_id)).all()[0];
    if (!alt) throw new Fachfehler(`Einsatz nicht gefunden: ${params.einsatz_id}`, 404);
    if (alt.person_id === params.nachfolge_person_id) {
      throw new Fachfehler("Nachfolgeperson muss sich von der bisherigen Person unterscheiden.", 400);
    }

    const nachfolger = conn.db
      .select({ id: person.person_id })
      .from(person)
      .where(eq(person.person_id, params.nachfolge_person_id))
      .all()[0];
    if (!nachfolger) {
      throw new Fachfehler(`Nachfolgeperson nicht gefunden: ${params.nachfolge_person_id}`, 404);
    }

    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, alt.plan_id)).all()[0];
    if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${alt.plan_id}`, 404);
    assertPlanNichtAbgeschlossen(plan.art, "Unterjähriger Aufgabenwechsel");

    const aufg = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, alt.aufgabe_id)).all()[0];
    if (!aufg || aufg.art === "Unterricht") {
      throw new Fachfehler(`Aufgabe nicht gefunden: ${alt.aufgabe_id}`, 404);
    }
    if (plan.art === "gültig" && aufg.fuehrende_quelle === "SVWS") {
      throw new Fachfehler("SVWS-geführte Aufgaben im gültigen Plan bitte im SVWS umbesetzen.", 409, "SVWS_GEFUEHRT_GESPERRT");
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
    const imPartnerPlan =
      partner !== null &&
      partner.gilt_ab > plan.gilt_bis &&
      params.ab_datum >= partner.gilt_ab &&
      params.ab_datum <= partner.gilt_bis;

    if (!imAktuellenPlan && !imPartnerPlan) {
      const bereichText = partner && partner.gilt_ab > plan.gilt_bis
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
      if (partner.art === "gültig" && aufg.fuehrende_quelle === "SVWS") {
        throw new Fachfehler(
          "SVWS-geführte Aufgaben im gültigen Partner-Halbjahr bitte im SVWS umbesetzen.",
          409,
          "SVWS_GEFUEHRT_GESPERRT",
        );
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
    const dup = conn.db
      .select({ id: einsatz.einsatz_id })
      .from(einsatz)
      .where(
        and(
          eq(einsatz.person_id, params.nachfolge_person_id),
          eq(einsatz.aufgabe_id, alt.aufgabe_id),
          eq(einsatz.plan_id, zielPlanId),
          eq(einsatz.rolle, alt.rolle),
          eq(einsatz.detail, alt.detail),
        ),
      )
      .all()[0];
    if (dup) {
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
        einsatz_id: neuerId,
        person_id: params.nachfolge_person_id,
        aufgabe_id: alt.aufgabe_id,
        plan_id: zielPlanId,
        unterrichtsstunden_ch: 0,
        doppelbesetzung_ch: 0,
        anrechnungsstunden_ch: alt.anrechnungsstunden_ch,
        anrechnung_aus: alt.anrechnung_aus,
        rolle: alt.rolle,
        detail: alt.detail,
        beginnt_am: params.ab_datum,
        endet_am: alt.endet_am,
        zeilenart: "geplant",
        erfasst_quelle: "Schulleitung",
        stand,
      })
      .run();

    // P1-4: Partner-Halbjahr konsistent nachziehen
    let partnerNachgezogen = false;
    if (
      partner &&
      partner.gilt_ab > plan.gilt_bis &&
      partner.art !== "abgeschlossen" &&
      partner.art !== "Variante" &&
      !(partner.art === "gültig" && aufg.fuehrende_quelle === "SVWS")
    ) {
      const partnerAlt = conn.db
        .select()
        .from(einsatz)
        .where(
          and(
            eq(einsatz.plan_id, partner.plan_id),
            eq(einsatz.aufgabe_id, alt.aufgabe_id),
            eq(einsatz.person_id, alt.person_id),
            eq(einsatz.rolle, alt.rolle),
            eq(einsatz.detail, alt.detail),
          ),
        )
        .all()[0];

      if (imPartnerPlan) {
        // Wechsel direkt ins 2. HJ: ggf. übernommene Vorgängerzeile im 2. HJ bereinigen
        if (partnerAlt) {
          if (params.ab_datum <= (partnerAlt.beginnt_am ?? partner.gilt_ab)) {
            conn.db.delete(einsatz).where(eq(einsatz.einsatz_id, partnerAlt.einsatz_id)).run();
          } else {
            conn.db
              .update(einsatz)
              .set({ endet_am: vortag, stand })
              .where(eq(einsatz.einsatz_id, partnerAlt.einsatz_id))
              .run();
          }
          partnerNachgezogen = true;
        }
      } else if (partnerAlt) {
        // Wechsel im 1. HJ: falls Vorgänger auch im 2. HJ steht und Nachfolger dort noch nicht existiert -> im 2. HJ auf Nachfolger umstellen
        const partnerNeuExistiert = conn.db
          .select({ id: einsatz.einsatz_id })
          .from(einsatz)
          .where(
            and(
              eq(einsatz.plan_id, partner.plan_id),
              eq(einsatz.aufgabe_id, alt.aufgabe_id),
              eq(einsatz.person_id, params.nachfolge_person_id),
              eq(einsatz.rolle, alt.rolle),
              eq(einsatz.detail, alt.detail),
            ),
          )
          .all()[0];
        if (!partnerNeuExistiert) {
          conn.db
            .update(einsatz)
            .set({ person_id: params.nachfolge_person_id, stand })
            .where(eq(einsatz.einsatz_id, partnerAlt.einsatz_id))
            .run();
          partnerNachgezogen = true;
        }
      }
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "einsatz",
        datensatz_id: neuerId,
        aktion: "aufgabe_wechsel_ab_datum",
        alt_wert_json: JSON.stringify({ einsatz_id: alt.einsatz_id, person_id: alt.person_id, endet_am: neuesAltEnde }),
        neu_wert_json: JSON.stringify({
          einsatz_id: neuerId,
          plan_id: zielPlanId,
          person_id: params.nachfolge_person_id,
          beginnt_am: params.ab_datum,
          partner_nachgezogen: partnerNachgezogen,
        }),
      })
      .run();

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
  for (const [label, d] of [
    ["Ausschreibungsdatum", ausschreibungAm],
    ["Besetzt-ab-Datum", besetztAb],
    ["Übergabe-bis-Datum", uebergabeBis],
  ] as const) {
    if (d && !istGueltigesIsoDatum(d)) {
      throw new Fachfehler(`Ungültiges ${label}: „${d}“.`, 400);
    }
  }
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, params.plan_id)).all()[0];
    if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
    assertPlanNichtAbgeschlossen(plan.art, "Besetzungsvorgang");

    const aufg = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, params.aufgabe_id)).all()[0];
    if (!aufg || aufg.art === "Unterricht") {
      throw new Fachfehler(`Aufgabe nicht gefunden: ${params.aufgabe_id}`, 404);
    }

    const alt = conn.db
      .select()
      .from(besetzungsvorgang)
      .where(and(eq(besetzungsvorgang.aufgabe_id, params.aufgabe_id), eq(besetzungsvorgang.plan_id, params.plan_id)))
      .all()[0];

    if (params.status === "entfernen") {
      if (alt) {
        conn.db.delete(besetzungsvorgang).where(eq(besetzungsvorgang.vorgang_id, alt.vorgang_id)).run();
        conn.db
          .insert(aenderungsprotokoll)
          .values({
            log_id: newId("LOG"),
            zeitpunkt: jetzt,
            benutzer_kennung: params.benutzer_kennung,
            tabelle: "besetzungsvorgang",
            datensatz_id: alt.vorgang_id,
            aktion: "besetzungsvorgang_entfernt",
            alt_wert_json: JSON.stringify({ status: alt.status, aufgabe_id: params.aufgabe_id }),
            neu_wert_json: null,
          })
          .run();
      }
      return { ok: true };
    }

    const vid = alt?.vorgang_id ?? newId("BV");
    if (alt) {
      conn.db
        .update(besetzungsvorgang)
        .set({
          status: params.status,
          ausschreibung_am: ausschreibungAm,
          besetzt_ab: besetztAb,
          uebergabe_bis: uebergabeBis,
          notiz: params.notiz?.trim() || null,
          stand,
        })
        .where(eq(besetzungsvorgang.vorgang_id, vid))
        .run();
    } else {
      conn.db
        .insert(besetzungsvorgang)
        .values({
          vorgang_id: vid,
          aufgabe_id: params.aufgabe_id,
          plan_id: params.plan_id,
          status: params.status,
          ausschreibung_am: ausschreibungAm,
          besetzt_ab: besetztAb,
          uebergabe_bis: uebergabeBis,
          notiz: params.notiz?.trim() || null,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "besetzungsvorgang",
        datensatz_id: vid,
        aktion: alt ? "besetzungsvorgang_aktualisiert" : "besetzungsvorgang_erstellt",
        alt_wert_json: alt ? JSON.stringify({ status: alt.status }) : null,
        neu_wert_json: JSON.stringify({ status: params.status, aufgabe_id: params.aufgabe_id }),
      })
      .run();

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
  if (beschlossenAm && !istGueltigesIsoDatum(beschlossenAm)) {
    throw new Fachfehler(`Ungültiges Beschlussdatum: „${beschlossenAm}“.`, 400);
  }
  if (gueltigBis && !istGueltigesIsoDatum(gueltigBis)) {
    throw new Fachfehler(`Ungültiges Laufzeitende: „${gueltigBis}“.`, 400);
  }
  if (beschlossenAm && gueltigBis && beschlossenAm > gueltigBis) {
    throw new Fachfehler("Beschlussdatum darf nicht nach dem Laufzeitende liegen.", 400);
  }

  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const zid = params.ziel_id?.trim() || newId("Z_SP");
    const alt = conn.db.select().from(schulprogrammziel).where(eq(schulprogrammziel.ziel_id, zid)).all()[0];
    if (alt) {
      conn.db
        .update(schulprogrammziel)
        .set({ bezeichnung, beschlossen_am: beschlossenAm, gueltig_bis: gueltigBis, stand })
        .where(eq(schulprogrammziel.ziel_id, zid))
        .run();
    } else {
      conn.db
        .insert(schulprogrammziel)
        .values({
          ziel_id: zid,
          bezeichnung,
          beschlossen_am: beschlossenAm,
          gueltig_bis: gueltigBis,
          erfasst_quelle: "Schulkonferenz",
          stand,
        })
        .run();
    }
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "schulprogrammziel",
        datensatz_id: zid,
        aktion: alt ? "schulprogrammziel_aktualisiert" : "schulprogrammziel_erstellt",
        alt_wert_json: alt ? JSON.stringify({ bezeichnung: alt.bezeichnung }) : null,
        neu_wert_json: JSON.stringify({ bezeichnung, gueltig_bis: gueltigBis }),
      })
      .run();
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
  if (
    !Number.isFinite(params.anrechnungskontingent_std) ||
    params.anrechnungskontingent_std < 0 ||
    params.anrechnungskontingent_std > 500 ||
    !Number.isFinite(params.leitungszeit_std) ||
    params.leitungszeit_std < 0 ||
    params.leitungszeit_std > 500
  ) {
    throw new Fachfehler("Kontingent und Leitungszeit müssen zwischen 0 und 500 Stunden liegen.", 400);
  }
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);
  const anrCh = toCentihours(params.anrechnungskontingent_std);
  const lzCh = toCentihours(params.leitungszeit_std);

  return withImmediateTransaction(conn.sqlite, () => {
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, params.plan_id)).all()[0];
    if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
    assertPlanNichtAbgeschlossen(plan.art, "Anrechnungstöpfe ändern");

    conn.db
      .update(planstand)
      .set({ anrechnungskontingent_ch: anrCh, leitungszeit_ch: lzCh, stand })
      .where(eq(planstand.plan_id, params.plan_id))
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: params.plan_id,
        aktion: "anrechnungstoepfe_aktualisiert",
        alt_wert_json: JSON.stringify({
          anrechnungskontingent_ch: plan.anrechnungskontingent_ch,
          leitungszeit_ch: plan.leitungszeit_ch,
        }),
        neu_wert_json: JSON.stringify({ anrechnungskontingent_ch: anrCh, leitungszeit_ch: lzCh }),
      })
      .run();
    return { ok: true };
  });
}

/** Legt mit einem Klick eine Aufgabe aus der rechtlichen Prüfliste (Abschnitt 7.7) an. */
export function erstelleAufgabeAusPruefliste(
  conn: FachwerkConnection,
  params: { plan_id: string; schluessel: string; benutzer_kennung: string },
): { aufgabe_id: string } {
  const eintrag = RECHTLICHE_PRUEFLISTE.find((e) => e.schluessel === params.schluessel);
  if (!eintrag) {
    throw new Fachfehler(`Unbekannter Prüflisten-Schlüssel: ${params.schluessel}`, 404);
  }
  // P2-7 / P2-e: Prüfen, ob bereits eine passende aktive Aufgabe existiert (nur Bezeichnung & Fundstelle, nicht Beschreibungstext!)
  const vorhandene = conn.db
    .select()
    .from(aufgabe)
    .all()
    .filter((a) => a.art !== "Unterricht" && a.aktiv);
  const bereitsVorhanden = vorhandene.find((a) => {
    const hay = `${a.bezeichnung} ${a.fundstelle ?? ""}`.toLowerCase();
    return eintrag.suchmuster.some((m) => hay.includes(m.toLowerCase()));
  });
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
    bezeichnung: eintrag.bezeichnung,
    art: eintrag.art,
    funktionsart: eintrag.funktionsart,
    gvp_bereich: eintrag.gvp_bereich,
    gvp_sortierung: null,
    aufgabenbeschreibung: eintrag.qualifikation_entlastung_frist,
    uebergeordnete_aufgabe_id: null,
    ziel_id: null,
    fundstelle: eintrag.fundstelle,
    besetzung_durch: eintrag.besetzung_durch,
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

  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, params.plan_id)).all()[0];
    if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
    assertPlanNichtAbgeschlossen(plan.art, "GVP-Tabellen-Einfügen");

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
        if (plan.art === "gültig" && existing.fuehrende_quelle === "SVWS") {
          throw new Fachfehler(
            `Zeile ${z.zeilennummer}: „${existing.bezeichnung}“ wird im gültigen Planstand im SVWS geführt und ist gesperrt.`,
            409,
            "SVWS_GEFUEHRT_GESPERRT",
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
            aufgabe_id: aid,
            plan_id: params.plan_id,
            soll_stunden_ch: 0,
            soll_personen: 1,
            soll_vertretung: 0,
            anrechnung_vorgesehen_ch: toCentihours(z.anrechnung_std),
            anrechnung_aus: z.anrechnung_std > 0 ? (z.topf ?? "Anrechnungsstunden der Schule") : null,
            herkunft: z.herkunft,
            sicherheit: "feststehend",
            zeilenart: "geplant",
            version: 1,
            erfasst_quelle: "Tabellen-Einfügen",
            stand,
          })
          .onConflictDoNothing()
          .run();
        existing = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, aid)).all()[0]!;
        aufgabeByName.set(key, existing);
        aufgabenAngelegt += 1;
      }

      if (z.kuerzel && z.kuerzel !== "NN" && z.kuerzel !== "N.N.") {
        const pid = personByKrz.get(z.kuerzel);
        if (!pid) {
          warnungen.push(`Zeile ${z.zeilennummer}: Kürzel „${z.kuerzel}“ nicht gefunden – Aufgabe ohne Träger angelegt.`);
          continue;
        }
        const dup = conn.db
          .select({ id: einsatz.einsatz_id })
          .from(einsatz)
          .where(
            and(
              eq(einsatz.person_id, pid),
              eq(einsatz.aufgabe_id, existing.aufgabe_id),
              eq(einsatz.plan_id, params.plan_id),
              eq(einsatz.rolle, z.rolle),
              eq(einsatz.detail, ""),
            ),
          )
          .all()[0];
        if (!dup) {
          conn.db
            .insert(einsatz)
            .values({
              einsatz_id: newId("EIN"),
              person_id: pid,
              aufgabe_id: existing.aufgabe_id,
              plan_id: params.plan_id,
              unterrichtsstunden_ch: 0,
              doppelbesetzung_ch: 0,
              anrechnungsstunden_ch: toCentihours(z.anrechnung_std),
              anrechnung_aus: z.anrechnung_std > 0 ? (z.topf ?? "Anrechnungsstunden der Schule") : null,
              rolle: z.rolle,
              detail: "",
              zeilenart: "geplant",
              erfasst_quelle: "Tabellen-Einfügen",
              stand,
            })
            .run();
          einsaetzeAngelegt += 1;
        }
      }
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "aufgabe",
        datensatz_id: params.plan_id,
        aktion: "gvp_tabelle_eingefuegt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ aufgaben_angelegt: aufgabenAngelegt, einsaetze_angelegt: einsaetzeAngelegt }),
      })
      .run();

    return { aufgaben_angelegt: aufgabenAngelegt, einsaetze_angelegt: einsaetzeAngelegt, warnungen };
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
  if (!plan) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
  if (plan.art === "Variante") {
    throw new Fachfehler("GVP-Fassungen werden nur auf dem Hauptplan festgehalten, nicht in einer Variante.", 400);
  }

  // P1-10: Doppelte Versionsnummer VOR dem Backup abweisen (409)
  const dupVersion = conn.db
    .select({ id: gvp_fassung.fassung_id })
    .from(gvp_fassung)
    .where(and(eq(gvp_fassung.plan_id, params.plan_id), eq(gvp_fassung.versionsnummer, version)))
    .all()[0];
  if (dupVersion) {
    throw new Fachfehler(
      `Die GVP-Fassung „${version}“ existiert für Planstand ${params.plan_id} bereits. Bitte eine neue Versionsnummer vergeben.`,
      409,
      "GVP_VERSION_DOPPELT",
    );
  }

  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();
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
    const dupInTx = conn.db
      .select({ id: gvp_fassung.fassung_id })
      .from(gvp_fassung)
      .where(and(eq(gvp_fassung.plan_id, params.plan_id), eq(gvp_fassung.versionsnummer, version)))
      .all()[0];
    if (dupInTx) {
      throw new Fachfehler(
        `Die GVP-Fassung „${version}“ existiert für Planstand ${params.plan_id} bereits.`,
        409,
        "GVP_VERSION_DOPPELT",
      );
    }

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

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "gvp_fassung",
        datensatz_id: fassungId,
        aktion: "gvp_fassung_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ plan_id: params.plan_id, versionsnummer: version }),
      })
      .run();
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
  for (const [label, d] of [
    ["Prüfdatum", geprueftAm],
    ["Benehmensdatum", benehmenAm],
    ["Genehmigungsdatum", genehmigungAm],
  ] as const) {
    if (d && !istGueltigesIsoDatum(d)) {
      throw new Fachfehler(`Ungültiges ${label}: „${d}“.`, 400);
    }
  }
  const jetzt = new Date().toISOString();

  return withImmediateTransaction(conn.sqlite, () => {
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
    if (!alt) throw new Fachfehler(`GVP-Fassung nicht gefunden: ${params.fassung_id}`, 404);

    const neuAktenzeichen = params.aktenzeichen?.trim() || null;
    const neuBemerkung = params.bemerkung?.trim() || null;

    conn.db
      .update(gvp_fassung)
      .set({
        geprueft_am: geprueftAm,
        benehmen_am: benehmenAm,
        genehmigung_am: genehmigungAm,
        aktenzeichen: neuAktenzeichen,
        bemerkung: neuBemerkung,
      })
      .where(eq(gvp_fassung.fassung_id, params.fassung_id))
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "gvp_fassung",
        datensatz_id: params.fassung_id,
        aktion: "gvp_fassung_nachweise_aktualisiert",
        alt_wert_json: JSON.stringify({
          geprueft_am: alt.geprueft_am,
          benehmen_am: alt.benehmen_am,
          genehmigung_am: alt.genehmigung_am,
          aktenzeichen: alt.aktenzeichen,
          bemerkung: alt.bemerkung,
        }),
        neu_wert_json: JSON.stringify({
          geprueft_am: geprueftAm,
          benehmen_am: benehmenAm,
          genehmigung_am: genehmigungAm,
          aktenzeichen: neuAktenzeichen,
          bemerkung: neuBemerkung,
        }),
      })
      .run();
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
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();
  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db.select().from(schule_einstellung).limit(1).all()[0];
    const nextGvpAnr = params.gvp_anrechnung_kollegium ?? alt?.gvp_anrechnung_kollegium ?? false;
    const nextSelbst = params.selbstauskunft_aktiv ?? alt?.selbstauskunft_aktiv ?? false;
    const nextProbe = params.probezeit_hinweis ?? alt?.probezeit_hinweis ?? false;
    const nextGebAbg = params.geburtsdatum_abgang ?? alt?.geburtsdatum_abgang ?? false;
    const nextName = params.schulname?.trim() || alt?.schulname || "Muster-Schule";

    if (alt) {
      conn.db
        .update(schule_einstellung)
        .set({
          gvp_anrechnung_kollegium: nextGvpAnr,
          selbstauskunft_aktiv: nextSelbst,
          probezeit_hinweis: nextProbe,
          geburtsdatum_abgang: nextGebAbg,
          schulname: nextName,
          stand,
        })
        .where(eq(schule_einstellung.id, alt.id))
        .run();
    } else {
      conn.db
        .insert(schule_einstellung)
        .values({
          id: 1,
          schulname: nextName,
          gvp_anrechnung_kollegium: nextGvpAnr,
          selbstauskunft_aktiv: nextSelbst,
          probezeit_hinweis: nextProbe,
          geburtsdatum_abgang: nextGebAbg,
          uebungsdaten_aktiv: false,
          stand,
        })
        .run();
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "schule_einstellung",
        datensatz_id: "1",
        aktion: "schule_einstellung_aktualisiert",
        alt_wert_json: JSON.stringify({
          gvp_anrechnung_kollegium: alt?.gvp_anrechnung_kollegium ?? false,
          selbstauskunft_aktiv: alt?.selbstauskunft_aktiv ?? false,
          probezeit_hinweis: alt?.probezeit_hinweis ?? false,
          geburtsdatum_abgang: alt?.geburtsdatum_abgang ?? false,
          schulname: alt?.schulname ?? null,
        }),
        neu_wert_json: JSON.stringify({
          gvp_anrechnung_kollegium: nextGvpAnr,
          selbstauskunft_aktiv: nextSelbst,
          probezeit_hinweis: nextProbe,
          geburtsdatum_abgang: nextGebAbg,
          schulname: nextName,
        }),
      })
      .run();

    return { ok: true };
  });
}
