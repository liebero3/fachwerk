import { and, desc, eq, inArray } from "drizzle-orm";
import {
  aenderungsprotokoll,
  bedarf,
  einsatz,
  fachrahmen,
  fachschaftsstatus,
  jahrgangsgeruest,
  kapazitaet,
  lerngruppe,
  newId,
  person,
  person_qualifikation,
  planstand,
  qualifikation,
  uv_konflikt_status,
  withImmediateTransaction,
  zuteilung,
  type Centihours,
  type FachwerkConnection,
} from "@fachwerk/schema";
import {
  berechneUnterrichtssollMap,
  ermittleWirksameZuteilungen,
  pruefeUnterrichtsQualifikation,
} from "./abfragen.ts";
import { ladePlanAbzugAusDb } from "./import-service.ts";
import { protokolliere } from "./protokoll.ts";
import { berechneAnrechnungJePersonMap, istFormaleQualifikation, lokalesDatumDe } from "./stufe3-helfer.ts";
import {
  EBENE_ENTSCHEIDUNG,
  EBENE_VORBELEGUNG,
  EBENE_VORSCHLAG,
  addiere,
  anhaengen,
  aufnehmen,
  ebenePrio,
  ersteKapazitaetJePerson,
  felder,
  giltImJahrespaar,
  giltLerngruppeImPlan,
  personName,
  rangAusQualifikationsart,
  rangPrio,
  schneideIntervallAus,
  type SaldenMap,
} from "./uv-helfer.ts";
import {
  addDaysIso,
  Fachfehler,
  istGueltigesIsoDatum,
  istGueltigesSchuljahr,
  kanonischerJahrgang,
} from "./validierung.ts";
import type {
  FachRec,
  LerngruppeRec,
  PlanAbzug,
  PlanstandRec,
  QualifikationsRang,
  UvKonflikt,
  ZuteilungRec,
} from "./types.ts";

export { EBENE_ENTSCHEIDUNG, EBENE_VORBELEGUNG, EBENE_VORSCHLAG, ebenePrio, giltLerngruppeImPlan };

// ---------------------------------------------------------------------------
// Hilfsfunktionen: Jahrespaar, Ebenen, Zeitraum-Split, Korrekturgruppen
// ---------------------------------------------------------------------------

const SCHRIFTLICHE_HAUPTFAECHER = new Set(["D", "M", "E", "F", "F6", "L", "L6", "S", "S0", "S8"]);

export function istKlassenverbandKursart(kursart: string): boolean {
  const k = kursart.trim().toLowerCase();
  return k === "klassenverband" || k === "puk" || k === "klassenunterricht";
}

/** Klassenkürzel einer Lerngruppe; bei Klassenverbänden ersatzweise deren Bezeichnung. */
function klassenName(lg: LerngruppeRec): string {
  return (lg.klassen_kuerzel || (istKlassenverbandKursart(lg.kursart) ? lg.bezeichnung : "")).trim();
}

export function istSek2Jahrgang(kanonisch: string): boolean {
  return kanonisch === "EF" || kanonisch === "Q1" || kanonisch === "Q2";
}

export interface JahrespaarInfo {
  plan: PlanstandRec;
  partner: PlanstandRec | null;
  hj1: PlanstandRec | null;
  hj2: PlanstandRec | null;
  paar_ab: string;
  paar_bis: string;
  schuljahr: string;
  ist_planung: boolean;
}

export function ermittleJahrespaar(abzug: PlanAbzug, planId: string): JahrespaarInfo | null {
  const plan = abzug.planstaende.find((p) => p.plan_id === planId && p.art !== "Variante");
  if (!plan) return null;
  const partner = plan.partner_plan_id
    ? (abzug.planstaende.find((p) => p.plan_id === plan.partner_plan_id && p.art !== "Variante") ?? null)
    : null;
  const halbjahrsPlan = (endung: string) => [plan, partner].find((p) => p?.halbjahr.endsWith(endung)) ?? null;
  return {
    plan,
    partner,
    hj1: halbjahrsPlan("-1"),
    hj2: halbjahrsPlan("-2"),
    paar_ab: partner && partner.gilt_ab < plan.gilt_ab ? partner.gilt_ab : plan.gilt_ab,
    paar_bis: partner && partner.gilt_bis > plan.gilt_bis ? partner.gilt_bis : plan.gilt_bis,
    schuljahr: plan.halbjahr.replace(/-[12]$/, ""),
    ist_planung: plan.art === "Planung",
  };
}

/** True genau dann, wenn beide Halbjahre des Jahrespaars gemeinsam im Status „Planung“ sind. */
export function istGekoppeltesPlanungsPaar(paar: JahrespaarInfo): boolean {
  return paar.partner !== null && paar.plan.art === "Planung" && paar.partner.art === "Planung";
}

/** IDs der gekoppelten Pläne: nur bei gemeinsamem Planungs-Jahrespaar beide Halbjahre, sonst strikt der aktive Planstand. */
export function planungsPlanIds(paar: JahrespaarInfo): string[] {
  return istGekoppeltesPlanungsPaar(paar) ? [paar.plan.plan_id, paar.partner!.plan_id] : [paar.plan.plan_id];
}

/**
 * Liefert die wirksamen Fachrahmen des Planstands (im gekoppelten Planungs-Jahrespaar inkl. Partner),
 * deterministisch dedupliziert nach (person_id, fach_id, stufe) mit Vorrang für `paar.plan.plan_id`.
 */
function holeWirksameFachrahmen(
  abzug: PlanAbzug,
  paar: JahrespaarInfo,
): NonNullable<PlanAbzug["fachrahmen"]> {
  const plIds = new Set(planungsPlanIds(paar));
  const kandidaten = (abzug.fachrahmen ?? [])
    .filter((fr) => plIds.has(fr.plan_id))
    .sort((a, b) => {
      const pa = a.plan_id === paar.plan.plan_id ? 0 : 1;
      const pb = b.plan_id === paar.plan.plan_id ? 0 : 1;
      return pa - pb || a.plan_id.localeCompare(b.plan_id);
    });
  const nachSchluessel = new Map<string, NonNullable<PlanAbzug["fachrahmen"]>[number]>();
  for (const fr of kandidaten) {
    const sig = `${fr.person_id}|${fr.fach_id}|${fr.stufe}`;
    if (!nachSchluessel.has(sig)) nachSchluessel.set(sig, fr);
  }
  return [...nachSchluessel.values()];
}

export function holeJahrespaarLerngruppen(abzug: PlanAbzug, paar: JahrespaarInfo): LerngruppeRec[] {
  // P0-1 & P1-1: Gekoppeltes Jahrespaar nur, solange beide Pläne gemeinsam in Planung sind.
  // Bei gemischtem Status (z. B. 1. HJ gültig, 2. HJ Planung) oder Einzelplänen gelten strikt
  // die im aktiven Halbjahr wirksamen Lerngruppen des eigenen Planstands.
  const koppelMitPartner = istGekoppeltesPlanungsPaar(paar);
  return abzug.lerngruppen.filter(
    (l) =>
      (l.plan_id === paar.plan.plan_id || (koppelMitPartner && l.plan_id === paar.partner!.plan_id)) &&
      (koppelMitPartner || giltLerngruppeImPlan(l, paar.plan)),
  );
}

export function standardZeitraumFuerLerngruppe(
  lg: LerngruppeRec,
  paar: JahrespaarInfo,
): { gilt_ab: string; gilt_bis: string } {
  const zeitraum = ({ gilt_ab, gilt_bis }: PlanstandRec) => ({ gilt_ab, gilt_bis });
  // P1-1: Sobald das Jahrespaar nicht beidseitig in Planung ist, bleibt der Standardzeitraum strikt im aktiven Halbjahr.
  if (!paar.ist_planung || !istGekoppeltesPlanungsPaar(paar)) return zeitraum(paar.plan);
  if (lg.gilt_in === "nur 1. HJ" && paar.hj1) return zeitraum(paar.hj1);
  if (lg.gilt_in === "nur 2. HJ" && paar.hj2) return zeitraum(paar.hj2);
  return { gilt_ab: paar.paar_ab, gilt_bis: paar.paar_bis };
}

/** Bisherige Hauptlehrkraft je Vorgänger-Lerngruppe der übergebenen Lerngruppen. */
function ermittleVorgaengerPersonen(
  abzug: PlanAbzug,
  lgs: Array<Pick<LerngruppeRec, "vorgaenger_id">>,
): Map<string, string> {
  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const planIds = new Set<string>();
  for (const lg of lgs) {
    const vLg = lg.vorgaenger_id ? lgById.get(lg.vorgaenger_id) : undefined;
    if (vLg) planIds.add(vLg.plan_id);
  }
  const personByLgId = new Map<string, string>();
  for (const planId of planIds) {
    for (const w of ermittleWirksameZuteilungen(abzug, planId)) {
      if (!w.zuteilung.doppelbesetzung && !personByLgId.has(w.lerngruppe.lerngruppe_id)) {
        personByLgId.set(w.lerngruppe.lerngruppe_id, w.zuteilung.person_id);
      }
    }
  }
  return personByLgId;
}

/**
 * R7: Berechnet alle effektiven Zeitscheiben über [zeitAb, zeitBis] mit Ebenen-Überlagerung je Teilintervall
 * (Entscheidung > Vorbelegung > Vorschlag), getrennt für Haupt- und Doppelbesetzungen.
 * Verschmilzt direkt aneinandergrenzende identische Segmente derselben Person/Ebene/Deputat.
 */
export function berechneEffektiveZeitscheiben(
  zuteilungen: ZuteilungRec[],
  zeitAb: string,
  zeitBis: string,
  istDoppel: boolean,
): ZuteilungRec[] {
  const cands = zuteilungen.filter(
    (z) => z.doppelbesetzung === istDoppel && z.gilt_ab <= zeitBis && z.gilt_bis >= zeitAb && z.gilt_ab <= z.gilt_bis,
  );
  if (cands.length === 0) return [];

  const punkteSet = new Set<string>();
  for (const z of cands) {
    const ab = z.gilt_ab < zeitAb ? zeitAb : z.gilt_ab;
    const bis = z.gilt_bis > zeitBis ? zeitBis : z.gilt_bis;
    punkteSet.add(ab);
    punkteSet.add(addDaysIso(bis, 1));
  }
  const punkte = [...punkteSet].sort();
  const segmente: ZuteilungRec[] = [];

  for (let i = 0; i < punkte.length - 1; i++) {
    const segAb = punkte[i]!;
    const segBis = addDaysIso(punkte[i + 1]!, -1);
    if (segAb > segBis) continue;
    const aktiv = cands.filter((z) => z.gilt_ab <= segAb && z.gilt_bis >= segBis);
    if (aktiv.length === 0) continue;
    const maxPrio = Math.max(...aktiv.map((z) => ebenePrio(z.ebene)));
    const gewinner = aktiv
      .filter((z) => ebenePrio(z.ebene) === maxPrio)
      .sort((a, b) => a.person_id.localeCompare(b.person_id));
    for (const g of gewinner) {
      segmente.push({ ...g, gilt_ab: segAb, gilt_bis: segBis });
    }
  }

  // Benachbarte identische Zeitscheiben derselben Person wieder sauber zusammenführen
  // (Z4: auch über Ebenen-Grenzen hinweg, z. B. Entscheidung im 1. HJ über identischem Vorschlag im 2. HJ,
  // damit kein Schein-Wechsel „HOF → HOF“ entsteht).
  segmente.sort(
    (a, b) =>
      a.gilt_ab.localeCompare(b.gilt_ab) ||
      a.person_id.localeCompare(b.person_id),
  );
  const merged: ZuteilungRec[] = [];
  for (const seg of segmente) {
    const prevIdx = merged.findIndex(
      (m) =>
        m.person_id === seg.person_id &&
        m.deputat_stunden_ch === seg.deputat_stunden_ch &&
        m.doppelbesetzung === seg.doppelbesetzung &&
        addDaysIso(m.gilt_bis, 1) === seg.gilt_ab,
    );
    if (prevIdx >= 0) {
      const prev = merged[prevIdx]!;
      const hoehereEbene = ebenePrio(seg.ebene) > ebenePrio(prev.ebene) ? seg.ebene : prev.ebene;
      merged[prevIdx] = {
        ...prev,
        ebene: hoehereEbene,
        gilt_bis: seg.gilt_bis,
        bemerkung: prev.bemerkung || seg.bemerkung || null,
      };
    } else {
      merged.push(seg);
    }
  }
  return merged.sort(
    (a, b) => a.gilt_ab.localeCompare(b.gilt_ab) || a.person_id.localeCompare(b.person_id),
  );
}

function sortKlassenNamen(a: string, b: string): number {
  const ma = /^0?(\d+)(.*)$/.exec(a.trim());
  const mb = /^0?(\d+)(.*)$/.exec(b.trim());
  if (ma && mb) {
    const diff = Number(ma[1]) - Number(mb[1]);
    if (diff !== 0) return diff;
    return ma[2]!.localeCompare(mb[2]!, "de");
  }
  return a.localeCompare(b, "de", { numeric: true });
}

export function sortJahrgang(a: string, b: string): number {
  const order = (x: string) => {
    const k = kanonischerJahrgang(x);
    if (k === "EF") return 11;
    if (k === "Q1") return 12;
    if (k === "Q2") return 13;
    const n = Number.parseInt(k, 10);
    return Number.isNaN(n) ? 99 : n;
  };
  return order(a) - order(b) || a.localeCompare(b, "de");
}

// ---------------------------------------------------------------------------
// Erweiterte 3-Stufen-Konfliktprüfung (UI/UX-Konzept 4.2 Punkt 5)
// ---------------------------------------------------------------------------

export type KonfliktBearbeitungsStatus = "offen" | "in_klaerung" | "geklaert_bleibt_so";

export interface UvKonfliktErweitert extends UvKonflikt {
  konflikt_key: string;
  status: KonfliktBearbeitungsStatus;
  notiz: string | null;
  fach_id?: string | null;
  fach_kuerzel?: string | null;
  lerngruppe_bezeichnung?: string | null;
  person_kuerzel?: string | null;
}

