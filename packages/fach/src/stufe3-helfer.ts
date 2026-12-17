import { addDaysIso } from "./validierung.ts";
import type { EinsatzRec, PersonQualifikationRec, PlanAbzug, PlanstandRec } from "./types.ts";

/** Liefert das aktuelle Kalenderdatum in deutscher Zeitzone (Europe/Berlin, YYYY-MM-DD). */
export function lokalesDatumDe(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Berlin",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/**
 * Bestimmt den einheitlichen fachlichen Stichtag für einen Planstand (P1-5):
 * Liegt `heuteIso` im Halbjahr [gilt_ab, gilt_bis], gilt `heuteIso`;
 * für künftige Planstände gilt `gilt_ab`, für vergangene `gilt_bis`.
 */
export function stichtagFuerPlan(plan: Pick<PlanstandRec, "gilt_ab" | "gilt_bis">, heuteIso: string): string {
  if (heuteIso < plan.gilt_ab) return plan.gilt_ab;
  if (heuteIso > plan.gilt_bis) return plan.gilt_bis;
  return heuteIso;
}

/** Prüft, ob ein Einsatz am gegebenen Stichtag wirksam ist (kein Doppelzählen nach Wechsel ab Datum). */
export function istEinsatzWirksamAmStichtag(
  e: Pick<EinsatzRec, "beginnt_am" | "endet_am">,
  stichtagIso: string,
): boolean {
  if (e.beginnt_am && e.beginnt_am > stichtagIso) return false;
  if (e.endet_am && e.endet_am < stichtagIso) return false;
  return true;
}

/**
 * Ermittelt alle zum Stichtag wirksamen Einsätze aktiver Aufgaben eines Planstands.
 * Einheitliche Quelle für Unterrichtssoll, Topf-Bilanz, Belastungsbilanz & GVP (P1-5).
 */
export function ermittleWirksameAufgabenEinsaetze(
  abzug: PlanAbzug,
  zielPlanId: string,
  stichtagIso?: string,
): EinsatzRec[] {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  const stichtag = stichtagIso ?? (plan ? stichtagFuerPlan(plan, lokalesDatumDe()) : lokalesDatumDe());
  const aktivAufgabeIds = new Set(
    abzug.aufgaben.filter((a) => a.aktiv !== false).map((a) => a.aufgabe_id),
  );
  return abzug.einsaetze.filter(
    (e) =>
      e.plan_id === zielPlanId &&
      aktivAufgabeIds.has(e.aufgabe_id) &&
      istEinsatzWirksamAmStichtag(e, stichtag),
  );
}

/**
 * Prüft, ob für einen zeitlich beendeten Einsatz bereits ein nahtloser Nachfolger existiert (P2-5),
 * damit ein vollzogener Wechsel „ab Datum“ nicht sofort als dringende Frist erscheint.
 */
export function hatEinsatzNachfolge(
  alleEinsaetze: EinsatzRec[],
  e: EinsatzRec,
  partnerPlanId?: string | null,
): boolean {
  if (!e.endet_am) return false;
  const naechsterTag = addDaysIso(e.endet_am, 1);
  return alleEinsaetze.some(
    (other) =>
      other.einsatz_id !== e.einsatz_id &&
      other.aufgabe_id === e.aufgabe_id &&
      other.rolle === e.rolle &&
      other.detail === e.detail &&
      other.person_id !== e.person_id &&
      (other.plan_id === e.plan_id || (partnerPlanId !== null && partnerPlanId !== undefined && other.plan_id === partnerPlanId)) &&
      (other.beginnt_am === naechsterTag || (other.beginnt_am === null && other.plan_id === partnerPlanId)),
  );
}

export interface AktuellsterNachweis {
  key: string;
  neuester: PersonQualifikationRec;
  historie_anzahl: number;
}

/**
 * Ermittelt je (person_id, qualifikation_id) den jeweils aktuellsten Nachweis (P1-11):
 * unbefristet (`gueltig_bis === null`) gewinnt über befristet, sonst höchstes `gueltig_bis`,
 * bei Gleichstand höchstes `erworben_am`. Einheitlich genutzt in Sekretariat, Lagebild, GVP & Kollegium.
 */
export function ermittleAktuellsteNachweise(
  personQuals: PersonQualifikationRec[],
): Map<string, AktuellsterNachweis> {
  const gruppen = new Map<string, PersonQualifikationRec[]>();
  for (const pq of personQuals) {
    const key = `${pq.person_id}::${pq.qualifikation_id}`;
    const arr = gruppen.get(key) ?? [];
    arr.push(pq);
    gruppen.set(key, arr);
  }
  const res = new Map<string, AktuellsterNachweis>();
  for (const [key, list] of gruppen.entries()) {
    const sorted = [...list].sort((a, b) => {
      if (a.gueltig_bis === null && b.gueltig_bis !== null) return -1;
      if (a.gueltig_bis !== null && b.gueltig_bis === null) return 1;
      return (
        (b.gueltig_bis ?? "").localeCompare(a.gueltig_bis ?? "") ||
        (b.erworben_am ?? "").localeCompare(a.erworben_am ?? "")
      );
    });
    res.set(key, {
      key,
      neuester: sorted[0]!,
      historie_anzahl: list.length,
    });
  }
  return res;
}

const NEUTRALE_ABGANGSARTEN = new Map<string, string>([
  ["ruhestand", "Ruhestand"],
  ["pensionierung", "Ruhestand"],
  ["altersgrenze", "Ruhestand"],
  ["versetzung", "Versetzung"],
  ["abordnung", "Abordnung"],
  ["befristung", "Befristung"],
  ["elternzeit", "Elternzeit"],
  ["beurlaubung", "Beurlaubung"],
  ["sabbatjahr", "Freistellung"],
  ["vorbereitungsdienst", "Ende Vorbereitungsdienst"],
]);

/** Bildet abgang_art auf eine neutrale Sachliste ohne mögliche Gesundheitsbezüge ab (P2-26). */
export function neutralisiereAbgangGrund(abgangArt: string | null | undefined): string {
  const norm = (abgangArt ?? "").trim().toLowerCase();
  if (!norm) return "Abgang";
  for (const [needle, label] of NEUTRALE_ABGANGSARTEN.entries()) {
    if (norm.includes(needle)) return label;
  }
  return "Dienstlicher Abgang";
}
