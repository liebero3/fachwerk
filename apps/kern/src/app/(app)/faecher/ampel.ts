import type { FachbilanzZeile } from "@fachwerk/fach";

export const AMPEL_RANG = { kritisch: 0, hinweis: 1, ok: 2 };

/** Darstellung der Fachampel; Zeichen und Wort stehen immer neben der Farbe. */
export const AMPEL = {
  kritisch: { farbe: "bg-red-100 text-red-900", zeichen: "▲", wort: "Kritisch" },
  hinweis: { farbe: "bg-amber-100 text-amber-950", zeichen: "●", wort: "Hinweis" },
  ok: { farbe: "bg-emerald-100 text-emerald-900", zeichen: "✓", wort: "Versorgt" },
};

/** Ausnahmen zuerst: Ampel, dann unbesetzte, dann fachfremde Stunden, dann Fachname. */
export function nachDringlichkeit(a: FachbilanzZeile, b: FachbilanzZeile): number {
  return (
    AMPEL_RANG[a.ampel] - AMPEL_RANG[b.ampel] ||
    b.unbesetzt_ch - a.unbesetzt_ch ||
    b.fachfremd_ch - a.fachfremd_ch ||
    a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de")
  );
}
