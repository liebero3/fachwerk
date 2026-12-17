#!/usr/bin/env node
/**
 * Konsistente SQLite-Sicherung per VACUUM INTO (Dateirecht 0600) + Integritäts- & FK-Prüfung.
 *
 * Hinweis zur externen Ablage (H2):
 * Die erzeugte SQLite-Sicherung liegt unverschlüsselt mit Dateirecht 0600 lokal im Sicherungsverzeichnis.
 * Vor jedem Transport auf ein externes Medium oder Netzlaufwerk muss sie verschlüsselt werden, z. B.:
 *   age -r <empfaenger-schluessel> -o backups/fachwerk.sqlite.age backups/fachwerk-backup-....sqlite
 *   oder über ein verschlüsseltes restic-/borg-Repository.
 *
 * Verwendung: node --experimental-strip-types scripts/backup.mjs [dbPath] [backupDir] [maxBackups]
 */
import path from "node:path";
import { createVerifiedBackup, openFachwerkDb } from "../packages/schema/src/index.ts";

const dbPath = process.argv[2] || process.env.FACHWERK_DB_PATH || path.resolve(process.cwd(), "data/fachwerk.sqlite");
const backupDir = process.argv[3] || process.env.FACHWERK_BACKUP_DIR || path.resolve(process.cwd(), "backups");
const maxBackupsRaw = process.argv[4] || process.env.FACHWERK_MAX_BACKUPS || "30";
const maxBackups = Number.parseInt(maxBackupsRaw, 10);

const conn = openFachwerkDb(dbPath);
try {
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(backupDir, `fachwerk-backup-${ts}.sqlite`);
  const res = createVerifiedBackup(conn.sqlite, target, {
    maxBackups: Number.isFinite(maxBackups) && maxBackups > 0 ? maxBackups : undefined,
  });
  console.log(
    JSON.stringify({
      ok: true,
      backupPath: res.backupPath,
      sizeBytes: res.sizeBytes,
      integrityOk: res.integrityOk,
      foreignKeyErrors: res.foreignKeyErrors,
    }),
  );
} finally {
  conn.sqlite.close();
}
