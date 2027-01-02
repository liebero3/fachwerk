import crypto from "node:crypto";
import { and, eq, getTableName, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import {
  aufgabe,
  bedarf,
  besetzungsvorgang,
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
import { berechneVereinbarungInhaltHash, lokalesDatumAusZeitstempelDe } from "@fachwerk/portal-paket";
import { holeAbzugGepuffert } from "./abzug-puffer.ts";
import { protokolliere } from "./protokoll.ts";
import { addiere, anhaengen, aufnehmen, EBENE_ENTSCHEIDUNG, felder, legeVorabBackupAn } from "./uv-helfer.ts";
import { Fachfehler } from "./validierung.ts";
import type { PlanAbzug } from "./types.ts";

interface BloomFilterMeta {
  version: "v0" | "hmac-v1";
  saltFingerprint: string | null;
}

interface ParsedBloomFilter extends BloomFilterMeta {
  hex: string;
}

interface TeilgruppenSaltWechsel {
  basis: string;
  altVersion: "v0" | "hmac-v1";
  altFingerprint: string | null;
}

/** R8: Extrahiert Basis-Schlüssel vor `_TG_` für Teilgruppen einer Klasse/Fach/Kursart. */
function extrahiereTeilgruppenBasis(svwsKey: string): string | null {
  const m = /^(KV_\d+_\d+_[^_|]+)_TG_/.exec(svwsKey);
  return m ? m[1]! : null;
}

/** Z3: Parst sowohl `|BF:<hex>` (v0) als auch `|BF1:<fp>:<hex>` (hmac-v1). */
function extrahiereBloomFilter(svwsLgId: string | null | undefined): ParsedBloomFilter | null {
  if (!svwsLgId) return null;
  const mV1 = /\|BF1:([0-9a-f]{16}):([0-9a-f]{32})$/.exec(svwsLgId);
  if (mV1) {
    return { version: "hmac-v1", saltFingerprint: mV1[1]!, hex: mV1[2]! };
  }
  const mV0 = /\|BF:([0-9a-f]{32})$/.exec(svwsLgId);
  if (mV0) {
    return { version: "v0", saltFingerprint: null, hex: mV0[1]! };
  }
  return null;
}

function ermittlePaketBfMeta(paket: ImportPaketV1): BloomFilterMeta {
  if (paket.teilgruppen_bf_version === "hmac-v1" && paket.teilgruppen_bf_salt_fingerprint) {
    return { version: "hmac-v1", saltFingerprint: paket.teilgruppen_bf_salt_fingerprint };
  }
  return { version: "v0", saltFingerprint: null };
}

function sindBloomFilterKompatibel(a: BloomFilterMeta, b: BloomFilterMeta): boolean {
  if (a.version !== b.version) return false;
  if (a.version === "hmac-v1") {
    return a.saltFingerprint !== null && a.saltFingerprint === b.saltFingerprint;
  }
  return true;
}

function formatiereSvwsLerngruppeId(svwsKey: string, bf: string | undefined, bfMeta: BloomFilterMeta): string {
  if (!bf) return svwsKey;
  if (bfMeta.version === "hmac-v1" && bfMeta.saltFingerprint) {
    return `${svwsKey}|BF1:${bfMeta.saltFingerprint}:${bf}`;
  }
  return `${svwsKey}|BF:${bf}`;
}

function formatiereBfVersionLabel(version: "v0" | "hmac-v1", saltFingerprint: string | null): string {
  return version === "hmac-v1" && saltFingerprint
    ? `hmac-v1 (Fingerabdruck ${saltFingerprint})`
    : "v0 (ohne Salt)";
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

/** SVWS-Lehrer-ID → person_id aus den bisherigen Importen. */
function ladeSvwsPersonen(db: FachwerkDb): Map<number, string> {
  return new Map(
    db
      .select()
      .from(person_extern)
      .all()
      .filter((e) => e.quelle === "SVWS")
      .map((e) => [Number(e.extern_id), e.person_id]),
  );
}

/**
 * R8 & P2-15 & Z3: Ordnet eingehende Teilgruppen derselben Klasse/Fach/Kursart über die größte
 * Schnittmenge (128-Bit-Bloom-Filter, ohne Schüler-IDs) stabil an bestehende Lerngruppen-IDs.
 * Bloom-Filter werden nur verglichen, wenn Version und (bei hmac-v1) Salt-Fingerabdruck exakt
 * übereinstimmen; ansonsten erfolgt ein sauberer Rückfall auf das Lehrkraft-Matching samt Hinweis.
 */
function loeseTeilgruppenZuordnung(
  db: FachwerkDb,
  planId: string,
  eingehend: ImportPaketV1["lerngruppen"],
  svwsPersonZuPid: Map<number, string>,
  paketBfMeta: BloomFilterMeta,
): {
  lgIdBySvwsKey: Map<string, string>;
  unklareBasen: string[];
  saltWechsel: TeilgruppenSaltWechsel[];
} {
  const lgIdBySvwsKey = new Map<string, string>();
  const unklareBasen: string[] = [];
  const saltWechsel: TeilgruppenSaltWechsel[] = [];

  // Bisherige Hauptlehrkräfte aus importierten Zuteilungen (ohne Doppelbesetzung)
  const hauptPersonIds = new Map<string, Set<string>>();
  const importierteHauptzuteilungen = db
    .select({ lerngruppe_id: zuteilung.lerngruppe_id, person_id: zuteilung.person_id })
    .from(zuteilung)
    .innerJoin(lerngruppe, eq(lerngruppe.lerngruppe_id, zuteilung.lerngruppe_id))
    .where(
      and(
        eq(lerngruppe.plan_id, planId),
        eq(zuteilung.zeilenart, "importiert"),
        eq(zuteilung.doppelbesetzung, false),
      ),
    )
    .all();
  for (const z of importierteHauptzuteilungen) aufnehmen(hauptPersonIds, z.lerngruppe_id, z.person_id);

  // Bestehende Teilgruppen nach Basis-Präfix gruppieren
  const altByBasis = new Map<
    string,
    Array<{ lerngruppe_id: string; bf: ParsedBloomFilter | null; hauptPersonIds: Set<string> }>
  >();
  const prefix = `LG_${planId}_`;
  for (const b of db.select().from(lerngruppe).where(eq(lerngruppe.plan_id, planId)).all()) {
    if (!b.lerngruppe_id.startsWith(prefix)) continue;
    const basis = extrahiereTeilgruppenBasis(b.lerngruppe_id.slice(prefix.length));
    if (!basis) continue;
    anhaengen(altByBasis, basis, {
      lerngruppe_id: b.lerngruppe_id,
      bf: extrahiereBloomFilter(b.svws_lerngruppe_id),
      hauptPersonIds: hauptPersonIds.get(b.lerngruppe_id) ?? new Set(),
    });
  }

  // Eingehende Teilgruppen nach Basis-Präfix gruppieren
  const neuByBasis = new Map<string, ImportPaketV1["lerngruppen"]>();
  for (const lg of eingehend) {
    const basis = extrahiereTeilgruppenBasis(lg.svws_key);
    if (!basis || !lg.teilgruppen_bf) {
      lgIdBySvwsKey.set(lg.svws_key, `LG_${planId}_${lg.svws_key}`);
      continue;
    }
    anhaengen(neuByBasis, basis, lg);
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

    // Z3: Kompatibilitätsprüfung von Version und Salt-Fingerabdruck vor jeder Jaccard-Berechnung
    const inkompatibleAlt = altMitBf.filter((a) => !sindBloomFilterKompatibel(paketBfMeta, a.bf!));
    const alleAltKompatibel = inkompatibleAlt.length === 0;
    if (!alleAltKompatibel) {
      const gesehen = new Set<string>();
      for (const alt of inkompatibleAlt) {
        const key = `${alt.bf!.version}:${alt.bf!.saltFingerprint ?? ""}`;
        if (gesehen.has(key)) continue;
        gesehen.add(key);
        saltWechsel.push({
          basis,
          altVersion: alt.bf!.version,
          altFingerprint: alt.bf!.saltFingerprint,
        });
      }
    }

    // Score-Matrix (Jaccard nur, wenn alle Altfilter der Basis kompatibel sind + Lehrkraft-Matching)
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
        const jaccard = alleAltKompatibel ? bloomJaccard(neu.teilgruppen_bf!, alt.bf!.hex) : 0;
        const lehrerMatch = [...neuHauptPids].some((pid) => alt.hauptPersonIds.has(pid)) ? 1 : 0;
        pairs.push({ neuIdx: ni, altIdx: ai, jaccard, lehrerMatch });
      }
    }

    // Z2: Rauschfestes Matching — ein Bloom-Signal gilt nur als eindeutig stark, wenn alle
    // Altfilter dieser Gruppe kompatibel sind, die Überlappung >= 0.35 liegt und der Vorsprung
    // vor der zweitbesten Alternative >= 0.10 beträgt.
    // Bei inkompatiblem Salt/Verfahren oder Rauschen entscheidet zuerst die bisherige Lehrkraft;
    // ohne eindeutige Lehrkraft-Übereinstimmung wird TEILGRUPPEN_ZUORDNUNG_UNKLAR gemeldet.
    const MIN_BF_JACCARD_STARK = 0.35;
    const MIN_BF_ABSTAND = 0.10;
    const starkerBfPaar = new Set<string>();
    const starkZielZaehler = new Map<number, number>();
    const fallbackZielZaehler = new Map<number, number>();

    for (let ni = 0; ni < neuList.length; ni++) {
      const cands = pairs
        .filter((p) => p.neuIdx === ni)
        .sort((a, b) => b.jaccard - a.jaccard || b.lehrerMatch - a.lehrerMatch);
      const best = alleAltKompatibel ? cands[0] : undefined;
      const second = alleAltKompatibel ? cands[1] : undefined;
      const abstand = best ? best.jaccard - (second?.jaccard ?? 0) : 0;
      const istStark = Boolean(
        alleAltKompatibel && best && best.jaccard >= MIN_BF_JACCARD_STARK && (!second || abstand >= MIN_BF_ABSTAND),
      );
      if (istStark && best) {
        starkerBfPaar.add(`${best.neuIdx}:${best.altIdx}`);
        starkZielZaehler.set(best.altIdx, (starkZielZaehler.get(best.altIdx) ?? 0) + 1);
      } else {
        const lkTreffer = cands.filter((c) => c.lehrerMatch > 0);
        if (lkTreffer.length !== 1) {
          if (!unklareBasen.includes(basis)) unklareBasen.push(basis);
        } else {
          const zielAltIdx = lkTreffer[0]!.altIdx;
          fallbackZielZaehler.set(zielAltIdx, (fallbackZielZaehler.get(zielAltIdx) ?? 0) + 1);
        }
      }
    }

    // N-zu-1-Kollisionen erkennen: bilden mehrere neue Teilgruppen derselben Basis per Lehrkraft-Fallback
    // (oder starkem Bloom-Signal) auf dieselbe Alt-Teilgruppe ab, ist die Zuordnung nicht eindeutig.
    for (const [altIdx, anzahl] of fallbackZielZaehler) {
      if (anzahl > 1 || (starkZielZaehler.get(altIdx) ?? 0) > 0) {
        if (!unklareBasen.includes(basis)) unklareBasen.push(basis);
      }
    }
    for (const anzahl of starkZielZaehler.values()) {
      if (anzahl > 1 && !unklareBasen.includes(basis)) unklareBasen.push(basis);
    }

    // Gieriges Maximum-Weight-Matching:
    // 1. Eindeutig starke Bloom-Überlappungen (schlagen auch Lehrkraftwechsel)
    // 2. Bei schwachem/knappem/inkompatiblem Bloom-Signal gewinnt lehrerMatch VOR Jaccard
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

  return { lgIdBySvwsKey, unklareBasen, saltWechsel };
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
    fach_extern: db.select().from(fach_extern).all(),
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
  const listen: Record<ImportWarnung["kategorie"], ImportWarnung[]> = {
    zur_kenntnis: [],
    zu_entscheiden: [],
    im_svws_berichtigen: [],
  };
  const { zur_kenntnis: zurKenntnis, zu_entscheiden: zuEntscheiden } = listen;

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

  for (const w of paket.warnungen) listen[w.kategorie].push(w);

  // I2 & N5 & N6 & P2-16 & R8: Geplante Zeilen, Teilgruppen-Matching & Verweise auf entfallene Lerngruppen prüfen
  const targetPlanId = paket.abschnitt.halbjahr;
  const bestehendePlanLgs = db
    .select({
      id: lerngruppe.lerngruppe_id,
      plan_id: lerngruppe.plan_id,
      bezeichnung: lerngruppe.bezeichnung,
      zeilenart: lerngruppe.zeilenart,
    })
    .from(lerngruppe)
    .all()
    .filter((l) => l.plan_id === targetPlanId);
  const bestehendePlanLgIds = new Set(bestehendePlanLgs.map((l) => l.id));
  const alleZutsFuerPlan = db
    .select({
      lg: zuteilung.lerngruppe_id,
      zeilenart: zuteilung.zeilenart,
    })
    .from(zuteilung)
    .all()
    .filter((z) => bestehendePlanLgIds.has(z.lg));

  const paketBfMeta = ermittlePaketBfMeta(paket);
  const { lgIdBySvwsKey: previewLgMap, unklareBasen, saltWechsel } = loeseTeilgruppenZuordnung(
    db,
    targetPlanId,
    paket.lerngruppen,
    ladeSvwsPersonen(db),
    paketBfMeta,
  );
  if (saltWechsel.length > 0) {
    const altLabels = [...new Set(saltWechsel.map((s) => formatiereBfVersionLabel(s.altVersion, s.altFingerprint)))];
    const neuLabel = formatiereBfVersionLabel(paketBfMeta.version, paketBfMeta.saltFingerprint);
    const betroffeneBasen = new Set(saltWechsel.map((s) => s.basis)).size;
    zurKenntnis.push({
      kategorie: "zur_kenntnis",
      code: "TEILGRUPPEN_SALT_GEWECHSELT",
      text: `Teilgruppen-Bloom-Filter nutzen ein anderes Verfahren oder einen anderen Salt als der bestehende Stand (bisher: ${altLabels.join(", ")}, neu: ${neuLabel}; ${betroffeneBasen} Teilgruppen-Gruppe(n)). Das Schülermengen-Matching wurde ausgesetzt und auf Lehrkraft-Matching zurückgefallen – bitte prüfen, ob beim Export der gewohnte schulspezifische Salt verwendet wurde.`,
    });
  }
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
      addiere(jeLehrerBer, String(z.svws_lehrer_id), z.deputat_stunden_ch);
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
    ...listen,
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

/** Legt die einzige Zeile der Schuleinstellungen an bzw. aktualisiert sie (übrige Schalter bleiben unverändert). */
function speichereSchuleinstellung(
  conn: FachwerkConnection,
  werte: { schulnummer: string; schulname: string; schulform: string; uebungsdaten_aktiv: boolean; stand: string },
): void {
  conn.db
    .insert(schule_einstellung)
    .values({ id: 1, ...werte })
    .onConflictDoUpdate({ target: schule_einstellung.id, set: werte })
    .run();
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
  const stand = lokalesDatumAusZeitstempelDe(paket.erzeugt_am);
  const planId = paket.abschnitt.halbjahr;
  const { gilt_ab, gilt_bis } = paket.abschnitt;
  const quelle = paket.summenprobe_quelle;
  const herkunft = { erfasst_quelle: "SVWS-Extraktor", stand };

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

  /** I2: Prüft (und zählt), ob eine manuell geplante Zeile vorliegt, die der Import nicht überschreiben darf. */
  const geplantPruefung = (tabelle: string, ...schluessel: string[]) => {
    const stmt = conn.sqlite.prepare(
      `SELECT zeilenart FROM ${tabelle} WHERE ${schluessel.map((s) => `${s} = ?`).join(" AND ")}`,
    );
    return (...werte: string[]): boolean => {
      const istGeplant = (stmt.get(...werte) as { zeilenart: string } | undefined)?.zeilenart === "geplant";
      if (istGeplant) geschuetzteGeplantZeilen += 1;
      return istGeplant;
    };
  };

  /** I1: Entfernt importierte Zeilen dieses Planstands, deren Schlüssel im Paket nicht mehr vorkommt. */
  const entferneVeraltete = (tabelle: string, schluessel: string[], aktiv: Set<string>): number => {
    const imPlan =
      tabelle === "zuteilung"
        ? "lerngruppe_id IN (SELECT lerngruppe_id FROM lerngruppe WHERE plan_id = ?)"
        : "plan_id = ?";
    const importierte = conn.sqlite
      .prepare(
        `SELECT rowid AS zeile, ${schluessel.join(", ")} FROM ${tabelle} WHERE ${imPlan} AND zeilenart = 'importiert'`,
      )
      .all(planId) as Array<Record<string, string | number>>;
    const veraltet = importierte.filter((r) => !aktiv.has(schluessel.map((s) => r[s]).join("|")));
    const loesche = conn.sqlite.prepare(`DELETE FROM ${tabelle} WHERE rowid = ?`);
    for (const r of veraltet) loesche.run(r.zeile);
    return veraltet.length;
  };

  /** Neue Aufgabe aus dem SVWS (Einfügung mit den gemeinsamen Vorgaben; Konfliktverhalten bestimmt der Aufrufer). */
  const aufgabeAusSvws = (werte: Omit<typeof aufgabe.$inferInsert, "erfasst_quelle" | "stand">) =>
    conn.db.insert(aufgabe).values({
      ...werte,
      besetzung_durch: "Schulleitung",
      fuehrende_quelle: "SVWS",
      aktiv: true,
      ...herkunft,
    });
  {
    // 0. Schuleinstellungen aktualisieren (Datenschutz-Schalter bleiben standardmäßig aus!)
    speichereSchuleinstellung(conn, {
      schulnummer: paket.schule.schulnummer,
      schulname: paket.schule.bezeichnung,
      schulform: paket.schule.schulform,
      uebungsdaten_aktiv: optionen?.uebungsdaten ?? false,
      stand,
    });

    // 1. Planstand anlegen/aktualisieren
    conn.db
      .insert(planstand)
      .values({
        plan_id: planId,
        halbjahr: planId,
        gilt_ab,
        gilt_bis,
        art: "gültig",
        bezeichnung: `SVWS-Import ${planId}`,
        ...herkunft,
      })
      .onConflictDoUpdate({
        target: planstand.plan_id,
        set: { gilt_ab, gilt_bis, stand },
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
            ...herkunft,
          })
          .onConflictDoUpdate({
            target: fach.fach_id,
            set: { bezeichnung: f.bezeichnung, aktiv: f.sichtbar, stand },
          })
          .run();
      }
      const zuordnung = { fach_id: fid, statistik_krz: statKrz };
      conn.db
        .insert(fach_extern)
        .values({ quelle: "SVWS", svws_fach_krz: f.fach_krz, ...zuordnung })
        .onConflictDoUpdate({ target: [fach_extern.quelle, fach_extern.svws_fach_krz], set: zuordnung })
        .run();
    }

    // 3. Personen & person_extern (I5: inkl. eintritt_schule, abgang_*, gu_id aktualisieren!)
    const personIdBySvws = ladeSvwsPersonen(conn.db);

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
      const stammdaten = {
        ...felder(p, "kuerzel", "name", "vorname", "status", "amt", "eintritt_schule"),
        abgang_voraussichtlich: p.abgang_vollzogen ?? prevP?.abgang_voraussichtlich ?? null,
        abgang_art: p.abgang_vollzogen ? p.abgang_grund : (prevP?.abgang_art ?? p.abgang_grund),
        abgang_sicherheit: p.abgang_vollzogen ? "feststehend" : (prevP?.abgang_sicherheit ?? null),
        stand,
      };
      conn.db
        .insert(person)
        .values({
          person_id: pid,
          ...stammdaten,
          personalgruppe,
          dienstherr: p.person_typ === "LEHRKRAFT" ? "Land" : "Schulträger",
          ist_platzhalter: false,
          ...herkunft,
        })
        .onConflictDoUpdate({ target: person.person_id, set: stammdaten })
        .run();

      const kennung = { extern_id: String(p.svws_id), gu_id: p.gu_id };
      conn.db
        .insert(person_extern)
        .values({ person_id: pid, quelle: "SVWS", ...kennung })
        .onConflictDoUpdate({ target: [person_extern.person_id, person_extern.quelle], set: kennung })
        .run();
    }

    // 4. Kapazitäten (I1: veraltete importiert entfernen; I2: zeilenart='geplant' niemals überschreiben!)
    const istGeplanteKapazitaet = geplantPruefung("kapazitaet", "person_id", "plan_id", "gilt_ab");
    const activeKapKeys = new Set<string>();
    let erwarteteImportKapNettoCh = 0;
    let geschuetzteKapCount = 0;

    for (const k of paket.kapazitaeten) {
      const pid = personIdBySvws.get(k.svws_lehrer_id);
      if (!pid) {
        throw new Error(`Kapazität verweist auf unbekannte SVWS-Lehrkraft ${k.svws_lehrer_id}.`);
      }
      activeKapKeys.add(`${pid}|${gilt_ab}`);
      if (istGeplanteKapazitaet(pid, planId, gilt_ab)) {
        geschuetzteKapCount += 1;
        continue;
      }
      erwarteteImportKapNettoCh +=
        k.umfang_ch - k.ermaessigung_ch - k.abwesenheit_ch + k.mehrleistung_ch;
      const werte = {
        gilt_bis,
        ...felder(k, "umfang_ch", "ermaessigung_ch", "abwesenheit_ch", "mehrleistung_ch", "einsatzstatus"),
        stand,
      };
      conn.db
        .insert(kapazitaet)
        .values({
          person_id: pid,
          plan_id: planId,
          gilt_ab,
          einheit: k.einheit,
          andere_schule_ch: 0,
          zeilenart: "importiert",
          ...herkunft,
          ...werte,
        })
        .onConflictDoUpdate({
          target: [kapazitaet.person_id, kapazitaet.plan_id, kapazitaet.gilt_ab],
          set: werte,
        })
        .run();
    }
    entferneVeraltete("kapazitaet", ["person_id", "gilt_ab"], activeKapKeys);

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
            ...herkunft,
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
            ...herkunft,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    // 6. Jahrgangsgerüst & klasse_extern (I1/I2)
    const istGeplanterJahrgang = geplantPruefung("jahrgangsgeruest", "plan_id", "jahrgang");
    const activeJgs = new Set<string>();
    conn.sqlite.prepare(`DELETE FROM klasse_extern WHERE plan_id = ?`).run(planId);
    for (const jg of paket.jahrgaenge) {
      activeJgs.add(jg.jahrgang);
      if (!istGeplanterJahrgang(planId, jg.jahrgang)) {
        const werte = { ...felder(jg, "schuelerzahl", "zuege"), stand };
        conn.db
          .insert(jahrgangsgeruest)
          .values({
            plan_id: planId,
            jahrgang: jg.jahrgang,
            ...werte,
            grundlage: "Ist",
            zeilenart: "importiert",
            ...herkunft,
          })
          .onConflictDoUpdate({
            target: [jahrgangsgeruest.plan_id, jahrgangsgeruest.jahrgang],
            set: werte,
          })
          .run();
      }
      for (const kl of jg.klassen) {
        conn.db
          .insert(klasse_extern)
          .values({
            plan_id: planId,
            jahrgang: jg.jahrgang,
            ...felder(kl, "klassen_kuerzel", "svws_klasse_id", "vklasse_kuerzel"),
          })
          .onConflictDoNothing()
          .run();
      }
    }
    entferneVeraltete("jahrgangsgeruest", ["jahrgang"], activeJgs);

    // 7. Lerngruppen, Unterrichtsaufgaben, Zuteilungen & Bedarf (I1 Bereinigung + I2 Schutz + E8 Scheingruppen + R8 Teilgruppen-Matching)
    const istGeplanteLerngruppe = geplantPruefung("lerngruppe", "lerngruppe_id");
    const zuteilungsSchluessel = ["lerngruppe_id", "person_id", "ebene", "gilt_ab"];
    const istGeplanteZuteilung = geplantPruefung("zuteilung", ...zuteilungsSchluessel);
    const paketBfMeta = ermittlePaketBfMeta(paket);
    const { lgIdBySvwsKey } = loeseTeilgruppenZuordnung(
      conn.db,
      planId,
      paket.lerngruppen,
      personIdBySvws,
      paketBfMeta,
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
            ...herkunft,
          })
          .onConflictDoNothing()
          .run();
      }
      const stufeKey = lg.stufe === "Sek I" ? "SEK1" : "SEK2";
      const aid = `A_U_${statKrz}_${stufeKey}`;
      aufgabeAusSvws({
        aufgabe_id: aid,
        bezeichnung: `Unterricht ${statKrz} ${lg.stufe}`,
        art: "Unterricht",
        fach_id: fid,
        stufe: lg.stufe,
      })
        .onConflictDoNothing()
        .run();

      const lgId = lgIdBySvwsKey.get(lg.svws_key) ?? `LG_${planId}_${lg.svws_key}`;
      activeLgIds.add(lgId);
      if (!istGeplanteLerngruppe(lgId)) {
        const werte = {
          ...felder(lg, "bezeichnung", "kursart", "wochenstunden_ch", "schuelerzahl", "gilt_in"),
          svws_lerngruppe_id: formatiereSvwsLerngruppeId(lg.svws_key, lg.teilgruppen_bf, paketBfMeta),
          stand,
        };
        conn.db
          .insert(lerngruppe)
          .values({
            lerngruppe_id: lgId,
            plan_id: planId,
            aufgabe_id: aid,
            ...felder(lg, "jahrgang", "kooperation", "schiene", "svws_kurzbez", "klassen_kuerzel"),
            zeilenart: "importiert",
            ...herkunft,
            ...werte,
          })
          .onConflictDoUpdate({ target: lerngruppe.lerngruppe_id, set: werte })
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
        const ebene = EBENE_ENTSCHEIDUNG;
        activeZutKeys.add(`${lgId}|${pid}|${ebene}|${gilt_ab}`);
        if (istGeplanteZuteilung(lgId, pid, ebene, gilt_ab)) {
          geschuetzteZutCount += 1;
          continue;
        }
        const werte = {
          gilt_bis,
          ...felder(z, "wochenstunden_ch", "deputat_stunden_ch", "doppelbesetzung"),
          stand,
        };
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: lgId,
            person_id: pid,
            ebene,
            gilt_ab,
            zeilenart: "importiert",
            ...herkunft,
            ...werte,
          })
          .onConflictDoUpdate({
            target: [zuteilung.lerngruppe_id, zuteilung.person_id, zuteilung.ebene, zuteilung.gilt_ab],
            set: werte,
          })
          .run();
        zuteilungCount += 1;
      }
    }

    // I1: Veraltete importierte Zuteilungen dieses Planstands entfernen (z. B. nach Lehrkraftwechsel im SVWS)
    entfernteVeralteteZuteilungen = entferneVeraltete("zuteilung", zuteilungsSchluessel, activeZutKeys);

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
    const istGeplanterBedarf = geplantPruefung("bedarf", "aufgabe_id", "plan_id");
    const activeBedarfIds = new Set<string>();
    for (const [aid, info] of bedarfSumme.entries()) {
      activeBedarfIds.add(aid);
      if (istGeplanterBedarf(aid, planId)) continue;
      const werte = { soll_stunden_ch: info.std, berechnung: `SVWS-Ist aus ${info.cnt} Lerngruppen`, stand };
      conn.db
        .insert(bedarf)
        .values({
          aufgabe_id: aid,
          plan_id: planId,
          herkunft: "Stundentafel",
          sicherheit: "feststehend",
          zeilenart: "importiert",
          ...herkunft,
          ...werte,
        })
        .onConflictDoUpdate({ target: [bedarf.aufgabe_id, bedarf.plan_id], set: werte })
        .run();
    }
    entferneVeraltete("bedarf", ["aufgabe_id"], activeBedarfIds);

    // 8. Einsätze aus SVWS: Klassenleitungen, Anrechnungen (ohne 945) und Schulfunktionen (I1 + I2 + I3)
    const selEinsatzExisting = conn.sqlite.prepare(
      `SELECT einsatz_id, zeilenart FROM einsatz
       WHERE person_id = ? AND aufgabe_id = ? AND plan_id = ? AND rolle = ? AND detail = ?`,
    );
    const activeEinsatzKeys = new Set<string>();
    let geschuetzteAnrCount = 0;

    const upsertImportEinsatz = (
      row: Pick<typeof einsatz.$inferInsert, "person_id" | "aufgabe_id"> & { rolle: string; detail: string },
      anrechnung?: { anrechnungsstunden_ch: number; anrechnung_aus: string },
    ) => {
      const key = `${row.person_id}|${row.aufgabe_id}|${row.rolle}|${row.detail}`;
      activeEinsatzKeys.add(key);
      const ex = selEinsatzExisting.get(row.person_id, row.aufgabe_id, planId, row.rolle, row.detail) as
        | { einsatz_id: string; zeilenart: string }
        | undefined;
      if (ex?.zeilenart === "geplant") {
        geschuetzteGeplantZeilen += 1;
        if (anrechnung) geschuetzteAnrCount += 1;
        return;
      }
      const werte = { ...(anrechnung ?? { anrechnungsstunden_ch: 0, anrechnung_aus: null }), stand };
      if (ex) {
        conn.db.update(einsatz).set(werte).where(eq(einsatz.einsatz_id, ex.einsatz_id)).run();
      } else {
        conn.db
          .insert(einsatz)
          .values({
            einsatz_id: newId("E"),
            plan_id: planId,
            ...row,
            zeilenart: "importiert",
            ...herkunft,
            ...werte,
          })
          .run();
      }
    };

    // 8a. Klassenleitungen
    if (paket.klassenleitungen.length > 0) {
      aufgabeAusSvws({
        aufgabe_id: "A_GVP_KL",
        bezeichnung: "Klassenleitung (Sekundarstufe I)",
        art: "Klassenleitung",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "1.3 Stufenkoordination",
        gvp_sortierung: 100,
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
      aufgabeAusSvws({
        aufgabe_id: aid,
        bezeichnung: `SVWS-Anrechnung Schlüssel ${item.grund}`,
        art: "Anrechnung",
        asd_anrechnungsgrund: item.grund,
      })
        .onConflictDoNothing()
        .run();
      upsertImportEinsatz(
        { person_id: item.pid, aufgabe_id: aid, rolle: "Inhaber", detail: item.grund },
        { anrechnungsstunden_ch: item.stundenCh, anrechnung_aus: item.topf },
      );
      anrechnungCount += 1;
    }

    // 8c. I3: Schulfunktionen
    for (const fn of paket.funktionen) {
      if (fn.zuordnungen.length === 0) continue;
      const aid = `A_FN_SVWS_${fn.svws_funktion_id}`;
      aufgabeAusSvws({
        aufgabe_id: aid,
        bezeichnung: fn.bezeichnung,
        art: "Funktion",
        svws_funktion_id: fn.svws_funktion_id,
      })
        .onConflictDoUpdate({ target: aufgabe.aufgabe_id, set: { bezeichnung: fn.bezeichnung, stand } })
        .run();
      for (const lid of fn.zuordnungen) {
        const pid = personIdBySvws.get(lid);
        if (!pid) continue;
        upsertImportEinsatz({ person_id: pid, aufgabe_id: aid, rolle: "Leitung", detail: "" });
        funktionCount += 1;
      }
    }

    // I1: Veraltete importierte Einsätze dieses Planstands entfernen
    entferneVeraltete("einsatz", ["person_id", "aufgabe_id", "rolle", "detail"], activeEinsatzKeys);

    // 9. I4: Echte Post-Write-Summenprobe INNERHALB der Transaktion (rollt bei Abweichung atomar zurück!)
    const pruefeSumme = (probe: string, sollName: string, sollCh: number, summeSql: string) => {
      const { s: dbCh } = conn.sqlite.prepare(summeSql).get(planId) as { s: number };
      if (Math.abs(dbCh - sollCh) > 1) {
        throw new Error(
          `Post-Write-${probe} fehlgeschlagen: DB=${dbCh / 100} Std. vs. ${sollName}=${sollCh / 100} Std.`,
        );
      }
    };
    if (geschuetzteZutCount === 0) {
      pruefeSumme(
        "Summenprobe Unterricht",
        "Quelle",
        quelle.unterricht_deputat_gesamt_ch,
        `SELECT COALESCE(SUM(z.deputat_stunden_ch), 0) AS s
         FROM zuteilung z
         JOIN lerngruppe l ON l.lerngruppe_id = z.lerngruppe_id
         WHERE l.plan_id = ? AND z.zeilenart = 'importiert'`,
      );
    }
    if (geschuetzteAnrCount === 0) {
      pruefeSumme(
        "Summenprobe Anrechnung",
        "Quelle",
        quelle.anrechnung_gesamt_ohne_945_ch,
        `SELECT COALESCE(SUM(anrechnungsstunden_ch), 0) AS s
         FROM einsatz
         WHERE plan_id = ? AND zeilenart = 'importiert' AND aufgabe_id LIKE 'A_ANR_SVWS_%'`,
      );
    }
    if (geschuetzteKapCount === 0) {
      pruefeSumme(
        "Kapazitätsprobe",
        "Paket",
        erwarteteImportKapNettoCh,
        `SELECT COALESCE(SUM(umfang_ch - ermaessigung_ch - abwesenheit_ch + mehrleistung_ch), 0) AS s
         FROM kapazitaet WHERE plan_id = ? AND zeilenart = 'importiert'`,
      );
    }
    const fkErrors = conn.sqlite.pragma("foreign_key_check") as unknown[];
    if (fkErrors.length > 0) {
      throw new Error(`Fremdschlüsselfehler nach Import: ${JSON.stringify(fkErrors.slice(0, 5))}`);
    }
  }

  // 10. Stufe 3 Sekretariatsliste „Im SVWS zu berichtigen“ synchronisieren & behobene automatisch abhaken (P2-2, P2-3)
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
      protokolliere(conn, {
        zeitpunkt: jetztIso,
        benutzer_kennung: "SVWS-Import",
        tabelle: "svws_berichtigung",
        datensatz_id: prev.berichtigung_id,
        aktion: "svws_berichtigung_wiedergeoeffnet_import",
        alt: { status: prev.status, erledigt_von: prev.erledigt_von },
        neu: { status: "offen", code: w.code },
      });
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
      protokolliere(conn, {
        zeitpunkt: jetztIso,
        benutzer_kennung: "SVWS-Import",
        tabelle: "svws_berichtigung",
        datensatz_id: row.berichtigung_id,
        aktion: "svws_berichtigung_auto_erledigt",
        alt: { status: "offen" },
        neu: { status: "erledigt", erledigt_von: "Auto-Abgleich Folgeimport" },
      });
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
  const backupPath = legeVorabBackupAn(conn, optionen?.backupDir, "vor-import");
  const kern = withImmediateTransaction(conn.sqlite, () =>
    uebernehmeImportPaketInTransaktion(conn, paket, { uebungsdaten: optionen?.uebungsdaten }),
  );
  return { ...kern, backupPath };
}

