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
import { berechneAnrechnungJePersonMap, istFormaleQualifikation } from "./stufe3-helfer.ts";
import {
  addDaysIso,
  Fachfehler,
  istGueltigesIsoDatum,
  istGueltigesSchuljahr,
  kanonischerJahrgang,
} from "./validierung.ts";
import type {
  LerngruppeRec,
  PlanAbzug,
  PlanstandRec,
  QualifikationsRang,
  UvKonflikt,
  ZuteilungRec,
} from "./types.ts";

// ---------------------------------------------------------------------------
// Hilfsfunktionen: Jahrespaar, Ebenen, Zeitraum-Split, Korrekturgruppen
// ---------------------------------------------------------------------------

export const EBENE_VORSCHLAG = "Vorschlag der Fachschaft";
export const EBENE_VORBELEGUNG = "Vorbelegung der Schulleitung";
export const EBENE_ENTSCHEIDUNG = "Entscheidung der Schulleitung";

const SCHRIFTLICHE_HAUPTFAECHER = new Set(["D", "M", "E", "F", "F6", "L", "L6", "S", "S0", "S8"]);

export function istKlassenverbandKursart(kursart: string): boolean {
  const k = kursart.trim().toLowerCase();
  return k === "klassenverband" || k === "puk" || k === "klassenunterricht";
}

export function ebenePrio(ebene: string): number {
  if (ebene === EBENE_ENTSCHEIDUNG) return 3;
  if (ebene === EBENE_VORBELEGUNG) return 2;
  return 1;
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
  const hj1 = plan.halbjahr.endsWith("-1")
    ? plan
    : partner?.halbjahr.endsWith("-1")
      ? partner
      : null;
  const hj2 = plan.halbjahr.endsWith("-2")
    ? plan
    : partner?.halbjahr.endsWith("-2")
      ? partner
      : null;
  const paarAb = partner && partner.gilt_ab < plan.gilt_ab ? partner.gilt_ab : plan.gilt_ab;
  const paarBis = partner && partner.gilt_bis > plan.gilt_bis ? partner.gilt_bis : plan.gilt_bis;
  const schuljahr = plan.halbjahr.replace(/-[12]$/, "");
  return {
    plan,
    partner,
    hj1,
    hj2,
    paar_ab: paarAb,
    paar_bis: paarBis,
    schuljahr,
    ist_planung: plan.art === "Planung",
  };
}

export function holeJahrespaarLerngruppen(abzug: PlanAbzug, paar: JahrespaarInfo): LerngruppeRec[] {
  // P0-1 & P1-1: Gekoppeltes Jahrespaar nur, solange beide Pläne gemeinsam in Planung sind.
  const koppelMitPartner =
    paar.partner !== null && paar.plan.art === "Planung" && paar.partner.art === "Planung";
  return abzug.lerngruppen.filter(
    (l) => l.plan_id === paar.plan.plan_id || (koppelMitPartner && l.plan_id === paar.partner!.plan_id),
  );
}

export function giltLerngruppeImPlan(lg: LerngruppeRec, plan: PlanstandRec): boolean {
  if (plan.halbjahr.endsWith("-1")) return lg.gilt_in === "beide" || lg.gilt_in === "nur 1. HJ";
  if (plan.halbjahr.endsWith("-2")) return lg.gilt_in === "beide" || lg.gilt_in === "nur 2. HJ";
  return true;
}

export function standardZeitraumFuerLerngruppe(
  lg: LerngruppeRec,
  paar: JahrespaarInfo,
): { gilt_ab: string; gilt_bis: string } {
  // P1-1: Wenn der Partner-Plan bereits gültig ist, bleibt der Standardzeitraum strikt im Planungs-Halbjahr.
  if (paar.partner && paar.partner.art !== "Planung") {
    return { gilt_ab: paar.plan.gilt_ab, gilt_bis: paar.plan.gilt_bis };
  }
  if (lg.gilt_in === "nur 1. HJ" && paar.hj1) {
    return { gilt_ab: paar.hj1.gilt_ab, gilt_bis: paar.hj1.gilt_bis };
  }
  if (lg.gilt_in === "nur 2. HJ" && paar.hj2) {
    return { gilt_ab: paar.hj2.gilt_ab, gilt_bis: paar.hj2.gilt_bis };
  }
  return { gilt_ab: paar.paar_ab, gilt_bis: paar.paar_bis };
}

