import { unzipSync } from "fflate";
import { hasSqliteMagicBytes } from "@fachwerk/schema/client";

/** Maximale unkomprimierte Größe einer SQLite-Datei aus einem ZIP-Archiv (Schutz vor ZIP-Bomben). */
export const MAX_UNCOMPRESSED_SQLITE_BYTES = 250 * 1024 * 1024; // 250 MiB

/**
 * Entpackt ausschließlich die erste gültige SQLite-Datei aus einem ZIP-Archiv mit harter
 * Größenbegrenzung (fflate filter prüft bereits im Central Directory vor dem Dekomprimieren).
 */
export function extractSqliteFromZipSafe(
  zipBytes: Uint8Array,
  maxBytes = MAX_UNCOMPRESSED_SQLITE_BYTES,
): Uint8Array {
  let matchedName: string | null = null;
  let oversized = false;

  const files = unzipSync(zipBytes, {
    filter(file) {
      const lower = file.name.toLowerCase();
      const isCandidate = lower.endsWith(".sqlite") || lower.endsWith(".sqlite3") || lower.endsWith(".db");
      if (!isCandidate) return false;
      if (file.originalSize > maxBytes) {
        oversized = true;
        return false;
      }
      if (matchedName !== null) return false;
      matchedName = file.name;
      return true;
    },
  });

  if (oversized) {
    throw new Error(
      `SQLite-Datei im ZIP-Archiv überschreitet das Limit von ${Math.round(maxBytes / (1024 * 1024))} MiB.`,
    );
  }

  if (!matchedName || !files[matchedName]) {
    throw new Error("Das ZIP-Archiv enthält keine gültige SQLite-Datei (.sqlite / .sqlite3).");
  }

  const out = files[matchedName]!;
  if (out.byteLength > maxBytes) {
    throw new Error(
      `Entpackte SQLite-Datei überschreitet das Limit von ${Math.round(maxBytes / (1024 * 1024))} MiB.`,
    );
  }
  if (!hasSqliteMagicBytes(out)) {
    throw new Error("Die im ZIP-Archiv gefundene Datei ist keine gültige SQLite-Datenbank.");
  }
  return out;
}