export function berechneErweiterteUvKonflikte(
  abzug: PlanAbzug,
  zielPlanId: string,
  optionen?: {
    zuteilungenOverride?: ZuteilungRec[];
    saldoToleranzCh?: Centihours;
    saldoBlockerCh?: Centihours;
  },
): {
  konflikte: UvKonfliktErweitert[];
  saldenHj1: SaldenMap;
  saldenHj2: SaldenMap;
  saldenAktiv: SaldenMap;
  korrekturgruppenByPerson: Map<string, { gesamt: number; oberstufe: number }>;
} {
  const toleranz = optionen?.saldoToleranzCh ?? abzug.schule_einstellung?.saldo_toleranz_ch ?? 100;
  const blocker = optionen?.saldoBlockerCh ?? abzug.schule_einstellung?.saldo_blocker_ch ?? 300;
  const paar = ermittleJahrespaar(abzug, zielPlanId);

  const korrekturgruppenByPerson = new Map<string, { gesamt: number; oberstufe: number }>();
  if (!paar) {
    return {
      konflikte: [],
      saldenHj1: new Map(),
      saldenHj2: new Map(),
      saldenAktiv: new Map(),
      korrekturgruppenByPerson,
    };
  }

  const alleZuteilungen = optionen?.zuteilungenOverride ?? abzug.zuteilungen;
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const kuerzelVon = (pid: string) => personById.get(pid)?.kuerzel ?? pid;

  const calcSalden = (pId: string): SaldenMap => {
    const sollMap = berechneUnterrichtssollMap(abzug, pId);
    const wirksam = ermittleWirksameZuteilungen(abzug, pId, alleZuteilungen);
    const istMap = new Map<string, Centihours>();
    for (const w of wirksam) addiere(istMap, w.zuteilung.person_id, w.zuteilung.deputat_stunden_ch);
    const map: SaldenMap = new Map();
    for (const [pid, s] of sollMap.entries()) {
      const ist = istMap.get(pid) ?? 0;
      map.set(pid, { soll_ch: s.soll_ch, ist_ch: ist, saldo_ch: ist - s.soll_ch });
    }
    return map;
  };

  const saldenHj1: SaldenMap = paar.hj1 ? calcSalden(paar.hj1.plan_id) : new Map();
  const saldenHj2: SaldenMap = paar.hj2 ? calcSalden(paar.hj2.plan_id) : new Map();
  const saldenAktiv =
    paar.plan.plan_id === paar.hj1?.plan_id
      ? saldenHj1
      : paar.plan.plan_id === paar.hj2?.plan_id
        ? saldenHj2
        : calcSalden(paar.plan.plan_id);

  // P2-8: Status-Map aus uv_konflikt_status strikt für den aktiven Planstand (so wirkt „offen“ setzen immer sofort)
  const statusMap = new Map<string, { status: KonfliktBearbeitungsStatus; notiz: string | null }>();
  for (const st of abzug.uv_konflikt_status ?? []) {
    if (st.plan_id === paar.plan.plan_id) {
      statusMap.set(st.konflikt_key, {
        status: (st.status as KonfliktBearbeitungsStatus) || "offen",
        notiz: st.notiz ?? null,
      });
    }
  }

  const konflikte: UvKonfliktErweitert[] = [];
  const seenKeys = new Set<string>();
  const pushKonflikt = (k: Omit<UvKonfliktErweitert, "status" | "notiz">) => {
    if (seenKeys.has(k.konflikt_key)) return;
    seenKeys.add(k.konflikt_key);
    const saved = statusMap.get(k.konflikt_key);
    konflikte.push({
      ...k,
      status: saved?.status ?? "offen",
      notiz: saved?.notiz ?? null,
    });
  };

  /** Meldet einen Konflikt an Lerngruppe und/oder Person (Schlüssel im Regelfall `Code|Lerngruppe|Person`). */
  const melde = (
    stufe: UvKonflikt["stufe"],
    code: string,
    bezug: { lg?: LerngruppeRec; fach?: FachRec; pid?: string; konflikt_key?: string },
    text: string,
  ) => {
    const { lg, fach, pid } = bezug;
    pushKonflikt({
      konflikt_key: bezug.konflikt_key ?? `${code}|${lg?.lerngruppe_id ?? ""}|${pid ?? ""}`,
      stufe,
      code,
      ...(pid !== undefined ? { person_id: pid, person_kuerzel: kuerzelVon(pid) } : {}),
      ...(lg
        ? {
            lerngruppe_id: lg.lerngruppe_id,
            lerngruppe_bezeichnung: lg.bezeichnung,
            fach_id: fach?.fach_id ?? null,
            fach_kuerzel: fach?.kuerzel ?? null,
          }
        : {}),
      text,
    });
  };

  const plan = paar.plan;
  const relevanteLgs = holeJahrespaarLerngruppen(abzug, paar).filter((l) => giltLerngruppeImPlan(l, plan));
  const wirksam = ermittleWirksameZuteilungen(abzug, plan.plan_id, alleZuteilungen);
  const kapByPerson = ersteKapazitaetJePerson(abzug, plan.plan_id, false);

  // Zuteilungen je Lerngruppe (im Halbjahr aktiv) für Ebenen- und Zeitschnitt-Prüfungen
  const zutByLg = new Map<string, ZuteilungRec[]>();
  for (const z of alleZuteilungen) {
    if (z.gilt_ab <= plan.gilt_bis && z.gilt_bis >= plan.gilt_ab) anhaengen(zutByLg, z.lerngruppe_id, z);
  }

  const hauptBesetzteLgs = new Set<string>();
  const klassenUnterrichtByPerson = new Map<string, Set<string>>();
  const schienenByPerson = new Map<string, Map<string, LerngruppeRec[]>>();
  const selbststaendigeStdByPerson = new Map<string, Centihours>();

  // Vorjahr-Wirksame für Vorgänger-Vergleich vorbereiten
  const vorgaengerPersonByLgId = ermittleVorgaengerPersonen(abzug, relevanteLgs);

  for (const w of wirksam) {
    const lg = w.lerngruppe;
    const z = w.zuteilung;
    const aufg = w.aufgabe;
    const f = aufg.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const p = personById.get(z.person_id);
    const kap = kapByPerson.get(z.person_id);
    const krz = kuerzelVon(z.person_id);
    const bezug = { lg, fach: f, pid: z.person_id };

    if (!z.doppelbesetzung) {
      hauptBesetzteLgs.add(lg.lerngruppe_id);
      addiere(selbststaendigeStdByPerson, z.person_id, z.deputat_stunden_ch);
    }

    // Klassen-Tracking für Klassenleitung ohne Unterricht
    const klName = klassenName(lg);
    if (klName) aufnehmen(klassenUnterrichtByPerson, z.person_id, klName.toUpperCase());

    // Schienen-Tracking
    if (lg.schiene && lg.schiene.trim().length > 0 && !z.doppelbesetzung) {
      const pMap = schienenByPerson.get(z.person_id) ?? new Map<string, LerngruppeRec[]>();
      anhaengen(pMap, lg.schiene.trim(), lg);
      schienenByPerson.set(z.person_id, pMap);
    }

    // Korrekturgruppen-Tracking
    if (!z.doppelbesetzung) {
      const istSek2 = aufg.stufe === "Sek II" || istSek2Jahrgang(kanonischerJahrgang(lg.jahrgang));
      const istSchriftlich = f ? SCHRIFTLICHE_HAUPTFAECHER.has(f.kuerzel.toUpperCase()) : false;
      if (istSek2 || istSchriftlich) {
        const cur = korrekturgruppenByPerson.get(z.person_id) ?? { gesamt: 0, oberstufe: 0 };
        cur.gesamt += 1;
        if (istSek2) cur.oberstufe += 1;
        korrekturgruppenByPerson.set(z.person_id, cur);
      }
    }

    // 🔴 Blocker: Abwesenheit / Ausscheiden (rechnerische Altersgrenze gilt nicht als bekannter Abgang)
    const abgangBekannt =
      p?.abgang_voraussichtlich && p.abgang_sicherheit !== "rechnerisch" ? p.abgang_voraussichtlich : null;
    if (abgangBekannt && abgangBekannt < plan.gilt_ab) {
      melde(
        "blocker",
        "PERSON_ABWESEND",
        bezug,
        `${krz} ist im Zeitraum bereits ausgeschieden (${abgangBekannt}) – eingesetzt in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}).`,
      );
    } else if (
      abgangBekannt &&
      abgangBekannt <= plan.gilt_bis &&
      z.gilt_bis > abgangBekannt
    ) {
      melde(
        "blocker",
        "PERSON_ABWESEND",
        bezug,
        `${krz} scheidet im laufenden Halbjahr aus (${abgangBekannt}) – Anschlusszuteilung in ${lg.bezeichnung} fehlt.`,
      );
    } else if (kap && kap.umfang_ch > 0 && kap.abwesenheit_ch >= kap.umfang_ch) {
      melde("blocker", "PERSON_ABWESEND", bezug, `${krz} ist im Halbjahr vollständig abwesend (${lg.bezeichnung}).`);
    }

    // 🟠 Bewusst zu entscheiden: Fachfremd
    if (!z.doppelbesetzung) {
      const rang = pruefeUnterrichtsQualifikation(abzug, z.person_id, aufg.fach_id, aufg.stufe);
      if (rang === "fachfremd") {
        melde(
          "entscheiden",
          "FACHFREMD",
          bezug,
          `${krz} ohne Lehrbefähigung in ${aufg.bezeichnung} (${lg.bezeichnung}, ${(z.deputat_stunden_ch / 100).toFixed(1)} Std.).`,
        );
      }
    }

    // 🟡 Hinweis: Lehrkraftwechsel in fortgeführter Lerngruppe (besonders Q1 -> Q2)
    if (!z.doppelbesetzung && lg.vorgaenger_id) {
      const prevPid = vorgaengerPersonByLgId.get(lg.vorgaenger_id);
      if (prevPid && prevPid !== z.person_id) {
        const prevP = personById.get(prevPid);
        const prevKap = kapByPerson.get(prevPid);
        const prevNochDa =
          prevP &&
          (!prevP.abgang_voraussichtlich || prevP.abgang_voraussichtlich >= plan.gilt_ab) &&
          (!prevKap || prevKap.abwesenheit_ch < prevKap.umfang_ch);
        if (prevNochDa) {
          const istQ2 = kanonischerJahrgang(lg.jahrgang) === "Q2";
          melde(
            "hinweis",
            "LEHRKRAFTWECHSEL_FORTFUEHRUNG",
            bezug,
            `${istQ2 ? "Q1 → Q2 Wechsel" : "Lehrkraftwechsel"} in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}): bisher ${prevP.kuerzel}, neu ${krz}.`,
          );
        }
      }
    }
  }

  // Lerngruppen-Prüfungen: Unbesetzt, Zeitschnitt-Überlappung, Abweichung Vorschlag vs. Vorbelegung
  for (const lg of relevanteLgs) {
    const aufg = aufgabeById.get(lg.aufgabe_id);
    const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const zuts = zutByLg.get(lg.lerngruppe_id) ?? [];
    const bezug = { lg, fach: f };

    // 🔴 Unbesetzte Lerngruppe
    if (lg.wochenstunden_ch > 0 && lg.kooperation !== "Kurs an Partnerschule" && !hauptBesetzteLgs.has(lg.lerngruppe_id)) {
      melde(
        "blocker",
        "UNBESETZTE_LERNGRUPPE",
        bezug,
        `Lerngruppe ${lg.bezeichnung} (${f?.kuerzel ?? aufg?.bezeichnung ?? lg.aufgabe_id}, Jg. ${lg.jahrgang}, ${(lg.wochenstunden_ch / 100).toFixed(1)} Std.) ist unbesetzt.`,
      );
    }

    // 🔴 Unmöglicher Zeitschnitt (überlappende Hauptbesetzungen auf derselben Ebene)
    const hauptByEbene = new Map<string, ZuteilungRec[]>();
    for (const z of zuts) {
      if (z.doppelbesetzung) continue;
      if (z.gilt_ab > z.gilt_bis) {
        melde(
          "blocker",
          "UNMOEGLICHER_ZEITSCHNITT",
          bezug,
          `Unmöglicher Zeitschnitt in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}): ${z.gilt_ab} > ${z.gilt_bis}.`,
        );
      }
      anhaengen(hauptByEbene, z.ebene, z);
    }
    for (const [eb, list] of hauptByEbene.entries()) {
      const sorted = [...list].sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab));
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i]!;
        const b = sorted[i + 1]!;
        if (a.gilt_bis >= b.gilt_ab) {
          melde(
            "blocker",
            "UNMOEGLICHER_ZEITSCHNITT",
            bezug,
            `Überlappende Hauptbesetzung in ${lg.bezeichnung} (${eb}): ${kuerzelVon(a.person_id)} und ${kuerzelVon(b.person_id)}.`,
          );
          break;
        }
      }
    }

    // 🟠 Abweichung eines Fachschaftsvorschlags von einer 📌-Vorbelegung (solange noch keine SL-Entscheidung vorliegt)
    const hauptAuf = (ebene: string) => zuts.find((z) => z.ebene === ebene && !z.doppelbesetzung);
    const vorb = hauptAuf(EBENE_VORBELEGUNG);
    const vorsch = hauptAuf(EBENE_VORSCHLAG);
    const ents = hauptAuf(EBENE_ENTSCHEIDUNG);
    if (vorb && vorsch && !ents && (vorsch.person_id !== vorb.person_id || (vorsch.bemerkung && vorsch.bemerkung.trim().length > 0))) {
      melde(
        "entscheiden",
        "VORSCHLAG_WEICHT_VON_VORBELEGUNG_AB",
        { ...bezug, pid: vorsch.person_id },
        `Fachschaftsvorschlag (${kuerzelVon(vorsch.person_id)}) weicht in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}) von 📌-Vorbelegung (${kuerzelVon(vorb.person_id)}) ab${vorsch.bemerkung ? `: „${vorsch.bemerkung}“` : ""}.`,
      );
    }
  }

  // Personen-Prüfungen: Saldo (mit ehrlichem Jahresdurchschnitt bei Epochen!), LAA-Limit, Korrekturgruppen, Doppelte Schiene
  for (const [pid, s] of saldenAktiv.entries()) {
    const p = personById.get(pid);
    if (!p) continue;
    const saldoHj1 = saldenHj1.get(pid);
    const saldoHj2 = saldenHj2.get(pid);
    const hatBeideHj = saldoHj1 !== undefined && saldoHj2 !== undefined;
    const jahresSaldoCh = hatBeideHj ? Math.round((saldoHj1.saldo_ch + saldoHj2.saldo_ch) / 2) : s.saldo_ch;
    const epochenAusgleich =
      hatBeideHj && Math.abs(jahresSaldoCh) <= toleranz && Math.abs(s.saldo_ch) > toleranz;

    // P2-8: Halbjahr in konflikt_key aufnehmen, damit 1. HJ und 2. HJ getrennt klärbar bleiben
    const imHalbjahr = (code: string) => ({ pid, konflikt_key: `${code}|${plan.halbjahr}|${pid}` });
    const saldoText = (s.saldo_ch / 100).toFixed(1);
    const jahresText = (jahresSaldoCh / 100).toFixed(1);
    const jahresZusatz = hatBeideHj ? ` (Jahresdurchschnitt ${jahresText} Std.)` : "";

    if (s.ist_ch > 0 || s.soll_ch > 0) {
      // P1-8: 🔴 Blocker NUR bei positiver Deputatsüberschreitung über der harten Grenze (nicht bei Unterdeckung!)
      if (s.saldo_ch > blocker && (!hatBeideHj || jahresSaldoCh > toleranz)) {
        const code = hatBeideHj && jahresSaldoCh <= blocker ? "SALDO_TOLERANZ" : "SALDO_BLOCKER";
        melde(
          code === "SALDO_BLOCKER" ? "blocker" : "entscheiden",
          code,
          imHalbjahr(code),
          `${p.kuerzel}: Überdeckung +${saldoText} Std. überschreitet harte Grenze${jahresZusatz}.`,
        );
      } else if (s.saldo_ch > toleranz) {
        melde(
          epochenAusgleich ? "hinweis" : "entscheiden",
          "SALDO_TOLERANZ",
          imHalbjahr("SALDO_TOLERANZ"),
          epochenAusgleich
            ? `${p.kuerzel}: Halbjahres-Saldo +${saldoText} Std., gleicht sich im Jahresdurchschnitt (${jahresText} Std.) aus.`
            : `${p.kuerzel}: Überdeckung +${saldoText} Std. außerhalb Toleranz${jahresZusatz}.`,
        );
      } else if (s.saldo_ch < -toleranz) {
        // Unterdeckung ist kein Blocker: bei starker Unterdeckung (unter -blocker ohne Jahresausgleich) 🟠, sonst 🟡 Hinweis „freie Stunden“
        const starkeUnterdeckung = s.saldo_ch < -blocker && (!hatBeideHj || jahresSaldoCh < -toleranz);
        const freieStd = Math.abs(s.saldo_ch / 100).toFixed(1);
        melde(
          !epochenAusgleich && starkeUnterdeckung ? "entscheiden" : "hinweis",
          "SALDO_TOLERANZ",
          imHalbjahr("SALDO_UNTERDECKUNG"),
          epochenAusgleich
            ? `${p.kuerzel}: ${freieStd} freie Std. im Halbjahr, gleicht sich im Jahresdurchschnitt (${jahresText} Std.) aus.`
            : `${p.kuerzel}: ${freieStd} freie Stunden (Saldo ${saldoText} Std.${hatBeideHj ? `, Jahresdurchschnitt ${jahresText} Std.` : ""}).`,
        );
      }
    }

    // 🟠 Vorbereitungsdienst: selbstständiger Unterricht richtet sich nach kap.umfang_ch (gedeckelt auf 10,0 Std., P2-9)
    if (p.status === "Vorbereitungsdienst") {
      const selb = selbststaendigeStdByPerson.get(pid) ?? 0;
      const kapL = kapByPerson.get(pid);
      const laaLimit = kapL && kapL.umfang_ch > 0 ? Math.min(kapL.umfang_ch, 1000) : 1000;
      if (selb > laaLimit) {
        melde(
          "entscheiden",
          "VORBEREITUNGSDIENST_LIMIT",
          imHalbjahr("VORBEREITUNGSDIENST_LIMIT"),
          `${p.kuerzel} (Vorbereitungsdienst): ${(selb / 100).toFixed(1)} Std. selbstständiger Unterricht überschreiten den zulässigen Umfang von ${(laaLimit / 100).toFixed(1)} Std.`,
        );
      }
    }

    // 🟡 Viele Korrekturgruppen
    const kg = korrekturgruppenByPerson.get(pid);
    if (kg && (kg.oberstufe >= 4 || kg.gesamt >= 6)) {
      melde(
        "hinweis",
        "VIELE_KORREKTURGRUPPEN",
        { pid },
        `${p.kuerzel}: ${kg.gesamt} Korrekturgruppen (davon ${kg.oberstufe} in der Oberstufe).`,
      );
    }

    // 🟡 Doppelte Schiene
    for (const [schiene, lgs] of schienenByPerson.get(pid) ?? []) {
      if (lgs.length < 2) continue;
      pushKonflikt({
        konflikt_key: `DOPPELTE_SCHIENE|${lgs[0]!.lerngruppe_id}|${pid}`,
        stufe: "hinweis",
        code: "DOPPELTE_SCHIENE",
        person_id: pid,
        person_kuerzel: p.kuerzel,
        lerngruppe_id: lgs[0]!.lerngruppe_id,
        lerngruppe_bezeichnung: lgs.map((l) => l.bezeichnung).join(" & "),
        text: `${p.kuerzel} liegt in Schiene ${schiene} doppelt (${lgs.map((l) => l.bezeichnung).join(", ")}).`,
      });
    }
  }

  // 🟠 P2-10: Prüfung optionaler Fachrahmen (Hauptentwurf 2.4)
  for (const fr of holeWirksameFachrahmen(abzug, paar)) {
    let istFachCh = 0;
    for (const w of wirksam) {
      if (w.zuteilung.person_id !== fr.person_id) continue;
      if (w.aufgabe.fach_id !== fr.fach_id) continue;
      if (fr.stufe !== "alle" && w.aufgabe.stufe && w.aufgabe.stufe !== fr.stufe) continue;
      istFachCh += w.zuteilung.deputat_stunden_ch;
    }
    if (Math.abs(istFachCh - fr.stunden_soll_ch) > fr.toleranz_ch) {
      const krz = kuerzelVon(fr.person_id);
      const f = fachById.get(fr.fach_id);
      pushKonflikt({
        konflikt_key: `FACHRAHMEN_ABWEICHUNG|${plan.halbjahr}|${fr.person_id}:${fr.fach_id}:${fr.stufe}`,
        stufe: "entscheiden",
        code: "FACHRAHMEN_ABWEICHUNG",
        person_id: fr.person_id,
        person_kuerzel: krz,
        fach_id: fr.fach_id,
        fach_kuerzel: f?.kuerzel ?? null,
        text: `Fachrahmen ${f?.kuerzel ?? fr.fach_id} (${fr.stufe}) für ${krz}: Ist ${(istFachCh / 100).toFixed(1)} Std. vs. Vorgabe ${(fr.stunden_soll_ch / 100).toFixed(1)} ± ${(fr.toleranz_ch / 100).toFixed(1)} Std.`,
      });
    }
  }

  // 🟡 Klassenleitung ohne Unterricht in der eigenen Klasse
  const klAufgabeIds = new Set(
    abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id),
  );
  for (const e of abzug.einsaetze) {
    if (e.plan_id !== plan.plan_id || !klAufgabeIds.has(e.aufgabe_id)) continue;
    const kl = e.detail.trim();
    if (!kl) continue;
    if (!klassenUnterrichtByPerson.get(e.person_id)?.has(kl.toUpperCase())) {
      melde(
        "hinweis",
        "KLASSENLEITUNG_OHNE_UNTERRICHT",
        { pid: e.person_id, konflikt_key: `KLASSENLEITUNG_OHNE_UNTERRICHT||${e.person_id}:${kl}` },
        `${kuerzelVon(e.person_id)} hat Klassenleitung (${e.rolle}) in ${kl}, aber keinen Unterricht in dieser Klasse.`,
      );
    }
  }

  const stufePrio = (s: UvKonflikt["stufe"]) => (s === "blocker" ? 0 : s === "entscheiden" ? 1 : 2);
  const statusPrio = (s: KonfliktBearbeitungsStatus) => (s === "offen" ? 0 : s === "in_klaerung" ? 1 : 2);
  konflikte.sort(
    (a, b) =>
      statusPrio(a.status) - statusPrio(b.status) ||
      stufePrio(a.stufe) - stufePrio(b.stufe) ||
      a.text.localeCompare(b.text, "de"),
  );

  return {
    konflikte,
    saldenHj1,
    saldenHj2,
    saldenAktiv,
    korrekturgruppenByPerson,
  };
}

// ---------------------------------------------------------------------------
// UV-Workspace-Typen & Berechnung (alle 6 Schritte & 4 Sichten)
// ---------------------------------------------------------------------------

export interface UvEbeneEintrag {
  person_id: string;
  person_kuerzel: string;
  person_name: string;
  gilt_ab: string;
  gilt_bis: string;
  wochenstunden_ch: Centihours;
  deputat_stunden_ch: Centihours;
  doppelbesetzung: boolean;
  bemerkung: string | null;
  zeilenart: string;
}

export interface UvLerngruppeZeile {
  lerngruppe_id: string;
  plan_id: string;
  aufgabe_id: string;
  fach_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  stufe: string;
  jahrgang: string;
  bezeichnung: string;
  klassen_kuerzel: string | null;
  svws_kurzbez: string | null;
  kursart: string;
  ist_klassenverband: boolean;
  wochenstunden_ch: Centihours;
  schuelerzahl: number | null;
  gilt_in: string;
  kooperation: string;
  schiene: string | null;
  vorgaenger_id: string | null;
  vorgaenger_person_id: string | null;
  vorgaenger_kuerzel: string | null;
  vorbelegung: UvEbeneEintrag | null;
  vorschlag: UvEbeneEintrag | null;
  entscheidung: UvEbeneEintrag | null;
  wirksam: UvEbeneEintrag | null;
  wirksam_ebene: string | null;
  wirksam_rang: QualifikationsRang | null;
  doppelbesetzungen: UvEbeneEintrag[];
  hat_zeitwechsel: boolean;
  zeitscheiben: UvEbeneEintrag[];
  konflikt_stufe: "blocker" | "entscheiden" | "hinweis" | null;
  konflikte_anzahl: number;
  fach_gesperrt: boolean;
}

export interface UvLehrkraftZeile {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  status: string | null;
  ist_vorbereitungsdienst: boolean;
  ist_platzhalter: boolean;
  teilzeit: boolean;
  andere_schule_ch: Centihours;
  einsatzstatus: string;
  umfang_ch: Centihours;
  ermaessigung_ch: Centihours;
  abwesenheit_ch: Centihours;
  mehrleistung_ch: Centihours;
  anrechnung_ch: Centihours;
  soll_ch: Centihours;
  ist_hj1_ch: Centihours;
  ist_hj2_ch: Centihours;
  ist_aktiv_ch: Centihours;
  saldo_hj1_ch: Centihours;
  saldo_hj2_ch: Centihours;
  saldo_aktiv_ch: Centihours;
  saldo_jahresdurchschnitt_ch: Centihours;
  einsatz_je_fach: Array<{ fach_id: string; kuerzel: string; stunden_ch: Centihours }>;
  korrekturgruppen: number;
  oberstufen_kurse: number;
  ruecksprache_hinweis: boolean;
  befristet_bis: string | null;
  abgang_voraussichtlich: string | null;
  abgang_sicherheit: string | null;
  unterrichtete_klassen: string[];
  qualifikationen_je_fach: Record<string, { sek1: QualifikationsRang | null; sek2: QualifikationsRang | null }>;
}

export interface UvFachStatusZeile {
  fach_id: string;
  kuerzel: string;
  bezeichnung: string;
  status: "offen" | "vorlage_ausgegeben" | "eingelesen" | "entschieden";
  eingereicht_am: string | null;
  quelle_formular: string | null;
  lerngruppen_anzahl: number;
  vorbelegungen_anzahl: number;
  vorschlaege_anzahl: number;
  entscheidungen_anzahl: number;
  unbesetzt_anzahl: number;
  konflikte_anzahl: number;
  soll_ch: Centihours;
  ist_ch: Centihours;
}

