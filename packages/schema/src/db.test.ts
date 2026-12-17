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
      expect(getSchemaVersion(migrated.sqlite)).toBe(5);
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
});
