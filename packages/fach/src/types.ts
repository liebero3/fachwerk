import type {
  aufgabe,
  bedarf,
  besetzungsvorgang,
  Centihours,
  eingangsprognose,
  einsatz,
  fach,
  fach_extern,
  fachrahmen,
  fachschaftsstatus,
  gvp_fassung,
  import_entwurf,
  jahrgangsgeruest,
  kapazitaet,
  lerngruppe,
  person_qualifikation,
  planstand,
  prognoseszenario,
  qualifikation,
  rueckmeldung,
  schule_einstellung,
  schulprogrammziel,
  stundentafel,
  svws_berichtigung,
  uebergangsannahme,
  uv_fassung,
  uv_konflikt_status,
  variante_aenderung,
  voraussetzung,
  wunsch,
  zuteilung,
} from "@fachwerk/schema";

/** Tabellenzeile ohne die Herkunftsspalten, die in Berechnungen keine Rolle spielen. */
type Fachspalten<Zeile> = Omit<Zeile, "erfasst_quelle" | "stand">;

/** Macht die genannten Spalten entbehrlich (für Abzüge und Tests, die sie nicht führen). */
type Entbehrlich<Zeile, K extends keyof Zeile> = Omit<Zeile, K> & Partial<Pick<Zeile, K>>;

export type QualifikationsRang =
  | "Lehrbefähigung"
  | "Unterrichtserlaubnis"
  | "Unterrichtspraxis"
  | "fachfremd";

export type PlanstandRec = Entbehrlich<
  Omit<Fachspalten<typeof planstand.$inferSelect>, "svws_planungsabschnitt_id">,
  "stellen_soll_ch" | "version"
>;

export type FachRec = Fachspalten<typeof fach.$inferSelect>;
export type FachExternRec = typeof fach_extern.$inferSelect;

/** Namensangaben, mit denen eine Person in Listen erscheint. */
export interface PersonKurz {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
}

export interface PersonRec extends PersonKurz {
  personalgruppe: string;
  dienstherr: string;
  status: string | null;
  amt: string | null;
  befristet_bis: string | null;
  abgang_voraussichtlich: string | null;
  abgang_art: string | null;
  abgang_sicherheit: string | null;
  ist_platzhalter: boolean;
}

export type KapazitaetRec = Omit<Fachspalten<typeof kapazitaet.$inferSelect>, "version" | "zeilenart">;
export type QualifikationRec = Fachspalten<typeof qualifikation.$inferSelect>;

export type PersonQualifikationRec = Entbehrlich<
  Omit<typeof person_qualifikation.$inferSelect, "stand">,
  "id" | "erworben_am" | "sichtbar_fuer" | "erfasst_quelle"
>;

export type AufgabeRec = Entbehrlich<
  Omit<Fachspalten<typeof aufgabe.$inferSelect>, "svws_funktion_id">,
  "aufgabenbeschreibung" | "uebergeordnete_aufgabe_id" | "fundstelle" | "asd_anrechnungsgrund" | "aktiv" | "version"
>;

export type VoraussetzungRec = Fachspalten<typeof voraussetzung.$inferSelect>;

export type BedarfRec = Entbehrlich<
  Fachspalten<typeof bedarf.$inferSelect>,
  "berechnung" | "zeilenart" | "version"
>;

export type StundentafelRec = Fachspalten<typeof stundentafel.$inferSelect>;
export type JahrgangsgeruestRec = Omit<Fachspalten<typeof jahrgangsgeruest.$inferSelect>, "zeilenart">;

export type EinsatzRec = Omit<
  Fachspalten<typeof einsatz.$inferSelect>,
  "zeilenart" | "unterrichtsstunden_ch" | "doppelbesetzung_ch"
>;

export type LerngruppeRec = Entbehrlich<
  Fachspalten<typeof lerngruppe.$inferSelect>,
  "kooperationsschule" | "zeilenart" | "svws_lerngruppe_id" | "svws_kurzbez" | "klassen_kuerzel" | "version"
>;

export type ZuteilungRec = Entbehrlich<Fachspalten<typeof zuteilung.$inferSelect>, "bemerkung" | "zeilenart">;

type WunschAngaben = "stufe" | "jahrgang" | "stunden_von_ch" | "stunden_bis_ch" | "ab_halbjahr" | "text_inhalt";

