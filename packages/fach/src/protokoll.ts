import { aenderungsprotokoll, newId, type FachwerkConnection } from "@fachwerk/schema";

export interface ProtokollEintrag {
  benutzer_kennung: string;
  tabelle: string;
  datensatz_id: string;
  aktion: string;
  /** Alter bzw. neuer Wert als Objekt; `undefined`/`null` bleibt NULL. Kein Klartext aus Schutzklasse 2/3! */
  alt?: unknown;
  neu?: unknown;
  zeitpunkt?: string;
}

/** Schreibt einen Eintrag ins Änderungsprotokoll (innerhalb der laufenden Transaktion) und liefert die `log_id`. */
export function protokolliere(conn: Pick<FachwerkConnection, "db">, e: ProtokollEintrag): string {
  const log_id = newId("LOG");
  conn.db
    .insert(aenderungsprotokoll)
    .values({
      log_id,
      zeitpunkt: e.zeitpunkt ?? new Date().toISOString(),
      benutzer_kennung: e.benutzer_kennung,
      tabelle: e.tabelle,
      datensatz_id: e.datensatz_id,
      aktion: e.aktion,
      alt_wert_json: e.alt == null ? null : JSON.stringify(e.alt),
      neu_wert_json: e.neu == null ? null : JSON.stringify(e.neu),
    })
    .run();
  return log_id;
}
