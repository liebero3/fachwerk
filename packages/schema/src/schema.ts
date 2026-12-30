import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  real,
  primaryKey,
  uniqueIndex,
  index,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";
import * as W from "./wertelisten.ts";

/**
 * Textspalte mit geschlossener Werteliste. Aus der hier hinterlegten Liste (`enumValues`) entstehen auch die
 * Prüf-Trigger der Datenbank (`integritaet.ts`). Der TypeScript-Typ bleibt `string`, bis die Fachlogik ihre
 * Rohwerte (Import, Musterschule, Tabellen-Einfügen) typisiert übergibt.
 */
const werte = (name: string, liste: readonly [string, ...string[]]) =>
  text(name, { enum: liste as [string, ...string[]] });

// ---------------------------------------------------------------------------
// 1. Zeitachse & Prognoseszenarien
// ---------------------------------------------------------------------------

export const planstand = sqliteTable("planstand", {
  plan_id: text("plan_id").primaryKey(),
  halbjahr: text("halbjahr").notNull(),
  gilt_ab: text("gilt_ab").notNull(),
  gilt_bis: text("gilt_bis").notNull(),
  art: werte("art", W.PLANSTAND_ARTEN).notNull(),
  basis_plan_id: text("basis_plan_id").references((): AnySQLiteColumn => planstand.plan_id),
  partner_plan_id: text("partner_plan_id").references((): AnySQLiteColumn => planstand.plan_id),
  bezeichnung: text("bezeichnung").notNull(),
  anrechnungskontingent_ch: integer("anrechnungskontingent_ch").notNull().default(0),
  leitungszeit_ch: integer("leitungszeit_ch").notNull().default(0),
  stellen_soll_ch: integer("stellen_soll_ch").notNull().default(0),
  svws_planungsabschnitt_id: integer("svws_planungsabschnitt_id"),
  version: integer("version").notNull().default(1),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const prognoseszenario = sqliteTable("prognoseszenario", {
  szenario_id: text("szenario_id").primaryKey(),
  bezeichnung: text("bezeichnung").notNull(),
  beschreibung: text("beschreibung"),
  ist_standard: integer("ist_standard", { mode: "boolean" }).notNull().default(false),
  kurs_max_gk: integer("kurs_max_gk").notNull().default(28),
  kurs_max_lk: integer("kurs_max_lk").notNull().default(24),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const eingangsprognose = sqliteTable(
  "eingangsprognose",
  {
    szenario_id: text("szenario_id")
      .notNull()
      .references(() => prognoseszenario.szenario_id, { onDelete: "cascade" }),
    schuljahr: text("schuljahr").notNull(),
    zuege: integer("zuege").notNull(),
    schuelerzahl: integer("schuelerzahl").notNull(),
    grundlage: text("grundlage").notNull(),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.szenario_id, t.schuljahr] })],
);

export const uebergangsannahme = sqliteTable(
  "uebergangsannahme",
  {
    szenario_id: text("szenario_id")
      .notNull()
      .references(() => prognoseszenario.szenario_id, { onDelete: "cascade" }),
    ziel_jahrgang: text("ziel_jahrgang").notNull(),
    verbleib_faktor: real("verbleib_faktor").notNull().default(1.0),
    zuzug_extern: integer("zuzug_extern").notNull().default(0),
    grundlage: text("grundlage").notNull(),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.szenario_id, t.ziel_jahrgang] })],
);

// ---------------------------------------------------------------------------
// 2. Kataloge & Personal
// ---------------------------------------------------------------------------

