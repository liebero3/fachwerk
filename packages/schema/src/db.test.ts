import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  aufgabe,
  createVerifiedBackup,
  CURRENT_SCHEMA_VERSION,
  fach,
  fromCentihours,
  getSchemaVersion,
  gvp_fassung,
  hasSqliteMagicBytes,
  lerngruppe,
  openFachwerkDb,
  person,
  planstand,
  restoreVerifiedBackup,
  runMigrations,
  SCHEMA_MIGRATIONS,
  toCentihours,
  withImmediateTransaction,
  zuteilung,
} from "./index.ts";

describe("@fachwerk/schema", () => {
  it("rechnet Festkomma-Hundertstel-Stunden exakt ohne Rundungsfehler", () => {
    expect(toCentihours(25.5)).toBe(2550);
    expect(toCentihours(0.1) + toCentihours(0.2)).toBe(30);
    expect(fromCentihours(2550)).toBe(25.5);
  });

  it("erkennt rohe SQLite-Dateien zuverlässig an Magic Bytes", () => {
    const header = Buffer.from("SQLite format 3\0extra");
    expect(hasSqliteMagicBytes(new Uint8Array(header))).toBe(true);
    expect(hasSqliteMagicBytes(new Uint8Array(Buffer.from('{"format":"fachwerk-import.v1"}')))).toBe(false);
  });

  it("setzt Pflicht-Pragmas, führt VACUUM INTO Backup und Wiederherstellung fehlerfrei durch", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-schema-test-"));
    const dbPath = path.join(tmpDir, "kern.sqlite");
    const backupPath = path.join(tmpDir, "backups", "snap.sqlite");
    const restoredPath = path.join(tmpDir, "restored.sqlite");

    const conn = openFachwerkDb(dbPath);
    try {
      expect(conn.sqlite.pragma("foreign_keys", { simple: true })).toBe(1);
      expect(conn.sqlite.pragma("secure_delete", { simple: true })).toBe(1);
      expect(String(conn.sqlite.pragma("journal_mode", { simple: true })).toLowerCase()).toBe("wal");

      withImmediateTransaction(conn.sqlite, () => {
        conn.db
          .insert(planstand)
          .values({
            plan_id: "2026/27-1",
            halbjahr: "2026/27-1",
            gilt_ab: "2026-08-01",
            gilt_bis: "2027-01-31",
            art: "gültig",
            bezeichnung: "Teststand",
            erfasst_quelle: "Test",
            stand: "2026-10-15",
          })
          .run();
      });

      const backupRes = createVerifiedBackup(conn.sqlite, backupPath, { maxBackups: 2 });
      expect(backupRes.integrityOk).toBe(true);
      expect(backupRes.foreignKeyErrors).toBe(0);
      expect(backupRes.sizeBytes).toBeGreaterThan(4096);
      expect(getSchemaVersion(conn.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
      // Dateirechte 0600 prüfen (POSIX)
      expect(fs.statSync(backupPath).mode & 0o777).toBe(0o600);

      // Wiederherstellung auf geöffnete, völlig untätige WAL-Datenbank muss abbrechen!
      expect(() => restoreVerifiedBackup(backupPath, dbPath)).toThrow(/aktiv verwendet|geöffnet/);

      // Auch bei offener Schreibtransaktion muss sie abbrechen
      conn.sqlite.exec("BEGIN IMMEDIATE");
      try {
        expect(() => restoreVerifiedBackup(backupPath, dbPath)).toThrow(/aktiv verwendet|geöffnet/);
      } finally {
        conn.sqlite.exec("ROLLBACK");
      }
    } finally {
      conn.sqlite.close();
    }

    const restoreRes = restoreVerifiedBackup(backupPath, restoredPath);
    expect(restoreRes.integrityOk).toBe(true);
    expect(restoreRes.foreignKeyErrors).toBe(0);

    const restored = openFachwerkDb(restoredPath);
    try {
      const rows = restored.db.select().from(planstand).all();
      expect(rows).toHaveLength(1);
      expect(rows[0]?.plan_id).toBe("2026/27-1");
      expect(getSchemaVersion(restored.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
    } finally {
      restored.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("zählt in v_einsatz_unterricht einen unterjährigen Wechsel (1. Nov.) nicht doppelt", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      conn.db
        .insert(planstand)
        .values({
          plan_id: "2026/27-1",
          halbjahr: "2026/27-1",
          gilt_ab: "2026-08-01",
          gilt_bis: "2027-01-31",
          art: "gültig",
          bezeichnung: "Test",
          erfasst_quelle: "Test",
          stand: "2026-08-01",
        })
        .run();
      conn.db
        .insert(fach)
        .values({ fach_id: "F_M", kuerzel: "M", bezeichnung: "Mathematik", erfasst_quelle: "Test", stand: "2026-08-01" })
        .run();
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: "A_M",
          bezeichnung: "Mathematik Sek I",
          art: "Unterricht",
          fach_id: "F_M",
          stufe: "Sek I",
          erfasst_quelle: "Test",
          stand: "2026-08-01",
        })
        .run();
      conn.db
        .insert(person)
        .values([
          { person_id: "P1", kuerzel: "AA", name: "Alpha", erfasst_quelle: "Test", stand: "2026-08-01" },
          { person_id: "P2", kuerzel: "BB", name: "Beta", erfasst_quelle: "Test", stand: "2026-08-01" },
        ])
        .run();
      conn.db
        .insert(lerngruppe)
        .values({
          lerngruppe_id: "LG1",
          plan_id: "2026/27-1",
          aufgabe_id: "A_M",
          jahrgang: "07",
          bezeichnung: "07a",
          kursart: "Klassenverband",
          wochenstunden_ch: 300,
          gilt_in: "beide",
          erfasst_quelle: "Test",
          stand: "2026-08-01",
        })
        .run();
      conn.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG1",
            person_id: "P1",
            ebene: "Entscheidung der Schulleitung",
            gilt_ab: "2026-08-01",
            gilt_bis: "2026-10-31",
            wochenstunden_ch: 300,
            deputat_stunden_ch: 300,
            erfasst_quelle: "Test",
            stand: "2026-08-01",
          },
          {
            lerngruppe_id: "LG1",
            person_id: "P2",
            ebene: "Entscheidung der Schulleitung",
            gilt_ab: "2026-11-01",
            gilt_bis: "2027-01-31",
            wochenstunden_ch: 300,
            deputat_stunden_ch: 300,
            erfasst_quelle: "Test",
            stand: "2026-08-01",
          },
        ])
        .run();

      const rows = conn.sqlite
        .prepare(`SELECT person_id, unterrichtsstunden_ch FROM v_einsatz_unterricht WHERE plan_id = '2026/27-1'`)
        .all() as Array<{ person_id: string; unterrichtsstunden_ch: number }>;
      expect(rows).toEqual([{ person_id: "P1", unterrichtsstunden_ch: 300 }]);
    } finally {
      conn.sqlite.close();
    }
  });

  it("N-1: migriert eine alte v4-Datenbank ohne erstellt_am und mit doppelten GVP-Versionsnummern sauber nach v5", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-mig-v4-v5-"));
    const dbPath = path.join(tmpDir, "alt-v4.sqlite");
    const raw = new Database(dbPath);
    try {
      raw.pragma("foreign_keys = ON");
      // Migrationen 1..4 ausführen, aber gvp_fassung wie in Alt-v4 (ohne erstellt_am, ohne Unique-Index, ohne Trigger) aufsetzen
      for (const mig of SCHEMA_MIGRATIONS.filter((m) => m.version <= 4)) {
        if (mig.run) mig.run(raw);
        else if (mig.sql) raw.exec(mig.sql);
      }
      raw.exec(`
        DROP TABLE IF EXISTS "gvp_fassung";
        CREATE TABLE "gvp_fassung" (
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
      `);
      raw
        .prepare(
          `INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand)
           VALUES ('2026/27-1', '2026/27-1', '2026-08-01', '2027-01-31', 'gültig', 'Test', 'Test', '2026-08-01')`,
        )
        .run();
      raw
        .prepare(
          `INSERT INTO gvp_fassung (fassung_id, plan_id, versionsnummer, stand, abzug_json)
           VALUES ('GVP_1', '2026/27-1', '2026/27-v1', '2026-09-01', '{}'),
                  ('GVP_2', '2026/27-1', '2026/27-v1', '2026-09-02', '{}')`,
        )
        .run();
      raw.pragma("user_version = 4");
    } finally {
      raw.close();
    }

    const migrated = openFachwerkDb(dbPath);
    try {
      expect(getSchemaVersion(migrated.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
      const rows = migrated.db.select().from(gvp_fassung).all();
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => typeof r.erstellt_am === "string" && r.erstellt_am.length >= 10)).toBe(true);
      const versions = rows.map((r) => r.versionsnummer).sort();
      expect(versions).toEqual(["2026/27-v1", "2026/27-v1-dup-2"]);
      expect(() =>
        migrated.sqlite.prepare(`UPDATE gvp_fassung SET abzug_json = '{"x":1}' WHERE fassung_id = 'GVP_1'`).run(),
      ).toThrow(/unveraenderlich/);
    } finally {
      migrated.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("migriert eine v5-Datenbank sauber nach v6 inkl. vereinbarung.inhalt_hash und Portal-Tabellen", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-mig-v6-"));
    const dbPath = path.join(tmpDir, "v5.sqlite");
    const raw = new Database(dbPath);
    try {
      raw.pragma("foreign_keys = ON");
      for (const m of SCHEMA_MIGRATIONS.filter((x) => x.version <= 5)) {
        if (m.run) m.run(raw);
        else if (m.sql) raw.exec(m.sql);
      }
      raw
        .prepare(
          `INSERT INTO person (person_id, kuerzel, name, vorname, erfasst_quelle, stand)
           VALUES ('P_1', 'MUE', 'Müller', 'Anna', 'Test', '2026-10-01')`,
        )
        .run();
      raw
        .prepare(
          `INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, erfasst_quelle, stand)
           VALUES ('A_1', 'Beratung', 'Sonderaufgabe', 'Test', '2026-10-01')`,
        )
        .run();
      raw
        .prepare(
          `INSERT INTO vereinbarung (vereinbarung_id, person_id, aufgabe_id, ziel, unterstuetzung, termin, status, gespraech_am, von_beiden_bestaetigt, ruecksprache_bis, erfasst_quelle, stand)
           VALUES ('V_1', 'P_1', 'A_1', 'Einarbeitung', 'Fortbildung', '2027-06-01', 'offen', '2026-10-01', 1, NULL, 'Gespräch', '2026-10-01')`,
        )
        .run();
      raw.pragma("user_version = 5");
    } finally {
      raw.close();
    }

    const migrated = openFachwerkDb(dbPath);
    try {
      expect(getSchemaVersion(migrated.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
      const row = migrated.sqlite
        .prepare(`SELECT inhalt_hash, sl_bestaetigt_am, lk_bestaetigt_am, version FROM vereinbarung WHERE vereinbarung_id = 'V_1'`)
        .get() as { inhalt_hash: string; sl_bestaetigt_am: string | null; lk_bestaetigt_am: string | null; version: number };
      expect(row.inhalt_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.sl_bestaetigt_am).toBeTruthy();
      expect(row.lk_bestaetigt_am).toBeTruthy();
      expect(row.version).toBe(1);
      const tables = (
        migrated.sqlite
          .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'portal_%' ORDER BY name`)
          .all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(tables).toEqual(["portal_kopplungscode", "portal_paket_log", "portal_verbindung"]);
    } finally {
      migrated.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("aktualisiert veraltete v_einsatz_unterricht-View in bestehender DB idempotent ohne Schema-Versionssprung", () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(8);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-view-current-"));
    const dbPath = path.join(tmpDir, "alt-view.sqlite");
    const init = openFachwerkDb(dbPath);
    try {
      // Simuliere eine Bestandsdatenbank auf aktuellem Schema mit der alten View-Definition (ohne p.art='Planung' AND p_partner.art='Planung')
      init.sqlite.exec(`
        DROP VIEW IF EXISTS "v_einsatz_unterricht";
        CREATE VIEW "v_einsatz_unterricht" AS
        SELECT l.plan_id, z.person_id, l.aufgabe_id,
               SUM(CASE WHEN z.doppelbesetzung = 0 THEN z.deputat_stunden_ch ELSE 0 END) AS unterrichtsstunden_ch,
               SUM(CASE WHEN z.doppelbesetzung = 1 THEN z.deputat_stunden_ch ELSE 0 END) AS doppelbesetzung_ch
        FROM lerngruppe l JOIN zuteilung z ON z.lerngruppe_id = l.lerngruppe_id
        GROUP BY z.person_id, l.aufgabe_id, l.plan_id;
      `);
      expect(getSchemaVersion(init.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
    } finally {
      init.sqlite.close();
    }

    // Erneutes Öffnen erneuert die View idempotent bei gleicher Schemaversion
    const reopened = openFachwerkDb(dbPath);
    try {
      expect(getSchemaVersion(reopened.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
      const viewSql = (
        reopened.sqlite
          .prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'v_einsatz_unterricht'`)
          .get() as { sql: string }
      ).sql;
      expect(viewSql).toContain("p_partner.art = 'Planung'");
      expect(viewSql).toContain("p.art = 'Planung'");

      // Gemischtes Paar (1. HJ gültig + 2. HJ Planung) darf keine Partner-Lerngruppen in v_einsatz_unterricht mischen
      const q = { erfasst_quelle: "Test", stand: "2027-08-15" };
      reopened.db
        .insert(planstand)
        .values([
          {
            plan_id: "2027/28-1",
            halbjahr: "2027/28-1",
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            art: "gültig",
            partner_plan_id: null,
            bezeichnung: "HJ1",
            ...q,
          },
          {
            plan_id: "2027/28-2",
            halbjahr: "2027/28-2",
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            art: "Planung",
            partner_plan_id: "2027/28-1",
            bezeichnung: "HJ2",
            ...q,
          },
        ])
        .run();
      reopened.sqlite
        .prepare(`UPDATE planstand SET partner_plan_id = '2027/28-2' WHERE plan_id = '2027/28-1'`)
        .run();
      reopened.db.insert(fach).values({ fach_id: "F_M", kuerzel: "M", bezeichnung: "Mathe", ...q }).run();
      reopened.db
        .insert(aufgabe)
        .values({ aufgabe_id: "A_M", bezeichnung: "Mathe Sek I", art: "Unterricht", fach_id: "F_M", stufe: "Sek I", ...q })
        .run();
      reopened.db.insert(person).values({ person_id: "P1", kuerzel: "AA", name: "Alpha", ...q }).run();
      reopened.db
        .insert(lerngruppe)
        .values([
          {
            lerngruppe_id: "LG1",
            plan_id: "2027/28-1",
            aufgabe_id: "A_M",
            jahrgang: "5",
            bezeichnung: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...q,
          },
          {
            lerngruppe_id: "LG2",
            plan_id: "2027/28-2",
            aufgabe_id: "A_M",
            jahrgang: "5",
            bezeichnung: "5a",
            kursart: "Klassenverband",
            wochenstunden_ch: 400,
            gilt_in: "beide",
            ...q,
          },
        ])
        .run();
      reopened.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG1",
            person_id: "P1",
            ebene: "Entscheidung der Schulleitung",
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...q,
          },
          {
            lerngruppe_id: "LG2",
            person_id: "P1",
            ebene: "Entscheidung der Schulleitung",
            gilt_ab: "2028-02-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            ...q,
          },
        ])
        .run();

      const rowsHj2 = reopened.sqlite
        .prepare(`SELECT person_id, unterrichtsstunden_ch FROM v_einsatz_unterricht WHERE plan_id = '2027/28-2'`)
        .all() as Array<{ person_id: string; unterrichtsstunden_ch: number }>;
      // Ohne den Partner-Filter wäre LG1 (gilt bis 2028-07-31) im 2. HJ doppelt gezählt worden (800 statt 400)!
      expect(rowsHj2).toEqual([{ person_id: "P1", unterrichtsstunden_ch: 400 }]);
    } finally {
      reopened.sqlite.close();
    }

    // Read-only-Guard in ensureCurrentViews wirksam prüfen: DB steht auf CURRENT_SCHEMA_VERSION,
    // trägt aber gezielt eine abweichende View-Definition -> darf auf readonly/query_only nicht an SQLITE_READONLY scheitern
    const prepRo = openFachwerkDb(dbPath);
    try {
      prepRo.sqlite.exec(
        `DROP VIEW IF EXISTS "v_einsatz_unterricht"; CREATE VIEW "v_einsatz_unterricht" AS SELECT 1 AS veraltet;`,
      );
      expect(getSchemaVersion(prepRo.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
    } finally {
      prepRo.sqlite.close();
    }

    const ro = new Database(dbPath, { readonly: true });
    try {
      expect(runMigrations(ro)).toBe(CURRENT_SCHEMA_VERSION);
      const roSql = (
        ro.prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'v_einsatz_unterricht'`).get() as {
          sql: string;
        }
      ).sql;
      expect(roSql).toContain("SELECT 1 AS veraltet");
    } finally {
      ro.close();
    }

    const queryOnlyDb = new Database(dbPath);
    try {
      queryOnlyDb.pragma("query_only = ON");
      expect(runMigrations(queryOnlyDb)).toBe(CURRENT_SCHEMA_VERSION);
    } finally {
      queryOnlyDb.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("createVerifiedBackup überspringt defekte Symlinks bei der Rotation, statt ENOENT zu werfen und die neue Sicherung zu löschen", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-bak-symlink-"));
    const dbPath = path.join(tmpDir, "kern.sqlite");
    const bakDir = path.join(tmpDir, "backups");
    fs.mkdirSync(bakDir, { recursive: true });

    const conn = openFachwerkDb(dbPath);
    try {
      // Defekter Symlink mit passendem Präfix und Endung im Sicherungsordner
      const brokenLink = path.join(bakDir, "sicherungspunkt-kaputt.sqlite");
      fs.symlinkSync(path.join(bakDir, "nicht-vorhanden.sqlite"), brokenLink);

      // Zwei ältere reguläre Sicherungen anlegen, dann eine dritte mit maxBackups = 2
      const bak1 = path.join(bakDir, "sicherungspunkt-01.sqlite");
      const bak2 = path.join(bakDir, "sicherungspunkt-02.sqlite");
      const bak3 = path.join(bakDir, "sicherungspunkt-03.sqlite");
      createVerifiedBackup(conn.sqlite, bak1);
      const t1 = new Date(Date.now() - 20_000);
      fs.utimesSync(bak1, t1, t1);
      createVerifiedBackup(conn.sqlite, bak2);
      const t2 = new Date(Date.now() - 10_000);
      fs.utimesSync(bak2, t2, t2);

      const res = createVerifiedBackup(conn.sqlite, bak3, { maxBackups: 2, prefix: "sicherungspunkt-" });
      expect(res.integrityOk).toBe(true);
      expect(fs.existsSync(bak3)).toBe(true);
      expect(fs.existsSync(bak2)).toBe(true);
      expect(fs.existsSync(bak1)).toBe(false);
      // Der defekte Symlink wurde übersprungen (weder ENOENT noch angefasst)
      expect(fs.lstatSync(brokenLink).isSymbolicLink()).toBe(true);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
