import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ANRECHNUNG_TOPF_WERTE,
  aufgabe,
  BEDARF_HERKUNFT_WERTE,
  fach,
  ImportPaketV1Schema,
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
  berechneAufgabenGvpWorkspace,
  berechneUvFassungsDiff,
  berechneUvWorkspace,
  berechneWeg1Uebergabeliste,
  EBENE_ENTSCHEIDUNG,
  EBENE_VORBELEGUNG,
  EBENE_VORSCHLAG,
  erstelleGvpFassung,
  erstelleUvFassung,
  erzeugeGvpAusgabeDaten,
  HERKUNFT_ARTEN,
  importiereGvpTabelle,
  importiereMusterschuleJson,
  ladeGvpFassungAbzuege,
  ladeGvpFassungAbzug,
  ladePlanAbzugAusDb,
  ladeUvFassungAbzug,
  parseGvpTabellenText,
  speichereAufgabe,
  speichereUvEntscheidung,
  uebernehmeImportPaket,
  vergleicheImportPaketMitUvPlan,
  type PlanAbzug,
} from "./index.ts";
import type { ImportPaketV1 } from "@fachwerk/schema";
import { holeAbzugGepuffert } from "./abzug-puffer.ts";

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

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

  it("verhindert Torn Reads über BEGIN DEFERRED, wenn eine zweite Verbindung mitten während des Ladens committet", () => {
    const zweite = new Database(conn.dbPath);
    try {
      let committet = false;
      const ladeMitNebenlaeufigemCommit = () =>
        holeAbzugGepuffert(conn.db, (db) => {
          const ersteFaecher = db.select().from(fach).all();
          if (!committet) {
            committet = true;
            // Zweite Verbindung schreibt und committet mitten zwischen den beiden SELECTs derselben Leseaktion
            zweite.exec(`
              BEGIN IMMEDIATE;
              INSERT INTO fach (fach_id, kuerzel, bezeichnung, erfasst_quelle, stand)
                VALUES ('F_TORN', 'TRN', 'TornTest', 'Test', '2026-12-01');
              INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, fach_id, stufe, erfasst_quelle, stand)
                VALUES ('A_TORN', 'TornTest Sek I', 'Unterricht', 'F_TORN', 'Sek I', 'Test', '2026-12-01');
              COMMIT;
            `);
          }
          const zweiteAufgaben = db.select().from(aufgabe).all();
          return {
            ...ladePlanAbzugAusDb(db),
            faecher: ersteFaecher,
            aufgaben: zweiteAufgaben,
          };
        });

      // 1. Aufruf läuft auf dem Snapshot vor dem Commit der zweiten Verbindung: konsistent 0 Fächer UND 0 Aufgaben!
      const ersterStand = ladeMitNebenlaeufigemCommit();
      expect(ersterStand.faecher.map((f) => f.fach_id)).toEqual([]);
      expect(ersterStand.aufgaben.map((a) => a.aufgabe_id)).toEqual([]);

      // 2. Aufruf erkennt den neuen data_version sofort und liefert konsistent beide neuen Zeilen zusammen!
      const zweiterStand = ladeMitNebenlaeufigemCommit();
      expect(zweiterStand.faecher.map((f) => f.fach_id)).toEqual(["F_TORN"]);
      expect(zweiterStand.aufgaben.map((a) => a.aufgabe_id)).toEqual(["A_TORN"]);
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
    expect([...ANRECHNUNG_TOPF_WERTE]).toEqual([...ANRECHNUNG_TOEPFE]);
    expect([...BEDARF_HERKUNFT_WERTE]).toEqual(expect.arrayContaining([...HERKUNFT_ARTEN]));
  });

  it("normalisiert die Altschreibweise 'zweckgebundene Zuweisung' aus älteren Musterschul-JSONs beim Import auf 'zweckgebunden'", () => {
    const altMusterschule = JSON.parse(JSON.stringify(musterschuleRaw)) as {
      bedarf: Array<{ anrechnung_aus?: string | null }>;
      einsatz: Array<{ anrechnung_aus?: string | null }>;
    };
    const bAlt = altMusterschule.bedarf.find((b) => b.anrechnung_aus === "zweckgebunden");
    const eAlt = altMusterschule.einsatz.find((e) => e.anrechnung_aus === "zweckgebunden");
    expect(bAlt).toBeDefined();
    expect(eAlt).toBeDefined();
    bAlt!.anrechnung_aus = "zweckgebundene Zuweisung";
    eAlt!.anrechnung_aus = "zweckgebundene Zuweisung";

    importiereMusterschuleJson(conn, altMusterschule);
    const altBedarf = conn.sqlite
      .prepare(`SELECT COUNT(*) FROM bedarf WHERE anrechnung_aus = 'zweckgebundene Zuweisung'`)
      .pluck()
      .get();
    const altEinsatz = conn.sqlite
      .prepare(`SELECT COUNT(*) FROM einsatz WHERE anrechnung_aus = 'zweckgebundene Zuweisung'`)
      .pluck()
      .get();
    expect(altBedarf).toBe(0);
    expect(altEinsatz).toBe(0);
    expect(
      conn.sqlite.prepare(`SELECT COUNT(*) FROM bedarf WHERE anrechnung_aus = 'zweckgebunden'`).pluck().get(),
    ).toBeGreaterThan(0);
    expect(
      conn.sqlite.prepare(`SELECT COUNT(*) FROM einsatz WHERE anrechnung_aus = 'zweckgebunden'`).pluck().get(),
    ).toBeGreaterThan(0);
  });

  it("normalisiert 'zweckgebundene Zuweisung' aus älteren SVWS-Importpaketen über ImportPaketV1Schema und uebernehmeImportPaket auf 'zweckgebunden'", () => {
    const paket = ImportPaketV1Schema.parse({
      format: "fachwerk-import.v1",
      erzeugt_am: "2026-10-15T08:00:00.000Z",
      extraktor_version: "0.1.0",
      paket_sha256: "0".repeat(64),
      schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
      abschnitt: {
        svws_abschnitt_id: 10,
        schuljahr: "2026/27",
        halbjahr: "2026/27-1",
        gilt_ab: "2026-08-01",
        gilt_bis: "2027-01-31",
      },
      profil: "klassisch",
      faecher: [],
      personen: [
        {
          svws_id: 101,
          gu_id: null,
          kuerzel: "HOF",
          name: "Hoffmann",
          vorname: "Alex",
          person_typ: "LEHRKRAFT",
          amt: null,
          status: null,
          eintritt_schule: null,
          abgang_vollzogen: null,
          abgang_grund: null,
          sichtbar: true,
        },
      ],
      kapazitaeten: [],
      qualifikationen: [],
      jahrgaenge: [],
      klassenleitungen: [],
      lerngruppen: [],
      anrechnungen: [
        {
          svws_lehrer_id: 101,
          anrechnungsgrund_krz: "940",
          stunden_ch: 200,
          topf_vorschlag: "zweckgebundene Zuweisung",
        },
      ],
      funktionen: [],
      summenprobe_quelle: {
        unterricht_deputat_gesamt_ch: 0,
        anrechnung_gesamt_ohne_945_ch: 200,
        je_lehrer_unterricht_ch: {},
        je_lehrer_anrechnung_ch: { "101": 200 },
      },
      warnungen: [],
    });

    const imp = uebernehmeImportPaket(conn, paket, { uebungsdaten: true });
    expect(imp.anrechnungen).toBe(1);

    const gespeichert = conn.sqlite
      .prepare(`SELECT anrechnung_aus FROM einsatz WHERE plan_id = '2026/27-1' AND aufgabe_id = 'A_ANR_SVWS_940'`)
      .all() as Array<{ anrechnung_aus: string | null }>;
    expect(gespeichert).toEqual([{ anrechnung_aus: "zweckgebunden" }]);
    expect(
      conn.sqlite.prepare(`SELECT COUNT(*) FROM einsatz WHERE anrechnung_aus = 'zweckgebundene Zuweisung'`).pluck().get(),
    ).toBe(0);
  });

  it("normalisiert 'zweckgebundene Zuweisung' in parseGvpTabellenText und importiereGvpTabelle kanonisch auf 'zweckgebunden'", () => {
    importiereMusterschuleJson(conn, musterschuleRaw);

    const tsv = [
      "Bezeichnung\tBereich\tKürzel\tRolle\tAnrechnung\tTopf\tHerkunft\tFundstelle",
      "Ausbildungsbeauftragung Alttabelle\t1.5 Fächerübergreifende Schwerpunkte\tHOF\tLeitung\t2,0\tzweckgebundene Zuweisung\tOrganisation\t",
    ].join("\n");

    const geparst = parseGvpTabellenText(tsv);
    expect(geparst).toHaveLength(1);
    expect(geparst[0]?.fehler).toBeNull();
    expect(geparst[0]?.topf).toBe("zweckgebunden");

    const imp = importiereGvpTabelle(conn, {
      plan_id: "2027/28-1",
      text: tsv,
      benutzer_kennung: "test@sl",
    });
    expect(imp.aufgaben_angelegt).toBe(1);
    expect(imp.einsaetze_angelegt).toBe(1);

    const bedarfTopf = conn.sqlite
      .prepare(
        `SELECT b.anrechnung_aus FROM bedarf b JOIN aufgabe a ON a.aufgabe_id = b.aufgabe_id
         WHERE a.bezeichnung = 'Ausbildungsbeauftragung Alttabelle' AND b.plan_id = '2027/28-1'`,
      )
      .pluck()
      .get();
    const einsatzTopf = conn.sqlite
      .prepare(
        `SELECT e.anrechnung_aus FROM einsatz e JOIN aufgabe a ON a.aufgabe_id = e.aufgabe_id
         WHERE a.bezeichnung = 'Ausbildungsbeauftragung Alttabelle' AND e.plan_id = '2027/28-1'`,
      )
      .pluck()
      .get();
    expect(bedarfTopf).toBe("zweckgebunden");
    expect(einsatzTopf).toBe("zweckgebunden");
    expect(
      conn.sqlite.prepare(`SELECT COUNT(*) FROM bedarf WHERE anrechnung_aus = 'zweckgebundene Zuweisung'`).pluck().get(),
    ).toBe(0);
    expect(
      conn.sqlite.prepare(`SELECT COUNT(*) FROM einsatz WHERE anrechnung_aus = 'zweckgebundene Zuweisung'`).pluck().get(),
    ).toBe(0);
  });
});

