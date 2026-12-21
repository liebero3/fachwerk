import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ANRECHNUNG_TOPF_WERTE,
  BEDARF_HERKUNFT_WERTE,
  fach,
  openFachwerkDb,
  RUECKMELDUNG_BEZUG_TYPEN,
  RUECKMELDUNG_STATUS_WERTE,
  VEREINBARUNG_STATUS_WERTE,
  withImmediateTransaction,
  WUNSCH_RICHTUNGEN,
  ZUTEILUNG_EBENEN,
  type FachwerkConnection,
} from "@fachwerk/schema";
import {
  RueckmeldungBezugTypSchema,
  RueckmeldungStatusSchema,
  VereinbarungStatusSchema,
  WunschRichtungSchema,
} from "@fachwerk/portal-paket";
import {
  ANRECHNUNG_TOEPFE,
  EBENE_ENTSCHEIDUNG,
  EBENE_VORBELEGUNG,
  EBENE_VORSCHLAG,
  HERKUNFT_ARTEN,
  ladePlanAbzugAusDb,
} from "./index.ts";

let ordner: string;
let conn: FachwerkConnection;
beforeEach(() => {
  ordner = fs.mkdtempSync(path.join(os.tmpdir(), "fw-abzug-"));
  conn = openFachwerkDb(path.join(ordner, "kern.sqlite"));
});
afterEach(() => {
  conn.sqlite.close();
  fs.rmSync(ordner, { recursive: true, force: true });
});

const neuesFach = (id: string) => ({
  fach_id: id,
  kuerzel: id,
  bezeichnung: id,
  erfasst_quelle: "Test",
  stand: "2026-12-01",
});
const faecher = () => ladePlanAbzugAusDb(conn.db).faecher.map((f) => f.fach_id);

describe("Planabzug aus dem Speicher", () => {
  it("liest ohne Änderung nicht neu und schützt den gemeinsamen Bestand vor Veränderung", () => {
    conn.db.insert(fach).values(neuesFach("F_1")).run();
    const a = ladePlanAbzugAusDb(conn.db);
    const b = ladePlanAbzugAusDb(conn.db);
    expect(b.faecher).toBe(a.faecher);
    expect(b).not.toBe(a);
    expect(() => a.faecher.push(a.faecher[0]!)).toThrow(TypeError);
    expect(() => {
      a.faecher[0]!.bezeichnung = "geändert";
    }).toThrow(TypeError);
  });

  it("sieht jede eigene Änderung sofort: Drizzle, SQL, Löschkaskade und vollständiges Leeren", () => {
    expect(faecher()).toEqual([]);
    conn.db.insert(fach).values(neuesFach("F_1")).run();
    expect(faecher()).toEqual(["F_1"]);
    conn.sqlite.exec(`UPDATE fach SET bezeichnung = 'neu'`);
    expect(ladePlanAbzugAusDb(conn.db).faecher[0]!.bezeichnung).toBe("neu");

    conn.sqlite.exec(`
      INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand)
        VALUES ('P', '2026/27-1', '2026-08-01', '2027-01-31', 'gültig', 'x', 'x', 'x');
      INSERT INTO fachschaftsstatus (plan_id, fach_id, erfasst_quelle, stand) VALUES ('P', 'F_1', 'x', 'x');
    `);
    expect(ladePlanAbzugAusDb(conn.db).fachschaftsstatus).toHaveLength(1);
    conn.sqlite.exec(`DELETE FROM planstand`);
    expect(ladePlanAbzugAusDb(conn.db).fachschaftsstatus).toEqual([]);
    conn.sqlite.exec(`DELETE FROM fach`);
    expect(faecher()).toEqual([]);
  });

  it("liest in Transaktionen frisch und hinterlässt nach einem Rollback keine verworfenen Zeilen", () => {
    expect(faecher()).toEqual([]);
    expect(() =>
      withImmediateTransaction(conn.sqlite, () => {
        expect(faecher()).toEqual([]);
        conn.db.insert(fach).values(neuesFach("F_X")).run();
        expect(faecher()).toEqual(["F_X"]);
        throw new Error("Abbruch");
      }),
    ).toThrow("Abbruch");
    expect(faecher()).toEqual([]);

    withImmediateTransaction(conn.sqlite, () => conn.db.insert(fach).values(neuesFach("F_Y")).run());
    expect(faecher()).toEqual(["F_Y"]);
  });

  it("bemerkt Änderungen einer anderen Verbindung erst mit deren Commit, dann aber sofort", () => {
    const zweite = new Database(conn.dbPath);
    try {
      expect(faecher()).toEqual([]);
      zweite.exec(`BEGIN IMMEDIATE; INSERT INTO fach (fach_id, kuerzel, bezeichnung, erfasst_quelle, stand) VALUES ('F_2', 'X', 'X', 'x', 'x')`);
      expect(faecher()).toEqual([]);
      zweite.exec("COMMIT");
      expect(faecher()).toEqual(["F_2"]);
    } finally {
      zweite.close();
    }
  });
});

describe("Wertelisten", () => {
  it("stimmen mit dem Portal-Paket und den Auswahllisten der Fachlogik überein", () => {
    // Das Portal läuft ohne Code des Kerns und führt seine Listen deshalb selbst.
    expect(WunschRichtungSchema.options).toEqual([...WUNSCH_RICHTUNGEN]);
    expect(VereinbarungStatusSchema.options).toEqual([...VEREINBARUNG_STATUS_WERTE]);
    expect(RueckmeldungStatusSchema.options).toEqual([...RUECKMELDUNG_STATUS_WERTE]);
    expect(RueckmeldungBezugTypSchema.options).toEqual([...RUECKMELDUNG_BEZUG_TYPEN]);
    expect([EBENE_VORSCHLAG, EBENE_VORBELEGUNG, EBENE_ENTSCHEIDUNG]).toEqual([...ZUTEILUNG_EBENEN]);
    expect([...ANRECHNUNG_TOPF_WERTE]).toEqual(expect.arrayContaining([...ANRECHNUNG_TOEPFE]));
    expect([...BEDARF_HERKUNFT_WERTE]).toEqual(expect.arrayContaining([...HERKUNFT_ARTEN]));
  });
});
