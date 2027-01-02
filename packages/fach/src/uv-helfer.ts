/**
 * Gemeinsame Hilfen der Unterrichtsverteilung und der Planstand-Auswertungen (nur paketintern, daher nicht in index.ts).
 */
import path from "node:path";
import { eq } from "drizzle-orm";
import { createVerifiedBackup, planstand, type Centihours, type FachwerkConnection } from "@fachwerk/schema";
import { addDaysIso, kanonischerJahrgang } from "./validierung.ts";
import type {
  KapazitaetRec,
  LerngruppeRec,
  PlanAbzug,
  PlanstandRec,
  QualifikationsRang,
  StundentafelRec,
  WunschRec,
  ZuteilungRec,
} from "./types.ts";

export const EBENE_VORSCHLAG = "Vorschlag der Fachschaft";
export const EBENE_VORBELEGUNG = "Vorbelegung der Schulleitung";
export const EBENE_ENTSCHEIDUNG = "Entscheidung der Schulleitung";

export function ebenePrio(ebene: string): number {
  if (ebene === EBENE_ENTSCHEIDUNG) return 3;
  if (ebene === EBENE_VORBELEGUNG) return 2;
  return 1;
}

export type SaldenMap = Map<string, { soll_ch: Centihours; ist_ch: Centihours; saldo_ch: Centihours }>;

/** Übernimmt genau die genannten Felder in dieser Reihenfolge (Positivliste, nichts anderes wird weitergereicht). */
export function felder<T extends object, K extends keyof T>(quelle: T, ...namen: K[]): Pick<T, K> {
  const res = {} as Pick<T, K>;
  for (const name of namen) res[name] = quelle[name];
  return res;
}

export function ladePlanstand(conn: Pick<FachwerkConnection, "db">, planId: string) {
  return conn.db.select().from(planstand).where(eq(planstand.plan_id, planId)).all()[0];
}

export function giltImHalbjahr(lg: Pick<LerngruppeRec, "gilt_in">, istHj2: boolean): boolean {
  return lg.gilt_in === "beide" || lg.gilt_in === (istHj2 ? "nur 2. HJ" : "nur 1. HJ");
}

export function giltLerngruppeImPlan(lg: Pick<LerngruppeRec, "gilt_in">, plan: PlanstandRec): boolean {
  if (!/-[12]$/.test(plan.halbjahr)) return true;
  return giltImHalbjahr(lg, plan.halbjahr.endsWith("-2"));
}

/**
 * Liefert den gekoppelten Partner-Planstand nur dann, wenn beide Halbjahre gemeinsam im Status „Planung“ sind.
 * Bei gemischtem Status (z. B. 1. HJ „gültig“ und 2. HJ „Planung“) oder zwei gültigen Halbjahren
 * führt jeder Planstand seinen eigenen Lerngruppenbestand ohne Partner-Kopplung.
 */
export function gekoppelterPlanungsPartner(
  planstaende: readonly PlanstandRec[],
  plan: PlanstandRec,
): PlanstandRec | null {
  if (plan.art !== "Planung" || !plan.partner_plan_id) return null;
  const partner = planstaende.find((p) => p.plan_id === plan.partner_plan_id && p.art !== "Variante") ?? null;
  return partner && partner.art === "Planung" ? partner : null;
}

/** Gehört die Lerngruppe zum Planstand oder (nur bei gemeinsamem Planungs-Jahrespaar) zum Partner-Halbjahr? */
export function gehoertZumJahrespaar(
  lg: Pick<LerngruppeRec, "plan_id">,
  plan: PlanstandRec,
  planstaende: readonly PlanstandRec[],
): boolean {
  if (lg.plan_id === plan.plan_id) return true;
  const partner = gekoppelterPlanungsPartner(planstaende, plan);
  return partner !== null && lg.plan_id === partner.plan_id;
}

export function giltImJahrespaar(
  lg: Pick<LerngruppeRec, "plan_id" | "gilt_in">,
  plan: PlanstandRec,
  planstaende: readonly PlanstandRec[],
): boolean {
  return gehoertZumJahrespaar(lg, plan, planstaende) && giltLerngruppeImPlan(lg, plan);
}

/** Je Aufgabe und kanonischem Jahrgang die zum Stichtag geltende (sonst die früheste künftige) Stundentafelzeile. */
export function geltendeStundentafeln<T extends Pick<StundentafelRec, "aufgabe_id" | "jahrgang" | "gueltig_ab">>(
  zeilen: readonly T[],
  stichtag: string,
): Map<string, Map<string, T>> {
  const jeAufgabe = new Map<string, Map<string, T>>();
  for (const st of [...zeilen].sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab))) {
    const tafel = jeAufgabe.get(st.aufgabe_id) ?? new Map<string, T>();
    jeAufgabe.set(st.aufgabe_id, tafel);
    const jg = kanonischerJahrgang(st.jahrgang);
    const bisher = tafel.get(jg);
    if (!bisher || (st.gueltig_ab <= stichtag && st.gueltig_ab >= bisher.gueltig_ab)) tafel.set(jg, st);
  }
  return jeAufgabe;
}