export const fach = sqliteTable("fach", {
  fach_id: text("fach_id").primaryKey(),
  kuerzel: text("kuerzel").notNull(),
  bezeichnung: text("bezeichnung").notNull(),
  faechergruppe: text("faechergruppe").notNull().default(""),
  aktiv: integer("aktiv", { mode: "boolean" }).notNull().default(true),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const person = sqliteTable("person", {
  person_id: text("person_id").primaryKey(),
  kuerzel: text("kuerzel").notNull(),
  name: text("name").notNull(),
  vorname: text("vorname").notNull().default(""),
  geburtsdatum: text("geburtsdatum"),
  personalgruppe: text("personalgruppe").notNull().default("Lehrkraft"),
  dienstherr: text("dienstherr").notNull().default("Land"),
  lehramt: text("lehramt"),
  status: text("status"),
  amt: text("amt"),
  eintritt_schule: text("eintritt_schule"),
  befristet_bis: text("befristet_bis"),
  abgang_voraussichtlich: text("abgang_voraussichtlich"),
  abgang_art: text("abgang_art"),
  abgang_sicherheit: werte("abgang_sicherheit", W.ABGANG_SICHERHEITEN),
  ist_platzhalter: integer("ist_platzhalter", { mode: "boolean" }).notNull().default(false),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const kapazitaet = sqliteTable(
  "kapazitaet",
  {
    person_id: text("person_id")
      .notNull()
      .references(() => person.person_id, { onDelete: "cascade" }),
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    gilt_ab: text("gilt_ab").notNull(),
    gilt_bis: text("gilt_bis").notNull(),
    einheit: werte("einheit", W.KAPAZITAET_EINHEITEN).notNull().default("Unterrichtsstunden"),
    umfang_ch: integer("umfang_ch").notNull().default(0),
    ermaessigung_ch: integer("ermaessigung_ch").notNull().default(0),
    abwesenheit_ch: integer("abwesenheit_ch").notNull().default(0),
    mehrleistung_ch: integer("mehrleistung_ch").notNull().default(0),
    einsatzstatus: werte("einsatzstatus", W.EINSATZSTATUS_WERTE).notNull().default("nur hier tätig"),
    andere_schule_ch: integer("andere_schule_ch").notNull().default(0),
    zeilenart: werte("zeilenart", W.ZEILENARTEN).notNull().default("importiert"),
    version: integer("version").notNull().default(1),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.person_id, t.plan_id, t.gilt_ab] })],
);

export const qualifikation = sqliteTable("qualifikation", {
  qualifikation_id: text("qualifikation_id").primaryKey(),
  bezeichnung: text("bezeichnung").notNull(),
  art: text("art").notNull(),
  fach_id: text("fach_id").references(() => fach.fach_id),
  stufe: text("stufe"),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const person_qualifikation = sqliteTable("person_qualifikation", {
  id: text("id").primaryKey(),
  person_id: text("person_id")
    .notNull()
    .references(() => person.person_id, { onDelete: "cascade" }),
  qualifikation_id: text("qualifikation_id")
    .notNull()
    .references(() => qualifikation.qualifikation_id, { onDelete: "cascade" }),
  nachweis: text("nachweis").notNull(),
  erworben_am: text("erworben_am"),
  gueltig_bis: text("gueltig_bis"),
  sichtbar_fuer: text("sichtbar_fuer"),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

// ---------------------------------------------------------------------------
// 3. Aufgabenkatalog, Bedarf, Stundentafel, Jahrgangsgerüst
// ---------------------------------------------------------------------------

export const schulprogrammziel = sqliteTable("schulprogrammziel", {
  ziel_id: text("ziel_id").primaryKey(),
  bezeichnung: text("bezeichnung").notNull(),
  beschlossen_am: text("beschlossen_am"),
  gueltig_bis: text("gueltig_bis"),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const aufgabe = sqliteTable("aufgabe", {
  aufgabe_id: text("aufgabe_id").primaryKey(),
  bezeichnung: text("bezeichnung").notNull(),
  art: text("art").notNull(),
  funktionsart: text("funktionsart"),
  gvp_bereich: text("gvp_bereich"),
  gvp_sortierung: integer("gvp_sortierung"),
  aufgabenbeschreibung: text("aufgabenbeschreibung"),
  uebergeordnete_aufgabe_id: text("uebergeordnete_aufgabe_id").references(
    (): AnySQLiteColumn => aufgabe.aufgabe_id,
  ),
  fach_id: text("fach_id").references(() => fach.fach_id),
  stufe: text("stufe"),
  ziel_id: text("ziel_id").references(() => schulprogrammziel.ziel_id),
  fundstelle: text("fundstelle"),
  besetzung_durch: text("besetzung_durch"),
  asd_anrechnungsgrund: text("asd_anrechnungsgrund"),
  fuehrende_quelle: werte("fuehrende_quelle", W.FUEHRENDE_QUELLEN).notNull().default("Werkzeug"),
  svws_funktion_id: integer("svws_funktion_id"),
  aktiv: integer("aktiv", { mode: "boolean" }).notNull().default(true),
  version: integer("version").notNull().default(1),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const voraussetzung = sqliteTable(
  "voraussetzung",
  {
    aufgabe_id: text("aufgabe_id")
      .notNull()
      .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
    qualifikation_id: text("qualifikation_id")
      .notNull()
      .references(() => qualifikation.qualifikation_id, { onDelete: "cascade" }),
    pflicht: integer("pflicht", { mode: "boolean" }).notNull().default(true),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.aufgabe_id, t.qualifikation_id] })],
);

export const bedarf = sqliteTable(
  "bedarf",
  {
    aufgabe_id: text("aufgabe_id")
      .notNull()
      .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    soll_stunden_ch: integer("soll_stunden_ch").notNull().default(0),
    soll_personen: integer("soll_personen"),
    soll_vertretung: integer("soll_vertretung"),
    anrechnung_vorgesehen_ch: integer("anrechnung_vorgesehen_ch").notNull().default(0),
    anrechnung_aus: werte("anrechnung_aus", W.ANRECHNUNG_TOPF_WERTE),
    herkunft: werte("herkunft", W.BEDARF_HERKUNFT_WERTE).notNull().default("Stundentafel"),
    sicherheit: werte("sicherheit", W.BEDARF_SICHERHEITEN).notNull().default("feststehend"),
    berechnung: text("berechnung"),
    zeilenart: werte("zeilenart", W.ZEILENARTEN).notNull().default("importiert"),
    version: integer("version").notNull().default(1),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.aufgabe_id, t.plan_id] })],
);

export const stundentafel = sqliteTable(
  "stundentafel",
  {
    aufgabe_id: text("aufgabe_id")
      .notNull()
      .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
    jahrgang: text("jahrgang").notNull(),
    gueltig_ab: text("gueltig_ab").notNull(),
    wochenstunden_ch: integer("wochenstunden_ch").notNull(),
    halbjahre: werte("halbjahre", W.STUNDENTAFEL_HALBJAHRE).notNull().default("beide"),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.aufgabe_id, t.jahrgang, t.gueltig_ab] })],
);