export type WunschRec = Entbehrlich<
  Omit<Fachspalten<typeof wunsch.$inferSelect>, "herkunft_paket_nr" | "herkunft_sign_fingerabdruck">,
  WunschAngaben | "erfasst_am" | "verfaellt_am"
>;

export type VarianteAenderungRec = Omit<Fachspalten<typeof variante_aenderung.$inferSelect>, "erstellt_am">;
export type PrognoseszenarioRec = Fachspalten<typeof prognoseszenario.$inferSelect>;
export type EingangsprognoseRec = Fachspalten<typeof eingangsprognose.$inferSelect>;
export type UebergangsannahmeRec = Fachspalten<typeof uebergangsannahme.$inferSelect>;

export type ImportEntwurfRec = Omit<
  typeof import_entwurf.$inferSelect,
  "paket_sha256" | "paket_json" | "antworten_json"
>;

export type SchuleEinstellungRec = Omit<typeof schule_einstellung.$inferSelect, "id">;
export type FachschaftsstatusRec = Fachspalten<typeof fachschaftsstatus.$inferSelect>;
export type FachrahmenRec = Fachspalten<typeof fachrahmen.$inferSelect>;
export type UvKonfliktStatusRec = typeof uv_konflikt_status.$inferSelect;
export type UvFassungRec = Omit<typeof uv_fassung.$inferSelect, "abzug_json"> & {
  /** Wird im Planabzug-Cache nicht mitgeladen (`null`); gezielt über `ladeUvFassungAbzug` nachladen. */
  abzug_json?: string | null;
  /** Direkt in SQLite gezählte Lerngruppen-Anzahl ohne Übertragung von `abzug_json`. */
  lerngruppen_anzahl?: number;
  /** Direkt in SQLite gezählte Zuteilungen-Anzahl ohne Übertragung von `abzug_json`. */
  zuteilungen_anzahl?: number;
};

export interface VereinbarungHinweisRec {
  person_id: string;
  ruecksprache_bis: string | null;
}

/** Nicht-Klartext-Fristdaten für Vereinbarungen (Klasse 3) zur Anzeige im Lagebild. */
export interface VereinbarungFristRec {
  vereinbarung_id: string;
  person_id: string;
  aufgabe_id: string;
  termin: string | null;
  status: string;
  von_beiden_bestaetigt: boolean;
}

export type SchulprogrammzielRec = Fachspalten<typeof schulprogrammziel.$inferSelect>;
export type BesetzungsvorgangRec = Fachspalten<typeof besetzungsvorgang.$inferSelect>;
export type GvpFassungRec = Omit<
  Entbehrlich<typeof gvp_fassung.$inferSelect, "erstellt_am">,
  "abzug_json"
> & {
  /** Wird im Planabzug-Cache nicht mitgeladen (`null`); gezielt über `ladeGvpFassungAbzug` / `ladeGvpFassungAbzuege` nachladen. */
  abzug_json?: string | null;
};
export type SvwsBerichtigungRec = typeof svws_berichtigung.$inferSelect;
export type RueckmeldungRec = typeof rueckmeldung.$inferSelect;

export interface PlanAbzug {
  planstaende: PlanstandRec[];
  faecher: FachRec[];
  fach_extern?: FachExternRec[];
  personen: PersonRec[];
  kapazitaeten: KapazitaetRec[];
  qualifikationen: QualifikationRec[];
  person_qualifikationen: PersonQualifikationRec[];
  aufgaben: AufgabeRec[];
  voraussetzungen: VoraussetzungRec[];
  bedarfe: BedarfRec[];
  stundentafeln: StundentafelRec[];
  jahrgangsgerueste: JahrgangsgeruestRec[];
  einsaetze: EinsatzRec[];
  lerngruppen: LerngruppeRec[];
  zuteilungen: ZuteilungRec[];
  wuensche: WunschRec[];
  variante_aenderungen: VarianteAenderungRec[];
  prognoseszenarien?: PrognoseszenarioRec[];
  eingangsprognosen?: EingangsprognoseRec[];
  uebergangsannahmen?: UebergangsannahmeRec[];
  import_entwuerfe?: ImportEntwurfRec[];
  schule_einstellung?: SchuleEinstellungRec | null;
  fachschaftsstatus?: FachschaftsstatusRec[];
  fachrahmen?: FachrahmenRec[];
  uv_konflikt_status?: UvKonfliktStatusRec[];
  uv_fassungen?: UvFassungRec[];
  vereinbarung_hinweise?: VereinbarungHinweisRec[];
  vereinbarung_fristen?: VereinbarungFristRec[];
  schulprogrammziele?: SchulprogrammzielRec[];
  besetzungsvorgaenge?: BesetzungsvorgangRec[];
  gvp_fassungen?: GvpFassungRec[];
  svws_berichtigungen?: SvwsBerichtigungRec[];
  rueckmeldungen?: RueckmeldungRec[];
}