export interface UvAusgangslageDaten {
  hj1_halbjahr: string | null;
  hj2_halbjahr: string | null;
  kapazitaet_hj1_ch: Centihours;
  kapazitaet_hj2_ch: Centihours;
  bedarf_hj1_ch: Centihours;
  bedarf_hj2_ch: Centihours;
  differenz_hj1_ch: Centihours;
  differenz_hj2_ch: Centihours;
  platzhalter_kapazitaet_ch: Centihours;
  abgaenge: Array<{ person_id: string; kuerzel: string; name: string; datum: string; art: string | null; sicherheit: string | null }>;
  befristungen: Array<{ person_id: string; kuerzel: string; name: string; befristet_bis: string }>;
  abordnungen: Array<{ person_id: string; kuerzel: string; name: string; einsatzstatus: string; andere_schule_ch: Centihours }>;
  halbjahreswechsel: Array<{ person_id: string; kuerzel: string; name: string; hinweis: string }>;
  platzhalter: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    soll_hj1_ch: Centihours;
    soll_hj2_ch: Centihours;
    faecher: string[];
    zuteilungen_anzahl: number;
  }>;
}

export interface UvTafelDaten {
  klassen: string[];
  faecher: Array<{ fach_id: string; kuerzel: string; bezeichnung: string }>;
  zellen: Record<string, UvLerngruppeZeile[]>; // key = `${klasse}::${fach_id}`
}

export interface UvWorkspaceDaten {
  plan: PlanstandRec;
  partner: PlanstandRec | null;
  schuljahr: string;
  paar_ab: string;
  paar_bis: string;
  ist_planung: boolean;
  ist_variante: boolean;
  variante_bezeichnung: string | null;
  saldo_toleranz_ch: Centihours;
  saldo_blocker_ch: Centihours;
  ausgangslage: UvAusgangslageDaten;
  faecher: UvFachStatusZeile[];
  lerngruppen: UvLerngruppeZeile[];
  fachrahmen: Array<{
    person_id: string;
    person_kuerzel: string;
    person_name: string;
    fach_id: string;
    fach_kuerzel: string;
    stufe: string;
    stunden_soll_ch: Centihours;
    toleranz_ch: Centihours;
  }>;
  konflikte: UvKonfliktErweitert[];
  konflikt_zaehler: {
    blocker_offen: number;
    entscheiden_offen: number;
    hinweis_offen: number;
    in_klaerung: number;
    geklaert: number;
  };
  tafel: UvTafelDaten;
  kurse: UvLerngruppeZeile[];
  lehrkraefte: UvLehrkraftZeile[];
  fassungen: Array<{
    fassung_id: string;
    bezeichnung: string;
    erstellt_am: string;
    lerngruppen_anzahl: number;
    zuteilungen_anzahl: number;
  }>;
  hat_rueckgaengig: boolean;
}

export function berechneUvWorkspace(
  abzug: PlanAbzug,
  zielPlanId: string,
  heuteIso: string,
  optionen?: {
    zuteilungenOverride?: ZuteilungRec[];
    varianteBezeichnung?: string | null;
    hatRueckgaengig?: boolean;
  },
): UvWorkspaceDaten | null {
  const paar = ermittleJahrespaar(abzug, zielPlanId);
  if (!paar) return null;

  const toleranz = abzug.schule_einstellung?.saldo_toleranz_ch ?? 100;
  const blocker = abzug.schule_einstellung?.saldo_blocker_ch ?? 300;
  const alleZuteilungen = optionen?.zuteilungenOverride ?? abzug.zuteilungen;

  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));

  const { konflikte, saldenHj1, saldenHj2, saldenAktiv, korrekturgruppenByPerson } =
    berechneErweiterteUvKonflikte(abzug, zielPlanId, {
      zuteilungenOverride: alleZuteilungen,
      saldoToleranzCh: toleranz,
      saldoBlockerCh: blocker,
    });

  // R1: Fachschaftsstatus-Map – Partner nur berücksichtigen, wenn er denselben Status „Planung“ teilt (sonst aktiv allein)
  const fsStatusMap = new Map<string, Pick<UvFachStatusZeile, "status" | "eingereicht_am" | "quelle_formular">>();
  const statusPlanPrioritaet = paar.ist_planung ? planungsPlanIds(paar).reverse() : [paar.plan.plan_id];
  for (const pid of statusPlanPrioritaet) {
    for (const { plan_id, fach_id, status, eingereicht_am, quelle_formular } of abzug.fachschaftsstatus ?? []) {
      if (plan_id !== pid) continue;
      const bekannt = ["offen", "vorlage_ausgegeben", "eingelesen", "entschieden"].includes(status);
      fsStatusMap.set(fach_id, {
        status: (bekannt ? status : "offen") as UvFachStatusZeile["status"],
        eingereicht_am,
        quelle_formular,
      });
    }
  }

  // Vorgänger-Besetzungen ermitteln
  const paarLgs = holeJahrespaarLerngruppen(abzug, paar);
  const vorgPersonByLgId = ermittleVorgaengerPersonen(abzug, paarLgs);

  // Konflikt-Map je Lerngruppe (nur nicht-geklärte für Badge-Dringlichkeit)
  const konflikteByLg = new Map<string, UvKonfliktErweitert[]>();
  for (const k of konflikte) {
    if (k.lerngruppe_id) anhaengen(konflikteByLg, k.lerngruppe_id, k);
  }

  const toEbeneEintrag = (z: ZuteilungRec): UvEbeneEintrag => {
    const p = personById.get(z.person_id);
    return {
      person_id: z.person_id,
      person_kuerzel: p?.kuerzel ?? z.person_id,
      person_name: p ? personName(p) : z.person_id,
      ...felder(z, "gilt_ab", "gilt_bis", "wochenstunden_ch", "deputat_stunden_ch", "doppelbesetzung"),
      bemerkung: z.bemerkung ?? null,
      zeilenart: z.zeilenart ?? "geplant",
    };
  };

  // Zuteilungen je Lerngruppe (im gekoppelten Planungs-Jahrespaar, sonst strikt im aktiven Halbjahr)
  const zutsByLg = new Map<string, ZuteilungRec[]>();
  const zutAb = istGekoppeltesPlanungsPaar(paar) ? paar.paar_ab : paar.plan.gilt_ab;
  const zutBis = istGekoppeltesPlanungsPaar(paar) ? paar.paar_bis : paar.plan.gilt_bis;
  for (const z of alleZuteilungen) {
    if (z.gilt_ab <= zutBis && z.gilt_bis >= zutAb) anhaengen(zutsByLg, z.lerngruppe_id, z);
  }

  const wirksamAktiv = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id, alleZuteilungen);
  const wirksamHauptByLg = new Map<string, ZuteilungRec>();
  for (const w of wirksamAktiv) {
    if (w.zuteilung.doppelbesetzung) continue;
    if (!wirksamHauptByLg.has(w.lerngruppe.lerngruppe_id)) {
      wirksamHauptByLg.set(w.lerngruppe.lerngruppe_id, w.zuteilung);
    }
  }

  // Alle Lerngruppen des Jahrespaars aufbauen
  const lerngruppen: UvLerngruppeZeile[] = [];
  for (const lg of paarLgs) {
    const aufg = aufgabeById.get(lg.aufgabe_id);
    if (!aufg || !aufg.fach_id) continue;
    const f = fachById.get(aufg.fach_id);
    if (!f) continue;

    const allZ = zutsByLg.get(lg.lerngruppe_id) ?? [];
    // Bevorzugt Zuteilung, die im aktiven Halbjahr gilt; sonst früheste im Jahrespaar
    const pickEbene = (ebene: string): UvEbeneEintrag | null => {
      const cands = allZ
        .filter((z) => z.ebene === ebene && !z.doppelbesetzung)
        .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab));
      if (cands.length === 0) return null;
      const inAktiv = cands.find((z) => z.gilt_ab <= paar.plan.gilt_ab && z.gilt_bis >= paar.plan.gilt_ab);
      return toEbeneEintrag(inAktiv ?? cands[0]!);
    };

    const vorbelegung = pickEbene(EBENE_VORBELEGUNG);
    const vorschlag = pickEbene(EBENE_VORSCHLAG);
    const entscheidung = pickEbene(EBENE_ENTSCHEIDUNG);
    const wirksamZ = wirksamHauptByLg.get(lg.lerngruppe_id) ?? null;
    const giltImAktivenHj = giltLerngruppeImPlan(lg, paar.plan);
    // P2-11: Für Lerngruppen, die im aktiven Halbjahr gelten, ist `wirksam` streng an `wirksamZ` gebunden
    // (eine Entscheidung erst ab 01.02. darf im 1. HJ nicht als besetzt gezählt werden!).
    // Nur bei reinen Epochen-Lerngruppen des anderen Halbjahrs zeigt der Fallback die Jahrespaar-Besetzung an.
    const jeEbene = [
      [EBENE_ENTSCHEIDUNG, entscheidung],
      [EBENE_VORBELEGUNG, vorbelegung],
      [EBENE_VORSCHLAG, vorschlag],
    ] as const;
    const [wirksamEbene, fallbackWirksam] = wirksamZ
      ? [wirksamZ.ebene, toEbeneEintrag(wirksamZ)]
      : ((giltImAktivenHj ? undefined : jeEbene.find(([, eintrag]) => eintrag)) ?? [null, null]);
    const wirksamRang = fallbackWirksam
      ? pruefeUnterrichtsQualifikation(abzug, fallbackWirksam.person_id, f.fach_id, aufg.stufe)
      : null;

    // R7: Vollständige effektive Zeitscheiben je Intervall (über das Planjahr bzw. Geltungsbereich) für Haupt- UND Doppelbesetzung!
    const lgZr = standardZeitraumFuerLerngruppe(lg, paar);
    const zeitscheiben = berechneEffektiveZeitscheiben(allZ, lgZr.gilt_ab, lgZr.gilt_bis, false).map(toEbeneEintrag);
    const doppel = berechneEffektiveZeitscheiben(allZ, lgZr.gilt_ab, lgZr.gilt_bis, true).map(toEbeneEintrag);

    const lgKonflikte = (konflikteByLg.get(lg.lerngruppe_id) ?? []).filter(
      (k) => k.status !== "geklaert_bleibt_so",
    );
    const topStufe = lgKonflikte.some((k) => k.stufe === "blocker")
      ? "blocker"
      : lgKonflikte.some((k) => k.stufe === "entscheiden")
        ? "entscheiden"
        : lgKonflikte.length > 0
          ? "hinweis"
          : null;

    const vorgPid = lg.vorgaenger_id ? (vorgPersonByLgId.get(lg.vorgaenger_id) ?? null) : null;
    const fStatus = fsStatusMap.get(f.fach_id)?.status ?? "offen";

    lerngruppen.push({
      lerngruppe_id: lg.lerngruppe_id,
      plan_id: lg.plan_id,
      aufgabe_id: lg.aufgabe_id,
      fach_id: f.fach_id,
      fach_kuerzel: f.kuerzel,
      fach_bezeichnung: f.bezeichnung,
      stufe: aufg.stufe ?? "",
      jahrgang: lg.jahrgang,
      bezeichnung: lg.bezeichnung,
      klassen_kuerzel: lg.klassen_kuerzel ?? (istKlassenverbandKursart(lg.kursart) ? lg.bezeichnung : null),
      svws_kurzbez: lg.svws_kurzbez ?? null,
      kursart: lg.kursart,
      ist_klassenverband: istKlassenverbandKursart(lg.kursart),
      ...felder(lg, "wochenstunden_ch", "schuelerzahl", "gilt_in", "kooperation", "schiene", "vorgaenger_id"),
      vorgaenger_person_id: vorgPid,
      vorgaenger_kuerzel: vorgPid ? (personById.get(vorgPid)?.kuerzel ?? null) : null,
      vorbelegung,
      vorschlag,
      entscheidung,
      wirksam: fallbackWirksam,
      wirksam_ebene: wirksamEbene,
      wirksam_rang: wirksamRang,
      doppelbesetzungen: doppel,
      hat_zeitwechsel: zeitscheiben.length > 1,
      zeitscheiben,
      konflikt_stufe: topStufe,
      konflikte_anzahl: lgKonflikte.length,
      fach_gesperrt: fStatus === "entschieden",
    });
  }

  lerngruppen.sort(
    (a, b) =>
      a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de") ||
      sortJahrgang(a.jahrgang, b.jahrgang) ||
      sortKlassenNamen(a.bezeichnung, b.bezeichnung),
  );

  // Fach-Status-Übersicht (Schritte 2, 3, 4, 6)
  const aktiveFaecherIds = new Set<string>(lerngruppen.map((l) => l.fach_id));
  for (const a of abzug.aufgaben) {
    if (a.art === "Unterricht" && a.fach_id) aktiveFaecherIds.add(a.fach_id);
  }
  const bedarfByFachAktiv = new Map<string, Centihours>();
  for (const b of abzug.bedarfe) {
    if (b.plan_id !== paar.plan.plan_id) continue;
    const a = aufgabeById.get(b.aufgabe_id);
    if (a?.art === "Unterricht" && a.fach_id) {
      addiere(bedarfByFachAktiv, a.fach_id, b.soll_stunden_ch);
    }
  }

  const faecher: UvFachStatusZeile[] = [...aktiveFaecherIds]
    .map((fid) => fachById.get(fid))
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"))
    .map((f) => {
      const fLgs = lerngruppen.filter((l) => l.fach_id === f.fach_id);
      const fs = fsStatusMap.get(f.fach_id);
      const aktiveFLgs = fLgs.filter((l) => giltLerngruppeImPlan(l, paar.plan));
      const istCh = aktiveFLgs.reduce((sum, l) => {
        const wz = wirksamHauptByLg.get(l.lerngruppe_id);
        return sum + (wz && !wz.doppelbesetzung ? wz.deputat_stunden_ch : 0);
      }, 0);
      const sollCh =
        bedarfByFachAktiv.get(f.fach_id) ??
        aktiveFLgs.reduce((sum, l) => sum + (l.kooperation === "Kurs an Partnerschule" ? 0 : l.wochenstunden_ch), 0);
      return {
        fach_id: f.fach_id,
        kuerzel: f.kuerzel,
        bezeichnung: f.bezeichnung,
        status: fs?.status ?? "offen",
        eingereicht_am: fs?.eingereicht_am ?? null,
        quelle_formular: fs?.quelle_formular ?? null,
        lerngruppen_anzahl: fLgs.length,
        vorbelegungen_anzahl: fLgs.filter((l) => l.vorbelegung !== null).length,
        vorschlaege_anzahl: fLgs.filter((l) => l.vorschlag !== null).length,
        entscheidungen_anzahl: fLgs.filter((l) => l.entscheidung !== null).length,
        unbesetzt_anzahl: aktiveFLgs.filter(
          (l) => !wirksamHauptByLg.has(l.lerngruppe_id) && l.wochenstunden_ch > 0 && l.kooperation !== "Kurs an Partnerschule",
        ).length,
        konflikte_anzahl: fLgs.reduce((s, l) => s + l.konflikte_anzahl, 0),
        soll_ch: sollCh,
        ist_ch: istCh,
      };
    });

  // Sicht 2 – Tafel Klassen × Fächer (Sek I, im aktiven Halbjahr geltende Klassenverbands-Gruppen)
  const kvAktivLgs = lerngruppen.filter(
    (l) => l.ist_klassenverband && l.stufe !== "Sek II" && giltLerngruppeImPlan(l, paar.plan),
  );
  const klassenSet = new Set<string>();
  const tafelFachMap = new Map<string, { fach_id: string; kuerzel: string; bezeichnung: string }>();
  const zellen: Record<string, UvLerngruppeZeile[]> = {};
  for (const lg of kvAktivLgs) {
    const kl = (lg.klassen_kuerzel || lg.bezeichnung).trim();
    klassenSet.add(kl);
    if (!tafelFachMap.has(lg.fach_id)) {
      tafelFachMap.set(lg.fach_id, {
        fach_id: lg.fach_id,
        kuerzel: lg.fach_kuerzel,
        bezeichnung: lg.fach_bezeichnung,
      });
    }
    (zellen[`${kl}::${lg.fach_id}`] ??= []).push(lg);
  }
  const tafel: UvTafelDaten = {
    klassen: [...klassenSet].sort(sortKlassenNamen),
    faecher: [...tafelFachMap.values()].sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de")),
    zellen,
  };

  // Sicht 3 – Kursliste (alle Nicht-Klassenverbands-Lerngruppen inkl. Sek II, WP, Religion, 2. FS, Kooperationen)
  const kurse = lerngruppen.filter((l) => !l.ist_klassenverband || l.stufe === "Sek II");

  // Sicht 4 – Lehrkräfte mit Saldo (alphabetisch nach Kürzel; UI kann nach Saldo sortieren)
  const rueckspracheSet = new Set<string>(
    (abzug.vereinbarung_hinweise ?? [])
      .filter((v) => v.ruecksprache_bis && v.ruecksprache_bis >= heuteIso)
      .map((v) => v.person_id),
  );
  // N-3 / N-4: Einheitliche zeitanteilige Halbjahres-Anrechnung aktiver Aufgaben
  const anrAktivMap = berechneAnrechnungJePersonMap(abzug, paar.plan.plan_id);
  const kapAktivMap = ersteKapazitaetJePerson(abzug, paar.plan.plan_id, true);
  const einsatzJeFachMap = new Map<string, Map<string, { fach_id: string; kuerzel: string; stunden_ch: Centihours }>>();
  const klassenByPerson = new Map<string, Set<string>>();
  for (const w of wirksamAktiv) {
    const pid = w.zuteilung.person_id;
    const f = w.aufgabe.fach_id ? fachById.get(w.aufgabe.fach_id) : undefined;
    if (f) {
      const m = einsatzJeFachMap.get(pid) ?? new Map();
      const cur = m.get(f.fach_id) ?? { fach_id: f.fach_id, kuerzel: f.kuerzel, stunden_ch: 0 };
      cur.stunden_ch += w.zuteilung.deputat_stunden_ch;
      m.set(f.fach_id, cur);
      einsatzJeFachMap.set(pid, m);
    }
    const kl = klassenName(w.lerngruppe);
    if (kl) aufnehmen(klassenByPerson, pid, kl);
  }

  // Qualifikationen je Person & Fach vorrechnen (für schnelle neutrale Kandidatenliste in der Schublade)
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const qualByPerson = new Map<string, UvLehrkraftZeile["qualifikationen_je_fach"]>();
  for (const pq of abzug.person_qualifikationen) {
    if (!istFormaleQualifikation(pq)) continue;
    const q = qualById.get(pq.qualifikation_id);
    if (!q || !q.fach_id) continue;
    const rang = rangAusQualifikationsart(q.art);
    if (!rang) continue;
    const pMap = qualByPerson.get(pq.person_id) ?? {};
    const entry = pMap[q.fach_id] ?? { sek1: null, sek2: null };
    if (!q.stufe || q.stufe === "Sek I") {
      if (rangPrio(rang) > rangPrio(entry.sek1)) entry.sek1 = rang;
    }
    if (!q.stufe || q.stufe === "Sek II") {
      if (rangPrio(rang) > rangPrio(entry.sek2)) entry.sek2 = rang;
    }
    pMap[q.fach_id] = entry;
    qualByPerson.set(pq.person_id, pMap);
  }

  const lehrkraefte: UvLehrkraftZeile[] = abzug.personen
    .filter((p) => p.personalgruppe === "Lehrkraft")
    .filter((p) => kapAktivMap.has(p.person_id) || saldenHj1.has(p.person_id) || saldenHj2.has(p.person_id) || p.ist_platzhalter)
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"))
    .map((p) => {
      const kap = kapAktivMap.get(p.person_id);
      const sAkt = saldenAktiv.get(p.person_id) ?? { soll_ch: 0, ist_ch: 0, saldo_ch: 0 };
      const saldoHj1 = saldenHj1.get(p.person_id) ?? sAkt;
      const saldoHj2 = saldenHj2.get(p.person_id) ?? sAkt;
      const kg = korrekturgruppenByPerson.get(p.person_id) ?? { gesamt: 0, oberstufe: 0 };
      const fachListe = [...(einsatzJeFachMap.get(p.person_id)?.values() ?? [])].sort(
        (a, b) => b.stunden_ch - a.stunden_ch || a.kuerzel.localeCompare(b.kuerzel, "de"),
      );
      const umfang = kap?.umfang_ch ?? 0;
      return {
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: p.name,
        vorname: p.vorname,
        // P2-24: Datenminimierung – im UV-Workspace kein allgemeines Rechtsverhältnis an den Client ausliefern
        status: p.ist_platzhalter
          ? "Planstelle (Platzhalter)"
          : p.status === "Vorbereitungsdienst"
            ? "Vorbereitungsdienst"
            : null,
        ist_vorbereitungsdienst: p.status === "Vorbereitungsdienst",
        ist_platzhalter: p.ist_platzhalter,
        teilzeit: umfang > 0 && umfang < 2500 && p.status !== "Vorbereitungsdienst",
        andere_schule_ch: kap?.andere_schule_ch ?? 0,
        einsatzstatus: kap?.einsatzstatus ?? "nur hier tätig",
        umfang_ch: umfang,
        ermaessigung_ch: kap?.ermaessigung_ch ?? 0,
        abwesenheit_ch: kap?.abwesenheit_ch ?? 0,
        mehrleistung_ch: kap?.mehrleistung_ch ?? 0,
        anrechnung_ch: anrAktivMap.get(p.person_id) ?? 0,
        soll_ch: sAkt.soll_ch,
        ist_hj1_ch: saldoHj1.ist_ch,
        ist_hj2_ch: saldoHj2.ist_ch,
        ist_aktiv_ch: sAkt.ist_ch,
        saldo_hj1_ch: saldoHj1.saldo_ch,
        saldo_hj2_ch: saldoHj2.saldo_ch,
        saldo_aktiv_ch: sAkt.saldo_ch,
        saldo_jahresdurchschnitt_ch: Math.round((saldoHj1.saldo_ch + saldoHj2.saldo_ch) / 2),
        einsatz_je_fach: fachListe,
        korrekturgruppen: kg.gesamt,
        oberstufen_kurse: kg.oberstufe,
        ruecksprache_hinweis: rueckspracheSet.has(p.person_id),
        befristet_bis: p.befristet_bis,
        abgang_voraussichtlich: p.abgang_voraussichtlich,
        abgang_sicherheit: p.abgang_sicherheit,
        unterrichtete_klassen: [...(klassenByPerson.get(p.person_id) ?? [])].sort(sortKlassenNamen),
        qualifikationen_je_fach: qualByPerson.get(p.person_id) ?? {},
      };
    });

  // Schritt 1: Ausgangslage des Planjahrs
  const sumSoll = (m: Map<string, { soll_ch: Centihours }>) =>
    [...m.values()].reduce((acc, v) => acc + v.soll_ch, 0);
  const sumBedarf = (pId: string | undefined) => {
    if (!pId) return 0;
    const planBed = abzug.bedarfe
      .filter((b) => b.plan_id === pId && aufgabeById.get(b.aufgabe_id)?.art === "Unterricht")
      .reduce((acc, b) => acc + b.soll_stunden_ch, 0);
    if (planBed > 0) return planBed;
    const pl = abzug.planstaende.find((x) => x.plan_id === pId);
    if (!pl) return 0;
    return abzug.lerngruppen
      .filter((l) => giltImJahrespaar(l, pl, abzug.planstaende) && l.kooperation !== "Kurs an Partnerschule")
      .reduce((acc, l) => acc + l.wochenstunden_ch, 0);
  };

  const kapHj1 = paar.hj1 ? sumSoll(saldenHj1) : sumSoll(saldenAktiv);
  const kapHj2 = paar.hj2 ? sumSoll(saldenHj2) : sumSoll(saldenAktiv);
  const bedHj1 = sumBedarf(paar.hj1?.plan_id ?? paar.plan.plan_id);
  const bedHj2 = sumBedarf(paar.hj2?.plan_id ?? paar.plan.plan_id);

  const platzhalterPersonen = abzug.personen
    .filter((p) => p.ist_platzhalter)
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));
  const platzhalterKapCh = platzhalterPersonen.reduce(
    (acc, p) => acc + (saldenAktiv.get(p.person_id)?.soll_ch ?? 0),
    0,
  );

  // Halbjahreswechsel in Kapazität oder Zuteilung im Planjahr
  const personBasis = (p: { person_id: string; kuerzel: string; name: string; vorname: string }) => ({
    person_id: p.person_id,
    kuerzel: p.kuerzel,
    name: personName(p),
  });
  const wechselMap = new Map<string, UvAusgangslageDaten["halbjahreswechsel"][number]>();
  for (const p of abzug.personen) {
    const anzahlKaps = (plan: PlanstandRec | null) =>
      abzug.kapazitaeten.filter((k) => k.plan_id === plan?.plan_id && k.person_id === p.person_id).length;
    if (anzahlKaps(paar.hj1) > 1 || anzahlKaps(paar.hj2) > 1) {
      wechselMap.set(p.person_id, {
        ...personBasis(p),
        hinweis: "Kapazitätswechsel innerhalb des Halbjahrs",
      });
    } else if (paar.hj1 && paar.hj2) {
      const sollHj1 = saldenHj1.get(p.person_id)?.soll_ch ?? 0;
      const sollHj2 = saldenHj2.get(p.person_id)?.soll_ch ?? 0;
      if (sollHj1 !== sollHj2 && (sollHj1 > 0 || sollHj2 > 0)) {
        wechselMap.set(p.person_id, {
          ...personBasis(p),
          hinweis: `Unterrichtssoll 1. HJ ${(sollHj1 / 100).toFixed(1)} → 2. HJ ${(sollHj2 / 100).toFixed(1)} Std.`,
        });
      }
    }
  }

  // P2-14: Unterjährige Lehrkraftwechsel (Zeitscheiben) ebenfalls in die Liste der Wechsel im Halbjahr aufnehmen
  for (const lg of lerngruppen) {
    if (!lg.hat_zeitwechsel) continue;
    const zeitText = lg.zeitscheiben.map((z) => `${z.person_kuerzel} (${z.gilt_ab}–${z.gilt_bis})`).join(" → ");
    for (const z of lg.zeitscheiben) {
      const key = `${z.person_id}::LG::${lg.lerngruppe_id}`;
      const p = personById.get(z.person_id);
      if (!p) continue;
      wechselMap.set(key, {
        ...personBasis(p),
        hinweis: `Lehrkraftwechsel in ${lg.bezeichnung} (${lg.fach_kuerzel}): ${zeitText}`,
      });
    }
  }

  const imPlanjahr = (datum: string | null) =>
    datum !== null && datum !== "" && datum >= paar.paar_ab && datum <= paar.paar_bis;
  const ausgangslage: UvAusgangslageDaten = {
    hj1_halbjahr: paar.hj1?.halbjahr ?? paar.plan.halbjahr,
    hj2_halbjahr: paar.hj2?.halbjahr ?? null,
    kapazitaet_hj1_ch: kapHj1,
    kapazitaet_hj2_ch: kapHj2,
    bedarf_hj1_ch: bedHj1,
    bedarf_hj2_ch: bedHj2,
    differenz_hj1_ch: kapHj1 - bedHj1,
    differenz_hj2_ch: kapHj2 - bedHj2,
    platzhalter_kapazitaet_ch: platzhalterKapCh,
    abgaenge: abzug.personen
      .filter((p) => !p.ist_platzhalter && imPlanjahr(p.abgang_voraussichtlich))
      .sort((a, b) => (a.abgang_voraussichtlich ?? "").localeCompare(b.abgang_voraussichtlich ?? ""))
      .map((p) => ({
        ...personBasis(p),
        datum: p.abgang_voraussichtlich!,
        art: p.abgang_art,
        sicherheit: p.abgang_sicherheit,
      })),
    befristungen: abzug.personen
      .filter((p) => !p.ist_platzhalter && imPlanjahr(p.befristet_bis))
      .sort((a, b) => (a.befristet_bis ?? "").localeCompare(b.befristet_bis ?? ""))
      .map((p) => ({ ...personBasis(p), befristet_bis: p.befristet_bis! })),
    abordnungen: lehrkraefte
      .filter((l) => !l.ist_platzhalter && (l.andere_schule_ch > 0 || l.einsatzstatus !== "nur hier tätig"))
      .map((l) => ({
        ...personBasis(l),
        einsatzstatus: l.einsatzstatus,
        andere_schule_ch: l.andere_schule_ch,
      })),
    halbjahreswechsel: [...wechselMap.values()].sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de")),
    platzhalter: platzhalterPersonen.map((p) => {
      const qMap = qualByPerson.get(p.person_id) ?? {};
      const fKrz = Object.keys(qMap)
        .map((fid) => fachById.get(fid)?.kuerzel ?? fid)
        .sort();
      const zutCnt = lerngruppen.filter((l) => l.wirksam?.person_id === p.person_id).length;
      return {
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: p.name,
        soll_hj1_ch: saldenHj1.get(p.person_id)?.soll_ch ?? saldenAktiv.get(p.person_id)?.soll_ch ?? 0,
        soll_hj2_ch: saldenHj2.get(p.person_id)?.soll_ch ?? saldenAktiv.get(p.person_id)?.soll_ch ?? 0,
        faecher: fKrz,
        zuteilungen_anzahl: zutCnt,
      };
    }),
  };

  // Optionaler Fachrahmen (deterministisch dedupliziert mit Vorrang für paar.plan.plan_id; bei gemischtem Status strikt aktiver Plan)
  const fachrahmenListe = holeWirksameFachrahmen(abzug, paar)
    .map((fr) => {
      const p = personById.get(fr.person_id);
      const f = fachById.get(fr.fach_id);
      return {
        person_id: fr.person_id,
        person_kuerzel: p?.kuerzel ?? fr.person_id,
        person_name: p?.name ?? fr.person_id,
        fach_id: fr.fach_id,
        fach_kuerzel: f?.kuerzel ?? fr.fach_id,
        stufe: fr.stufe,
        stunden_soll_ch: fr.stunden_soll_ch,
        toleranz_ch: fr.toleranz_ch,
      };
    })
    .sort((a, b) => a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") || a.person_kuerzel.localeCompare(b.person_kuerzel, "de"));

  // N7: UV-Fassungen strikt für den aktiven Planstand (verhindert 400 bei vorausgewählter 1.-HJ-Fassung in der 2.-HJ-Sicht)
  const fassungen = (abzug.uv_fassungen ?? [])
    .filter((vf) => vf.plan_id === paar.plan.plan_id)
    .sort((a, b) => b.erstellt_am.localeCompare(a.erstellt_am))
    .map((vf) => {
      let lgCnt =
        typeof vf.lerngruppen_anzahl === "number" && Number.isFinite(vf.lerngruppen_anzahl)
          ? vf.lerngruppen_anzahl
          : null;
      let zutCnt =
        typeof vf.zuteilungen_anzahl === "number" && Number.isFinite(vf.zuteilungen_anzahl)
          ? vf.zuteilungen_anzahl
          : null;
      const anzahl = (liste: unknown) => (Array.isArray(liste) ? liste.length : 0);
      if ((lgCnt === null || zutCnt === null) && typeof vf.abzug_json === "string" && vf.abzug_json.length > 0) {
        try {
          const inhalt = (JSON.parse(vf.abzug_json) as { lerngruppen?: unknown; zuteilungen?: unknown } | null) ?? {};
          if (lgCnt === null) lgCnt = anzahl(inhalt.lerngruppen);
          if (zutCnt === null) zutCnt = anzahl(inhalt.zuteilungen);
        } catch {
          // Unlesbare Fassung zählt als leer
        }
      }
      return {
        fassung_id: vf.fassung_id,
        bezeichnung: vf.bezeichnung,
        erstellt_am: vf.erstellt_am,
        lerngruppen_anzahl: lgCnt ?? 0,
        zuteilungen_anzahl: zutCnt ?? 0,
      };
    });

  const offene = (stufe: UvKonflikt["stufe"]) =>
    konflikte.filter((k) => k.stufe === stufe && k.status === "offen").length;
  const konfliktZaehler = {
    blocker_offen: offene("blocker"),
    entscheiden_offen: offene("entscheiden"),
    hinweis_offen: offene("hinweis"),
    in_klaerung: konflikte.filter((k) => k.status === "in_klaerung").length,
    geklaert: konflikte.filter((k) => k.status === "geklaert_bleibt_so").length,
  };

  return {
    ...felder(paar, "plan", "partner", "schuljahr", "paar_ab", "paar_bis", "ist_planung"),
    ist_variante: Boolean(optionen?.varianteBezeichnung),
    variante_bezeichnung: optionen?.varianteBezeichnung ?? null,
    saldo_toleranz_ch: toleranz,
    saldo_blocker_ch: blocker,
    ausgangslage,
    faecher,
    lerngruppen,
    fachrahmen: fachrahmenListe,
    konflikte,
    konflikt_zaehler: konfliktZaehler,
    tafel,
    kurse,
    lehrkraefte,
    fassungen,
    hat_rueckgaengig: Boolean(optionen?.hatRueckgaengig),
  };
}

