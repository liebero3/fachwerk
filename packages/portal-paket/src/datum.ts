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
const ISO_DATUM_AM_ANFANG = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const ISO_MIT_ZEITZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Prüft, ob Jahr/Monat/Tag ein echtes Kalenderdatum bilden (schließt z. B. 30.02. aus). */
export function istKalenderdatum(jahr: number, monat: number, tag: number): boolean {
  if (monat < 1 || monat > 12 || tag < 1 || tag > 31) return false;
  const d = new Date(Date.UTC(jahr, monat - 1, tag));
  return d.getUTCFullYear() === jahr && d.getUTCMonth() === monat - 1 && d.getUTCDate() === tag;
}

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

/**
 * Formatiert ein ISO-Datum („2026-08-01“) oder einen ISO-Zeitstempel („2026-12-17T23:30:00Z“)
 * einheitlich deutsch als „TT.MM.JJJJ“. Zeitstempel mit expliziter Zeitzone werden vorab nach
 * Europe/Berlin umgerechnet; leere Werte liefern „–“, unlesbare Texte bleiben unverändert.
 */
export function formatiereDatumDe(iso: string | null | undefined): string {
  if (iso == null) return "–";
  const text = iso.trim();
  if (!text) return "–";
  const treffer = ISO_DATUM_AM_ANFANG.exec(text);
  if (!treffer) return iso;
  const [, jahrStr, monatStr, tagStr] = treffer;
  if (!istKalenderdatum(Number(jahrStr), Number(monatStr), Number(tagStr))) return iso;
  if (text.length > 10 && ISO_MIT_ZEITZONE.test(text)) {
    const berlinIso = lokalesDatumAusZeitstempelDe(text);
    const bt = ISO_DATUM_AM_ANFANG.exec(berlinIso);
    if (bt && istKalenderdatum(Number(bt[1]), Number(bt[2]), Number(bt[3]))) {
      return `${bt[3]}.${bt[2]}.${bt[1]}`;
    }
  }
  return `${tagStr}.${monatStr}.${jahrStr}`;
}