export interface WirksameZuteilung {
  lerngruppe: LerngruppeRec;
  zuteilung: ZuteilungRec;
  aufgabe: AufgabeRec;
}

export interface FachbilanzZeile {
  fach_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  aufgabe_id: string;
  stufe: string;
  soll_ch: Centihours;
  ist_ch: Centihours;
  doppelbesetzung_ch: Centihours;
  lehrbefaehigung_ch: Centihours;
  unterrichtserlaubnis_ch: Centihours;
  unterrichtspraxis_ch: Centihours;
  fachfremd_ch: Centihours;
  unbesetzt_ch: Centihours;
  fachpotenzial_ch: Centihours;
  qualifizierte_personen: number;
  ampel: "ok" | "hinweis" | "kritisch";
}

/** Stunden eines Fachs, benannt mit dem Fachkürzel. */
interface FachStunden {
  kuerzel: string;
  stunden_ch: Centihours;
}

/** Rechnung vom Vertragsumfang bis zum Saldo. */
interface Kopfrechnung
  extends Pick<
    KapazitaetRec,
    "einheit" | "umfang_ch" | "ermaessigung_ch" | "abwesenheit_ch" | "andere_schule_ch" | "mehrleistung_ch"
  > {
  verfuegbar_ch: Centihours;
  anrechnung_ch: Centihours;
  unterrichtssoll_ch: Centihours;
  unterricht_ist_ch: Centihours;
  doppelbesetzung_ch: Centihours;
  saldo_ch: Centihours;
}

export interface KollegiumZeile extends Omit<PersonRec, "dienstherr" | "amt">, Kopfrechnung {
  faecher: string[];
  einsatz_je_fach: FachStunden[];
  wechsel_im_halbjahr: boolean;
  wechsel_hinweis: string | null;
}

export interface StundentafelVorschlagZeile {
  aufgabe_id: string;
  fach_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  jahrgang: string;
  vorgeschlagen_ch: Centihours;
  halbjahre: "beide" | "nur das erste" | "nur das zweite";
  stichprobe_klassen: number;
  uneinheitlich: boolean;
  beobachtete_werte_ch: Centihours[];
  bestehend_ch: Centihours | null;
  bestehend_halbjahre: string | null;
}

export interface LagebildFristEintrag {
  id: string;
  datum: string;
  kategorie:
    | "befristung"
    | "abgang"
    | "wechsel_im_halbjahr"
    | "nachweis"
    | "wahlamt"
    | "besetzungsvorgang"
    | "rueckmeldung"
    | "vereinbarung";
  dringlichkeit: "hoch" | "mittel" | "info";
  titel: string;
  detail: string;
  href: string;
}

export interface LagebildChecklistenSchritt {
  nummer: number;
  titel: string;
  beschreibung: string;
  erledigt: boolean;
  href: string;
  aktion_label: string;
  spaetere_stufe?: boolean;
}

export interface LagebildDaten {
  planstand: PlanstandRec | null;
  ist_leer: boolean;
  checkliste: LagebildChecklistenSchritt[];
  offene_vorgaenge: Array<{
    id: string;
    typ: "import_entwurf" | "variante";
    titel: string;
    detail: string;
    href: string;
  }>;
  fristen: LagebildFristEintrag[];
  fachampel: FachbilanzZeile[];
  kennzahlen: {
    lehrkraefte_aktiv: number;
    nichtlehrend_aktiv: number;
    platzhalter_aktiv: number;
    unterrichtssoll_ch: Centihours;
    unterricht_ist_ch: Centihours;
    faecher_kritisch: number;
    faecher_hinweis: number;
    faecher_ok: number;
    fachfremd_ch: Centihours;
    unbesetzt_ch: Centihours;
    wechsel_im_halbjahr: number;
    befristungen_offen: number;
  };
}

