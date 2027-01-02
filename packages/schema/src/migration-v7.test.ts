import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createVerifiedBackup,
  entferneIntegritaetsTrigger,
  findeRegelverstoesse,
  getSchemaVersion,
  openFachwerkDb,
  protokolliereRegelverstoesse,
  restoreVerifiedBackup,
  runMigrations,
  SCHEMA_MIGRATIONS,
  type SchemaMigration,
} from "./index.ts";
import * as schema from "./schema.ts";

const LG = `INSERT INTO lerngruppe (lerngruppe_id, plan_id, aufgabe_id, jahrgang, bezeichnung, kursart, wochenstunden_ch, gilt_in, vorgaenger_id, erfasst_quelle, stand)`;
const ZUT = `INSERT INTO zuteilung (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, erfasst_quelle, stand)`;
const ENTSCHEIDUNG = "Entscheidung der Schulleitung";

let ordner: string;
beforeEach(() => {
  ordner = fs.mkdtempSync(path.join(os.tmpdir(), "fw-mig-v7-"));
});
afterEach(() => {
  fs.rmSync(ordner, { recursive: true, force: true });
});

/** Datenbank auf Stand v6 mit gültigen und absichtlich abweichenden Zeilen. */
function erzeugeV6(dbPath: string): Database.Database {
  const db = new Database(dbPath);
  db.pragma("foreign_keys = ON");
  for (const m of SCHEMA_MIGRATIONS.filter((x) => x.version <= 6)) {
    if (m.run) m.run(db);
    else db.exec(m.sql!);
  }
  db.pragma("user_version = 6");
  db.exec(`
    INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand) VALUES
      ('2026/27-1', '2026/27-1', '2026-08-01', '2027-01-31', 'gültig', 'Ist', 'Test', '2026-08-01'),
      ('ALT', '2020/21-1', '2021-01-31', '2020-08-01', 'archiviert', 'Altbestand', 'Test', '2020-08-01');
    INSERT INTO person (person_id, kuerzel, name, erfasst_quelle, stand) VALUES
      ('P_1', 'AAA', 'Alpha', 'Test', '2026-08-01'), ('P_2', 'BBB', 'Beta', 'Test', '2026-08-01');
    INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, erfasst_quelle, stand) VALUES
      ('A_1', 'Mathematik Sek I', 'Unterricht', 'Test', '2026-08-01');
    ${LG} VALUES
      ('LG_1', '2026/27-1', 'A_1', '7', '7a', 'Klassenverband', 400, 'beide', NULL, 'Test', '2026-08-01'),
      ('LG_2', '2026/27-1', 'A_1', '8', '8a', 'Klassenverband', 400, 'ganzjährig', 'LG_1', 'Test', '2026-08-01');
    ${ZUT} VALUES
      ('LG_1', 'P_1', '${ENTSCHEIDUNG}', '2026-08-01', '2027-01-31', 400, 400, 'Test', '2026-08-01'),
      ('LG_2', 'P_1', 'Vorschlag', '2026-08-01', '2027-01-31', 400, 400, 'Test', '2026-08-01'),
      ('LG_2', 'P_2', 'Vorschlag', '2027-01-31', '2026-08-01', 400, 400, 'Test', '2026-08-01');
  `);
  return db;
}

const alleZeilen = (db: Database.Database) =>
  Object.fromEntries(
    ["planstand", "person", "aufgabe", "lerngruppe", "zuteilung"].map((t) => [
      t,
      db.prepare(`SELECT * FROM "${t}" ORDER BY rowid`).all(),
    ]),
  );

const objekte = (db: Database.Database) =>
  db
    .prepare(`SELECT type, name, sql FROM sqlite_master WHERE name <> 'schema_migrations' ORDER BY type, name`)
    .all();

