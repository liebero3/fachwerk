/**
 * Gemeinsame Hilfen der Unterrichtsverteilung und der Planstand-Auswertungen (nur paketintern, daher nicht in index.ts).
 */
import path from "node:path";
import { createVerifiedBackup, type FachwerkConnection } from "@fachwerk/schema";
import { addDaysIso } from "./validierung.ts";
import type { KapazitaetRec, PlanAbzug, QualifikationsRang, ZuteilungRec } from "./types.ts";

export const EBENE_VORSCHLAG = "Vorschlag der Fachschaft";
export const EBENE_VORBELEGUNG = "Vorbelegung der Schulleitung";
export const EBENE_ENTSCHEIDUNG = "Entscheidung der Schulleitung";

export function ebenePrio(ebene: string): number {
  if (ebene === EBENE_ENTSCHEIDUNG) return 3;
  if (ebene === EBENE_VORBELEGUNG) return 2;
  return 1;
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