function schneideIntervallAus(
  z: ZuteilungRec,
  cutAb: string,
  cutBis: string,
): ZuteilungRec[] {
  if (z.gilt_bis < cutAb || z.gilt_ab > cutBis) return [z];
  const rest: ZuteilungRec[] = [];
  if (z.gilt_ab < cutAb) rest.push({ ...z, gilt_bis: addDaysIso(cutAb, -1) });
  if (z.gilt_bis > cutBis) rest.push({ ...z, gilt_ab: addDaysIso(cutBis, 1) });
  return rest;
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

function sortJahrgang(a: string, b: string): number {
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
  saldenHj1: Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>;
  saldenHj2: Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>;
  saldenAktiv: Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>;
  korrekturgruppenByPerson: Map<string, { gesamt: number; oberstufe: number }>;
} {
  const toleranz = optionen?.saldoToleranzCh ?? abzug.schule_einstellung?.saldo_toleranz_ch ?? 100;
  const blocker = optionen?.saldoBlockerCh ?? abzug.schule_einstellung?.saldo_blocker_ch ?? 300;
  const paar = ermittleJahrespaar(abzug, zielPlanId);

  const saldenHj1 = new Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>();
  const saldenHj2 = new Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>();
  const korrekturgruppenByPerson = new Map<string, { gesamt: number; oberstufe: number }>();

  if (!paar) {
    return {
      konflikte: [],
      saldenHj1,
      saldenHj2,
      saldenAktiv: new Map(),
      korrekturgruppenByPerson,
    };
  }

  const alleZuteilungen = optionen?.zuteilungenOverride ?? abzug.zuteilungen;
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));

  const calcSalden = (pId: string) => {
    const sollMap = berechneUnterrichtssollMap(abzug, pId);
    const wirksam = ermittleWirksameZuteilungen(abzug, pId, alleZuteilungen);
    const istMap = new Map<string, Centihours>();
    for (const w of wirksam) {
      istMap.set(w.zuteilung.person_id, (istMap.get(w.zuteilung.person_id) ?? 0) + w.zuteilung.deputat_stunden_ch);
    }
    const map = new Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>();
    for (const [pid, s] of sollMap.entries()) {
      const ist = istMap.get(pid) ?? 0;
      map.set(pid, { soll_ch: s.soll_ch, ist_ch: ist, saldo_ch: ist - s.soll_ch });
    }
    return map;
  };

  if (paar.hj1) {
    for (const [k, v] of calcSalden(paar.hj1.plan_id).entries()) saldenHj1.set(k, v);
  }
  if (paar.hj2) {
    for (const [k, v] of calcSalden(paar.hj2.plan_id).entries()) saldenHj2.set(k, v);
  }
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

  const plan = paar.plan;
  const relevanteLgs = holeJahrespaarLerngruppen(abzug, paar).filter((l) => giltLerngruppeImPlan(l, plan));
  const wirksam = ermittleWirksameZuteilungen(abzug, plan.plan_id, alleZuteilungen);
  const kapByPerson = new Map<string, (typeof abzug.kapazitaeten)[number]>();
  for (const k of abzug.kapazitaeten
    .filter((x) => x.plan_id === plan.plan_id)
    .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab))) {
    if (!kapByPerson.has(k.person_id)) kapByPerson.set(k.person_id, k);
  }

  // Zuteilungen je Lerngruppe (im Halbjahr aktiv) für Ebenen- und Zeitschnitt-Prüfungen
  const zutByLg = new Map<string, ZuteilungRec[]>();
  for (const z of alleZuteilungen) {
    if (z.gilt_ab <= plan.gilt_bis && z.gilt_bis >= plan.gilt_ab) {
      const list = zutByLg.get(z.lerngruppe_id) ?? [];
      list.push(z);
      zutByLg.set(z.lerngruppe_id, list);
    }
  }

  const hauptBesetzteLgs = new Set<string>();
  const klassenUnterrichtByPerson = new Map<string, Set<string>>();
  const schienenByPerson = new Map<string, Map<string, LerngruppeRec[]>>();
  const selbststaendigeStdByPerson = new Map<string, Centihours>();

  // Vorjahr-Wirksame für Vorgänger-Vergleich vorbereiten
  const vorgaengerPlanIds = new Set<string>();
  for (const lg of relevanteLgs) {
    if (lg.vorgaenger_id) {
      const vLg = lgById.get(lg.vorgaenger_id);
      if (vLg) vorgaengerPlanIds.add(vLg.plan_id);
    }
  }
  const vorgaengerPersonByLgId = new Map<string, string>();
  for (const vpId of vorgaengerPlanIds) {
    for (const w of ermittleWirksameZuteilungen(abzug, vpId)) {
      if (!w.zuteilung.doppelbesetzung && !vorgaengerPersonByLgId.has(w.lerngruppe.lerngruppe_id)) {
        vorgaengerPersonByLgId.set(w.lerngruppe.lerngruppe_id, w.zuteilung.person_id);
      }
    }
  }

  for (const w of wirksam) {
    const lg = w.lerngruppe;
    const z = w.zuteilung;
    const aufg = w.aufgabe;
    const f = aufg.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const p = personById.get(z.person_id);
    const kap = kapByPerson.get(z.person_id);

    if (!z.doppelbesetzung) {
      hauptBesetzteLgs.add(lg.lerngruppe_id);
      selbststaendigeStdByPerson.set(
        z.person_id,
        (selbststaendigeStdByPerson.get(z.person_id) ?? 0) + z.deputat_stunden_ch,
      );
    }

    // Klassen-Tracking für Klassenleitung ohne Unterricht
    const klName = (lg.klassen_kuerzel || (istKlassenverbandKursart(lg.kursart) ? lg.bezeichnung : "")).trim();
    if (klName) {
      const set = klassenUnterrichtByPerson.get(z.person_id) ?? new Set<string>();
      set.add(klName.toUpperCase());
      klassenUnterrichtByPerson.set(z.person_id, set);
    }

    // Schienen-Tracking
    if (lg.schiene && lg.schiene.trim().length > 0 && !z.doppelbesetzung) {
      const schKey = lg.schiene.trim();
      const pMap = schienenByPerson.get(z.person_id) ?? new Map<string, LerngruppeRec[]>();
      const list = pMap.get(schKey) ?? [];
      list.push(lg);
      pMap.set(schKey, list);
      schienenByPerson.set(z.person_id, pMap);
    }

    // Korrekturgruppen-Tracking
    if (!z.doppelbesetzung) {
      const jgK = kanonischerJahrgang(lg.jahrgang);
      const istSek2 = aufg.stufe === "Sek II" || jgK === "EF" || jgK === "Q1" || jgK === "Q2";
      const istSchriftlich = f ? SCHRIFTLICHE_HAUPTFAECHER.has(f.kuerzel.toUpperCase()) : false;
      if (istSek2 || istSchriftlich) {
        const cur = korrekturgruppenByPerson.get(z.person_id) ?? { gesamt: 0, oberstufe: 0 };
        cur.gesamt += 1;
        if (istSek2) cur.oberstufe += 1;
        korrekturgruppenByPerson.set(z.person_id, cur);
      }
    }

    // 🔴 Blocker: Abwesenheit / Ausscheiden
    if (p?.abgang_voraussichtlich && p.abgang_voraussichtlich < plan.gilt_ab) {
      pushKonflikt({
        konflikt_key: `PERSON_ABWESEND|${lg.lerngruppe_id}|${p.person_id}`,
        stufe: "blocker",
        code: "PERSON_ABWESEND",
        person_id: p.person_id,
        person_kuerzel: p.kuerzel,
        lerngruppe_id: lg.lerngruppe_id,
        lerngruppe_bezeichnung: lg.bezeichnung,
        fach_id: f?.fach_id ?? null,
        fach_kuerzel: f?.kuerzel ?? null,
        text: `${p.kuerzel} ist im Zeitraum bereits ausgeschieden (${p.abgang_voraussichtlich}) – eingesetzt in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}).`,
      });
    } else if (
      p?.abgang_voraussichtlich &&
      p.abgang_voraussichtlich <= plan.gilt_bis &&
      z.gilt_bis > p.abgang_voraussichtlich
    ) {
      pushKonflikt({
        konflikt_key: `PERSON_ABWESEND|${lg.lerngruppe_id}|${p.person_id}`,
        stufe: "blocker",
        code: "PERSON_ABWESEND",
        person_id: p.person_id,
        person_kuerzel: p.kuerzel,
        lerngruppe_id: lg.lerngruppe_id,
        lerngruppe_bezeichnung: lg.bezeichnung,
        fach_id: f?.fach_id ?? null,
        fach_kuerzel: f?.kuerzel ?? null,
        text: `${p.kuerzel} scheidet im laufenden Halbjahr aus (${p.abgang_voraussichtlich}) – Anschlusszuteilung in ${lg.bezeichnung} fehlt.`,
      });
    } else if (kap && kap.umfang_ch > 0 && kap.abwesenheit_ch >= kap.umfang_ch) {
      pushKonflikt({
        konflikt_key: `PERSON_ABWESEND|${lg.lerngruppe_id}|${z.person_id}`,
        stufe: "blocker",
        code: "PERSON_ABWESEND",
        person_id: z.person_id,
        person_kuerzel: p?.kuerzel ?? z.person_id,
        lerngruppe_id: lg.lerngruppe_id,
        lerngruppe_bezeichnung: lg.bezeichnung,
        fach_id: f?.fach_id ?? null,
        fach_kuerzel: f?.kuerzel ?? null,
        text: `${p?.kuerzel ?? z.person_id} ist im Halbjahr vollständig abwesend (${lg.bezeichnung}).`,
      });
    }

    // 🟠 Bewusst zu entscheiden: Fachfremd
    if (!z.doppelbesetzung) {
      const rang = pruefeUnterrichtsQualifikation(abzug, z.person_id, aufg.fach_id, aufg.stufe);
      if (rang === "fachfremd") {
        pushKonflikt({
          konflikt_key: `FACHFREMD|${lg.lerngruppe_id}|${z.person_id}`,
          stufe: "entscheiden",
          code: "FACHFREMD",
          person_id: z.person_id,
          person_kuerzel: p?.kuerzel ?? z.person_id,
          lerngruppe_id: lg.lerngruppe_id,
          lerngruppe_bezeichnung: lg.bezeichnung,
          fach_id: f?.fach_id ?? null,
          fach_kuerzel: f?.kuerzel ?? null,
          text: `${p?.kuerzel ?? z.person_id} ohne Lehrbefähigung in ${aufg.bezeichnung} (${lg.bezeichnung}, ${(z.deputat_stunden_ch / 100).toFixed(1)} Std.).`,
        });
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
          pushKonflikt({
            konflikt_key: `LEHRKRAFTWECHSEL_FORTFUEHRUNG|${lg.lerngruppe_id}|${z.person_id}`,
            stufe: "hinweis",
            code: "LEHRKRAFTWECHSEL_FORTFUEHRUNG",
            person_id: z.person_id,
            person_kuerzel: p?.kuerzel ?? z.person_id,
            lerngruppe_id: lg.lerngruppe_id,
            lerngruppe_bezeichnung: lg.bezeichnung,
            fach_id: f?.fach_id ?? null,
            fach_kuerzel: f?.kuerzel ?? null,
            text: `${istQ2 ? "Q1 → Q2 Wechsel" : "Lehrkraftwechsel"} in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}): bisher ${prevP.kuerzel}, neu ${p?.kuerzel ?? z.person_id}.`,
          });
        }
      }
    }
  }

  // Lerngruppen-Prüfungen: Unbesetzt, Zeitschnitt-Überlappung, Abweichung Vorschlag vs. Vorbelegung
  for (const lg of relevanteLgs) {
    const aufg = aufgabeById.get(lg.aufgabe_id);
    const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const zuts = zutByLg.get(lg.lerngruppe_id) ?? [];

    // 🔴 Unbesetzte Lerngruppe
    if (lg.wochenstunden_ch > 0 && lg.kooperation !== "Kurs an Partnerschule" && !hauptBesetzteLgs.has(lg.lerngruppe_id)) {
      pushKonflikt({
        konflikt_key: `UNBESETZTE_LERNGRUPPE|${lg.lerngruppe_id}|`,
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        lerngruppe_id: lg.lerngruppe_id,
        lerngruppe_bezeichnung: lg.bezeichnung,
        fach_id: f?.fach_id ?? null,
        fach_kuerzel: f?.kuerzel ?? null,
        text: `Lerngruppe ${lg.bezeichnung} (${f?.kuerzel ?? aufg?.bezeichnung ?? lg.aufgabe_id}, Jg. ${lg.jahrgang}, ${(lg.wochenstunden_ch / 100).toFixed(1)} Std.) ist unbesetzt.`,
      });
    }

    // 🔴 Unmöglicher Zeitschnitt (überlappende Hauptbesetzungen auf derselben Ebene)
    const hauptByEbene = new Map<string, ZuteilungRec[]>();
    for (const z of zuts) {
      if (z.doppelbesetzung) continue;
      if (z.gilt_ab > z.gilt_bis) {
        pushKonflikt({
          konflikt_key: `UNMOEGLICHER_ZEITSCHNITT|${lg.lerngruppe_id}|`,
          stufe: "blocker",
          code: "UNMOEGLICHER_ZEITSCHNITT",
          lerngruppe_id: lg.lerngruppe_id,
          lerngruppe_bezeichnung: lg.bezeichnung,
          fach_id: f?.fach_id ?? null,
          fach_kuerzel: f?.kuerzel ?? null,
          text: `Unmöglicher Zeitschnitt in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}): ${z.gilt_ab} > ${z.gilt_bis}.`,
        });
      }
      const list = hauptByEbene.get(z.ebene) ?? [];
      list.push(z);
      hauptByEbene.set(z.ebene, list);
    }
    for (const [eb, list] of hauptByEbene.entries()) {
      const sorted = [...list].sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab));
      for (let i = 0; i < sorted.length - 1; i++) {
        const a = sorted[i]!;
        const b = sorted[i + 1]!;
        if (a.gilt_bis >= b.gilt_ab) {
          pushKonflikt({
            konflikt_key: `UNMOEGLICHER_ZEITSCHNITT|${lg.lerngruppe_id}|`,
            stufe: "blocker",
            code: "UNMOEGLICHER_ZEITSCHNITT",
            lerngruppe_id: lg.lerngruppe_id,
            lerngruppe_bezeichnung: lg.bezeichnung,
            fach_id: f?.fach_id ?? null,
            fach_kuerzel: f?.kuerzel ?? null,
            text: `Überlappende Hauptbesetzung in ${lg.bezeichnung} (${eb}): ${personById.get(a.person_id)?.kuerzel ?? a.person_id} und ${personById.get(b.person_id)?.kuerzel ?? b.person_id}.`,
          });
          break;
        }
      }
    }

    // 🟠 Abweichung eines Fachschaftsvorschlags von einer 📌-Vorbelegung (solange noch keine SL-Entscheidung vorliegt)
    const vorb = zuts.find((z) => z.ebene === EBENE_VORBELEGUNG && !z.doppelbesetzung);
    const vorsch = zuts.find((z) => z.ebene === EBENE_VORSCHLAG && !z.doppelbesetzung);
    const ents = zuts.find((z) => z.ebene === EBENE_ENTSCHEIDUNG && !z.doppelbesetzung);
    if (vorb && vorsch && !ents && (vorsch.person_id !== vorb.person_id || (vorsch.bemerkung && vorsch.bemerkung.trim().length > 0))) {
      const vorbKrz = personById.get(vorb.person_id)?.kuerzel ?? vorb.person_id;
      const vorKrz = personById.get(vorsch.person_id)?.kuerzel ?? vorsch.person_id;
      pushKonflikt({
        konflikt_key: `VORSCHLAG_WEICHT_VON_VORBELEGUNG_AB|${lg.lerngruppe_id}|${vorsch.person_id}`,
        stufe: "entscheiden",
        code: "VORSCHLAG_WEICHT_VON_VORBELEGUNG_AB",
        person_id: vorsch.person_id,
        person_kuerzel: vorKrz,
        lerngruppe_id: lg.lerngruppe_id,
        lerngruppe_bezeichnung: lg.bezeichnung,
        fach_id: f?.fach_id ?? null,
        fach_kuerzel: f?.kuerzel ?? null,
        text: `Fachschaftsvorschlag (${vorKrz}) weicht in ${lg.bezeichnung} (${f?.kuerzel ?? "?"}) von 📌-Vorbelegung (${vorbKrz}) ab${vorsch.bemerkung ? `: „${vorsch.bemerkung}“` : ""}.`,
      });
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

    if (s.ist_ch > 0 || s.soll_ch > 0) {
      // P1-8: 🔴 Blocker NUR bei positiver Deputatsüberschreitung über der harten Grenze (nicht bei Unterdeckung!)
      // P2-8: Halbjahr in konflikt_key aufnehmen, damit 1. HJ und 2. HJ getrennt klärbar bleiben
      if (s.saldo_ch > blocker && (!hatBeideHj || jahresSaldoCh > toleranz)) {
        const effStufe: "blocker" | "entscheiden" =
          hatBeideHj && jahresSaldoCh <= blocker ? "entscheiden" : "blocker";
        pushKonflikt({
          konflikt_key: `${effStufe === "blocker" ? "SALDO_BLOCKER" : "SALDO_TOLERANZ"}|${plan.halbjahr}|${pid}`,
          stufe: effStufe,
          code: effStufe === "blocker" ? "SALDO_BLOCKER" : "SALDO_TOLERANZ",
          person_id: pid,
          person_kuerzel: p.kuerzel,
          text: `${p.kuerzel}: Überdeckung +${(s.saldo_ch / 100).toFixed(1)} Std. überschreitet harte Grenze${hatBeideHj ? ` (Jahresdurchschnitt ${(jahresSaldoCh / 100).toFixed(1)} Std.)` : ""}.`,
        });
      } else if (s.saldo_ch > toleranz) {
        pushKonflikt({
          konflikt_key: `SALDO_TOLERANZ|${plan.halbjahr}|${pid}`,
          stufe: epochenAusgleich ? "hinweis" : "entscheiden",
          code: "SALDO_TOLERANZ",
          person_id: pid,
          person_kuerzel: p.kuerzel,
          text: epochenAusgleich
            ? `${p.kuerzel}: Halbjahres-Saldo +${(s.saldo_ch / 100).toFixed(1)} Std., gleicht sich im Jahresdurchschnitt (${(jahresSaldoCh / 100).toFixed(1)} Std.) aus.`
            : `${p.kuerzel}: Überdeckung +${(s.saldo_ch / 100).toFixed(1)} Std. außerhalb Toleranz${hatBeideHj ? ` (Jahresdurchschnitt ${(jahresSaldoCh / 100).toFixed(1)} Std.)` : ""}.`,
        });
      } else if (s.saldo_ch < -toleranz) {
        // Unterdeckung ist kein Blocker: bei starker Unterdeckung (unter -blocker ohne Jahresausgleich) 🟠, sonst 🟡 Hinweis „freie Stunden“
        const starkeUnterdeckung = s.saldo_ch < -blocker && (!hatBeideHj || jahresSaldoCh < -toleranz);
        pushKonflikt({
          konflikt_key: `SALDO_UNTERDECKUNG|${plan.halbjahr}|${pid}`,
          stufe: epochenAusgleich ? "hinweis" : starkeUnterdeckung ? "entscheiden" : "hinweis",
          code: "SALDO_TOLERANZ",
          person_id: pid,
          person_kuerzel: p.kuerzel,
          text: epochenAusgleich
            ? `${p.kuerzel}: ${Math.abs(s.saldo_ch / 100).toFixed(1)} freie Std. im Halbjahr, gleicht sich im Jahresdurchschnitt (${(jahresSaldoCh / 100).toFixed(1)} Std.) aus.`
            : `${p.kuerzel}: ${Math.abs(s.saldo_ch / 100).toFixed(1)} freie Stunden (Saldo ${(s.saldo_ch / 100).toFixed(1)} Std.${hatBeideHj ? `, Jahresdurchschnitt ${(jahresSaldoCh / 100).toFixed(1)} Std.` : ""}).`,
        });
      }
    }

    // 🟠 Vorbereitungsdienst: selbstständiger Unterricht richtet sich nach kap.umfang_ch (gedeckelt auf 10,0 Std., P2-9)
    if (p.status === "Vorbereitungsdienst") {
      const selb = selbststaendigeStdByPerson.get(pid) ?? 0;
      const kapL = kapByPerson.get(pid);
      const laaLimit = kapL && kapL.umfang_ch > 0 ? Math.min(kapL.umfang_ch, 1000) : 1000;
      if (selb > laaLimit) {
        pushKonflikt({
          konflikt_key: `VORBEREITUNGSDIENST_LIMIT|${plan.halbjahr}|${pid}`,
          stufe: "entscheiden",
          code: "VORBEREITUNGSDIENST_LIMIT",
          person_id: pid,
          person_kuerzel: p.kuerzel,
          text: `${p.kuerzel} (Vorbereitungsdienst): ${(selb / 100).toFixed(1)} Std. selbstständiger Unterricht überschreiten den zulässigen Umfang von ${(laaLimit / 100).toFixed(1)} Std.`,
        });
      }
    }

    // 🟡 Viele Korrekturgruppen
    const kg = korrekturgruppenByPerson.get(pid);
    if (kg && (kg.oberstufe >= 4 || kg.gesamt >= 6)) {
      pushKonflikt({
        konflikt_key: `VIELE_KORREKTURGRUPPEN||${pid}`,
        stufe: "hinweis",
        code: "VIELE_KORREKTURGRUPPEN",
        person_id: pid,
        person_kuerzel: p.kuerzel,
        text: `${p.kuerzel}: ${kg.gesamt} Korrekturgruppen (davon ${kg.oberstufe} in der Oberstufe).`,
      });
    }

    // 🟡 Doppelte Schiene
    const pSchienen = schienenByPerson.get(pid);
    if (pSchienen) {
      for (const [schiene, lgs] of pSchienen.entries()) {
        if (lgs.length >= 2) {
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
    }
  }

  // 🟠 P2-10: Prüfung optionaler Fachrahmen (Hauptentwurf 2.4)
  const frRelevantePlIds = new Set([plan.plan_id, ...(paar.partner && paar.partner.art === "Planung" ? [paar.partner.plan_id] : [])]);
  const aktiveFachrahmen = (abzug.fachrahmen ?? []).filter((fr) => frRelevantePlIds.has(fr.plan_id));
  if (aktiveFachrahmen.length > 0) {
    const seenFr = new Set<string>();
    for (const fr of aktiveFachrahmen) {
      const frSig = `${fr.person_id}|${fr.fach_id}|${fr.stufe}`;
      if (seenFr.has(frSig)) continue;
      seenFr.add(frSig);
      let istFachCh = 0;
      for (const w of wirksam) {
        if (w.zuteilung.person_id !== fr.person_id) continue;
        if (w.aufgabe.fach_id !== fr.fach_id) continue;
        if (fr.stufe !== "alle" && w.aufgabe.stufe && w.aufgabe.stufe !== fr.stufe) continue;
        istFachCh += w.zuteilung.deputat_stunden_ch;
      }
      if (Math.abs(istFachCh - fr.stunden_soll_ch) > fr.toleranz_ch) {
        const p = personById.get(fr.person_id);
        const f = fachById.get(fr.fach_id);
        pushKonflikt({
          konflikt_key: `FACHRAHMEN_ABWEICHUNG|${plan.halbjahr}|${fr.person_id}:${fr.fach_id}:${fr.stufe}`,
          stufe: "entscheiden",
          code: "FACHRAHMEN_ABWEICHUNG",
          person_id: fr.person_id,
          person_kuerzel: p?.kuerzel ?? fr.person_id,
          fach_id: fr.fach_id,
          fach_kuerzel: f?.kuerzel ?? null,
          text: `Fachrahmen ${f?.kuerzel ?? fr.fach_id} (${fr.stufe}) für ${p?.kuerzel ?? fr.person_id}: Ist ${(istFachCh / 100).toFixed(1)} Std. vs. Vorgabe ${(fr.stunden_soll_ch / 100).toFixed(1)} ± ${(fr.toleranz_ch / 100).toFixed(1)} Std.`,
        });
      }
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
    const unterrichteteKlassen = klassenUnterrichtByPerson.get(e.person_id);
    if (!unterrichteteKlassen || !unterrichteteKlassen.has(kl.toUpperCase())) {
      const p = personById.get(e.person_id);
      pushKonflikt({
        konflikt_key: `KLASSENLEITUNG_OHNE_UNTERRICHT||${e.person_id}:${kl}`,
        stufe: "hinweis",
        code: "KLASSENLEITUNG_OHNE_UNTERRICHT",
        person_id: e.person_id,
        person_kuerzel: p?.kuerzel ?? e.person_id,
        text: `${p?.kuerzel ?? e.person_id} hat Klassenleitung (${e.rolle}) in ${kl}, aber keinen Unterricht in dieser Klasse.`,
      });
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
  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));

  const { konflikte, saldenHj1, saldenHj2, saldenAktiv, korrekturgruppenByPerson } =
    berechneErweiterteUvKonflikte(abzug, zielPlanId, {
      zuteilungenOverride: alleZuteilungen,
      saldoToleranzCh: toleranz,
      saldoBlockerCh: blocker,
    });

  // R1: Fachschaftsstatus-Map – Partner nur berücksichtigen, wenn er denselben Status „Planung“ teilt (sonst aktiv allein)
  const fsStatusMap = new Map<string, { status: UvFachStatusZeile["status"]; eingereicht_am: string | null; quelle_formular: string | null }>();
  const statusPlanPrioritaet = [
    ...(paar.partner && paar.plan.art === "Planung" && paar.partner.art === "Planung" ? [paar.partner.plan_id] : []),
    paar.plan.plan_id,
  ];
  for (const pid of statusPlanPrioritaet) {
    for (const fs of abzug.fachschaftsstatus ?? []) {
      if (fs.plan_id === pid) {
        const norm = (["offen", "vorlage_ausgegeben", "eingelesen", "entschieden"].includes(fs.status)
          ? fs.status
          : "offen") as UvFachStatusZeile["status"];
        fsStatusMap.set(fs.fach_id, {
          status: norm,
          eingereicht_am: fs.eingereicht_am,
          quelle_formular: fs.quelle_formular,
        });
      }
    }
  }

  // Vorgänger-Besetzungen ermitteln
  const vorgPlanIds = new Set<string>();
  const paarLgs = holeJahrespaarLerngruppen(abzug, paar);
  for (const lg of paarLgs) {
    if (lg.vorgaenger_id) {
      const vLg = lgById.get(lg.vorgaenger_id);
      if (vLg) vorgPlanIds.add(vLg.plan_id);
    }
  }
  const vorgPersonByLgId = new Map<string, string>();
  for (const vpId of vorgPlanIds) {
    for (const w of ermittleWirksameZuteilungen(abzug, vpId)) {
      if (!w.zuteilung.doppelbesetzung && !vorgPersonByLgId.has(w.lerngruppe.lerngruppe_id)) {
        vorgPersonByLgId.set(w.lerngruppe.lerngruppe_id, w.zuteilung.person_id);
      }
    }
  }

  // Konflikt-Map je Lerngruppe (nur nicht-geklärte für Badge-Dringlichkeit)
  const konflikteByLg = new Map<string, UvKonfliktErweitert[]>();
  for (const k of konflikte) {
    if (k.lerngruppe_id) {
      const list = konflikteByLg.get(k.lerngruppe_id) ?? [];
      list.push(k);
      konflikteByLg.set(k.lerngruppe_id, list);
    }
  }

  const toEbeneEintrag = (z: ZuteilungRec): UvEbeneEintrag => {
    const p = personById.get(z.person_id);
    return {
      person_id: z.person_id,
      person_kuerzel: p?.kuerzel ?? z.person_id,
      person_name: p ? `${p.name}${p.vorname ? `, ${p.vorname}` : ""}` : z.person_id,
      gilt_ab: z.gilt_ab,
      gilt_bis: z.gilt_bis,
      wochenstunden_ch: z.wochenstunden_ch,
      deputat_stunden_ch: z.deputat_stunden_ch,
      doppelbesetzung: z.doppelbesetzung,
      bemerkung: z.bemerkung ?? null,
      zeilenart: z.zeilenart ?? "geplant",
    };
  };

  // Zuteilungen je Lerngruppe (im Jahrespaar)
  const zutsByLg = new Map<string, ZuteilungRec[]>();
  for (const z of alleZuteilungen) {
    if (z.gilt_ab <= paar.paar_bis && z.gilt_bis >= paar.paar_ab) {
      const list = zutsByLg.get(z.lerngruppe_id) ?? [];
      list.push(z);
      zutsByLg.set(z.lerngruppe_id, list);
    }
  }

  const wirksamAktiv = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id, alleZuteilungen);
  const wirksamHauptByLg = new Map<string, ZuteilungRec>();
  const wirksamDoppelByLg = new Map<string, ZuteilungRec[]>();
  for (const w of wirksamAktiv) {
    if (w.zuteilung.doppelbesetzung) {
      const list = wirksamDoppelByLg.get(w.lerngruppe.lerngruppe_id) ?? [];
      list.push(w.zuteilung);
      wirksamDoppelByLg.set(w.lerngruppe.lerngruppe_id, list);
    } else if (!wirksamHauptByLg.has(w.lerngruppe.lerngruppe_id)) {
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
    const fallbackWirksam = wirksamZ
      ? toEbeneEintrag(wirksamZ)
      : giltImAktivenHj
        ? null
        : (entscheidung ?? vorbelegung ?? vorschlag);
    const wirksamEbene = wirksamZ
      ? wirksamZ.ebene
      : giltImAktivenHj
        ? null
        : entscheidung
          ? EBENE_ENTSCHEIDUNG
          : vorbelegung
            ? EBENE_VORBELEGUNG
            : vorschlag
              ? EBENE_VORSCHLAG
              : null;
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
      wochenstunden_ch: lg.wochenstunden_ch,
      schuelerzahl: lg.schuelerzahl,
      gilt_in: lg.gilt_in,
      kooperation: lg.kooperation,
      schiene: lg.schiene,
      vorgaenger_id: lg.vorgaenger_id,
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
      bedarfByFachAktiv.set(a.fach_id, (bedarfByFachAktiv.get(a.fach_id) ?? 0) + b.soll_stunden_ch);
    }
  }

  const faecher: UvFachStatusZeile[] = [...aktiveFaecherIds]
    .map((fid) => fachById.get(fid))
    .filter((f): f is NonNullable<typeof f> => Boolean(f))
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"))
    .map((f) => {
      const fLgs = lerngruppen.filter((l) => l.fach_id === f.fach_id);
      const fs = fsStatusMap.get(f.fach_id);
      const aktiveFLgs = fLgs.filter((l) =>
        giltLerngruppeImPlan({ ...l, kooperationsschule: null } as unknown as LerngruppeRec, paar.plan),
      );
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
    (l) =>
      l.ist_klassenverband &&
      l.stufe !== "Sek II" &&
      giltLerngruppeImPlan(
        { gilt_in: l.gilt_in } as LerngruppeRec,
        paar.plan,
      ),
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
    const key = `${kl}::${lg.fach_id}`;
    const list = zellen[key] ?? [];
    list.push(lg);
    zellen[key] = list;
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
  const kapAktivMap = new Map<string, (typeof abzug.kapazitaeten)[number]>();
  for (const k of abzug.kapazitaeten
    .filter((x) => x.plan_id === paar.plan.plan_id && x.einheit === "Unterrichtsstunden")
    .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab))) {
    if (!kapAktivMap.has(k.person_id)) kapAktivMap.set(k.person_id, k);
  }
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
    const kl = (w.lerngruppe.klassen_kuerzel || (istKlassenverbandKursart(w.lerngruppe.kursart) ? w.lerngruppe.bezeichnung : "")).trim();
    if (kl) {
      const set = klassenByPerson.get(pid) ?? new Set<string>();
      set.add(kl);
      klassenByPerson.set(pid, set);
    }
  }

  // Qualifikationen je Person & Fach vorrechnen (für schnelle neutrale Kandidatenliste in der Schublade)
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const qualByPerson = new Map<
    string,
    Record<string, { sek1: QualifikationsRang | null; sek2: QualifikationsRang | null }>
  >();
  const rangPrio = (r: QualifikationsRang | null) =>
    r === "Lehrbefähigung" ? 3 : r === "Unterrichtserlaubnis" ? 2 : r === "Unterrichtspraxis" ? 1 : 0;
  for (const pq of abzug.person_qualifikationen) {
    if (!istFormaleQualifikation(pq)) continue;
    const q = qualById.get(pq.qualifikation_id);
    if (!q || !q.fach_id) continue;
    let rang: QualifikationsRang | null = null;
    if (q.art === "Lehrbefähigung") rang = "Lehrbefähigung";
    else if (q.art === "Unterrichtserlaubnis") rang = "Unterrichtserlaubnis";
    else if (q.art.startsWith("Unterrichtspraxis")) rang = "Unterrichtspraxis";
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
    return paarLgs
      .filter((l) => giltLerngruppeImPlan(l, pl) && l.kooperation !== "Kurs an Partnerschule")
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
  const wechselMap = new Map<string, { person_id: string; kuerzel: string; name: string; hinweis: string }>();
  for (const p of abzug.personen) {
    const kHj1 = paar.hj1
      ? abzug.kapazitaeten.filter((k) => k.plan_id === paar.hj1!.plan_id && k.person_id === p.person_id)
      : [];
    const kHj2 = paar.hj2
      ? abzug.kapazitaeten.filter((k) => k.plan_id === paar.hj2!.plan_id && k.person_id === p.person_id)
      : [];
    if (kHj1.length > 1 || kHj2.length > 1) {
      wechselMap.set(p.person_id, {
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
        hinweis: "Kapazitätswechsel innerhalb des Halbjahrs",
      });
    } else if (paar.hj1 && paar.hj2) {
      const sollHj1 = saldenHj1.get(p.person_id)?.soll_ch ?? 0;
      const sollHj2 = saldenHj2.get(p.person_id)?.soll_ch ?? 0;
      if (sollHj1 !== sollHj2 && (sollHj1 > 0 || sollHj2 > 0)) {
        wechselMap.set(p.person_id, {
          person_id: p.person_id,
          kuerzel: p.kuerzel,
          name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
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
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
        hinweis: `Lehrkraftwechsel in ${lg.bezeichnung} (${lg.fach_kuerzel}): ${zeitText}`,
      });
    }
  }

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
      .filter(
        (p) =>
          !p.ist_platzhalter &&
          p.abgang_voraussichtlich &&
          p.abgang_voraussichtlich >= paar.paar_ab &&
          p.abgang_voraussichtlich <= paar.paar_bis,
      )
      .sort((a, b) => (a.abgang_voraussichtlich ?? "").localeCompare(b.abgang_voraussichtlich ?? ""))
      .map((p) => ({
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
        datum: p.abgang_voraussichtlich!,
        art: p.abgang_art,
        sicherheit: p.abgang_sicherheit,
      })),
    befristungen: abzug.personen
      .filter(
        (p) =>
          !p.ist_platzhalter &&
          p.befristet_bis &&
          p.befristet_bis >= paar.paar_ab &&
          p.befristet_bis <= paar.paar_bis,
      )
      .sort((a, b) => (a.befristet_bis ?? "").localeCompare(b.befristet_bis ?? ""))
      .map((p) => ({
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
        befristet_bis: p.befristet_bis!,
      })),
    abordnungen: lehrkraefte
      .filter((l) => !l.ist_platzhalter && (l.andere_schule_ch > 0 || l.einsatzstatus !== "nur hier tätig"))
      .map((l) => ({
        person_id: l.person_id,
        kuerzel: l.kuerzel,
        name: `${l.name}${l.vorname ? `, ${l.vorname}` : ""}`,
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

  // Optionaler Fachrahmen
  const fachrahmenListe = (abzug.fachrahmen ?? [])
    .filter((fr) => fr.plan_id === paar.plan.plan_id || (paar.partner && fr.plan_id === paar.partner.plan_id))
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
      if ((lgCnt === null || zutCnt === null) && typeof vf.abzug_json === "string" && vf.abzug_json.length > 0) {
        try {
          const parsed = JSON.parse(vf.abzug_json) as { lerngruppen?: unknown[]; zuteilungen?: unknown[] };
          if (lgCnt === null) lgCnt = Array.isArray(parsed.lerngruppen) ? parsed.lerngruppen.length : 0;
          if (zutCnt === null) zutCnt = Array.isArray(parsed.zuteilungen) ? parsed.zuteilungen.length : 0;
        } catch {
          // Fallback 0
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

  const konfliktZaehler = {
    blocker_offen: konflikte.filter((k) => k.stufe === "blocker" && k.status === "offen").length,
    entscheiden_offen: konflikte.filter((k) => k.stufe === "entscheiden" && k.status === "offen").length,
    hinweis_offen: konflikte.filter((k) => k.stufe === "hinweis" && k.status === "offen").length,
    in_klaerung: konflikte.filter((k) => k.status === "in_klaerung").length,
    geklaert: konflikte.filter((k) => k.status === "geklaert_bleibt_so").length,
  };

  return {
    plan: paar.plan,
    partner: paar.partner,
    schuljahr: paar.schuljahr,
    paar_ab: paar.paar_ab,
    paar_bis: paar.paar_bis,
    ist_planung: paar.ist_planung,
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

export interface UmbesetzungsVorschauDaten {
  abgebende_person: {
    person_id: string;
    kuerzel: string;
    name: string;
    soll_ch: Centihours;
    ist_vorher_ch: Centihours;
    ist_nachher_ch: Centihours;
    saldo_vorher_ch: Centihours;
    saldo_nachher_ch: Centihours;
  } | null;
  aufnehmende_person: {
    person_id: string;
    kuerzel: string;
    name: string;
    soll_ch: Centihours;
    ist_vorher_ch: Centihours;
    ist_nachher_ch: Centihours;
    saldo_vorher_ch: Centihours;
    saldo_nachher_ch: Centihours;
    rang: QualifikationsRang;
  } | null;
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

  const baseZ = optionZuteilungen(abzug, params.zuteilungenOverride);
  const vorher = berechneErweiterteUvKonflikte(abzug, zielPlanId, { zuteilungenOverride: baseZ });
  const wirksamVorher = ermittleWirksameZuteilungen(abzug, zielPlanId, baseZ).find(
    (w) => w.lerngruppe.lerngruppe_id === lg.lerngruppe_id && !w.zuteilung.doppelbesetzung,
  );
  const altPersonId = !params.doppelbesetzung ? (wirksamVorher?.zuteilung.person_id ?? null) : null;

  // Simulierte neue Zuteilungen
  const depCh = params.deputat_stunden_ch ?? lg.wochenstunden_ch;
  const simZ: ZuteilungRec[] = [];
  for (const z of baseZ) {
    if (z.lerngruppe_id !== lg.lerngruppe_id) {
      simZ.push(z);
      continue;
    }
    if (!params.doppelbesetzung && z.ebene === EBENE_ENTSCHEIDUNG && !z.doppelbesetzung) {
      simZ.push(...schneideIntervallAus(z, params.gilt_ab, params.gilt_bis));
      continue;
    }
    if (
      params.doppelbesetzung &&
      z.ebene === EBENE_ENTSCHEIDUNG &&
      z.doppelbesetzung &&
      z.person_id === params.neue_person_id
    ) {
      simZ.push(...schneideIntervallAus(z, params.gilt_ab, params.gilt_bis));
      continue;
    }
    simZ.push(z);
  }
  if (params.neue_person_id) {
    simZ.push({
      lerngruppe_id: lg.lerngruppe_id,
      person_id: params.neue_person_id,
      ebene: EBENE_ENTSCHEIDUNG,
      gilt_ab: params.gilt_ab,
      gilt_bis: params.gilt_bis,
      wochenstunden_ch: depCh,
      deputat_stunden_ch: depCh,
      doppelbesetzung: Boolean(params.doppelbesetzung),
    });
  }

  const nachher = berechneErweiterteUvKonflikte(abzug, zielPlanId, { zuteilungenOverride: simZ });
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));

  const buildPersonDelta = (pid: string | null) => {
    if (!pid) return null;
    const p = personById.get(pid);
    if (!p) return null;
    const v = vorher.saldenAktiv.get(pid) ?? { soll_ch: 0, ist_ch: 0, saldo_ch: 0 };
    const n = nachher.saldenAktiv.get(pid) ?? { soll_ch: 0, ist_ch: 0, saldo_ch: 0 };
    return {
      person_id: pid,
      kuerzel: p.kuerzel,
      name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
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

function optionZuteilungen(abzug: PlanAbzug, override?: ZuteilungRec[]): ZuteilungRec[] {
  return (override ?? abzug.zuteilungen).map((z) => ({ ...z }));
}

// ---------------------------------------------------------------------------
// Schreib-Operationen (atomar mit BEGIN IMMEDIATE, Schutzregeln & Undo)
// ---------------------------------------------------------------------------

function assertPlanungUndPaar(
  conn: FachwerkConnection,
  planId: string,
): { abzug: PlanAbzug; paar: JahrespaarInfo } {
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
  return { abzug, paar };
}

function erhoehePaarVersion(conn: FachwerkConnection, paar: JahrespaarInfo, stand: string): void {
  const ids = [paar.plan.plan_id, ...(paar.partner ? [paar.partner.plan_id] : [])];
  for (const id of ids) {
    const row = conn.db.select().from(planstand).where(eq(planstand.plan_id, id)).all()[0];
    if (row) {
      conn.db
        .update(planstand)
        .set({ version: row.version + 1, stand })
        .where(eq(planstand.plan_id, id))
        .run();
    }
  }
}

function assertFachNichtGesperrt(abzug: PlanAbzug, paar: JahrespaarInfo, fachId: string): void {
  // R1: Nur Pläne im Status „Planung“ prüfen – ein bereits gültiges Partner-Halbjahr darf die 2.-HJ-Planung nicht sperren!
  const ids = new Set([
    paar.plan.plan_id,
    ...(paar.partner && paar.partner.art === "Planung" ? [paar.partner.plan_id] : []),
  ]);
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
  if (lg) {
    if (lg.gilt_in === "nur 1. HJ" && paar.hj1) {
      if (giltAb < paar.hj1.gilt_ab || giltBis > paar.hj1.gilt_bis) {
        throw new Fachfehler(
          `Lerngruppe „${lg.bezeichnung}“ gilt nur im 1. HJ (${paar.hj1.gilt_ab}–${paar.hj1.gilt_bis}).`,
          400,
        );
      }
    } else if (lg.gilt_in === "nur 2. HJ" && paar.hj2) {
      if (giltAb < paar.hj2.gilt_ab || giltBis > paar.hj2.gilt_bis) {
        throw new Fachfehler(
          `Lerngruppe „${lg.bezeichnung}“ gilt nur im 2. HJ (${paar.hj2.gilt_ab}–${paar.hj2.gilt_bis}).`,
          400,
        );
      }
    }
  }
}

function assertLerngruppeSchreibbar(abzug: PlanAbzug, lg: LerngruppeRec): void {
  const lgPlan = abzug.planstaende.find((p) => p.plan_id === lg.plan_id);
  if (!lgPlan || lgPlan.art !== "Planung") {
    throw new Fachfehler(
      `Lerngruppe „${lg.bezeichnung}“ gehört zu einem Planstand im Status „${lgPlan?.art ?? "unbekannt"}“ und kann nicht verändert werden.`,
      400,
      "PLANSTAND_GUELTIG_GESPERRT",
    );
  }
}

interface UndoScope {
  ebene: string;
  doppelbesetzung: boolean;
}

function berechneEbenenSignatur(
  zeilen: Array<{
    lerngruppe_id: string;
    person_id: string;
    ebene: string;
    gilt_ab: string;
    gilt_bis: string;
    deputat_stunden_ch: number;
    doppelbesetzung: boolean;
    bemerkung?: string | null;
  }>,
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
  const hj1Ab = `${startJahr}-08-01`;
  const hj1Bis = `${startJahr + 1}-01-31`;
  const hj2Ab = `${startJahr + 1}-02-01`;
  const hj2Bis = `${startJahr + 1}-07-31`;
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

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

    conn.db
      .insert(planstand)
      .values([
        {
          plan_id: hj1Id,
          halbjahr: hj1Id,
          gilt_ab: hj1Ab,
          gilt_bis: hj1Bis,
          art: "Planung",
          partner_plan_id: null,
          bezeichnung: `Planung ${hj1Id}`,
          anrechnungskontingent_ch: quelle.anrechnungskontingent_ch,
          leitungszeit_ch: quelle.leitungszeit_ch,
          stellen_soll_ch: 0,
          erfasst_quelle: "Schulleitung",
          stand,
        },
        {
          plan_id: hj2Id,
          halbjahr: hj2Id,
          gilt_ab: hj2Ab,
          gilt_bis: hj2Bis,
          art: "Planung",
          partner_plan_id: hj1Id,
          bezeichnung: `Planung ${hj2Id}`,
          anrechnungskontingent_ch: quelle.anrechnungskontingent_ch,
          leitungszeit_ch: quelle.leitungszeit_ch,
          stellen_soll_ch: 0,
          erfasst_quelle: "Schulleitung",
          stand,
        },
      ])
      .run();
    conn.db.update(planstand).set({ partner_plan_id: hj2Id }).where(eq(planstand.plan_id, hj1Id)).run();

    // Kapazitäten aktiver (nicht vorher ausgeschiedener) Personen übernehmen
    const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
    const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
    const quellKaps = abzug.kapazitaeten
      .filter((k) => k.plan_id === quelle.plan_id)
      .sort((a, b) => b.gilt_ab.localeCompare(a.gilt_ab));
    const seenPers = new Set<string>();
    for (const k of quellKaps) {
      if (seenPers.has(k.person_id)) continue;
      seenPers.add(k.person_id);
      const p = personById.get(k.person_id);
      if (p?.abgang_voraussichtlich && p.abgang_voraussichtlich < hj1Ab && p.abgang_sicherheit === "feststehend") {
        continue;
      }
      for (const target of [
        { pid: hj1Id, ab: hj1Ab, bis: hj1Bis },
        { pid: hj2Id, ab: hj2Ab, bis: hj2Bis },
      ]) {
        if (p?.abgang_voraussichtlich && p.abgang_voraussichtlich < target.ab && p.abgang_sicherheit === "feststehend") {
          continue;
        }
        conn.db
          .insert(kapazitaet)
          .values({
            person_id: k.person_id,
            plan_id: target.pid,
            gilt_ab: target.ab,
            gilt_bis: target.bis,
            einheit: k.einheit,
            umfang_ch: k.umfang_ch,
            ermaessigung_ch: k.ermaessigung_ch,
            abwesenheit_ch: k.abwesenheit_ch,
            mehrleistung_ch: k.mehrleistung_ch,
            einsatzstatus: k.einsatzstatus,
            andere_schule_ch: k.andere_schule_ch,
            zeilenart: "geplant",
            erfasst_quelle: "Planungs-Vorlage",
            stand,
          })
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
      const istSek2 = neuJg === "EF" || neuJg === "Q1" || neuJg === "Q2";
      neueJgs.set(neuJg, {
        schuelerzahl: jg.schuelerzahl,
        zuege: istSek2 ? null : jg.zuege,
      });
    }
    // Eingangsjahrgang 5 aus Standard-Prognoseszenario (falls gepflegt), sonst Vorjahres-5
    const aktivSzenario = (abzug.prognoseszenarien ?? []).find((s) => s.ist_standard);
    const prognose5 = aktivSzenario
      ? (abzug.eingangsprognosen ?? []).find(
          (ep) => ep.szenario_id === aktivSzenario.szenario_id && ep.schuljahr === params.ziel_schuljahr,
        )
      : undefined;
    const quellJg5 = quellJgs.find((g) => kanonischerJahrgang(g.jahrgang) === "5");
    if (prognose5) {
      neueJgs.set("5", { schuelerzahl: prognose5.schuelerzahl, zuege: prognose5.zuege });
    } else if (quellJg5) {
      neueJgs.set("5", { schuelerzahl: quellJg5.schuelerzahl, zuege: quellJg5.zuege });
    }
    for (const [jgKey, daten] of neueJgs.entries()) {
      for (const pid of [hj1Id, hj2Id]) {
        conn.db
          .insert(jahrgangsgeruest)
          .values({
            plan_id: pid,
            jahrgang: jgKey,
            schuelerzahl: daten.schuelerzahl,
            zuege: daten.zuege,
            grundlage: "Planung",
            zeilenart: "geplant",
            erfasst_quelle: "Planungs-Vorlage",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    // Einsätze (Anrechnungen/Funktionen unverändert; Klassenleitungen aufrücken und Abschlussklassen verwerfen!)
    const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
    for (const e of abzug.einsaetze.filter((x) => x.plan_id === quelle.plan_id)) {
      const p = personById.get(e.person_id);
      if (p?.abgang_voraussichtlich && p.abgang_voraussichtlich < hj1Ab && p.abgang_sicherheit === "feststehend") {
        continue;
      }
      let nextDetail = e.detail;
      if (klAufgabeIds.has(e.aufgabe_id) && e.detail.trim().length > 0) {
        const mKl = /^0?(\d+)/.exec(e.detail.trim());
        if (mKl) {
          const altJg = mKl[1]!;
          const neuJg = rueckeJahrgangAuf(altJg, schritte, hatJg10);
          if (!neuJg || neuJg === "EF" || neuJg === "Q1" || neuJg === "Q2") {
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
            zeilenart: "geplant",
            erfasst_quelle: "Planungs-Vorlage",
            stand,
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
    const stundentafelJeJg = new Map<
      string,
      Map<string, { aufgabe_id: string; wochenstunden_ch: number; gilt_in: string }>
    >();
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
    const bedarfHj1 = new Map<string, { std: number; cnt: number }>();
    const bedarfHj2 = new Map<string, { std: number; cnt: number }>();
    const addBedarf = (aufgabeId: string, wstdCh: number, giltIn: string, kooperation: string) => {
      if (kooperation === "Kurs an Partnerschule") return;
      if (giltIn === "beide" || giltIn === "nur 1. HJ") {
        const c = bedarfHj1.get(aufgabeId) ?? { std: 0, cnt: 0 };
        c.std += wstdCh;
        c.cnt += 1;
        bedarfHj1.set(aufgabeId, c);
      }
      if (giltIn === "beide" || giltIn === "nur 2. HJ") {
        const c = bedarfHj2.get(aufgabeId) ?? { std: 0, cnt: 0 };
        c.std += wstdCh;
        c.cnt += 1;
        bedarfHj2.set(aufgabeId, c);
      }
    };

    const insertGeplanteLg = (row: {
      aufgabe_id: string;
      jahrgang: string;
      bezeichnung: string;
      kursart: string;
      wochenstunden_ch: number;
      schuelerzahl: number | null;
      gilt_in: string;
      kooperation: string;
      kooperationsschule: string | null;
      schiene: string | null;
      vorgaenger_id: string | null;
      svws_kurzbez: string | null;
      klassen_kuerzel: string | null;
    }) => {
      conn.db
        .insert(lerngruppe)
        .values({
          lerngruppe_id: newId("LG"),
          plan_id: hj1Id,
          ...row,
          zeilenart: "geplant",
          erfasst_quelle: "Planungs-Vorlage",
          stand,
        })
        .run();
      addBedarf(row.aufgabe_id, row.wochenstunden_ch, row.gilt_in, row.kooperation);
      lgCount += 1;
    };

    const istSek2Jg = (jg: string) => jg === "EF" || jg === "Q1" || jg === "Q2";

    // 1. Sek-I-Klassenverbände nach Zieljahrgang & Stundentafel (wenn Stundentafel für den Jahrgang vorliegt)
    // Klassenliste je Zieljahrgang aus aufgerückten Quellklassen + neuer Eingangsstufe 5 ermitteln
    const quellKvByKlAufg = new Map<string, LerngruppeRec>();
    const quellKlassenJeJg = new Map<string, Map<string, number | null>>();
    for (const qLg of quellLgs) {
      if (qLg.wochenstunden_ch <= 0) continue;
      const altJgK = kanonischerJahrgang(qLg.jahrgang);
      if (istSek2Jg(altJgK) || !istKlassenverbandKursart(qLg.kursart)) continue;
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
        const vorgKlassen = quellKlassenJeJg.get(vorgJg);
        if (vorgKlassen) {
          for (const [vorgKl, sus] of vorgKlassen.entries()) {
            zielKlassen.push({
              klName: rueckeBezeichnungAuf(vorgKl, vorgJg, zielJg),
              vorgKlName: vorgKl,
              sus,
            });
          }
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
      if (istSek2Jg(altJgK) || istKlassenverbandKursart(qLg.kursart)) continue;
      const set = sek1KursSignaturenJeJg.get(altJgK) ?? new Set<string>();
      set.add(`${qLg.aufgabe_id}|${qLg.kursart}`);
      sek1KursSignaturenJeJg.set(altJgK, set);
    }

    for (const qLg of quellLgs) {
      if (qLg.wochenstunden_ch <= 0) continue;
      const altJgK = kanonischerJahrgang(qLg.jahrgang);
      const istKv = istKlassenverbandKursart(qLg.kursart);
      const altIstSek2 = istSek2Jg(altJgK);

      // A) Neue Eingangsstufe 5 (falls nicht schon über Stundentafel erzeugt) & neue EF-Kurse + neu einsetzende Sek-I-Kurse ohne Vorgänger
      if (altJgK === "EF") {
        insertGeplanteLg({
          aufgabe_id: qLg.aufgabe_id,
          jahrgang: "EF",
          bezeichnung: qLg.bezeichnung,
          kursart: qLg.kursart,
          wochenstunden_ch: qLg.wochenstunden_ch,
          schuelerzahl: qLg.schuelerzahl,
          gilt_in: qLg.gilt_in,
          kooperation: qLg.kooperation,
          kooperationsschule: qLg.kooperationsschule ?? null,
          schiene: qLg.schiene,
          vorgaenger_id: null,
          svws_kurzbez: qLg.svws_kurzbez ?? null,
          klassen_kuerzel: qLg.klassen_kuerzel ?? null,
        });
      } else if (!altIstSek2 && !istKv) {
        // Sek-I-Kurse, die im Vorjahres-Jahrgang `altJgK - 1` NICHT existierten (z. B. Jg 5 Rel/Fö, Jg 7 F/L, Jg 9 WP-II),
        // setzen in `altJgK` neu ein -> als frische Kurse OHNE vorgaenger_id anlegen!
        const vorgJgK = altJgK === "5" ? null : String(Number.parseInt(altJgK, 10) - 1);
        const vorgSigs = vorgJgK ? sek1KursSignaturenJeJg.get(vorgJgK) : undefined;
        const setztHierNeuEin = !vorgSigs || !vorgSigs.has(`${qLg.aufgabe_id}|${qLg.kursart}`);
        if (setztHierNeuEin) {
          insertGeplanteLg({
            aufgabe_id: qLg.aufgabe_id,
            jahrgang: altJgK,
            bezeichnung: qLg.bezeichnung,
            kursart: qLg.kursart,
            wochenstunden_ch: qLg.wochenstunden_ch,
            schuelerzahl: qLg.schuelerzahl,
            gilt_in: qLg.gilt_in,
            kooperation: qLg.kooperation,
            kooperationsschule: qLg.kooperationsschule ?? null,
            schiene: qLg.schiene,
            vorgaenger_id: null,
            svws_kurzbez: qLg.svws_kurzbez ?? null,
            klassen_kuerzel: qLg.klassen_kuerzel ?? null,
          });
        }
      } else if (altJgK === "5" && istKv && !stundentafelAbgedeckteSek1Jgs.has("5")) {
        // Fallback falls keine Stundentafel für Jg. 5 gepflegt ist
        insertGeplanteLg({
          aufgabe_id: qLg.aufgabe_id,
          jahrgang: "5",
          bezeichnung: qLg.bezeichnung,
          kursart: qLg.kursart,
          wochenstunden_ch: qLg.wochenstunden_ch,
          schuelerzahl: qLg.schuelerzahl,
          gilt_in: qLg.gilt_in,
          kooperation: qLg.kooperation,
          kooperationsschule: qLg.kooperationsschule ?? null,
          schiene: qLg.schiene,
          vorgaenger_id: null,
          svws_kurzbez: qLg.svws_kurzbez ?? null,
          klassen_kuerzel: qLg.klassen_kuerzel ?? null,
        });
      }

      // B) Aufrücken um 1 Schuljahr mit vorgaenger_id
      const neuJg = rueckeJahrgangAuf(qLg.jahrgang, schritte, hatJg10);
      if (!neuJg) continue; // Abschlussjahrgang Q2 entfällt
      const neuIstSek2 = istSek2Jg(neuJg);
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

      const neuBez = rueckeBezeichnungAuf(qLg.bezeichnung, altJgK, neuJg);
      const neuKlKrz = qLg.klassen_kuerzel ? rueckeBezeichnungAuf(qLg.klassen_kuerzel, altJgK, neuJg) : null;
      const neuKurzbez = qLg.svws_kurzbez ? rueckeBezeichnungAuf(qLg.svws_kurzbez, altJgK, neuJg) : null;

      insertGeplanteLg({
        aufgabe_id: qLg.aufgabe_id,
        jahrgang: neuJg,
        bezeichnung: neuBez,
        kursart: qLg.kursart,
        wochenstunden_ch: qLg.wochenstunden_ch,
        schuelerzahl: qLg.schuelerzahl,
        gilt_in: qLg.gilt_in,
        kooperation: qLg.kooperation,
        kooperationsschule: qLg.kooperationsschule ?? null,
        schiene: qLg.schiene,
        vorgaenger_id: qLg.lerngruppe_id,
        svws_kurzbez: neuKurzbez,
        klassen_kuerzel: neuKlKrz,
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
            zeilenart: "geplant",
            erfasst_quelle: "Planungs-Vorlage",
            stand,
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
            aufgabe_id: b.aufgabe_id,
            plan_id: pid,
            soll_stunden_ch: b.soll_stunden_ch,
            soll_personen: b.soll_personen,
            soll_vertretung: b.soll_vertretung,
            anrechnung_vorgesehen_ch: b.anrechnung_vorgesehen_ch,
            anrechnung_aus: b.anrechnung_aus,
            herkunft: b.herkunft,
            sicherheit: "geplant",
            berechnung: `Übernommen aus ${quelle.halbjahr}`,
            zeilenart: "geplant",
            erfasst_quelle: "Planungs-Vorlage",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: hj1Id,
        aktion: "planungs_jahrespaar_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ hj1Id, hj2Id, quell_plan_id: params.quell_plan_id, lgCount }),
      })
      .run();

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
): { person_id: string } {
  // N6: Unicode NFC-Normalisierung für eindeutige Platzhalter-Kürzel
  const krz = params.kuerzel.normalize("NFC").trim().toUpperCase();
  const bez = params.bezeichnung.normalize("NFC").trim();
  if (krz.length < 2 || krz.length > 12) {
    throw new Fachfehler("Kürzel des Platzhalters muss zwischen 2 und 12 Zeichen lang sein.", 400);
  }
  if (bez.length < 2) {
    throw new Fachfehler("Bezeichnung des Platzhalters erforderlich.", 400);
  }
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    if (abzug.personen.some((p) => p.kuerzel.normalize("NFC").trim().toUpperCase() === krz)) {
      throw new Fachfehler(`Kürzel „${krz}“ ist bereits vergeben.`, 409);
    }

    const pid = newId("P_NN");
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
        erfasst_quelle: "Schulleitung",
        stand,
      })
      .run();

    // R3: Kapazität ausschließlich für Pläne im Status „Planung“ anlegen (niemals in ein bereits gültiges 1. HJ!)
    const targets = [
      ...(paar.hj1 && paar.hj1.art === "Planung" ? [{ pl: paar.hj1, umfang: params.umfang_hj1_ch }] : []),
      ...(paar.hj2 && paar.hj2.art === "Planung" ? [{ pl: paar.hj2, umfang: params.umfang_hj2_ch }] : []),
    ];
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
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }

    // Lehrbefähigungen für angegebene Fächer (Sek I & Sek II) zuordnen
    for (const fid of [...new Set(params.fach_ids)]) {
      const f = abzug.faecher.find((x) => x.fach_id === fid);
      if (!f) continue;
      for (const stufe of ["Sek I", "Sek II"] as const) {
        const stKey = stufe === "Sek I" ? "SEK1" : "SEK2";
        let q = abzug.qualifikationen.find(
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
              erfasst_quelle: "Schulleitung",
              stand,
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
            erfasst_quelle: "Schulleitung",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    erhoehePaarVersion(conn, paar, stand);
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "person",
        datensatz_id: pid,
        aktion: "platzhalter_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ kuerzel: krz, bezeichnung: bez, fach_ids: params.fach_ids }),
      })
      .run();

    return { person_id: pid };
  });
}

export function loeschePlatzhalterPerson(
  conn: FachwerkConnection,
  params: { plan_id: string; person_id: string; benutzer_kennung: string },
): void {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);
  withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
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
    erhoehePaarVersion(conn, paar, stand);
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "person",
        datensatz_id: params.person_id,
        aktion: "platzhalter_geloescht",
        alt_wert_json: JSON.stringify({ kuerzel: p.kuerzel, name: p.name }),
        neu_wert_json: null,
      })
      .run();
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
): { ok: true } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    const paarLgs = holeJahrespaarLerngruppen(abzug, paar);
    const lg = paarLgs.find((l) => l.lerngruppe_id === params.lerngruppe_id);
    if (!lg) throw new Fachfehler("Lerngruppe gehört nicht zum Planungs-Jahrespaar.", 404);
    assertLerngruppeSchreibbar(abzug, lg);
    const aufg = abzug.aufgaben.find((a) => a.aufgabe_id === lg.aufgabe_id);
    if (aufg?.fach_id) assertFachNichtGesperrt(abzug, paar, aufg.fach_id);

    if (params.person_id && !abzug.personen.some((p) => p.person_id === params.person_id)) {
      throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
    }

    const undoScope: UndoScope = { ebene: EBENE_VORBELEGUNG, doppelbesetzung: false };
    const vorherZeilen = conn.db
      .select()
      .from(zuteilung)
      .where(
        and(
          eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
          eq(zuteilung.ebene, EBENE_VORBELEGUNG),
          eq(zuteilung.doppelbesetzung, false),
        ),
      )
      .all();

    conn.db
      .delete(zuteilung)
      .where(
        and(
          eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
          eq(zuteilung.ebene, EBENE_VORBELEGUNG),
          eq(zuteilung.doppelbesetzung, false),
        ),
      )
      .run();

    if (params.person_id) {
      const zr = standardZeitraumFuerLerngruppe(lg, paar);
      assertZeitraumImPaar(zr.gilt_ab, zr.gilt_bis, paar, lg);
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: lg.lerngruppe_id,
          person_id: params.person_id,
          ebene: EBENE_VORBELEGUNG,
          gilt_ab: zr.gilt_ab,
          gilt_bis: zr.gilt_bis,
          wochenstunden_ch: lg.wochenstunden_ch,
          deputat_stunden_ch: lg.wochenstunden_ch,
          doppelbesetzung: false,
          bemerkung: params.bemerkung?.trim() || null,
          zeilenart: "geplant",
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }

    const nachherZeilen = conn.db
      .select()
      .from(zuteilung)
      .where(
        and(
          eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
          eq(zuteilung.ebene, EBENE_VORBELEGUNG),
          eq(zuteilung.doppelbesetzung, false),
        ),
      )
      .all();

    erhoehePaarVersion(conn, paar, stand);
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "zuteilung",
        datensatz_id: lg.lerngruppe_id,
        aktion: "uv_vorbelegung",
        alt_wert_json: JSON.stringify({ [lg.lerngruppe_id]: vorherZeilen }),
        neu_wert_json: JSON.stringify({
          plan_id: paar.plan.plan_id,
          lerngruppe_id: lg.lerngruppe_id,
          person_id: params.person_id,
          undo_scope: undoScope,
          nachher_signatur: berechneEbenenSignatur(nachherZeilen),
          rueckgaengig_gemacht: false,
        }),
      })
      .run();

    return { ok: true };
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
): { vorbelegt: number; uebersprungen: number; hinweise: string[] } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    const paarLgMap = new Map(holeJahrespaarLerngruppen(abzug, paar).map((l) => [l.lerngruppe_id, l]));
    const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));
    const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
    const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));

    const vorgPlanIds = new Set<string>();
    for (const id of params.lerngruppe_ids) {
      const lg = paarLgMap.get(id);
      if (lg?.vorgaenger_id) {
        const vLg = lgById.get(lg.vorgaenger_id);
        if (vLg) vorgPlanIds.add(vLg.plan_id);
      }
    }
    const vorgPersonByLgId = new Map<string, string>();
    for (const vpId of vorgPlanIds) {
      for (const w of ermittleWirksameZuteilungen(abzug, vpId)) {
        if (!w.zuteilung.doppelbesetzung && !vorgPersonByLgId.has(w.lerngruppe.lerngruppe_id)) {
          vorgPersonByLgId.set(w.lerngruppe.lerngruppe_id, w.zuteilung.person_id);
        }
      }
    }

    let vorbelegt = 0;
    let uebersprungen = 0;
    const hinweise: string[] = [];
    const altSnapshot: Record<string, unknown[]> = {};

    const undoScope: UndoScope = { ebene: EBENE_VORBELEGUNG, doppelbesetzung: false };
    const nachherAlle: Array<typeof zuteilung.$inferSelect> = [];

    for (const id of [...new Set(params.lerngruppe_ids)]) {
      const lg = paarLgMap.get(id);
      if (!lg) {
        uebersprungen += 1;
        continue;
      }
      assertLerngruppeSchreibbar(abzug, lg);
      const aufg = aufgabeById.get(lg.aufgabe_id);
      if (aufg?.fach_id) assertFachNichtGesperrt(abzug, paar, aufg.fach_id);

      const prevPid = lg.vorgaenger_id ? vorgPersonByLgId.get(lg.vorgaenger_id) : undefined;
      if (!prevPid) {
        uebersprungen += 1;
        hinweise.push(`${lg.bezeichnung}: kein Vorgänger gefunden.`);
        continue;
      }
      const p = personById.get(prevPid);
      if (!p || (p.abgang_voraussichtlich && p.abgang_voraussichtlich < paar.paar_ab)) {
        uebersprungen += 1;
        hinweise.push(`${lg.bezeichnung}: bisherige Lehrkraft (${p?.kuerzel ?? prevPid}) ist im Planjahr ausgeschieden.`);
        continue;
      }

      altSnapshot[lg.lerngruppe_id] = conn.db
        .select()
        .from(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_VORBELEGUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .all();

      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_VORBELEGUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .run();

      const zr = standardZeitraumFuerLerngruppe(lg, paar);
      assertZeitraumImPaar(zr.gilt_ab, zr.gilt_bis, paar, lg);
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: lg.lerngruppe_id,
          person_id: prevPid,
          ebene: EBENE_VORBELEGUNG,
          gilt_ab: zr.gilt_ab,
          gilt_bis: zr.gilt_bis,
          wochenstunden_ch: lg.wochenstunden_ch,
          deputat_stunden_ch: lg.wochenstunden_ch,
          doppelbesetzung: false,
          bemerkung: "Kontinuität aus Vorjahr",
          zeilenart: "geplant",
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
      nachherAlle.push(
        ...conn.db
          .select()
          .from(zuteilung)
          .where(
            and(
              eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
              eq(zuteilung.ebene, EBENE_VORBELEGUNG),
              eq(zuteilung.doppelbesetzung, false),
            ),
          )
          .all(),
      );
      vorbelegt += 1;
    }

    if (vorbelegt > 0) {
      erhoehePaarVersion(conn, paar, stand);
      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: params.benutzer_kennung,
          tabelle: "zuteilung",
          datensatz_id: paar.plan.plan_id,
          aktion: "uv_vorbelegung",
          alt_wert_json: JSON.stringify(altSnapshot),
          neu_wert_json: JSON.stringify({
            plan_id: paar.plan.plan_id,
            vorbelegt,
            undo_scope: undoScope,
            nachher_signatur: berechneEbenenSignatur(nachherAlle),
            rueckgaengig_gemacht: false,
          }),
        })
        .run();
    }

    return { vorbelegt, uebersprungen, hinweise };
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
  },
): void {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);
  withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    if (!abzug.personen.some((p) => p.person_id === params.person_id)) {
      throw new Fachfehler("Person nicht gefunden.", 404);
    }
    if (!abzug.faecher.some((f) => f.fach_id === params.fach_id)) {
      throw new Fachfehler("Fach nicht gefunden.", 404);
    }
    conn.db
      .insert(fachrahmen)
      .values({
        person_id: params.person_id,
        plan_id: paar.plan.plan_id,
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
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "fachrahmen",
        datensatz_id: `${paar.plan.plan_id}:${params.fach_id}:${params.person_id}`,
        aktion: "fachrahmen_gespeichert",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify(params),
      })
      .run();
  });
}

export function entferneFachrahmen(
  conn: FachwerkConnection,
  params: { plan_id: string; person_id: string; fach_id: string; stufe: string; benutzer_kennung?: string },
): void {
  const jetzt = new Date().toISOString();
  withImmediateTransaction(conn.sqlite, () => {
    const { paar } = assertPlanungUndPaar(conn, params.plan_id);
    conn.db
      .delete(fachrahmen)
      .where(
        and(
          eq(fachrahmen.plan_id, paar.plan.plan_id),
          eq(fachrahmen.person_id, params.person_id),
          eq(fachrahmen.fach_id, params.fach_id),
          eq(fachrahmen.stufe, params.stufe),
        ),
      )
      .run();
    // P2-17: Entfernen des Fachrahmens sauber im Änderungsprotokoll festhalten
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung ?? "schulleitung",
        tabelle: "fachrahmen",
        datensatz_id: `${paar.plan.plan_id}:${params.fach_id}:${params.person_id}`,
        aktion: "fachrahmen_entfernt",
        alt_wert_json: JSON.stringify(params),
        neu_wert_json: null,
      })
      .run();
  });
}

