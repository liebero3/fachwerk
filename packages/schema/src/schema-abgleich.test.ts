import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { is } from "drizzle-orm";
import { getTableConfig, SQLiteSyncDialect, SQLiteTable } from "drizzle-orm/sqlite-core";
import { describe, expect, it } from "vitest";
import { CURRENT_SCHEMA_VERSION, openFachwerkDb } from "./index.ts";
import * as schema from "./schema.ts";

/** Tabellen, die nur die Migrationsverwaltung nutzt und die deshalb nicht im Drizzle-Schema stehen. */
const OHNE_DRIZZLE = new Set(["schema_migrations"]);
const sqliteDialect = new SQLiteSyncDialect();

type Tabellenbild = { spalten: string[]; schluessel: string[]; indizes: string[]; verweise: string[] };

const normSql = (text: string) => text.replace(/\s+/g, " ").trim();

const indexBild = (
  eindeutig: boolean,
  spalten: string[],
  name: string | null,
  whereSql: string | null = null,
) =>
  `${name ?? "(UNIQUE)"} ${eindeutig ? "eindeutig" : "einfach"}${whereSql ? ` WHERE ${normSql(whereSql)}` : ""} (${spalten.join(", ")})`;

function bildAusDatenbank(sqlite: Database.Database): Map<string, Tabellenbild> {
  const tabellen = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*'`)
    .pluck()
    .all() as string[];
  return new Map(
    tabellen
      .filter((t) => !OHNE_DRIZZLE.has(t))
      .map((t) => {
        const info = sqlite.pragma(`table_info("${t}")`) as Array<{
          name: string;
          type: string;
          notnull: number;
          dflt_value: string | null;
          pk: number;
        }>;
        const indizes = sqlite.pragma(`index_list("${t}")`) as Array<{
          name: string;
          unique: number;
          origin: "c" | "u" | "pk";
          partial: number;
        }>;
        const verweise = sqlite.pragma(`foreign_key_list("${t}")`) as Array<{
          table: string;
          from: string;
          to: string;
          on_delete: string;
        }>;
        return [
          t,
          {
            spalten: info
              .map((s) => `${s.name} ${s.type.toLowerCase()} ${s.notnull ? "pflicht" : "leer"} ${normVorgabe(s.dflt_value)}`)
              .sort(),
            schluessel: info.filter((s) => s.pk > 0).sort((a, b) => a.pk - b.pk).map((s) => s.name),
            indizes: indizes
              .filter((i) => i.origin !== "pk")
              .map((i) => {
                const spalten = (sqlite.pragma(`index_info("${i.name}")`) as Array<{ name: string }>).map((s) => s.name);
                let whereSql: string | null = null;
                if (i.partial === 1) {
                  const rawSql =
                    (sqlite
                      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?`)
                      .pluck()
                      .get(i.name) as string | null) ?? "";
                  const m = /\bWHERE\s+([\s\S]+)$/i.exec(rawSql);
                  whereSql = m ? m[1]! : "(unbekannt)";
                }
                return indexBild(i.unique === 1, spalten, i.origin === "u" ? null : i.name, whereSql);
              })
              .sort(),
            verweise: verweise.map((v) => `${v.from} -> ${v.table}.${v.to} ${v.on_delete.toLowerCase()}`).sort(),
          },
        ];
      }),
  );
}

/** Zahlen vergleichen sich unabhängig von der Schreibweise (1.0 und 1), Texte wörtlich. */
function normVorgabe(sql: string | null): string {
  if (sql === null) return "ohne Vorgabe";
  return sql.startsWith("'") ? `= ${sql}` : `= ${Number(sql)}`;
}

function bildAusDrizzle(): Map<string, Tabellenbild> {
  const bilder = new Map<string, Tabellenbild>();
  for (const tabelle of Object.values(schema)) {
    if (!is(tabelle, SQLiteTable)) continue;
    const k = getTableConfig(tabelle);
    bilder.set(k.name, {
      spalten: k.columns
        .map((c) => {
          const vorgabe =
            c.default === undefined ? null : typeof c.default === "string" ? `'${c.default}'` : String(Number(c.default));
          return `${c.name} ${c.getSQLType()} ${c.notNull ? "pflicht" : "leer"} ${normVorgabe(vorgabe)}`;
        })
        .sort(),
      schluessel: k.primaryKeys[0]?.columns.map((c) => c.name) ?? k.columns.filter((c) => c.primary).map((c) => c.name),
      indizes: [
        ...k.indexes.map((i) =>
          indexBild(
            i.config.unique,
            i.config.columns.map((c) => ("name" in c ? String(c.name) : "(Ausdruck)")),
            i.config.name,
            i.config.where ? sqliteDialect.sqlToQuery(i.config.where).sql : null,
          ),
        ),
        ...k.columns.filter((c) => c.isUnique).map((c) => indexBild(true, [c.name], null)),
      ].sort(),
      verweise: k.foreignKeys
        .map((f) => {
          const r = f.reference();
          return `${r.columns[0]!.name} -> ${getTableConfig(r.foreignTable).name}.${r.foreignColumns[0]!.name} ${f.onDelete ?? "no action"}`;
        })
        .sort(),
    });
  }
  return bilder;
}

const alsObjekt = (m: Map<string, Tabellenbild>) => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)));

describe("Übereinstimmung von Migrationen und Drizzle-Schema", () => {
  it("führt Tabellen, Spalten, Schlüssel, Indizes und Verweise in beiden Fassungen gleich", () => {
    const { sqlite } = openFachwerkDb(":memory:");
    try {
      expect(alsObjekt(bildAusDatenbank(sqlite))).toEqual(alsObjekt(bildAusDrizzle()));
    } finally {
      sqlite.close();
    }
  });

  it.each([
    ["zusätzliche Tabelle", `CREATE TABLE "neu" ("id" TEXT PRIMARY KEY NOT NULL)`],
    ["zusätzliche Spalte", `ALTER TABLE "fach" ADD COLUMN "neu" TEXT`],
    ["fehlender Index", `DROP INDEX "ix_lerngruppe_vorgaenger"`],
    ["zusätzlicher Index", `CREATE INDEX "ix_neu" ON "fach" ("kuerzel")`],
    [
      "anderes WHERE-Prädikat im partiellen Index",
      `DROP INDEX "ux_svws_berichtigung_null_plan_schluessel"; CREATE UNIQUE INDEX "ux_svws_berichtigung_null_plan_schluessel" ON "svws_berichtigung" ("schluessel") WHERE "plan_id" IS NOT NULL`,
    ],
    ["anderer Vorgabewert", `ALTER TABLE "fach" DROP COLUMN "aktiv"; ALTER TABLE "fach" ADD COLUMN "aktiv" INTEGER NOT NULL DEFAULT 0`],
    ["anderer Fremdschlüssel", `ALTER TABLE "wunsch" DROP COLUMN "fach_id"; ALTER TABLE "wunsch" ADD COLUMN "fach_id" TEXT`],
  ])("erkennt eine Abweichung: %s", (_name, ddl) => {
    const { sqlite } = openFachwerkDb(":memory:");
    try {
      sqlite.exec(ddl);
      expect(alsObjekt(bildAusDatenbank(sqlite))).not.toEqual(alsObjekt(bildAusDrizzle()));
    } finally {
      sqlite.close();
    }
  });

  it("verlangt bei geänderten Prüfregeln eine neue Migration", () => {
    const { sqlite } = openFachwerkDb(":memory:");
    try {
      const trigger = sqlite
        .prepare(`SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'trg_pruefe_*' ORDER BY name`)
        .pluck()
        .all() as string[];
      const abdruck = crypto.createHash("sha256").update(trigger.join("\n")).digest("hex").slice(0, 16);
      // Schlägt das fehl, hat sich eine Werteliste oder Zeitraumregel geändert. Bestehende Datenbanken bekommen
      // die neuen Trigger nur über eine neue Migration (`runMigrations` erneuert sie zentral am Ende); danach Version und Abdruck nachziehen.
      expect({ version: CURRENT_SCHEMA_VERSION, abdruck }).toEqual({ version: 8, abdruck: "df10ba78a249c118" });
    } finally {
      sqlite.close();
    }
  });
});
