import fs from "node:fs";
import path from "node:path";
import { openFachwerkDb, type FachwerkConnection } from "@fachwerk/schema";

declare global {
  var __fachwerkConn: FachwerkConnection | undefined;
}

export function getDbPath(): string {
  return process.env.FACHWERK_DB_PATH || path.resolve(process.cwd(), "data/fachwerk.sqlite");
}

export function getBackupDir(): string {
  return process.env.FACHWERK_BACKUP_DIR || path.resolve(process.cwd(), "backups");
}

export function getKernConnection(): FachwerkConnection {
  if (!globalThis.__fachwerkConn) {
    globalThis.__fachwerkConn = openFachwerkDb(getDbPath());
  }
  return globalThis.__fachwerkConn;
}

/** Vorhandene Sicherungsdateien, neueste zuerst. */
export function listeSicherungen(): Array<{ name: string; sizeBytes: number; modifiedAt: string }> {
  const dir = getBackupDir();
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sqlite"))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return { name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}
