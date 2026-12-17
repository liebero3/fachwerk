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
  person_id: string;
  qualifikation_id: string;
  nachweis: string;
  gueltig_bis: string | null;
}

export interface AufgabeRec {
  aufgabe_id: string;
  bezeichnung: string;
  art: string;
  funktionsart: string | null;
  gvp_bereich: string | null;
  gvp_sortierung: number | null;
  fach_id: string | null;
  stufe: string | null;
  ziel_id: string | null;
  besetzung_durch: string | null;
  fuehrende_quelle: string;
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
  schiene: string | null;
  vorgaenger_id: string | null;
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
}

export interface WunschRec {
  wunsch_id: string;
  person_id: string;
  fach_id: string | null;
  aufgabe_id: string | null;
  lerngruppe_id: string | null;
  qualifikation_id: string | null;
  richtung: string;
  sichtbar_fuer: string;
}

export interface VarianteAenderungRec {
  aenderung_id: string;
  variante_plan_id: string;
  ziel_tabelle: string;
  ziel_id: string;
  aktion: string;
  payload_json: string;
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
  abgang_sicherheit: string | null;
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
