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