/** Schritt 3 & 6: Fachschaftsstatus setzen (inkl. Fach abschließen / wieder öffnen). */
export function setzeFachschaftsstatus(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    fach_id: string;
    status: "offen" | "vorlage_ausgegeben" | "eingelesen" | "entschieden";
    quelle_formular?: string | null;
    benutzer_kennung: string;
  },
): void {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);
  withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    if (!abzug.faecher.some((f) => f.fach_id === params.fach_id)) {
      throw new Fachfehler(`Fach nicht gefunden: ${params.fach_id}`, 404);
    }
    const altStatus = (abzug.fachschaftsstatus ?? []).find(
      (fs) => fs.plan_id === paar.plan.plan_id && fs.fach_id === params.fach_id,
    )?.status;
    const targetPlanIds = [
      paar.plan.plan_id,
      ...(paar.partner && paar.partner.art === "Planung" ? [paar.partner.plan_id] : []),
    ];
    for (const pid of targetPlanIds) {
      conn.db
        .insert(fachschaftsstatus)
        .values({
          plan_id: pid,
          fach_id: params.fach_id,
          status: params.status,
          eingereicht_am: params.status === "eingelesen" || params.status === "entschieden" ? stand : null,
          quelle_formular: params.quelle_formular ?? null,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .onConflictDoUpdate({
          target: [fachschaftsstatus.plan_id, fachschaftsstatus.fach_id],
          set: {
            status: params.status,
            eingereicht_am: params.status === "eingelesen" || params.status === "entschieden" ? stand : null,
            ...(params.quelle_formular !== undefined ? { quelle_formular: params.quelle_formular } : {}),
            stand,
          },
        })
        .run();
    }
    // P1-3: Wechsel auf/von „entschieden“ erhöht die Planstand-Version (so greift auch R1 bei offenen Varianten)
    if (params.status === "entschieden" || altStatus === "entschieden") {
      erhoehePaarVersion(conn, paar, stand);
    }
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "fachschaftsstatus",
        datensatz_id: `${paar.plan.plan_id}:${params.fach_id}`,
        aktion: "fachschaftsstatus_geaendert",
        alt_wert_json: altStatus ? JSON.stringify({ status: altStatus }) : null,
        neu_wert_json: JSON.stringify({ status: params.status, quelle_formular: params.quelle_formular ?? null }),
      })
      .run();
  });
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
} {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    assertFachNichtGesperrt(abzug, paar, params.fach_id);

    const paarLgMap = new Map(holeJahrespaarLerngruppen(abzug, paar).map((l) => [l.lerngruppe_id, l]));
    const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
    const personIds = new Set(abzug.personen.map((p) => p.person_id));

    let neuOderGeaendert = 0;
    let unveraendert = 0;
    let abweichungVorb = 0;
    let geschuetzteEnts = 0;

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

      const alleZ = conn.db
        .select()
        .from(zuteilung)
        .where(eq(zuteilung.lerngruppe_id, lg.lerngruppe_id))
        .all();
      const bestehendeEnts = alleZ.find((z) => z.ebene === EBENE_ENTSCHEIDUNG && !z.doppelbesetzung);
      const bestehendeVorb = alleZ.find((z) => z.ebene === EBENE_VORBELEGUNG && !z.doppelbesetzung);
      const bestehendeVorsch = alleZ.find((z) => z.ebene === EBENE_VORSCHLAG && !z.doppelbesetzung);

      if (bestehendeEnts) {
        geschuetzteEnts += 1;
      }
      const normBem = item.bemerkung?.trim() || null;
      if (
        bestehendeVorb &&
        ((item.person_id && item.person_id !== bestehendeVorb.person_id) || normBem !== null)
      ) {
        abweichungVorb += 1;
      }

      // P1-13: Bemerkung ohne Kürzel darf den bestehenden Vorschlag nicht löschen und muss idempotent sein!
      if (!item.person_id && normBem !== null) {
        if (bestehendeVorsch) {
          if ((bestehendeVorsch.bemerkung ?? null) === normBem) {
            unveraendert += 1;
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
          neuOderGeaendert += 1;
          continue;
        }
        // Kein bestehender Vorschlag: Hinweis als Klärungsnotiz in uv_konflikt_status sichern (idempotent)
        const hinweisKey = `UNBESETZTE_LERNGRUPPE|${lg.lerngruppe_id}|`;
        const exHinweis = conn.db
          .select()
          .from(uv_konflikt_status)
          .where(
            and(
              eq(uv_konflikt_status.plan_id, paar.plan.plan_id),
              eq(uv_konflikt_status.konflikt_key, hinweisKey),
            ),
          )
          .all()[0];
        // N1: Bereits auf „geklaert_bleibt_so“ gestellte Klärungsnotizen (deren Pflicht-Begründung von der SL
        // überschrieben wurde) sowie identische Notizen beim erneuten Rücklauf NICHT wieder öffnen!
        if (exHinweis && (exHinweis.status === "geklaert_bleibt_so" || (exHinweis.notiz ?? null) === normBem)) {
          unveraendert += 1;
          continue;
        }
        conn.db
          .insert(uv_konflikt_status)
          .values({
            plan_id: paar.plan.plan_id,
            konflikt_key: hinweisKey,
            lerngruppe_id: lg.lerngruppe_id,
            status: "in_klaerung",
            notiz: normBem,
            aktualisiert_am: jetzt,
            benutzer_kennung: params.benutzer_kennung,
          })
          .onConflictDoUpdate({
            target: [uv_konflikt_status.plan_id, uv_konflikt_status.konflikt_key],
            set: {
              status: "in_klaerung",
              notiz: normBem,
              aktualisiert_am: jetzt,
              benutzer_kennung: params.benutzer_kennung,
            },
          })
          .run();
        neuOderGeaendert += 1;
        continue;
      }

      // Idempotenz-Prüfung: identische Person + Bemerkung -> 0 Änderungen!
      const gleich =
        (bestehendeVorsch?.person_id ?? null) === (item.person_id ?? null) &&
        (bestehendeVorsch?.bemerkung ?? null) === normBem;
      if (gleich) {
        unveraendert += 1;
        continue;
      }

      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_VORSCHLAG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .run();

      if (item.person_id) {
        const zr = standardZeitraumFuerLerngruppe(lg, paar);
        assertZeitraumImPaar(zr.gilt_ab, zr.gilt_bis, paar, lg);
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: lg.lerngruppe_id,
            person_id: item.person_id,
            ebene: EBENE_VORSCHLAG,
            gilt_ab: zr.gilt_ab,
            gilt_bis: zr.gilt_bis,
            wochenstunden_ch: lg.wochenstunden_ch,
            deputat_stunden_ch: lg.wochenstunden_ch,
            doppelbesetzung: false,
            bemerkung: normBem,
            zeilenart: "geplant",
            erfasst_quelle: params.quelle_formular,
            stand,
          })
          .run();
      }
      neuOderGeaendert += 1;
    }

    // R1: Status „eingelesen“ nur auf Pläne im Status „Planung“ schreiben!
    const targetPlanIds = [
      paar.plan.plan_id,
      ...(paar.partner && paar.partner.art === "Planung" ? [paar.partner.plan_id] : []),
    ];
    for (const pid of targetPlanIds) {
      conn.db
        .insert(fachschaftsstatus)
        .values({
          plan_id: pid,
          fach_id: params.fach_id,
          status: "eingelesen",
          eingereicht_am: stand,
          quelle_formular: params.quelle_formular,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .onConflictDoUpdate({
          target: [fachschaftsstatus.plan_id, fachschaftsstatus.fach_id],
          set: {
            status: "eingelesen",
            eingereicht_am: stand,
            quelle_formular: params.quelle_formular,
            stand,
          },
        })
        .run();
    }

    if (neuOderGeaendert > 0) {
      erhoehePaarVersion(conn, paar, stand);
      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: params.benutzer_kennung,
          tabelle: "zuteilung",
          datensatz_id: `${paar.plan.plan_id}:${params.fach_id}`,
          aktion: "fachschaftsvorschlag_uebernommen",
          alt_wert_json: null,
          neu_wert_json: JSON.stringify({
            fach_id: params.fach_id,
            quelle_formular: params.quelle_formular,
            neu_oder_geaendert: neuOderGeaendert,
            unveraendert,
            abweichung_von_vorbelegung: abweichungVorb,
            geschuetzte_entscheidungen: geschuetzteEnts,
          }),
        })
        .run();
    }

    return {
      neu_oder_geaendert: neuOderGeaendert,
      unveraendert,
      abweichung_von_vorbelegung: abweichungVorb,
      geschuetzte_entscheidungen: geschuetzteEnts,
    };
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
): { ok: true; undo_log_id: string } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    const paarLgs = holeJahrespaarLerngruppen(abzug, paar);
    const lg = paarLgs.find((l) => l.lerngruppe_id === params.lerngruppe_id);
    if (!lg) throw new Fachfehler("Lerngruppe gehört nicht zum Planungs-Jahrespaar.", 404);
    assertLerngruppeSchreibbar(abzug, lg);
    const aufg = abzug.aufgaben.find((a) => a.aufgabe_id === lg.aufgabe_id);
    if (aufg?.fach_id) assertFachNichtGesperrt(abzug, paar, aufg.fach_id);

    const alleVorherZeilen = conn.db
      .select()
      .from(zuteilung)
      .where(eq(zuteilung.lerngruppe_id, lg.lerngruppe_id))
      .all();

    const istDoppelAktion =
      params.aktion === "doppelbesetzung_setzen" || params.aktion === "doppelbesetzung_entfernen";
    const undoScope: UndoScope = {
      ebene: EBENE_ENTSCHEIDUNG,
      doppelbesetzung: istDoppelAktion,
    };
    const vorherScopeZeilen = alleVorherZeilen.filter(
      (z) => z.ebene === undoScope.ebene && z.doppelbesetzung === undoScope.doppelbesetzung,
    );

    const stdZr = standardZeitraumFuerLerngruppe(lg, paar);
    const giltAb = params.gilt_ab ?? stdZr.gilt_ab;
    const giltBis = params.gilt_bis ?? stdZr.gilt_bis;

    if (params.aktion === "zurueck_auf_vorschlag") {
      // P2-13: Nur Haupt-Entscheidung zurücknehmen, bewusst angelegte Doppelbesetzungen bleiben erhalten
      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .run();
    } else if (params.aktion === "doppelbesetzung_entfernen") {
      if (!params.person_id) throw new Fachfehler("Person für Doppelbesetzung fehlt.", 400);
      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.person_id, params.person_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, true),
          ),
        )
        .run();
    } else if (params.aktion === "doppelbesetzung_setzen") {
      assertZeitraumImPaar(giltAb, giltBis, paar, lg);
      if (!params.person_id || !abzug.personen.some((p) => p.person_id === params.person_id)) {
        throw new Fachfehler("Gültige Person für Doppelbesetzung erforderlich.", 400);
      }
      // P1-5 & N3: Ablehnen, wenn die Person in diesem Zeitraum bereits Hauptbesetzung derselben Lerngruppe ist
      // (geprüft über ALLE effektiven Zeitscheiben des Jahrespaars, inkl. Partner-Halbjahr und aller Ebenen!)
      const effektiveHaupt = berechneEffektiveZeitscheiben(
        alleVorherZeilen.map((z) => ({
          lerngruppe_id: z.lerngruppe_id,
          person_id: z.person_id,
          ebene: z.ebene,
          gilt_ab: z.gilt_ab,
          gilt_bis: z.gilt_bis,
          wochenstunden_ch: z.wochenstunden_ch,
          deputat_stunden_ch: z.deputat_stunden_ch,
          doppelbesetzung: z.doppelbesetzung,
          bemerkung: z.bemerkung,
        })),
        paar.paar_ab,
        paar.paar_bis,
        false,
      );
      const istSchonHaupt = effektiveHaupt.some(
        (z) => z.person_id === params.person_id && z.gilt_ab <= giltBis && z.gilt_bis >= giltAb,
      );
      if (istSchonHaupt) {
        throw new Fachfehler(
          "Diese Person ist bereits als Hauptbesetzung dieser Lerngruppe eingetragen und kann nicht zugleich Doppelbesetzung sein.",
          409,
          "DOPPELBESETZUNG_GLEICHE_PERSON",
        );
      }
      const depCh = params.deputat_stunden_ch ?? lg.wochenstunden_ch;
      if (depCh <= 0 || depCh > 3000) throw new Fachfehler("Ungültige Stundenzahl für Doppelbesetzung.", 400);

      // N5: Bestehende Doppelbesetzungs-Zeilen derselben Person im Zeitraum split-sicher zuschneiden,
      // damit niemals zwei überlappende Doppelbesetzungen derselben Person entstehen!
      const bisherDoppelPerson = alleVorherZeilen.filter(
        (z) => z.doppelbesetzung && z.ebene === EBENE_ENTSCHEIDUNG && z.person_id === params.person_id,
      );
      const restDoppel: Array<typeof zuteilung.$inferInsert> = [];
      for (const seg of bisherDoppelPerson) {
        const teile = schneideIntervallAus(
          {
            lerngruppe_id: seg.lerngruppe_id,
            person_id: seg.person_id,
            ebene: seg.ebene,
            gilt_ab: seg.gilt_ab,
            gilt_bis: seg.gilt_bis,
            wochenstunden_ch: seg.wochenstunden_ch,
            deputat_stunden_ch: seg.deputat_stunden_ch,
            doppelbesetzung: true,
            bemerkung: seg.bemerkung,
          },
          giltAb,
          giltBis,
        );
        for (const t of teile) {
          restDoppel.push({
            lerngruppe_id: t.lerngruppe_id,
            person_id: t.person_id,
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: t.gilt_ab,
            gilt_bis: t.gilt_bis,
            wochenstunden_ch: t.wochenstunden_ch,
            deputat_stunden_ch: t.deputat_stunden_ch,
            doppelbesetzung: true,
            bemerkung: t.bemerkung ?? null,
            zeilenart: "geplant",
            erfasst_quelle: "Schulleitung",
            stand,
          });
        }
      }
      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.person_id, params.person_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, true),
          ),
        )
        .run();
      for (const rd of restDoppel) {
        conn.db.insert(zuteilung).values(rd).run();
      }
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: lg.lerngruppe_id,
          person_id: params.person_id,
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: giltAb,
          gilt_bis: giltBis,
          wochenstunden_ch: depCh,
          deputat_stunden_ch: depCh,
          doppelbesetzung: true,
          bemerkung: params.bemerkung?.trim() || null,
          zeilenart: "geplant",
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    } else {
      // aktion === "setzen"
      assertZeitraumImPaar(giltAb, giltBis, paar, lg);
      if (params.person_id && !abzug.personen.some((p) => p.person_id === params.person_id)) {
        throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
      }
      // P2-2: Prüfen, ob dieselbe Person ab giltAb bereits als Doppelbesetzung auf derselben Ebene eingetragen ist (verhindert rohe PK-Ausnahme)
      if (
        params.person_id &&
        alleVorherZeilen.some(
          (z) =>
            z.doppelbesetzung &&
            z.ebene === EBENE_ENTSCHEIDUNG &&
            z.person_id === params.person_id &&
            z.gilt_ab <= giltBis &&
            z.gilt_bis >= giltAb,
        )
      ) {
        throw new Fachfehler(
          "Diese Person ist im gewählten Zeitraum bereits als Doppelbesetzung dieser Lerngruppe eingetragen – bitte zuerst die Doppelbesetzung entfernen.",
          409,
          "KONFLIKT_MIT_DOPPELBESETZUNG",
        );
      }
      const depCh = params.deputat_stunden_ch ?? lg.wochenstunden_ch;
      if (depCh <= 0 || depCh > 3000) throw new Fachfehler("Ungültige Deputatsstunden.", 400);

      // Bestehende Haupt-Entscheidungen im Zielzeitraum split-sicher kürzen (erhält z. B. 1. HJ bei Wechsel ab 1.2.!)
      const bisherEnts = alleVorherZeilen.filter(
        (z) => z.ebene === EBENE_ENTSCHEIDUNG && !z.doppelbesetzung,
      );
      // Falls noch keine Entscheidung existiert, aber wir erst ab Mitte des Jahres wechseln (giltAb > stdZr.gilt_ab),
      // die bisher wirksame Vorbelegung/Vorschlag für den vorherigen Abschnitt als Entscheidung einfrieren!
      let basisSegmente = bisherEnts;
      if (basisSegmente.length === 0 && giltAb > stdZr.gilt_ab) {
        const vorb = alleVorherZeilen.filter((z) => z.ebene === EBENE_VORBELEGUNG && !z.doppelbesetzung);
        const vorsch = alleVorherZeilen.filter((z) => z.ebene === EBENE_VORSCHLAG && !z.doppelbesetzung);
        const quelle = vorb.length > 0 ? vorb : vorsch;
        basisSegmente = quelle.map((q) => ({
          ...q,
          ebene: EBENE_ENTSCHEIDUNG,
          zeilenart: "geplant",
          erfasst_quelle: "Schulleitung",
          stand,
        }));
      }

      const restSegmente: Array<typeof zuteilung.$inferInsert> = [];
      for (const seg of basisSegmente) {
        const teile = schneideIntervallAus(
          {
            lerngruppe_id: seg.lerngruppe_id,
            person_id: seg.person_id,
            ebene: seg.ebene,
            gilt_ab: seg.gilt_ab,
            gilt_bis: seg.gilt_bis,
            wochenstunden_ch: seg.wochenstunden_ch,
            deputat_stunden_ch: seg.deputat_stunden_ch,
            doppelbesetzung: seg.doppelbesetzung,
            bemerkung: seg.bemerkung,
          },
          giltAb,
          giltBis,
        );
        for (const t of teile) {
          restSegmente.push({
            lerngruppe_id: t.lerngruppe_id,
            person_id: t.person_id,
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: t.gilt_ab,
            gilt_bis: t.gilt_bis,
            wochenstunden_ch: t.wochenstunden_ch,
            deputat_stunden_ch: t.deputat_stunden_ch,
            doppelbesetzung: false,
            bemerkung: t.bemerkung ?? null,
            zeilenart: "geplant",
            erfasst_quelle: "Schulleitung",
            stand,
          });
        }
      }

      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .run();

      for (const rs of restSegmente) {
        conn.db.insert(zuteilung).values(rs).run();
      }
      if (params.person_id) {
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: lg.lerngruppe_id,
            person_id: params.person_id,
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: giltAb,
            gilt_bis: giltBis,
            wochenstunden_ch: lg.wochenstunden_ch,
            deputat_stunden_ch: depCh,
            doppelbesetzung: false,
            bemerkung: params.bemerkung?.trim() || null,
            zeilenart: "geplant",
            erfasst_quelle: "Schulleitung",
            stand,
          })
          .run();
      }
    }

    const nachherScopeZeilen = conn.db
      .select()
      .from(zuteilung)
      .where(
        and(
          eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
          eq(zuteilung.ebene, undoScope.ebene),
          eq(zuteilung.doppelbesetzung, undoScope.doppelbesetzung),
        ),
      )
      .all();

    erhoehePaarVersion(conn, paar, stand);
    const logId = newId("LOG");
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: logId,
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "zuteilung",
        datensatz_id: lg.lerngruppe_id,
        aktion: params.aktion === "zurueck_auf_vorschlag" ? "uv_zurueck_auf_vorschlag" : "uv_entscheidung",
        alt_wert_json: JSON.stringify({ [lg.lerngruppe_id]: vorherScopeZeilen }),
        neu_wert_json: JSON.stringify({
          plan_id: paar.plan.plan_id,
          lerngruppe_id: lg.lerngruppe_id,
          aktion: params.aktion,
          person_id: params.person_id ?? null,
          gilt_ab: giltAb,
          gilt_bis: giltBis,
          undo_scope: undoScope,
          nachher_signatur: berechneEbenenSignatur(nachherScopeZeilen),
          rueckgaengig_gemacht: false,
        }),
      })
      .run();

    return { ok: true, undo_log_id: logId };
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
): { ok: true; undo_log_id: string } {
  if (params.lerngruppe_a_id === params.lerngruppe_b_id) {
    throw new Fachfehler("Für einen 1:1-Tausch müssen zwei unterschiedliche Lerngruppen gewählt werden.", 400);
  }
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    const paarLgMap = new Map(holeJahrespaarLerngruppen(abzug, paar).map((l) => [l.lerngruppe_id, l]));
    const lgA = paarLgMap.get(params.lerngruppe_a_id);
    const lgB = paarLgMap.get(params.lerngruppe_b_id);
    if (!lgA || !lgB) throw new Fachfehler("Mindestens eine Lerngruppe gehört nicht zum Planungs-Jahrespaar.", 404);

    for (const lg of [lgA, lgB]) {
      assertLerngruppeSchreibbar(abzug, lg);
      const aufg = abzug.aufgaben.find((a) => a.aufgabe_id === lg.aufgabe_id);
      if (aufg?.fach_id) assertFachNichtGesperrt(abzug, paar, aufg.fach_id);
    }

    const wirksam = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id);
    const wA = wirksam.find((w) => w.lerngruppe.lerngruppe_id === lgA.lerngruppe_id && !w.zuteilung.doppelbesetzung);
    const wB = wirksam.find((w) => w.lerngruppe.lerngruppe_id === lgB.lerngruppe_id && !w.zuteilung.doppelbesetzung);
    if (!wA || !wB) {
      throw new Fachfehler("Beide Lerngruppen benötigen für den 1:1-Tausch eine aktive Hauptbesetzung.", 400);
    }
    if (wA.zuteilung.person_id === wB.zuteilung.person_id) {
      throw new Fachfehler("Beide Lerngruppen sind bereits derselben Person zugeteilt.", 400);
    }

    const undoScope: UndoScope = { ebene: EBENE_ENTSCHEIDUNG, doppelbesetzung: false };
    const altA = conn.db
      .select()
      .from(zuteilung)
      .where(
        and(
          eq(zuteilung.lerngruppe_id, lgA.lerngruppe_id),
          eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
          eq(zuteilung.doppelbesetzung, false),
        ),
      )
      .all();
    const altB = conn.db
      .select()
      .from(zuteilung)
      .where(
        and(
          eq(zuteilung.lerngruppe_id, lgB.lerngruppe_id),
          eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
          eq(zuteilung.doppelbesetzung, false),
        ),
      )
      .all();

    // R4 & P1-6: 1:1-Tausch wirkt IMMER gezielt auf das aktive Halbjahr (paar.plan.gilt_ab..gilt_bis),
    // friert ggf. den nicht getauschten Jahresabschnitt aus Vorbelegung/Vorschlag ein und erhält Teilung, Deputat & Bemerkung!
    const setNeu = (
      lg: LerngruppeRec,
      aktZ: ZuteilungRec,
      neuPersonId: string,
      altEnts: Array<typeof zuteilung.$inferSelect>,
    ) => {
      const stdZr = standardZeitraumFuerLerngruppe(lg, paar);
      const cutAb = paar.plan.gilt_ab > stdZr.gilt_ab ? paar.plan.gilt_ab : stdZr.gilt_ab;
      const cutBis = paar.plan.gilt_bis < stdZr.gilt_bis ? paar.plan.gilt_bis : stdZr.gilt_bis;
      assertZeitraumImPaar(cutAb, cutBis, paar, lg);

      // Falls für diese Lerngruppe im anderen Halbjahr noch keine SL-Entscheidung vorlag (nur Vorbelegung/Vorschlag),
      // die bisher wirksamen Zeitscheiben außerhalb des getauschten Halbjahrs als Basis erhalten!
      const alleLgZuts = conn.db
        .select()
        .from(zuteilung)
        .where(eq(zuteilung.lerngruppe_id, lg.lerngruppe_id))
        .all();
      const effektiveBasis = berechneEffektiveZeitscheiben(
        alleLgZuts.map((z) => ({
          lerngruppe_id: z.lerngruppe_id,
          person_id: z.person_id,
          ebene: z.ebene,
          gilt_ab: z.gilt_ab,
          gilt_bis: z.gilt_bis,
          wochenstunden_ch: z.wochenstunden_ch,
          deputat_stunden_ch: z.deputat_stunden_ch,
          doppelbesetzung: z.doppelbesetzung,
          bemerkung: z.bemerkung,
        })),
        stdZr.gilt_ab,
        stdZr.gilt_bis,
        false,
      );
      const basisFuerSchnitt =
        altEnts.length > 0 &&
        effektiveBasis.every((eb) =>
          altEnts.some((ae) => ae.gilt_ab <= eb.gilt_ab && ae.gilt_bis >= eb.gilt_bis),
        )
          ? altEnts
          : effektiveBasis;

      // P2-2: Prüfen, ob neuPersonId im Tauschzeitraum bereits Doppelbesetzung ist
      const doppelKonflikt = conn.db
        .select()
        .from(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.person_id, neuPersonId),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, true),
          ),
        )
        .all()
        .some((d) => d.gilt_ab <= cutBis && d.gilt_bis >= cutAb);
      if (doppelKonflikt) {
        throw new Fachfehler(
          `Tausch nicht möglich: Zielperson ist in ${lg.bezeichnung} bereits als Doppelbesetzung eingetragen.`,
          409,
          "KONFLIKT_MIT_DOPPELBESETZUNG",
        );
      }

      const restSegmente: Array<typeof zuteilung.$inferInsert> = [];
      for (const seg of basisFuerSchnitt) {
        const teile = schneideIntervallAus(
          {
            lerngruppe_id: seg.lerngruppe_id,
            person_id: seg.person_id,
            ebene: seg.ebene,
            gilt_ab: seg.gilt_ab,
            gilt_bis: seg.gilt_bis,
            wochenstunden_ch: seg.wochenstunden_ch,
            deputat_stunden_ch: seg.deputat_stunden_ch,
            doppelbesetzung: seg.doppelbesetzung,
            bemerkung: seg.bemerkung,
          },
          cutAb,
          cutBis,
        );
        for (const t of teile) {
          restSegmente.push({
            lerngruppe_id: t.lerngruppe_id,
            person_id: t.person_id,
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: t.gilt_ab,
            gilt_bis: t.gilt_bis,
            wochenstunden_ch: t.wochenstunden_ch,
            deputat_stunden_ch: t.deputat_stunden_ch,
            doppelbesetzung: false,
            bemerkung: t.bemerkung ?? null,
            zeilenart: "geplant",
            erfasst_quelle: "Schulleitung",
            stand,
          });
        }
      }

      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lg.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .run();

      for (const rs of restSegmente) {
        conn.db.insert(zuteilung).values(rs).run();
      }
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: lg.lerngruppe_id,
          person_id: neuPersonId,
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: cutAb,
          gilt_bis: cutBis,
          wochenstunden_ch: lg.wochenstunden_ch,
          deputat_stunden_ch: aktZ.deputat_stunden_ch,
          doppelbesetzung: false,
          bemerkung: params.bemerkung?.trim() || aktZ.bemerkung || "1:1-Tausch im UV-Abgleich",
          zeilenart: "geplant",
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    };

    setNeu(lgA, wA.zuteilung, wB.zuteilung.person_id, altA);
    setNeu(lgB, wB.zuteilung, wA.zuteilung.person_id, altB);

    const nachherAlle = [
      ...conn.db
        .select()
        .from(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lgA.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .all(),
      ...conn.db
        .select()
        .from(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lgB.lerngruppe_id),
            eq(zuteilung.ebene, EBENE_ENTSCHEIDUNG),
            eq(zuteilung.doppelbesetzung, false),
          ),
        )
        .all(),
    ];

    erhoehePaarVersion(conn, paar, stand);
    const logId = newId("LOG");
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: logId,
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "zuteilung",
        datensatz_id: `${lgA.lerngruppe_id}<->${lgB.lerngruppe_id}`,
        aktion: "uv_tausch",
        alt_wert_json: JSON.stringify({ [lgA.lerngruppe_id]: altA, [lgB.lerngruppe_id]: altB }),
        neu_wert_json: JSON.stringify({
          plan_id: paar.plan.plan_id,
          lerngruppe_a_id: lgA.lerngruppe_id,
          lerngruppe_b_id: lgB.lerngruppe_id,
          undo_scope: undoScope,
          nachher_signatur: berechneEbenenSignatur(nachherAlle),
          rueckgaengig_gemacht: false,
        }),
      })
      .run();

    return { ok: true, undo_log_id: logId };
  });
}

