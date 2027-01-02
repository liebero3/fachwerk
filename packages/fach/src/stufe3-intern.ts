/** Interne Bausteine für Stufe 3/4: Schreibaktionen, Datumsprüfungen, Gruppieren und Feldauswahl. */
import { eq } from "drizzle-orm";
import { person, planstand, withImmediateTransaction, type FachwerkConnection } from "@fachwerk/schema";
import { protokolliere } from "./protokoll.ts";
import { lokalesDatumDe } from "./stufe3-helfer.ts";
import { Fachfehler, istGueltigesIsoDatum } from "./validierung.ts";

export interface Schreibkontext {
  jetzt: string;
  /** Kalenderdatum in deutscher Zeitzone für die Spalte `stand`. */
  stand: string;
  protokoll(tabelle: string, datensatzId: string, aktion: string, alt: unknown, neu: unknown): void;
}

/** Führt eine Schreibaktion in BEGIN IMMEDIATE aus; Zeitpunkt, Stand und Protokoll gelten für die ganze Transaktion. */
export function schreibe<T>(conn: FachwerkConnection, benutzer: string, aktion: (k: Schreibkontext) => T): T {
  const now = new Date();
  const jetzt = now.toISOString();
  const kontext: Schreibkontext = {
    jetzt,
    stand: lokalesDatumDe(now),
    protokoll: (tabelle, datensatz_id, name, alt, neu) => {
      protokolliere(conn, { zeitpunkt: jetzt, benutzer_kennung: benutzer, tabelle, datensatz_id, aktion: name, alt, neu });
    },
  };
  return withImmediateTransaction(conn.sqlite, () => aktion(kontext));
}

export function nichtGefunden(was: string, id: string, status = 404): Fachfehler {
  return new Fachfehler(`${was} nicht gefunden: ${id}`, status);
}

export function ladePlan(conn: FachwerkConnection, planId: string, status = 404) {
  const plan = conn.db.select().from(planstand).where(eq(planstand.plan_id, planId)).all()[0];
  if (!plan) throw nichtGefunden("Planstand", planId, status);
  return plan;
}

export function ladePerson(conn: FachwerkConnection, personId: string, was = "Person") {
  const p = conn.db.select().from(person).where(eq(person.person_id, personId)).all()[0];
  if (!p) throw nichtGefunden(was, personId);
  return p;
}

/** Weist ein ungültiges Datum mit einheitlichem Text ab; auch ein leerer Text gilt als ungültig. */
export function pruefeDatum(feld: string, wert: string): void {
  if (!istGueltigesIsoDatum(wert)) throw new Fachfehler(`Ungültiges ${feld}: „${wert}“.`, 400);
}

/** Wie `pruefeDatum`, lässt aber `null` und leeren Text als „keine Angabe“ zu. */
export function pruefeDaten(felder: Record<string, string | null>): void {
  for (const [feld, wert] of Object.entries(felder)) if (wert) pruefeDatum(feld, wert);
}

/** Addiert Monate (UTC); ein nicht lesbares Datum bleibt unverändert. */
export function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/** Gruppiert unter Erhalt der Reihenfolge; `undefined` als Schlüssel lässt den Eintrag aus. */
export function gruppiere<T, K>(items: Iterable<T>, schluessel: (item: T) => K | undefined): Map<K, T[]> {
  const res = new Map<K, T[]>();
  for (const item of items) {
    const key = schluessel(item);
    if (key === undefined) continue;
    const gruppe = res.get(key);
    if (gruppe) gruppe.push(item);
    else res.set(key, [item]);
  }
  return res;
}

/** Übernimmt genau die genannten Felder in dieser Reihenfolge (Positivliste, nichts anderes wird weitergereicht). */
export function waehle<T, const K extends keyof T>(obj: T, felder: readonly K[]): Pick<T, K> {
  const res = {} as Pick<T, K>;
  for (const feld of felder) res[feld] = obj[feld];
  return res;
}

export const PERSON_KURZ = ["person_id", "kuerzel", "name", "vorname"] as const;

/** Sortiervergleich nach einem Textfeld in deutscher Reihenfolge. */
export function nachText<T>(feld: (item: T) => string): (a: T, b: T) => number {
  return (a, b) => feld(a).localeCompare(feld(b), "de");
}