// ---------------------------------------------------------------------------
// Zwei-Seiten-Live-Wirkung für die Lerngruppen-Schublade
// ---------------------------------------------------------------------------

interface PersonSaldoDelta {
  person_id: string;
  kuerzel: string;
  name: string;
  soll_ch: Centihours;
  ist_vorher_ch: Centihours;
  ist_nachher_ch: Centihours;
  saldo_vorher_ch: Centihours;
  saldo_nachher_ch: Centihours;
}

export interface UmbesetzungsVorschauDaten {
  abgebende_person: PersonSaldoDelta | null;
  aufnehmende_person: (PersonSaldoDelta & { rang: QualifikationsRang }) | null;
  geloeste_konflikte: UvKonfliktErweitert[];
  neue_konflikte: UvKonfliktErweitert[];
}

export function berechneUmbesetzungsVorschau(
  abzug: PlanAbzug,
  zielPlanId: string,
  params: {
    lerngruppe_id: string;
    neue_person_id: string | null;
    gilt_ab: string;
    gilt_bis: string;
    deputat_stunden_ch?: Centihours;
    doppelbesetzung?: boolean;
    zuteilungenOverride?: ZuteilungRec[];
  },
): UmbesetzungsVorschauDaten | null {
  const paar = ermittleJahrespaar(abzug, zielPlanId);
  if (!paar) return null;
  const lg = abzug.lerngruppen.find((l) => l.lerngruppe_id === params.lerngruppe_id);
  if (!lg) return null;
  const aufg = abzug.aufgaben.find((a) => a.aufgabe_id === lg.aufgabe_id);
  if (!aufg) return null;

  const baseZ = params.zuteilungenOverride ?? abzug.zuteilungen;
  const vorher = berechneErweiterteUvKonflikte(abzug, zielPlanId, { zuteilungenOverride: baseZ });
  const wirksamVorher = ermittleWirksameZuteilungen(abzug, zielPlanId, baseZ).find(
    (w) => w.lerngruppe.lerngruppe_id === lg.lerngruppe_id && !w.zuteilung.doppelbesetzung,
  );
  const altPersonId = !params.doppelbesetzung ? (wirksamVorher?.zuteilung.person_id ?? null) : null;

  // Simulierte neue Zuteilungen
  const depCh = params.deputat_stunden_ch ?? lg.wochenstunden_ch;
  const istDoppel = Boolean(params.doppelbesetzung);
  const simZ = baseZ.flatMap((z) =>
    z.lerngruppe_id === lg.lerngruppe_id &&
    z.ebene === EBENE_ENTSCHEIDUNG &&
    z.doppelbesetzung === istDoppel &&
    (!istDoppel || z.person_id === params.neue_person_id)
      ? schneideIntervallAus(z, params.gilt_ab, params.gilt_bis)
      : [z],
  );
  if (params.neue_person_id) {
    simZ.push({
      lerngruppe_id: lg.lerngruppe_id,
      person_id: params.neue_person_id,
      ebene: EBENE_ENTSCHEIDUNG,
      gilt_ab: params.gilt_ab,
      gilt_bis: params.gilt_bis,
      wochenstunden_ch: depCh,
      deputat_stunden_ch: depCh,
      doppelbesetzung: istDoppel,
    });
  }

  const nachher = berechneErweiterteUvKonflikte(abzug, zielPlanId, { zuteilungenOverride: simZ });
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));

  const buildPersonDelta = (pid: string | null): PersonSaldoDelta | null => {
    const p = pid ? personById.get(pid) : undefined;
    if (!p) return null;
    const leer = { soll_ch: 0, ist_ch: 0, saldo_ch: 0 };
    const v = vorher.saldenAktiv.get(p.person_id) ?? leer;
    const n = nachher.saldenAktiv.get(p.person_id) ?? leer;
    return {
      person_id: p.person_id,
      kuerzel: p.kuerzel,
      name: personName(p),
      soll_ch: n.soll_ch,
      ist_vorher_ch: v.ist_ch,
      ist_nachher_ch: n.ist_ch,
      saldo_vorher_ch: v.saldo_ch,
      saldo_nachher_ch: n.saldo_ch,
    };
  };

  const abgebend = altPersonId && altPersonId !== params.neue_person_id ? buildPersonDelta(altPersonId) : null;
  const aufBase = buildPersonDelta(params.neue_person_id);
  const aufnehmend = aufBase
    ? {
        ...aufBase,
        rang: pruefeUnterrichtsQualifikation(abzug, aufBase.person_id, aufg.fach_id, aufg.stufe),
      }
    : null;

  const kSig = (k: UvKonfliktErweitert) => `${k.stufe}|${k.konflikt_key}|${k.text}`;
  const altSet = new Set(vorher.konflikte.map(kSig));
  const neuSet = new Set(nachher.konflikte.map(kSig));

  return {
    abgebende_person: abgebend,
    aufnehmende_person: aufnehmend,
    geloeste_konflikte: vorher.konflikte.filter((k) => !neuSet.has(kSig(k))),
    neue_konflikte: nachher.konflikte.filter((k) => !altSet.has(kSig(k))),
  };
}

// ---------------------------------------------------------------------------
// Schreib-Operationen (atomar mit BEGIN IMMEDIATE, Schutzregeln & Undo)
// ---------------------------------------------------------------------------

interface UvSchreibKontext {
  conn: FachwerkConnection;
  abzug: PlanAbzug;
  paar: JahrespaarInfo;
  jetzt: string;
  stand: string;
}

/** Führt eine UV-Schreibaktion in einer Transaktion auf einem Planstand im Status „Planung“ aus. */
function inPlanung<T>(conn: FachwerkConnection, planId: string, aktion: (ctx: UvSchreibKontext) => T): T {
  const now = new Date();
  const jetzt = now.toISOString();
  const stand = lokalesDatumDe(now);
  return withImmediateTransaction(conn.sqlite, () => {
    const abzug = ladePlanAbzugAusDb(conn.db);
    const paar = ermittleJahrespaar(abzug, planId);
    if (!paar) {
      throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);
    }
    if (!paar.ist_planung) {
      throw new Fachfehler(
        `Planstand ${paar.plan.halbjahr} hat Status „${paar.plan.art}“ – UV-Bearbeitungen sind nur in Planungs-Planständen zulässig.`,
        400,
      );
    }
    return aktion({ conn, abzug, paar, jetzt, stand });
  });
}

function pruefePlanstandVersion(paar: JahrespaarInfo, erwarteteVersion?: number): void {
  if (erwarteteVersion === undefined) return;
  const aktuell = paar.plan.version ?? 1;
  if (aktuell !== erwarteteVersion) {
    throw new Fachfehler(
      `Planstand ${paar.plan.halbjahr} wurde zwischenzeitlich geändert (Version ${aktuell} statt erwartet ${erwarteteVersion}). Bitte neu laden.`,
      409,
      "VERSION_KONFLIKT",
    );
  }
}

function erhoehePaarVersion(conn: FachwerkConnection, paar: JahrespaarInfo, stand: string): number {
  let neueVersion = (paar.plan.version ?? 1) + 1;
  for (const id of planungsPlanIds(paar)) {
    const row = conn.db.select().from(planstand).where(eq(planstand.plan_id, id)).all()[0];
    if (row) {
      const next = row.version + 1;
      conn.db
        .update(planstand)
        .set({ version: next, stand })
        .where(eq(planstand.plan_id, id))
        .run();
      if (id === paar.plan.plan_id) neueVersion = next;
    }
  }
  return neueVersion;
}

