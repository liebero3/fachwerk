import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createVerifiedBackup,
  findeRegelverstoesse,
  getSchemaVersion,
  openFachwerkDb,
  restoreVerifiedBackup,
  runMigrations,
  SCHEMA_MIGRATIONS,
  setzeIntegritaetsTrigger,
} from "./index.ts";

let ordner: string;
beforeEach(() => {
  ordner = fs.mkdtempSync(path.join(os.tmpdir(), "fw-mig-v8-"));
});
afterEach(() => {
  fs.rmSync(ordner, { recursive: true, force: true });
});

const OIDC_GEHEIMES_SUB = "kc-sub-geheim-987654321";

/**
 * Erzeugt eine realistische Datenbank auf Stand Schema v7:
 * - v7-Prüftrigger auf `bedarf` und `einsatz` erlauben die v7-Altschreibweise `'zweckgebundene Zuweisung'`
 * - enthält absichtliche `'zweckgebundene Zuweisung'`-Zeilen in `bedarf` & `einsatz`
 * - enthält absichtliche Doppelungen in `person_extern` (SVWS und OIDC) sowie zulässige Randfälle
 */
function erzeugeV7(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma("foreign_keys = ON");
  for (const m of SCHEMA_MIGRATIONS.filter((x) => x.version <= 7)) {
    if (m.run) m.run(db);
    else db.exec(m.sql!);
  }
  // Echte v7-Trigger inkl. der v7-Altschreibweise 'zweckgebundene Zuweisung' nachbilden,
  // damit der Test beweist, dass runMigrations bestehende v7-Trigger sauber entfernt und neu anlegt.
  setzeIntegritaetsTrigger(db);
  db.exec(`
    DROP TRIGGER IF EXISTS "trg_pruefe_bedarf_insert";
    DROP TRIGGER IF EXISTS "trg_pruefe_bedarf_update";
    DROP TRIGGER IF EXISTS "trg_pruefe_einsatz_insert";
    DROP TRIGGER IF EXISTS "trg_pruefe_einsatz_update";
    CREATE TRIGGER "trg_pruefe_bedarf_insert" BEFORE INSERT ON "bedarf"
    BEGIN
      SELECT RAISE(ABORT, 'Unzulässiger Wert in bedarf.anrechnung_aus')
      WHERE NEW."anrechnung_aus" NOT IN ('Anrechnungsstunden der Schule', 'Leitungszeit', 'zweckgebundene Zuweisung', 'zweckgebunden');
    END;
    CREATE TRIGGER "trg_pruefe_bedarf_update" BEFORE UPDATE OF "anrechnung_aus" ON "bedarf"
    BEGIN
      SELECT RAISE(ABORT, 'Unzulässiger Wert in bedarf.anrechnung_aus')
      WHERE (NEW."anrechnung_aus" IS NOT OLD."anrechnung_aus")
        AND NEW."anrechnung_aus" NOT IN ('Anrechnungsstunden der Schule', 'Leitungszeit', 'zweckgebundene Zuweisung', 'zweckgebunden');
    END;
    CREATE TRIGGER "trg_pruefe_einsatz_insert" BEFORE INSERT ON "einsatz"
    BEGIN
      SELECT RAISE(ABORT, 'Unzulässiger Wert in einsatz.anrechnung_aus')
      WHERE NEW."anrechnung_aus" NOT IN ('Anrechnungsstunden der Schule', 'Leitungszeit', 'zweckgebundene Zuweisung', 'zweckgebunden');
    END;
    CREATE TRIGGER "trg_pruefe_einsatz_update" BEFORE UPDATE OF "anrechnung_aus" ON "einsatz"
    BEGIN
      SELECT RAISE(ABORT, 'Unzulässiger Wert in einsatz.anrechnung_aus')
      WHERE (NEW."anrechnung_aus" IS NOT OLD."anrechnung_aus")
        AND NEW."anrechnung_aus" NOT IN ('Anrechnungsstunden der Schule', 'Leitungszeit', 'zweckgebundene Zuweisung', 'zweckgebunden');
    END;
  `);
  db.pragma("user_version = 7");

  db.exec(`
    INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand) VALUES
      ('2026/27-1', '2026/27-1', '2026-08-01', '2027-01-31', 'gültig', 'Ist', 'Test', '2026-08-01');
    INSERT INTO person (person_id, kuerzel, name, erfasst_quelle, stand) VALUES
      ('P_1', 'AAA', 'Alpha', 'Test', '2026-08-01'),
      ('P_2', 'BBB', 'Beta', 'Test', '2026-08-01'),
      ('P_3', 'CCC', 'Gamma', 'Test', '2026-08-01'),
      ('P_4', 'DDD', 'Delta', 'Test', '2026-08-01');
    INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, erfasst_quelle, stand) VALUES
      ('A_ABB', 'Ausbildungsbeauftragte', 'Beauftragung mit Rechtspflicht', 'Test', '2026-08-01'),
      ('A_SCHULE', 'Beratung', 'Sonderaufgabe', 'Test', '2026-08-01');
    INSERT INTO bedarf (aufgabe_id, plan_id, soll_stunden_ch, anrechnung_vorgesehen_ch, anrechnung_aus, herkunft, sicherheit, zeilenart, erfasst_quelle, stand) VALUES
      ('A_ABB', '2026/27-1', 0, 200, 'zweckgebundene Zuweisung', 'Rechtspflicht', 'feststehend', 'importiert', 'Test', '2026-08-01'),
      ('A_SCHULE', '2026/27-1', 0, 100, 'Anrechnungsstunden der Schule', 'Organisation', 'feststehend', 'geplant', 'Test', '2026-08-01');
    INSERT INTO einsatz (einsatz_id, person_id, aufgabe_id, plan_id, anrechnungsstunden_ch, anrechnung_aus, rolle, detail, zeilenart, erfasst_quelle, stand) VALUES
      ('E_1', 'P_1', 'A_ABB', '2026/27-1', 200, 'zweckgebundene Zuweisung', 'Leitung', '', 'importiert', 'Test', '2026-08-01'),
      ('E_2', 'P_2', 'A_SCHULE', '2026/27-1', 100, 'Anrechnungsstunden der Schule', 'Leitung', '', 'geplant', 'Test', '2026-08-01');
    INSERT INTO person_extern (person_id, quelle, extern_id, gu_id, oidc_sub) VALUES
      ('P_1', 'SVWS', '101', 'gu-101-alt', NULL),
      ('P_2', 'SVWS', '101', 'gu-101-dup', NULL),
      ('P_3', 'SVWS', '101', NULL, NULL),
      ('P_4', 'SVWS', '104', 'gu-104', NULL),
      ('P_1', 'OIDC', 'keycloak', NULL, '${OIDC_GEHEIMES_SUB}'),
      ('P_2', 'OIDC', 'keycloak', NULL, '${OIDC_GEHEIMES_SUB}'),
      ('P_3', 'OIDC', 'iserv', NULL, '${OIDC_GEHEIMES_SUB}');
  `);
  return db;
}