export const jahrgangsgeruest = sqliteTable(
  "jahrgangsgeruest",
  {
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    jahrgang: text("jahrgang").notNull(),
    schuelerzahl: integer("schuelerzahl").notNull().default(0),
    zuege: integer("zuege"),
    grundlage: text("grundlage").notNull().default("Ist"),
    zeilenart: werte("zeilenart", W.ZEILENARTEN).notNull().default("importiert"),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.plan_id, t.jahrgang] })],
);

// ---------------------------------------------------------------------------
// 4. Einsatz, Wunsch (Kl. 2), Vereinbarung (Kl. 3)
// ---------------------------------------------------------------------------

export const einsatz = sqliteTable(
  "einsatz",
  {
    einsatz_id: text("einsatz_id").primaryKey(),
    person_id: text("person_id")
      .notNull()
      .references(() => person.person_id, { onDelete: "cascade" }),
    aufgabe_id: text("aufgabe_id")
      .notNull()
      .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    unterrichtsstunden_ch: integer("unterrichtsstunden_ch").notNull().default(0),
    doppelbesetzung_ch: integer("doppelbesetzung_ch").notNull().default(0),
    anrechnungsstunden_ch: integer("anrechnungsstunden_ch").notNull().default(0),
    anrechnung_aus: werte("anrechnung_aus", W.ANRECHNUNG_TOPF_WERTE),
    rolle: text("rolle").notNull().default("Leitung"),
    detail: text("detail").notNull().default(""),
    beginnt_am: text("beginnt_am"),
    endet_am: text("endet_am"),
    zeilenart: werte("zeilenart", W.ZEILENARTEN).notNull().default("geplant"),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [
    uniqueIndex("ux_einsatz_fachlich").on(t.person_id, t.aufgabe_id, t.plan_id, t.rolle, t.detail),
  ],
);

export const wunsch = sqliteTable("wunsch", {
  wunsch_id: text("wunsch_id").primaryKey(),
  person_id: text("person_id")
    .notNull()
    .references(() => person.person_id, { onDelete: "cascade" }),
  fach_id: text("fach_id").references(() => fach.fach_id),
  aufgabe_id: text("aufgabe_id").references(() => aufgabe.aufgabe_id),
  lerngruppe_id: text("lerngruppe_id").references(() => lerngruppe.lerngruppe_id),
  qualifikation_id: text("qualifikation_id").references(() => qualifikation.qualifikation_id),
  richtung: werte("richtung", W.WUNSCH_RICHTUNGEN).notNull(),
  stufe: text("stufe"),
  jahrgang: text("jahrgang"),
  stunden_von_ch: integer("stunden_von_ch"),
  stunden_bis_ch: integer("stunden_bis_ch"),
  ab_halbjahr: text("ab_halbjahr"),
  text_inhalt: text("text_inhalt"),
  erfasst_am: text("erfasst_am").notNull(),
  verfaellt_am: text("verfaellt_am").notNull(),
  sichtbar_fuer: text("sichtbar_fuer").notNull().default("nur Schulleitung"),
  herkunft_paket_nr: integer("herkunft_paket_nr"),
  herkunft_sign_fingerabdruck: text("herkunft_sign_fingerabdruck"),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
}, (t) => [index("ix_wunsch_lerngruppe").on(t.lerngruppe_id)]);

export const vereinbarung = sqliteTable("vereinbarung", {
  vereinbarung_id: text("vereinbarung_id").primaryKey(),
  person_id: text("person_id")
    .notNull()
    .references(() => person.person_id, { onDelete: "cascade" }),
  aufgabe_id: text("aufgabe_id")
    .notNull()
    .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
  ziel: text("ziel").notNull(),
  unterstuetzung: text("unterstuetzung").notNull(),
  termin: text("termin"),
  status: werte("status", W.VEREINBARUNG_STATUS_WERTE).notNull().default("offen"),
  gespraech_am: text("gespraech_am").notNull(),
  sl_bestaetigt_am: text("sl_bestaetigt_am"),
  lk_bestaetigt_am: text("lk_bestaetigt_am"),
  von_beiden_bestaetigt: integer("von_beiden_bestaetigt", { mode: "boolean" }).notNull().default(false),
  ruecksprache_bis: text("ruecksprache_bis"),
  inhalt_hash: text("inhalt_hash").notNull().default(""),
  herkunft_paket_nr: integer("herkunft_paket_nr"),
  herkunft_sign_fingerabdruck: text("herkunft_sign_fingerabdruck"),
  version: integer("version").notNull().default(1),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

// ---------------------------------------------------------------------------
// 5. Unterrichtsverteilung: Lerngruppen, Fachrahmen, Status, Zuteilung
// ---------------------------------------------------------------------------

export const lerngruppe = sqliteTable("lerngruppe", {
  lerngruppe_id: text("lerngruppe_id").primaryKey(),
  plan_id: text("plan_id")
    .notNull()
    .references(() => planstand.plan_id, { onDelete: "cascade" }),
  aufgabe_id: text("aufgabe_id")
    .notNull()
    .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
  jahrgang: text("jahrgang").notNull(),
  bezeichnung: text("bezeichnung").notNull(),
  kursart: text("kursart").notNull(),
  wochenstunden_ch: integer("wochenstunden_ch").notNull(),
  schuelerzahl: integer("schuelerzahl"),
  gilt_in: werte("gilt_in", W.LERNGRUPPE_GILT_IN).notNull().default("beide"),
  kooperation: werte("kooperation", W.LERNGRUPPE_KOOPERATIONEN).notNull().default("nein"),
  kooperationsschule: text("kooperationsschule"),
  schiene: text("schiene"),
  vorgaenger_id: text("vorgaenger_id").references((): AnySQLiteColumn => lerngruppe.lerngruppe_id),
  zeilenart: werte("zeilenart", W.ZEILENARTEN).notNull().default("importiert"),
  svws_lerngruppe_id: text("svws_lerngruppe_id"),
  svws_kurzbez: text("svws_kurzbez"),
  klassen_kuerzel: text("klassen_kuerzel"),
  version: integer("version").notNull().default(1),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
}, (t) => [index("ix_lerngruppe_vorgaenger").on(t.vorgaenger_id)]);

export const fachrahmen = sqliteTable(
  "fachrahmen",
  {
    person_id: text("person_id")
      .notNull()
      .references(() => person.person_id, { onDelete: "cascade" }),
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    fach_id: text("fach_id")
      .notNull()
      .references(() => fach.fach_id, { onDelete: "cascade" }),
    stufe: text("stufe").notNull().default("alle"),
    stunden_soll_ch: integer("stunden_soll_ch").notNull(),
    toleranz_ch: integer("toleranz_ch").notNull().default(100),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.person_id, t.plan_id, t.fach_id, t.stufe] })],
);

