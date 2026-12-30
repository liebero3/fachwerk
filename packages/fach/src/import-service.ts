import crypto from "node:crypto";
import path from "node:path";
import { sql } from "drizzle-orm";
import {
  aenderungsprotokoll,
  aufgabe,
  bedarf,
  besetzungsvorgang,
  createVerifiedBackup,
  einsatz,
  eingangsprognose,
  fach,
  fach_extern,
  fachrahmen,
  fachschaftsstatus,
  gvp_fassung,
  import_entwurf,
  jahrgangsgeruest,
  kapazitaet,
  klasse_extern,
  lerngruppe,
  newId,
  normalisiereAnrechnungTopf,
  person,
  person_extern,
  person_qualifikation,
  planstand,
  prognoseszenario,
  qualifikation,
  qualifikation_extern,
  rueckmeldung,
  schule_einstellung,
  schulprogrammziel,
  stundentafel,
  svws_berichtigung,
  toCentihours,
  uebergangsannahme,
  uv_fassung,
  uv_konflikt_status,
  variante_aenderung,
  vereinbarung,
  voraussetzung,
  withImmediateTransaction,
  wunsch,
  zuteilung,
  type FachwerkConnection,
  type FachwerkDb,
  type ImportPaketV1,
  type ImportWarnung,
} from "@fachwerk/schema";
import { holeAbzugGepuffert } from "./abzug-puffer.ts";
import { berechneVereinbarungInhaltHash } from "@fachwerk/portal-paket";
import { Fachfehler } from "./validierung.ts";
import type { PlanAbzug } from "./types.ts";

/** R8: Extrahiert Basis-Schlüssel vor `_TG_` für Teilgruppen einer Klasse/Fach/Kursart. */
function extrahiereTeilgruppenBasis(svwsKey: string): string | null {
  const m = /^(KV_\d+_\d+_[^_|]+)_TG_/.exec(svwsKey);
  return m ? m[1]! : null;
}

function extrahiereBloomFilter(svwsLgId: string | null | undefined): string | null {
  if (!svwsLgId) return null;
  const m = /\|BF:([0-9a-f]{32})$/.exec(svwsLgId);
  return m ? m[1]! : null;
}

function bloomJaccard(hexA: string, hexB: string): number {
  let inter = 0;
  let union = 0;
  for (let i = 0; i < 32; i += 2) {
    const a = Number.parseInt(hexA.slice(i, i + 2), 16);
    const b = Number.parseInt(hexB.slice(i, i + 2), 16);
    let x = a & b;
    while (x) {
      inter += x & 1;
      x >>>= 1;
    }
    let y = a | b;
    while (y) {
      union += y & 1;
      y >>>= 1;
    }
  }
  return union === 0 ? 0 : inter / union;
}

/**
 * R8 & P2-15: Ordnet eingehende Teilgruppen derselben Klasse/Fach/Kursart über die größte
 * Schnittmenge (128-Bit-Bloom-Filter, ohne Schüler-IDs) stabil an bestehende Lerngruppen-IDs.
 * Bei Gleichstand entscheidet die bisherige Lehrkraft; bleibt ein echter Gleichstand, wird er gemeldet.
 */
function loeseTeilgruppenZuordnung(
  planId: string,
  eingehend: ImportPaketV1["lerngruppen"],
  bestehend: Array<{ lerngruppe_id: string; svws_lerngruppe_id: string | null; hauptPersonIds: Set<string> }>,
  svwsPersonZuPid: Map<number, string>,
): { lgIdBySvwsKey: Map<string, string>; unklareBasen: string[] } {
  const lgIdBySvwsKey = new Map<string, string>();
  const unklareBasen: string[] = [];

  // Bestehende Teilgruppen nach Basis-Präfix gruppieren
  const altByBasis = new Map<
    string,
    Array<{ lerngruppe_id: string; bf: string | null; hauptPersonIds: Set<string> }>
  >();
  const prefix = `LG_${planId}_`;
  for (const b of bestehend) {
    if (!b.lerngruppe_id.startsWith(prefix)) continue;
    const rawKey = b.lerngruppe_id.slice(prefix.length);
    const basis = extrahiereTeilgruppenBasis(rawKey);
    if (!basis) continue;
    const arr = altByBasis.get(basis) ?? [];
    arr.push({
      lerngruppe_id: b.lerngruppe_id,
      bf: extrahiereBloomFilter(b.svws_lerngruppe_id),
      hauptPersonIds: b.hauptPersonIds,
    });
    altByBasis.set(basis, arr);
  }

  // Eingehende Teilgruppen nach Basis-Präfix gruppieren
  const neuByBasis = new Map<string, ImportPaketV1["lerngruppen"]>();
  for (const lg of eingehend) {
    const basis = extrahiereTeilgruppenBasis(lg.svws_key);
    if (!basis || !lg.teilgruppen_bf) {
      lgIdBySvwsKey.set(lg.svws_key, `LG_${planId}_${lg.svws_key}`);
      continue;
    }
    const arr = neuByBasis.get(basis) ?? [];
    arr.push(lg);
    neuByBasis.set(basis, arr);
  }

  for (const [basis, neuList] of neuByBasis.entries()) {
    const altList = altByBasis.get(basis) ?? [];
    const altMitBf = altList.filter((a) => a.bf !== null);
    if (altMitBf.length === 0) {
      for (const lg of neuList) {
        lgIdBySvwsKey.set(lg.svws_key, `LG_${planId}_${lg.svws_key}`);
      }
      continue;
    }

    // Score-Matrix (Jaccard + Lehrkraft-Tie-Breaker bei Gleichstand)
    const pairs: Array<{
      neuIdx: number;
      altIdx: number;
      jaccard: number;
      lehrerMatch: number;
    }> = [];
    for (let ni = 0; ni < neuList.length; ni++) {
      const neu = neuList[ni]!;
      const neuHauptPids = new Set(
        neu.zuteilungen
          .filter((z) => !z.doppelbesetzung)
          .map((z) => svwsPersonZuPid.get(z.svws_lehrer_id))
          .filter((x): x is string => Boolean(x)),
      );
      for (let ai = 0; ai < altMitBf.length; ai++) {
        const alt = altMitBf[ai]!;
        const jaccard = bloomJaccard(neu.teilgruppen_bf!, alt.bf!);
        let lehrerMatch = 0;
        for (const pid of neuHauptPids) {
          if (alt.hauptPersonIds.has(pid)) {
            lehrerMatch = 1;
            break;
          }
        }
        pairs.push({ neuIdx: ni, altIdx: ai, jaccard, lehrerMatch });
      }
    }

    // Z2: Rauschfestes Matching — ein Bloom-Signal gilt nur als eindeutig stark, wenn
    // die Überlappung >= 0.35 liegt und der Vorsprung vor der zweitbesten Alternative >= 0.10 beträgt.
    // Bei starker Fluktuation/Rauschen (schwache oder knappe Schnittmenge) entscheidet zuerst die
    // bisherige Lehrkraft; ohne eindeutige Lehrkraft-Übereinstimmung wird TEILGRUPPEN_ZUORDNUNG_UNKLAR gemeldet.
    const MIN_BF_JACCARD_STARK = 0.35;
    const MIN_BF_ABSTAND = 0.10;
    const starkerBfPaar = new Set<string>();

    for (let ni = 0; ni < neuList.length; ni++) {
      const cands = pairs
        .filter((p) => p.neuIdx === ni)
        .sort((a, b) => b.jaccard - a.jaccard || b.lehrerMatch - a.lehrerMatch);
      const best = cands[0];
      const second = cands[1];
      const abstand = best ? best.jaccard - (second?.jaccard ?? 0) : 0;
      const istStark = Boolean(best && best.jaccard >= MIN_BF_JACCARD_STARK && (!second || abstand >= MIN_BF_ABSTAND));
      if (istStark && best) {
        starkerBfPaar.add(`${best.neuIdx}:${best.altIdx}`);
      } else {
        const lkTreffer = cands.filter((c) => c.lehrerMatch > 0);
        if (lkTreffer.length !== 1) {
          if (!unklareBasen.includes(basis)) unklareBasen.push(basis);
        }
      }
    }

    // Gieriges Maximum-Weight-Matching:
    // 1. Eindeutig starke Bloom-Überlappungen (schlagen auch Lehrkraftwechsel)
    // 2. Bei schwachem/knappem Bloom-Signal gewinnt lehrerMatch VOR verrauschtem Jaccard
    // 3. Deterministischer Tie-Breaker über bestehende Lerngruppen-ID
    pairs.sort((a, b) => {
      const aStark = starkerBfPaar.has(`${a.neuIdx}:${a.altIdx}`) ? 1 : 0;
      const bStark = starkerBfPaar.has(`${b.neuIdx}:${b.altIdx}`) ? 1 : 0;
      if (bStark !== aStark) return bStark - aStark;
      if (aStark === 1) {
        return (
          b.jaccard - a.jaccard ||
          b.lehrerMatch - a.lehrerMatch ||
          altMitBf[a.altIdx]!.lerngruppe_id.localeCompare(altMitBf[b.altIdx]!.lerngruppe_id)
        );
      }
      return (
        b.lehrerMatch - a.lehrerMatch ||
        b.jaccard - a.jaccard ||
        altMitBf[a.altIdx]!.lerngruppe_id.localeCompare(altMitBf[b.altIdx]!.lerngruppe_id)
      );
    });
    const usedNeu = new Set<number>();
    const usedAlt = new Set<number>();
    const usedIds = new Set<string>();

    for (const p of pairs) {
      if (usedNeu.has(p.neuIdx) || usedAlt.has(p.altIdx)) continue;
      if (p.jaccard <= 0 && p.lehrerMatch === 0) continue;
      const zielId = altMitBf[p.altIdx]!.lerngruppe_id;
      lgIdBySvwsKey.set(neuList[p.neuIdx]!.svws_key, zielId);
      usedNeu.add(p.neuIdx);
      usedAlt.add(p.altIdx);
      usedIds.add(zielId);
    }

    // Nicht zugeordnete neue Teilgruppen erhalten freie IDs ohne Kollision
    let nextSlot = 1;
    for (let ni = 0; ni < neuList.length; ni++) {
      if (usedNeu.has(ni)) continue;
      let candId = `LG_${planId}_${neuList[ni]!.svws_key}`;
      while (usedIds.has(candId) || altList.some((a) => a.lerngruppe_id === candId)) {
        candId = `LG_${planId}_${basis}_TG_${nextSlot}`;
        nextSlot += 1;
      }
      lgIdBySvwsKey.set(neuList[ni]!.svws_key, candId);
      usedIds.add(candId);
    }
  }

  return { lgIdBySvwsKey, unklareBasen };
}

/** Bildet Fremdsprachen-Statistikkürzel (z. B. F6, L6, S0, S8, E5) auf das Lehrbefähigungs-Basiskürzel ab. */
export function basisFremdspracheKuerzel(fachKrz: string): string {
  const norm = fachKrz.trim().toUpperCase();
  const m = /^([EFGLSIRNCHTKOZA])\d$/.exec(norm);
  return m ? m[1]! : norm;
}

/** Findet alle passenden Schulfächer für eine ASD-Lehrbefähigung (inkl. Fremdsprachen F->F6, L->L6, S->S0/S8 und PI->PL/PP). */
export function findeZielFachIds(
  qualFachKrz: string,
  fachIdByStatKrz: Map<string, string>,
): string[] {
  const norm = qualFachKrz.trim().toUpperCase();
  const hits = new Set<string>();
  const exact = fachIdByStatKrz.get(norm);
  if (exact) hits.add(exact);

  for (const [statKrz, fid] of fachIdByStatKrz.entries()) {
    const statNorm = statKrz.trim().toUpperCase();
    if (statNorm === norm || basisFremdspracheKuerzel(statNorm) === norm) {
      hits.add(fid);
    }
  }

  if (norm === "PI") {
    for (const alt of ["PL", "PP"]) {
      const fid = fachIdByStatKrz.get(alt);
      if (fid) hits.add(fid);
    }
  }

  return [...hits];
}