const objekte = (db: Database.Database) =>
  db
    .prepare(`SELECT type, name, sql FROM sqlite_master WHERE name <> 'schema_migrations' ORDER BY type, name`)
    .all();

describe("Migration v8: Eindeutige person_extern-Kennungen und einheitlicher Topf zweckgebunden", () => {
  it("normalisiert zweckgebundene Zuweisung, bereinigt person_extern-Doppelungen ohne Personenverlust und protokolliert ohne Klartext-Geheimnis", () => {
    const dbPath = path.join(ordner, "v7.sqlite");
    erzeugeV7(dbPath).close();

    const { sqlite } = openFachwerkDb(dbPath);
    const frisch = openFachwerkDb(":memory:").sqlite;
    try {
      expect(getSchemaVersion(sqlite)).toBeGreaterThanOrEqual(8);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
      expect(objekte(sqlite)).toEqual(objekte(frisch));

      // Alle 4 Personen bleiben unverändert erhalten (kein Personenverlust!)
      const personen = sqlite.prepare(`SELECT person_id FROM person ORDER BY person_id`).pluck().all();
      expect(personen).toEqual(["P_1", "P_2", "P_3", "P_4"]);

      // Anrechnungstopf in bedarf & einsatz kanonisch auf 'zweckgebunden' normalisiert
      const bedarfToepfe = sqlite
        .prepare(`SELECT aufgabe_id, anrechnung_aus FROM bedarf ORDER BY aufgabe_id`)
        .all();
      expect(bedarfToepfe).toEqual([
        { aufgabe_id: "A_ABB", anrechnung_aus: "zweckgebunden" },
        { aufgabe_id: "A_SCHULE", anrechnung_aus: "Anrechnungsstunden der Schule" },
      ]);
      const einsatzToepfe = sqlite
        .prepare(`SELECT einsatz_id, anrechnung_aus FROM einsatz ORDER BY einsatz_id`)
        .all();
      expect(einsatzToepfe).toEqual([
        { einsatz_id: "E_1", anrechnung_aus: "zweckgebunden" },
        { einsatz_id: "E_2", anrechnung_aus: "Anrechnungsstunden der Schule" },
      ]);

      // person_extern: älteste Zuordnung (P_1) behalten, P_2/P_3-Duplikate entfernt, anderer Provider (iserv) & P_4 intakt
      const externRows = sqlite
        .prepare(`SELECT person_id, quelle, extern_id, oidc_sub FROM person_extern ORDER BY quelle, person_id`)
        .all();
      expect(externRows).toEqual([
        { person_id: "P_1", quelle: "OIDC", extern_id: "keycloak", oidc_sub: OIDC_GEHEIMES_SUB },
        { person_id: "P_3", quelle: "OIDC", extern_id: "iserv", oidc_sub: OIDC_GEHEIMES_SUB },
        { person_id: "P_1", quelle: "SVWS", extern_id: "101", oidc_sub: null },
        { person_id: "P_4", quelle: "SVWS", extern_id: "104", oidc_sub: null },
      ]);

      // Änderungsprotokoll verzeichnet beide Duplikatbereinigungen ohne Klartext-oidc_sub
      const logs = sqlite
        .prepare(
          `SELECT log_id, tabelle, datensatz_id, aktion, alt_wert_json, neu_wert_json
           FROM aenderungsprotokoll
           WHERE aktion = 'bestandspruefung_duplikat'
           ORDER BY log_id`,
        )
        .all() as Array<{
        log_id: string;
        tabelle: string;
        datensatz_id: string;
        aktion: string;
        alt_wert_json: string | null;
        neu_wert_json: string;
      }>;
      expect(logs).toHaveLength(2);
      const erwartetSubHash = crypto.createHash("sha256").update(OIDC_GEHEIMES_SUB).digest("hex").slice(0, 16);
      expect(logs.map((l) => JSON.parse(l.neu_wert_json))).toEqual([
        {
          quelle: "SVWS",
          extern_id: "101",
          behalten_person_id: "P_1",
          entfernte_person_ids: ["P_2", "P_3"],
        },
        {
          quelle: "OIDC",
          provider_id: "keycloak",
          sub_hash: erwartetSubHash,
          behalten_person_id: "P_1",
          entfernte_person_ids: ["P_2"],
        },
      ]);
      // Kein Klartext-oidc_sub im gesamten Änderungsprotokoll!
      const alleProtokollTexte = JSON.stringify(sqlite.prepare(`SELECT * FROM aenderungsprotokoll`).all());
      expect(alleProtokollTexte).not.toContain(OIDC_GEHEIMES_SUB);
    } finally {
      frisch.close();
      sqlite.close();
    }
  });

  it("weist neue Schreibversuche mit 'zweckgebundene Zuweisung' sowie doppelte SVWS- und OIDC-Kennungen ab", () => {
    const dbPath = path.join(ordner, "v7.sqlite");
    erzeugeV7(dbPath).close();
    const { sqlite } = openFachwerkDb(dbPath);
    try {
      // 1. Trigger weisen 'zweckgebundene Zuweisung' bei INSERT und UPDATE in bedarf & einsatz ab
      sqlite.exec(`INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, erfasst_quelle, stand) VALUES ('A_NEU', 'Neu', 'Sonderaufgabe', 'Test', '2026-08-01')`);
      expect(() =>
        sqlite.exec(`
          INSERT INTO bedarf (aufgabe_id, plan_id, soll_stunden_ch, anrechnung_vorgesehen_ch, anrechnung_aus, herkunft, sicherheit, zeilenart, erfasst_quelle, stand)
          VALUES ('A_NEU', '2026/27-1', 0, 100, 'zweckgebundene Zuweisung', 'Organisation', 'feststehend', 'geplant', 'Test', '2026-08-01')
        `),
      ).toThrow("Unzulässiger Wert in bedarf.anrechnung_aus");
      expect(() =>
        sqlite.exec(`UPDATE bedarf SET anrechnung_aus = 'zweckgebundene Zuweisung' WHERE aufgabe_id = 'A_ABB'`),
      ).toThrow("Unzulässiger Wert in bedarf.anrechnung_aus");
      expect(() =>
        sqlite.exec(`
          INSERT INTO einsatz (einsatz_id, person_id, aufgabe_id, plan_id, anrechnungsstunden_ch, anrechnung_aus, rolle, detail, zeilenart, erfasst_quelle, stand)
          VALUES ('E_BAD', 'P_3', 'A_NEU', '2026/27-1', 100, 'zweckgebundene Zuweisung', 'Leitung', '', 'geplant', 'Test', '2026-08-01')
        `),
      ).toThrow("Unzulässiger Wert in einsatz.anrechnung_aus");
      expect(() =>
        sqlite.exec(`UPDATE einsatz SET anrechnung_aus = 'zweckgebundene Zuweisung' WHERE einsatz_id = 'E_1'`),
      ).toThrow("Unzulässiger Wert in einsatz.anrechnung_aus");

      // Kanonisches 'zweckgebunden' und NULL bleiben zulässig
      sqlite.exec(`
        INSERT INTO bedarf (aufgabe_id, plan_id, soll_stunden_ch, anrechnung_vorgesehen_ch, anrechnung_aus, herkunft, sicherheit, zeilenart, erfasst_quelle, stand)
        VALUES ('A_NEU', '2026/27-1', 0, 100, 'zweckgebunden', 'Organisation', 'feststehend', 'geplant', 'Test', '2026-08-01');
        INSERT INTO einsatz (einsatz_id, person_id, aufgabe_id, plan_id, anrechnungsstunden_ch, anrechnung_aus, rolle, detail, zeilenart, erfasst_quelle, stand)
        VALUES ('E_OK', 'P_3', 'A_NEU', '2026/27-1', 100, 'zweckgebunden', 'Leitung', '', 'geplant', 'Test', '2026-08-01');
      `);

      // 2. Partielle Unique-Indizes in person_extern weisen SVWS- und OIDC-Doppelungen ab
      expect(() =>
        sqlite.exec(`INSERT INTO person_extern (person_id, quelle, extern_id) VALUES ('P_2', 'SVWS', '101')`),
      ).toThrow(/UNIQUE constraint failed/);
      expect(() =>
        sqlite.exec(`UPDATE person_extern SET extern_id = '101' WHERE person_id = 'P_4' AND quelle = 'SVWS'`),
      ).toThrow(/UNIQUE constraint failed/);
      expect(() =>
        sqlite.exec(
          `INSERT INTO person_extern (person_id, quelle, extern_id, oidc_sub) VALUES ('P_2', 'OIDC', 'keycloak', '${OIDC_GEHEIMES_SUB}')`,
        ),
      ).toThrow(/UNIQUE constraint failed/);
      expect(() =>
        sqlite.exec(
          `UPDATE person_extern SET extern_id = 'keycloak' WHERE person_id = 'P_3' AND quelle = 'OIDC'`,
        ),
      ).toThrow(/UNIQUE constraint failed/);

      // Zulässige Varianten: anderer OIDC-Provider mit gleichem sub, eigene SVWS-ID, sowie leere/NULL-Felder außerhalb des partiellen Filters
      sqlite.exec(`
        INSERT INTO person_extern (person_id, quelle, extern_id, oidc_sub) VALUES ('P_4', 'OIDC', 'logineo', '${OIDC_GEHEIMES_SUB}');
        INSERT INTO person_extern (person_id, quelle, extern_id) VALUES ('P_2', 'SVWS', '102');
        INSERT INTO person_extern (person_id, quelle, extern_id, oidc_sub) VALUES ('P_2', 'OIDC', 'keycloak', NULL);
      `);
    } finally {
      sqlite.close();
    }
  });

  it("rollt bei Abbruch atomar auf v7 zurück und migriert ein v7-Backup bei Wiederherstellung sauber", () => {
    const v7Path = path.join(ordner, "v7-rollback.sqlite");
    const db = erzeugeV7(v7Path);
    try {
      const vorher = objekte(db);
      db.exec(`CREATE TABLE "ux_person_extern_oidc" ("x" TEXT)`);
      expect(() => runMigrations(db)).toThrow();
      db.exec(`DROP TABLE "ux_person_extern_oidc"`);
      expect(getSchemaVersion(db)).toBe(7);
      expect(objekte(db)).toEqual(vorher);
      expect(db.prepare(`SELECT COUNT(*) FROM aenderungsprotokoll WHERE aktion = 'bestandspruefung_duplikat'`).pluck().get()).toBe(0);
      expect(db.prepare(`SELECT anrechnung_aus FROM bedarf WHERE aufgabe_id = 'A_ABB'`).pluck().get()).toBe(
        "zweckgebundene Zuweisung",
      );

      // Backup aus v7 ziehen, dann auf Zielpfad wiederherstellen
      const sicherung = path.join(ordner, "sicherung-v7.sqlite");
      const ziel = path.join(ordner, "ziel-v8.sqlite");
      createVerifiedBackup(db, sicherung);
      expect(restoreVerifiedBackup(sicherung, ziel)).toMatchObject({ integrityOk: true, foreignKeyErrors: 0 });
      const { sqlite } = openFachwerkDb(ziel);
      try {
        expect(getSchemaVersion(sqlite)).toBeGreaterThanOrEqual(8);
        expect(sqlite.prepare(`SELECT anrechnung_aus FROM bedarf WHERE aufgabe_id = 'A_ABB'`).pluck().get()).toBe(
          "zweckgebunden",
        );
      } finally {
        sqlite.close();
      }
    } finally {
      db.close();
    }
  });

  it("migriert direkt von v6 auf v8 mit 'zweckgebundene Zuweisung' ohne bestandspruefung_abweichung für normalisierte Spalten", () => {
    const dbPath = path.join(ordner, "v6-direkt-zu-v8.sqlite");
    const dbV6 = new Database(dbPath);
    try {
      dbV6.pragma("foreign_keys = ON");
      for (const m of SCHEMA_MIGRATIONS.filter((x) => x.version <= 6)) {
        if (m.run) m.run(dbV6);
        else dbV6.exec(m.sql!);
      }
      dbV6.pragma("user_version = 6");
      dbV6.exec(`
        INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand) VALUES
          ('2026/27-1', '2026/27-1', '2026-08-01', '2027-01-31', 'gültig', 'Ist', 'Test', '2026-08-01'),
          ('ALT', '2020/21-1', '2020-08-01', '2021-01-31', 'archiviert', 'Altbestand', 'Test', '2020-08-01');
        INSERT INTO person (person_id, kuerzel, name, erfasst_quelle, stand) VALUES
          ('P_1', 'AAA', 'Alpha', 'Test', '2026-08-01'),
          ('P_2', 'BBB', 'Beta', 'Test', '2026-08-01');
        INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, erfasst_quelle, stand) VALUES
          ('A_ABB', 'Ausbildungsbeauftragte', 'Beauftragung mit Rechtspflicht', 'Test', '2026-08-01'),
          ('A_SCHULE', 'Beratung', 'Sonderaufgabe', 'Test', '2026-08-01');
        INSERT INTO bedarf (aufgabe_id, plan_id, soll_stunden_ch, anrechnung_vorgesehen_ch, anrechnung_aus, herkunft, sicherheit, zeilenart, erfasst_quelle, stand) VALUES
          ('A_ABB', '2026/27-1', 0, 200, 'zweckgebundene Zuweisung', 'Rechtspflicht', 'feststehend', 'importiert', 'Test', '2026-08-01'),
          ('A_SCHULE', '2026/27-1', 0, 100, 'Anrechnungsstunden der Schule', 'Organisation', 'feststehend', 'geplant', 'Test', '2026-08-01');
        INSERT INTO einsatz (einsatz_id, person_id, aufgabe_id, plan_id, anrechnungsstunden_ch, anrechnung_aus, rolle, detail, zeilenart, erfasst_quelle, stand) VALUES
          ('E_1', 'P_1', 'A_ABB', '2026/27-1', 200, 'zweckgebundene Zuweisung', 'Leitung', '', 'importiert', 'Test', '2026-08-01'),
          ('E_2', 'P_2', 'A_SCHULE', '2026/27-1', 100, 'Anrechnungsstunden der Schule', 'Leitung', '', 'geplant', 'Test', '2026-08-01');
        INSERT INTO person_extern (person_id, quelle, extern_id, gu_id, oidc_sub) VALUES
          ('P_1', 'SVWS', '201', NULL, NULL),
          ('P_2', 'SVWS', '201', NULL, NULL);
      `);
    } finally {
      dbV6.close();
    }

    const { sqlite } = openFachwerkDb(dbPath);
    const frisch = openFachwerkDb(":memory:").sqlite;
    try {
      expect(getSchemaVersion(sqlite)).toBeGreaterThanOrEqual(8);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
      expect(objekte(sqlite)).toEqual(objekte(frisch));

      // Altschreibweise in bedarf & einsatz wurde vor der Bestandsprüfung normalisiert
      expect(
        sqlite.prepare(`SELECT anrechnung_aus FROM bedarf WHERE aufgabe_id = 'A_ABB'`).pluck().get(),
      ).toBe("zweckgebunden");
      expect(
        sqlite.prepare(`SELECT anrechnung_aus FROM einsatz WHERE einsatz_id = 'E_1'`).pluck().get(),
      ).toBe("zweckgebunden");

      // Bestandsprüfung ist gelaufen (meldet echte Alt-Abweichung in planstand.art),
      // erzeugt aber 0 Abweichungen für die in v8 normalisierte Spalte anrechnung_aus.
      const abweichungen = sqlite
        .prepare(
          `SELECT tabelle, datensatz_id, neu_wert_json
           FROM aenderungsprotokoll
           WHERE aktion = 'bestandspruefung_abweichung'
           ORDER BY rowid`,
        )
        .all() as Array<{ tabelle: string; datensatz_id: string; neu_wert_json: string }>;
      expect(abweichungen).toHaveLength(1);
      expect(abweichungen[0]).toMatchObject({
        tabelle: "planstand",
        datensatz_id: "Migration 007",
      });
      expect(JSON.parse(abweichungen[0]!.neu_wert_json)).toMatchObject({
        anlass: "Migration 007",
        regel: "Unzulässiger Wert in planstand.art",
        anzahl: 1,
      });
      expect(
        abweichungen.filter((a) => a.tabelle === "bedarf" || a.tabelle === "einsatz"),
      ).toEqual([]);
      expect(
        findeRegelverstoesse(sqlite).filter((v) => v.tabelle === "bedarf" || v.tabelle === "einsatz"),
      ).toEqual([]);

      // v8-Trigger sind aktiv und weisen neue Altschreibweisen ab
      expect(() =>
        sqlite.exec(`UPDATE bedarf SET anrechnung_aus = 'zweckgebundene Zuweisung' WHERE aufgabe_id = 'A_ABB'`),
      ).toThrow("Unzulässiger Wert in bedarf.anrechnung_aus");
      expect(() =>
        sqlite.exec(`UPDATE einsatz SET anrechnung_aus = 'zweckgebundene Zuweisung' WHERE einsatz_id = 'E_1'`),
      ).toThrow("Unzulässiger Wert in einsatz.anrechnung_aus");
    } finally {
      frisch.close();
      sqlite.close();
    }
  });
});
