import type { Centihours } from "@fachwerk/schema";
import { addDaysIso } from "./validierung.ts";
import type { EinsatzRec, PersonQualifikationRec, PlanAbzug, PlanstandRec } from "./types.ts";

/**
 * P0-1: Prüft, ob eine `person_qualifikation`-Zeile ein formaler Nachweis (Schutzklasse 1, SVWS/Schule)
 * ist und NICHT aus der freiwilligen Selbstauskunft (Schutzklasse 2) stammt.
 */
export function istFormaleQualifikation(
  pq: Pick<PersonQualifikationRec, "erfasst_quelle" | "nachweis">,
): boolean {
  return pq.erfasst_quelle !== "Selbstauskunft" && pq.nachweis !== "Selbstauskunft";
}

export function istWunschSichtbarFuerSchulleitung(sichtbarFuer: string | null | undefined): boolean {
  return (
    sichtbarFuer === "nur Schulleitung" ||
    sichtbarFuer === "auch Aufgabenplanung" ||
    sichtbarFuer === "auch die eigene Fachschaft" ||
    sichtbarFuer === "Aufgabenplanung" ||
    sichtbarFuer === "Fachschaft"
  );
}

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

/** Anzahl Kalendertage inkl. Start- und Enddatum (UTC-tagesgenau, deterministisch). */
export function tageInklusiv(vonIso: string, bisIso: string): number {
  if (vonIso > bisIso) return 0;
  const a = Date.parse(`${vonIso}T00:00:00Z`);
  const b = Date.parse(`${bisIso}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.floor((b - a) / 86_400_000) + 1;
}

/**
 * Bestimmt den fachlichen Stichtag für die aktuelle Zuständigkeitsanzeige eines Planstands:
 * Liegt `heuteIso` im Halbjahr [gilt_ab, gilt_bis], gilt `heuteIso`;
 * für künftige Planstände gilt `gilt_ab`, für vergangene `gilt_bis`.
 */
export function stichtagFuerPlan(plan: Pick<PlanstandRec, "gilt_ab" | "gilt_bis">, heuteIso: string): string {
  if (heuteIso < plan.gilt_ab) return plan.gilt_ab;
  if (heuteIso > plan.gilt_bis) return plan.gilt_bis;
  return heuteIso;
}

/** Prüft, ob ein Einsatz am gegebenen Stichtag wirksam ist. */
export function istEinsatzWirksamAmStichtag(
  e: Pick<EinsatzRec, "beginnt_am" | "endet_am">,
  stichtagIso: string,
): boolean {
  if (e.beginnt_am && e.beginnt_am > stichtagIso) return false;
  if (e.endet_am && e.endet_am < stichtagIso) return false;
  return true;
}

/** Prüft, ob ein Einsatz das Halbjahr [gilt_ab, gilt_bis] mindestens an einem Tag berührt (N-4). */
export function beruehrtHalbjahr(
  e: Pick<EinsatzRec, "beginnt_am" | "endet_am">,
  plan: Pick<PlanstandRec, "gilt_ab" | "gilt_bis">,
): boolean {
  const effAb = e.beginnt_am && e.beginnt_am > plan.gilt_ab ? e.beginnt_am : plan.gilt_ab;
  const effBis = e.endet_am && e.endet_am < plan.gilt_bis ? e.endet_am : plan.gilt_bis;
  return effAb <= effBis;
}

/**
 * Prüft, ob ein Einsatz im Planstand als wirksamer Träger gezählt und in Ausgabe 2 angezeigt wird (N-4):
 * - Bei künftigen Plänen (`heuteIso < plan.gilt_ab`): jeder Einsatz, der das Halbjahr berührt
 *   (ein Einsatz ab Tag 2 oder nach unterjährigem Wechsel fällt damit nicht als N. N. weg).
 * - Im laufenden Halbjahr (`gilt_ab <= heuteIso <= gilt_bis`): am Stichtag `heuteIso` wirksam,
 *   sodass bereits abgelöste Vorgänger in Ausgabe 2 nicht mehr erscheinen.
 * - Bei vergangenen/abgeschlossenen Plänen (`heuteIso > plan.gilt_bis`): zum Halbjahresende wirksam.
 */
export function istEinsatzImPlanAktiv(
  e: Pick<EinsatzRec, "beginnt_am" | "endet_am">,
  plan: Pick<PlanstandRec, "gilt_ab" | "gilt_bis">,
  heuteIso: string,
): boolean {
  if (!beruehrtHalbjahr(e, plan)) return false;
  if (heuteIso < plan.gilt_ab) {
    return true;
  }
  const stichtag = stichtagFuerPlan(plan, heuteIso);
  return istEinsatzWirksamAmStichtag(e, stichtag);
}

/**
 * Berechnet den zeitanteiligen Anrechnungsstunden-Anteil eines Einsatzes im Halbjahr [gilt_ab, gilt_bis] (N-4).
 * - Gilt der Einsatz für das gesamte Halbjahr: exakt `anrechnungsstunden_ch`.
 * - Gilt er nur teilweise (z. B. nach Wechsel ab Datum oder Start ab Tag 2): anteilig nach Kalendertagen.
 * - Vollständig deterministisch und kalendertagsunabhängig (nutzt kein Systemdatum).
 */
export function berechneAnrechnungsanteilCh(
  e: Pick<EinsatzRec, "beginnt_am" | "endet_am" | "anrechnungsstunden_ch">,
  plan: Pick<PlanstandRec, "gilt_ab" | "gilt_bis">,
): Centihours {
  if (e.anrechnungsstunden_ch <= 0) return 0;
  const effAb = e.beginnt_am && e.beginnt_am > plan.gilt_ab ? e.beginnt_am : plan.gilt_ab;
  const effBis = e.endet_am && e.endet_am < plan.gilt_bis ? e.endet_am : plan.gilt_bis;
  if (effAb > effBis) return 0;
  if (effAb <= plan.gilt_ab && effBis >= plan.gilt_bis) {
    return e.anrechnungsstunden_ch;
  }
  const gesamtTage = tageInklusiv(plan.gilt_ab, plan.gilt_bis);
  const einsatzTage = tageInklusiv(effAb, effBis);
  if (gesamtTage <= 0 || einsatzTage <= 0) return 0;
  return Math.round((e.anrechnungsstunden_ch * einsatzTage) / gesamtTage);
}

export interface WirksamerAufgabenEinsatz {
  einsatz: EinsatzRec;
  anrechnung_anteil_ch: Centihours;
}

/**
 * Einheitliche, kalendertagsunabhängige Quelle für alle Halbjahres-Anrechnungen (N-3 & N-4):
 * Berücksichtigt ausschließlich aktive Aufgaben (`aufgabe.aktiv !== false`), deren Einsätze das Halbjahr berühren,
 * und rechnet unterjährige Zeiträume zeitanteilig nach Tagen (keine Doppelzählung, kein Verlust bei Wechsel).
 * Wird konsistent genutzt in Unterrichtssoll, Kollegiumsliste, UV-Salden, Topf-Bilanz & Belastungsbilanz.
 */
export function ermittleHalbjahresAnrechnungen(
  abzug: PlanAbzug,
  zielPlanId: string,
): WirksamerAufgabenEinsatz[] {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  if (!plan) return [];
  const aktivAufgabeIds = new Set(
    abzug.aufgaben.filter((a) => a.aktiv !== false).map((a) => a.aufgabe_id),
  );
  const out: WirksamerAufgabenEinsatz[] = [];
  for (const e of abzug.einsaetze) {
    if (e.plan_id !== zielPlanId) continue;
    if (!aktivAufgabeIds.has(e.aufgabe_id)) continue;
    if (!beruehrtHalbjahr(e, plan)) continue;
    out.push({
      einsatz: e,
      anrechnung_anteil_ch: berechneAnrechnungsanteilCh(e, plan),
    });
  }
  return out;
}

/** Summiert die zeitanteiligen Halbjahres-Anrechnungsstunden je Person (N-3 & N-4). */
export function berechneAnrechnungJePersonMap(
  abzug: PlanAbzug,
  zielPlanId: string,
): Map<string, Centihours> {
  const res = new Map<string, Centihours>();
  for (const item of ermittleHalbjahresAnrechnungen(abzug, zielPlanId)) {
    if (item.anrechnung_anteil_ch <= 0) continue;
    res.set(
      item.einsatz.person_id,
      (res.get(item.einsatz.person_id) ?? 0) + item.anrechnung_anteil_ch,
    );
  }
  return res;
}

/**
 * Ermittelt alle im Planstand wirksamen Einsätze aktiver Aufgaben (optional am Stichtag `stichtagIso`).
 * Ohne `stichtagIso` werden deterministisch alle Einsätze zurückgegeben, die das Halbjahr berühren.
 */
export function ermittleWirksameAufgabenEinsaetze(
  abzug: PlanAbzug,
  zielPlanId: string,
  stichtagIso?: string,
): EinsatzRec[] {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  if (!plan) return [];
  const aktivAufgabeIds = new Set(
    abzug.aufgaben.filter((a) => a.aktiv !== false).map((a) => a.aufgabe_id),
  );
  return abzug.einsaetze.filter((e) => {
    if (e.plan_id !== zielPlanId || !aktivAufgabeIds.has(e.aufgabe_id)) return false;
    if (stichtagIso) {
      return istEinsatzImPlanAktiv(e, plan, stichtagIso);
    }
    return beruehrtHalbjahr(e, plan);
  });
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