export interface PersonenblattDaten {
  person: PersonRec;
  planstand: PlanstandRec;
  kapazitaeten: KapazitaetRec[];
  kopfrechnung: Kopfrechnung | null;
  wechsel_im_halbjahr: boolean;
  wechsel_hinweis: string | null;
  unterricht: Array<
    Pick<LerngruppeRec, "lerngruppe_id" | "bezeichnung" | "jahrgang" | "kursart" | "wochenstunden_ch" | "gilt_in"> &
      Pick<ZuteilungRec, "deputat_stunden_ch" | "doppelbesetzung" | "ebene" | "gilt_ab" | "gilt_bis"> & {
        fach_kuerzel: string;
        fach_bezeichnung: string;
        stufe: string;
        rang: QualifikationsRang;
        wirksam_zum_beginn: boolean;
      }
  >;
  aufgaben: Array<
    Omit<EinsatzRec, "person_id" | "plan_id"> & Pick<AufgabeRec, "bezeichnung" | "art" | "gvp_bereich">
  >;
  qualifikationen: Array<{
    qualifikation_id: string;
    bezeichnung: string;
    art: string;
    fach_kuerzel: string | null;
    stufe: string | null;
    nachweis: string;
    gueltig_bis: string | null;
    status: "ok" | "bald_ablaufend" | "abgelaufen";
  }>;
  geschichte: Array<{
    plan_id: string;
    halbjahr: string;
    art: string;
    unterricht_ist_ch: Centihours;
    einsatz_je_fach: FachStunden[];
    aufgaben: Array<{ bezeichnung: string; rolle: string; anrechnungsstunden_ch: Centihours }>;
  }>;
  selbstauskunft_aktiv?: boolean;
  selbst_qualifikationen?: Array<{
    id: string;
    qualifikation_id: string;
    bezeichnung: string;
    art: string;
    sichtbar_fuer: string;
    erworben_am: string | null;
    gueltig_bis: string | null;
  }>;
  wuensche?: Array<
    Required<Pick<WunschRec, "wunsch_id" | "richtung" | "sichtbar_fuer" | WunschAngaben>> & {
      ziel_label: string;
      erfasst_am: string | null;
      verfaellt_am: string | null;
    }
  >;
  rueckmeldungen?: RueckmeldungRec[];
}

interface FachDetailPerson extends PersonKurz, Pick<PersonRec, "abgang_voraussichtlich" | "abgang_sicherheit"> {
  unterrichtssoll_ch: Centihours;
  unterricht_ist_gesamt_ch: Centihours;
  saldo_ch: Centihours;
  rang_sek1: QualifikationsRang | null;
  rang_sek2: QualifikationsRang | null;
  andere_faecher: FachStunden[];
}

export interface FachDetailPersonEinsatz extends FachDetailPerson {
  ist_platzhalter: boolean;
  stunden_fach_ch: Centihours;
  stunden_sek1_ch: Centihours;
  stunden_sek2_ch: Centihours;
  lerngruppen: Array<{
    lerngruppe_id: string;
    bezeichnung: string;
    jahrgang: string;
    stufe: string;
    stunden_ch: Centihours;
    rang: QualifikationsRang;
  }>;
}

export interface FachDetailDaten {
  fach: FachRec;
  stufen: FachbilanzZeile[];
  gesamt_soll_ch: Centihours;
  gesamt_ist_ch: Centihours;
  gesamt_lehrbefaehigung_ch: Centihours;
  gesamt_unterrichtserlaubnis_ch: Centihours;
  gesamt_unterrichtspraxis_ch: Centihours;
  gesamt_fachfremd_ch: Centihours;
  gesamt_unbesetzt_ch: Centihours;
  potenzial_sek1_ch: Centihours;
  potenzial_sek2_ch: Centihours;
  eingesetzt: FachDetailPersonEinsatz[];
  zusaetzlich_qualifiziert: FachDetailPerson[];
}

export interface UvKonflikt {
  stufe: "blocker" | "entscheiden" | "hinweis";
  code: string;
  person_id?: string;
  lerngruppe_id?: string;
  text: string;
}

export interface KorridorKursEingabe {
  jahrgang: "EF" | "Q1" | "Q2";
  kursart: "GK" | "LK";
  kurse_ist: number;
  schueler_ist: number;
  schueler_prog: number;
  wochenstunden_je_kurs: number;
}

export interface KorridorErgebnis {
  proportional_std: number;
  untergrenze_std: number;
  obergrenze_standard_std: number;
  obergrenze_konservativ_std: number;
  details: Array<{
    jahrgang: string;
    kursart: string;
    kurse_min: number;
    kurse_max_standard: number;
    kurse_max_konservativ: number;
    proportional_std: number;
  }>;
}