export interface PrueflisteErgebnis {
  zur_kenntnis: ImportWarnung[];
  zu_entscheiden: ImportWarnung[];
  im_svws_berichtigen: ImportWarnung[];
  summenprobe: {
    ok: boolean;
    paket_unterricht_ch: number;
    berechnet_unterricht_ch: number;
    paket_anrechnung_ch: number;
    berechnet_anrechnung_ch: number;
    abweichungen: string[];
  };
  zusammenfassung: {
    halbjahr: string;
    schule: string;
    ist_erstimport: boolean;
    personen_neu: number;
    personen_bestehend: number;
    faecher: number;
    lerngruppen: number;
  };
}

/** Lädt den aktuellen SQLite-Bestand als reinen PlanAbzug für die Fachlogik. */
export function ladePlanAbzugAusDb(db: FachwerkDb): PlanAbzug {
  return holeAbzugGepuffert(db, lesePlanAbzug);
}

function lesePlanAbzug(db: FachwerkDb): PlanAbzug {
  const einstellung = db.select().from(schule_einstellung).limit(1).all()[0] ?? null;
  return {
    planstaende: db.select().from(planstand).all(),
    faecher: db.select().from(fach).all(),
    personen: db.select().from(person).all(),
    kapazitaeten: db.select().from(kapazitaet).all(),
    qualifikationen: db.select().from(qualifikation).all(),
    person_qualifikationen: db.select().from(person_qualifikation).all(),
    aufgaben: db.select().from(aufgabe).all(),
    voraussetzungen: db.select().from(voraussetzung).all(),
    bedarfe: db.select().from(bedarf).all(),
    stundentafeln: db.select().from(stundentafel).all(),
    jahrgangsgerueste: db.select().from(jahrgangsgeruest).all(),
    einsaetze: db.select().from(einsatz).all(),
    lerngruppen: db.select().from(lerngruppe).all(),
    zuteilungen: db.select().from(zuteilung).all(),
    wuensche: db.select().from(wunsch).all(),
    variante_aenderungen: db.select().from(variante_aenderung).all(),
    prognoseszenarien: db.select().from(prognoseszenario).all(),
    eingangsprognosen: db.select().from(eingangsprognose).all(),
    uebergangsannahmen: db.select().from(uebergangsannahme).all(),
    import_entwuerfe: db
      .select({
        entwurf_id: import_entwurf.entwurf_id,
        modus: import_entwurf.modus,
        ziel_plan_id: import_entwurf.ziel_plan_id,
        status: import_entwurf.status,
        erstellt_am: import_entwurf.erstellt_am,
        aktualisiert_am: import_entwurf.aktualisiert_am,
      })
      .from(import_entwurf)
      .all(),
    schule_einstellung: einstellung,
    fachschaftsstatus: db.select().from(fachschaftsstatus).all(),
    fachrahmen: db.select().from(fachrahmen).all(),
    uv_konflikt_status: db.select().from(uv_konflikt_status).all(),
    uv_fassungen: db
      .select({
        fassung_id: uv_fassung.fassung_id,
        plan_id: uv_fassung.plan_id,
        bezeichnung: uv_fassung.bezeichnung,
        erstellt_am: uv_fassung.erstellt_am,
        lerngruppen_anzahl: sql<number>`COALESCE(CASE WHEN json_valid(${uv_fassung.abzug_json}) THEN json_array_length(${uv_fassung.abzug_json}, '$.lerngruppen') ELSE 0 END, 0)`,
        zuteilungen_anzahl: sql<number>`COALESCE(CASE WHEN json_valid(${uv_fassung.abzug_json}) THEN json_array_length(${uv_fassung.abzug_json}, '$.zuteilungen') ELSE 0 END, 0)`,
      })
      .from(uv_fassung)
      .all()
      .map((f) => ({
        ...f,
        lerngruppen_anzahl: Number(f.lerngruppen_anzahl ?? 0),
        zuteilungen_anzahl: Number(f.zuteilungen_anzahl ?? 0),
        abzug_json: null,
      })),
    vereinbarung_hinweise: db
      .select({
        person_id: vereinbarung.person_id,
        ruecksprache_bis: vereinbarung.ruecksprache_bis,
      })
      .from(vereinbarung)
      .all(),
    vereinbarung_fristen: db
      .select({
        vereinbarung_id: vereinbarung.vereinbarung_id,
        person_id: vereinbarung.person_id,
        aufgabe_id: vereinbarung.aufgabe_id,
        termin: vereinbarung.termin,
        status: vereinbarung.status,
        von_beiden_bestaetigt: vereinbarung.von_beiden_bestaetigt,
      })
      .from(vereinbarung)
      .all()
      .map((v) => ({ ...v, von_beiden_bestaetigt: Boolean(v.von_beiden_bestaetigt) })),
    schulprogrammziele: db.select().from(schulprogrammziel).all(),
    besetzungsvorgaenge: db.select().from(besetzungsvorgang).all(),
    gvp_fassungen: db
      .select({
        fassung_id: gvp_fassung.fassung_id,
        plan_id: gvp_fassung.plan_id,
        versionsnummer: gvp_fassung.versionsnummer,
        stand: gvp_fassung.stand,
        erstellt_am: gvp_fassung.erstellt_am,
        geprueft_am: gvp_fassung.geprueft_am,
        benehmen_am: gvp_fassung.benehmen_am,
        genehmigung_am: gvp_fassung.genehmigung_am,
        aktenzeichen: gvp_fassung.aktenzeichen,
        bemerkung: gvp_fassung.bemerkung,
      })
      .from(gvp_fassung)
      .all()
      .map((f) => ({ ...f, abzug_json: null })),
    svws_berichtigungen: db.select().from(svws_berichtigung).all(),
    rueckmeldungen: db.select().from(rueckmeldung).all(),
  };
}