/** Sucht in SQL (ohne 30er-Limit, deterministisch per rowid DESC, P2-3) die offenen Undo-Kandidaten für das Planungs-Paar. */
function findeOffeneUndoKandidaten(
  conn: FachwerkConnection,
  paar: JahrespaarInfo,
): Array<{
  log_id: string;
  aktion: string;
  datensatz_id: string;
  alt_wert_json: string;
  neu_wert_json: string;
}> {
  const paarIds = [
    paar.plan.plan_id,
    ...(paar.partner && paar.partner.art === "Planung" ? [paar.partner.plan_id] : []),
  ];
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
    .all(...paarIds) as Array<{
    log_id: string;
    aktion: string;
    datensatz_id: string;
    alt_wert_json: string;
    neu_wert_json: string;
  }>;
}

/** Prüft, ob für das Planjahr eine tatsächlich anwendbare rückgängig machbare UV-Aktion vorliegt (R6). */
export function hatRueckgaengigeUvAktion(conn: FachwerkConnection, planId: string): boolean {
  const abzug = ladePlanAbzugAusDb(conn.db);
  const paar = ermittleJahrespaar(abzug, planId);
  if (!paar || !paar.ist_planung) return false;
  const personIds = new Set(abzug.personen.map((p) => p.person_id));
  const lgIdsExist = new Set(abzug.lerngruppen.map((l) => l.lerngruppe_id));
  const kandidaten = findeOffeneUndoKandidaten(conn, paar);
  for (const cand of kandidaten) {
    try {
      const snapshot = JSON.parse(cand.alt_wert_json) as Record<string, Array<{ person_id: string }>>;
      const meta = JSON.parse(cand.neu_wert_json) as {
        undo_scope?: UndoScope;
        nachher_signatur?: string;
        aktion?: string;
      };
      const allePersonenDa = Object.values(snapshot)
        .flat()
        .every((z) => personIds.has(z.person_id));
      const alleLgsDa = Object.keys(snapshot).every((id) => lgIdsExist.has(id));
      if (!allePersonenDa || !alleLgsDa) continue;
      if (typeof meta.nachher_signatur === "string") {
        const scope: UndoScope = meta.undo_scope ?? {
          ebene: cand.aktion === "uv_vorbelegung" ? EBENE_VORBELEGUNG : EBENE_ENTSCHEIDUNG,
          doppelbesetzung:
            meta.aktion === "doppelbesetzung_setzen" || meta.aktion === "doppelbesetzung_entfernen",
        };
        const aktZeilen = abzug.zuteilungen.filter(
          (z) =>
            Object.prototype.hasOwnProperty.call(snapshot, z.lerngruppe_id) &&
            z.ebene === scope.ebene &&
            z.doppelbesetzung === scope.doppelbesetzung,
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
): { rueckgaengig_log_id: string; aktion: string; wiederhergestellte_lerngruppen: number } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  // R6: Ergebnis-Union innerhalb der Transaktion, damit das Markieren verwaister/konfliktbehafteter
  // Top-Einträge dauerhaft committet wird (kein Rollback in eine endlose 409-Sackgasse!)
  const ergebnis = withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
    const kandidaten = findeOffeneUndoKandidaten(conn, paar);
    if (kandidaten.length === 0) {
      return {
        ok: false as const,
        status: 404,
        code: "UNDO_LEER",
        message: "Keine rückgängig machbare UV-Handlung in diesem Planjahr vorhanden.",
      };
    }

    const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));
    const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
    const personIds = new Set(abzug.personen.map((p) => p.person_id));

    const markiereUebersprungen = (cand: (typeof kandidaten)[number], grund: string) => {
      const m = JSON.parse(cand.neu_wert_json) as Record<string, unknown>;
      m.rueckgaengig_gemacht = true;
      m.uebersprungen_grund = grund;
      conn.db
        .update(aenderungsprotokoll)
        .set({ neu_wert_json: JSON.stringify(m) })
        .where(eq(aenderungsprotokoll.log_id, cand.log_id))
        .run();
    };

    let gewaehlt: (typeof kandidaten)[number] | null = null;
    for (const cand of kandidaten) {
      const snap = JSON.parse(cand.alt_wert_json) as Record<string, Array<typeof zuteilung.$inferInsert>>;
      const allePersonenDa = Object.values(snap)
        .flat()
        .every((z) => personIds.has(z.person_id));
      const alleLgsDa = Object.keys(snap).every((id) => lgById.has(id));
      if (!allePersonenDa || !alleLgsDa) {
        markiereUebersprungen(cand, !allePersonenDa ? "person_geloescht" : "lerngruppe_geloescht");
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

    const snapshot = JSON.parse(gewaehlt.alt_wert_json) as Record<string, Array<typeof zuteilung.$inferInsert>>;
    const meta = JSON.parse(gewaehlt.neu_wert_json) as {
      undo_scope?: UndoScope;
      nachher_signatur?: string;
      aktion?: string;
      [k: string]: unknown;
    };
    const lgIds = Object.keys(snapshot);

    const scope: UndoScope = meta.undo_scope ?? {
      ebene: gewaehlt.aktion === "uv_vorbelegung" ? EBENE_VORBELEGUNG : EBENE_ENTSCHEIDUNG,
      doppelbesetzung:
        meta.aktion === "doppelbesetzung_setzen" || meta.aktion === "doppelbesetzung_entfernen",
    };

    for (const lgId of lgIds) {
      const lg = lgById.get(lgId)!;
      assertLerngruppeSchreibbar(abzug, lg);
      const aufg = aufgabeById.get(lg.aufgabe_id);
      if (aufg?.fach_id) assertFachNichtGesperrt(abzug, paar, aufg.fach_id);
      for (const z of snapshot[lgId] ?? []) {
        if (z.ebene === scope.ebene && Boolean(z.doppelbesetzung) === scope.doppelbesetzung) {
          assertZeitraumImPaar(z.gilt_ab, z.gilt_bis, paar, lg);
        }
      }
    }

    // P1-2 & R6: Prüfen, ob sich die betroffene Ebene seit der Handlung anderweitig verändert hat (z. B. Delta-Variante).
    // Falls ja: Eintrag dauerhaft als übersprungen markieren und committen, dann 409 werfen -> ältere Aktionen bleiben erreichbar!
    if (typeof meta.nachher_signatur === "string") {
      const aktuellScopeZeilen: Array<typeof zuteilung.$inferSelect> = [];
      for (const lgId of lgIds) {
        aktuellScopeZeilen.push(
          ...conn.db
            .select()
            .from(zuteilung)
            .where(
              and(
                eq(zuteilung.lerngruppe_id, lgId),
                eq(zuteilung.ebene, scope.ebene),
                eq(zuteilung.doppelbesetzung, scope.doppelbesetzung),
              ),
            )
            .all(),
        );
      }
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
      conn.db
        .delete(zuteilung)
        .where(
          and(
            eq(zuteilung.lerngruppe_id, lgId),
            eq(zuteilung.ebene, scope.ebene),
            eq(zuteilung.doppelbesetzung, scope.doppelbesetzung),
          ),
        )
        .run();
      for (const z of altZeilen) {
        if (z.ebene !== scope.ebene || Boolean(z.doppelbesetzung) !== scope.doppelbesetzung) continue;
        conn.db.insert(zuteilung).values(z).run();
      }
    }

    meta.rueckgaengig_gemacht = true;
    meta.rueckgaengig_am = jetzt;
    conn.db
      .update(aenderungsprotokoll)
      .set({ neu_wert_json: JSON.stringify(meta) })
      .where(eq(aenderungsprotokoll.log_id, gewaehlt.log_id))
      .run();

    erhoehePaarVersion(conn, paar, stand);
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "zuteilung",
        datensatz_id: gewaehlt.datensatz_id,
        aktion: "uv_rueckgaengig",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ ursprung_log_id: gewaehlt.log_id, lerngruppen: lgIds.length }),
      })
      .run();

    return {
      ok: true as const,
      rueckgaengig_log_id: gewaehlt.log_id,
      aktion: gewaehlt.aktion,
      wiederhergestellte_lerngruppen: lgIds.length,
    };
  });

  if (!ergebnis.ok) {
    throw new Fachfehler(ergebnis.message, ergebnis.status, ergebnis.code);
  }
  return {
    rueckgaengig_log_id: ergebnis.rueckgaengig_log_id,
    aktion: ergebnis.aktion,
    wiederhergestellte_lerngruppen: ergebnis.wiederhergestellte_lerngruppen,
  };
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
  const jetzt = new Date().toISOString();
  withImmediateTransaction(conn.sqlite, () => {
    const { abzug, paar } = assertPlanungUndPaar(conn, params.plan_id);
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
        .where(
          and(
            eq(uv_konflikt_status.plan_id, paar.plan.plan_id),
            eq(uv_konflikt_status.konflikt_key, cleanKey),
          ),
        )
        .run();
      return;
    }

    conn.db
      .insert(uv_konflikt_status)
      .values({
        plan_id: paar.plan.plan_id,
        konflikt_key: cleanKey,
        lerngruppe_id: params.lerngruppe_id ?? null,
        status: params.status,
        notiz: cleanNotiz,
        aktualisiert_am: jetzt,
        benutzer_kennung: params.benutzer_kennung,
      })
      .onConflictDoUpdate({
        target: [uv_konflikt_status.plan_id, uv_konflikt_status.konflikt_key],
        set: {
          status: params.status,
          notiz: cleanNotiz,
          aktualisiert_am: jetzt,
          benutzer_kennung: params.benutzer_kennung,
        },
      })
      .run();
  });
}