type JsonZeile = Record<string, unknown>;

function texte<K extends string>(r: JsonZeile, ...namen: K[]): Record<K, string> {
  return Object.fromEntries(namen.map((n) => [n, String(r[n])])) as Record<K, string>;
}

function optionaleTexte<K extends string>(r: JsonZeile, ...namen: K[]): Record<K, string | null> {
  return Object.fromEntries(namen.map((n) => [n, r[n] ?? null])) as Record<K, string | null>;
}

function stunden(wert: unknown): number {
  return toCentihours(Number(wert ?? 0));
}

/** Importiert die komplette synthetische Musterschule (musterschule.json) in die SQLite-Datenbank. */
export function importiereMusterschuleJson(
  conn: FachwerkConnection,
  raw: Record<string, unknown>,
): { planstaende: number; personen: number; lerngruppen: number } {
  const data = raw as Record<string, JsonZeile[]>;
  const meta = (raw.meta ?? {}) as Record<string, string>;
  const stand = meta.stand ?? "2026-10-15";

  /** Überträgt alle JSON-Zeilen einer Tabelle; `quelle` gilt, wenn die Zeile keine eigene Herkunft nennt. */
  const uebernimm = <T extends SQLiteTable>(
    tabelle: T,
    quelle: string,
    abbildung: (r: JsonZeile) => Omit<T["$inferInsert"], "erfasst_quelle" | "stand">,
  ) => {
    for (const r of data[getTableName(tabelle)] ?? []) {
      const herkunft = { erfasst_quelle: String(r.erfasst_quelle ?? quelle), stand: String(r.stand ?? stand) };
      conn.db
        .insert(tabelle)
        .values({ ...abbildung(r), ...herkunft } as T["$inferInsert"])
        .run();
    }
  };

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

    speichereSchuleinstellung(conn, {
      schulnummer: "999001",
      schulname: "Muster-Gymnasium Weststadt",
      schulform: "GY",
      uebungsdaten_aktiv: true,
      stand,
    });

    // Planstände zuerst ohne Selbstbezüge, danach partner_plan_id/basis_plan_id setzen
    uebernimm(planstand, "Musterschule", (p) => ({
      ...texte(p, "plan_id", "halbjahr", "gilt_ab", "gilt_bis", "art", "bezeichnung"),
      basis_plan_id: null,
      partner_plan_id: null,
      anrechnungskontingent_ch: stunden(p.anrechnungskontingent_std),
      leitungszeit_ch: stunden(p.leitungszeit_std),
      stellen_soll_ch: stunden(p.stellen_soll_std),
      svws_planungsabschnitt_id: (p.svws_planungsabschnitt_id as number | null) ?? null,
    }));
    const updPlan = conn.sqlite.prepare(
      `UPDATE planstand SET basis_plan_id = ?, partner_plan_id = ? WHERE plan_id = ?`,
    );
    for (const p of data.planstand ?? []) {
      if (p.basis_plan_id || p.partner_plan_id) {
        updPlan.run(p.basis_plan_id ?? null, p.partner_plan_id ?? null, p.plan_id);
      }
    }

    uebernimm(prognoseszenario, "Musterschule", (s) => ({
      ...texte(s, "szenario_id", "bezeichnung"),
      ...optionaleTexte(s, "beschreibung"),
      ist_standard: Boolean(s.ist_standard),
      kurs_max_gk: Number(s.kurs_max_gk ?? 28),
      kurs_max_lk: Number(s.kurs_max_lk ?? 24),
    }));
    uebernimm(eingangsprognose, "Musterschule", (ep) => ({
      ...texte(ep, "szenario_id", "schuljahr", "grundlage"),
      zuege: Number(ep.zuege),
      schuelerzahl: Number(ep.schuelerzahl),
    }));
    uebernimm(uebergangsannahme, "Musterschule", (ua) => ({
      ...texte(ua, "szenario_id", "ziel_jahrgang", "grundlage"),
      verbleib_faktor: Number(ua.verbleib_faktor),
      zuzug_extern: Number(ua.zuzug_extern),
    }));
    uebernimm(fach, "Musterschule", (f) => ({
      ...texte(f, "fach_id", "kuerzel", "bezeichnung"),
      faechergruppe: String(f.faechergruppe ?? ""),
      aktiv: Boolean(f.aktiv ?? true),
    }));
    uebernimm(person, "Musterschule", (p) => ({
      ...texte(p, "person_id", "kuerzel", "name", "personalgruppe", "dienstherr"),
      ...optionaleTexte(p, "geburtsdatum", "lehramt", "status", "amt", "eintritt_schule", "befristet_bis"),
      ...optionaleTexte(p, "abgang_voraussichtlich", "abgang_art", "abgang_sicherheit"),
      vorname: String(p.vorname ?? ""),
      ist_platzhalter: Boolean(p.ist_platzhalter ?? false),
    }));
    uebernimm(kapazitaet, "Musterschule", (k) => ({
      ...texte(k, "person_id", "plan_id", "gilt_ab", "gilt_bis", "einheit", "einsatzstatus"),
      umfang_ch: stunden(k.umfang_std),
      ermaessigung_ch: stunden(k.ermaessigung_std),
      abwesenheit_ch: stunden(k.abwesenheit_std),
      mehrleistung_ch: stunden(k.mehrleistung_std),
      andere_schule_ch: stunden(k.andere_schule_std),
      zeilenart: String(k.zeilenart ?? "importiert"),
    }));
    uebernimm(qualifikation, "Musterschule", (q) => ({
      ...texte(q, "qualifikation_id", "bezeichnung", "art"),
      ...optionaleTexte(q, "fach_id", "stufe"),
    }));
    uebernimm(person_qualifikation, "Musterschule", (pq) => ({
      ...texte(pq, "person_id", "qualifikation_id", "nachweis"),
      ...optionaleTexte(pq, "erworben_am", "gueltig_bis"),
      id: `PQ_${pq.person_id}_${pq.qualifikation_id}`,
    }));
    uebernimm(schulprogrammziel, "Musterschule", (z) => ({
      ...texte(z, "ziel_id", "bezeichnung"),
      ...optionaleTexte(z, "beschlossen_am", "gueltig_bis"),
    }));
    // Aufgaben zuerst ohne Selbstbezug, danach uebergeordnete_aufgabe_id
    uebernimm(aufgabe, "Musterschule", (a) => ({
      ...texte(a, "aufgabe_id", "bezeichnung", "art"),
      ...optionaleTexte(a, "funktionsart", "gvp_bereich", "aufgabenbeschreibung", "fach_id", "stufe"),
      ...optionaleTexte(a, "ziel_id", "fundstelle", "besetzung_durch", "asd_anrechnungsgrund"),
      gvp_sortierung: (a.gvp_sortierung as number | null) ?? null,
      uebergeordnete_aufgabe_id: null,
      fuehrende_quelle: String(a.fuehrende_quelle ?? "Werkzeug"),
      svws_funktion_id: (a.svws_funktion_id as number | null) ?? null,
      aktiv: Boolean(a.aktiv ?? true),
    }));
    const updAufg = conn.sqlite.prepare(`UPDATE aufgabe SET uebergeordnete_aufgabe_id = ? WHERE aufgabe_id = ?`);
    for (const a of data.aufgabe ?? []) {
      if (a.uebergeordnete_aufgabe_id) updAufg.run(a.uebergeordnete_aufgabe_id, a.aufgabe_id);
    }

    uebernimm(voraussetzung, "Musterschule", (v) => ({
      ...texte(v, "aufgabe_id", "qualifikation_id"),
      pflicht: Boolean(v.pflicht ?? true),
    }));
    uebernimm(bedarf, "Musterschule", (b) => ({
      ...texte(b, "aufgabe_id", "plan_id"),
      ...optionaleTexte(b, "berechnung"),
      soll_stunden_ch: stunden(b.soll_stunden),
      soll_personen: (b.soll_personen as number | null) ?? null,
      soll_vertretung: (b.soll_vertretung as number | null) ?? null,
      anrechnung_vorgesehen_ch: stunden(b.anrechnung_vorgesehen),
      anrechnung_aus: normalisiereAnrechnungTopf(b.anrechnung_aus as string | null),
      herkunft: String(b.herkunft ?? "Stundentafel"),
      sicherheit: String(b.sicherheit ?? "feststehend"),
      zeilenart: String(b.zeilenart ?? "importiert"),
    }));
    uebernimm(stundentafel, "Musterschule", (st) => ({
      ...texte(st, "aufgabe_id", "jahrgang", "gueltig_ab"),
      wochenstunden_ch: toCentihours(Number(st.wochenstunden)),
      halbjahre: String(st.halbjahre ?? "beide"),
    }));
    uebernimm(jahrgangsgeruest, "Musterschule", (jg) => ({
      ...texte(jg, "plan_id", "jahrgang", "grundlage"),
      schuelerzahl: Number(jg.schuelerzahl),
      zuege: (jg.zuege as number | null) ?? null,
      zeilenart: String(jg.zeilenart ?? "importiert"),
    }));
    uebernimm(einsatz, "Musterschule", (e) => ({
      ...texte(e, "einsatz_id", "person_id", "aufgabe_id", "plan_id", "rolle"),
      ...optionaleTexte(e, "beginnt_am", "endet_am"),
      unterrichtsstunden_ch: stunden(e.unterrichtsstunden),
      doppelbesetzung_ch: stunden(e.doppelbesetzung_std),
      anrechnungsstunden_ch: stunden(e.anrechnungsstunden),
      anrechnung_aus: normalisiereAnrechnungTopf(e.anrechnung_aus as string | null),
      detail: String(e.detail ?? ""),
      zeilenart: String(e.zeilenart ?? "geplant"),
    }));
    // Lerngruppen zuerst ohne vorgaenger_id, danach Selbstbezug setzen
    uebernimm(lerngruppe, "Musterschule", (g) => ({
      ...texte(g, "lerngruppe_id", "plan_id", "aufgabe_id", "jahrgang", "bezeichnung", "kursart"),
      ...optionaleTexte(g, "kooperationsschule", "schiene", "svws_lerngruppe_id"),
      wochenstunden_ch: toCentihours(Number(g.wochenstunden)),
      schuelerzahl: (g.schuelerzahl as number | null) ?? null,
      gilt_in: String(g.gilt_in ?? "beide"),
      kooperation: String(g.kooperation ?? "nein"),
      vorgaenger_id: null,
      zeilenart: String(g.zeilenart ?? "importiert"),
    }));
    const updLg = conn.sqlite.prepare(`UPDATE lerngruppe SET vorgaenger_id = ? WHERE lerngruppe_id = ?`);
    for (const g of data.lerngruppe ?? []) {
      if (g.vorgaenger_id) updLg.run(g.vorgaenger_id, g.lerngruppe_id);
    }

    uebernimm(wunsch, "Selbstauskunft", (w) => ({
      ...texte(w, "wunsch_id", "person_id", "richtung", "erfasst_am", "verfaellt_am", "sichtbar_fuer"),
      ...optionaleTexte(w, "fach_id", "aufgabe_id", "lerngruppe_id", "qualifikation_id", "stufe", "jahrgang"),
      ...optionaleTexte(w, "ab_halbjahr"),
      stunden_von_ch: w.stunden_von != null ? toCentihours(Number(w.stunden_von)) : null,
      stunden_bis_ch: w.stunden_bis != null ? toCentihours(Number(w.stunden_bis)) : null,
      text_inhalt: (w.text as string | null) ?? null,
    }));
    for (const vb of data.vereinbarung ?? []) {
      const vbObj = {
        ...texte(vb, "person_id", "aufgabe_id", "ziel", "unterstuetzung", "status", "gespraech_am"),
        ...optionaleTexte(vb, "termin", "ruecksprache_bis"),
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
    uebernimm(fachrahmen, "Schulleitung", (fr) => ({
      ...texte(fr, "person_id", "plan_id", "fach_id"),
      stufe: String(fr.stufe ?? "alle"),
      stunden_soll_ch: toCentihours(Number(fr.stunden_soll)),
      toleranz_ch: toCentihours(Number(fr.toleranz_std ?? 1.0)),
    }));
    uebernimm(fachschaftsstatus, "Schulleitung", (fs) => ({
      ...texte(fs, "plan_id", "fach_id", "status"),
      ...optionaleTexte(fs, "eingereicht_am", "quelle_formular"),
    }));
    uebernimm(zuteilung, "Musterschule", (z) => ({
      ...texte(z, "lerngruppe_id", "person_id", "ebene", "gilt_ab", "gilt_bis"),
      wochenstunden_ch: toCentihours(Number(z.wochenstunden)),
      deputat_stunden_ch: toCentihours(Number(z.deputat_stunden)),
      doppelbesetzung: Boolean(z.doppelbesetzung ?? false),
      zeilenart: String(z.zeilenart ?? "importiert"),
    }));
    uebernimm(besetzungsvorgang, "Schulleitung", (bv) => ({
      ...texte(bv, "vorgang_id", "aufgabe_id", "plan_id", "status"),
      ...optionaleTexte(bv, "ausschreibung_am", "besetzt_ab", "uebergabe_bis", "notiz"),
    }));
    uebernimm(variante_aenderung, "Schulleitung", (va) => ({
      ...texte(va, "aenderung_id", "variante_plan_id", "ziel_tabelle", "ziel_id", "aktion", "payload_json"),
      erstellt_am: String(va.erstellt_am ?? stand),
    }));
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
