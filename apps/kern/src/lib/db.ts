import path from "node:path";
import { openFachwerkDb, type FachwerkConnection } from "@fachwerk/schema";
import { leseSicherungsDateien, type SicherungsDateiInfo } from "@fachwerk/fach";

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

/** Vorhandene reguläre Sicherungsdateien (ohne Symlinks und ohne aktive DB), neueste zuerst. */
export function listeSicherungen(): SicherungsDateiInfo[] {
  return leseSicherungsDateien(getBackupDir(), { aktiveDbPfad: getDbPath() });
}