/** Stundentafel × Züge im jeweiligen Halbjahr. */
export function stundentafelAnteil(
  tafel: Map<string, Pick<StundentafelRec, "halbjahre" | "wochenstunden_ch">> | undefined,
  zuegeJeJahrgang: Record<string, number>,
  istHj2: boolean,
): Centihours {
  let summe = 0;
  for (const [jg, st] of tafel ?? []) {
    if (st.halbjahre === (istHj2 ? "nur das erste" : "nur das zweite")) continue;
    summe += (zuegeJeJahrgang[jg] ?? 0) * st.wochenstunden_ch;
  }
  return summe;
}

/** Darf der Wunsch in Auswertungen der Planung erscheinen? */
export function sichtbarFuerPlanung(w: Pick<WunschRec, "sichtbar_fuer">): boolean {
  return [
    "nur Schulleitung",
    "auch Aufgabenplanung",
    "auch die eigene Fachschaft",
    "Aufgabenplanung",
    "Fachschaft",
  ].includes(w.sichtbar_fuer);
}

/** Schneidet [cutAb, cutBis] aus der Zuteilung aus und liefert die verbleibenden Teile davor und danach. */
export function schneideIntervallAus(z: ZuteilungRec, cutAb: string, cutBis: string): ZuteilungRec[] {
  if (z.gilt_bis < cutAb || z.gilt_ab > cutBis) return [z];
  const rest: ZuteilungRec[] = [];
  if (z.gilt_ab < cutAb) rest.push({ ...z, gilt_bis: addDaysIso(cutAb, -1) });
  if (z.gilt_bis > cutBis) rest.push({ ...z, gilt_ab: addDaysIso(cutBis, 1) });
  return rest;
}

/** „Name, Vorname“ bzw. nur der Name, wenn kein Vorname erfasst ist (z. B. bei Platzhaltern). */
export function personName(p: { name: string; vorname?: string | null }): string {
  return `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`;
}

/** Hängt einen Wert an die Liste des Schlüssels an (legt sie bei Bedarf an). */
export function anhaengen<K, T>(map: Map<K, T[]>, schluessel: K, wert: T): void {
  const liste = map.get(schluessel);
  if (liste) liste.push(wert);
  else map.set(schluessel, [wert]);
}

/** Nimmt einen Wert in die Menge des Schlüssels auf (legt sie bei Bedarf an). */
export function aufnehmen<K, T>(map: Map<K, Set<T>>, schluessel: K, wert: T): void {
  const menge = map.get(schluessel);
  if (menge) menge.add(wert);
  else map.set(schluessel, new Set([wert]));
}

/** Zählt einen Betrag auf die Summe des Schlüssels. */
export function addiere<K>(map: Map<K, number>, schluessel: K, betrag: number): void {
  map.set(schluessel, (map.get(schluessel) ?? 0) + betrag);
}

/** Je Person die im Planstand zuerst geltende Kapazitätszeile. */
export function ersteKapazitaetJePerson(
  abzug: PlanAbzug,
  planId: string,
  nurUnterrichtsstunden: boolean,
): Map<string, KapazitaetRec> {
  const map = new Map<string, KapazitaetRec>();
  const zeilen = abzug.kapazitaeten
    .filter((k) => k.plan_id === planId && (!nurUnterrichtsstunden || k.einheit === "Unterrichtsstunden"))
    .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab));
  for (const k of zeilen) {
    if (!map.has(k.person_id)) map.set(k.person_id, k);
  }
  return map;
}

/** Rang, den eine Qualifikationsart im Unterricht begründet (sonst null). */
export function rangAusQualifikationsart(art: string): QualifikationsRang | null {
  if (art === "Lehrbefähigung" || art === "Unterrichtserlaubnis") return art;
  return art.startsWith("Unterrichtspraxis") ? "Unterrichtspraxis" : null;
}

export function rangPrio(rang: QualifikationsRang | null): number {
  return rang === "Lehrbefähigung" ? 3 : rang === "Unterrichtserlaubnis" ? 2 : rang === "Unterrichtspraxis" ? 1 : 0;
}

/** Legt ein verifiziertes Vorab-Backup an und liefert dessen Pfad (null ohne Datei-Datenbank oder Zielordner). */
export function legeVorabBackupAn(
  conn: FachwerkConnection,
  backupDir: string | undefined,
  name: string,
  maxBackups?: number,
): string | null {
  if (conn.dbPath === ":memory:" || !backupDir) return null;
  const zeitstempel = new Date().toISOString().replace(/[:.]/g, "-");
  const rotation = maxBackups === undefined ? undefined : { maxBackups, prefix: `${name}-` };
  return createVerifiedBackup(conn.sqlite, path.join(backupDir, `${name}-${zeitstempel}.sqlite`), rotation).backupPath;
}