function assertFachNichtGesperrt(abzug: PlanAbzug, paar: JahrespaarInfo, fachId: string): void {
  // R1: Nur Pläne im Status „Planung“ prüfen – ein bereits gültiges Partner-Halbjahr darf die 2.-HJ-Planung nicht sperren!
  const ids = new Set(planungsPlanIds(paar));
  const gesperrt = (abzug.fachschaftsstatus ?? []).some(
    (fs) => ids.has(fs.plan_id) && fs.fach_id === fachId && fs.status === "entschieden",
  );
  if (gesperrt) {
    throw new Fachfehler(
      "Dieses Fach ist bereits als „entschieden“ festgeschrieben. Bitte öffnen Sie das Fach zuerst wieder in Schritt 6.",
      409,
      "FACH_ABGESCHLOSSEN",
    );
  }
}

function assertZeitraumImPaar(
  giltAb: string,
  giltBis: string,
  paar: JahrespaarInfo,
  lg?: LerngruppeRec,
): void {
  if (!istGueltigesIsoDatum(giltAb) || !istGueltigesIsoDatum(giltBis)) {
    throw new Fachfehler("Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT).", 400);
  }
  if (giltAb > giltBis) {
    throw new Fachfehler("Startdatum (gilt_ab) darf nicht nach dem Enddatum (gilt_bis) liegen.", 400);
  }
  if (giltAb < paar.paar_ab || giltBis > paar.paar_bis) {
    throw new Fachfehler(
      `Zeitraum ${giltAb}–${giltBis} liegt außerhalb des Planjahrs (${paar.paar_ab}–${paar.paar_bis}).`,
      400,
    );
  }
  // P1-1: Kein Schreibzugriff in ein bereits gültiges Partner-Halbjahr!
  for (const halbjahrPlan of [paar.hj1, paar.hj2]) {
    if (!halbjahrPlan) continue;
    const beruehrt = giltAb <= halbjahrPlan.gilt_bis && giltBis >= halbjahrPlan.gilt_ab;
    if (beruehrt && halbjahrPlan.art !== "Planung") {
      throw new Fachfehler(
        `Zeitraum ${giltAb}–${giltBis} berührt den Planstand ${halbjahrPlan.halbjahr} im Status „${halbjahrPlan.art}“ und ist gesperrt.`,
        400,
        "PLANSTAND_GUELTIG_GESPERRT",
      );
    }
  }
  // P2-12: Zeitraum gegen gilt_in der Lerngruppe prüfen
  for (const [giltIn, hj] of [["nur 1. HJ", paar.hj1], ["nur 2. HJ", paar.hj2]] as const) {
    if (lg?.gilt_in !== giltIn || !hj) continue;
    if (giltAb < hj.gilt_ab || giltBis > hj.gilt_bis) {
      throw new Fachfehler(
        `Lerngruppe „${lg.bezeichnung}“ gilt ${giltIn.replace("nur", "nur im")} (${hj.gilt_ab}–${hj.gilt_bis}).`,
        400,
      );
    }
  }
}

/** Prüft, dass die Lerngruppe in einem Planungs-Planstand liegt und ihr Fach nicht festgeschrieben ist. */
function assertLerngruppeBearbeitbar({ abzug, paar }: UvSchreibKontext, lg: LerngruppeRec): void {
  const lgPlan = abzug.planstaende.find((p) => p.plan_id === lg.plan_id);
  if (!lgPlan || lgPlan.art !== "Planung") {
    throw new Fachfehler(
      `Lerngruppe „${lg.bezeichnung}“ gehört zu einem Planstand im Status „${lgPlan?.art ?? "unbekannt"}“ und kann nicht verändert werden.`,
      400,
      "PLANSTAND_GUELTIG_GESPERRT",
    );
  }
  const aufg = abzug.aufgaben.find((a) => a.aufgabe_id === lg.aufgabe_id);
  if (aufg?.fach_id) assertFachNichtGesperrt(abzug, paar, aufg.fach_id);
}

function holeBearbeitbareLerngruppe(ctx: UvSchreibKontext, lgId: string): LerngruppeRec {
  const lg = holeJahrespaarLerngruppen(ctx.abzug, ctx.paar).find((l) => l.lerngruppe_id === lgId);
  if (!lg) throw new Fachfehler("Lerngruppe gehört nicht zum Planungs-Jahrespaar.", 404);
  assertLerngruppeBearbeitbar(ctx, lg);
  return lg;
}

function assertPersonVorhanden(abzug: PlanAbzug, personId: string): void {
  if (!abzug.personen.some((p) => p.person_id === personId)) {
    throw new Fachfehler(`Person nicht gefunden: ${personId}`, 404);
  }
}

function assertDeputat(depCh: Centihours, meldung: string): void {
  if (depCh <= 0 || depCh > 3000) throw new Fachfehler(meldung, 400);
}

/** Umfang einer UV-Aktion: Ebene und Haupt- bzw. Doppelbesetzung. */
interface UndoScope {
  ebene: string;
  doppelbesetzung: boolean;
}
type ZuteilungZeile = typeof zuteilung.$inferSelect;
type ZuteilungNeu = typeof zuteilung.$inferInsert;

const HAUPT_VORBELEGUNG: UndoScope = { ebene: EBENE_VORBELEGUNG, doppelbesetzung: false };
const HAUPT_VORSCHLAG: UndoScope = { ebene: EBENE_VORSCHLAG, doppelbesetzung: false };
const HAUPT_ENTSCHEIDUNG: UndoScope = { ebene: EBENE_ENTSCHEIDUNG, doppelbesetzung: false };
const DOPPEL_ENTSCHEIDUNG: UndoScope = { ebene: EBENE_ENTSCHEIDUNG, doppelbesetzung: true };

const imUmfang = (z: { ebene: string; doppelbesetzung?: boolean }, scope: UndoScope): boolean =>
  z.ebene === scope.ebene && Boolean(z.doppelbesetzung) === scope.doppelbesetzung;

/** Zuteilungen einer Lerngruppe auf einer Ebene (Haupt- oder Doppelbesetzung), wahlweise nur die einer Person. */
const ebenenBedingung = (lgId: string, scope: UndoScope, personId?: string) =>
  and(
    eq(zuteilung.lerngruppe_id, lgId),
    eq(zuteilung.ebene, scope.ebene),
    eq(zuteilung.doppelbesetzung, scope.doppelbesetzung),
    personId === undefined ? undefined : eq(zuteilung.person_id, personId),
  );

function ladeEbene(conn: FachwerkConnection, lgId: string, scope: UndoScope): ZuteilungZeile[] {
  return conn.db.select().from(zuteilung).where(ebenenBedingung(lgId, scope)).all();
}

function ladeAlleEbenen(conn: FachwerkConnection, lgId: string): ZuteilungZeile[] {
  return conn.db.select().from(zuteilung).where(eq(zuteilung.lerngruppe_id, lgId)).all();
}

function loescheEbene(conn: FachwerkConnection, lgId: string, scope: UndoScope, personId?: string): void {
  conn.db.delete(zuteilung).where(ebenenBedingung(lgId, scope, personId)).run();
}

/** Legt eine geplante Zuteilung der Schulleitung an (Standard: Hauptbesetzung mit voller Stundenzahl der Lerngruppe). */
function fuegeZuteilungEin(
  { conn, stand }: UvSchreibKontext,
  lg: LerngruppeRec,
  z: Pick<ZuteilungNeu, "person_id" | "ebene" | "gilt_ab" | "gilt_bis" | "bemerkung"> & Partial<ZuteilungNeu>,
): void {
  conn.db
    .insert(zuteilung)
    .values({
      lerngruppe_id: lg.lerngruppe_id,
      wochenstunden_ch: lg.wochenstunden_ch,
      deputat_stunden_ch: lg.wochenstunden_ch,
      doppelbesetzung: false,
      zeilenart: "geplant",
      erfasst_quelle: "Schulleitung",
      stand,
      ...z,
    })
    .run();
}

/** Legt eine Hauptbesetzung über den Standardzeitraum der Lerngruppe an. */
function fuegeStandardZuteilungEin(
  ctx: UvSchreibKontext,
  lg: LerngruppeRec,
  z: Pick<ZuteilungNeu, "person_id" | "ebene" | "bemerkung"> & Partial<ZuteilungNeu>,
): void {
  const zr = standardZeitraumFuerLerngruppe(lg, ctx.paar);
  assertZeitraumImPaar(zr.gilt_ab, zr.gilt_bis, ctx.paar, lg);
  fuegeZuteilungEin(ctx, lg, { ...zr, ...z });
}

/**
 * Ersetzt die Entscheidungen eines Umfangs durch die Segmente ohne den Zeitraum [ab, bis]
 * (split-sicher: Abschnitte davor und danach bleiben als Entscheidung der Schulleitung erhalten).
 */
function schneideEntscheidungenAus(
  { conn, stand }: UvSchreibKontext,
  lg: LerngruppeRec,
  scope: UndoScope,
  segmente: ZuteilungRec[],
  zeitraum: { ab: string; bis: string },
  personId?: string,
): void {
  loescheEbene(conn, lg.lerngruppe_id, scope, personId);
  for (const t of segmente.flatMap((seg) => schneideIntervallAus(seg, zeitraum.ab, zeitraum.bis))) {
    conn.db
      .insert(zuteilung)
      .values({ ...t, ...scope, zeilenart: "geplant", erfasst_quelle: "Schulleitung", stand })
      .run();
  }
}

function berechneEbenenSignatur(
  zeilen: Array<
    Pick<
      ZuteilungRec,
      "lerngruppe_id" | "person_id" | "ebene" | "gilt_ab" | "gilt_bis" | "deputat_stunden_ch" | "doppelbesetzung"
    >
  >,
): string {
  // R9: Keine Freitext-Bemerkungen in die Undo-Signatur aufnehmen (sie landet in aenderungsprotokoll.neu_wert_json)
  return zeilen
    .map(
      (z) =>
        `${z.lerngruppe_id}|${z.person_id}|${z.ebene}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_stunden_ch}|${z.doppelbesetzung ? 1 : 0}`,
    )
    .sort()
    .join("\n");
}

function rueckeJahrgangAuf(jg: string, schritte: number, hatJg10: boolean): string | null {
  const folge = hatJg10
    ? ["5", "6", "7", "8", "9", "10", "EF", "Q1", "Q2"]
    : ["5", "6", "7", "8", "9", "EF", "Q1", "Q2"];
  const k = kanonischerJahrgang(jg);
  const idx = folge.indexOf(k);
  if (idx < 0) return k;
  const neuIdx = idx + schritte;
  if (neuIdx >= folge.length) return null; // Abschlussjahrgang verlässt die Schule
  return folge[neuIdx]!;
}

function rueckeBezeichnungAuf(text: string | null | undefined, altJg: string, neuJg: string): string {
  const raw = (text ?? "").trim();
  if (!raw) return raw;
  const altK = kanonischerJahrgang(altJg);
  // 07a -> 08a oder 7a -> 8a (führende Null bei Bedarf erhalten)
  if (/^\d+$/.test(altK) && /^\d+$/.test(neuJg)) {
    const mPad = new RegExp(`^0?${altK}(?![0-9])`);
    if (mPad.test(raw)) {
      const hadZero = raw.startsWith("0") && altK.length === 1;
      const rep = hadZero && neuJg.length === 1 ? `0${neuJg}` : neuJg;
      return raw.replace(mPad, rep);
    }
  }
  const mText = new RegExp(`^${altK}(?![A-Za-z0-9])`, "i");
  if (mText.test(raw)) {
    return raw.replace(mText, neuJg);
  }
  return raw;
}

/**
 * Erstellt ein neues gekoppeltes Planungs-Jahrespaar (1. HJ + 2. HJ) aus einem bestehenden Planstand
 * (inkl. Übernahme von Kapazitäten, aufrückendem Jahrgangsgerüst, Bedarf und aufrückenden Lerngruppen mit vorgaenger_id, P1-7).
 */
