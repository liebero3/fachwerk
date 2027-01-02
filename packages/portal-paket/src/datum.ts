const DE_DATUM_FORMAT = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Liefert das Kalenderdatum in deutscher Zeitzone (Europe/Berlin, JJJJ-MM-TT). */
export function lokalesDatumDe(date: Date = new Date()): string {
  const parts = DE_DATUM_FORMAT.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  if (year && month && day) return `${year}-${month}-${day}`;
  return DE_DATUM_FORMAT.format(date);
}

const ISO_DATUM_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Wandelt einen Zeitstempel (ISO-String oder Date) in das deutsche Kalenderdatum (JJJJ-MM-TT) um.
 * Reine Kalenderdaten („JJJJ-MM-TT“) bleiben unverändert; ungültige Strings fallen auf die ersten 10 Zeichen zurück.
 */
export function lokalesDatumAusZeitstempelDe(zeitstempel: string | Date): string {
  if (zeitstempel instanceof Date) {
    return Number.isNaN(zeitstempel.getTime()) ? "" : lokalesDatumDe(zeitstempel);
  }
  const trimmed = zeitstempel.trim();
  if (ISO_DATUM_RE.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) return lokalesDatumDe(new Date(parsed));
  return trimmed.slice(0, 10);
}
