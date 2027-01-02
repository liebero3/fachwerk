import type { FachwerkDb } from "@fachwerk/schema";
import type { PlanAbzug } from "./types.ts";

type SqliteVerbindung = object & {
  inTransaction: boolean;
  exec: (sql: string) => unknown;
  prepare: (sql: string) => { get: () => unknown };
};

interface Puffereintrag {
  schluessel: string;
  abzug: PlanAbzug;
}

const puffer = new WeakMap<SqliteVerbindung, Puffereintrag>();

/**
 * Stand der Datenbank aus Sicht dieser Verbindung: `data_version` wechselt, sobald eine andere Verbindung
 * etwas festschreibt, `total_changes()` bei jeder über diese Verbindung geänderten Zeile (auch durch
 * Löschkaskaden und Trigger). Der Zähler läuft nur vorwärts, auch nach einem Rollback.
 */
function leseStand(sqlite: SqliteVerbindung): string {
  const stand = sqlite
    .prepare(`SELECT "data_version" AS fremd, total_changes() AS eigene FROM pragma_data_version`)
    .get() as { fremd: number; eigene: number };
  return `${stand.fremd}|${stand.eigene}`;
}

/** Friert Listen und Zeilen ein: Ein gemeinsam genutzter Abzug darf von keinem Aufrufer verändert werden. */
function friereEin(abzug: PlanAbzug): PlanAbzug {
  for (const wert of Object.values(abzug) as unknown[]) {
    if (Array.isArray(wert)) wert.forEach((zeile) => Object.freeze(zeile));
    if (wert !== null && typeof wert === "object") Object.freeze(wert);
  }
  return abzug;
}

/**
 * Liefert den Planabzug aus dem Speicher, solange sich die Datenbank seit dem letzten Laden nicht geändert hat.
 * Innerhalb einer Transaktion wird immer frisch gelesen und nichts abgelegt: Schreibhandlungen sehen damit
 * stets den eigenen, auch noch nicht festgeschriebenen Stand, und ein Rollback hinterlässt keine Spuren.
 */
export function holeAbzugGepuffert(db: FachwerkDb, lese: (db: FachwerkDb) => PlanAbzug): PlanAbzug {
  const sqlite = (db as FachwerkDb & { $client?: SqliteVerbindung }).$client;
  if (!sqlite || sqlite.inTransaction) return lese(db);
  const schluessel = leseStand(sqlite);
  let eintrag = puffer.get(sqlite);
  if (eintrag?.schluessel !== schluessel) {
    puffer.delete(sqlite);
    // Explizite Lesetransaktion (BEGIN DEFERRED), damit Versionsschlüssel und alle ~30 Tabellenabfragen
    // gegen nebenläufige Commits anderer Verbindungen auf demselben SQLite-Snapshot laufen (kein Torn Read).
    sqlite.exec("BEGIN DEFERRED");
    try {
      sqlite.prepare(`SELECT 1 FROM sqlite_master LIMIT 1`).get();
      const snapshotSchluessel = leseStand(sqlite);
      const abzug = friereEin(lese(db));
      sqlite.exec("COMMIT");
      eintrag = { schluessel: snapshotSchluessel, abzug };
      puffer.set(sqlite, eintrag);
    } catch (err) {
      if (sqlite.inTransaction) {
        try {
          sqlite.exec("ROLLBACK");
        } catch {
          // Ursprünglichen Fehler bewahren
        }
      }
      throw err;
    }
  }
  return { ...eintrag.abzug };
}