export function erstellePlanungsJahrespaar(
  conn: FachwerkConnection,
  params: {
    quell_plan_id: string;
    ziel_schuljahr: string; // z. B. "2027/28"
    benutzer_kennung: string;
  },
): { plan_hj1_id: string; plan_hj2_id: string; lerngruppen_erstellt: number } {
  if (!istGueltigesSchuljahr(params.ziel_schuljahr)) {
    throw new Fachfehler(`Ungültiges Schuljahr: „${params.ziel_schuljahr}“ (erwartet z. B. 2027/28).`, 400);
  }
  const startJahr = Number.parseInt(params.ziel_schuljahr.slice(0, 4), 10);
  const hj1Id = `${params.ziel_schuljahr}-1`;
  const hj2Id = `${params.ziel_schuljahr}-2`;
  const hj1 = { pid: hj1Id, ab: `${startJahr}-08-01`, bis: `${startJahr + 1}-01-31` };
  const hj2 = { pid: hj2Id, ab: `${startJahr + 1}-02-01`, bis: `${startJahr + 1}-07-31` };
  const now = new Date();
  const jetzt = now.toISOString();
  const stand = lokalesDatumDe(now);
  const ausVorlage = { zeilenart: "geplant", erfasst_quelle: "Planungs-Vorlage", stand } as const;
  return withImmediateTransaction(conn.sqlite, () => {
    const abzug = ladePlanAbzugAusDb(conn.db);
    const quelle = abzug.planstaende.find((p) => p.plan_id === params.quell_plan_id && p.art !== "Variante");
    if (!quelle) throw new Fachfehler(`Quell-Planstand nicht gefunden: ${params.quell_plan_id}`, 404);
    const quellStartJahr = Number.parseInt(quelle.halbjahr.slice(0, 4), 10);
    if (!Number.isFinite(quellStartJahr) || startJahr <= quellStartJahr) {
      throw new Fachfehler(
        `Das Ziel-Schuljahr (${params.ziel_schuljahr}) muss nach dem Quell-Planstand (${quelle.halbjahr}) liegen.`,
        400,
      );
    }
    const schritte = startJahr - quellStartJahr;
    // N4: Nur unmittelbares Folgejahr zulassen, damit keine Lücken-Jahrgänge entstehen
    if (schritte > 1) {
      const erwartet = `${quellStartJahr + 1}/${String((quellStartJahr + 2) % 100).padStart(2, "0")}`;
      throw new Fachfehler(
        `Planungs-Jahrespaare werden schrittweise für das Folgejahr angelegt (erwartet ${erwartet} statt ${params.ziel_schuljahr}).`,
        400,
      );
    }
    if (abzug.planstaende.some((p) => p.plan_id === hj1Id || p.plan_id === hj2Id)) {
      throw new Fachfehler(`Planungs-Jahrespaar für ${params.ziel_schuljahr} existiert bereits.`, 409);
    }

    for (const hj of [hj1, hj2]) {
      conn.db
        .insert(planstand)
        .values({
          plan_id: hj.pid,
          halbjahr: hj.pid,
          gilt_ab: hj.ab,
          gilt_bis: hj.bis,
          art: "Planung",
          partner_plan_id: hj === hj1 ? null : hj1Id,
          bezeichnung: `Planung ${hj.pid}`,
          anrechnungskontingent_ch: quelle.anrechnungskontingent_ch,
          leitungszeit_ch: quelle.leitungszeit_ch,
          stellen_soll_ch: 0,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }
    conn.db.update(planstand).set({ partner_plan_id: hj2Id }).where(eq(planstand.plan_id, hj1Id)).run();

    // Kapazitäten aktiver (nicht vorher ausgeschiedener) Personen übernehmen
    const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
    const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
    const istVorherWeg = (pid: string, ab: string): boolean => {
      const p = personById.get(pid);
      return Boolean(
        p?.abgang_voraussichtlich && p.abgang_voraussichtlich < ab && p.abgang_sicherheit === "feststehend",
      );
    };
    const quellKaps = abzug.kapazitaeten
      .filter((k) => k.plan_id === quelle.plan_id)
      .sort((a, b) => b.gilt_ab.localeCompare(a.gilt_ab));
    const seenPers = new Set<string>();
    for (const k of quellKaps) {
      if (seenPers.has(k.person_id)) continue;
      seenPers.add(k.person_id);
      for (const hj of [hj1, hj2]) {
        if (istVorherWeg(k.person_id, hj.ab)) continue;
        conn.db
          .insert(kapazitaet)
          .values({ ...k, plan_id: hj.pid, gilt_ab: hj.ab, gilt_bis: hj.bis, version: 1, ...ausVorlage })
          .run();
      }
    }

    // P1-7: Jahrgangsgerüst um `schritte` Schuljahre aufrücken (Abschlussjahrgang Q2 entfällt; Eingangsjahrgang 5 aus Prognose/Vorjahr)
    const quellJgs = abzug.jahrgangsgerueste.filter((g) => g.plan_id === quelle.plan_id);
    const hatJg10 = quellJgs.length === 0 || quellJgs.some((g) => kanonischerJahrgang(g.jahrgang) === "10");
    const neueJgs = new Map<string, { schuelerzahl: number; zuege: number | null }>();
    for (const jg of quellJgs) {
      const neuJg = rueckeJahrgangAuf(jg.jahrgang, schritte, hatJg10);
      if (!neuJg) continue;
      neueJgs.set(neuJg, { schuelerzahl: jg.schuelerzahl, zuege: istSek2Jahrgang(neuJg) ? null : jg.zuege });
    }
    // Eingangsjahrgang 5 aus Standard-Prognoseszenario (falls gepflegt), sonst Vorjahres-5
    const aktivSzenario = (abzug.prognoseszenarien ?? []).find((s) => s.ist_standard);
    const prognose5 = aktivSzenario
      ? (abzug.eingangsprognosen ?? []).find(
          (ep) => ep.szenario_id === aktivSzenario.szenario_id && ep.schuljahr === params.ziel_schuljahr,
        )
      : undefined;
    const jahrgang5 = prognose5 ?? quellJgs.find((g) => kanonischerJahrgang(g.jahrgang) === "5");
    if (jahrgang5) neueJgs.set("5", { schuelerzahl: jahrgang5.schuelerzahl, zuege: jahrgang5.zuege });
    for (const [jgKey, daten] of neueJgs.entries()) {
      for (const pid of [hj1Id, hj2Id]) {
        conn.db
          .insert(jahrgangsgeruest)
          .values({ plan_id: pid, jahrgang: jgKey, ...daten, grundlage: "Planung", ...ausVorlage })
          .onConflictDoNothing()
          .run();
      }
    }

    // Einsätze (Anrechnungen/Funktionen unverändert; Klassenleitungen aufrücken und Abschlussklassen verwerfen!)
    const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
    for (const e of abzug.einsaetze.filter((x) => x.plan_id === quelle.plan_id)) {
      if (istVorherWeg(e.person_id, hj1.ab)) continue;
      let nextDetail = e.detail;
      if (klAufgabeIds.has(e.aufgabe_id) && e.detail.trim().length > 0) {
        const mKl = /^0?(\d+)/.exec(e.detail.trim());
        if (mKl) {
          const altJg = mKl[1]!;
          const neuJg = rueckeJahrgangAuf(altJg, schritte, hatJg10);
          if (!neuJg || istSek2Jahrgang(neuJg)) {
            continue; // Abschlussklasse der Sek I hat keine Klassenleitung mehr
          }
          nextDetail = rueckeBezeichnungAuf(e.detail, altJg, neuJg);
        }
      }
      for (const pid of [hj1Id, hj2Id]) {
        conn.db
          .insert(einsatz)
          .values({
            einsatz_id: newId("E"),
            person_id: e.person_id,
            aufgabe_id: e.aufgabe_id,
            plan_id: pid,
            anrechnungsstunden_ch: e.anrechnungsstunden_ch,
            anrechnung_aus: e.anrechnung_aus,
            rolle: e.rolle,
            detail: nextDetail,
            ...ausVorlage,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    // R5: Stundentafel je Zieljahrgang (aktuellstes gueltig_ab, inklusive halbjahre!) aufbauen
    const normStundentafelGiltIn = (hj: string): string => {
      const low = hj.trim().toLowerCase();
      if (low.includes("erste") || low.includes("1")) return "nur 1. HJ";
      if (low.includes("zweite") || low.includes("2")) return "nur 2. HJ";
      return "beide";
    };
    type TafelEintrag = { aufgabe_id: string; wochenstunden_ch: number; gilt_in: string };
    const stundentafelJeJg = new Map<string, Map<string, TafelEintrag>>();
    for (const st of [...(abzug.stundentafeln ?? [])].sort((a, b) => b.gueltig_ab.localeCompare(a.gueltig_ab))) {
      const jgK = kanonischerJahrgang(st.jahrgang);
      const jgMap = stundentafelJeJg.get(jgK) ?? new Map();
      if (!jgMap.has(st.aufgabe_id)) {
        jgMap.set(st.aufgabe_id, {
          aufgabe_id: st.aufgabe_id,
          wochenstunden_ch: st.wochenstunden_ch,
          gilt_in: normStundentafelGiltIn(st.halbjahre),
        });
      }
      stundentafelJeJg.set(jgK, jgMap);
    }

    // R5 & P1-7: Sek-I-Klassenverbände strikt nach Stundentafel des Zieljahrgangs + Vorgänger-Zuordnung;
    // Sek-I-Kurse & Sek-II-Kurse passend aufrücken bzw. neu einsetzende Kurse ohne Vorgänger anlegen!
    const quellPaar = ermittleJahrespaar(abzug, quelle.plan_id);
    const quellLgs = quellPaar ? holeJahrespaarLerngruppen(abzug, quellPaar) : [];
    let lgCount = 0;
    type BedarfSumme = Map<string, { std: number; cnt: number }>;
    const bedarfHj1: BedarfSumme = new Map();
    const bedarfHj2: BedarfSumme = new Map();
    const addBedarf = (aufgabeId: string, wstdCh: number, giltIn: string, kooperation: string) => {
      if (kooperation === "Kurs an Partnerschule") return;
      for (const [hj, summe] of [["nur 1. HJ", bedarfHj1], ["nur 2. HJ", bedarfHj2]] as const) {
        if (giltIn !== "beide" && giltIn !== hj) continue;
        const c = summe.get(aufgabeId) ?? { std: 0, cnt: 0 };
        c.std += wstdCh;
        c.cnt += 1;
        summe.set(aufgabeId, c);
      }
    };

    type GeplanteLg = Omit<
      typeof lerngruppe.$inferInsert,
      "lerngruppe_id" | "plan_id" | "zeilenart" | "erfasst_quelle" | "stand"
    > & { gilt_in: string; kooperation: string };
    const insertGeplanteLg = (row: GeplanteLg) => {
      conn.db
        .insert(lerngruppe)
        .values({ lerngruppe_id: newId("LG"), plan_id: hj1Id, ...row, ...ausVorlage })
        .run();
      addBedarf(row.aufgabe_id, row.wochenstunden_ch, row.gilt_in, row.kooperation);
      lgCount += 1;
    };

    /** Führt eine Quell-Lerngruppe im Zieljahrgang fort (ohne `abweichend`: gleiche Bezeichnung, kein Vorgänger). */
    const uebernimmLg = (qLg: LerngruppeRec, jahrgang: string, abweichend: Partial<GeplanteLg> = {}) =>
      insertGeplanteLg({
        aufgabe_id: qLg.aufgabe_id,
        jahrgang,
        ...felder(qLg, "bezeichnung", "kursart", "wochenstunden_ch", "schuelerzahl", "gilt_in"),
        kooperation: qLg.kooperation,
        kooperationsschule: qLg.kooperationsschule ?? null,
        schiene: qLg.schiene,
        vorgaenger_id: null,
        svws_kurzbez: qLg.svws_kurzbez ?? null,
        klassen_kuerzel: qLg.klassen_kuerzel ?? null,
        ...abweichend,
      });

    // 1. Sek-I-Klassenverbände nach Zieljahrgang & Stundentafel (wenn Stundentafel für den Jahrgang vorliegt)
    // Klassenliste je Zieljahrgang aus aufgerückten Quellklassen + neuer Eingangsstufe 5 ermitteln
    const quellKvByKlAufg = new Map<string, LerngruppeRec>();
    const quellKlassenJeJg = new Map<string, Map<string, number | null>>();
    for (const qLg of quellLgs) {
      if (qLg.wochenstunden_ch <= 0) continue;
      const altJgK = kanonischerJahrgang(qLg.jahrgang);
      if (istSek2Jahrgang(altJgK) || !istKlassenverbandKursart(qLg.kursart)) continue;
      const klName = (qLg.klassen_kuerzel || qLg.bezeichnung).trim();
      const mapJg = quellKlassenJeJg.get(altJgK) ?? new Map<string, number | null>();
      if (!mapJg.has(klName)) mapJg.set(klName, qLg.schuelerzahl);
      quellKlassenJeJg.set(altJgK, mapJg);
      quellKvByKlAufg.set(`${klName}|${qLg.aufgabe_id}`, qLg);
    }

    const stundentafelAbgedeckteSek1Jgs = new Set<string>();
    const buchstaben = "abcdefghijklmnopqrstuvwxyz";
    const sek1Jgs = hatJg10 ? ["5", "6", "7", "8", "9", "10"] : ["5", "6", "7", "8", "9"];

    for (const zielJg of sek1Jgs) {
      const tafelFuerJg = stundentafelJeJg.get(zielJg);
      if (!tafelFuerJg || tafelFuerJg.size === 0) continue;
      const aktiveTafelEintraege = [...tafelFuerJg.values()].filter((e) => e.wochenstunden_ch > 0);
      if (aktiveTafelEintraege.length === 0) continue;

      stundentafelAbgedeckteSek1Jgs.add(zielJg);
      const zielKlassen: Array<{ klName: string; vorgKlName: string | null; sus: number | null }> = [];

      if (zielJg === "5") {
        const jg5Info = neueJgs.get("5");
        const quell5 = quellKlassenJeJg.get("5");
        const anzahlZuege = jg5Info?.zuege && jg5Info.zuege > 0 ? jg5Info.zuege : (quell5?.size ?? 0);
        const susProKl =
          jg5Info && anzahlZuege > 0 ? Math.round(jg5Info.schuelerzahl / anzahlZuege) : null;
        for (let idx = 0; idx < anzahlZuege; idx++) {
          const klName = `5${buchstaben[idx] ?? String(idx + 1)}`;
          zielKlassen.push({
            klName,
            vorgKlName: null, // Neue 5er haben niemals einen Vorgänger!
            sus: susProKl ?? quell5?.get(klName) ?? null,
          });
        }
      } else {
        const vorgJg = String(Number.parseInt(zielJg, 10) - 1);
        for (const [vorgKl, sus] of quellKlassenJeJg.get(vorgJg) ?? []) {
          zielKlassen.push({ klName: rueckeBezeichnungAuf(vorgKl, vorgJg, zielJg), vorgKlName: vorgKl, sus });
        }
      }

      for (const zk of zielKlassen) {
        for (const st of aktiveTafelEintraege) {
          const vorgLg = zk.vorgKlName ? quellKvByKlAufg.get(`${zk.vorgKlName}|${st.aufgabe_id}`) : undefined;
          insertGeplanteLg({
            aufgabe_id: st.aufgabe_id,
            jahrgang: zielJg,
            bezeichnung: zk.klName,
            kursart: "Klassenverband",
            wochenstunden_ch: st.wochenstunden_ch,
            schuelerzahl: zk.sus,
            gilt_in: st.gilt_in,
            kooperation: "nein",
            kooperationsschule: null,
            schiene: null,
            vorgaenger_id: vorgLg?.lerngruppe_id ?? null,
            svws_kurzbez: null,
            klassen_kuerzel: zk.klName,
          });
        }
      }
    }

    // 2. Kursarten-Lookup je Sek-I-Jahrgang im Quellplan (erkennt neu einsetzende Kurse wie 7 F/L, 9 WP-II
    //    und verhindert das Weiterführen auslaufender Kurse wie 6 Förderkurse in Jg. 7!)
    const sek1KursSignaturenJeJg = new Map<string, Set<string>>();
    for (const qLg of quellLgs) {
      if (qLg.wochenstunden_ch <= 0) continue;
      const altJgK = kanonischerJahrgang(qLg.jahrgang);
      if (istSek2Jahrgang(altJgK) || istKlassenverbandKursart(qLg.kursart)) continue;
      aufnehmen(sek1KursSignaturenJeJg, altJgK, `${qLg.aufgabe_id}|${qLg.kursart}`);
    }

    for (const qLg of quellLgs) {
      if (qLg.wochenstunden_ch <= 0) continue;
      const altJgK = kanonischerJahrgang(qLg.jahrgang);
      const istKv = istKlassenverbandKursart(qLg.kursart);
      const altIstSek2 = istSek2Jahrgang(altJgK);

      // A) Neue Eingangsstufe 5 (falls nicht schon über Stundentafel erzeugt) & neue EF-Kurse + neu einsetzende Sek-I-Kurse ohne Vorgänger
      if (altJgK === "EF") {
        uebernimmLg(qLg, "EF");
      } else if (!altIstSek2 && !istKv) {
        // Sek-I-Kurse, die im Vorjahres-Jahrgang `altJgK - 1` NICHT existierten (z. B. Jg 5 Rel/Fö, Jg 7 F/L, Jg 9 WP-II),
        // setzen in `altJgK` neu ein -> als frische Kurse OHNE vorgaenger_id anlegen!
        const vorgJgK = altJgK === "5" ? null : String(Number.parseInt(altJgK, 10) - 1);
        const vorgSigs = vorgJgK ? sek1KursSignaturenJeJg.get(vorgJgK) : undefined;
        const setztHierNeuEin = !vorgSigs || !vorgSigs.has(`${qLg.aufgabe_id}|${qLg.kursart}`);
        if (setztHierNeuEin) uebernimmLg(qLg, altJgK);
      } else if (altJgK === "5" && istKv && !stundentafelAbgedeckteSek1Jgs.has("5")) {
        // Fallback falls keine Stundentafel für Jg. 5 gepflegt ist
        uebernimmLg(qLg, "5");
      }

      // B) Aufrücken um 1 Schuljahr mit vorgaenger_id
      const neuJg = rueckeJahrgangAuf(qLg.jahrgang, schritte, hatJg10);
      if (!neuJg) continue; // Abschlussjahrgang Q2 entfällt
      const neuIstSek2 = istSek2Jahrgang(neuJg);
      if (!altIstSek2 && neuIstSek2) continue; // 10/9 -> EF wechselt ins Kurssystem
      if (!neuIstSek2 && istKv && stundentafelAbgedeckteSek1Jgs.has(neuJg)) {
        // Bereits oben strikt aus Stundentafel für `neuJg` erzeugt!
        continue;
      }
      if (!neuIstSek2 && !istKv) {
        // Sek-I-Kurs nur weiterführen, wenn dieser Kurs-Typ im Zieljahrgang auch existiert (z. B. Förderkurse enden nach Jg 6)
        const zielSigs = sek1KursSignaturenJeJg.get(neuJg);
        if (zielSigs && zielSigs.size > 0 && !zielSigs.has(`${qLg.aufgabe_id}|${qLg.kursart}`)) {
          continue;
        }
      }

      const aufgerueckt = (text: string | null | undefined) =>
        text ? rueckeBezeichnungAuf(text, altJgK, neuJg) : null;
      uebernimmLg(qLg, neuJg, {
        bezeichnung: rueckeBezeichnungAuf(qLg.bezeichnung, altJgK, neuJg),
        vorgaenger_id: qLg.lerngruppe_id,
        svws_kurzbez: aufgerueckt(qLg.svws_kurzbez),
        klassen_kuerzel: aufgerueckt(qLg.klassen_kuerzel),
      });
    }

    // Unterrichtsbedarf aus den tatsächlich aufgerückten Lerngruppen berechnen; Nicht-Unterrichts-Bedarfe übernehmen
    for (const [pid, map] of [
      [hj1Id, bedarfHj1] as const,
      [hj2Id, bedarfHj2] as const,
    ]) {
      for (const [aid, info] of map.entries()) {
        conn.db
          .insert(bedarf)
          .values({
            aufgabe_id: aid,
            plan_id: pid,
            soll_stunden_ch: info.std,
            herkunft: "Stundentafel",
            sicherheit: "geplant",
            berechnung: `Fortgeschrieben aus ${quelle.halbjahr} (${info.cnt} Lerngruppen)`,
            ...ausVorlage,
          })
          .onConflictDoNothing()
          .run();
      }
    }
    for (const b of abzug.bedarfe.filter((x) => x.plan_id === quelle.plan_id)) {
      if (aufgabeById.get(b.aufgabe_id)?.art === "Unterricht") continue;
      for (const pid of [hj1Id, hj2Id]) {
        conn.db
          .insert(bedarf)
          .values({
            ...b,
            plan_id: pid,
            sicherheit: "geplant",
            berechnung: `Übernommen aus ${quelle.halbjahr}`,
            version: 1,
            ...ausVorlage,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "planstand",
      datensatz_id: hj1Id,
      aktion: "planungs_jahrespaar_erstellt",
      neu: { hj1Id, hj2Id, quell_plan_id: params.quell_plan_id, lgCount },
    });

    return { plan_hj1_id: hj1Id, plan_hj2_id: hj2Id, lerngruppen_erstellt: lgCount };
  });
}

/** Legt eine Platzhalter-Lehrkraft (z. B. „N. N. Chemie/Mathe“) für die UV-Ausgangslage an. */
export function erstellePlatzhalterPerson(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    kuerzel: string;
    bezeichnung: string;
    umfang_hj1_ch: Centihours;
    umfang_hj2_ch: Centihours;
    fach_ids: string[];
    benutzer_kennung: string;
  },
): { person_id: string; version: number } {
  // N6: Unicode NFC-Normalisierung für eindeutige Platzhalter-Kürzel
  const krz = params.kuerzel.normalize("NFC").trim().toUpperCase();
  const bez = params.bezeichnung.normalize("NFC").trim();
  if (krz.length < 2 || krz.length > 12) {
    throw new Fachfehler("Kürzel des Platzhalters muss zwischen 2 und 12 Zeichen lang sein.", 400);
  }
  if (bez.length < 2) {
    throw new Fachfehler("Bezeichnung des Platzhalters erforderlich.", 400);
  }
  return inPlanung(conn, params.plan_id, ({ abzug, paar, jetzt, stand }) => {
    if (abzug.personen.some((p) => p.kuerzel.normalize("NFC").trim().toUpperCase() === krz)) {
      throw new Fachfehler(`Kürzel „${krz}“ ist bereits vergeben.`, 409);
    }

    const pid = newId("P_NN");
    const vonSchulleitung = { erfasst_quelle: "Schulleitung", stand } as const;
    conn.db
      .insert(person)
      .values({
        person_id: pid,
        kuerzel: krz,
        name: bez,
        vorname: "",
        personalgruppe: "Lehrkraft",
        dienstherr: "Land",
        status: "Planstelle (Platzhalter)",
        ist_platzhalter: true,
        ...vonSchulleitung,
      })
      .run();

    // R3: Kapazität ausschließlich für Pläne im Status „Planung“ anlegen (niemals in ein bereits gültiges 1. HJ!)
    const targets = [
      { pl: paar.hj1, umfang: params.umfang_hj1_ch },
      { pl: paar.hj2, umfang: params.umfang_hj2_ch },
    ].filter((t): t is { pl: PlanstandRec; umfang: Centihours } => t.pl?.art === "Planung");
    if (targets.length === 0) {
      targets.push({ pl: paar.plan, umfang: params.umfang_hj1_ch });
    }
    for (const t of targets) {
      conn.db
        .insert(kapazitaet)
        .values({
          person_id: pid,
          plan_id: t.pl.plan_id,
          gilt_ab: t.pl.gilt_ab,
          gilt_bis: t.pl.gilt_bis,
          einheit: "Unterrichtsstunden",
          umfang_ch: t.umfang,
          ermaessigung_ch: 0,
          abwesenheit_ch: 0,
          mehrleistung_ch: 0,
          einsatzstatus: "nur hier tätig",
          andere_schule_ch: 0,
          zeilenart: "geplant",
          ...vonSchulleitung,
        })
        .run();
    }

    // Lehrbefähigungen für angegebene Fächer (Sek I & Sek II) zuordnen
    for (const fid of [...new Set(params.fach_ids)]) {
      const f = abzug.faecher.find((x) => x.fach_id === fid);
      if (!f) continue;
      for (const stufe of ["Sek I", "Sek II"] as const) {
        const stKey = stufe === "Sek I" ? "SEK1" : "SEK2";
        const q = abzug.qualifikationen.find(
          (x) => x.fach_id === fid && x.art === "Lehrbefähigung" && x.stufe === stufe,
        );
        const qid = q?.qualifikation_id ?? `Q_LB_${fid}_${stKey}`;
        if (!q) {
          conn.db
            .insert(qualifikation)
            .values({
              qualifikation_id: qid,
              bezeichnung: `Lehrbefähigung ${f.bezeichnung} ${stufe}`,
              art: "Lehrbefähigung",
              fach_id: fid,
              stufe,
              ...vonSchulleitung,
            })
            .onConflictDoNothing()
            .run();
        }
        conn.db
          .insert(person_qualifikation)
          .values({
            id: newId("PQ"),
            person_id: pid,
            qualifikation_id: qid,
            nachweis: "Planstelle",
            ...vonSchulleitung,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    const version = erhoehePaarVersion(conn, paar, stand);
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "person",
      datensatz_id: pid,
      aktion: "platzhalter_erstellt",
      neu: { kuerzel: krz, bezeichnung: bez, fach_ids: params.fach_ids },
    });

    return { person_id: pid, version };
  });
}

export function loeschePlatzhalterPerson(
  conn: FachwerkConnection,
  params: { plan_id: string; person_id: string; benutzer_kennung: string },
): { version: number } {
  return inPlanung(conn, params.plan_id, ({ abzug, paar, jetzt, stand }) => {
    const p = abzug.personen.find((x) => x.person_id === params.person_id);
    if (!p || !p.ist_platzhalter) {
      throw new Fachfehler("Nur angelegte Platzhalter-Lehrkräfte können gelöscht werden.", 400);
    }
    const hatZut = abzug.zuteilungen.some((z) => z.person_id === params.person_id);
    if (hatZut) {
      throw new Fachfehler(
        `Platzhalter ${p.kuerzel} ist noch Lerngruppen zugewiesen – bitte zuerst umbesetzen.`,
        409,
      );
    }
    conn.db.delete(person).where(eq(person.person_id, params.person_id)).run();
    const version = erhoehePaarVersion(conn, paar, stand);
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "person",
      datensatz_id: params.person_id,
      aktion: "platzhalter_geloescht",
      alt: { kuerzel: p.kuerzel, name: p.name },
    });
    return { version };
  });
}

/** Schritt 2: 📌-Vorbelegung der Schulleitung setzen oder entfernen (mit Undo-Protokoll). */
export function setzeVorbelegung(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    lerngruppe_id: string;
    person_id: string | null;
    bemerkung?: string | null;
    benutzer_kennung: string;
  },
): { ok: true; version: number } {
  return inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    const lg = holeBearbeitbareLerngruppe(ctx, params.lerngruppe_id);
    if (params.person_id) assertPersonVorhanden(abzug, params.person_id);

    const vorherZeilen = ladeEbene(conn, lg.lerngruppe_id, HAUPT_VORBELEGUNG);
    loescheEbene(conn, lg.lerngruppe_id, HAUPT_VORBELEGUNG);
    if (params.person_id) {
      fuegeStandardZuteilungEin(ctx, lg, {
        person_id: params.person_id,
        ebene: EBENE_VORBELEGUNG,
        bemerkung: params.bemerkung?.trim() || null,
      });
    }
    const nachherZeilen = ladeEbene(conn, lg.lerngruppe_id, HAUPT_VORBELEGUNG);

    const version = erhoehePaarVersion(conn, paar, stand);
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "zuteilung",
      datensatz_id: lg.lerngruppe_id,
      aktion: "uv_vorbelegung",
      alt: { [lg.lerngruppe_id]: vorherZeilen },
      neu: {
        plan_id: paar.plan.plan_id,
        lerngruppe_id: lg.lerngruppe_id,
        person_id: params.person_id,
        undo_scope: HAUPT_VORBELEGUNG,
        nachher_signatur: berechneEbenenSignatur(nachherZeilen),
        rueckgaengig_gemacht: false,
      },
    });

    return { ok: true, version };
  });
}

/** Schritt 2: Sammelaktion „Gewählte Zeilen mit bisheriger Lehrkraft vorbelegen“. */
export function sammelVorbelegungAusVorgaenger(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    lerngruppe_ids: string[];
    benutzer_kennung: string;
  },
): { vorbelegt: number; uebersprungen: number; hinweise: string[]; version: number } {
  return inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    const paarLgMap = new Map(holeJahrespaarLerngruppen(abzug, paar).map((l) => [l.lerngruppe_id, l]));
    const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
    const vorgPersonByLgId = ermittleVorgaengerPersonen(
      abzug,
      params.lerngruppe_ids.flatMap((id) => paarLgMap.get(id) ?? []),
    );

    let vorbelegt = 0;
    let uebersprungen = 0;
    const hinweise: string[] = [];
    const altSnapshot: Record<string, unknown[]> = {};
    const nachherAlle: ZuteilungZeile[] = [];

    for (const id of [...new Set(params.lerngruppe_ids)]) {
      const lg = paarLgMap.get(id);
      if (!lg) {
        uebersprungen += 1;
        continue;
      }
      assertLerngruppeBearbeitbar(ctx, lg);

      const prevPid = lg.vorgaenger_id ? vorgPersonByLgId.get(lg.vorgaenger_id) : undefined;
      if (!prevPid) {
        uebersprungen += 1;
        hinweise.push(`${lg.bezeichnung}: kein Vorgänger gefunden.`);
        continue;
      }
      const p = personById.get(prevPid);
      const stdZr = standardZeitraumFuerLerngruppe(lg, paar);
      if (
        !p ||
        (p.abgang_voraussichtlich &&
          p.abgang_sicherheit !== "rechnerisch" &&
          p.abgang_voraussichtlich < stdZr.gilt_ab)
      ) {
        uebersprungen += 1;
        hinweise.push(`${lg.bezeichnung}: bisherige Lehrkraft (${p?.kuerzel ?? prevPid}) ist im Planjahr ausgeschieden.`);
        continue;
      }

      altSnapshot[lg.lerngruppe_id] = ladeEbene(conn, lg.lerngruppe_id, HAUPT_VORBELEGUNG);
      loescheEbene(conn, lg.lerngruppe_id, HAUPT_VORBELEGUNG);
      fuegeStandardZuteilungEin(ctx, lg, {
        person_id: prevPid,
        ebene: EBENE_VORBELEGUNG,
        bemerkung: "Kontinuität aus Vorjahr",
      });
      nachherAlle.push(...ladeEbene(conn, lg.lerngruppe_id, HAUPT_VORBELEGUNG));
      vorbelegt += 1;
    }

    let version = paar.plan.version ?? 1;
    if (vorbelegt > 0) {
      version = erhoehePaarVersion(conn, paar, stand);
      protokolliere(conn, {
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "zuteilung",
        datensatz_id: paar.plan.plan_id,
        aktion: "uv_vorbelegung",
        alt: altSnapshot,
        neu: {
          plan_id: paar.plan.plan_id,
          vorbelegt,
          undo_scope: HAUPT_VORBELEGUNG,
          nachher_signatur: berechneEbenenSignatur(nachherAlle),
          rueckgaengig_gemacht: false,
        },
      });
    }

    return { vorbelegt, uebersprungen, hinweise, version };
  });
}

