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

/** Zerlegt JJJJ-MM-TT in Jahr, Monat und Tag (nur Schreibweise, noch keine Kalenderprüfung). */
function isoTeile(value: string): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m && [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Prüft streng auf ein echtes ISO-Kalenderdatum JJJJ-MM-TT im plausiblen Bereich [1990..2100]. */
export function istGueltigesIsoDatum(value: string): boolean {
  const teile = isoTeile(value);
  if (!teile) return false;
  const [year, month, day] = teile;
  // Date.UTC rechnet unmögliche Angaben (z. B. 31.02.) weiter; dann weicht das Ergebnis von der Eingabe ab.
  return (
    year >= 1990 && year <= 2100 && new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10) === value
  );
}

/** Addiert ganze Tage zu einem gültigen ISO-Datum (UTC-stabil). */
export function addDaysIso(isoDate: string, days: number): string {
  const teile = isoTeile(isoDate);
  if (!teile) throw new Fachfehler(`Ungültiges Datum: ${isoDate}`, 400, "UNGUELTIGES_DATUM");
  const [year, month, day] = teile;
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** Addiert ganze Monate zu einem ISO-Datum (UTC); ein nicht lesbares Datum bleibt unverändert. */
export function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCMonth(d.getUTCMonth() + months);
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
  if (/^\d+$/.test(trimmed)) return String(Number.parseInt(trimmed, 10));
  return trimmed;
}
