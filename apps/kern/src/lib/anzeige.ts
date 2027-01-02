import { formatHours } from "@fachwerk/schema/client";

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