export const fachschaftsstatus = sqliteTable(
  "fachschaftsstatus",
  {
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    fach_id: text("fach_id")
      .notNull()
      .references(() => fach.fach_id, { onDelete: "cascade" }),
    status: werte("status", W.FACHSCHAFTSSTATUS_WERTE).notNull().default("offen"),
    eingereicht_am: text("eingereicht_am"),
    quelle_formular: text("quelle_formular"),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.plan_id, t.fach_id] })],
);

export const zuteilung = sqliteTable(
  "zuteilung",
  {
    lerngruppe_id: text("lerngruppe_id")
      .notNull()
      .references(() => lerngruppe.lerngruppe_id, { onDelete: "cascade" }),
    person_id: text("person_id")
      .notNull()
      .references(() => person.person_id, { onDelete: "cascade" }),
    ebene: werte("ebene", W.ZUTEILUNG_EBENEN).notNull(),
    gilt_ab: text("gilt_ab").notNull(),
    gilt_bis: text("gilt_bis").notNull(),
    wochenstunden_ch: integer("wochenstunden_ch").notNull(),
    deputat_stunden_ch: integer("deputat_stunden_ch").notNull(),
    doppelbesetzung: integer("doppelbesetzung", { mode: "boolean" }).notNull().default(false),
    bemerkung: text("bemerkung"),
    zeilenart: werte("zeilenart", W.ZEILENARTEN).notNull().default("importiert"),
    erfasst_quelle: text("erfasst_quelle").notNull(),
    stand: text("stand").notNull(),
  },
  (t) => [primaryKey({ columns: [t.lerngruppe_id, t.person_id, t.ebene, t.gilt_ab] })],
);

