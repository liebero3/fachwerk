import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hasSqliteMagicBytes, hasZipMagicBytes, type DiagnoseBericht, type ImportPaketV1 } from "@fachwerk/schema";
import type { SqliteReadonlyAdapter } from "../adapter.ts";
import { erstelleDiagnoseBericht, extrahiereImportPaket } from "../extractor.ts";
import { extractSqliteFromZipSafe } from "../zip-safe.ts";

export async function nodeSha256(text: string): Promise<string> {
  return crypto.createHash("sha256").update(text, "utf-8").digest("hex");
}

function toImmutableSqliteUri(filePath: string): string {
  const abs = path.resolve(filePath).replace(/\\/g, "/");
  const encoded = abs
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const prefix = abs.startsWith("/") ? "file://" : "file:///";
  return `${prefix}${encoded}?mode=ro&immutable=1`;
}

/** Öffnet eine SVWS-SQLite-Datei (oder .zip mit .sqlite darin) strikt read-only & immutable via node:sqlite. */
export function openNodeSqliteReadonly(inputPath: string): SqliteReadonlyAdapter {
  const rawHead = Buffer.alloc(16);
  const fd = fs.openSync(inputPath, "r");
  try {
    fs.readSync(fd, rawHead, 0, 16, 0);
  } finally {
    fs.closeSync(fd);
  }

  let sqlitePath = inputPath;
  let tempDir: string | null = null;
  let cleaned = false;

  const removeTempDir = () => {
    if (cleaned) return;
    cleaned = true;
    if (tempDir && fs.existsSync(tempDir)) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Ignorieren
      }
    }
  };

  try {
    if (hasZipMagicBytes(new Uint8Array(rawHead))) {
      const zipBytes = fs.readFileSync(inputPath);
      const sqliteBytes = extractSqliteFromZipSafe(new Uint8Array(zipBytes));
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-svws-ext-"));
      try {
        fs.chmodSync(tempDir, 0o700);
      } catch {
        // Ignorieren
      }
      sqlitePath = path.join(tempDir, "svws.sqlite");
      fs.writeFileSync(sqlitePath, sqliteBytes, { mode: 0o600 });
    } else if (!hasSqliteMagicBytes(new Uint8Array(rawHead))) {
      throw new Error("Eingabedatei ist weder eine gültige SQLite-Datenbank noch ein ZIP-Archiv.");
    }

    const db = new DatabaseSync(toImmutableSqliteUri(sqlitePath), { readOnly: true });
    process.once("exit", removeTempDir);

    const cleanup = () => {
      process.removeListener("exit", removeTempDir);
      try {
        db.close();
      } finally {
        removeTempDir();
      }
    };

    return {
      query<T extends Record<string, unknown>>(sql: string, params: ReadonlyArray<string | number | null> = []): T[] {
        const stmt = db.prepare(sql);
        return stmt.all(...params) as T[];
      },
      listTables(): Set<string> {
        const rows = db.prepare(`SELECT name FROM sqlite_master WHERE type IN ('table', 'view')`).all() as Array<{
          name: string;
        }>;
        return new Set(rows.map((r) => r.name));
      },
      getTableColumns(table: string): Set<string> {
        const safe = table.replace(/"/g, '""');
        const rows = db.prepare(`PRAGMA table_info("${safe}")`).all() as Array<{ name: string }>;
        return new Set(rows.map((r) => r.name));
      },
      close: cleanup,
    };
  } catch (err) {
    removeTempDir();
    throw err;
  }
}

export async function extrahiereAusDateiNode(
  inputPath: string,
  optionen?: { abschnittId?: number; erzeugtAm?: string },
): Promise<ImportPaketV1> {
  const adapter = openNodeSqliteReadonly(inputPath);
  try {
    return await extrahiereImportPaket(adapter, nodeSha256, optionen);
  } finally {
    adapter.close();
  }
}

export async function diagnoseAusDateiNode(
  inputPath: string,
  optionen?: { abschnittId?: number; erzeugtAm?: string },
): Promise<DiagnoseBericht> {
  const adapter = openNodeSqliteReadonly(inputPath);
  try {
    return await erstelleDiagnoseBericht(adapter, nodeSha256, optionen);
  } finally {
    adapter.close();
  }
}
