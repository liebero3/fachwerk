import type { Centihours } from "@fachwerk/schema";

export type QualifikationsRang =
  | "Lehrbefähigung"
  | "Unterrichtserlaubnis"
  | "Unterrichtspraxis"
  | "fachfremd";

export interface PlanstandRec {
  plan_id: string;
  halbjahr: string;
  gilt_ab: string;
  gilt_bis: string;
  art: string;
  basis_plan_id: string | null;
  partner_plan_id: string | null;
  bezeichnung: string;
  anrechnungskontingent_ch: Centihours;
  leitungszeit_ch: Centihours;
  stellen_soll_ch?: Centihours;
  version?: number;
}

export interface FachRec {
  fach_id: string;
  kuerzel: string;
  bezeichnung: string;
  faechergruppe: string;
  aktiv: boolean;
}

export interface PersonRec {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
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

export interface KapazitaetRec {
  person_id: string;
  plan_id: string;
  gilt_ab: string;
  gilt_bis: string;
  einheit: string;
  umfang_ch: Centihours;
  ermaessigung_ch: Centihours;
  abwesenheit_ch: Centihours;
  mehrleistung_ch: Centihours;
  einsatzstatus: string;
  andere_schule_ch: Centihours;
}

export interface QualifikationRec {
  qualifikation_id: string;
  bezeichnung: string;
  art: string;
  fach_id: string | null;
  stufe: string | null;
}

export interface PersonQualifikationRec {
  id?: string;
  person_id: string;
  qualifikation_id: string;
  nachweis: string;
  erworben_am?: string | null;
  gueltig_bis: string | null;
  sichtbar_fuer?: string | null;
  erfasst_quelle?: string;
}

export interface AufgabeRec {
  aufgabe_id: string;
  bezeichnung: string;
  art: string;
  funktionsart: string | null;
  gvp_bereich: string | null;
  gvp_sortierung: number | null;
  aufgabenbeschreibung?: string | null;
  uebergeordnete_aufgabe_id?: string | null;
  fach_id: string | null;
  stufe: string | null;
  ziel_id: string | null;
  fundstelle?: string | null;
  besetzung_durch: string | null;
  asd_anrechnungsgrund?: string | null;
  fuehrende_quelle: string;
  aktiv?: boolean;
  version?: number;
}

export interface VoraussetzungRec {
  aufgabe_id: string;
  qualifikation_id: string;
  pflicht: boolean;
}

export interface BedarfRec {
  aufgabe_id: string;
  plan_id: string;
  soll_stunden_ch: Centihours;
  soll_personen: number | null;
  soll_vertretung: number | null;
  anrechnung_vorgesehen_ch: Centihours;
  anrechnung_aus: string | null;
  herkunft: string;
  sicherheit: string;
  berechnung?: string | null;
  zeilenart?: string;
  version?: number;
}

export interface StundentafelRec {
  aufgabe_id: string;
  jahrgang: string;
  gueltig_ab: string;
  wochenstunden_ch: Centihours;
  halbjahre: string;
}

export interface JahrgangsgeruestRec {
  plan_id: string;
  jahrgang: string;
  schuelerzahl: number;
  zuege: number | null;
  grundlage: string;
}

export interface EinsatzRec {
  einsatz_id: string;
  person_id: string;
  aufgabe_id: string;
  plan_id: string;
  anrechnungsstunden_ch: Centihours;
  anrechnung_aus: string | null;
  rolle: string;
  detail: string;
  beginnt_am: string | null;
  endet_am: string | null;
}

export interface LerngruppeRec {
  lerngruppe_id: string;
  plan_id: string;
  aufgabe_id: string;
  jahrgang: string;
  bezeichnung: string;
  kursart: string;
  wochenstunden_ch: Centihours;
  schuelerzahl: number | null;
  gilt_in: string;
  kooperation: string;
  kooperationsschule?: string | null;
  schiene: string | null;
  vorgaenger_id: string | null;
  zeilenart?: string;
  svws_lerngruppe_id?: string | null;
  svws_kurzbez?: string | null;
  klassen_kuerzel?: string | null;
  version?: number;
}

export interface ZuteilungRec {
  lerngruppe_id: string;
  person_id: string;
  ebene: string;
  gilt_ab: string;
  gilt_bis: string;
  wochenstunden_ch: Centihours;
  deputat_stunden_ch: Centihours;
  doppelbesetzung: boolean;
  bemerkung?: string | null;
  zeilenart?: string;
}

export interface WunschRec {
  wunsch_id: string;
  person_id: string;
  fach_id: string | null;
  aufgabe_id: string | null;
  lerngruppe_id: string | null;
  qualifikation_id: string | null;
  richtung: string;
  stufe?: string | null;
  jahrgang?: string | null;
  stunden_von_ch?: Centihours | null;
  stunden_bis_ch?: Centihours | null;
  ab_halbjahr?: string | null;
  text_inhalt?: string | null;
  erfasst_am?: string;
  sichtbar_fuer: string;
  verfaellt_am?: string;
}

export interface VarianteAenderungRec {
  aenderung_id: string;
  variante_plan_id: string;
  ziel_tabelle: string;
  ziel_id: string;
  aktion: string;
  payload_json: string;
}

export interface PrognoseszenarioRec {
  szenario_id: string;
  bezeichnung: string;
  beschreibung: string | null;
  ist_standard: boolean;
  kurs_max_gk: number;
  kurs_max_lk: number;
}

export interface EingangsprognoseRec {
  szenario_id: string;
  schuljahr: string;
  zuege: number;
  schuelerzahl: number;
  grundlage: string;
}

export interface UebergangsannahmeRec {
  szenario_id: string;
  ziel_jahrgang: string;
  verbleib_faktor: number;
  zuzug_extern: number;
  grundlage: string;
}

export interface ImportEntwurfRec {
  entwurf_id: string;
  modus: string;
  ziel_plan_id: string;
  status: string;
  erstellt_am: string;
  aktualisiert_am: string;
}

export interface SchuleEinstellungRec {
  schulnummer: string;
  schulname: string;
  schulform: string;
  geburtsdatum_abgang: boolean;
  probezeit_hinweis: boolean;
  selbstauskunft_aktiv: boolean;
  gvp_anrechnung_kollegium: boolean;
  saldo_toleranz_ch: Centihours;
  saldo_blocker_ch: Centihours;
  uebungsdaten_aktiv: boolean;
  stand: string;
}

export interface FachschaftsstatusRec {
  plan_id: string;
  fach_id: string;
  status: string;
  eingereicht_am: string | null;
  quelle_formular: string | null;
}

export interface FachrahmenRec {
  person_id: string;
  plan_id: string;
  fach_id: string;
  stufe: string;
  stunden_soll_ch: Centihours;
  toleranz_ch: Centihours;
}

export interface UvKonfliktStatusRec {
  plan_id: string;
  konflikt_key: string;
  lerngruppe_id: string | null;
  status: string;
  notiz: string | null;
  aktualisiert_am: string;
  benutzer_kennung: string;
}

export interface UvFassungRec {
  fassung_id: string;
  plan_id: string;
  bezeichnung: string;
  erstellt_am: string;
  /** Wird im Planabzug-Cache nicht mitgeladen (`null`); gezielt über `ladeUvFassungAbzug` nachladen. */
  abzug_json?: string | null;
  /** Direkt in SQLite gezählte Lerngruppen-Anzahl ohne Übertragung von `abzug_json`. */
  lerngruppen_anzahl?: number;
  /** Direkt in SQLite gezählte Zuteilungen-Anzahl ohne Übertragung von `abzug_json`. */
  zuteilungen_anzahl?: number;
}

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

export interface SchulprogrammzielRec {
  ziel_id: string;
  bezeichnung: string;
  beschlossen_am: string | null;
  gueltig_bis: string | null;
}

export interface BesetzungsvorgangRec {
  vorgang_id: string;
  aufgabe_id: string;
  plan_id: string;
  status: string;
  ausschreibung_am: string | null;
  besetzt_ab: string | null;
  uebergabe_bis: string | null;
  notiz: string | null;
}

export interface GvpFassungRec {
  fassung_id: string;
  plan_id: string;
  versionsnummer: string;
  stand: string;
  erstellt_am?: string | null;
  /** Wird im Planabzug-Cache nicht mitgeladen (`null`); gezielt über `ladeGvpFassungAbzug` / `ladeGvpFassungAbzuege` nachladen. */
  abzug_json?: string | null;
  geprueft_am: string | null;
  benehmen_am: string | null;
  genehmigung_am: string | null;
  aktenzeichen: string | null;
  bemerkung: string | null;
}

export interface SvwsBerichtigungRec {
  berichtigung_id: string;
  plan_id: string | null;
  schluessel: string;
  code: string;
  text_inhalt: string;
  bezug: string | null;
  quelle: string;
  status: string;
  erstellt_am: string;
  erledigt_am: string | null;
  erledigt_von: string | null;
  notiz: string | null;
}

export interface RueckmeldungRec {
  rueckmeldung_id: string;
  person_id: string;
  bezug_typ: string;
  bezug_id: string;
  text_inhalt: string;
  status: string;
  antwort_text: string | null;
  erstellt_am: string;
  erledigt_am: string | null;
}

export interface PlanAbzug {
  planstaende: PlanstandRec[];
  faecher: FachRec[];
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

export interface KollegiumZeile {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  personalgruppe: string;
  status: string | null;
  ist_platzhalter: boolean;
  einheit: string;
  umfang_ch: Centihours;
  ermaessigung_ch: Centihours;
  abwesenheit_ch: Centihours;
  andere_schule_ch: Centihours;
  mehrleistung_ch: Centihours;
  verfuegbar_ch: Centihours;
  anrechnung_ch: Centihours;
  unterrichtssoll_ch: Centihours;
  unterricht_ist_ch: Centihours;
  doppelbesetzung_ch: Centihours;
  saldo_ch: Centihours;
  faecher: string[];
  einsatz_je_fach: Array<{ kuerzel: string; stunden_ch: Centihours }>;
  befristet_bis: string | null;
  abgang_voraussichtlich: string | null;
  abgang_art: string | null;
  abgang_sicherheit: string | null;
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
  person: {
    person_id: string;
    kuerzel: string;
    name: string;
    vorname: string;
    personalgruppe: string;
    dienstherr: string;
    status: string | null;
    amt: string | null;
    befristet_bis: string | null;
    abgang_voraussichtlich: string | null;
    abgang_art: string | null;
    abgang_sicherheit: string | null;
    ist_platzhalter: boolean;
  };
  planstand: PlanstandRec;
  kapazitaeten: KapazitaetRec[];
  kopfrechnung: {
    einheit: string;
    umfang_ch: Centihours;
    ermaessigung_ch: Centihours;
    abwesenheit_ch: Centihours;
    andere_schule_ch: Centihours;
    mehrleistung_ch: Centihours;
    verfuegbar_ch: Centihours;
    anrechnung_ch: Centihours;
    unterrichtssoll_ch: Centihours;
    unterricht_ist_ch: Centihours;
    doppelbesetzung_ch: Centihours;
    saldo_ch: Centihours;
  } | null;
  wechsel_im_halbjahr: boolean;
  wechsel_hinweis: string | null;
  unterricht: Array<{
    lerngruppe_id: string;
    bezeichnung: string;
    jahrgang: string;
    kursart: string;
    fach_kuerzel: string;
    fach_bezeichnung: string;
    stufe: string;
    wochenstunden_ch: Centihours;
    deputat_stunden_ch: Centihours;
    doppelbesetzung: boolean;
    ebene: string;
    gilt_in: string;
    gilt_ab: string;
    gilt_bis: string;
    rang: QualifikationsRang;
    wirksam_zum_beginn: boolean;
  }>;
  aufgaben: Array<{
    einsatz_id: string;
    aufgabe_id: string;
    bezeichnung: string;
    art: string;
    gvp_bereich: string | null;
    rolle: string;
    detail: string;
    anrechnungsstunden_ch: Centihours;
    anrechnung_aus: string | null;
    beginnt_am: string | null;
    endet_am: string | null;
  }>;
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
    einsatz_je_fach: Array<{ kuerzel: string; stunden_ch: Centihours }>;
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
  wuensche?: Array<{
    wunsch_id: string;
    ziel_label: string;
    richtung: string;
    stufe: string | null;
    jahrgang: string | null;
    stunden_von_ch: Centihours | null;
    stunden_bis_ch: Centihours | null;
    ab_halbjahr: string | null;
    text_inhalt: string | null;
    erfasst_am: string | null;
    verfaellt_am: string | null;
    sichtbar_fuer: string;
  }>;
  rueckmeldungen?: RueckmeldungRec[];
}

export interface FachDetailPersonEinsatz {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  ist_platzhalter: boolean;
  stunden_fach_ch: Centihours;
  stunden_sek1_ch: Centihours;
  stunden_sek2_ch: Centihours;
  unterrichtssoll_ch: Centihours;
  unterricht_ist_gesamt_ch: Centihours;
  saldo_ch: Centihours;
  rang_sek1: QualifikationsRang | null;
  rang_sek2: QualifikationsRang | null;
  andere_faecher: Array<{ kuerzel: string; stunden_ch: Centihours }>;
  lerngruppen: Array<{
    lerngruppe_id: string;
    bezeichnung: string;
    jahrgang: string;
    stufe: string;
    stunden_ch: Centihours;
    rang: QualifikationsRang;
  }>;
  abgang_voraussichtlich: string | null;
  abgang_sicherheit: string | null;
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
  zusaetzlich_qualifiziert: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    vorname: string;
    rang_sek1: QualifikationsRang | null;
    rang_sek2: QualifikationsRang | null;
    unterrichtssoll_ch: Centihours;
    unterricht_ist_gesamt_ch: Centihours;
    saldo_ch: Centihours;
    andere_faecher: Array<{ kuerzel: string; stunden_ch: Centihours }>;
    abgang_voraussichtlich: string | null;
    abgang_sicherheit: string | null;
  }>;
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