// ---------------------------------------------------------------------------
// 6. Externe Schlüssel (B5 4.2)
// ---------------------------------------------------------------------------

export const person_extern = sqliteTable(
  "person_extern",
  {
    person_id: text("person_id")
      .notNull()
      .references(() => person.person_id, { onDelete: "cascade" }),
    quelle: text("quelle").notNull(),
    extern_id: text("extern_id").notNull(),
    gu_id: text("gu_id"),
    oidc_sub: text("oidc_sub"),
  },
  (t) => [
    primaryKey({ columns: [t.person_id, t.quelle] }),
    uniqueIndex("ux_person_extern_svws")
      .on(t.extern_id)
      .where(sql`"quelle" = 'SVWS' AND "extern_id" IS NOT NULL AND "extern_id" <> ''`),
    uniqueIndex("ux_person_extern_oidc")
      .on(t.extern_id, t.oidc_sub)
      .where(
        sql`"quelle" = 'OIDC' AND "extern_id" IS NOT NULL AND "extern_id" <> '' AND "oidc_sub" IS NOT NULL AND "oidc_sub" <> ''`,
      ),
  ],
);

export const fach_extern = sqliteTable(
  "fach_extern",
  {
    quelle: text("quelle").notNull(),
    svws_fach_krz: text("svws_fach_krz").notNull(),
    fach_id: text("fach_id")
      .notNull()
      .references(() => fach.fach_id, { onDelete: "cascade" }),
    statistik_krz: text("statistik_krz"),
  },
  (t) => [primaryKey({ columns: [t.quelle, t.svws_fach_krz] })],
);