describe("Migration v7: Indizes und Integritätsregeln", () => {
  it("übernimmt auch abweichende Bestandszeilen unverändert und hält sie im Änderungsprotokoll fest", () => {
    const dbPath = path.join(ordner, "v6.sqlite");
    const alt = erzeugeV6(dbPath);
    const vorher = alleZeilen(alt);
    alt.close();

    const { sqlite } = openFachwerkDb(dbPath);
    const frisch = openFachwerkDb(":memory:").sqlite;
    try {
      expect(getSchemaVersion(sqlite)).toBeGreaterThanOrEqual(7);
      expect(alleZeilen(sqlite)).toEqual(vorher);
      expect(sqlite.pragma("foreign_key_check")).toEqual([]);
      expect(sqlite.pragma("integrity_check", { simple: true })).toBe("ok");
      expect(objekte(sqlite)).toEqual(objekte(frisch));

      const eintraege = sqlite
        .prepare(
          `SELECT log_id, datensatz_id, tabelle, neu_wert_json
           FROM aenderungsprotokoll
           WHERE aktion = 'bestandspruefung_abweichung'
           ORDER BY rowid`,
        )
        .all() as Array<{ log_id: string; datensatz_id: string; tabelle: string; neu_wert_json: string }>;
      expect(eintraege.every((e) => e.log_id.startsWith("LOG_"))).toBe(true);
      expect(new Set(eintraege.map((e) => e.log_id)).size).toBe(eintraege.length);
      expect(eintraege.every((e) => e.datensatz_id === "Migration 007")).toBe(true);
      expect(eintraege.map((e) => ({ tabelle: e.tabelle, ...(JSON.parse(e.neu_wert_json) as object) }))).toEqual([
        {
          tabelle: "planstand",
          anlass: "Migration 007",
          regel: "Unzulässiger Wert in planstand.art",
          anzahl: 1,
          werte: [{ art: "archiviert", anzahl: 1 }],
        },
        {
          tabelle: "planstand",
          anlass: "Migration 007",
          regel: "planstand.gilt_ab liegt nach gilt_bis",
          anzahl: 1,
          werte: [{ gilt_ab: "2021-01-31", gilt_bis: "2020-08-01", anzahl: 1 }],
        },
        {
          tabelle: "lerngruppe",
          anlass: "Migration 007",
          regel: "Unzulässiger Wert in lerngruppe.gilt_in",
          anzahl: 1,
          werte: [{ gilt_in: "ganzjährig", anzahl: 1 }],
        },
        {
          tabelle: "zuteilung",
          anlass: "Migration 007",
          regel: "Unzulässiger Wert in zuteilung.ebene",
          anzahl: 2,
          werte: [{ ebene: "Vorschlag", anzahl: 2 }],
        },
        {
          tabelle: "zuteilung",
          anlass: "Migration 007",
          regel: "zuteilung.gilt_ab liegt nach gilt_bis",
          anzahl: 1,
          werte: [{ gilt_ab: "2027-01-31", gilt_bis: "2026-08-01", anzahl: 1 }],
        },
      ]);
      expect(findeRegelverstoesse(frisch)).toEqual([]);
    } finally {
      frisch.close();
      sqlite.close();
    }
  });

  it("weist neue unzulässige Werte ab und lässt abweichende Bestandszeilen in anderen Spalten bearbeiten", () => {
    const dbPath = path.join(ordner, "v6.sqlite");
    erzeugeV6(dbPath).close();
    const { sqlite } = openFachwerkDb(dbPath);
    try {
      const zuteilung = (ebene: string, ab: string, bis: string) =>
        sqlite.prepare(`${ZUT} VALUES ('LG_1', 'P_2', ?, ?, ?, 400, 400, 'Test', '2026-08-01')`).run(ebene, ab, bis);
      expect(() => zuteilung("Vorschlag", "2026-08-01", "2027-01-31")).toThrow("Unzulässiger Wert in zuteilung.ebene");
      expect(() => zuteilung(ENTSCHEIDUNG, "2027-01-31", "2026-08-01")).toThrow("zuteilung.gilt_ab liegt nach gilt_bis");
      expect(zuteilung(ENTSCHEIDUNG, "2026-08-01", "2026-08-01").changes).toBe(1);

      expect(() => sqlite.exec(`UPDATE lerngruppe SET gilt_in = 'immer' WHERE lerngruppe_id = 'LG_1'`)).toThrow(
        "Unzulässiger Wert in lerngruppe.gilt_in",
      );
      // Unveränderter Altwert (auch wenn er mitgeschrieben wird) sperrt die Zeile nicht, seine Korrektur gelingt.
      sqlite.exec(`UPDATE lerngruppe SET bezeichnung = '8b', gilt_in = 'ganzjährig' WHERE lerngruppe_id = 'LG_2'`);
      sqlite.exec(`UPDATE lerngruppe SET gilt_in = 'beide' WHERE lerngruppe_id = 'LG_2'`);
      // Leere Werte bleiben erlaubt, wo die Spalte leer sein darf.
      sqlite.exec(`UPDATE person SET abgang_sicherheit = NULL WHERE person_id = 'P_1'`);
      expect(() => sqlite.exec(`UPDATE person SET abgang_sicherheit = 'vielleicht' WHERE person_id = 'P_1'`)).toThrow(
        "Unzulässiger Wert in person.abgang_sicherheit",
      );
    } finally {
      sqlite.close();
    }
  });

  it("rollt vollständig auf v6 zurück, wenn die Migration abbricht", () => {
    const db = erzeugeV6(path.join(ordner, "v6.sqlite"));
    try {
      const vorher = objekte(db);
      // Gleichnamiges Objekt lässt das Anlegen des zweiten Index scheitern.
      db.exec(`CREATE TABLE "ix_wunsch_lerngruppe" ("x" TEXT)`);
      expect(() => runMigrations(db)).toThrow();
      db.exec(`DROP TABLE "ix_wunsch_lerngruppe"`);
      expect(getSchemaVersion(db)).toBe(6);
      expect(objekte(db)).toEqual(vorher);
      expect(db.prepare(`SELECT COUNT(*) FROM aenderungsprotokoll`).pluck().get()).toBe(0);
      expect(runMigrations(db)).toBeGreaterThanOrEqual(7);
    } finally {
      db.close();
    }
  });

  it("stellt eine Sicherung aus v6 wieder her und hebt sie dabei auf den aktuellen Stand", () => {
    const db = erzeugeV6(path.join(ordner, "v6.sqlite"));
    const sicherung = path.join(ordner, "sicherung-v6.sqlite");
    const ziel = path.join(ordner, "ziel.sqlite");
    const vorher = alleZeilen(db);
    createVerifiedBackup(db, sicherung);
    db.close();

    expect(restoreVerifiedBackup(sicherung, ziel)).toMatchObject({ integrityOk: true, foreignKeyErrors: 0 });
    const { sqlite } = openFachwerkDb(ziel);
    const unveraendert = new Database(sicherung, { readonly: true });
    try {
      expect(alleZeilen(sqlite)).toEqual(vorher);
      expect(getSchemaVersion(unveraendert)).toBe(6);
    } finally {
      unveraendert.close();
      sqlite.close();
    }
  });

  it("nutzt die neuen Indizes beim Löschen von Lerngruppen", () => {
    const { sqlite } = openFachwerkDb(":memory:");
    try {
      const plan = (sql: string) =>
        (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>).map((r) => r.detail).join("\n");
      expect(plan(`SELECT lerngruppe_id FROM lerngruppe WHERE vorgaenger_id = 'LG_1'`)).toContain("ix_lerngruppe_vorgaenger");
      expect(plan(`UPDATE wunsch SET lerngruppe_id = NULL WHERE lerngruppe_id = 'LG_1'`)).toContain("ix_wunsch_lerngruppe");
    } finally {
      sqlite.close();
    }
  });

  it("erlaubt wiederholte Aufrufe von protokolliereRegelverstoesse ohne Primärschlüssel-Kollision", () => {
    const db = erzeugeV6(path.join(ordner, "v6-repeat.sqlite"));
    try {
      runMigrations(db);
      const lauf1 = protokolliereRegelverstoesse(db, "Testlauf");
      const lauf2 = protokolliereRegelverstoesse(db, "Testlauf");
      const laufUmlaut1 = protokolliereRegelverstoesse(db, "Prüfung");
      const laufUmlaut2 = protokolliereRegelverstoesse(db, "Präfung");
      expect(lauf1.length).toBeGreaterThan(0);
      expect(lauf2.length).toBe(lauf1.length);
      expect(laufUmlaut1.length).toBe(lauf1.length);
      expect(laufUmlaut2.length).toBe(lauf1.length);

      const zeilen = db
        .prepare(
          `SELECT log_id, datensatz_id, neu_wert_json
           FROM aenderungsprotokoll
           WHERE aktion = 'bestandspruefung_abweichung' AND datensatz_id = 'Testlauf'
           ORDER BY rowid`,
        )
        .all() as Array<{ log_id: string; datensatz_id: string; neu_wert_json: string }>;
      expect(zeilen).toHaveLength(lauf1.length * 2);
      expect(new Set(zeilen.map((z) => z.log_id)).size).toBe(zeilen.length);
      expect(zeilen.every((z) => (JSON.parse(z.neu_wert_json) as { anlass?: string }).anlass === "Testlauf")).toBe(
        true,
      );
    } finally {
      db.close();
    }
  });

  it("ermöglicht künftige v7->v8- und v6->v7->v8-Migrationen mit geänderter Werteliste und DML-UPDATE", () => {
    const planstandV8 = sqliteTable("planstand", {
      plan_id: text("plan_id").primaryKey(),
      gilt_ab: text("gilt_ab").notNull(),
      gilt_bis: text("gilt_bis").notNull(),
      art: text("art", { enum: ["gültig", "Entwurf", "Variante", "abgeschlossen"] }).notNull(),
    });
    const v8Schema: Record<string, unknown> = { ...schema, planstand: planstandV8 };
    const mig8: SchemaMigration = {
      version: 8,
      name: "008_planstand_art_entwurf",
      run: (sqlite) => {
        sqlite.exec(`UPDATE "planstand" SET "art" = 'Entwurf' WHERE "art" = 'Planung';`);
      },
    };
    const mig8Fehler: SchemaMigration = {
      version: 8,
      name: "008_planstand_art_entwurf_fehler",
      run: (sqlite) => {
        sqlite.exec(`UPDATE "planstand" SET "art" = 'Entwurf' WHERE "art" = 'Planung';`);
        throw new Error("Simulierter Migrationsfehler");
      },
    };

    const migrationsBis7 = SCHEMA_MIGRATIONS.filter((m) => m.version <= 7);

    // Fall 1: v7 -> v8 (mit bereits aktiven v7-Triggern)
    const dbV7 = erzeugeV6(path.join(ordner, "v7-zu-v8.sqlite"));
    try {
      dbV7.exec(`
        INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand)
        VALUES ('2027/28-1', '2027/28-1', '2027-08-01', '2028-01-31', 'Planung', 'Plan', 'Test', '2026-08-01');
      `);
      expect(runMigrations(dbV7, { migrations: migrationsBis7 })).toBe(7);

      // Auf Stand v7 blockiert der v7-Trigger den künftigen Wert 'Entwurf'.
      expect(() => dbV7.exec(`UPDATE planstand SET art = 'Entwurf' WHERE plan_id = '2027/28-1'`)).toThrow(
        "Unzulässiger Wert in planstand.art",
      );

      // Bei Abbruch in v8 bleiben Daten und v7-Trigger atomar erhalten.
      expect(() =>
        runMigrations(dbV7, { migrations: [...migrationsBis7, mig8Fehler], schema: v8Schema }),
      ).toThrow("Simulierter Migrationsfehler");
      expect(getSchemaVersion(dbV7)).toBe(7);
      expect(
        dbV7.prepare(`SELECT art FROM planstand WHERE plan_id = '2027/28-1'`).pluck().get(),
      ).toBe("Planung");
      expect(() => dbV7.exec(`UPDATE planstand SET art = 'Entwurf' WHERE plan_id = '2027/28-1'`)).toThrow(
        "Unzulässiger Wert in planstand.art",
      );

      // Erfolgreiche v7 -> v8 Migration entfernt alte Trigger vorab, führt DML-UPDATE aus und legt v8-Trigger an.
      expect(runMigrations(dbV7, { migrations: [...migrationsBis7, mig8], schema: v8Schema })).toBe(8);
      expect(
        dbV7.prepare(`SELECT art FROM planstand WHERE plan_id = '2027/28-1'`).pluck().get(),
      ).toBe("Entwurf");
      expect(() => dbV7.exec(`UPDATE planstand SET art = 'Planung' WHERE plan_id = '2027/28-1'`)).toThrow(
        "Unzulässiger Wert in planstand.art",
      );
      dbV7.exec(`UPDATE planstand SET art = 'Entwurf' WHERE plan_id = '2027/28-1'`);

      // entferneIntegritaetsTrigger löscht alle trg_pruefe_*-Trigger sauber.
      entferneIntegritaetsTrigger(dbV7);
      const restTrigger = dbV7
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'trg_pruefe_*'`)
        .all();
      expect(restTrigger).toEqual([]);
    } finally {
      dbV7.close();
    }

    // Fall 2: v6 -> v7 -> v8 in einem Sprung (keine Fehl-Protokollierung gültiger v6-Zeilen!)
    const dbSprung = erzeugeV6(path.join(ordner, "v6-zu-v8.sqlite"));
    try {
      dbSprung.exec(`
        INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand)
        VALUES ('2027/28-1', '2027/28-1', '2027-08-01', '2028-01-31', 'Planung', 'Plan', 'Test', '2026-08-01');
      `);
      expect(runMigrations(dbSprung, { migrations: [...migrationsBis7, mig8], schema: v8Schema })).toBe(8);
      expect(
        dbSprung.prepare(`SELECT art FROM planstand WHERE plan_id = '2027/28-1'`).pluck().get(),
      ).toBe("Entwurf");

      const planstandAbweichungen = dbSprung
        .prepare(
          `SELECT neu_wert_json FROM aenderungsprotokoll
           WHERE aktion = 'bestandspruefung_abweichung' AND tabelle = 'planstand'
           ORDER BY rowid`,
        )
        .pluck()
        .all() as string[];
      const geparst = planstandAbweichungen.map((j) => JSON.parse(j) as { regel: string; werte: unknown[] });
      const artVerstoss = geparst.find((g) => g.regel === "Unzulässiger Wert in planstand.art");
      expect(artVerstoss?.werte).toEqual([{ art: "archiviert", anzahl: 1 }]);

      // v8-Trigger sind aktiv.
      expect(() => dbSprung.exec(`UPDATE planstand SET art = 'Planung' WHERE plan_id = '2027/28-1'`)).toThrow(
        "Unzulässiger Wert in planstand.art",
      );
    } finally {
      dbSprung.close();
    }
  });
});
