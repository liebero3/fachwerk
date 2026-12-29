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