export const klasse_extern = sqliteTable(
  "klasse_extern",
  {
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    klassen_kuerzel: text("klassen_kuerzel").notNull(),
    jahrgang: text("jahrgang").notNull(),
    svws_klasse_id: integer("svws_klasse_id"),
    vklasse_kuerzel: text("vklasse_kuerzel"),
  },
  (t) => [primaryKey({ columns: [t.plan_id, t.klassen_kuerzel] })],
);

export const qualifikation_extern = sqliteTable(
  "qualifikation_extern",
  {
    quelle: text("quelle").notNull(),
    katalog_id: text("katalog_id").notNull(),
    qualifikation_id: text("qualifikation_id")
      .notNull()
      .references(() => qualifikation.qualifikation_id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.quelle, t.katalog_id] })],
);

// ---------------------------------------------------------------------------
// 7. Betriebs-, Vorgangs- und Steuerungstabellen (B5 4.3)
// ---------------------------------------------------------------------------

export const schule_einstellung = sqliteTable("schule_einstellung", {
  id: integer("id").primaryKey(),
  schulnummer: text("schulnummer").notNull().default(""),
  schulname: text("schulname").notNull().default("Muster-Schule"),
  schulform: text("schulform").notNull().default("GY"),
  geburtsdatum_abgang: integer("geburtsdatum_abgang", { mode: "boolean" }).notNull().default(false),
  probezeit_hinweis: integer("probezeit_hinweis", { mode: "boolean" }).notNull().default(false),
  selbstauskunft_aktiv: integer("selbstauskunft_aktiv", { mode: "boolean" }).notNull().default(false),
  gvp_anrechnung_kollegium: integer("gvp_anrechnung_kollegium", { mode: "boolean" }).notNull().default(false),
  saldo_toleranz_ch: integer("saldo_toleranz_ch").notNull().default(100),
  saldo_blocker_ch: integer("saldo_blocker_ch").notNull().default(300),
  uebungsdaten_aktiv: integer("uebungsdaten_aktiv", { mode: "boolean" }).notNull().default(true),
  stand: text("stand").notNull(),
});

