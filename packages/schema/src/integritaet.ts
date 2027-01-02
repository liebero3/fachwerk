import type Database from "better-sqlite3";
import { is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import * as schema from "./schema.ts";
import { newId } from "./units.ts";

/**
 * Prüfregeln der Datenbank als Trigger (BEFORE INSERT/UPDATE mit RAISE).
 *
 * Trigger statt CHECK: SQLite kann CHECKs nur über einen Neubau der Tabelle nachrüsten. Bei eingeschalteten
 * Fremdschlüsseln löscht das dafür nötige DROP TABLE die abhängigen Zeilen mit, und eine einzige abweichende
 * Bestandszeile ließe den Neubau scheitern. Trigger prüfen nur neue und geänderte Werte: Abweichende
 * Bestandszeilen bleiben lesbar und in allen anderen Spalten bearbeitbar.
 */

/** Zeiträume, deren Beginn nicht nach dem Ende liegen darf (ISO-Datum; leere Grenzen sind erlaubt). */
const ZEITRAUM_REGELN: readonly { tabelle: string; ab: string; bis: string }[] = [
  { tabelle: "planstand", ab: "gilt_ab", bis: "gilt_bis" },
  { tabelle: "kapazitaet", ab: "gilt_ab", bis: "gilt_bis" },
  { tabelle: "zuteilung", ab: "gilt_ab", bis: "gilt_bis" },
  { tabelle: "einsatz", ab: "beginnt_am", bis: "endet_am" },
];

interface Pruefregel {
  tabelle: string;
  /** Betroffene Spalten; der Update-Trigger greift nur, wenn sich eine davon ändert. */
  spalten: readonly string[];
  meldung: string;
  /** SQL-Bedingung für einen Verstoß, `praefix` ist `NEW.` im Trigger und leer in der Bestandsprüfung. */
  verstoss: (praefix: string) => string;
}

const q = (name: string) => `"${name}"`;
const literal = (wert: string) => `'${wert.replace(/'/g, "''")}'`;

function pruefregeln(schemaObj: Record<string, unknown> = schema): Pruefregel[] {
  const regeln: Pruefregel[] = [];
  for (const tabelle of Object.values(schemaObj)) {
    if (!is(tabelle, SQLiteTable)) continue;
    const { name, columns } = getTableConfig(tabelle);
    for (const spalte of columns) {
      if (!spalte.enumValues?.length) continue;
      const liste = spalte.enumValues.map(literal).join(", ");
      regeln.push({
        tabelle: name,
        spalten: [spalte.name],
        meldung: `Unzulässiger Wert in ${name}.${spalte.name}`,
        verstoss: (p) => `${p}${q(spalte.name)} NOT IN (${liste})`,
      });
    }
  }
  for (const { tabelle, ab, bis } of ZEITRAUM_REGELN) {
    regeln.push({
      tabelle,
      spalten: [ab, bis],
      meldung: `${tabelle}.${ab} liegt nach ${bis}`,
      verstoss: (p) => `${p}${q(ab)} > ${p}${q(bis)}`,
    });
  }
  return regeln;
}

/** Nur Regeln, deren Tabelle und Spalten in dieser Datenbank (schon) vorhanden sind. */
function anwendbareRegeln(
  sqlite: Database.Database,
  schemaObj: Record<string, unknown> = schema,
): Map<string, Pruefregel[]> {
  const jeTabelle = new Map<string, Pruefregel[]>();
  const spaltenJeTabelle = new Map<string, Set<string>>();
  for (const regel of pruefregeln(schemaObj)) {
    let vorhanden = spaltenJeTabelle.get(regel.tabelle);
    if (!vorhanden) {
      const info = sqlite.prepare(`PRAGMA table_info(${q(regel.tabelle)})`).all() as Array<{ name: string }>;
      vorhanden = new Set(info.map((s) => s.name));
      spaltenJeTabelle.set(regel.tabelle, vorhanden);
    }
    if (!regel.spalten.every((s) => vorhanden.has(s))) continue;
    jeTabelle.set(regel.tabelle, [...(jeTabelle.get(regel.tabelle) ?? []), regel]);
  }
  return jeTabelle;
}

/** Entfernt alle Prüf-Trigger (`trg_pruefe_*`), z. B. vor ausstehenden Schema-Migrationen. */
export function entferneIntegritaetsTrigger(sqlite: Database.Database): void {
  const alte = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'trg_pruefe_*'`)
    .pluck()
    .all() as string[];
  for (const name of alte) sqlite.exec(`DROP TRIGGER ${q(name)}`);
}

/**
 * Legt die Prüf-Trigger nach dem aktuellen Stand der Wertelisten neu an.
 * `runMigrations` entfernt bestehende Prüf-Trigger vor ausstehenden Migrationen und ruft diese Funktion
 * nach Abschluss aller Migrationen (ab Schema-Version 7) zentral auf. Ändert sich eine Werteliste, braucht
 * es daher eine neue Migration (höhere Schema-Version), damit bestehende Datenbanken ihre Trigger erneuern.
 */
export function setzeIntegritaetsTrigger(
  sqlite: Database.Database,
  schemaObj: Record<string, unknown> = schema,
): void {
  entferneIntegritaetsTrigger(sqlite);

  for (const [tabelle, regeln] of anwendbareRegeln(sqlite, schemaObj)) {
    const spalten = [...new Set(regeln.flatMap((r) => r.spalten))].map(q).join(", ");
    const einfuegen = regeln.map(
      (r) => `SELECT RAISE(ABORT, ${literal(r.meldung)}) WHERE ${r.verstoss("NEW.")};`,
    );
    const aendern = regeln.map((r) => {
      const geaendert = r.spalten.map((s) => `NEW.${q(s)} IS NOT OLD.${q(s)}`).join(" OR ");
      return `SELECT RAISE(ABORT, ${literal(r.meldung)}) WHERE (${geaendert}) AND ${r.verstoss("NEW.")};`;
    });
    sqlite.exec(`
      CREATE TRIGGER "trg_pruefe_${tabelle}_insert" BEFORE INSERT ON ${q(tabelle)}
      BEGIN
        ${einfuegen.join("\n        ")}
      END;
      CREATE TRIGGER "trg_pruefe_${tabelle}_update" BEFORE UPDATE OF ${spalten} ON ${q(tabelle)}
      BEGIN
        ${aendern.join("\n        ")}
      END;
    `);
  }
}

export interface Regelverstoss {
  tabelle: string;
  regel: string;
  anzahl: number;
  /** Bis zu 20 abweichende Wertkombinationen mit Häufigkeit. */
  werte: Array<Record<string, string | number | null>>;
}

/** Sucht Bestandszeilen, die den Prüfregeln widersprechen (rein lesend). */
export function findeRegelverstoesse(
  sqlite: Database.Database,
  schemaObj: Record<string, unknown> = schema,
): Regelverstoss[] {
  const verstoesse: Regelverstoss[] = [];
  for (const [tabelle, regeln] of anwendbareRegeln(sqlite, schemaObj)) {
    for (const regel of regeln) {
      const spalten = regel.spalten.map(q).join(", ");
      const gruppen = sqlite
        .prepare(
          `SELECT ${spalten}, COUNT(*) AS "anzahl" FROM ${q(tabelle)} WHERE ${regel.verstoss("")}
           GROUP BY ${spalten} ORDER BY "anzahl" DESC, ${spalten}`,
        )
        .all() as Array<Record<string, string | number | null>>;
      if (gruppen.length === 0) continue;
      verstoesse.push({
        tabelle,
        regel: regel.meldung,
        anzahl: gruppen.reduce((summe, g) => summe + Number(g.anzahl), 0),
        werte: gruppen.slice(0, 20),
      });
    }
  }
  return verstoesse;
}

/** Hält Abweichungen im Bestand je Regel einmal im Änderungsprotokoll fest, ohne die Zeilen anzufassen. */
export function protokolliereRegelverstoesse(
  sqlite: Database.Database,
  anlass: string,
  schemaObj: Record<string, unknown> = schema,
): Regelverstoss[] {
  const verstoesse = findeRegelverstoesse(sqlite, schemaObj);
  const eintragen = sqlite.prepare(
    `INSERT INTO "aenderungsprotokoll"
       ("log_id", "zeitpunkt", "benutzer_kennung", "tabelle", "datensatz_id", "aktion", "alt_wert_json", "neu_wert_json")
     VALUES (?, ?, 'System', ?, ?, 'bestandspruefung_abweichung', NULL, ?)`,
  );
  const zeitpunkt = new Date().toISOString();
  for (const v of verstoesse) {
    eintragen.run(
      newId("LOG"),
      zeitpunkt,
      v.tabelle,
      anlass,
      JSON.stringify({ anlass, regel: v.regel, anzahl: v.anzahl, werte: v.werte }),
    );
  }
  return verstoesse;
}