/** Optionaler Fachrahmen (Schritt 2, Tab „Fachrahmen (optional)“). */
export function speichereFachrahmen(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    person_id: string;
    fach_id: string;
    stufe: "alle" | "Sek I" | "Sek II";
    stunden_soll_ch: Centihours;
    toleranz_ch: Centihours;
    benutzer_kennung: string;
    erwartete_version?: number;
  },
): { version: number } {
  return inPlanung(conn, params.plan_id, ({ abzug, paar, jetzt, stand }) => {
    pruefePlanstandVersion(paar, params.erwartete_version);
    if (!abzug.personen.some((p) => p.person_id === params.person_id)) {
      throw new Fachfehler("Person nicht gefunden.", 404);
    }
    if (!abzug.faecher.some((f) => f.fach_id === params.fach_id)) {
      throw new Fachfehler("Fach nicht gefunden.", 404);
    }
    for (const pid of planungsPlanIds(paar)) {
      conn.db
        .insert(fachrahmen)
        .values({
          person_id: params.person_id,
          plan_id: pid,
          fach_id: params.fach_id,
          stufe: params.stufe,
          stunden_soll_ch: params.stunden_soll_ch,
          toleranz_ch: params.toleranz_ch,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .onConflictDoUpdate({
          target: [fachrahmen.person_id, fachrahmen.plan_id, fachrahmen.fach_id, fachrahmen.stufe],
          set: { stunden_soll_ch: params.stunden_soll_ch, toleranz_ch: params.toleranz_ch, stand },
        })
        .run();
    }
    const version = erhoehePaarVersion(conn, paar, stand);
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "fachrahmen",
      datensatz_id: `${paar.plan.plan_id}:${params.fach_id}:${params.person_id}`,
      aktion: "fachrahmen_gespeichert",
      neu: params,
    });
    return { version };
  });
}

export function entferneFachrahmen(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    person_id: string;
    fach_id: string;
    stufe: string;
    benutzer_kennung?: string;
    erwartete_version?: number;
  },
): { version: number } {
  return inPlanung(conn, params.plan_id, ({ paar, jetzt, stand }) => {
    pruefePlanstandVersion(paar, params.erwartete_version);
    const res = conn.db
      .delete(fachrahmen)
      .where(
        and(
          inArray(fachrahmen.plan_id, planungsPlanIds(paar)),
          eq(fachrahmen.person_id, params.person_id),
          eq(fachrahmen.fach_id, params.fach_id),
          eq(fachrahmen.stufe, params.stufe),
        ),
      )
      .run();
    if (res.changes === 0) {
      return { version: paar.plan.version ?? 1 };
    }
    const version = erhoehePaarVersion(conn, paar, stand);
    // P2-17: Entfernen des Fachrahmens sauber im Änderungsprotokoll festhalten
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung ?? "schulleitung",
      tabelle: "fachrahmen",
      datensatz_id: `${paar.plan.plan_id}:${params.fach_id}:${params.person_id}`,
      aktion: "fachrahmen_entfernt",
      alt: params,
    });
    return { version };
  });
}

/** Schreibt den Fachschaftsstatus auf alle Pläne des Jahrespaars im Status „Planung“ (R1). */
function schreibeFachschaftsstatus(
  { conn, paar, stand }: UvSchreibKontext,
  fachId: string,
  status: UvFachStatusZeile["status"],
  quelleFormular: string | null | undefined,
): void {
  const werte = {
    status,
    eingereicht_am: status === "eingelesen" || status === "entschieden" ? stand : null,
    stand,
  };
  for (const pid of planungsPlanIds(paar)) {
    conn.db
      .insert(fachschaftsstatus)
      .values({
        plan_id: pid,
        fach_id: fachId,
        quelle_formular: quelleFormular ?? null,
        erfasst_quelle: "Schulleitung",
        ...werte,
      })
      .onConflictDoUpdate({
        target: [fachschaftsstatus.plan_id, fachschaftsstatus.fach_id],
        set: { ...werte, ...(quelleFormular !== undefined ? { quelle_formular: quelleFormular } : {}) },
      })
      .run();
  }
}
/** Schritt 3 & 6: Fachschaftsstatus setzen (inkl. Fach abschließen / wieder öffnen). */
export function setzeFachschaftsstatus(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    fach_id: string;
    status: UvFachStatusZeile["status"];
    quelle_formular?: string | null;
    benutzer_kennung: string;
  },
): { version: number } {
  return inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    if (!abzug.faecher.some((f) => f.fach_id === params.fach_id)) {
      throw new Fachfehler(`Fach nicht gefunden: ${params.fach_id}`, 404);
    }
    const altStatus = (abzug.fachschaftsstatus ?? []).find(
      (fs) => fs.plan_id === paar.plan.plan_id && fs.fach_id === params.fach_id,
    )?.status;
    schreibeFachschaftsstatus(ctx, params.fach_id, params.status, params.quelle_formular);
    // P1-3: Wechsel auf/von „entschieden“ erhöht die Planstand-Version (so greift auch R1 bei offenen Varianten)
    let version = paar.plan.version ?? 1;
    if (params.status === "entschieden" || altStatus === "entschieden") {
      version = erhoehePaarVersion(conn, paar, stand);
    }
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "fachschaftsstatus",
      datensatz_id: `${paar.plan.plan_id}:${params.fach_id}`,
      aktion: "fachschaftsstatus_geaendert",
      alt: altStatus ? { status: altStatus } : null,
      neu: { status: params.status, quelle_formular: params.quelle_formular ?? null },
    });
    return { version };
  });
}

const konfliktStatusBedingung = (planId: string, konfliktKey: string) =>
  and(eq(uv_konflikt_status.plan_id, planId), eq(uv_konflikt_status.konflikt_key, konfliktKey));

/** Legt Status und Klärungsnotiz zu einem Konfliktschlüssel an oder aktualisiert sie. */
function schreibeKonfliktStatus(
  { conn, paar, jetzt }: UvSchreibKontext,
  schluessel: { konflikt_key: string; lerngruppe_id: string | null },
  eintrag: { status: KonfliktBearbeitungsStatus; notiz: string | null; benutzer_kennung: string },
): void {
  const werte = { ...eintrag, aktualisiert_am: jetzt };
  conn.db
    .insert(uv_konflikt_status)
    .values({ plan_id: paar.plan.plan_id, ...schluessel, ...werte })
    .onConflictDoUpdate({
      target: [uv_konflikt_status.plan_id, uv_konflikt_status.konflikt_key],
      set: werte,
    })
    .run();
}
/**
 * Schritt 4: Idempotente Übernahme von Fachschaftsvorschlägen (aus Erfassungsraster ODER Excel-Rücklauf).
 * Überschreibt NIEMALS eine bestehende `Entscheidung der Schulleitung` oder `Vorbelegung der Schulleitung`!
 */
export function uebernehmeFachschaftsVorschlaege(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    fach_id: string;
    quelle_formular: string;
    eintraege: Array<{
      lerngruppe_id: string;
      person_id: string | null;
      bemerkung?: string | null;
    }>;
    benutzer_kennung: string;
  },
): {
  neu_oder_geaendert: number;
  unveraendert: number;
  abweichung_von_vorbelegung: number;
  geschuetzte_entscheidungen: number;
  version: number;
} {
  return inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    assertFachNichtGesperrt(abzug, paar, params.fach_id);

    const paarLgMap = new Map(holeJahrespaarLerngruppen(abzug, paar).map((l) => [l.lerngruppe_id, l]));
    const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
    const personIds = new Set(abzug.personen.map((p) => p.person_id));

    const zaehler = {
      neu_oder_geaendert: 0,
      unveraendert: 0,
      abweichung_von_vorbelegung: 0,
      geschuetzte_entscheidungen: 0,
    };

    for (const item of params.eintraege) {
      const lg = paarLgMap.get(item.lerngruppe_id);
      if (!lg) throw new Fachfehler(`Lerngruppe nicht im Planungs-Jahrespaar: ${item.lerngruppe_id}`, 400);
      const aufg = aufgabeById.get(lg.aufgabe_id);
      if (!aufg || aufg.fach_id !== params.fach_id) {
        throw new Fachfehler(`Lerngruppe ${lg.bezeichnung} gehört nicht zum ausgewählten Fach.`, 400);
      }
      if (item.person_id && !personIds.has(item.person_id)) {
        throw new Fachfehler(`Unbekannte Person in Vorschlag für ${lg.bezeichnung}: ${item.person_id}`, 400);
      }

      const alleZ = ladeAlleEbenen(conn, lg.lerngruppe_id);
      const bestehendeVorb = alleZ.find((z) => imUmfang(z, HAUPT_VORBELEGUNG));
      const bestehendeVorsch = alleZ.find((z) => imUmfang(z, HAUPT_VORSCHLAG));

      if (alleZ.some((z) => imUmfang(z, HAUPT_ENTSCHEIDUNG))) zaehler.geschuetzte_entscheidungen += 1;
      const normBem = item.bemerkung?.trim() || null;
      if (
        bestehendeVorb &&
        ((item.person_id && item.person_id !== bestehendeVorb.person_id) || normBem !== null)
      ) {
        zaehler.abweichung_von_vorbelegung += 1;
      }

      // P1-13: Bemerkung ohne Kürzel darf den bestehenden Vorschlag nicht löschen und muss idempotent sein!
      if (!item.person_id && normBem !== null) {
        if (bestehendeVorsch) {
          if ((bestehendeVorsch.bemerkung ?? null) === normBem) {
            zaehler.unveraendert += 1;
            continue;
          }
          conn.db
            .update(zuteilung)
            .set({ bemerkung: normBem, stand })
            .where(
              and(
                eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
                eq(zuteilung.person_id, bestehendeVorsch.person_id),
                eq(zuteilung.ebene, EBENE_VORSCHLAG),
                eq(zuteilung.gilt_ab, bestehendeVorsch.gilt_ab),
              ),
            )
            .run();
          zaehler.neu_oder_geaendert += 1;
          continue;
        }
        // Kein bestehender Vorschlag: Hinweis als Klärungsnotiz in uv_konflikt_status sichern (idempotent)
        const hinweisKey = `UNBESETZTE_LERNGRUPPE|${lg.lerngruppe_id}|`;
        const exHinweis = conn.db
          .select()
          .from(uv_konflikt_status)
          .where(konfliktStatusBedingung(paar.plan.plan_id, hinweisKey))
          .all()[0];
        // N1: Bereits auf „geklaert_bleibt_so“ gestellte Klärungsnotizen (deren Pflicht-Begründung von der SL
        // überschrieben wurde) sowie identische Notizen beim erneuten Rücklauf NICHT wieder öffnen!
        if (exHinweis && (exHinweis.status === "geklaert_bleibt_so" || (exHinweis.notiz ?? null) === normBem)) {
          zaehler.unveraendert += 1;
          continue;
        }
        schreibeKonfliktStatus(
          ctx,
          { konflikt_key: hinweisKey, lerngruppe_id: lg.lerngruppe_id },
          { status: "in_klaerung", notiz: normBem, benutzer_kennung: params.benutzer_kennung },
        );
        zaehler.neu_oder_geaendert += 1;
        continue;
      }

      // Idempotenz-Prüfung: identische Person + Bemerkung -> 0 Änderungen!
      const gleich =
        (bestehendeVorsch?.person_id ?? null) === (item.person_id ?? null) &&
        (bestehendeVorsch?.bemerkung ?? null) === normBem;
      if (gleich) {
        zaehler.unveraendert += 1;
        continue;
      }

      loescheEbene(conn, lg.lerngruppe_id, HAUPT_VORSCHLAG);
      if (item.person_id) {
        fuegeStandardZuteilungEin(ctx, lg, {
          person_id: item.person_id,
          ebene: EBENE_VORSCHLAG,
          bemerkung: normBem,
          erfasst_quelle: params.quelle_formular,
        });
      }
      zaehler.neu_oder_geaendert += 1;
    }

    // R1: Status „eingelesen“ nur auf Pläne im Status „Planung“ schreiben!
    schreibeFachschaftsstatus(ctx, params.fach_id, "eingelesen", params.quelle_formular);

    let version = paar.plan.version ?? 1;
    if (zaehler.neu_oder_geaendert > 0) {
      version = erhoehePaarVersion(conn, paar, stand);
      protokolliere(conn, {
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "zuteilung",
        datensatz_id: `${paar.plan.plan_id}:${params.fach_id}`,
        aktion: "fachschaftsvorschlag_uebernommen",
        neu: { fach_id: params.fach_id, quelle_formular: params.quelle_formular, ...zaehler },
      });
    }

    return { ...zaehler, version };
  });
}

/**
 * Schritt 5: Speichert eine Schulleitungs-Entscheidung an einer Lerngruppe
 * (inkl. optional „ab Datum“ Split-Semantik, Doppelbesetzung, Kurzbegründung, „Zurück auf Vorschlag“ & Undo!).
 */
export function speichereUvEntscheidung(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    lerngruppe_id: string;
    aktion: "setzen" | "zurueck_auf_vorschlag" | "doppelbesetzung_setzen" | "doppelbesetzung_entfernen";
    person_id?: string | null;
    gilt_ab?: string;
    gilt_bis?: string;
    deputat_stunden_ch?: Centihours;
    bemerkung?: string | null;
    benutzer_kennung: string;
  },
): { ok: true; undo_log_id: string; version: number } {
  return inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    const lg = holeBearbeitbareLerngruppe(ctx, params.lerngruppe_id);
    const alleVorherZeilen = ladeAlleEbenen(conn, lg.lerngruppe_id);

    const istDoppelAktion =
      params.aktion === "doppelbesetzung_setzen" || params.aktion === "doppelbesetzung_entfernen";
    const undoScope = istDoppelAktion ? DOPPEL_ENTSCHEIDUNG : HAUPT_ENTSCHEIDUNG;
    const vorherScopeZeilen = alleVorherZeilen.filter((z) => imUmfang(z, undoScope));

    const stdZr = standardZeitraumFuerLerngruppe(lg, paar);
    const giltAb = params.gilt_ab ?? stdZr.gilt_ab;
    const giltBis = params.gilt_bis ?? stdZr.gilt_bis;
    const beruehrt = (z: ZuteilungRec) => z.gilt_ab <= giltBis && z.gilt_bis >= giltAb;
    const depCh = params.deputat_stunden_ch ?? lg.wochenstunden_ch;
    const bemerkung = params.bemerkung?.trim() || null;

    if (params.aktion === "zurueck_auf_vorschlag") {
      // P2-13: Nur Haupt-Entscheidung zurücknehmen, bewusst angelegte Doppelbesetzungen bleiben erhalten
      loescheEbene(conn, lg.lerngruppe_id, HAUPT_ENTSCHEIDUNG);
    } else if (params.aktion === "doppelbesetzung_entfernen") {
      if (!params.person_id) throw new Fachfehler("Person für Doppelbesetzung fehlt.", 400);
      loescheEbene(conn, lg.lerngruppe_id, DOPPEL_ENTSCHEIDUNG, params.person_id);
    } else if (params.aktion === "doppelbesetzung_setzen") {
      assertZeitraumImPaar(giltAb, giltBis, paar, lg);
      if (!params.person_id || !abzug.personen.some((p) => p.person_id === params.person_id)) {
        throw new Fachfehler("Gültige Person für Doppelbesetzung erforderlich.", 400);
      }
      // P1-5 & N3: Ablehnen, wenn die Person in diesem Zeitraum bereits Hauptbesetzung derselben Lerngruppe ist
      // (geprüft über ALLE effektiven Zeitscheiben des Jahrespaars, inkl. Partner-Halbjahr und aller Ebenen!)
      const effektiveHaupt = berechneEffektiveZeitscheiben(alleVorherZeilen, paar.paar_ab, paar.paar_bis, false);
      if (effektiveHaupt.some((z) => z.person_id === params.person_id && beruehrt(z))) {
        throw new Fachfehler(
          "Diese Person ist bereits als Hauptbesetzung dieser Lerngruppe eingetragen und kann nicht zugleich Doppelbesetzung sein.",
          409,
          "DOPPELBESETZUNG_GLEICHE_PERSON",
        );
      }
      assertDeputat(depCh, "Ungültige Stundenzahl für Doppelbesetzung.");

      // N5: Bestehende Doppelbesetzungs-Zeilen derselben Person im Zeitraum split-sicher zuschneiden,
      // damit niemals zwei überlappende Doppelbesetzungen derselben Person entstehen!
      schneideEntscheidungenAus(
        ctx,
        lg,
        DOPPEL_ENTSCHEIDUNG,
        vorherScopeZeilen.filter((z) => z.person_id === params.person_id),
        { ab: giltAb, bis: giltBis },
        params.person_id,
      );
      fuegeZuteilungEin(ctx, lg, {
        ...DOPPEL_ENTSCHEIDUNG,
        person_id: params.person_id,
        gilt_ab: giltAb,
        gilt_bis: giltBis,
        wochenstunden_ch: depCh,
        deputat_stunden_ch: depCh,
        bemerkung,
      });
    } else {
      // aktion === "setzen"
      assertZeitraumImPaar(giltAb, giltBis, paar, lg);
      if (params.person_id) assertPersonVorhanden(abzug, params.person_id);
      // P2-2: Prüfen, ob dieselbe Person ab giltAb bereits als Doppelbesetzung auf derselben Ebene eingetragen ist (verhindert rohe PK-Ausnahme)
      if (
        params.person_id &&
        alleVorherZeilen.some(
          (z) => imUmfang(z, DOPPEL_ENTSCHEIDUNG) && z.person_id === params.person_id && beruehrt(z),
        )
      ) {
        throw new Fachfehler(
          "Diese Person ist im gewählten Zeitraum bereits als Doppelbesetzung dieser Lerngruppe eingetragen – bitte zuerst die Doppelbesetzung entfernen.",
          409,
          "KONFLIKT_MIT_DOPPELBESETZUNG",
        );
      }
      assertDeputat(depCh, "Ungültige Deputatsstunden.");

      // Bestehende Haupt-Entscheidungen im Zielzeitraum split-sicher kürzen (erhält z. B. 1. HJ bei Wechsel ab 1.2.!)
      // Falls noch keine Entscheidung existiert, aber wir erst ab Mitte des Jahres wechseln (giltAb > stdZr.gilt_ab),
      // die bisher wirksame Vorbelegung/Vorschlag für den vorherigen Abschnitt als Entscheidung einfrieren!
      let basisSegmente = vorherScopeZeilen;
      if (basisSegmente.length === 0 && giltAb > stdZr.gilt_ab) {
        const vorb = alleVorherZeilen.filter((z) => imUmfang(z, HAUPT_VORBELEGUNG));
        basisSegmente = vorb.length > 0 ? vorb : alleVorherZeilen.filter((z) => imUmfang(z, HAUPT_VORSCHLAG));
      }
      schneideEntscheidungenAus(ctx, lg, HAUPT_ENTSCHEIDUNG, basisSegmente, { ab: giltAb, bis: giltBis });
      if (params.person_id) {
        fuegeZuteilungEin(ctx, lg, {
          ...HAUPT_ENTSCHEIDUNG,
          person_id: params.person_id,
          gilt_ab: giltAb,
          gilt_bis: giltBis,
          deputat_stunden_ch: depCh,
          bemerkung,
        });
      }
    }

    const nachherScopeZeilen = ladeEbene(conn, lg.lerngruppe_id, undoScope);

    const version = erhoehePaarVersion(conn, paar, stand);
    const logId = protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "zuteilung",
      datensatz_id: lg.lerngruppe_id,
      aktion: params.aktion === "zurueck_auf_vorschlag" ? "uv_zurueck_auf_vorschlag" : "uv_entscheidung",
      alt: { [lg.lerngruppe_id]: vorherScopeZeilen },
      neu: {
        plan_id: paar.plan.plan_id,
        lerngruppe_id: lg.lerngruppe_id,
        aktion: params.aktion,
        person_id: params.person_id ?? null,
        gilt_ab: giltAb,
        gilt_bis: giltBis,
        undo_scope: undoScope,
        nachher_signatur: berechneEbenenSignatur(nachherScopeZeilen),
        rueckgaengig_gemacht: false,
      },
    });

    return { ok: true, undo_log_id: logId, version };
  });
}

