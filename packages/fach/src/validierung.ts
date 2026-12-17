/**
 * Gemeinsame fachliche Validierungs- und Fehlerhelfer für Stufe 1+.
 */

export class Fachfehler extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(message: string, status = 400, code = "FACHFEHLER", details?: Record<string, unknown>) {
    super(message);
    this.name = "Fachfehler";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Prüft streng auf ein echtes ISO-Kalenderdatum JJJJ-MM-TT im plausiblen Bereich [1990..2100]. */
export function istGueltigesIsoDatum(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const year = Number.parseInt(m[1]!, 10);
  const month = Number.parseInt(m[2]!, 10);
  const day = Number.parseInt(m[3]!, 10);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/** Addiert ganze Tage zu einem gültigen ISO-Datum (UTC-stabil). */
export function addDaysIso(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) throw new Fachfehler(`Ungültiges Datum: ${isoDate}`, 400, "UNGUELTIGES_DATUM");
  const d = new Date(
    Date.UTC(
      Number.parseInt(m[1]!, 10),
      Number.parseInt(m[2]!, 10) - 1,
      Number.parseInt(m[3]!, 10) + days,
    ),
  );
  return d.toISOString().slice(0, 10);
}

/** Prüft streng auf ein gültiges Schuljahr im Format JJJJ/JJ mit JJ = (JJJJ + 1) mod 100. */
export function istGueltigesSchuljahr(value: string): boolean {
  const m = /^(\d{4})\/(\d{2})$/.exec(value.trim());
  if (!m) return false;
  const start = Number.parseInt(m[1]!, 10);
  const endTwo = Number.parseInt(m[2]!, 10);
  if (start < 2000 || start > 2100) return false;
  return (start + 1) % 100 === endTwo;
}

/**
 * Kanonische Jahrgangsschreibweise im gesamten Fachwerk-Schema (P2-6):
 * Sek I ohne führende Null ("5".."10"), Sek II groß ("EF", "Q1", "Q2").
 */
export function kanonischerJahrgang(jg: string): string {
  const trimmed = jg.trim().toUpperCase();
  if (trimmed === "EF" || trimmed === "Q1" || trimmed === "Q2") return trimmed;
  const num = Number.parseInt(trimmed, 10);
  if (!Number.isNaN(num) && /^\d+$/.test(trimmed)) {
    return String(num);
  }
  return trimmed;
}
