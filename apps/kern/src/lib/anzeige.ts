import { lokalesDatumDe } from "@fachwerk/portal-paket/client";
import { formatHours } from "@fachwerk/schema/client";
export { formatiereGroesse, formatiereZeitpunktBerlin } from "@fachwerk/schema/client";

/** „Name, Vorname“; ohne Vornamen nur der Name. */
export const nameVorname = (p: { name: string; vorname?: string | null }) =>
  p.vorname ? `${p.name}, ${p.vorname}` : p.name;

const KOPFRECHNUNG = [
  ["ermaessigung_ch", "−", "Erm.", "Ermäßigung"],
  ["abwesenheit_ch", "−", "Abw.", "Abwesenheit"],
  ["andere_schule_ch", "−", "Abord.", "andere Schule"],
  ["mehrleistung_ch", "+", "Mehrl.", "Mehrleistung"],
  ["anrechnung_ch", "−", "Anr.", "Anrechnung"],
] as const;

/** Zu- und Abschläge der Kopfrechnung, die nicht null sind, z. B. „ − 2,0 Erm. + 1,0 Mehrl.“. */
export function kopfrechnungText(kr: Record<(typeof KOPFRECHNUNG)[number][0], number>, lang = false) {
  return KOPFRECHNUNG.filter(([feld]) => kr[feld] > 0)
    .map(([feld, zeichen, kurzname, name]) => ` ${zeichen} ${formatHours(kr[feld])} ${lang ? name : kurzname}`)
    .join("");
}

/** Schriftfarbe eines Stundensaldos nach seiner Höhe. */
export function saldoFarbe(saldo_ch: number) {
  const betrag = Math.abs(saldo_ch);
  return betrag > 300 ? "text-red-800" : betrag > 100 ? "text-amber-900" : "text-emerald-800";
}

/** Stundenangaben innerhalb eines Satzes; Gliederungsnummern („1.1 Schulleitung“) und Datumsangaben bleiben außen vor. */
const STUNDEN_IM_TEXT =
  /(?<![\d.,-]|\d-)(-?\d+)\.(\d{1,2})(?= Std\b| freie| →| ±|\/-?\d+(?:\.\d{1,2})? Std\b)|(?<=→ )(-?\d+)\.(\d{1,2})(?=$|[),;]| ·)/g;

/** Setzt in Meldungstexten des Servers das Dezimalkomma, z. B. „2.5 Std.“ zu „2,5 Std.“ und „24.0 Std.“ zu „24 Std.“. */
export const mitKomma = (text: string) =>
  text.replace(STUNDEN_IM_TEXT, (_treffer, g1, n1, g2, n2) => {
    const ganz = g1 ?? g2;
    const nach = String(n1 ?? n2).replace(/0+$/, "");
    return nach ? `${ganz},${nach}` : ganz;
  });

const ohneNullen = (text: string) => text.replace(/^0+/, "").toUpperCase();

/** Lerngruppe mit Jahrgang davor, sofern die Bezeichnung ihn nicht schon enthält („5a“, „07a“, „Q2 LK1“). */
export const lerngruppeMitJahrgang = (jahrgang: string, bezeichnung: string) =>
  ohneNullen(bezeichnung).startsWith(ohneNullen(jahrgang)) ? bezeichnung : `${jahrgang} ${bezeichnung}`;

/** Bearbeitungsstand eines Fachs in der Unterrichtsverteilung. */
export const FACHSTATUS: Record<string, string> = {
  offen: "Offen",
  vorlage_ausgegeben: "Vorlage ausgegeben",
  eingelesen: "Eingelesen",
  entschieden: "Entschieden 🔒",
};

/** Heutiger Tag in deutscher Zeit als „JJJJ-MM-TT“, auf Server und Browser gleich. */
export const heuteDe = () => lokalesDatumDe();

const ISO_DATUM_AM_ANFANG = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const ISO_ZEIT_NACH_DATUM = /^\d{4}-\d{2}-\d{2}[T\s](\d{2}:\d{2})(?::(\d{2}))?/;
const ISO_DATUM_IM_TEXT = /(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g;

function istKalenderdatum(jahr: number, monat: number, tag: number): boolean {
  if (monat < 1 || monat > 12 || tag < 1 || tag > 31) return false;
  const d = new Date(Date.UTC(jahr, monat - 1, tag));
  return d.getUTCFullYear() === jahr && d.getUTCMonth() === monat - 1 && d.getUTCDate() === tag;
}

/**
 * Formatiert ein ISO-Datum („2026-08-01“) oder einen ISO-Zeitstempel („2026-12-17T14:30:00Z“)
 * einheitlich deutsch als „TT.MM.JJJJ“. Leere Werte liefern „–“, unlesbare Texte bleiben unverändert.
 */
export function formatiereDatumDe(iso: string | null | undefined): string {
  if (iso == null) return "–";
  const text = iso.trim();
  if (!text) return "–";
  const treffer = ISO_DATUM_AM_ANFANG.exec(text);
  if (!treffer) return iso;
  const [, jahrStr, monatStr, tagStr] = treffer;
  if (!istKalenderdatum(Number(jahrStr), Number(monatStr), Number(tagStr))) return iso;
  return `${tagStr}.${monatStr}.${jahrStr}`;
}

/**
 * Formatiert einen Zeitraum aus zwei ISO-Daten deutsch, z. B. „01.08.2026 – 31.01.2027“.
 * Fehlt ein Ende, wird „ab TT.MM.JJJJ“ bzw. „bis TT.MM.JJJJ“ ausgegeben; ohne beide Daten „–“.
 */
export function formatiereZeitraumDe(
  von: string | null | undefined,
  bis: string | null | undefined,
): string {
  const start = von?.trim() ? formatiereDatumDe(von) : null;
  const ende = bis?.trim() ? formatiereDatumDe(bis) : null;
  if (start && ende) return `${start} – ${ende}`;
  if (start) return `ab ${start}`;
  if (ende) return `bis ${ende}`;
  return "–";
}

/**
 * Formatiert einen ISO-Zeitstempel mit Datum und Uhrzeit deutsch („17.12.2026, 14:30“).
 * Ohne Uhrzeitanteil entspricht das Ergebnis `formatiereDatumDe`.
 */
export function formatiereZeitpunktDe(iso: string | null | undefined, mitSekunden = false): string {
  const datum = formatiereDatumDe(iso);
  if (!iso || datum === "–" || datum === iso) return datum;
  const zeit = ISO_ZEIT_NACH_DATUM.exec(iso.trim());
  if (!zeit) return datum;
  const uhr = mitSekunden && zeit[2] ? `${zeit[1]}:${zeit[2]}` : zeit[1];
  return `${datum}, ${uhr}`;
}

/** Ersetzt alle gültigen ISO-Daten („JJJJ-MM-TT“) in einem Hinweistext durch „TT.MM.JJJJ“. */
export function ersetzeIsoDatenDe(text: string): string {
  return text.replace(ISO_DATUM_IM_TEXT, (treffer, jahrStr: string, monatStr: string, tagStr: string) =>
    istKalenderdatum(Number(jahrStr), Number(monatStr), Number(tagStr))
      ? `${tagStr}.${monatStr}.${jahrStr}`
      : treffer,
  );
}