/** Erzeugt vor dem Schreiben die 3-Arten-Prüfliste und führt die Summenprobe vor der Übernahme aus. */
export function erstelleImportPruefliste(
  db: FachwerkDb,
  paket: ImportPaketV1,
): PrueflisteErgebnis {
  const bestehendePersonen = db.select().from(person).all();
  const bestehendeExtern = db.select().from(person_extern).all();
  const istErstimport = bestehendePersonen.length === 0;

  const bekannteSvwsIds = new Set(
    bestehendeExtern.filter((e) => e.quelle === "SVWS").map((e) => e.extern_id),
  );
  const bekannteKuerzel = new Set(bestehendePersonen.map((p) => p.kuerzel));

  let neu = 0;
  let bestehend = 0;
  const zurKenntnis: ImportWarnung[] = [];
  const zuEntscheiden: ImportWarnung[] = [];
  const imSvwsBerichtigen: ImportWarnung[] = [];

  for (const p of paket.personen) {
    if (bekannteSvwsIds.has(String(p.svws_id)) || bekannteKuerzel.has(p.kuerzel)) {
      bestehend += 1;
    } else {
      neu += 1;
      if (!istErstimport) {
        zurKenntnis.push({
          kategorie: "zur_kenntnis",
          code: "NEUE_PERSON",
          text: `Neue Person aus SVWS: ${p.kuerzel} (${p.name}, ${p.vorname})`,
          bezug: p.kuerzel,
        });
      }
    }
  }

  if (istErstimport) {
    zurKenntnis.push({
      kategorie: "zur_kenntnis",
      code: "ERSTIMPORT_ZUSAMMENFASSUNG",
      text: `Erstimport: ${paket.personen.length} Personen, ${paket.faecher.length} Fächer, ${paket.lerngruppen.length} Lerngruppen für ${paket.abschnitt.halbjahr}.`,
    });
  }

  for (const w of paket.warnungen) {
    if (w.kategorie === "zur_kenntnis") zurKenntnis.push(w);
    else if (w.kategorie === "zu_entscheiden") zuEntscheiden.push(w);
    else imSvwsBerichtigen.push(w);
  }

  // I2 & N5 & N6 & P2-16 & R8: Geplante Zeilen, Teilgruppen-Matching & Verweise auf entfallene Lerngruppen prüfen
  const targetPlanId = paket.abschnitt.halbjahr;
  const bestehendePlanLgs = db
    .select({
      id: lerngruppe.lerngruppe_id,
      plan_id: lerngruppe.plan_id,
      bezeichnung: lerngruppe.bezeichnung,
      zeilenart: lerngruppe.zeilenart,
      svws_lerngruppe_id: lerngruppe.svws_lerngruppe_id,
    })
    .from(lerngruppe)
    .all()
    .filter((l) => l.plan_id === targetPlanId);
  const bestehendePlanLgIds = new Set(bestehendePlanLgs.map((l) => l.id));
  const alleZutsFuerPlan = db
    .select({
      lg: zuteilung.lerngruppe_id,
      person_id: zuteilung.person_id,
      doppel: zuteilung.doppelbesetzung,
      zeilenart: zuteilung.zeilenart,
    })
    .from(zuteilung)
    .all()
    .filter((z) => bestehendePlanLgIds.has(z.lg));

  const svwsPersonMapPreview = new Map<number, string>();
  for (const e of db.select().from(person_extern).all()) {
    if (e.quelle === "SVWS") svwsPersonMapPreview.set(Number(e.extern_id), e.person_id);
  }
  const hauptPidsByLgPreview = new Map<string, Set<string>>();
  for (const z of alleZutsFuerPlan) {
    if (z.zeilenart === "importiert" && !z.doppel) {
      const s = hauptPidsByLgPreview.get(z.lg) ?? new Set<string>();
      s.add(z.person_id);
      hauptPidsByLgPreview.set(z.lg, s);
    }
  }
  const { lgIdBySvwsKey: previewLgMap, unklareBasen } = loeseTeilgruppenZuordnung(
    targetPlanId,
    paket.lerngruppen,
    bestehendePlanLgs.map((l) => ({
      lerngruppe_id: l.id,
      svws_lerngruppe_id: l.svws_lerngruppe_id,
      hauptPersonIds: hauptPidsByLgPreview.get(l.id) ?? new Set<string>(),
    })),
    svwsPersonMapPreview,
  );
  if (unklareBasen.length > 0) {
    zuEntscheiden.push({
      kategorie: "zu_entscheiden",
      code: "TEILGRUPPEN_ZUORDNUNG_UNKLAR",
      text: `Bei ${unklareBasen.length} Teilgruppen-Paar(en) ist die Zuordnung mangels eindeutiger Schülermengen-Schnittmenge und Lehrkraft nicht eindeutig (${unklareBasen.slice(0, 3).join(", ")}) – bitte prüfen.`,
    });
  }
  const incomingLgIds = new Set(
    paket.lerngruppen.map((lg) => previewLgMap.get(lg.svws_key) ?? `LG_${targetPlanId}_${lg.svws_key}`),
  );
  const lgsMitGeplantZut = new Set(
    alleZutsFuerPlan.filter((z) => z.zeilenart === "geplant").map((z) => z.lg),
  );
  const bestehendeGeplantZut = alleZutsFuerPlan.filter((z) => z.zeilenart === "geplant").length;
  const bestehendeGeplantKap = db
    .select({ plan_id: kapazitaet.plan_id, zeilenart: kapazitaet.zeilenart })
    .from(kapazitaet)
    .all()
    .filter((k) => k.plan_id === targetPlanId && k.zeilenart === "geplant").length;
  if (bestehendeGeplantZut > 0 || bestehendeGeplantKap > 0) {
    zuEntscheiden.push({
      kategorie: "zu_entscheiden",
      code: "GEPLANTE_DATEN_GESCHUETZT",
      text: `Im Planstand ${targetPlanId} existieren manuell geplante Daten (${bestehendeGeplantZut} Zuteilungen, ${bestehendeGeplantKap} Kapazitäten, ${bestehendePlanLgs.length} bekannte Lerngruppen) – diese werden beim Import nicht überschrieben.`,
    });
  }

  // N5: Geplante Lerngruppen oder Lerngruppen mit geplanten Zuteilungen melden, die im neuen Paket fehlen
  const fehlendeGeplanteLgs = bestehendePlanLgs.filter(
    (l) => !incomingLgIds.has(l.id) && (l.zeilenart === "geplant" || lgsMitGeplantZut.has(l.id)),
  );
  if (fehlendeGeplanteLgs.length > 0) {
    const beispiel = fehlendeGeplanteLgs
      .slice(0, 5)
      .map((l) => l.bezeichnung)
      .join(", ");
    zuEntscheiden.push({
      kategorie: "zu_entscheiden",
      code: "GEPLANTE_LERNGRUPPE_FEHLT_IM_PAKET",
      text: `${fehlendeGeplanteLgs.length} Lerngruppe(n) mit geplanten Daten fehlen im neuen SVWS-Paket (${beispiel}${fehlendeGeplanteLgs.length > 5 ? " …" : ""}) – bleiben geschützt und bitte prüfen.`,
    });
  }

  // N6: Vorab prüfen, ob entfallene importierte Lerngruppen noch durch vorgaenger_id oder wunsch referenziert werden
  const entfalleneImpIds = new Set(
    bestehendePlanLgs
      .filter((l) => l.zeilenart === "importiert" && !incomingLgIds.has(l.id) && !lgsMitGeplantZut.has(l.id))
      .map((l) => l.id),
  );
  if (entfalleneImpIds.size > 0) {
    const vorgRefs = db
      .select({ vorgaenger_id: lerngruppe.vorgaenger_id })
      .from(lerngruppe)
      .all()
      .filter((r) => r.vorgaenger_id !== null && entfalleneImpIds.has(r.vorgaenger_id)).length;
    const wunschRefs = db
      .select({ lerngruppe_id: wunsch.lerngruppe_id })
      .from(wunsch)
      .all()
      .filter((r) => r.lerngruppe_id !== null && entfalleneImpIds.has(r.lerngruppe_id)).length;
    if (vorgRefs > 0 || wunschRefs > 0) {
      zuEntscheiden.push({
        kategorie: "zu_entscheiden",
        code: "VERWEISE_AUF_ENTFALLENE_LERNGRUPPEN",
        text: `${vorgRefs} Vorgänger-Verweis(e) und ${wunschRefs} Wunsch-Verweis(e) zeigen auf im SVWS entfallene Lerngruppen und werden bei der Übernahme sauber gelöst.`,
      });
    }
  }

  // I10: Nicht zuordenbare Lehrbefähigungen je Fachkürzel aggregiert zur Kenntnis melden
  const fachMapPreview = new Map<string, string>();
  for (const f of paket.faecher) {
    const stat = (f.statistik_krz || f.fach_krz).trim().toUpperCase();
    fachMapPreview.set(stat, `F_${stat}`);
  }
  const unzugeordneteFaecher = new Set<string>();
  for (const q of paket.qualifikationen) {
    if (findeZielFachIds(q.fach_krz, fachMapPreview).length === 0) {
      unzugeordneteFaecher.add(q.fach_krz.toUpperCase());
    }
  }
  if (unzugeordneteFaecher.size > 0) {
    const liste = [...unzugeordneteFaecher].sort().join(", ");
    zurKenntnis.push({
      kategorie: "zur_kenntnis",
      code: "LEHRBEFAEHIGUNG_OHNE_SCHULFACH",
      text: `Lehrbefähigungen ohne zugehöriges Fach im Schul-Fächerkatalog (${unzugeordneteFaecher.size}): ${liste}.`,
    });
  }

  // Summenprobe VOR Übernahme gegen die Detailtabellen im Paket (inkl. Referenzprüfung gegen paket.personen)
  const personIdsImPaket = new Set(paket.personen.map((p) => p.svws_id));
  let berechnetUnterricht = 0;
  let fehlendePersonRefs = 0;
  const jeLehrerBer = new Map<string, number>();
  for (const lg of paket.lerngruppen) {
    for (const z of lg.zuteilungen) {
      if (!personIdsImPaket.has(z.svws_lehrer_id)) {
        fehlendePersonRefs += 1;
      }
      berechnetUnterricht += z.deputat_stunden_ch;
      const k = String(z.svws_lehrer_id);
      jeLehrerBer.set(k, (jeLehrerBer.get(k) ?? 0) + z.deputat_stunden_ch);
    }
  }
  const berechnetAnrechnung = paket.anrechnungen
    .filter((a) => a.anrechnungsgrund_krz !== "945")
    .reduce((acc, a) => acc + a.stunden_ch, 0);

  const abweichungen: string[] = [];
  if (fehlendePersonRefs > 0) {
    abweichungen.push(`${fehlendePersonRefs} Zuteilungen verweisen auf nicht im Paket enthaltene Lehrkräfte.`);
  }
  if (Math.abs(berechnetUnterricht - paket.summenprobe_quelle.unterricht_deputat_gesamt_ch) > 1) {
    abweichungen.push(
      `Gesamtunterricht weicht ab: berechnet ${berechnetUnterricht / 100} Std. vs. Quelle ${paket.summenprobe_quelle.unterricht_deputat_gesamt_ch / 100} Std.`,
    );
  }
  if (Math.abs(berechnetAnrechnung - paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch) > 1) {
    abweichungen.push(
      `Anrechnung weicht ab: berechnet ${berechnetAnrechnung / 100} Std. vs. Quelle ${paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch / 100} Std.`,
    );
  }
  for (const [lid, qVal] of Object.entries(paket.summenprobe_quelle.je_lehrer_unterricht_ch)) {
    const bVal = jeLehrerBer.get(lid) ?? 0;
    if (Math.abs(bVal - qVal) > 1) {
      abweichungen.push(`Lehrkraft SVWS-ID ${lid}: ${bVal / 100} Std. vs. Quelle ${qVal / 100} Std.`);
    }
  }

  return {
    zur_kenntnis: zurKenntnis,
    zu_entscheiden: zuEntscheiden,
    im_svws_berichtigen: imSvwsBerichtigen,
    summenprobe: {
      ok: abweichungen.length === 0,
      paket_unterricht_ch: paket.summenprobe_quelle.unterricht_deputat_gesamt_ch,
      berechnet_unterricht_ch: berechnetUnterricht,
      paket_anrechnung_ch: paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch,
      berechnet_anrechnung_ch: berechnetAnrechnung,
      abweichungen,
    },
    zusammenfassung: {
      halbjahr: paket.abschnitt.halbjahr,
      schule: paket.schule.bezeichnung,
      ist_erstimport: istErstimport,
      personen_neu: neu,
      personen_bestehend: bestehend,
      faecher: paket.faecher.length,
      lerngruppen: paket.lerngruppen.length,
    },
  };
}

export interface ImportUebernahmeErgebnis {
  planId: string;
  backupPath: string | null;
  personen: number;
  lerngruppen: number;
  zuteilungen: number;
  anrechnungen: number;
  funktionen: number;
  entfernteVeralteteZuteilungen: number;
  entfernteVeralteteLerngruppen: number;
  geschuetzteGeplantZeilen: number;
  geloesteVerweise: number;
}

/**
 * Kern der SVWS-Paketübernahme – MUSS innerhalb einer laufenden `withImmediateTransaction` aufgerufen werden!
 * Ermöglicht atomare Verbund-Transaktionen (z. B. Übergang Planung → gültig inkl. Import, P0-2).
 */
