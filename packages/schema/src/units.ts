import { ulid } from "ulid";

/** Hundertstel-Stunden als Festkomma-Ganzzahl (z. B. 25,5 Std. -> 2550). */
export type Centihours = number;

export function toCentihours(hours: number): Centihours {
  if (!Number.isFinite(hours)) {
    throw new Error(`Ungültiger Stundenwert: ${hours}`);
  }
  return Math.round(hours * 100);
}

export function fromCentihours(ch: Centihours): number {
  return Math.round(ch) / 100;
}

export function formatHours(ch: Centihours, withSign = false): string {
  const val = fromCentihours(ch);
  const sign = withSign && val > 0 ? "+" : "";
  return `${sign}${val.toFixed(val % 1 === 0 ? 1 : 2).replace(/0$/, "").replace(".", ",")}`;
}

export function newId(prefix?: string): string {
  const raw = ulid();
  return prefix ? `${prefix}_${raw}` : raw;
}

const SQLITE_HEADER = "SQLite format 3\0";

/** Prüft die ersten 16 Bytes auf eine rohe SQLite-Datenbankdatei (Client- & Server-Schutz). */
export function hasSqliteMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 16) return false;
  for (let i = 0; i < 16; i++) {
    if (bytes[i] !== SQLITE_HEADER.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

/** Prüft auf ein ZIP-Archiv (Magic Bytes PK..). */
export function hasZipMagicBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}
