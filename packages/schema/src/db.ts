import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  entferneIntegritaetsTrigger,
  protokolliereRegelverstoesse,
  setzeIntegritaetsTrigger,
} from "./integritaet.ts";
import * as schema from "./schema.ts";

export type FachwerkDb = BetterSQLite3Database<typeof schema>;

export interface FachwerkConnection {
  sqlite: Database.Database;
  db: FachwerkDb;
  dbPath: string;
}

const INITIAL_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS "planstand" (
  "plan_id" TEXT PRIMARY KEY NOT NULL,
  "halbjahr" TEXT NOT NULL,
  "gilt_ab" TEXT NOT NULL,
  "gilt_bis" TEXT NOT NULL,
  "art" TEXT NOT NULL,
  "basis_plan_id" TEXT REFERENCES "planstand"("plan_id"),
  "partner_plan_id" TEXT REFERENCES "planstand"("plan_id"),
  "bezeichnung" TEXT NOT NULL,
  "anrechnungskontingent_ch" INTEGER NOT NULL DEFAULT 0,
  "leitungszeit_ch" INTEGER NOT NULL DEFAULT 0,
  "stellen_soll_ch" INTEGER NOT NULL DEFAULT 0,
  "svws_planungsabschnitt_id" INTEGER,
  "version" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "prognoseszenario" (
  "szenario_id" TEXT PRIMARY KEY NOT NULL,
  "bezeichnung" TEXT NOT NULL,
  "beschreibung" TEXT,
  "ist_standard" INTEGER NOT NULL DEFAULT 0,
  "kurs_max_gk" INTEGER NOT NULL DEFAULT 28,
  "kurs_max_lk" INTEGER NOT NULL DEFAULT 24,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "eingangsprognose" (
  "szenario_id" TEXT NOT NULL REFERENCES "prognoseszenario"("szenario_id") ON DELETE CASCADE,
  "schuljahr" TEXT NOT NULL,
  "zuege" INTEGER NOT NULL,
  "schuelerzahl" INTEGER NOT NULL,
  "grundlage" TEXT NOT NULL,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("szenario_id", "schuljahr")
);

CREATE TABLE IF NOT EXISTS "uebergangsannahme" (
  "szenario_id" TEXT NOT NULL REFERENCES "prognoseszenario"("szenario_id") ON DELETE CASCADE,
  "ziel_jahrgang" TEXT NOT NULL,
  "verbleib_faktor" REAL NOT NULL DEFAULT 1.0,
  "zuzug_extern" INTEGER NOT NULL DEFAULT 0,
  "grundlage" TEXT NOT NULL,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("szenario_id", "ziel_jahrgang")
);

CREATE TABLE IF NOT EXISTS "fach" (
  "fach_id" TEXT PRIMARY KEY NOT NULL,
  "kuerzel" TEXT NOT NULL,
  "bezeichnung" TEXT NOT NULL,
  "faechergruppe" TEXT NOT NULL DEFAULT '',
  "aktiv" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "person" (
  "person_id" TEXT PRIMARY KEY NOT NULL,
  "kuerzel" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "vorname" TEXT NOT NULL DEFAULT '',
  "geburtsdatum" TEXT,
  "personalgruppe" TEXT NOT NULL DEFAULT 'Lehrkraft',
  "dienstherr" TEXT NOT NULL DEFAULT 'Land',
  "lehramt" TEXT,
  "status" TEXT,
  "amt" TEXT,
  "eintritt_schule" TEXT,
  "befristet_bis" TEXT,
  "abgang_voraussichtlich" TEXT,
  "abgang_art" TEXT,
  "abgang_sicherheit" TEXT,
  "ist_platzhalter" INTEGER NOT NULL DEFAULT 0,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "kapazitaet" (
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "gilt_ab" TEXT NOT NULL,
  "gilt_bis" TEXT NOT NULL,
  "einheit" TEXT NOT NULL DEFAULT 'Unterrichtsstunden',
  "umfang_ch" INTEGER NOT NULL DEFAULT 0,
  "ermaessigung_ch" INTEGER NOT NULL DEFAULT 0,
  "abwesenheit_ch" INTEGER NOT NULL DEFAULT 0,
  "mehrleistung_ch" INTEGER NOT NULL DEFAULT 0,
  "einsatzstatus" TEXT NOT NULL DEFAULT 'nur hier tätig',
  "andere_schule_ch" INTEGER NOT NULL DEFAULT 0,
  "zeilenart" TEXT NOT NULL DEFAULT 'importiert',
  "version" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("person_id", "plan_id", "gilt_ab")
);

CREATE TABLE IF NOT EXISTS "qualifikation" (
  "qualifikation_id" TEXT PRIMARY KEY NOT NULL,
  "bezeichnung" TEXT NOT NULL,
  "art" TEXT NOT NULL,
  "fach_id" TEXT REFERENCES "fach"("fach_id"),
  "stufe" TEXT,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "person_qualifikation" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "qualifikation_id" TEXT NOT NULL REFERENCES "qualifikation"("qualifikation_id") ON DELETE CASCADE,
  "nachweis" TEXT NOT NULL,
  "erworben_am" TEXT,
  "gueltig_bis" TEXT,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "schulprogrammziel" (
  "ziel_id" TEXT PRIMARY KEY NOT NULL,
  "bezeichnung" TEXT NOT NULL,
  "beschlossen_am" TEXT,
  "gueltig_bis" TEXT,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "aufgabe" (
  "aufgabe_id" TEXT PRIMARY KEY NOT NULL,
  "bezeichnung" TEXT NOT NULL,
  "art" TEXT NOT NULL,
  "funktionsart" TEXT,
  "gvp_bereich" TEXT,
  "gvp_sortierung" INTEGER,
  "aufgabenbeschreibung" TEXT,
  "uebergeordnete_aufgabe_id" TEXT REFERENCES "aufgabe"("aufgabe_id"),
  "fach_id" TEXT REFERENCES "fach"("fach_id"),
  "stufe" TEXT,
  "ziel_id" TEXT REFERENCES "schulprogrammziel"("ziel_id"),
  "fundstelle" TEXT,
  "besetzung_durch" TEXT,
  "asd_anrechnungsgrund" TEXT,
  "fuehrende_quelle" TEXT NOT NULL DEFAULT 'Werkzeug',
  "svws_funktion_id" INTEGER,
  "aktiv" INTEGER NOT NULL DEFAULT 1,
  "version" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "voraussetzung" (
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "qualifikation_id" TEXT NOT NULL REFERENCES "qualifikation"("qualifikation_id") ON DELETE CASCADE,
  "pflicht" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("aufgabe_id", "qualifikation_id")
);

CREATE TABLE IF NOT EXISTS "bedarf" (
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "soll_stunden_ch" INTEGER NOT NULL DEFAULT 0,
  "soll_personen" INTEGER,
  "soll_vertretung" INTEGER,
  "anrechnung_vorgesehen_ch" INTEGER NOT NULL DEFAULT 0,
  "anrechnung_aus" TEXT,
  "herkunft" TEXT NOT NULL DEFAULT 'Stundentafel',
  "sicherheit" TEXT NOT NULL DEFAULT 'feststehend',
  "berechnung" TEXT,
  "zeilenart" TEXT NOT NULL DEFAULT 'importiert',
  "version" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("aufgabe_id", "plan_id")
);

CREATE TABLE IF NOT EXISTS "stundentafel" (
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "jahrgang" TEXT NOT NULL,
  "gueltig_ab" TEXT NOT NULL,
  "wochenstunden_ch" INTEGER NOT NULL,
  "halbjahre" TEXT NOT NULL DEFAULT 'beide',
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("aufgabe_id", "jahrgang", "gueltig_ab")
);

CREATE TABLE IF NOT EXISTS "jahrgangsgeruest" (
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "jahrgang" TEXT NOT NULL,
  "schuelerzahl" INTEGER NOT NULL DEFAULT 0,
  "zuege" INTEGER,
  "grundlage" TEXT NOT NULL DEFAULT 'Ist',
  "zeilenart" TEXT NOT NULL DEFAULT 'importiert',
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("plan_id", "jahrgang")
);

CREATE TABLE IF NOT EXISTS "einsatz" (
  "einsatz_id" TEXT PRIMARY KEY NOT NULL,
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "unterrichtsstunden_ch" INTEGER NOT NULL DEFAULT 0,
  "doppelbesetzung_ch" INTEGER NOT NULL DEFAULT 0,
  "anrechnungsstunden_ch" INTEGER NOT NULL DEFAULT 0,
  "anrechnung_aus" TEXT,
  "rolle" TEXT NOT NULL DEFAULT 'Leitung',
  "detail" TEXT NOT NULL DEFAULT '',
  "beginnt_am" TEXT,
  "endet_am" TEXT,
  "zeilenart" TEXT NOT NULL DEFAULT 'geplant',
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ux_einsatz_fachlich"
  ON "einsatz" ("person_id", "aufgabe_id", "plan_id", "rolle", "detail");

CREATE TABLE IF NOT EXISTS "lerngruppe" (
  "lerngruppe_id" TEXT PRIMARY KEY NOT NULL,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "jahrgang" TEXT NOT NULL,
  "bezeichnung" TEXT NOT NULL,
  "kursart" TEXT NOT NULL,
  "wochenstunden_ch" INTEGER NOT NULL,
  "schuelerzahl" INTEGER,
  "gilt_in" TEXT NOT NULL DEFAULT 'beide',
  "kooperation" TEXT NOT NULL DEFAULT 'nein',
  "kooperationsschule" TEXT,
  "schiene" TEXT,
  "vorgaenger_id" TEXT REFERENCES "lerngruppe"("lerngruppe_id"),
  "zeilenart" TEXT NOT NULL DEFAULT 'importiert',
  "svws_lerngruppe_id" TEXT,
  "svws_kurzbez" TEXT,
  "klassen_kuerzel" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "wunsch" (
  "wunsch_id" TEXT PRIMARY KEY NOT NULL,
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "fach_id" TEXT REFERENCES "fach"("fach_id"),
  "aufgabe_id" TEXT REFERENCES "aufgabe"("aufgabe_id"),
  "lerngruppe_id" TEXT REFERENCES "lerngruppe"("lerngruppe_id"),
  "qualifikation_id" TEXT REFERENCES "qualifikation"("qualifikation_id"),
  "richtung" TEXT NOT NULL,
  "stufe" TEXT,
  "jahrgang" TEXT,
  "stunden_von_ch" INTEGER,
  "stunden_bis_ch" INTEGER,
  "ab_halbjahr" TEXT,
  "text_inhalt" TEXT,
  "erfasst_am" TEXT NOT NULL,
  "verfaellt_am" TEXT NOT NULL,
  "sichtbar_fuer" TEXT NOT NULL DEFAULT 'nur Schulleitung',
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "vereinbarung" (
  "vereinbarung_id" TEXT PRIMARY KEY NOT NULL,
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "ziel" TEXT NOT NULL,
  "unterstuetzung" TEXT NOT NULL,
  "termin" TEXT,
  "status" TEXT NOT NULL DEFAULT 'offen',
  "gespraech_am" TEXT NOT NULL,
  "von_beiden_bestaetigt" INTEGER NOT NULL DEFAULT 0,
  "ruecksprache_bis" TEXT,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "fachrahmen" (
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "fach_id" TEXT NOT NULL REFERENCES "fach"("fach_id") ON DELETE CASCADE,
  "stufe" TEXT NOT NULL DEFAULT 'alle',
  "stunden_soll_ch" INTEGER NOT NULL,
  "toleranz_ch" INTEGER NOT NULL DEFAULT 100,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("person_id", "plan_id", "fach_id", "stufe")
);

CREATE TABLE IF NOT EXISTS "fachschaftsstatus" (
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "fach_id" TEXT NOT NULL REFERENCES "fach"("fach_id") ON DELETE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'offen',
  "eingereicht_am" TEXT,
  "quelle_formular" TEXT,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("plan_id", "fach_id")
);

CREATE TABLE IF NOT EXISTS "zuteilung" (
  "lerngruppe_id" TEXT NOT NULL REFERENCES "lerngruppe"("lerngruppe_id") ON DELETE CASCADE,
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "ebene" TEXT NOT NULL,
  "gilt_ab" TEXT NOT NULL,
  "gilt_bis" TEXT NOT NULL,
  "wochenstunden_ch" INTEGER NOT NULL,
  "deputat_stunden_ch" INTEGER NOT NULL,
  "doppelbesetzung" INTEGER NOT NULL DEFAULT 0,
  "zeilenart" TEXT NOT NULL DEFAULT 'importiert',
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  PRIMARY KEY ("lerngruppe_id", "person_id", "ebene", "gilt_ab")
);

CREATE TABLE IF NOT EXISTS "person_extern" (
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "quelle" TEXT NOT NULL,
  "extern_id" TEXT NOT NULL,
  "gu_id" TEXT,
  "oidc_sub" TEXT,
  PRIMARY KEY ("person_id", "quelle")
);

CREATE TABLE IF NOT EXISTS "fach_extern" (
  "quelle" TEXT NOT NULL,
  "svws_fach_krz" TEXT NOT NULL,
  "fach_id" TEXT NOT NULL REFERENCES "fach"("fach_id") ON DELETE CASCADE,
  "statistik_krz" TEXT,
  PRIMARY KEY ("quelle", "svws_fach_krz")
);

CREATE TABLE IF NOT EXISTS "klasse_extern" (
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "klassen_kuerzel" TEXT NOT NULL,
  "jahrgang" TEXT NOT NULL,
  "svws_klasse_id" INTEGER,
  "vklasse_kuerzel" TEXT,
  PRIMARY KEY ("plan_id", "klassen_kuerzel")
);

CREATE TABLE IF NOT EXISTS "qualifikation_extern" (
  "quelle" TEXT NOT NULL,
  "katalog_id" TEXT NOT NULL,
  "qualifikation_id" TEXT NOT NULL REFERENCES "qualifikation"("qualifikation_id") ON DELETE CASCADE,
  PRIMARY KEY ("quelle", "katalog_id")
);

CREATE TABLE IF NOT EXISTS "schule_einstellung" (
  "id" INTEGER PRIMARY KEY NOT NULL,
  "schulnummer" TEXT NOT NULL DEFAULT '',
  "schulname" TEXT NOT NULL DEFAULT 'Muster-Schule',
  "schulform" TEXT NOT NULL DEFAULT 'GY',
  "geburtsdatum_abgang" INTEGER NOT NULL DEFAULT 0,
  "probezeit_hinweis" INTEGER NOT NULL DEFAULT 0,
  "selbstauskunft_aktiv" INTEGER NOT NULL DEFAULT 0,
  "gvp_anrechnung_kollegium" INTEGER NOT NULL DEFAULT 0,
  "saldo_toleranz_ch" INTEGER NOT NULL DEFAULT 100,
  "saldo_blocker_ch" INTEGER NOT NULL DEFAULT 300,
  "uebungsdaten_aktiv" INTEGER NOT NULL DEFAULT 1,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "variante_aenderung" (
  "aenderung_id" TEXT PRIMARY KEY NOT NULL,
  "variante_plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "ziel_tabelle" TEXT NOT NULL,
  "ziel_id" TEXT NOT NULL,
  "aktion" TEXT NOT NULL,
  "payload_json" TEXT NOT NULL,
  "erstellt_am" TEXT NOT NULL,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "uv_fassung" (
  "fassung_id" TEXT PRIMARY KEY NOT NULL,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "bezeichnung" TEXT NOT NULL,
  "erstellt_am" TEXT NOT NULL,
  "abzug_json" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "import_entwurf" (
  "entwurf_id" TEXT PRIMARY KEY NOT NULL,
  "paket_sha256" TEXT NOT NULL,
  "modus" TEXT NOT NULL,
  "ziel_plan_id" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'offen',
  "paket_json" TEXT NOT NULL,
  "antworten_json" TEXT NOT NULL DEFAULT '{}',
  "erstellt_am" TEXT NOT NULL,
  "aktualisiert_am" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "import_zuordnung" (
  "typ" TEXT NOT NULL,
  "schluessel" TEXT NOT NULL,
  "antwort_json" TEXT NOT NULL,
  "aktualisiert_am" TEXT NOT NULL,
  PRIMARY KEY ("typ", "schluessel")
);

CREATE TABLE IF NOT EXISTS "besetzungsvorgang" (
  "vorgang_id" TEXT PRIMARY KEY NOT NULL,
  "aufgabe_id" TEXT NOT NULL REFERENCES "aufgabe"("aufgabe_id") ON DELETE CASCADE,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "status" TEXT NOT NULL,
  "ausschreibung_am" TEXT,
  "besetzt_ab" TEXT,
  "uebergabe_bis" TEXT,
  "notiz" TEXT,
  "erfasst_quelle" TEXT NOT NULL,
  "stand" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "gvp_fassung" (
  "fassung_id" TEXT PRIMARY KEY NOT NULL,
  "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
  "versionsnummer" TEXT NOT NULL,
  "stand" TEXT NOT NULL,
  "abzug_json" TEXT NOT NULL,
  "geprueft_am" TEXT,
  "benehmen_am" TEXT,
  "genehmigung_am" TEXT,
  "aktenzeichen" TEXT,
  "bemerkung" TEXT
);

CREATE TABLE IF NOT EXISTS "rueckmeldung" (
  "rueckmeldung_id" TEXT PRIMARY KEY NOT NULL,
  "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
  "bezug_typ" TEXT NOT NULL,
  "bezug_id" TEXT NOT NULL,
  "text_inhalt" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'offen',
  "antwort_text" TEXT,
  "erstellt_am" TEXT NOT NULL,
  "erledigt_am" TEXT
);

CREATE TABLE IF NOT EXISTS "aenderungsprotokoll" (
  "log_id" TEXT PRIMARY KEY NOT NULL,
  "zeitpunkt" TEXT NOT NULL,
  "benutzer_kennung" TEXT NOT NULL,
  "tabelle" TEXT NOT NULL,
  "datensatz_id" TEXT NOT NULL,
  "aktion" TEXT NOT NULL,
  "alt_wert_json" TEXT,
  "neu_wert_json" TEXT
);

CREATE TABLE IF NOT EXISTS "user" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "email_verified" INTEGER NOT NULL DEFAULT 0,
  "image" TEXT,
  "role" TEXT NOT NULL DEFAULT 'schulleitung',
  "two_factor_enabled" INTEGER DEFAULT 0,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "session" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "expires_at" INTEGER NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL,
  "ip_address" TEXT,
  "user_agent" TEXT,
  "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "account" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "account_id" TEXT NOT NULL,
  "provider_id" TEXT NOT NULL,
  "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "access_token" TEXT,
  "refresh_token" TEXT,
  "id_token" TEXT,
  "access_token_expires_at" INTEGER,
  "refresh_token_expires_at" INTEGER,
  "scope" TEXT,
  "password" TEXT,
  "created_at" INTEGER NOT NULL,
  "updated_at" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "verification" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expires_at" INTEGER NOT NULL,
  "created_at" INTEGER,
  "updated_at" INTEGER
);

CREATE TABLE IF NOT EXISTS "two_factor" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "secret" TEXT NOT NULL,
  "backup_codes" TEXT NOT NULL,
  "verified" INTEGER DEFAULT 0,
  "failed_verification_count" INTEGER DEFAULT 0,
  "locked_until" INTEGER,
  "user_id" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);

DROP VIEW IF EXISTS "v_einsatz_unterricht";
`;

const VIEW_V2_CREATE_SQL = `CREATE VIEW "v_einsatz_unterricht" AS
WITH plan_lgs AS (
  SELECT
    p.plan_id AS ziel_plan_id,
    p.gilt_ab AS plan_ab,
    p.gilt_bis AS plan_bis,
    l.lerngruppe_id,
    l.aufgabe_id
  FROM planstand p
  LEFT JOIN planstand p_partner
    ON p.partner_plan_id IS NOT NULL
   AND p_partner.plan_id = p.partner_plan_id
   AND p_partner.art <> 'Variante'
  JOIN lerngruppe l
    ON l.plan_id = p.plan_id
    OR (p.art = 'Planung' AND p_partner.art = 'Planung' AND l.plan_id = p_partner.plan_id)
  WHERE p.art <> 'Variante'
    AND (
      (p.halbjahr LIKE '%-1' AND l.gilt_in IN ('beide', 'nur 1. HJ'))
      OR (p.halbjahr LIKE '%-2' AND l.gilt_in IN ('beide', 'nur 2. HJ'))
    )
),
-- Hauptentwurf 2.2: Die Sichten rechnen zum Halbjahresbeginn (kein Doppelzählen bei Wechsel zum 1. Nov.).
-- Wenn zum Halbjahresbeginn keine Zuteilung existiert, greift das früheste Segment im Halbjahr.
kandidaten AS (
  SELECT
    pl.ziel_plan_id,
    pl.aufgabe_id,
    pl.lerngruppe_id,
    pl.plan_ab,
    z.person_id,
    z.gilt_ab,
    z.gilt_bis,
    z.deputat_stunden_ch,
    z.doppelbesetzung,
    CASE WHEN z.gilt_ab <= pl.plan_ab AND z.gilt_bis >= pl.plan_ab THEN 1 ELSE 0 END AS aktiv_ab_beginn,
    CASE z.ebene
      WHEN 'Entscheidung der Schulleitung' THEN 3
      WHEN 'Vorbelegung der Schulleitung' THEN 2
      ELSE 1
    END AS prio
  FROM plan_lgs pl
  JOIN zuteilung z
    ON z.lerngruppe_id = pl.lerngruppe_id
   AND z.gilt_ab <= pl.plan_bis
   AND z.gilt_bis >= pl.plan_ab
),
stichtag_meta AS (
  SELECT
    ziel_plan_id,
    lerngruppe_id,
    doppelbesetzung,
    MAX(aktiv_ab_beginn) AS hat_beginn,
    MIN(gilt_ab) AS fruehestes_ab
  FROM kandidaten
  GROUP BY ziel_plan_id, lerngruppe_id, doppelbesetzung
),
wirksame_zeitscheibe AS (
  SELECT k.*
  FROM kandidaten k
  JOIN stichtag_meta sm
    ON sm.ziel_plan_id = k.ziel_plan_id
   AND sm.lerngruppe_id = k.lerngruppe_id
   AND sm.doppelbesetzung = k.doppelbesetzung
  WHERE (sm.hat_beginn = 1 AND k.aktiv_ab_beginn = 1)
     OR (sm.hat_beginn = 0 AND k.gilt_ab = sm.fruehestes_ab)
),
max_prio AS (
  SELECT ziel_plan_id, lerngruppe_id, doppelbesetzung, MAX(prio) AS best_prio
  FROM wirksame_zeitscheibe
  GROUP BY ziel_plan_id, lerngruppe_id, doppelbesetzung
)
SELECT
  r.person_id,
  r.aufgabe_id,
  r.ziel_plan_id AS plan_id,
  SUM(CASE WHEN r.doppelbesetzung = 0 THEN r.deputat_stunden_ch ELSE 0 END) AS unterrichtsstunden_ch,
  SUM(CASE WHEN r.doppelbesetzung = 1 THEN r.deputat_stunden_ch ELSE 0 END) AS doppelbesetzung_ch
FROM wirksame_zeitscheibe r
JOIN max_prio m
  ON m.ziel_plan_id = r.ziel_plan_id
 AND m.lerngruppe_id = r.lerngruppe_id
 AND m.doppelbesetzung = r.doppelbesetzung
 AND m.best_prio = r.prio
GROUP BY r.person_id, r.aufgabe_id, r.ziel_plan_id`;

const VIEW_V2_SQL = `
DROP VIEW IF EXISTS "v_einsatz_unterricht";
${VIEW_V2_CREATE_SQL};
`;

export interface SchemaMigration {
  version: number;
  name: string;
  sql?: string;
  run?: (sqlite: Database.Database) => void;
}

export const SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  { version: 1, name: "001_initial_schema", sql: INITIAL_MIGRATION_SQL },
  { version: 2, name: "002_v_einsatz_unterricht_zeitscheiben", sql: VIEW_V2_SQL },
  {
    version: 3,
    name: "003_stufe2_uv_klaerung_und_bemerkung",
    run: (sqlite) => {
      const cols = sqlite.prepare(`PRAGMA table_info("zuteilung")`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === "bemerkung")) {
        sqlite.exec(`ALTER TABLE "zuteilung" ADD COLUMN "bemerkung" TEXT;`);
      }
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS "uv_konflikt_status" (
          "plan_id" TEXT NOT NULL REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
          "konflikt_key" TEXT NOT NULL,
          "lerngruppe_id" TEXT REFERENCES "lerngruppe"("lerngruppe_id") ON DELETE CASCADE,
          "status" TEXT NOT NULL DEFAULT 'offen',
          "notiz" TEXT,
          "aktualisiert_am" TEXT NOT NULL,
          "benutzer_kennung" TEXT NOT NULL,
          PRIMARY KEY ("plan_id", "konflikt_key")
        );
      `);
    },
  },
  {
    version: 4,
    name: "004_stufe3_svws_berichtigung",
    run: (sqlite) => {
      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS "svws_berichtigung" (
          "berichtigung_id" TEXT PRIMARY KEY NOT NULL,
          "plan_id" TEXT REFERENCES "planstand"("plan_id") ON DELETE CASCADE,
          "schluessel" TEXT NOT NULL,
          "code" TEXT NOT NULL,
          "text_inhalt" TEXT NOT NULL,
          "bezug" TEXT,
          "quelle" TEXT NOT NULL DEFAULT 'SVWS-Import',
          "status" TEXT NOT NULL DEFAULT 'offen',
          "erstellt_am" TEXT NOT NULL,
          "erledigt_am" TEXT,
          "erledigt_von" TEXT,
          "notiz" TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "ux_svws_berichtigung_plan_schluessel"
          ON "svws_berichtigung" ("plan_id", "schluessel");
      `);
    },
  },
  {
    version: 5,
    name: "005_stufe3_gvp_und_berichtigung_haertung",
    run: (sqlite) => {
      // P2-1: Partieller Unique-Index für globale Berichtigungen ohne plan_id (vorher ggf. Duplikate bereinigen)
      sqlite.exec(`
        DELETE FROM "svws_berichtigung"
        WHERE "plan_id" IS NULL
          AND rowid NOT IN (
            SELECT MIN(rowid) FROM "svws_berichtigung" WHERE "plan_id" IS NULL GROUP BY "schluessel"
          );
        CREATE UNIQUE INDEX IF NOT EXISTS "ux_svws_berichtigung_null_plan_schluessel"
          ON "svws_berichtigung" ("schluessel")
          WHERE "plan_id" IS NULL;
      `);

      // N-1 / P1-10 / P2-15: Erstellungszeitstempel, Duplikatbereinigung, Unique-Index & Unveränderlichkeits-Trigger auf gvp_fassung
      sqlite.exec(`DROP TRIGGER IF EXISTS "trg_gvp_fassung_abzug_immutable";`);

      const gvpCols = sqlite.prepare(`PRAGMA table_info("gvp_fassung")`).all() as Array<{ name: string }>;
      if (!gvpCols.some((c) => c.name === "erstellt_am")) {
        sqlite.exec(`ALTER TABLE "gvp_fassung" ADD COLUMN "erstellt_am" TEXT;`);
      }
      sqlite.exec(
        `UPDATE "gvp_fassung" SET "erstellt_am" = "stand" || 'T00:00:00.000Z' WHERE "erstellt_am" IS NULL;`,
      );

      // Eventuelle doppelte (plan_id, versionsnummer) vor dem Unique-Index deterministisch umbenennen
      const fassungen = sqlite
        .prepare(
          `SELECT "fassung_id", "plan_id", "versionsnummer" FROM "gvp_fassung"
           ORDER BY "plan_id", "stand", "erstellt_am", "fassung_id"`,
        )
        .all() as Array<{ fassung_id: string; plan_id: string; versionsnummer: string }>;
      const seenPerPlan = new Map<string, Set<string>>();
      const updVersion = sqlite.prepare(`UPDATE "gvp_fassung" SET "versionsnummer" = ? WHERE "fassung_id" = ?`);
      for (const f of fassungen) {
        const used = seenPerPlan.get(f.plan_id) ?? new Set<string>();
        seenPerPlan.set(f.plan_id, used);
        if (!used.has(f.versionsnummer)) {
          used.add(f.versionsnummer);
          continue;
        }
        let n = 2;
        let candidate = `${f.versionsnummer}-dup-${n}`;
        while (used.has(candidate)) {
          n += 1;
          candidate = `${f.versionsnummer}-dup-${n}`;
        }
        updVersion.run(candidate, f.fassung_id);
        used.add(candidate);
      }

      sqlite.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS "ux_gvp_fassung_plan_version"
          ON "gvp_fassung" ("plan_id", "versionsnummer");
        CREATE TRIGGER "trg_gvp_fassung_abzug_immutable"
        BEFORE UPDATE OF "abzug_json", "plan_id", "versionsnummer", "stand", "erstellt_am" ON "gvp_fassung"
        BEGIN
          SELECT RAISE(ABORT, 'GVP-Fassung ist unveraenderlich');
        END;
      `);
    },
  },
  {
    version: 6,
    name: "006_stufe4_portal_und_vereinbarung",
    run: (sqlite) => {
      const pqCols = sqlite.prepare(`PRAGMA table_info("person_qualifikation")`).all() as Array<{ name: string }>;
      if (!pqCols.some((c) => c.name === "sichtbar_fuer")) {
        sqlite.exec(`ALTER TABLE "person_qualifikation" ADD COLUMN "sichtbar_fuer" TEXT;`);
      }

      const wCols = sqlite.prepare(`PRAGMA table_info("wunsch")`).all() as Array<{ name: string }>;
      if (!wCols.some((c) => c.name === "herkunft_paket_nr")) {
        sqlite.exec(`ALTER TABLE "wunsch" ADD COLUMN "herkunft_paket_nr" INTEGER;`);
      }
      if (!wCols.some((c) => c.name === "herkunft_sign_fingerabdruck")) {
        sqlite.exec(`ALTER TABLE "wunsch" ADD COLUMN "herkunft_sign_fingerabdruck" TEXT;`);
      }

      const vCols = sqlite.prepare(`PRAGMA table_info("vereinbarung")`).all() as Array<{ name: string }>;
      if (!vCols.some((c) => c.name === "sl_bestaetigt_am")) {
        sqlite.exec(`ALTER TABLE "vereinbarung" ADD COLUMN "sl_bestaetigt_am" TEXT;`);
      }
      if (!vCols.some((c) => c.name === "lk_bestaetigt_am")) {
        sqlite.exec(`ALTER TABLE "vereinbarung" ADD COLUMN "lk_bestaetigt_am" TEXT;`);
      }
      if (!vCols.some((c) => c.name === "inhalt_hash")) {
        sqlite.exec(`ALTER TABLE "vereinbarung" ADD COLUMN "inhalt_hash" TEXT NOT NULL DEFAULT '';`);
      }
      if (!vCols.some((c) => c.name === "herkunft_paket_nr")) {
        sqlite.exec(`ALTER TABLE "vereinbarung" ADD COLUMN "herkunft_paket_nr" INTEGER;`);
      }
      if (!vCols.some((c) => c.name === "herkunft_sign_fingerabdruck")) {
        sqlite.exec(`ALTER TABLE "vereinbarung" ADD COLUMN "herkunft_sign_fingerabdruck" TEXT;`);
      }
      if (!vCols.some((c) => c.name === "version")) {
        sqlite.exec(`ALTER TABLE "vereinbarung" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;`);
      }

      // Bestehende Vereinbarungen deterministisch mit inhalt_hash & Bestätigungszeitpunkten nachziehen.
      // Hinweis (P2-7): Bei bereits vor Migration v6 als `von_beiden_bestaetigt = 1` importierten
      // Bestandsdaten wird `lk_bestaetigt_am` historisch aus `stand`/`gespraech_am` abgeleitet (keine Portal-Signatur).
      const rows = sqlite
        .prepare(
          `SELECT "vereinbarung_id", "person_id", "aufgabe_id", "ziel", "unterstuetzung", "termin",
                  "status", "gespraech_am", "von_beiden_bestaetigt", "ruecksprache_bis", "stand",
                  "sl_bestaetigt_am", "lk_bestaetigt_am"
           FROM "vereinbarung"`,
        )
        .all() as Array<{
        vereinbarung_id: string;
        person_id: string;
        aufgabe_id: string;
        ziel: string;
        unterstuetzung: string;
        termin: string | null;
        status: string;
        gespraech_am: string;
        von_beiden_bestaetigt: number;
        ruecksprache_bis: string | null;
        stand: string;
        sl_bestaetigt_am: string | null;
        lk_bestaetigt_am: string | null;
      }>;
      const upd = sqlite.prepare(
        `UPDATE "vereinbarung"
         SET "inhalt_hash" = ?, "sl_bestaetigt_am" = ?, "lk_bestaetigt_am" = ?
         WHERE "vereinbarung_id" = ?`,
      );
      for (const r of rows) {
        const kanonisch = JSON.stringify({
          person_id: r.person_id,
          aufgabe_id: r.aufgabe_id,
          ziel: r.ziel.trim(),
          unterstuetzung: r.unterstuetzung.trim(),
          termin: r.termin ?? null,
          status: r.status,
          gespraech_am: r.gespraech_am,
          ruecksprache_bis: r.ruecksprache_bis ?? null,
        });
        const hash = crypto.createHash("sha256").update(kanonisch, "utf8").digest("hex");
        const fallbackTs = `${r.stand || r.gespraech_am}T00:00:00.000Z`;
        const slTs = r.sl_bestaetigt_am ?? fallbackTs;
        const lkTs = r.lk_bestaetigt_am ?? (r.von_beiden_bestaetigt ? fallbackTs : null);
        upd.run(hash, slTs, lkTs, r.vereinbarung_id);
      }

      sqlite.exec(`
        CREATE TABLE IF NOT EXISTS "portal_verbindung" (
          "id" INTEGER PRIMARY KEY NOT NULL CHECK ("id" = 1),
          "portal_url" TEXT,
          "sync_token" TEXT,
          "kern_sign_jwk_json" TEXT NOT NULL,
          "kern_enc_jwk_json" TEXT NOT NULL,
          "portal_sign_pub_jwk_json" TEXT,
          "portal_enc_pub_jwk_json" TEXT,
          "portal_sign_fingerabdruck" TEXT,
          "portal_enc_fingerabdruck" TEXT,
          "kanal_id" TEXT,
          "letzte_hin_nr" INTEGER NOT NULL DEFAULT 0,
          "letzte_rueck_nr" INTEGER NOT NULL DEFAULT 0,
          "letzter_export_am" TEXT,
          "letzter_import_am" TEXT,
          "aktualisiert_am" TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS "portal_kopplungscode" (
          "code_id" TEXT PRIMARY KEY NOT NULL,
          "person_id" TEXT NOT NULL REFERENCES "person"("person_id") ON DELETE CASCADE,
          "code_salt" TEXT NOT NULL DEFAULT '',
          "code_hash" TEXT NOT NULL UNIQUE,
          "erwartete_kennung" TEXT,
          "gueltig_bis" TEXT NOT NULL,
          "eingeloest_am" TEXT,
          "erstellt_am" TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS "portal_paket_log" (
          "eintrag_id" TEXT PRIMARY KEY NOT NULL,
          "kanal_id" TEXT NOT NULL DEFAULT '',
          "richtung" TEXT NOT NULL,
          "paket_nr" INTEGER NOT NULL,
          "paket_sha256" TEXT NOT NULL,
          "personen_anzahl" INTEGER NOT NULL DEFAULT 0,
          "uebertragungsweg" TEXT NOT NULL,
          "zeitpunkt" TEXT NOT NULL,
          "benutzer_kennung" TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS "ix_portal_kopplungscode_person"
          ON "portal_kopplungscode" ("person_id");
        CREATE UNIQUE INDEX IF NOT EXISTS "ux_portal_paket_log_kanal_richtung_nr"
          ON "portal_paket_log" ("kanal_id", "richtung", "paket_nr");
      `);
    },
  },
  {
    version: 7,
    name: "007_indizes_und_integritaetsregeln",
    run: (sqlite) => {
      // Beide Spalten werden beim Löschen jeder einzelnen Lerngruppe durchsucht (Fremdschlüsselprüfung und
      // Umhängen beim Übergang Planung -> gültig). Ohne Index wächst der Aufwand quadratisch mit dem Bestand.
      sqlite.exec(`
        CREATE INDEX IF NOT EXISTS "ix_lerngruppe_vorgaenger" ON "lerngruppe" ("vorgaenger_id");
        CREATE INDEX IF NOT EXISTS "ix_wunsch_lerngruppe" ON "wunsch" ("lerngruppe_id");
      `);
      // Bestandsprüfung und Prüf-Trigger laufen zentral am Ende von runMigrations, nachdem alle anstehenden
      // Migrationen (einschließlich späterer v8+-Datenmigrationen) abgeschlossen sind.
    },
  },
  {
    version: 8,
    name: "008_datenstruktur_haertung_v8",
    run: (sqlite) => {
      const zeitpunkt = new Date().toISOString();
      const protokolliereDuplikat = sqlite.prepare(
        `INSERT INTO "aenderungsprotokoll"
           ("log_id", "zeitpunkt", "benutzer_kennung", "tabelle", "datensatz_id", "aktion", "alt_wert_json", "neu_wert_json")
         VALUES (?, ?, 'System', 'person_extern', 'Migration 008', 'bestandspruefung_duplikat', NULL, ?)`,
      );
      const loescheExternRow = sqlite.prepare(`DELETE FROM "person_extern" WHERE rowid = ?`);
      let dupLaufNr = 0;

      // 1a. Doppelte SVWS-Zuordnungen (quelle = 'SVWS', nicht-leere extern_id) deterministisch bereinigen:
      // älteste Zuordnung (kleinste rowid, bei Gleichstand person_id) behalten; Person selbst bleibt erhalten.
      const svwsDoppelte = sqlite
        .prepare(
          `SELECT "extern_id"
           FROM "person_extern"
           WHERE "quelle" = 'SVWS' AND "extern_id" IS NOT NULL AND "extern_id" <> ''
           GROUP BY "extern_id"
           HAVING COUNT(*) > 1
           ORDER BY "extern_id"`,
        )
        .all() as Array<{ extern_id: string }>;

      const selSvwsGruppe = sqlite.prepare(
        `SELECT rowid AS "rid", "person_id"
         FROM "person_extern"
         WHERE "quelle" = 'SVWS' AND "extern_id" = ?
         ORDER BY rowid ASC, "person_id" ASC`,
      );

      for (const grp of svwsDoppelte) {
        const zeilen = selSvwsGruppe.all(grp.extern_id) as Array<{ rid: number; person_id: string }>;
        if (zeilen.length < 2) continue;
        const [behalten, ...entfernen] = zeilen;
        for (const z of entfernen) {
          loescheExternRow.run(z.rid);
        }
        dupLaufNr += 1;
        protokolliereDuplikat.run(
          `LOG_Migration_008_DUP_${String(dupLaufNr).padStart(2, "0")}`,
          zeitpunkt,
          JSON.stringify({
            quelle: "SVWS",
            extern_id: grp.extern_id,
            behalten_person_id: behalten!.person_id,
            entfernte_person_ids: entfernen.map((e) => e.person_id),
          }),
        );
      }

      // 1b. Doppelte OIDC-Zuordnungen (quelle = 'OIDC', Paar (extern_id = provider_id, oidc_sub)) deterministisch bereinigen.
      // Im Protokoll erscheint niemals das rohe oidc_sub, sondern ausschließlich ein gekürzter SHA-256-Hash.
      const oidcDoppelte = sqlite
        .prepare(
          `SELECT "extern_id", "oidc_sub"
           FROM "person_extern"
           WHERE "quelle" = 'OIDC'
             AND "extern_id" IS NOT NULL AND "extern_id" <> ''
             AND "oidc_sub" IS NOT NULL AND "oidc_sub" <> ''
           GROUP BY "extern_id", "oidc_sub"
           HAVING COUNT(*) > 1
           ORDER BY "extern_id", "oidc_sub"`,
        )
        .all() as Array<{ extern_id: string; oidc_sub: string }>;

      const selOidcGruppe = sqlite.prepare(
        `SELECT rowid AS "rid", "person_id"
         FROM "person_extern"
         WHERE "quelle" = 'OIDC' AND "extern_id" = ? AND "oidc_sub" = ?
         ORDER BY rowid ASC, "person_id" ASC`,
      );

      for (const grp of oidcDoppelte) {
        const zeilen = selOidcGruppe.all(grp.extern_id, grp.oidc_sub) as Array<{ rid: number; person_id: string }>;
        if (zeilen.length < 2) continue;
        const [behalten, ...entfernen] = zeilen;
        for (const z of entfernen) {
          loescheExternRow.run(z.rid);
        }
        dupLaufNr += 1;
        const subHash = crypto.createHash("sha256").update(grp.oidc_sub).digest("hex").slice(0, 16);
        protokolliereDuplikat.run(
          `LOG_Migration_008_DUP_${String(dupLaufNr).padStart(2, "0")}`,
          zeitpunkt,
          JSON.stringify({
            quelle: "OIDC",
            provider_id: grp.extern_id,
            sub_hash: subHash,
            behalten_person_id: behalten!.person_id,
            entfernte_person_ids: entfernen.map((e) => e.person_id),
          }),
        );
      }

      // 1c. Partielle Unique-Indizes für externe Kennungen anlegen
      sqlite.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS "ux_person_extern_svws"
          ON "person_extern" ("extern_id")
          WHERE "quelle" = 'SVWS' AND "extern_id" IS NOT NULL AND "extern_id" <> '';
        CREATE UNIQUE INDEX IF NOT EXISTS "ux_person_extern_oidc"
          ON "person_extern" ("extern_id", "oidc_sub")
          WHERE "quelle" = 'OIDC' AND "extern_id" IS NOT NULL AND "extern_id" <> ''
            AND "oidc_sub" IS NOT NULL AND "oidc_sub" <> '';
      `);

      // 2. Vereinheitlichung des Anrechnungstopfs ('zweckgebundene Zuweisung' -> 'zweckgebunden');
      // die Prüf-Trigger werden zentral am Ende von runMigrations neu angelegt.
      sqlite.exec(`
        UPDATE "bedarf"
        SET "anrechnung_aus" = 'zweckgebunden'
        WHERE "anrechnung_aus" = 'zweckgebundene Zuweisung';
        UPDATE "einsatz"
        SET "anrechnung_aus" = 'zweckgebunden'
        WHERE "anrechnung_aus" = 'zweckgebundene Zuweisung';
      `);
    },
  },
];

export const CURRENT_SCHEMA_VERSION = SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1]!.version;

export interface RunMigrationsOptions {
  /** Optionale Migrationsliste (Standard: SCHEMA_MIGRATIONS; z. B. für Simulationstests). */
  migrations?: readonly SchemaMigration[];
  /** Optionales Drizzle-Schema für Bestandsprüfung und Prüf-Trigger (Standard: aktuelles Schema). */
  schema?: Record<string, unknown>;
}

export function getSchemaVersion(sqlite: Database.Database): number {
  return Number(sqlite.pragma("user_version", { simple: true }) ?? 0);
}

/**
 * Hält Views idempotent auf aktuellem Stand: Views sind datenfrei und werden deshalb
 * ohne Schema-Versionskonflikt erneuert, sobald ihre Definition in sqlite_master abweicht.
 */
function ensureCurrentViews(sqlite: Database.Database): void {
  if (sqlite.readonly || Number(sqlite.pragma("query_only", { simple: true }) ?? 0) !== 0) {
    return;
  }
  const existing = sqlite
    .prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'v_einsatz_unterricht'`)
    .get() as { sql: string | null } | undefined;
  if ((existing?.sql ?? "").trim() === VIEW_V2_CREATE_SQL.trim()) {
    return;
  }
  withImmediateTransaction(sqlite, () => {
    sqlite.exec(VIEW_V2_SQL);
  });
}

/** Führt ausstehende, versionierte SQL-Migrationen atomar & race-frei (BEGIN IMMEDIATE) aus. */
export function runMigrations(sqlite: Database.Database, options?: RunMigrationsOptions): number {
  const migrations = options?.migrations ?? SCHEMA_MIGRATIONS;
  const targetSchema = options?.schema;
  if (migrations.length === 0) {
    return getSchemaVersion(sqlite);
  }
  const targetVersion = migrations[migrations.length - 1]!.version;
  let current = getSchemaVersion(sqlite);
  if (current > targetVersion) {
    throw new Error(
      `Datenbank-Schemaversion (${current}) ist neuer als diese Programmversion (${targetVersion}).`,
    );
  }
  if (current === targetVersion) {
    if (!options?.migrations || current >= 2) {
      ensureCurrentViews(sqlite);
    }
    return current;
  }
  withImmediateTransaction(sqlite, () => {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS "schema_migrations" (
        "version" INTEGER PRIMARY KEY NOT NULL,
        "name" TEXT NOT NULL,
        "applied_at" TEXT NOT NULL
      );
    `);
    const startVersion = getSchemaVersion(sqlite);
    let live = startVersion;
    if (startVersion < targetVersion) {
      // Vorhandene Prüf-Trigger vor den Migrationen entfernen, damit Datenmigrationen (z. B. geänderte
      // Wertelisten ab v8) nicht an Triggern einer älteren Schema-Version scheitern.
      entferneIntegritaetsTrigger(sqlite);
      for (const mig of migrations) {
        if (mig.version <= live) continue;
        if (mig.run) {
          mig.run(sqlite);
        } else if (mig.sql) {
          sqlite.exec(mig.sql);
        }
        sqlite
          .prepare(`INSERT OR REPLACE INTO "schema_migrations" ("version", "name", "applied_at") VALUES (?, ?, ?)`)
          .run(mig.version, mig.name, new Date().toISOString());
        sqlite.pragma(`user_version = ${mig.version}`);
        live = mig.version;
      }
      if (live >= 7) {
        // Bestandszeilen bleiben unverändert; beim erstmaligen Anheben einer Bestandsdatenbank auf >= v7
        // werden verbleibende Abweichungen erst nach Abschluss aller anstehenden Migrationen protokolliert.
        if (startVersion > 0 && startVersion < 7) {
          protokolliereRegelverstoesse(sqlite, "Migration 007", targetSchema);
        }
        setzeIntegritaetsTrigger(sqlite, targetSchema);
      }
    }
    const fkErrs = sqlite.pragma("foreign_key_check") as unknown[];
    if (fkErrs.length > 0) {
      throw new Error(`Fremdschlüsselprüfung nach Migration v${live} fehlgeschlagen (${fkErrs.length} Fehler).`);
    }
    current = live;
  });
  if (!options?.migrations || current >= 2) {
    ensureCurrentViews(sqlite);
  }
  return current;
}

export function openFachwerkDb(dbPath: string): FachwerkConnection {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  if (dbPath !== ":memory:") {
    try {
      fs.chmodSync(dbPath, 0o600);
    } catch {
      // Dateisysteme ohne POSIX-Chmod tolerieren
    }
  }
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("secure_delete = ON");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = FULL");
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, dbPath };
}

/** Schreibtransaktion mit BEGIN IMMEDIATE gegen SQLite-Upgrade-Deadlocks. */
export function withImmediateTransaction<T>(sqlite: Database.Database, fn: () => T): T {
  const tx = sqlite.transaction(fn);
  return tx.immediate();
}

export interface BackupVerificationResult {
  backupPath: string;
  sizeBytes: number;
  integrityOk: boolean;
  foreignKeyErrors: number;
}

export interface BackupOptions {
  /** Wenn gesetzt, werden im Zielordner höchstens so viele passende .sqlite-Sicherungen behalten. */
  maxBackups?: number;
  /** Optionales Dateinamen-Präfix für die Rotation (schützt andere Sicherungen wie manuelle oder vor-import). */
  prefix?: string;
}

/** Konsistente Sicherung per VACUUM INTO (nie rohe Dateikopie!), 0600-Rechte, Integritäts- & FK-Prüfung. */
export function createVerifiedBackup(
  sqlite: Database.Database,
  targetPath: string,
  options?: BackupOptions,
): BackupVerificationResult {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
  const escaped = targetPath.replace(/'/g, "''");
  try {
    sqlite.exec(`VACUUM INTO '${escaped}'`);
    try {
      fs.chmodSync(targetPath, 0o600);
    } catch {
      // Dateisysteme ohne POSIX-Chmod tolerieren
    }

    const checkDb = new Database(targetPath, { readonly: true });
    try {
      const integrity = checkDb.pragma("integrity_check") as Array<{ integrity_check: string }>;
      const integrityOk = integrity.length === 1 && integrity[0]?.integrity_check === "ok";
      const fkErrors = checkDb.pragma("foreign_key_check") as unknown[];
      const stat = fs.statSync(targetPath);
      if (!integrityOk || fkErrors.length > 0) {
        throw new Error(
          `Backup-Prüfung fehlgeschlagen: integrity=${JSON.stringify(integrity)}, fkErrors=${fkErrors.length}`,
        );
      }

      if (options?.maxBackups && options.maxBackups > 0) {
        const all: Array<{ p: string; mtime: number }> = [];
        for (const f of fs.readdirSync(dir)) {
          if (!f.endsWith(".sqlite") || (options.prefix && !f.startsWith(options.prefix))) continue;
          const p = path.join(dir, f);
          try {
            const lstat = fs.lstatSync(p);
            if (!lstat.isFile()) continue;
            all.push({ p, mtime: lstat.mtimeMs });
          } catch {
            // Defekte oder zwischenzeitlich entfernte Einträge dürfen die frische Sicherung nicht abbrechen
          }
        }
        all.sort((a, b) => b.mtime - a.mtime);
        for (const stale of all.slice(options.maxBackups)) {
          if (stale.p !== targetPath) {
            try {
              fs.unlinkSync(stale.p);
            } catch {
              // Ignorieren
            }
          }
        }
      }

      return {
        backupPath: targetPath,
        sizeBytes: stat.size,
        integrityOk,
        foreignKeyErrors: fkErrors.length,
      };
    } finally {
      checkDb.close();
    }
  } catch (err) {
    if (fs.existsSync(targetPath)) {
      try {
        fs.unlinkSync(targetPath);
      } catch {
        // Ignorieren
      }
    }
    throw err;
  }
}

/**
 * Wiederherstellung eines VACUUM-INTO-Backups an einen Zielpfad inkl. Verifikation.
 * Verweigert das Überschreiben, solange ein anderer Prozess/eine offene Verbindung die Zieldatenbank hält.
 */
export function restoreVerifiedBackup(
  backupPath: string,
  targetDbPath: string,
): BackupVerificationResult {
  const src = new Database(backupPath, { readonly: true });
  try {
    const integrity = src.pragma("integrity_check") as Array<{ integrity_check: string }>;
    if (!(integrity.length === 1 && integrity[0]?.integrity_check === "ok")) {
      throw new Error("Quelldatei der Wiederherstellung ist nicht integer.");
    }
    const fkErrors = src.pragma("foreign_key_check") as unknown[];
    if (fkErrors.length > 0) {
      throw new Error(`Quelldatei hat ${fkErrors.length} Fremdschlüsselfehler.`);
    }
  } finally {
    src.close();
  }

  // Sperrprüfung gegen Überschreiben einer laufenden Datenbank (auch bei völlig untätiger WAL-Verbindung!)
  if (fs.existsSync(targetDbPath)) {
    let probe: Database.Database | null = null;
    try {
      probe = new Database(targetDbPath, { timeout: 50 });
      probe.pragma("busy_timeout = 50");
      // Im WAL-Modus schlägt der Wechsel auf DELETE mit SQLITE_BUSY fehl, solange auch nur eine
      // andere (selbst untätige) Verbindung die DB noch geöffnet hält.
      const prevMode = String(probe.pragma("journal_mode", { simple: true })).toLowerCase();
      if (prevMode === "wal") {
        const nextMode = String(probe.pragma("journal_mode = DELETE", { simple: true })).toLowerCase();
        if (nextMode !== "delete") {
          throw new Error("WAL_IN_USE");
        }
      }
      probe.exec("BEGIN EXCLUSIVE");
      probe.exec("ROLLBACK");
    } catch {
      throw new Error(
        "Wiederherstellung abgebrochen: Zieldatenbank wird aktiv verwendet oder ist noch geöffnet. Bitte zuerst den Fachwerk-Dienst stoppen.",
      );
    } finally {
      probe?.close();
    }
  }

  fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
  for (const suffix of ["", "-wal", "-shm"]) {
    const p = `${targetDbPath}${suffix}`;
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  fs.copyFileSync(backupPath, targetDbPath);
  try {
    fs.chmodSync(targetDbPath, 0o600);
  } catch {
    // Ignorieren
  }
  const check = openFachwerkDb(targetDbPath);
  try {
    const integrity = check.sqlite.pragma("integrity_check") as Array<{ integrity_check: string }>;
    const fkErrors = check.sqlite.pragma("foreign_key_check") as unknown[];
    const stat = fs.statSync(targetDbPath);
    return {
      backupPath: targetDbPath,
      sizeBytes: stat.size,
      integrityOk: integrity.length === 1 && integrity[0]?.integrity_check === "ok",
      foreignKeyErrors: fkErrors.length,
    };
  } finally {
    check.sqlite.close();
  }
}