export function uebernehmeImportPaketInTransaktion(
  conn: FachwerkConnection,
  paket: ImportPaketV1,
  optionen?: { uebungsdaten?: boolean },
): Omit<ImportUebernahmeErgebnis, "backupPath"> {
  const stand = paket.erzeugt_am.slice(0, 10);
  const planId = paket.abschnitt.halbjahr;

  // P2-4: Ein regulärer Import darf niemals still in einen Planstand im Status „Planung“ schreiben!
  const existingPlan = conn.sqlite
    .prepare(`SELECT art FROM planstand WHERE plan_id = ?`)
    .get(planId) as { art: string } | undefined;
  if (existingPlan && existingPlan.art === "Planung") {
    throw new Fachfehler(
      `Der Planstand ${planId} befindet sich im Status „Planung“. Bitte verwenden Sie den Modus „Rückkontrolle“ oder „Übergang Planung → gültig“.`,
      409,
      "PLANSTAND_IST_PLANUNG",
    );
  }

  let zuteilungCount = 0;
  let anrechnungCount = 0;
  let funktionCount = 0;
  let entfernteVeralteteZuteilungen = 0;
  let entfernteVeralteteLerngruppen = 0;
  let geschuetzteGeplantZeilen = 0;
  let geloesteVerweise = 0;

  {
    // 0. Schuleinstellungen aktualisieren (Datenschutz-Schalter bleiben standardmäßig aus!)
    conn.db
      .insert(schule_einstellung)
      .values({
        id: 1,
        schulnummer: paket.schule.schulnummer,
        schulname: paket.schule.bezeichnung,
        schulform: paket.schule.schulform,
        uebungsdaten_aktiv: optionen?.uebungsdaten ?? false,
        stand,
      })
      .onConflictDoUpdate({
        target: schule_einstellung.id,
        set: {
          schulnummer: paket.schule.schulnummer,
          schulname: paket.schule.bezeichnung,
          schulform: paket.schule.schulform,
          uebungsdaten_aktiv: optionen?.uebungsdaten ?? false,
          stand,
        },
      })
      .run();

    // 1. Planstand anlegen/aktualisieren
    conn.db
      .insert(planstand)
      .values({
        plan_id: planId,
        halbjahr: paket.abschnitt.halbjahr,
        gilt_ab: paket.abschnitt.gilt_ab,
        gilt_bis: paket.abschnitt.gilt_bis,
        art: "gültig",
        bezeichnung: `SVWS-Import ${paket.abschnitt.halbjahr}`,
        erfasst_quelle: "SVWS-Extraktor",
        stand,
      })
      .onConflictDoUpdate({
        target: planstand.plan_id,
        set: { gilt_ab: paket.abschnitt.gilt_ab, gilt_bis: paket.abschnitt.gilt_bis, stand },
      })
      .run();

    // 2. Fächer (n:1 über statistik_krz)
    const fachIdByStatKrz = new Map<string, string>();
    for (const f of paket.faecher) {
      const statKrz = (f.statistik_krz || f.fach_krz).trim().toUpperCase();
      const fid = `F_${statKrz}`;
      if (!fachIdByStatKrz.has(statKrz)) {
        fachIdByStatKrz.set(statKrz, fid);
        conn.db
          .insert(fach)
          .values({
            fach_id: fid,
            kuerzel: statKrz,
            bezeichnung: f.bezeichnung,
            faechergruppe: f.faechergruppe,
            aktiv: f.sichtbar,
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoUpdate({
            target: fach.fach_id,
            set: { bezeichnung: f.bezeichnung, aktiv: f.sichtbar, stand },
          })
          .run();
      }
      conn.db
        .insert(fach_extern)
        .values({
          quelle: "SVWS",
          svws_fach_krz: f.fach_krz,
          fach_id: fid,
          statistik_krz: statKrz,
        })
        .onConflictDoUpdate({
          target: [fach_extern.quelle, fach_extern.svws_fach_krz],
          set: { fach_id: fid, statistik_krz: statKrz },
        })
        .run();
    }

    // 3. Personen & person_extern (I5: inkl. eintritt_schule, abgang_*, gu_id aktualisieren!)
    const personIdBySvws = new Map<number, string>();
    const existingExtern = conn.db.select().from(person_extern).all();
    for (const e of existingExtern) {
      if (e.quelle === "SVWS") personIdBySvws.set(Number(e.extern_id), e.person_id);
    }

    const selectPersonExisting = conn.sqlite.prepare(
      `SELECT abgang_voraussichtlich, abgang_art, abgang_sicherheit FROM person WHERE person_id = ?`,
    );

    for (const p of paket.personen) {
      const pid = personIdBySvws.get(p.svws_id) ?? `P_SVWS_${p.svws_id}`;
      personIdBySvws.set(p.svws_id, pid);
      const personalgruppe =
        p.person_typ === "SEKRETARIAT"
          ? "Sekretariat"
          : p.person_typ === "LEHRKRAFT"
            ? "Lehrkraft"
            : "Sonstiges";

      const prevP = selectPersonExisting.get(pid) as
        | { abgang_voraussichtlich: string | null; abgang_art: string | null; abgang_sicherheit: string | null }
        | undefined;
      // Geplante Abgangsprognosen bleiben erhalten, solange im SVWS kein vollzogener Abgang eingetragen ist
      const nextAbgang = p.abgang_vollzogen ?? prevP?.abgang_voraussichtlich ?? null;
      const nextAbgangArt = p.abgang_vollzogen ? p.abgang_grund : (prevP?.abgang_art ?? p.abgang_grund);
      const nextAbgangSich = p.abgang_vollzogen ? "feststehend" : (prevP?.abgang_sicherheit ?? null);

      conn.db
        .insert(person)
        .values({
          person_id: pid,
          kuerzel: p.kuerzel,
          name: p.name,
          vorname: p.vorname,
          personalgruppe,
          dienstherr: p.person_typ === "LEHRKRAFT" ? "Land" : "Schulträger",
          status: p.status,
          amt: p.amt,
          eintritt_schule: p.eintritt_schule,
          abgang_voraussichtlich: nextAbgang,
          abgang_art: nextAbgangArt,
          abgang_sicherheit: nextAbgangSich,
          ist_platzhalter: false,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: person.person_id,
          set: {
            kuerzel: p.kuerzel,
            name: p.name,
            vorname: p.vorname,
            status: p.status,
            amt: p.amt,
            eintritt_schule: p.eintritt_schule,
            abgang_voraussichtlich: nextAbgang,
            abgang_art: nextAbgangArt,
            abgang_sicherheit: nextAbgangSich,
            stand,
          },
        })
        .run();

      conn.db
        .insert(person_extern)
        .values({
          person_id: pid,
          quelle: "SVWS",
          extern_id: String(p.svws_id),
          gu_id: p.gu_id,
        })
        .onConflictDoUpdate({
          target: [person_extern.person_id, person_extern.quelle],
          set: { extern_id: String(p.svws_id), gu_id: p.gu_id },
        })
        .run();
    }

    // 4. Kapazitäten (I1: veraltete importiert entfernen; I2: zeilenart='geplant' niemals überschreiben!)
    const selKapZeilenart = conn.sqlite.prepare(
      `SELECT zeilenart FROM kapazitaet WHERE person_id = ? AND plan_id = ? AND gilt_ab = ?`,
    );
    const activeKapKeys = new Set<string>();
    let erwarteteImportKapNettoCh = 0;
    let geschuetzteKapCount = 0;

    for (const k of paket.kapazitaeten) {
      const pid = personIdBySvws.get(k.svws_lehrer_id);
      if (!pid) {
        throw new Error(`Kapazität verweist auf unbekannte SVWS-Lehrkraft ${k.svws_lehrer_id}.`);
      }
      activeKapKeys.add(`${pid}|${paket.abschnitt.gilt_ab}`);
      const existing = selKapZeilenart.get(pid, planId, paket.abschnitt.gilt_ab) as { zeilenart: string } | undefined;
      if (existing?.zeilenart === "geplant") {
        geschuetzteGeplantZeilen += 1;
        geschuetzteKapCount += 1;
        continue;
      }
      erwarteteImportKapNettoCh +=
        k.umfang_ch - k.ermaessigung_ch - k.abwesenheit_ch + k.mehrleistung_ch;
      conn.db
        .insert(kapazitaet)
        .values({
          person_id: pid,
          plan_id: planId,
          gilt_ab: paket.abschnitt.gilt_ab,
          gilt_bis: paket.abschnitt.gilt_bis,
          einheit: k.einheit,
          umfang_ch: k.umfang_ch,
          ermaessigung_ch: k.ermaessigung_ch,
          abwesenheit_ch: k.abwesenheit_ch,
          mehrleistung_ch: k.mehrleistung_ch,
          einsatzstatus: k.einsatzstatus,
          andere_schule_ch: 0,
          zeilenart: "importiert",
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: [kapazitaet.person_id, kapazitaet.plan_id, kapazitaet.gilt_ab],
          set: {
            gilt_bis: paket.abschnitt.gilt_bis,
            umfang_ch: k.umfang_ch,
            ermaessigung_ch: k.ermaessigung_ch,
            abwesenheit_ch: k.abwesenheit_ch,
            mehrleistung_ch: k.mehrleistung_ch,
            einsatzstatus: k.einsatzstatus,
            stand,
          },
        })
        .run();
    }
    const existingImpKaps = conn.sqlite
      .prepare(`SELECT person_id, gilt_ab FROM kapazitaet WHERE plan_id = ? AND zeilenart = 'importiert'`)
      .all(planId) as Array<{ person_id: string; gilt_ab: string }>;
    const delKap = conn.sqlite.prepare(
      `DELETE FROM kapazitaet WHERE person_id = ? AND plan_id = ? AND gilt_ab = ? AND zeilenart = 'importiert'`,
    );
    for (const ek of existingImpKaps) {
      if (!activeKapKeys.has(`${ek.person_id}|${ek.gilt_ab}`)) {
        delKap.run(ek.person_id, planId, ek.gilt_ab);
      }
    }

    // 5. Qualifikationen & person_qualifikation (I10/E5: Fremdsprachen F->F6, L->L6, S->S0/S8, PI->PL/PP)
    for (const q of paket.qualifikationen) {
      const pid = personIdBySvws.get(q.svws_lehrer_id);
      if (!pid) continue;
      const zielFaecher = findeZielFachIds(q.fach_krz, fachIdByStatKrz);
      const stufeKey = q.stufe === "Sek I" ? "SEK1" : "SEK2";
      const artKey = q.art === "Lehrbefähigung" ? "LB" : q.art === "Unterrichtserlaubnis" ? "UE" : "UP";

      const targets: Array<{ fid: string | null; keySuffix: string }> =
        zielFaecher.length > 0
          ? zielFaecher.map((fid) => ({ fid, keySuffix: fid }))
          : [{ fid: null, keySuffix: q.fach_krz.toUpperCase() }];

      for (const t of targets) {
        const qid = `Q_${artKey}_${t.keySuffix}_${stufeKey}`;
        conn.db
          .insert(qualifikation)
          .values({
            qualifikation_id: qid,
            bezeichnung: `${q.art} ${q.bezeichnung} ${q.stufe}`,
            art: q.art,
            fach_id: t.fid,
            stufe: q.stufe,
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoNothing()
          .run();
        conn.db
          .insert(qualifikation_extern)
          .values({
            quelle: "SVWS",
            katalog_id: `${q.katalog_id}_${t.keySuffix}_${stufeKey}`,
            qualifikation_id: qid,
          })
          .onConflictDoNothing()
          .run();
        conn.db
          .insert(person_qualifikation)
          .values({
            id: `PQ_${pid}_${qid}`,
            person_id: pid,
            qualifikation_id: qid,
            nachweis: q.art === "Lehrbefähigung" ? "Zeugnis" : "Zertifikat",
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    // 6. Jahrgangsgerüst & klasse_extern (I1/I2)
    const selJgZeilenart = conn.sqlite.prepare(
      `SELECT zeilenart FROM jahrgangsgeruest WHERE plan_id = ? AND jahrgang = ?`,
    );
    const activeJgs = new Set<string>();
    conn.sqlite.prepare(`DELETE FROM klasse_extern WHERE plan_id = ?`).run(planId);
    for (const jg of paket.jahrgaenge) {
      activeJgs.add(jg.jahrgang);
      const exJg = selJgZeilenart.get(planId, jg.jahrgang) as { zeilenart: string } | undefined;
      if (exJg?.zeilenart === "geplant") {
        geschuetzteGeplantZeilen += 1;
      } else {
        conn.db
          .insert(jahrgangsgeruest)
          .values({
            plan_id: planId,
            jahrgang: jg.jahrgang,
            schuelerzahl: jg.schuelerzahl,
            zuege: jg.zuege,
            grundlage: "Ist",
            zeilenart: "importiert",
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoUpdate({
            target: [jahrgangsgeruest.plan_id, jahrgangsgeruest.jahrgang],
            set: { schuelerzahl: jg.schuelerzahl, zuege: jg.zuege, stand },
          })
          .run();
      }
      for (const kl of jg.klassen) {
        conn.db
          .insert(klasse_extern)
          .values({
            plan_id: planId,
            klassen_kuerzel: kl.klassen_kuerzel,
            jahrgang: jg.jahrgang,
            svws_klasse_id: kl.svws_klasse_id,
            vklasse_kuerzel: kl.vklasse_kuerzel,
          })
          .onConflictDoNothing()
          .run();
      }
    }
    const existingImpJgs = conn.sqlite
      .prepare(`SELECT jahrgang FROM jahrgangsgeruest WHERE plan_id = ? AND zeilenart = 'importiert'`)
      .all(planId) as Array<{ jahrgang: string }>;
    const delJg = conn.sqlite.prepare(
      `DELETE FROM jahrgangsgeruest WHERE plan_id = ? AND jahrgang = ? AND zeilenart = 'importiert'`,
    );
    for (const ej of existingImpJgs) {
      if (!activeJgs.has(ej.jahrgang)) {
        delJg.run(planId, ej.jahrgang);
      }
    }

    // 7. Lerngruppen, Unterrichtsaufgaben, Zuteilungen & Bedarf (I1 Bereinigung + I2 Schutz + E8 Scheingruppen + R8 Teilgruppen-Matching)
    const selLgZeilenart = conn.sqlite.prepare(`SELECT zeilenart FROM lerngruppe WHERE lerngruppe_id = ?`);
    const selZutZeilenart = conn.sqlite.prepare(
      `SELECT zeilenart FROM zuteilung WHERE lerngruppe_id = ? AND person_id = ? AND ebene = ? AND gilt_ab = ?`,
    );
    const bestehendeTgLgs = conn.sqlite
      .prepare(`SELECT lerngruppe_id, svws_lerngruppe_id FROM lerngruppe WHERE plan_id = ?`)
      .all(planId) as Array<{ lerngruppe_id: string; svws_lerngruppe_id: string | null }>;
    const bestehendeTgZuts = conn.sqlite
      .prepare(
        `SELECT z.lerngruppe_id, z.person_id
         FROM zuteilung z
         JOIN lerngruppe l ON l.lerngruppe_id = z.lerngruppe_id
         WHERE l.plan_id = ? AND z.zeilenart = 'importiert' AND z.doppelbesetzung = 0`,
      )
      .all(planId) as Array<{ lerngruppe_id: string; person_id: string }>;
    const hauptPidsByLgImp = new Map<string, Set<string>>();
    for (const row of bestehendeTgZuts) {
      const s = hauptPidsByLgImp.get(row.lerngruppe_id) ?? new Set<string>();
      s.add(row.person_id);
      hauptPidsByLgImp.set(row.lerngruppe_id, s);
    }
    const { lgIdBySvwsKey } = loeseTeilgruppenZuordnung(
      planId,
      paket.lerngruppen,
      bestehendeTgLgs.map((l) => ({
        lerngruppe_id: l.lerngruppe_id,
        svws_lerngruppe_id: l.svws_lerngruppe_id,
        hauptPersonIds: hauptPidsByLgImp.get(l.lerngruppe_id) ?? new Set<string>(),
      })),
      personIdBySvws,
    );

    const activeLgIds = new Set<string>();
    const activeZutKeys = new Set<string>();
    const bedarfSumme = new Map<string, { std: number; cnt: number }>();
    let geschuetzteZutCount = 0;

    for (const lg of paket.lerngruppen) {
      const statKrz = (lg.fach_statistik_krz || lg.fach_krz).trim().toUpperCase();
      let fid = fachIdByStatKrz.get(statKrz);
      if (!fid) {
        fid = `F_${statKrz}`;
        fachIdByStatKrz.set(statKrz, fid);
        conn.db
          .insert(fach)
          .values({
            fach_id: fid,
            kuerzel: statKrz,
            bezeichnung: statKrz,
            faechergruppe: "",
            aktiv: true,
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
      const stufeKey = lg.stufe === "Sek I" ? "SEK1" : "SEK2";
      const aid = `A_U_${statKrz}_${stufeKey}`;
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: aid,
          bezeichnung: `Unterricht ${statKrz} ${lg.stufe}`,
          art: "Unterricht",
          fach_id: fid,
          stufe: lg.stufe,
          besetzung_durch: "Schulleitung",
          fuehrende_quelle: "SVWS",
          aktiv: true,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();

      const lgId = lgIdBySvwsKey.get(lg.svws_key) ?? `LG_${planId}_${lg.svws_key}`;
      const storedSvwsLgId = lg.teilgruppen_bf ? `${lg.svws_key}|BF:${lg.teilgruppen_bf}` : lg.svws_key;
      activeLgIds.add(lgId);
      const exLg = selLgZeilenart.get(lgId) as { zeilenart: string } | undefined;
      if (exLg?.zeilenart === "geplant") {
        geschuetzteGeplantZeilen += 1;
      } else {
        conn.db
          .insert(lerngruppe)
          .values({
            lerngruppe_id: lgId,
            plan_id: planId,
            aufgabe_id: aid,
            jahrgang: lg.jahrgang,
            bezeichnung: lg.bezeichnung,
            kursart: lg.kursart,
            wochenstunden_ch: lg.wochenstunden_ch,
            schuelerzahl: lg.schuelerzahl,
            gilt_in: lg.gilt_in,
            kooperation: lg.kooperation,
            schiene: lg.schiene,
            zeilenart: "importiert",
            svws_lerngruppe_id: storedSvwsLgId,
            svws_kurzbez: lg.svws_kurzbez,
            klassen_kuerzel: lg.klassen_kuerzel,
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoUpdate({
            target: lerngruppe.lerngruppe_id,
            set: {
              bezeichnung: lg.bezeichnung,
              kursart: lg.kursart,
              wochenstunden_ch: lg.wochenstunden_ch,
              schuelerzahl: lg.schuelerzahl,
              gilt_in: lg.gilt_in,
              svws_lerngruppe_id: storedSvwsLgId,
              stand,
            },
          })
          .run();
      }

      if (lg.kooperation !== "Kurs an Partnerschule" && !lg.scheingruppe_ohne_bedarf) {
        const cur = bedarfSumme.get(aid) ?? { std: 0, cnt: 0 };
        cur.std += lg.wochenstunden_ch;
        cur.cnt += 1;
        bedarfSumme.set(aid, cur);
      }

      for (const z of lg.zuteilungen) {
        const pid = personIdBySvws.get(z.svws_lehrer_id);
        if (!pid) {
          throw new Error(
            `Zuteilung in Lerngruppe ${lg.bezeichnung} verweist auf unbekannte SVWS-Lehrkraft ${z.svws_lehrer_id}.`,
          );
        }
        const ebene = "Entscheidung der Schulleitung";
        const zKey = `${lgId}|${pid}|${ebene}|${paket.abschnitt.gilt_ab}`;
        activeZutKeys.add(zKey);

        const exZut = selZutZeilenart.get(lgId, pid, ebene, paket.abschnitt.gilt_ab) as
          | { zeilenart: string }
          | undefined;
        if (exZut?.zeilenart === "geplant") {
          geschuetzteGeplantZeilen += 1;
          geschuetzteZutCount += 1;
          continue;
        }
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: lgId,
            person_id: pid,
            ebene,
            gilt_ab: paket.abschnitt.gilt_ab,
            gilt_bis: paket.abschnitt.gilt_bis,
            wochenstunden_ch: z.wochenstunden_ch,
            deputat_stunden_ch: z.deputat_stunden_ch,
            doppelbesetzung: z.doppelbesetzung,
            zeilenart: "importiert",
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoUpdate({
            target: [zuteilung.lerngruppe_id, zuteilung.person_id, zuteilung.ebene, zuteilung.gilt_ab],
            set: {
              gilt_bis: paket.abschnitt.gilt_bis,
              wochenstunden_ch: z.wochenstunden_ch,
              deputat_stunden_ch: z.deputat_stunden_ch,
              doppelbesetzung: z.doppelbesetzung,
              stand,
            },
          })
          .run();
        zuteilungCount += 1;
      }
    }

    // I1: Veraltete importierte Zuteilungen dieses Planstands entfernen (z. B. nach Lehrkraftwechsel im SVWS)
    const existingImpZuts = conn.sqlite
      .prepare(
        `SELECT z.lerngruppe_id, z.person_id, z.ebene, z.gilt_ab
         FROM zuteilung z
         JOIN lerngruppe l ON l.lerngruppe_id = z.lerngruppe_id
         WHERE l.plan_id = ? AND z.zeilenart = 'importiert'`,
      )
      .all(planId) as Array<{ lerngruppe_id: string; person_id: string; ebene: string; gilt_ab: string }>;
    const delZut = conn.sqlite.prepare(
      `DELETE FROM zuteilung WHERE lerngruppe_id = ? AND person_id = ? AND ebene = ? AND gilt_ab = ? AND zeilenart = 'importiert'`,
    );
    for (const ez of existingImpZuts) {
      if (!activeZutKeys.has(`${ez.lerngruppe_id}|${ez.person_id}|${ez.ebene}|${ez.gilt_ab}`)) {
        delZut.run(ez.lerngruppe_id, ez.person_id, ez.ebene, ez.gilt_ab);
        entfernteVeralteteZuteilungen += 1;
      }
    }

    // I1 & N6: Veraltete importierte Lerngruppen dieses Planstands entfernen (vorab FK-Verweise sauber lösen!)
    const existingImpLgs = conn.sqlite
      .prepare(
        `SELECT l.lerngruppe_id
         FROM lerngruppe l
         WHERE l.plan_id = ? AND l.zeilenart = 'importiert'
           AND NOT EXISTS (
             SELECT 1 FROM zuteilung z WHERE z.lerngruppe_id = l.lerngruppe_id AND z.zeilenart = 'geplant'
           )`,
      )
      .all(planId) as Array<{ lerngruppe_id: string }>;
    const clearVorgaenger = conn.sqlite.prepare(
      `UPDATE lerngruppe SET vorgaenger_id = NULL WHERE vorgaenger_id = ?`,
    );
    const clearWunschRef = conn.sqlite.prepare(
      `UPDATE wunsch SET lerngruppe_id = NULL WHERE lerngruppe_id = ?`,
    );
    const delLg = conn.sqlite.prepare(
      `DELETE FROM lerngruppe WHERE lerngruppe_id = ? AND zeilenart = 'importiert'`,
    );
    for (const el of existingImpLgs) {
      if (!activeLgIds.has(el.lerngruppe_id)) {
        const r1 = clearVorgaenger.run(el.lerngruppe_id);
        const r2 = clearWunschRef.run(el.lerngruppe_id);
        geloesteVerweise += Number(r1.changes) + Number(r2.changes);
        delLg.run(el.lerngruppe_id);
        entfernteVeralteteLerngruppen += 1;
      }
    }

    // Bedarf aktualisieren (I1/I2)
    const selBedarfZeilenart = conn.sqlite.prepare(
      `SELECT zeilenart FROM bedarf WHERE aufgabe_id = ? AND plan_id = ?`,
    );
    const activeBedarfIds = new Set<string>();
    for (const [aid, info] of bedarfSumme.entries()) {
      activeBedarfIds.add(aid);
      const exB = selBedarfZeilenart.get(aid, planId) as { zeilenart: string } | undefined;
      if (exB?.zeilenart === "geplant") {
        geschuetzteGeplantZeilen += 1;
        continue;
      }
      conn.db
        .insert(bedarf)
        .values({
          aufgabe_id: aid,
          plan_id: planId,
          soll_stunden_ch: info.std,
          herkunft: "Stundentafel",
          sicherheit: "feststehend",
          berechnung: `SVWS-Ist aus ${info.cnt} Lerngruppen`,
          zeilenart: "importiert",
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: [bedarf.aufgabe_id, bedarf.plan_id],
          set: { soll_stunden_ch: info.std, berechnung: `SVWS-Ist aus ${info.cnt} Lerngruppen`, stand },
        })
        .run();
    }
    const existingImpBedarfe = conn.sqlite
      .prepare(`SELECT aufgabe_id FROM bedarf WHERE plan_id = ? AND zeilenart = 'importiert'`)
      .all(planId) as Array<{ aufgabe_id: string }>;
    const delBedarf = conn.sqlite.prepare(
      `DELETE FROM bedarf WHERE aufgabe_id = ? AND plan_id = ? AND zeilenart = 'importiert'`,
    );
    for (const eb of existingImpBedarfe) {
      if (!activeBedarfIds.has(eb.aufgabe_id)) {
        delBedarf.run(eb.aufgabe_id, planId);
      }
    }

    // 8. Einsätze aus SVWS: Klassenleitungen, Anrechnungen (ohne 945) und Schulfunktionen (I1 + I2 + I3)
    const selEinsatzExisting = conn.sqlite.prepare(
      `SELECT einsatz_id, zeilenart FROM einsatz
       WHERE person_id = ? AND aufgabe_id = ? AND plan_id = ? AND rolle = ? AND detail = ?`,
    );
    const activeEinsatzKeys = new Set<string>();
    let geschuetzteAnrCount = 0;

    const upsertImportEinsatz = (row: {
      person_id: string;
      aufgabe_id: string;
      rolle: string;
      detail: string;
      anrechnungsstunden_ch: number;
      anrechnung_aus: string | null;
      isAnrechnung?: boolean;
    }) => {
      const key = `${row.person_id}|${row.aufgabe_id}|${row.rolle}|${row.detail}`;
      activeEinsatzKeys.add(key);
      const ex = selEinsatzExisting.get(row.person_id, row.aufgabe_id, planId, row.rolle, row.detail) as
        | { einsatz_id: string; zeilenart: string }
        | undefined;
      if (ex?.zeilenart === "geplant") {
        geschuetzteGeplantZeilen += 1;
        if (row.isAnrechnung) geschuetzteAnrCount += 1;
        return;
      }
      if (ex) {
        conn.sqlite
          .prepare(
            `UPDATE einsatz SET anrechnungsstunden_ch = ?, anrechnung_aus = ?, stand = ? WHERE einsatz_id = ?`,
          )
          .run(row.anrechnungsstunden_ch, row.anrechnung_aus, stand, ex.einsatz_id);
      } else {
        conn.db
          .insert(einsatz)
          .values({
            einsatz_id: newId("E"),
            person_id: row.person_id,
            aufgabe_id: row.aufgabe_id,
            plan_id: planId,
            anrechnungsstunden_ch: row.anrechnungsstunden_ch,
            anrechnung_aus: row.anrechnung_aus,
            rolle: row.rolle,
            detail: row.detail,
            zeilenart: "importiert",
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .run();
      }
    };

    // 8a. Klassenleitungen
    if (paket.klassenleitungen.length > 0) {
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: "A_GVP_KL",
          bezeichnung: "Klassenleitung (Sekundarstufe I)",
          art: "Klassenleitung",
          funktionsart: "dauerhaft übertragen",
          gvp_bereich: "1.3 Stufenkoordination",
          gvp_sortierung: 100,
          besetzung_durch: "Schulleitung",
          fuehrende_quelle: "SVWS",
          aktiv: true,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();
      for (const kl of paket.klassenleitungen) {
        const pid = personIdBySvws.get(kl.svws_lehrer_id);
        if (!pid) continue;
        upsertImportEinsatz({
          person_id: pid,
          aufgabe_id: "A_GVP_KL",
          rolle: kl.rolle,
          detail: kl.klassen_kuerzel,
          anrechnungsstunden_ch: 0,
          anrechnung_aus: null,
        });
      }
    }

    // 8b. I3: Anrechnungen (ohne 945 – wird als abgeleitete Leitungszeit nicht doppelt gezählt)
    const anrAgg = new Map<
      string,
      { pid: string; grund: string; topf: string; stundenCh: number }
    >();
    for (const a of paket.anrechnungen) {
      if (a.anrechnungsgrund_krz === "945") continue;
      const pid = personIdBySvws.get(a.svws_lehrer_id);
      if (!pid) {
        throw new Error(`Anrechnung verweist auf unbekannte SVWS-Lehrkraft ${a.svws_lehrer_id}.`);
      }
      const topf = normalisiereAnrechnungTopf(a.topf_vorschlag) ?? "Anrechnungsstunden der Schule";
      const key = `${pid}|${a.anrechnungsgrund_krz}|${topf}`;
      const cur = anrAgg.get(key) ?? {
        pid,
        grund: a.anrechnungsgrund_krz,
        topf,
        stundenCh: 0,
      };
      cur.stundenCh += a.stunden_ch;
      anrAgg.set(key, cur);
    }
    for (const item of anrAgg.values()) {
      const aid = `A_ANR_SVWS_${item.grund}`;
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: aid,
          bezeichnung: `SVWS-Anrechnung Schlüssel ${item.grund}`,
          art: "Anrechnung",
          asd_anrechnungsgrund: item.grund,
          besetzung_durch: "Schulleitung",
          fuehrende_quelle: "SVWS",
          aktiv: true,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();
      upsertImportEinsatz({
        person_id: item.pid,
        aufgabe_id: aid,
        rolle: "Inhaber",
        detail: item.grund,
        anrechnungsstunden_ch: item.stundenCh,
        anrechnung_aus: item.topf,
        isAnrechnung: true,
      });
      anrechnungCount += 1;
    }

    // 8c. I3: Schulfunktionen
    for (const fn of paket.funktionen) {
      if (fn.zuordnungen.length === 0) continue;
      const aid = `A_FN_SVWS_${fn.svws_funktion_id}`;
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: aid,
          bezeichnung: fn.bezeichnung,
          art: "Funktion",
          svws_funktion_id: fn.svws_funktion_id,
          besetzung_durch: "Schulleitung",
          fuehrende_quelle: "SVWS",
          aktiv: true,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: aufgabe.aufgabe_id,
          set: { bezeichnung: fn.bezeichnung, stand },
        })
        .run();
      for (const lid of fn.zuordnungen) {
        const pid = personIdBySvws.get(lid);
        if (!pid) continue;
        upsertImportEinsatz({
          person_id: pid,
          aufgabe_id: aid,
          rolle: "Leitung",
          detail: "",
          anrechnungsstunden_ch: 0,
          anrechnung_aus: null,
        });
        funktionCount += 1;
      }
    }

    // I1: Veraltete importierte Einsätze dieses Planstands entfernen
    const existingImpEinsaetze = conn.sqlite
      .prepare(
        `SELECT einsatz_id, person_id, aufgabe_id, rolle, detail
         FROM einsatz WHERE plan_id = ? AND zeilenart = 'importiert'`,
      )
      .all(planId) as Array<{
      einsatz_id: string;
      person_id: string;
      aufgabe_id: string;
      rolle: string;
      detail: string;
    }>;
    const delEinsatz = conn.sqlite.prepare(
      `DELETE FROM einsatz WHERE einsatz_id = ? AND zeilenart = 'importiert'`,
    );
    for (const ee of existingImpEinsaetze) {
      if (!activeEinsatzKeys.has(`${ee.person_id}|${ee.aufgabe_id}|${ee.rolle}|${ee.detail}`)) {
        delEinsatz.run(ee.einsatz_id);
      }
    }

    // 9. I4: Echte Post-Write-Summenprobe INNERHALB der Transaktion (rollt bei Abweichung atomar zurück!)
    if (geschuetzteZutCount === 0) {
      const dbUnterricht =
        (
          conn.sqlite
            .prepare(
              `SELECT COALESCE(SUM(z.deputat_stunden_ch), 0) AS s
               FROM zuteilung z
               JOIN lerngruppe l ON l.lerngruppe_id = z.lerngruppe_id
               WHERE l.plan_id = ? AND z.zeilenart = 'importiert'`,
            )
            .get(planId) as { s: number }
        )?.s ?? 0;
      if (Math.abs(dbUnterricht - paket.summenprobe_quelle.unterricht_deputat_gesamt_ch) > 1) {
        throw new Error(
          `Post-Write-Summenprobe Unterricht fehlgeschlagen: DB=${dbUnterricht / 100} Std. vs. Quelle=${paket.summenprobe_quelle.unterricht_deputat_gesamt_ch / 100} Std.`,
        );
      }
    }

    if (geschuetzteAnrCount === 0) {
      const dbAnrechnung =
        (
          conn.sqlite
            .prepare(
              `SELECT COALESCE(SUM(anrechnungsstunden_ch), 0) AS s
               FROM einsatz
               WHERE plan_id = ? AND zeilenart = 'importiert' AND aufgabe_id LIKE 'A_ANR_SVWS_%'`,
            )
            .get(planId) as { s: number }
        )?.s ?? 0;
      if (Math.abs(dbAnrechnung - paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch) > 1) {
        throw new Error(
          `Post-Write-Summenprobe Anrechnung fehlgeschlagen: DB=${dbAnrechnung / 100} Std. vs. Quelle=${paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch / 100} Std.`,
        );
      }
    }

    if (geschuetzteKapCount === 0) {
      const dbKapNetto =
        (
          conn.sqlite
            .prepare(
              `SELECT COALESCE(SUM(umfang_ch - ermaessigung_ch - abwesenheit_ch + mehrleistung_ch), 0) AS s
               FROM kapazitaet WHERE plan_id = ? AND zeilenart = 'importiert'`,
            )
            .get(planId) as { s: number }
        )?.s ?? 0;
      if (Math.abs(dbKapNetto - erwarteteImportKapNettoCh) > 1) {
        throw new Error(
          `Post-Write-Kapazitätsprobe fehlgeschlagen: DB=${dbKapNetto / 100} Std. vs. Paket=${erwarteteImportKapNettoCh / 100} Std.`,
        );
      }
    }
    const fkErrors = conn.sqlite.pragma("foreign_key_check") as unknown[];
    if (fkErrors.length > 0) {
      throw new Error(`Fremdschlüsselfehler nach Import: ${JSON.stringify(fkErrors.slice(0, 5))}`);
    }
  }

  // 9. Stufe 3 Sekretariatsliste „Im SVWS zu berichtigen“ synchronisieren & behobene automatisch abhaken (P2-2, P2-3)
  const aktiveSvwsSchluessel = new Set<string>();
  const jetztIso = new Date().toISOString();
  const existingByKey = new Map(
    (
      conn.sqlite
        .prepare(
          `SELECT berichtigung_id, schluessel, status, erledigt_von FROM svws_berichtigung
           WHERE plan_id = ? AND quelle = 'SVWS-Import'`,
        )
        .all(planId) as Array<{
        berichtigung_id: string;
        schluessel: string;
        status: string;
        erledigt_von: string | null;
      }>
    ).map((r) => [r.schluessel, r]),
  );

  // P2-2 & P2-a: Stabiler Schlüssel ohne veränderliche Zählzahlen (z. B. „3 gemeinsame Einträge“, „12 Sch.“, „2,5 Std.“),
  // während echte Kennungen (Jahrgangsstufen wie EF/Q1/Jg. 7, Klassen wie 05a, Kursnamen) erhalten bleiben.
  const normalisiereWarnungsText = (text: string): string =>
    text
      .toLowerCase()
      .replace(
        /(?<!jg\.?\s*)(?<!jahrgang\s*)(?<!kl\.?\s*)(?<!klasse\s*)\b\d+(?:[.,]\d+)?\s*(?=(?:gemeinsame\w*|eintr[äa]g\w*|sch\.|sch[üu]ler\w*|sus\b|std\.|stund\w*|person\w*|f[äa]ll\w*|zeil\w*|kurs\w*))/gi,
        "# ",
      )
      .replace(/\(\s*\d+(?:[.,]\d+)?\s*\)/g, "(#)")
      .replace(/\s+/g, " ")
      .trim();

  for (const w of paket.warnungen) {
    if (w.kategorie !== "im_svws_berichtigen") continue;
    const normText = normalisiereWarnungsText(w.text);
    const textHash = crypto.createHash("sha256").update(normText, "utf-8").digest("hex").slice(0, 10);
    const schluessel = `${w.code}::${w.bezug ?? ""}::${textHash}`;
    aktiveSvwsSchluessel.add(schluessel);
    const prev = existingByKey.get(schluessel);
    const berId = prev?.berichtigung_id ?? newId("BER");

    conn.sqlite
      .prepare(
        `INSERT INTO svws_berichtigung
           (berichtigung_id, plan_id, schluessel, code, text_inhalt, bezug, quelle, status, erstellt_am, erledigt_am, erledigt_von, notiz)
         VALUES (?, ?, ?, ?, ?, ?, 'SVWS-Import', 'offen', ?, NULL, NULL, NULL)
         ON CONFLICT(plan_id, schluessel) DO UPDATE SET
           text_inhalt = excluded.text_inhalt,
           bezug = excluded.bezug,
           status = 'offen',
           erledigt_am = NULL,
           erledigt_von = NULL`,
      )
      .run(berId, planId, schluessel, w.code, w.text, w.bezug ?? null, jetztIso);

    // P2-3: Wiederöffnen nach manuellem Erledigt protokollieren
    if (prev && prev.status === "erledigt") {
      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetztIso,
          benutzer_kennung: "SVWS-Import",
          tabelle: "svws_berichtigung",
          datensatz_id: prev.berichtigung_id,
          aktion: "svws_berichtigung_wiedergeoeffnet_import",
          alt_wert_json: JSON.stringify({ status: prev.status, erledigt_von: prev.erledigt_von }),
          neu_wert_json: JSON.stringify({ status: "offen", code: w.code }),
        })
        .run();
    }
  }
  const updBerErledigt = conn.sqlite.prepare(
    `UPDATE svws_berichtigung
     SET status = 'erledigt', erledigt_am = ?, erledigt_von = 'Auto-Abgleich Folgeimport'
     WHERE berichtigung_id = ?`,
  );
  for (const row of existingByKey.values()) {
    if (row.status === "offen" && !aktiveSvwsSchluessel.has(row.schluessel)) {
      updBerErledigt.run(jetztIso, row.berichtigung_id);
      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetztIso,
          benutzer_kennung: "SVWS-Import",
          tabelle: "svws_berichtigung",
          datensatz_id: row.berichtigung_id,
          aktion: "svws_berichtigung_auto_erledigt",
          alt_wert_json: JSON.stringify({ status: "offen" }),
          neu_wert_json: JSON.stringify({ status: "erledigt", erledigt_von: "Auto-Abgleich Folgeimport" }),
        })
        .run();
    }
  }

  return {
    planId,
    personen: paket.personen.length,
    lerngruppen: paket.lerngruppen.length,
    zuteilungen: zuteilungCount,
    anrechnungen: anrechnungCount,
    funktionen: funktionCount,
    entfernteVeralteteZuteilungen,
    entfernteVeralteteLerngruppen,
    geschuetzteGeplantZeilen,
    geloesteVerweise,
  };
}

/** Übernimmt ein geprüftes fachwerk-import.v1.json atomar per BEGIN IMMEDIATE (inkl. Vorab-Backup & Post-Write-Summenprobe). */
export function uebernehmeImportPaket(
  conn: FachwerkConnection,
  paket: ImportPaketV1,
  optionen?: { backupDir?: string; uebungsdaten?: boolean },
): ImportUebernahmeErgebnis {
  let backupPath: string | null = null;
  if (conn.dbPath !== ":memory:" && optionen?.backupDir) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(optionen.backupDir, `vor-import-${ts}.sqlite`);
    const res = createVerifiedBackup(conn.sqlite, target);
    backupPath = res.backupPath;
  }

  const kern = withImmediateTransaction(conn.sqlite, () =>
    uebernehmeImportPaketInTransaktion(conn, paket, {
      uebungsdaten: optionen?.uebungsdaten,
    }),
  );

  return {
    ...kern,
    backupPath,
  };
}

/** Importiert die komplette synthetische Musterschule (musterschule.json) in die SQLite-Datenbank. */
export function importiereMusterschuleJson(
  conn: FachwerkConnection,
  raw: Record<string, unknown>,
): { planstaende: number; personen: number; lerngruppen: number } {
  const data = raw as Record<string, Array<Record<string, unknown>>>;
  const meta = (raw.meta ?? {}) as Record<string, string>;
  const stand = meta.stand ?? "2026-10-15";

  withImmediateTransaction(conn.sqlite, () => {
    // Vorhandene Fachdaten zurücksetzen (Auth-Tabellen bleiben unberührt!)
    const clearOrder = [
      "svws_berichtigung",
      "rueckmeldung",
      "gvp_fassung",
      "uv_konflikt_status",
      "uv_fassung",
      "variante_aenderung",
      "besetzungsvorgang",
      "zuteilung",
      "fachschaftsstatus",
      "fachrahmen",
      "wunsch",
      "vereinbarung",
      "einsatz",
      "lerngruppe",
      "jahrgangsgeruest",
      "stundentafel",
      "bedarf",
      "voraussetzung",
      "aufgabe",
      "schulprogrammziel",
      "person_qualifikation",
      "qualifikation_extern",
      "qualifikation",
      "kapazitaet",
      "person_extern",
      "person",
      "fach_extern",
      "fach",
      "uebergangsannahme",
      "eingangsprognose",
      "prognoseszenario",
      "klasse_extern",
      "planstand",
    ];
    for (const tbl of clearOrder) {
      conn.sqlite.exec(`DELETE FROM "${tbl}"`);
    }

    conn.db
      .insert(schule_einstellung)
      .values({
        id: 1,
        schulnummer: "999001",
        schulname: "Muster-Gymnasium Weststadt",
        schulform: "GY",
        uebungsdaten_aktiv: true,
        stand,
      })
      .onConflictDoUpdate({
        target: schule_einstellung.id,
        set: {
          schulnummer: "999001",
          schulname: "Muster-Gymnasium Weststadt",
          schulform: "GY",
          uebungsdaten_aktiv: true,
          stand,
        },
      })
      .run();

    // Planstände zuerst ohne Selbstbezüge, danach partner_plan_id/basis_plan_id setzen
    for (const p of data.planstand ?? []) {
      conn.db
        .insert(planstand)
        .values({
          plan_id: String(p.plan_id),
          halbjahr: String(p.halbjahr),
          gilt_ab: String(p.gilt_ab),
          gilt_bis: String(p.gilt_bis),
          art: String(p.art),
          basis_plan_id: null,
          partner_plan_id: null,
          bezeichnung: String(p.bezeichnung),
          anrechnungskontingent_ch: toCentihours(Number(p.anrechnungskontingent_std ?? 0)),
          leitungszeit_ch: toCentihours(Number(p.leitungszeit_std ?? 0)),
          stellen_soll_ch: toCentihours(Number(p.stellen_soll_std ?? 0)),
          svws_planungsabschnitt_id: (p.svws_planungsabschnitt_id as number | null) ?? null,
          erfasst_quelle: String(p.erfasst_quelle ?? "Musterschule"),
          stand: String(p.stand ?? stand),
        })
        .run();
    }
    const updPlan = conn.sqlite.prepare(
      `UPDATE planstand SET basis_plan_id = ?, partner_plan_id = ? WHERE plan_id = ?`,
    );
    for (const p of data.planstand ?? []) {
      if (p.basis_plan_id || p.partner_plan_id) {
        updPlan.run(p.basis_plan_id ?? null, p.partner_plan_id ?? null, p.plan_id);
      }
    }

    for (const s of data.prognoseszenario ?? []) {
      conn.db
        .insert(prognoseszenario)
        .values({
          szenario_id: String(s.szenario_id),
          bezeichnung: String(s.bezeichnung),
          beschreibung: (s.beschreibung as string | null) ?? null,
          ist_standard: Boolean(s.ist_standard),
          kurs_max_gk: Number(s.kurs_max_gk ?? 28),
          kurs_max_lk: Number(s.kurs_max_lk ?? 24),
          erfasst_quelle: String(s.erfasst_quelle ?? "Musterschule"),
          stand: String(s.stand ?? stand),
        })
        .run();
    }
    for (const ep of data.eingangsprognose ?? []) {
      conn.db
        .insert(eingangsprognose)
        .values({
          szenario_id: String(ep.szenario_id),
          schuljahr: String(ep.schuljahr),
          zuege: Number(ep.zuege),
          schuelerzahl: Number(ep.schuelerzahl),
          grundlage: String(ep.grundlage),
          erfasst_quelle: String(ep.erfasst_quelle ?? "Musterschule"),
          stand: String(ep.stand ?? stand),
        })
        .run();
    }
    for (const ua of data.uebergangsannahme ?? []) {
      conn.db
        .insert(uebergangsannahme)
        .values({
          szenario_id: String(ua.szenario_id),
          ziel_jahrgang: String(ua.ziel_jahrgang),
          verbleib_faktor: Number(ua.verbleib_faktor),
          zuzug_extern: Number(ua.zuzug_extern),
          grundlage: String(ua.grundlage),
          erfasst_quelle: String(ua.erfasst_quelle ?? "Musterschule"),
          stand: String(ua.stand ?? stand),
        })
        .run();
    }
    for (const f of data.fach ?? []) {
      conn.db
        .insert(fach)
        .values({
          fach_id: String(f.fach_id),
          kuerzel: String(f.kuerzel),
          bezeichnung: String(f.bezeichnung),
          faechergruppe: String(f.faechergruppe ?? ""),
          aktiv: Boolean(f.aktiv ?? true),
          erfasst_quelle: String(f.erfasst_quelle ?? "Musterschule"),
          stand: String(f.stand ?? stand),
        })
        .run();
    }
    for (const p of data.person ?? []) {
      conn.db
        .insert(person)
        .values({
          person_id: String(p.person_id),
          kuerzel: String(p.kuerzel),
          name: String(p.name),
          vorname: String(p.vorname ?? ""),
          geburtsdatum: (p.geburtsdatum as string | null) ?? null,
          personalgruppe: String(p.personalgruppe),
          dienstherr: String(p.dienstherr),
          lehramt: (p.lehramt as string | null) ?? null,
          status: (p.status as string | null) ?? null,
          amt: (p.amt as string | null) ?? null,
          eintritt_schule: (p.eintritt_schule as string | null) ?? null,
          befristet_bis: (p.befristet_bis as string | null) ?? null,
          abgang_voraussichtlich: (p.abgang_voraussichtlich as string | null) ?? null,
          abgang_art: (p.abgang_art as string | null) ?? null,
          abgang_sicherheit: (p.abgang_sicherheit as string | null) ?? null,
          ist_platzhalter: Boolean(p.ist_platzhalter ?? false),
          erfasst_quelle: String(p.erfasst_quelle ?? "Musterschule"),
          stand: String(p.stand ?? stand),
        })
        .run();
    }
    for (const k of data.kapazitaet ?? []) {
      conn.db
        .insert(kapazitaet)
        .values({
          person_id: String(k.person_id),
          plan_id: String(k.plan_id),
          gilt_ab: String(k.gilt_ab),
          gilt_bis: String(k.gilt_bis),
          einheit: String(k.einheit),
          umfang_ch: toCentihours(Number(k.umfang_std ?? 0)),
          ermaessigung_ch: toCentihours(Number(k.ermaessigung_std ?? 0)),
          abwesenheit_ch: toCentihours(Number(k.abwesenheit_std ?? 0)),
          mehrleistung_ch: toCentihours(Number(k.mehrleistung_std ?? 0)),
          einsatzstatus: String(k.einsatzstatus),
          andere_schule_ch: toCentihours(Number(k.andere_schule_std ?? 0)),
          zeilenart: String(k.zeilenart ?? "importiert"),
          erfasst_quelle: String(k.erfasst_quelle ?? "Musterschule"),
          stand: String(k.stand ?? stand),
        })
        .run();
    }
    for (const q of data.qualifikation ?? []) {
      conn.db
        .insert(qualifikation)
        .values({
          qualifikation_id: String(q.qualifikation_id),
          bezeichnung: String(q.bezeichnung),
          art: String(q.art),
          fach_id: (q.fach_id as string | null) ?? null,
          stufe: (q.stufe as string | null) ?? null,
          erfasst_quelle: String(q.erfasst_quelle ?? "Musterschule"),
          stand: String(q.stand ?? stand),
        })
        .run();
    }
    for (const pq of data.person_qualifikation ?? []) {
      conn.db
        .insert(person_qualifikation)
        .values({
          id: `PQ_${pq.person_id}_${pq.qualifikation_id}`,
          person_id: String(pq.person_id),
          qualifikation_id: String(pq.qualifikation_id),
          nachweis: String(pq.nachweis),
          erworben_am: (pq.erworben_am as string | null) ?? null,
          gueltig_bis: (pq.gueltig_bis as string | null) ?? null,
          erfasst_quelle: String(pq.erfasst_quelle ?? "Musterschule"),
          stand: String(pq.stand ?? stand),
        })
        .run();
    }
    for (const z of data.schulprogrammziel ?? []) {
      conn.db
        .insert(schulprogrammziel)
        .values({
          ziel_id: String(z.ziel_id),
          bezeichnung: String(z.bezeichnung),
          beschlossen_am: (z.beschlossen_am as string | null) ?? null,
          gueltig_bis: (z.gueltig_bis as string | null) ?? null,
          erfasst_quelle: String(z.erfasst_quelle ?? "Musterschule"),
          stand: String(z.stand ?? stand),
        })
        .run();
    }
    // Aufgaben zuerst ohne Selbstbezug, danach uebergeordnete_aufgabe_id
    for (const a of data.aufgabe ?? []) {
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: String(a.aufgabe_id),
          bezeichnung: String(a.bezeichnung),
          art: String(a.art),
          funktionsart: (a.funktionsart as string | null) ?? null,
          gvp_bereich: (a.gvp_bereich as string | null) ?? null,
          gvp_sortierung: (a.gvp_sortierung as number | null) ?? null,
          aufgabenbeschreibung: (a.aufgabenbeschreibung as string | null) ?? null,
          uebergeordnete_aufgabe_id: null,
          fach_id: (a.fach_id as string | null) ?? null,
          stufe: (a.stufe as string | null) ?? null,
          ziel_id: (a.ziel_id as string | null) ?? null,
          fundstelle: (a.fundstelle as string | null) ?? null,
          besetzung_durch: (a.besetzung_durch as string | null) ?? null,
          asd_anrechnungsgrund: (a.asd_anrechnungsgrund as string | null) ?? null,
          fuehrende_quelle: String(a.fuehrende_quelle ?? "Werkzeug"),
          svws_funktion_id: (a.svws_funktion_id as number | null) ?? null,
          aktiv: Boolean(a.aktiv ?? true),
          erfasst_quelle: String(a.erfasst_quelle ?? "Musterschule"),
          stand: String(a.stand ?? stand),
        })
        .run();
    }
    const updAufg = conn.sqlite.prepare(`UPDATE aufgabe SET uebergeordnete_aufgabe_id = ? WHERE aufgabe_id = ?`);
    for (const a of data.aufgabe ?? []) {
      if (a.uebergeordnete_aufgabe_id) updAufg.run(a.uebergeordnete_aufgabe_id, a.aufgabe_id);
    }

    for (const v of data.voraussetzung ?? []) {
      conn.db
        .insert(voraussetzung)
        .values({
          aufgabe_id: String(v.aufgabe_id),
          qualifikation_id: String(v.qualifikation_id),
          pflicht: Boolean(v.pflicht ?? true),
          erfasst_quelle: String(v.erfasst_quelle ?? "Musterschule"),
          stand: String(v.stand ?? stand),
        })
        .run();
    }
    for (const b of data.bedarf ?? []) {
      conn.db
        .insert(bedarf)
        .values({
          aufgabe_id: String(b.aufgabe_id),
          plan_id: String(b.plan_id),
          soll_stunden_ch: toCentihours(Number(b.soll_stunden ?? 0)),
          soll_personen: (b.soll_personen as number | null) ?? null,
          soll_vertretung: (b.soll_vertretung as number | null) ?? null,
          anrechnung_vorgesehen_ch: toCentihours(Number(b.anrechnung_vorgesehen ?? 0)),
          anrechnung_aus: normalisiereAnrechnungTopf(b.anrechnung_aus as string | null),
          herkunft: String(b.herkunft ?? "Stundentafel"),
          sicherheit: String(b.sicherheit ?? "feststehend"),
          berechnung: (b.berechnung as string | null) ?? null,
          zeilenart: String(b.zeilenart ?? "importiert"),
          erfasst_quelle: String(b.erfasst_quelle ?? "Musterschule"),
          stand: String(b.stand ?? stand),
        })
        .run();
    }
    for (const st of data.stundentafel ?? []) {
      conn.db
        .insert(stundentafel)
        .values({
          aufgabe_id: String(st.aufgabe_id),
          jahrgang: String(st.jahrgang),
          gueltig_ab: String(st.gueltig_ab),
          wochenstunden_ch: toCentihours(Number(st.wochenstunden)),
          halbjahre: String(st.halbjahre ?? "beide"),
          erfasst_quelle: String(st.erfasst_quelle ?? "Musterschule"),
          stand: String(st.stand ?? stand),
        })
        .run();
    }
    for (const jg of data.jahrgangsgeruest ?? []) {
      conn.db
        .insert(jahrgangsgeruest)
        .values({
          plan_id: String(jg.plan_id),
          jahrgang: String(jg.jahrgang),
          schuelerzahl: Number(jg.schuelerzahl),
          zuege: (jg.zuege as number | null) ?? null,
          grundlage: String(jg.grundlage),
          zeilenart: String(jg.zeilenart ?? "importiert"),
          erfasst_quelle: String(jg.erfasst_quelle ?? "Musterschule"),
          stand: String(jg.stand ?? stand),
        })
        .run();
    }
    for (const e of data.einsatz ?? []) {
      conn.db
        .insert(einsatz)
        .values({
          einsatz_id: String(e.einsatz_id),
          person_id: String(e.person_id),
          aufgabe_id: String(e.aufgabe_id),
          plan_id: String(e.plan_id),
          unterrichtsstunden_ch: toCentihours(Number(e.unterrichtsstunden ?? 0)),
          doppelbesetzung_ch: toCentihours(Number(e.doppelbesetzung_std ?? 0)),
          anrechnungsstunden_ch: toCentihours(Number(e.anrechnungsstunden ?? 0)),
          anrechnung_aus: normalisiereAnrechnungTopf(e.anrechnung_aus as string | null),
          rolle: String(e.rolle),
          detail: String(e.detail ?? ""),
          beginnt_am: (e.beginnt_am as string | null) ?? null,
          endet_am: (e.endet_am as string | null) ?? null,
          zeilenart: String(e.zeilenart ?? "geplant"),
          erfasst_quelle: String(e.erfasst_quelle ?? "Musterschule"),
          stand: String(e.stand ?? stand),
        })
        .run();
    }
    // Lerngruppen zuerst ohne vorgaenger_id, danach Selbstbezug setzen
    for (const g of data.lerngruppe ?? []) {
      conn.db
        .insert(lerngruppe)
        .values({
          lerngruppe_id: String(g.lerngruppe_id),
          plan_id: String(g.plan_id),
          aufgabe_id: String(g.aufgabe_id),
          jahrgang: String(g.jahrgang),
          bezeichnung: String(g.bezeichnung),
          kursart: String(g.kursart),
          wochenstunden_ch: toCentihours(Number(g.wochenstunden)),
          schuelerzahl: (g.schuelerzahl as number | null) ?? null,
          gilt_in: String(g.gilt_in ?? "beide"),
          kooperation: String(g.kooperation ?? "nein"),
          kooperationsschule: (g.kooperationsschule as string | null) ?? null,
          schiene: (g.schiene as string | null) ?? null,
          vorgaenger_id: null,
          zeilenart: String(g.zeilenart ?? "importiert"),
          svws_lerngruppe_id: (g.svws_lerngruppe_id as string | null) ?? null,
          erfasst_quelle: String(g.erfasst_quelle ?? "Musterschule"),
          stand: String(g.stand ?? stand),
        })
        .run();
    }
    const updLg = conn.sqlite.prepare(`UPDATE lerngruppe SET vorgaenger_id = ? WHERE lerngruppe_id = ?`);
    for (const g of data.lerngruppe ?? []) {
      if (g.vorgaenger_id) updLg.run(g.vorgaenger_id, g.lerngruppe_id);
    }

    for (const w of data.wunsch ?? []) {
      conn.db
        .insert(wunsch)
        .values({
          wunsch_id: String(w.wunsch_id),
          person_id: String(w.person_id),
          fach_id: (w.fach_id as string | null) ?? null,
          aufgabe_id: (w.aufgabe_id as string | null) ?? null,
          lerngruppe_id: (w.lerngruppe_id as string | null) ?? null,
          qualifikation_id: (w.qualifikation_id as string | null) ?? null,
          richtung: String(w.richtung),
          stufe: (w.stufe as string | null) ?? null,
          jahrgang: (w.jahrgang as string | null) ?? null,
          stunden_von_ch: w.stunden_von != null ? toCentihours(Number(w.stunden_von)) : null,
          stunden_bis_ch: w.stunden_bis != null ? toCentihours(Number(w.stunden_bis)) : null,
          ab_halbjahr: (w.ab_halbjahr as string | null) ?? null,
          text_inhalt: (w.text as string | null) ?? null,
          erfasst_am: String(w.erfasst_am),
          verfaellt_am: String(w.verfaellt_am),
          sichtbar_fuer: String(w.sichtbar_fuer),
          erfasst_quelle: String(w.erfasst_quelle ?? "Selbstauskunft"),
          stand: String(w.stand ?? stand),
        })
        .run();
    }
    for (const vb of data.vereinbarung ?? []) {
      const vbObj = {
        person_id: String(vb.person_id),
        aufgabe_id: String(vb.aufgabe_id),
        ziel: String(vb.ziel),
        unterstuetzung: String(vb.unterstuetzung),
        termin: (vb.termin as string | null) ?? null,
        status: String(vb.status),
        gespraech_am: String(vb.gespraech_am),
        ruecksprache_bis: (vb.ruecksprache_bis as string | null) ?? null,
      };
      const vonBeiden = Boolean(vb.von_beiden_bestaetigt);
      conn.db
        .insert(vereinbarung)
        .values({
          vereinbarung_id: String(vb.vereinbarung_id),
          ...vbObj,
          sl_bestaetigt_am: `${vbObj.gespraech_am}T00:00:00.000Z`,
          lk_bestaetigt_am: vonBeiden ? `${vbObj.gespraech_am}T00:00:00.000Z` : null,
          von_beiden_bestaetigt: vonBeiden,
          inhalt_hash: berechneVereinbarungInhaltHash(vbObj),
          erfasst_quelle: String(vb.erfasst_quelle ?? "Gespräch"),
          stand: String(vb.stand ?? stand),
        })
        .run();
    }
    for (const fr of data.fachrahmen ?? []) {
      conn.db
        .insert(fachrahmen)
        .values({
          person_id: String(fr.person_id),
          plan_id: String(fr.plan_id),
          fach_id: String(fr.fach_id),
          stufe: String(fr.stufe ?? "alle"),
          stunden_soll_ch: toCentihours(Number(fr.stunden_soll)),
          toleranz_ch: toCentihours(Number(fr.toleranz_std ?? 1.0)),
          erfasst_quelle: String(fr.erfasst_quelle ?? "Schulleitung"),
          stand: String(fr.stand ?? stand),
        })
        .run();
    }
    for (const fs of data.fachschaftsstatus ?? []) {
      conn.db
        .insert(fachschaftsstatus)
        .values({
          plan_id: String(fs.plan_id),
          fach_id: String(fs.fach_id),
          status: String(fs.status),
          eingereicht_am: (fs.eingereicht_am as string | null) ?? null,
          quelle_formular: (fs.quelle_formular as string | null) ?? null,
          erfasst_quelle: String(fs.erfasst_quelle ?? "Schulleitung"),
          stand: String(fs.stand ?? stand),
        })
        .run();
    }
    for (const z of data.zuteilung ?? []) {
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: String(z.lerngruppe_id),
          person_id: String(z.person_id),
          ebene: String(z.ebene),
          gilt_ab: String(z.gilt_ab),
          gilt_bis: String(z.gilt_bis),
          wochenstunden_ch: toCentihours(Number(z.wochenstunden)),
          deputat_stunden_ch: toCentihours(Number(z.deputat_stunden)),
          doppelbesetzung: Boolean(z.doppelbesetzung ?? false),
          zeilenart: String(z.zeilenart ?? "importiert"),
          erfasst_quelle: String(z.erfasst_quelle ?? "Musterschule"),
          stand: String(z.stand ?? stand),
        })
        .run();
    }
    for (const bv of data.besetzungsvorgang ?? []) {
      conn.db
        .insert(besetzungsvorgang)
        .values({
          vorgang_id: String(bv.vorgang_id),
          aufgabe_id: String(bv.aufgabe_id),
          plan_id: String(bv.plan_id),
          status: String(bv.status),
          ausschreibung_am: (bv.ausschreibung_am as string | null) ?? null,
          besetzt_ab: (bv.besetzt_ab as string | null) ?? null,
          uebergabe_bis: (bv.uebergabe_bis as string | null) ?? null,
          notiz: (bv.notiz as string | null) ?? null,
          erfasst_quelle: String(bv.erfasst_quelle ?? "Schulleitung"),
          stand: String(bv.stand ?? stand),
        })
        .run();
    }
    for (const va of data.variante_aenderung ?? []) {
      conn.db
        .insert(variante_aenderung)
        .values({
          aenderung_id: String(va.aenderung_id),
          variante_plan_id: String(va.variante_plan_id),
          ziel_tabelle: String(va.ziel_tabelle),
          ziel_id: String(va.ziel_id),
          aktion: String(va.aktion),
          payload_json: String(va.payload_json),
          erstellt_am: String(va.erstellt_am ?? stand),
          erfasst_quelle: String(va.erfasst_quelle ?? "Schulleitung"),
          stand: String(va.stand ?? stand),
        })
        .run();
    }
  });

  const fkErrors = conn.sqlite.pragma("foreign_key_check") as unknown[];
  if (fkErrors.length > 0) {
    throw new Error(`Fremdschlüsselfehler nach Musterschule-Import: ${JSON.stringify(fkErrors.slice(0, 5))}`);
  }

  return {
    planstaende: (data.planstand ?? []).length,
    personen: (data.person ?? []).length,
    lerngruppen: (data.lerngruppe ?? []).length,
  };
}
