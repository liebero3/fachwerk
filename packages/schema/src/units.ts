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
  return `${sign}${String(val).replace(".", ",")}`;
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

/** Formatiert Byte-Größen lesbar in B, KiB oder MiB (deutsches Dezimalkomma). */
export function formatiereGroesse(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MiB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KiB`;
  return `${bytes} B`;
}

/** Formatiert einen Zeitpunkt (Date oder ISO-String) in Europe/Berlin; bei leerem Wert `leer` (Standard „–“). */
export function formatiereZeitpunktBerlin(
  wert: Date | string | null | undefined,
  optionen?: { mitUhr?: boolean; mitSekunden?: boolean; leer?: string },
): string {
  const leer = optionen?.leer ?? "–";
  if (wert === null || wert === undefined || wert === "") return leer;
  const date = wert instanceof Date ? wert : new Date(wert);
  if (Number.isNaN(date.getTime())) {
    return typeof wert === "string" ? wert.slice(0, 16).replace("T", " ") : leer;
  }
  const suffix = optionen?.mitUhr === false ? "" : " Uhr";
  try {
    return `${new Intl.DateTimeFormat("de-DE", {
      timeZone: "Europe/Berlin",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      ...(optionen?.mitSekunden ? { second: "2-digit" } : {}),
    }).format(date)}${suffix}`;
  } catch {
    const laenge = optionen?.mitSekunden ? 19 : 16;
    return `${date.toISOString().slice(0, laenge).replace("T", " ")} UTC`;
  }
}