export const variante_aenderung = sqliteTable("variante_aenderung", {
  aenderung_id: text("aenderung_id").primaryKey(),
  variante_plan_id: text("variante_plan_id")
    .notNull()
    .references(() => planstand.plan_id, { onDelete: "cascade" }),
  ziel_tabelle: text("ziel_tabelle").notNull(),
  ziel_id: text("ziel_id").notNull(),
  aktion: werte("aktion", W.VARIANTE_AKTIONEN).notNull(),
  payload_json: text("payload_json").notNull(),
  erstellt_am: text("erstellt_am").notNull(),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const uv_fassung = sqliteTable("uv_fassung", {
  fassung_id: text("fassung_id").primaryKey(),
  plan_id: text("plan_id")
    .notNull()
    .references(() => planstand.plan_id, { onDelete: "cascade" }),
  bezeichnung: text("bezeichnung").notNull(),
  erstellt_am: text("erstellt_am").notNull(),
  abzug_json: text("abzug_json").notNull(),
});

export const uv_konflikt_status = sqliteTable(
  "uv_konflikt_status",
  {
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    konflikt_key: text("konflikt_key").notNull(),
    lerngruppe_id: text("lerngruppe_id").references(() => lerngruppe.lerngruppe_id, { onDelete: "cascade" }),
    status: werte("status", W.UV_KONFLIKT_STATUS_WERTE).notNull().default("offen"),
    notiz: text("notiz"),
    aktualisiert_am: text("aktualisiert_am").notNull(),
    benutzer_kennung: text("benutzer_kennung").notNull(),
  },
  (t) => [primaryKey({ columns: [t.plan_id, t.konflikt_key] })],
);

export const import_entwurf = sqliteTable("import_entwurf", {
  entwurf_id: text("entwurf_id").primaryKey(),
  paket_sha256: text("paket_sha256").notNull(),
  modus: text("modus").notNull(), // aktualisieren | planung_zu_gueltig | rueckkontrolle
  ziel_plan_id: text("ziel_plan_id").notNull(),
  status: text("status").notNull().default("offen"), // offen | uebernommen | verworfen
  paket_json: text("paket_json").notNull(),
  antworten_json: text("antworten_json").notNull().default("{}"),
  erstellt_am: text("erstellt_am").notNull(),
  aktualisiert_am: text("aktualisiert_am").notNull(),
});

export const import_zuordnung = sqliteTable(
  "import_zuordnung",
  {
    typ: text("typ").notNull(),
    schluessel: text("schluessel").notNull(),
    antwort_json: text("antwort_json").notNull(),
    aktualisiert_am: text("aktualisiert_am").notNull(),
  },
  (t) => [primaryKey({ columns: [t.typ, t.schluessel] })],
);

export const besetzungsvorgang = sqliteTable("besetzungsvorgang", {
  vorgang_id: text("vorgang_id").primaryKey(),
  aufgabe_id: text("aufgabe_id")
    .notNull()
    .references(() => aufgabe.aufgabe_id, { onDelete: "cascade" }),
  plan_id: text("plan_id")
    .notNull()
    .references(() => planstand.plan_id, { onDelete: "cascade" }),
  status: werte("status", W.BESETZUNGSVORGANG_STATUS_WERTE).notNull(),
  ausschreibung_am: text("ausschreibung_am"),
  besetzt_ab: text("besetzt_ab"),
  uebergabe_bis: text("uebergabe_bis"),
  notiz: text("notiz"),
  erfasst_quelle: text("erfasst_quelle").notNull(),
  stand: text("stand").notNull(),
});

export const gvp_fassung = sqliteTable(
  "gvp_fassung",
  {
    fassung_id: text("fassung_id").primaryKey(),
    plan_id: text("plan_id")
      .notNull()
      .references(() => planstand.plan_id, { onDelete: "cascade" }),
    versionsnummer: text("versionsnummer").notNull(),
    stand: text("stand").notNull(),
    erstellt_am: text("erstellt_am"),
    abzug_json: text("abzug_json").notNull(),
    geprueft_am: text("geprueft_am"),
    benehmen_am: text("benehmen_am"),
    genehmigung_am: text("genehmigung_am"),
    aktenzeichen: text("aktenzeichen"),
    bemerkung: text("bemerkung"),
  },
  (t) => [uniqueIndex("ux_gvp_fassung_plan_version").on(t.plan_id, t.versionsnummer)],
);

export const rueckmeldung = sqliteTable("rueckmeldung", {
  rueckmeldung_id: text("rueckmeldung_id").primaryKey(),
  person_id: text("person_id")
    .notNull()
    .references(() => person.person_id, { onDelete: "cascade" }),
  bezug_typ: werte("bezug_typ", W.RUECKMELDUNG_BEZUG_TYPEN).notNull(),
  bezug_id: text("bezug_id").notNull(),
  text_inhalt: text("text_inhalt").notNull(),
  status: werte("status", W.RUECKMELDUNG_STATUS_WERTE).notNull().default("offen"),
  antwort_text: text("antwort_text"),
  erstellt_am: text("erstellt_am").notNull(),
  erledigt_am: text("erledigt_am"),
});

export const aenderungsprotokoll = sqliteTable("aenderungsprotokoll", {
  log_id: text("log_id").primaryKey(),
  zeitpunkt: text("zeitpunkt").notNull(),
  benutzer_kennung: text("benutzer_kennung").notNull(),
  tabelle: text("tabelle").notNull(),
  datensatz_id: text("datensatz_id").notNull(),
  aktion: text("aktion").notNull(),
  alt_wert_json: text("alt_wert_json"),
  neu_wert_json: text("neu_wert_json"),
});

export const svws_berichtigung = sqliteTable(
  "svws_berichtigung",
  {
    berichtigung_id: text("berichtigung_id").primaryKey(),
    plan_id: text("plan_id").references(() => planstand.plan_id, { onDelete: "cascade" }),
    schluessel: text("schluessel").notNull(),
    code: text("code").notNull(),
    text_inhalt: text("text_inhalt").notNull(),
    bezug: text("bezug"),
    quelle: werte("quelle", W.BERICHTIGUNG_QUELLEN).notNull().default("SVWS-Import"),
    status: werte("status", W.BERICHTIGUNG_STATUS_WERTE).notNull().default("offen"),
    erstellt_am: text("erstellt_am").notNull(),
    erledigt_am: text("erledigt_am"),
    erledigt_von: text("erledigt_von"),
    notiz: text("notiz"),
  },
  (t) => [
    uniqueIndex("ux_svws_berichtigung_plan_schluessel").on(t.plan_id, t.schluessel),
    uniqueIndex("ux_svws_berichtigung_null_plan_schluessel").on(t.schluessel).where(sql`"plan_id" IS NULL`),
  ],
);

export const portal_verbindung = sqliteTable("portal_verbindung", {
  id: integer("id").primaryKey(),
  portal_url: text("portal_url"),
  sync_token: text("sync_token"),
  kern_sign_jwk_json: text("kern_sign_jwk_json").notNull(),
  kern_enc_jwk_json: text("kern_enc_jwk_json").notNull(),
  portal_sign_pub_jwk_json: text("portal_sign_pub_jwk_json"),
  portal_enc_pub_jwk_json: text("portal_enc_pub_jwk_json"),
  portal_sign_fingerabdruck: text("portal_sign_fingerabdruck"),
  portal_enc_fingerabdruck: text("portal_enc_fingerabdruck"),
  kanal_id: text("kanal_id"),
  letzte_hin_nr: integer("letzte_hin_nr").notNull().default(0),
  letzte_rueck_nr: integer("letzte_rueck_nr").notNull().default(0),
  letzter_export_am: text("letzter_export_am"),
  letzter_import_am: text("letzter_import_am"),
  aktualisiert_am: text("aktualisiert_am").notNull(),
});

export const portal_kopplungscode = sqliteTable("portal_kopplungscode", {
  code_id: text("code_id").primaryKey(),
  person_id: text("person_id")
    .notNull()
    .references(() => person.person_id, { onDelete: "cascade" }),
  code_salt: text("code_salt").notNull().default(""),
  code_hash: text("code_hash").notNull().unique(),
  erwartete_kennung: text("erwartete_kennung"),
  gueltig_bis: text("gueltig_bis").notNull(),
  eingeloest_am: text("eingeloest_am"),
  erstellt_am: text("erstellt_am").notNull(),
}, (t) => [index("ix_portal_kopplungscode_person").on(t.person_id)]);

export const portal_paket_log = sqliteTable(
  "portal_paket_log",
  {
    eintrag_id: text("eintrag_id").primaryKey(),
    kanal_id: text("kanal_id").notNull().default(""),
    richtung: werte("richtung", W.PORTAL_RICHTUNGEN).notNull(),
    paket_nr: integer("paket_nr").notNull(),
    paket_sha256: text("paket_sha256").notNull(),
    personen_anzahl: integer("personen_anzahl").notNull().default(0),
    uebertragungsweg: werte("uebertragungsweg", W.PORTAL_UEBERTRAGUNGSWEGE).notNull(),
    zeitpunkt: text("zeitpunkt").notNull(),
    benutzer_kennung: text("benutzer_kennung").notNull(),
  },
  (t) => [uniqueIndex("ux_portal_paket_log_kanal_richtung_nr").on(t.kanal_id, t.richtung, t.paket_nr)],
);

// ---------------------------------------------------------------------------
// 8. Better Auth Tabellen (lokale Anmeldung + TOTP 2FA + OIDC)
// ---------------------------------------------------------------------------

export const user = sqliteTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  role: werte("role", W.BENUTZER_ROLLEN).notNull().default("schulleitung"),
  twoFactorEnabled: integer("two_factor_enabled", { mode: "boolean" }).default(false),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = sqliteTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const verification = sqliteTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
});

export const twoFactor = sqliteTable("two_factor", {
  id: text("id").primaryKey(),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  verified: integer("verified", { mode: "boolean" }).default(false),
  failedVerificationCount: integer("failed_verification_count").default(0),
  lockedUntil: integer("locked_until", { mode: "timestamp" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});