/** Schritt 5: Atomarer 1:1-Tausch der Hauptbesetzungen zweier Lerngruppen (inkl. Undo-Protokoll). */
export function tauscheLerngruppenZuteilung(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    lerngruppe_a_id: string;
    lerngruppe_b_id: string;
    bemerkung?: string | null;
    benutzer_kennung: string;
  },
): { ok: true; undo_log_id: string; version: number } {
  if (params.lerngruppe_a_id === params.lerngruppe_b_id) {
    throw new Fachfehler("Für einen 1:1-Tausch müssen zwei unterschiedliche Lerngruppen gewählt werden.", 400);
  }
  return inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    const paarLgMap = new Map(holeJahrespaarLerngruppen(abzug, paar).map((l) => [l.lerngruppe_id, l]));
    const lgA = paarLgMap.get(params.lerngruppe_a_id);
    const lgB = paarLgMap.get(params.lerngruppe_b_id);
    if (!lgA || !lgB) throw new Fachfehler("Mindestens eine Lerngruppe gehört nicht zum Planungs-Jahrespaar.", 404);

    for (const lg of [lgA, lgB]) assertLerngruppeBearbeitbar(ctx, lg);

    const wirksam = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id);
    const aktiveHaupt = (lg: LerngruppeRec) =>
      wirksam.find((w) => w.lerngruppe.lerngruppe_id === lg.lerngruppe_id && !w.zuteilung.doppelbesetzung);
    const wA = aktiveHaupt(lgA);
    const wB = aktiveHaupt(lgB);
    if (!wA || !wB) {
      throw new Fachfehler("Beide Lerngruppen benötigen für den 1:1-Tausch eine aktive Hauptbesetzung.", 400);
    }
    if (wA.zuteilung.person_id === wB.zuteilung.person_id) {
      throw new Fachfehler("Beide Lerngruppen sind bereits derselben Person zugeteilt.", 400);
    }

    const altA = ladeEbene(conn, lgA.lerngruppe_id, HAUPT_ENTSCHEIDUNG);
    const altB = ladeEbene(conn, lgB.lerngruppe_id, HAUPT_ENTSCHEIDUNG);

    // R4 & P1-6: 1:1-Tausch wirkt IMMER gezielt auf das aktive Halbjahr (paar.plan.gilt_ab..gilt_bis),
    // friert ggf. den nicht getauschten Jahresabschnitt aus Vorbelegung/Vorschlag ein und erhält Teilung, Deputat & Bemerkung!
    const setNeu = (lg: LerngruppeRec, aktZ: ZuteilungRec, neuPersonId: string, altEnts: ZuteilungZeile[]) => {
      const stdZr = standardZeitraumFuerLerngruppe(lg, paar);
      const cutAb = paar.plan.gilt_ab > stdZr.gilt_ab ? paar.plan.gilt_ab : stdZr.gilt_ab;
      const cutBis = paar.plan.gilt_bis < stdZr.gilt_bis ? paar.plan.gilt_bis : stdZr.gilt_bis;
      assertZeitraumImPaar(cutAb, cutBis, paar, lg);

      // Falls für diese Lerngruppe im anderen Halbjahr noch keine SL-Entscheidung vorlag (nur Vorbelegung/Vorschlag),
      // die bisher wirksamen Zeitscheiben außerhalb des getauschten Halbjahrs als Basis erhalten!
      const alleLgZuts = ladeAlleEbenen(conn, lg.lerngruppe_id);
      const effektiveBasis = berechneEffektiveZeitscheiben(alleLgZuts, stdZr.gilt_ab, stdZr.gilt_bis, false);
      const basisFuerSchnitt =
        altEnts.length > 0 &&
        effektiveBasis.every((eb) =>
          altEnts.some((ae) => ae.gilt_ab <= eb.gilt_ab && ae.gilt_bis >= eb.gilt_bis),
        )
          ? altEnts
          : effektiveBasis;

      // P2-2: Prüfen, ob neuPersonId im Tauschzeitraum bereits Doppelbesetzung ist
      const doppelKonflikt = alleLgZuts.some(
        (d) =>
          imUmfang(d, DOPPEL_ENTSCHEIDUNG) &&
          d.person_id === neuPersonId &&
          d.gilt_ab <= cutBis &&
          d.gilt_bis >= cutAb,
      );
      if (doppelKonflikt) {
        throw new Fachfehler(
          `Tausch nicht möglich: Zielperson ist in ${lg.bezeichnung} bereits als Doppelbesetzung eingetragen.`,
          409,
          "KONFLIKT_MIT_DOPPELBESETZUNG",
        );
      }

      schneideEntscheidungenAus(ctx, lg, HAUPT_ENTSCHEIDUNG, basisFuerSchnitt, { ab: cutAb, bis: cutBis });
      fuegeZuteilungEin(ctx, lg, {
        ...HAUPT_ENTSCHEIDUNG,
        person_id: neuPersonId,
        gilt_ab: cutAb,
        gilt_bis: cutBis,
        deputat_stunden_ch: aktZ.deputat_stunden_ch,
        bemerkung: params.bemerkung?.trim() || aktZ.bemerkung || "1:1-Tausch im UV-Abgleich",
      });
    };

    setNeu(lgA, wA.zuteilung, wB.zuteilung.person_id, altA);
    setNeu(lgB, wB.zuteilung, wA.zuteilung.person_id, altB);

    const nachherAlle = [lgA, lgB].flatMap((lg) => ladeEbene(conn, lg.lerngruppe_id, HAUPT_ENTSCHEIDUNG));

    const version = erhoehePaarVersion(conn, paar, stand);
    const logId = protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "zuteilung",
      datensatz_id: `${lgA.lerngruppe_id}<->${lgB.lerngruppe_id}`,
      aktion: "uv_tausch",
      alt: { [lgA.lerngruppe_id]: altA, [lgB.lerngruppe_id]: altB },
      neu: {
        plan_id: paar.plan.plan_id,
        lerngruppe_a_id: lgA.lerngruppe_id,
        lerngruppe_b_id: lgB.lerngruppe_id,
        undo_scope: HAUPT_ENTSCHEIDUNG,
        nachher_signatur: berechneEbenenSignatur(nachherAlle),
        rueckgaengig_gemacht: false,
      },
    });

    return { ok: true, undo_log_id: logId, version };
  });
}

interface UndoKandidat {
  log_id: string;
  aktion: string;
  datensatz_id: string;
  alt_wert_json: string;
  neu_wert_json: string;
}
/** Offene Undo-Kandidaten des Planungs-Paars (in SQL, ohne 30er-Limit, deterministisch per rowid DESC, P2-3). */
function findeOffeneUndoKandidaten(conn: FachwerkConnection, paar: JahrespaarInfo): UndoKandidat[] {
  const paarIds = planungsPlanIds(paar);
  const placeholders = paarIds.map(() => "?").join(", ");
  return conn.sqlite
    .prepare(
      `SELECT log_id, aktion, datensatz_id, alt_wert_json, neu_wert_json
       FROM aenderungsprotokoll
       WHERE aktion IN ('uv_entscheidung', 'uv_tausch', 'uv_vorbelegung', 'uv_zurueck_auf_vorschlag')
         AND alt_wert_json IS NOT NULL
         AND neu_wert_json IS NOT NULL
         AND json_extract(neu_wert_json, '$.rueckgaengig_gemacht') = 0
         AND json_extract(neu_wert_json, '$.plan_id') IN (${placeholders})
       ORDER BY rowid DESC
       LIMIT 50`,
    )
    .all(...paarIds) as UndoKandidat[];
}

/** Vorherige Zeilen je Lerngruppe, Metadaten und Umfang eines protokollierten UV-Schritts. */
function leseUndoKandidat(cand: UndoKandidat) {
  const snapshot = JSON.parse(cand.alt_wert_json) as Record<string, ZuteilungNeu[]>;
  const meta = JSON.parse(cand.neu_wert_json) as {
    undo_scope?: UndoScope;
    nachher_signatur?: string;
    aktion?: string;
    [k: string]: unknown;
  };
  const scope: UndoScope = meta.undo_scope ?? {
    ebene: cand.aktion === "uv_vorbelegung" ? EBENE_VORBELEGUNG : EBENE_ENTSCHEIDUNG,
    doppelbesetzung: meta.aktion === "doppelbesetzung_setzen" || meta.aktion === "doppelbesetzung_entfernen",
  };
  return { snapshot, meta, scope };
}

/** Grund, warum ein UV-Schritt nicht wiederherstellbar ist (Person oder Lerngruppe inzwischen gelöscht), sonst null. */
function undoHindernis(abzug: PlanAbzug, snapshot: Record<string, ZuteilungNeu[]>): string | null {
  const personIds = new Set(abzug.personen.map((p) => p.person_id));
  const lgIds = new Set(abzug.lerngruppen.map((l) => l.lerngruppe_id));
  if (!Object.values(snapshot).flat().every((z) => personIds.has(z.person_id))) return "person_geloescht";
  return Object.keys(snapshot).every((id) => lgIds.has(id)) ? null : "lerngruppe_geloescht";
}

/** Prüft, ob für das Planjahr eine tatsächlich anwendbare rückgängig machbare UV-Aktion vorliegt (R6). */
export function hatRueckgaengigeUvAktion(conn: FachwerkConnection, planId: string): boolean {
  const abzug = ladePlanAbzugAusDb(conn.db);
  const paar = ermittleJahrespaar(abzug, planId);
  if (!paar || !paar.ist_planung) return false;
  for (const cand of findeOffeneUndoKandidaten(conn, paar)) {
    try {
      const { snapshot, meta, scope } = leseUndoKandidat(cand);
      if (undoHindernis(abzug, snapshot)) continue;
      if (typeof meta.nachher_signatur === "string") {
        const aktZeilen = abzug.zuteilungen.filter(
          (z) => Object.prototype.hasOwnProperty.call(snapshot, z.lerngruppe_id) && imUmfang(z, scope),
        );
        if (berechneEbenenSignatur(aktZeilen) !== meta.nachher_signatur) continue;
      }
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

/** Schritt 5: Macht die letzte UV-Handlung im Planjahr atomar rückgängig (`Strg+Z`, P1-2, P2-2, P2-3, R6). */
export function macheLetzteUvAktionRueckgaengig(
  conn: FachwerkConnection,
  params: { plan_id: string; benutzer_kennung: string },
): { rueckgaengig_log_id: string; aktion: string; wiederhergestellte_lerngruppen: number; version: number } {
  // R6: Ergebnis-Union innerhalb der Transaktion, damit das Markieren verwaister/konfliktbehafteter
  // Top-Einträge dauerhaft committet wird (kein Rollback in eine endlose 409-Sackgasse!)
  const ergebnis = inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar, jetzt, stand } = ctx;
    const kandidaten = findeOffeneUndoKandidaten(conn, paar);
    if (kandidaten.length === 0) {
      return {
        ok: false as const,
        status: 404,
        code: "UNDO_LEER",
        message: "Keine rückgängig machbare UV-Handlung in diesem Planjahr vorhanden.",
      };
    }

    const schreibeMeta = (cand: UndoKandidat, werte: Record<string, unknown>) => {
      conn.db
        .update(aenderungsprotokoll)
        .set({ neu_wert_json: JSON.stringify({ ...JSON.parse(cand.neu_wert_json), ...werte }) })
        .where(eq(aenderungsprotokoll.log_id, cand.log_id))
        .run();
    };
    const markiereUebersprungen = (cand: UndoKandidat, grund: string) =>
      schreibeMeta(cand, { rueckgaengig_gemacht: true, uebersprungen_grund: grund });
    let gewaehlt: UndoKandidat | null = null;
    for (const cand of kandidaten) {
      const hindernis = undoHindernis(abzug, leseUndoKandidat(cand).snapshot);
      if (hindernis) {
        markiereUebersprungen(cand, hindernis);
        continue;
      }
      gewaehlt = cand;
      break;
    }

    if (!gewaehlt) {
      return {
        ok: false as const,
        status: 409,
        code: "UNDO_PERSON_GELOESCHT",
        message:
          "Die letzte UV-Handlung bezieht sich auf eine gelöschte Person oder Lerngruppe und wurde als nicht wiederherstellbar übersprungen.",
      };
    }

    const { snapshot, meta, scope } = leseUndoKandidat(gewaehlt);
    const lgIds = Object.keys(snapshot);
    const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));

    for (const lgId of lgIds) {
      const lg = lgById.get(lgId)!;
      assertLerngruppeBearbeitbar(ctx, lg);
      for (const z of snapshot[lgId] ?? []) {
        if (imUmfang(z, scope)) assertZeitraumImPaar(z.gilt_ab, z.gilt_bis, paar, lg);
      }
    }

    // P1-2 & R6: Prüfen, ob sich die betroffene Ebene seit der Handlung anderweitig verändert hat (z. B. Delta-Variante).
    // Falls ja: Eintrag dauerhaft als übersprungen markieren und committen, dann 409 werfen -> ältere Aktionen bleiben erreichbar!
    if (typeof meta.nachher_signatur === "string") {
      const aktuellScopeZeilen = lgIds.flatMap((lgId) => ladeEbene(conn, lgId, scope));
      if (berechneEbenenSignatur(aktuellScopeZeilen) !== meta.nachher_signatur) {
        markiereUebersprungen(gewaehlt, "undo_konflikt");
        return {
          ok: false as const,
          status: 409,
          code: "UNDO_KONFLIKT",
          message:
            "Rückgängigmachen übersprungen: Die betroffene Ebene wurde zwischenzeitlich anderweitig verändert (z. B. durch eine Varianten-Übernahme). Ein weiteres Strg+Z greift auf ältere Handlungen zu.",
        };
      }
    }

    for (const [lgId, altZeilen] of Object.entries(snapshot)) {
      loescheEbene(conn, lgId, scope);
      for (const z of altZeilen) {
        if (imUmfang(z, scope)) conn.db.insert(zuteilung).values(z).run();
      }
    }

    schreibeMeta(gewaehlt, { rueckgaengig_gemacht: true, rueckgaengig_am: jetzt });

    const version = erhoehePaarVersion(conn, paar, stand);
    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "zuteilung",
      datensatz_id: gewaehlt.datensatz_id,
      aktion: "uv_rueckgaengig",
      neu: { ursprung_log_id: gewaehlt.log_id, lerngruppen: lgIds.length },
    });

    return {
      ok: true as const,
      wert: {
        rueckgaengig_log_id: gewaehlt.log_id,
        aktion: gewaehlt.aktion,
        wiederhergestellte_lerngruppen: lgIds.length,
        version,
      },
    };
  });

  if (!ergebnis.ok) {
    throw new Fachfehler(ergebnis.message, ergebnis.status, ergebnis.code);
  }
  return ergebnis.wert;
}

const GUELTIGE_KONFLIKT_PRAEFIXE = [
  "PERSON_ABWESEND|",
  "FACHFREMD|",
  "LEHRKRAFTWECHSEL_FORTFUEHRUNG|",
  "UNBESETZTE_LERNGRUPPE|",
  "UNMOEGLICHER_ZEITSCHNITT|",
  "VORSCHLAG_WEICHT_VON_VORBELEGUNG_AB|",
  "SALDO_BLOCKER|",
  "SALDO_TOLERANZ|",
  "SALDO_UNTERDECKUNG|",
  "VORBEREITUNGSDIENST_LIMIT|",
  "VIELE_KORREKTURGRUPPEN|",
  "DOPPELTE_SCHIENE|",
  "FACHRAHMEN_ABWEICHUNG|",
  "KLASSENLEITUNG_OHNE_UNTERRICHT|",
];

/** Schritt 5: Speichert Status & kurze Klärungsnotiz an einem offenen Punkt (nie an der Person). */
export function speichereKonfliktStatus(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    konflikt_key: string;
    lerngruppe_id?: string | null;
    status: KonfliktBearbeitungsStatus;
    notiz?: string | null;
    benutzer_kennung: string;
  },
): void {
  inPlanung(conn, params.plan_id, (ctx) => {
    const { abzug, paar } = ctx;
    // P2-8: konflikt_key-Format, Zeichen-Whitelist und Lerngruppen-Zugehörigkeit zum aktiven Planungs-Jahrespaar prüfen
    const cleanKey = params.konflikt_key.trim();
    if (
      cleanKey.length === 0 ||
      cleanKey.length > 180 ||
      !/^[A-Za-z0-9_|.:/-]+$/.test(cleanKey) ||
      !GUELTIGE_KONFLIKT_PRAEFIXE.some((p) => cleanKey.startsWith(p))
    ) {
      throw new Fachfehler("Ungültiger Konfliktschlüssel.", 400);
    }
    if (params.lerngruppe_id) {
      const paarLgs = holeJahrespaarLerngruppen(abzug, paar);
      if (!paarLgs.some((l) => l.lerngruppe_id === params.lerngruppe_id)) {
        throw new Fachfehler("Lerngruppe gehört nicht zu diesem Planungs-Jahrespaar.", 400);
      }
    }
    const cleanNotiz = params.notiz?.trim() || null;
    if (params.status === "geklaert_bleibt_so" && !cleanNotiz) {
      throw new Fachfehler("Für „geklärt, bleibt so“ bitte eine kurze Begründung angeben (z. B. Ausgleich im 2. HJ).", 400);
    }

    if (params.status === "offen" && !cleanNotiz) {
      conn.db
        .delete(uv_konflikt_status)
        .where(konfliktStatusBedingung(paar.plan.plan_id, cleanKey))
        .run();
      return;
    }

    schreibeKonfliktStatus(
      ctx,
      { konflikt_key: cleanKey, lerngruppe_id: params.lerngruppe_id ?? null },
      { status: params.status, notiz: cleanNotiz, benutzer_kennung: params.benutzer_kennung },
    );
  });
}
