import initSqlJs from "sql.js";
import { hasSqliteMagicBytes, hasZipMagicBytes, type DiagnoseBericht, type ImportPaketV1 } from "@fachwerk/schema/client";
import type { SqliteReadonlyAdapter } from "../adapter.ts";
import { erstelleDiagnoseBericht, extrahiereImportPaket, type ExtraktionOptionen } from "../extractor.ts";
import { sha256Bytes } from "../bloom-hmac.ts";
import { extractSqliteFromZipSafe } from "../zip-safe.ts";

export async function webSha256(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const subtle = globalThis.crypto?.subtle;
  const digest =
    subtle && typeof subtle.digest === "function"
      ? new Uint8Array(await subtle.digest("SHA-256", bytes))
      : sha256Bytes(bytes);
  return Array.from(digest)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Öffnet eine SVWS-SQLite- oder ZIP-Datei vollständig im Arbeitsspeicher über SQLite-WASM (sql.js).
 * Gedacht ausschließlich für das eigenständige Offline-Werkzeug (apps/extraktor/web) außerhalb des Kerns.
 */
export async function openWasmSqliteReadonly(
  inputBytes: Uint8Array,
  options?: { locateWasmFile?: (file: string) => string; wasmBinary?: Uint8Array },
): Promise<SqliteReadonlyAdapter> {
  let sqliteBytes = inputBytes;
  if (hasZipMagicBytes(inputBytes)) {
    sqliteBytes = extractSqliteFromZipSafe(inputBytes);
  } else if (!hasSqliteMagicBytes(inputBytes)) {
    throw new Error("Datei ist weder eine gültige SQLite-Datenbank noch ein ZIP-Archiv.");
  }

  const sqlConfig = options?.wasmBinary
    ? { wasmBinary: options.wasmBinary.buffer.slice(options.wasmBinary.byteOffset, options.wasmBinary.byteOffset + options.wasmBinary.byteLength) as ArrayBuffer }
    : options?.locateWasmFile
      ? { locateFile: options.locateWasmFile }
      : undefined;
  const SQL = await initSqlJs(sqlConfig);
  const db = new SQL.Database(sqliteBytes);

  return {
    query<T extends Record<string, unknown>>(sql: string, params: ReadonlyArray<string | number | null> = []): T[] {
      const stmt = db.prepare(sql);
      try {
        if (params.length > 0) {
          stmt.bind(params as Array<string | number | null>);
        }
        const out: T[] = [];
        while (stmt.step()) {
          out.push(stmt.getAsObject() as T);
        }
        return out;
      } finally {
        stmt.free();
      }
    },
    listTables(): Set<string> {
      const res = db.exec(`SELECT name FROM sqlite_master WHERE type IN ('table', 'view')`);
      const values = res[0]?.values ?? [];
      return new Set(values.map((v) => String(v[0])));
    },
    getTableColumns(table: string): Set<string> {
      const safe = table.replace(/"/g, '""');
      const res = db.exec(`PRAGMA table_info("${safe}")`);
      const values = res[0]?.values ?? [];
      return new Set(values.map((v) => String(v[1])));
    },
    close() {
      db.close();
    },
  };
}

export async function extrahiereAusBytesWasm(
  bytes: Uint8Array,
  optionen?: ExtraktionOptionen & {
    locateWasmFile?: (file: string) => string;
    wasmBinary?: Uint8Array;
  },
): Promise<ImportPaketV1> {
  const adapter = await openWasmSqliteReadonly(bytes, {
    locateWasmFile: optionen?.locateWasmFile,
    wasmBinary: optionen?.wasmBinary,
  });
  try {
    return await extrahiereImportPaket(adapter, webSha256, optionen);
  } finally {
    adapter.close();
  }
}

export async function diagnoseAusBytesWasm(
  bytes: Uint8Array,
  optionen?: {
    abschnittId?: number;
    erzeugtAm?: string;
    locateWasmFile?: (file: string) => string;
    wasmBinary?: Uint8Array;
  },
): Promise<DiagnoseBericht> {
  const adapter = await openWasmSqliteReadonly(bytes, {
    locateWasmFile: optionen?.locateWasmFile,
    wasmBinary: optionen?.wasmBinary,
  });
  try {
    return await erstelleDiagnoseBericht(adapter, webSha256, optionen);
  } finally {
    adapter.close();
  }
}