describe("Gezieltes Nachladen von uv_fassung.abzug_json und gvp_fassung.abzug_json", () => {
  it("lädt in ladePlanAbzugAusDb keine schweren abzug_json-Blobs und lädt UV-Diff, Weg-1-Delta, Rückkontrolle und GVP-Fassungen gezielt nach", () => {
    importiereMusterschuleJson(conn, musterschuleRaw);

    // 1. UV-Fassung anlegen und anschließend eine Zuteilung ändern
    const uvFass = erstelleUvFassung(conn, {
      plan_id: "2027/28-1",
      bezeichnung: "Lazy-Basis UV",
      backup_dir: "",
      benutzer_kennung: "test@sl",
    });
    const uvWsVor = berechneUvWorkspace(ladePlanAbzugAusDb(conn.db), "2027/28-1", "2027-06-20")!;
    const testLg = uvWsVor.lerngruppen.find((l) => l.ist_klassenverband && l.wirksam)!;
    const neuLk = uvWsVor.lehrkraefte.find((lk) => lk.person_id !== testLg.wirksam!.person_id)!;
    speichereUvEntscheidung(conn, {
      plan_id: "2027/28-1",
      lerngruppe_id: testLg.lerngruppe_id,
      aktion: "setzen",
      person_id: neuLk.person_id,
      bemerkung: "Lazy-Test",
      benutzer_kennung: "test@sl",
    });

    // 2. Zwei GVP-Fassungen anlegen (mit dazwischen neuer Aufgabe für den Vorfassungs-Diff)
    const gvpF1 = erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), {
      plan_id: "2026/27-1",
      versionsnummer: "2026/27-lazy-v1",
      benutzer_kennung: "test@sl",
    });
    const neuAufg = speichereAufgabe(conn, {
      plan_id: "2026/27-1",
      bezeichnung: "Sonderaufgabe Lazy-Diff",
      art: "organisatorische Sonderaufgabe",
      funktionsart: "dauerhaft übertragen",
      gvp_bereich: "2 Schulspezifische Schwerpunkte",
      gvp_sortierung: null,
      aufgabenbeschreibung: "Prüfaufgabe für GVP-Fassungs-Diff",
      uebergeordnete_aufgabe_id: null,
      ziel_id: null,
      fundstelle: null,
      besetzung_durch: "Schulleitung",
      aktiv: true,
      herkunft: "Organisation",
      soll_personen: 1,
      soll_vertretung: 0,
      anrechnung_vorgesehen_std: 0.5,
      anrechnung_aus: "zweckgebunden",
      benutzer_kennung: "test@sl",
    });
    const gvpF2 = erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), {
      plan_id: "2026/27-1",
      versionsnummer: "2026/27-lazy-v2",
      benutzer_kennung: "test@sl",
    });

    // 3. SQL-Protokollierung: ladePlanAbzugAusDb darf kein rohes abzug_json in den JS-Speicher übertragen
    // (gvp_fassung fragt abzug_json gar nicht an; uv_fassung zählt nur per json_array_length in SQLite)
    const abgefragteSqls: string[] = [];
    const origPrepare = conn.sqlite.prepare.bind(conn.sqlite);
    conn.sqlite.prepare = ((sql: string) => {
      abgefragteSqls.push(sql);
      return origPrepare(sql);
    }) as typeof conn.sqlite.prepare;

    let abzug: PlanAbzug;
    try {
      abzug = ladePlanAbzugAusDb(conn.db);
    } finally {
      conn.sqlite.prepare = origPrepare;
    }

    const sqlOhneJsonZaehlung = abgefragteSqls.map((s) =>
      s.replace(/json_(?:valid|array_length)\([^)]*\)/g, ""),
    );
    expect(sqlOhneJsonZaehlung.some((s) => s.includes("abzug_json"))).toBe(false);
    expect(abgefragteSqls.filter((s) => s.includes("gvp_fassung")).some((s) => s.includes("abzug_json"))).toBe(false);
    const uvFassRec = abzug.uv_fassungen?.find((f) => f.fassung_id === uvFass.fassung_id);
    expect(uvFassRec?.abzug_json).toBeNull();
    expect(abzug.gvp_fassungen?.find((f) => f.fassung_id === gvpF1.fassung_id)?.abzug_json).toBeNull();
    expect(abzug.gvp_fassungen?.find((f) => f.fassung_id === gvpF2.fassung_id)?.abzug_json).toBeNull();

    // 4. Gezieltes Nachladen für UV-Fassung (Einzel-Loader, echte Zählwerte in berechneUvWorkspace, Diff, Weg-1-Delta & Rückkontrolle)
    const uvSnap = ladeUvFassungAbzug(conn, uvFass.fassung_id);
    expect(uvSnap).not.toBeNull();
    expect(uvSnap!.lerngruppen.length).toBeGreaterThan(10);
    expect(uvSnap!.zuteilungen.length).toBeGreaterThan(0);

    // Echte lerngruppen_anzahl & zuteilungen_anzahl aus SQLite-Zählung trotz abzug_json: null!
    const uvWsNach = berechneUvWorkspace(abzug, "2027/28-1", "2027-06-20")!;
    expect(uvWsNach.fassungen).toHaveLength(1);
    expect(uvWsNach.fassungen[0]!.fassung_id).toBe(uvFass.fassung_id);
    expect(uvWsNach.fassungen[0]!.lerngruppen_anzahl).toBe(uvFass.lerngruppen_anzahl);
    expect(uvWsNach.fassungen[0]!.lerngruppen_anzahl).toBe(uvSnap!.lerngruppen.length);
    expect(uvWsNach.fassungen[0]!.zuteilungen_anzahl).toBe(uvSnap!.zuteilungen.length);
    expect(uvWsNach.fassungen[0]!.zuteilungen_anzahl).toBeGreaterThan(0);

    expect(() => berechneUvFassungsDiff(abzug, "2027/28-1", uvFass.fassung_id)).toThrow(/nicht geladen/);
    const uvDiff = berechneUvFassungsDiff(abzug, "2027/28-1", uvFass.fassung_id, undefined, { conn });
    expect(uvDiff.aenderungen).toHaveLength(1);
    expect(uvDiff.aenderungen[0]?.lerngruppe_id).toBe(testLg.lerngruppe_id);
    expect(uvDiff.aenderungen[0]?.neu_person_kuerzel).toBe(neuLk.kuerzel);

    const weg1Delta = berechneWeg1Uebergabeliste(abzug, "2027/28-1", {
      seitFassungId: uvFass.fassung_id,
      conn,
    });
    expect(weg1Delta.klassenverband.length + weg1Delta.kurse.length).toBe(1);

    const rkPaket: ImportPaketV1 = {
      format: "fachwerk-import.v1",
      erzeugt_am: "2027-08-15T08:00:00.000Z",
      extraktor_version: "0.1.0",
      paket_sha256: "0".repeat(64),
      schule: { schulnummer: "999001", schulform: "GY", bezeichnung: "Test", svws_revision: 70, is_tainted: false },
      abschnitt: {
        svws_abschnitt_id: 20,
        schuljahr: "2027/28",
        halbjahr: "2027/28-1",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
      },
      profil: "klassisch",
      faecher: [],
      personen: [
        {
          svws_id: 1,
          gu_id: null,
          kuerzel: testLg.wirksam!.person_kuerzel,
          name: "Alt",
          vorname: "A",
          person_typ: "LEHRKRAFT",
          amt: null,
          status: null,
          eintritt_schule: null,
          abgang_vollzogen: null,
          abgang_grund: null,
          sichtbar: true,
        },
      ],
      kapazitaeten: [],
      qualifikationen: [],
      jahrgaenge: [],
      klassenleitungen: [],
      lerngruppen: [
        {
          svws_key: "KV_TEST_1",
          fach_statistik_krz: testLg.fach_kuerzel,
          fach_krz: testLg.fach_kuerzel,
          stufe: "Sek I",
          jahrgang: testLg.jahrgang,
          bezeichnung: testLg.bezeichnung,
          kursart: "Klassenverband",
          wochenstunden_ch: testLg.wochenstunden_ch,
          schuelerzahl: 25,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          svws_kurzbez: null,
          klassen_kuerzel: testLg.klassen_kuerzel ?? testLg.bezeichnung,
          zuteilungen: [
            {
              svws_lehrer_id: 1,
              wochenstunden_ch: testLg.wochenstunden_ch,
              deputat_stunden_ch: testLg.wochenstunden_ch,
              doppelbesetzung: false,
            },
          ],
        },
      ],
      anrechnungen: [],
      funktionen: [],
      summenprobe_quelle: {
        unterricht_deputat_gesamt_ch: testLg.wochenstunden_ch,
        anrechnung_gesamt_ohne_945_ch: 0,
        je_lehrer_unterricht_ch: {},
        je_lehrer_anrechnung_ch: {},
      },
      warnungen: [],
    };
    const rk = vergleicheImportPaketMitUvPlan(abzug, "2027/28-1", rkPaket);
    expect(rk.eintraege.some((e) => e.status === "abweichende_lehrkraft")).toBe(true);

    // 5. Gezieltes Nachladen für GVP-Fassungen (Einzel-Loader, Batch-Loader, Anzeige & Vorfassungs-Diff)
    const gvpSnap1 = ladeGvpFassungAbzug(conn, gvpF1.fassung_id);
    expect(gvpSnap1).not.toBeNull();
    expect(gvpSnap1!.versionsnummer).toBe("2026/27-lazy-v1");
    const gvpBatch = ladeGvpFassungAbzuege(conn, [gvpF1.fassung_id, gvpF2.fassung_id]);
    expect(gvpBatch.size).toBe(2);

    // Ohne conn (z. B. Lagebild) werden keine GVP-Fassungs-Blobs gelesen
    const gvpWsOhneConn = berechneAufgabenGvpWorkspace(abzug, "2026/27-1", "2026-10-15")!;
    expect(gvpWsOhneConn.fassungen).toHaveLength(2);
    expect(gvpWsOhneConn.fassungen[0]!.diff_zur_vorfassung).toEqual([]);

    // Mit conn wird der Vorfassungs-Diff gezielt per Batch nachgeladen
    const gvpWsMitConn = berechneAufgabenGvpWorkspace(abzug, "2026/27-1", "2026-10-15", { conn })!;
    expect(gvpWsMitConn.fassungen[0]!.versionsnummer).toBe("2026/27-lazy-v2");
    expect(
      gvpWsMitConn.fassungen[0]!.diff_zur_vorfassung.some((d) => d.aufgabe_id === neuAufg.aufgabe_id && d.art === "neu"),
    ).toBe(true);

    expect(() =>
      erzeugeGvpAusgabeDaten(abzug, "2026/27-1", "vollfassung", { fassungId: gvpF1.fassung_id }),
    ).toThrow(/nicht geladen/);
    const gvpAusgabe1 = erzeugeGvpAusgabeDaten(abzug, "2026/27-1", "vollfassung", {
      fassungId: gvpF1.fassung_id,
      conn,
    });
    expect(gvpAusgabe1.bereiche.flatMap((b) => b.zeilen).some((z) => z.aufgabe_id === neuAufg.aufgabe_id)).toBe(false);

    // 6. Reine Funktionen mit inline übergebenem abzug_json im Test-PlanAbzug funktionieren weiter ohne DB-Verbindung!
    const gvpSnap2 = gvpBatch.get(gvpF2.fassung_id)!;
    const inlineAbzug: PlanAbzug = {
      ...abzug,
      uv_fassungen: (abzug.uv_fassungen ?? []).map((f) =>
        f.fassung_id === uvFass.fassung_id
          ? {
              fassung_id: f.fassung_id,
              plan_id: f.plan_id,
              bezeichnung: f.bezeichnung,
              erstellt_am: f.erstellt_am,
              abzug_json: JSON.stringify(uvSnap),
            }
          : f,
      ),
      gvp_fassungen: (abzug.gvp_fassungen ?? []).map((f) =>
        f.fassung_id === gvpF1.fassung_id
          ? { ...f, abzug_json: JSON.stringify(gvpSnap1) }
          : f.fassung_id === gvpF2.fassung_id
            ? { ...f, abzug_json: JSON.stringify(gvpSnap2) }
            : f,
      ),
    };
    const inlineUvWs = berechneUvWorkspace(inlineAbzug, "2027/28-1", "2027-06-20")!;
    expect(inlineUvWs.fassungen[0]!.lerngruppen_anzahl).toBe(uvSnap!.lerngruppen.length);
    expect(inlineUvWs.fassungen[0]!.zuteilungen_anzahl).toBe(uvSnap!.zuteilungen.length);
    expect(berechneUvFassungsDiff(inlineAbzug, "2027/28-1", uvFass.fassung_id).aenderungen).toHaveLength(1);
    expect(
      berechneAufgabenGvpWorkspace(inlineAbzug, "2026/27-1", "2026-10-15")!.fassungen[0]!.diff_zur_vorfassung.some(
        (d) => d.aufgabe_id === neuAufg.aufgabe_id && d.art === "neu",
      ),
    ).toBe(true);
    expect(
      erzeugeGvpAusgabeDaten(inlineAbzug, "2026/27-1", "vollfassung", { fassungId: gvpF1.fassung_id }).versionsnummer,
    ).toBe("2026/27-lazy-v1");
  });
});
