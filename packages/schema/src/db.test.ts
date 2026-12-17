import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createVerifiedBackup,
  fromCentihours,
  hasSqliteMagicBytes,
  openFachwerkDb,
  restoreVerifiedBackup,
  toCentihours,
  withImmediateTransaction,
  planstand,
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

      const backupRes = createVerifiedBackup(conn.sqlite, backupPath);
      expect(backupRes.integrityOk).toBe(true);
      expect(backupRes.foreignKeyErrors).toBe(0);
      expect(backupRes.sizeBytes).toBeGreaterThan(4096);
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
    } finally {
      restored.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
