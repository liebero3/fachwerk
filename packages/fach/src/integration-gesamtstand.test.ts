/**
 * Kombinierter Gesamtstands-Integrationstest nach Zusammenführung aller 10 PRs (#8–#17):
 * Prüft auf derselben SQLite-Datenbank das Zusammenspiel von
 * 1. Migration v6 -> v8 (inkl. idempotentem View-Refresh v_einsatz_unterricht, Prüf-Triggern,
 *    eindeutigen person_extern-Indizes und Topf-Normalisierung auf 'zweckgebunden'),
 * 2. Musterschul-Laden + HMAC-SHA256-Salt-SVWS-Import (hmac-v1, stabiler Teilgruppen-Abgleich & Salt-Wechsel-Hinweis),
 * 3. UV-Jahrespaar (inkl. gemischtem Paar & v_einsatz_unterricht), Fachrahmen-Versionierung (HTTP 409)
 *    sowie Lazy-Loading von UV- und GVP-Fassungen,
 * 4. Ausfall-Ringtausch (Suche, Folgen & atomare Anlage als Delta-Variante mit Versionsprüfung),
 * 5. Untis-GPU002.txt-Export (46 Spalten auf Hauptplan und Ausfall-Variante ohne Kl.-2/3-Lecks),
 * 6. Sicherungs-Löschkonzept (Mindestschutz, 409-Sperre, serialisierte Bereinigung mit Protokoll)
 *    und 100 % klartextfreiem D1/D2-Statusbericht.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  aufgabe,
  createVerifiedBackup,
  CURRENT_SCHEMA_VERSION,
  fach,
  getSchemaVersion,
  ImportPaketV1Schema,
  lerngruppe,
  openFachwerkDb,
  person,
  planstand,
  SCHEMA_MIGRATIONS,
  vereinbarung,
  wunsch,
  zuteilung,
  type ImportPaketV1,
} from "@fachwerk/schema";
import {
  berechneAufgabenGvpWorkspace,
  berechneAusfall,
  berechneAusfallFolgen,
  berechneUvFassungsDiff,
  berechneUvWorkspace,
  bereinigeAbgelaufeneSicherungen,
  bewerteSicherungsAufbewahrung,
  entferneFachrahmen,
  ermittleWirksameZuteilungen,
  erstelleD1D2Statusbericht,
  erstelleDeltaVarianteMitAenderungen,
  erstelleGvpFassung,
  erstelleImportPruefliste,
  erstelleUvFassung,
  erzeugeUntisGpu002Export,
  Fachfehler,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  leseSicherungsDateien,
  loescheSicherungSicher,
  lokalesDatumAusZeitstempelDe,
  lokalesDatumDe,
  speichereAufgabe,
  speichereFachrahmen,
  uebernehmeImportPaket,
  UNTIS_GPU002_SPALTEN,
  wendeAusfallAenderungenAn,
} from "./index.ts";

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

function saltFingerabdruck(salt: string): string {
  return crypto
    .createHash("sha256")
    .update(`fachwerk-bf-salt-fp-v1:${salt.trim()}`, "utf-8")
    .digest("hex")
    .slice(0, 16);
}

function hmacBloom(klassenId: number, fachId: number, sids: number[], salt: string): string {
  const bytes = new Uint8Array(16);
  const key = Buffer.from(salt.trim(), "utf-8");
  for (const sid of sids) {
    const mac = crypto
      .createHmac("sha256", key)
      .update(`fachwerk-tg-v1|${klassenId}|${fachId}|${sid}`, "utf-8")
      .digest();
    for (let k = 0; k < 4; k++) {
      const bit = mac[k]! & 0x7f;
      bytes[bit >> 3]! |= 1 << (bit & 7);
    }
  }
  return Buffer.from(bytes).toString("hex");
}

function baueHmacSvwsPaket(opts: {
  planId: string;
  giltAb: string;
  giltBis: string;
  salt: string;
  bf1: string;
  bf2: string;
  lehrer1: number;
  lehrer2: number;
}): ImportPaketV1 {
  const jeLehrer: Record<string, number> = {};
  jeLehrer[String(opts.lehrer1)] = (jeLehrer[String(opts.lehrer1)] ?? 0) + 400;
  jeLehrer[String(opts.lehrer2)] = (jeLehrer[String(opts.lehrer2)] ?? 0) + 400;
  const basis = {
    format: "fachwerk-import.v1" as const,
    erzeugt_am: "2026-10-15T10:00:00.000Z",
    extraktor_version: "0.1.0",
    schule: {
      schulnummer: "999100",
      schulform: "GY",
      bezeichnung: "Muster-Gymnasium Integration",
      svws_revision: 70,
      is_tainted: false,
    },
    abschnitt: {
      svws_abschnitt_id: 21,
      schuljahr: opts.planId.slice(0, 7),
      halbjahr: opts.planId,
      gilt_ab: opts.giltAb,
      gilt_bis: opts.giltBis,
    },
    profil: "klassisch" as const,
    teilgruppen_bf_version: "hmac-v1" as const,
    teilgruppen_bf_salt_fingerprint: saltFingerabdruck(opts.salt),
    faecher: [
      {
        svws_id: 30,
        fach_krz: "F6",
        statistik_krz: "F6",
        bezeichnung: "Französisch ab Jg. 6",
        faechergruppe: "I",
        sichtbar: true,
      },
    ],
    personen: [
      {
        svws_id: 901,
        gu_id: "gu-901",
        kuerzel: "TGA",
        name: "TestAlpha",
        vorname: "Alex",
        person_typ: "LEHRKRAFT" as const,
        amt: "StR",
        status: "Lebenszeit",
        eintritt_schule: "2015-08-01",
        abgang_vollzogen: null,
        abgang_grund: null,
        sichtbar: true,
      },
      {
        svws_id: 902,
        gu_id: "gu-902",
        kuerzel: "TGB",
        name: "TestBeta",
        vorname: "Bettina",
        person_typ: "LEHRKRAFT" as const,
        amt: "StR",
        status: "Lebenszeit",
        eintritt_schule: "2016-08-01",
        abgang_vollzogen: null,
        abgang_grund: null,
        sichtbar: true,
      },
    ],
    kapazitaeten: [901, 902].map((id) => ({
      svws_lehrer_id: id,
      einheit: "Unterrichtsstunden" as const,
      umfang_ch: 2550,
      ermaessigung_ch: 0,
      abwesenheit_ch: 0,
      mehrleistung_ch: 0,
      einsatzstatus: "nur hier tätig" as const,
      stammschul_nr: "999100",
      rechtsverhaeltnis: "L",
      beschaeftigungsart: "V",
      svws_pflicht_soll_ch: 2550,
    })),
    qualifikationen: [
      {
        svws_lehrer_id: 901,
        katalog_id: 30,
        fach_krz: "F",
        bezeichnung: "Französisch",
        art: "Lehrbefähigung" as const,
        stufe: "Sek I" as const,
      },
      {
        svws_lehrer_id: 902,
        katalog_id: 30,
        fach_krz: "F",
        bezeichnung: "Französisch",
        art: "Lehrbefähigung" as const,
        stufe: "Sek I" as const,
      },
    ],
    jahrgaenge: [
      {
        jahrgang: "07",
        sek_stufe: "Sek I" as const,
        schuelerzahl: 28,
        zuege: 1,
        klassen: [{ svws_klasse_id: 401, klassen_kuerzel: "07a", vklasse_kuerzel: "06a" }],
      },
    ],
    klassenleitungen: [],
    lerngruppen: [
      {
        svws_key: "KV_401_30_PUK_TG_1",
        fach_statistik_krz: "F6",
        fach_krz: "F6",
        stufe: "Sek I" as const,
        jahrgang: "07",
        bezeichnung: "07a (TG 1)",
        kursart: "Klassenverband",
        wochenstunden_ch: 400,
        schuelerzahl: 14,
        gilt_in: "beide" as const,
        kooperation: "nein" as const,
        schiene: null,
        svws_kurzbez: null,
        klassen_kuerzel: "07a",
        teilgruppen_bf: opts.bf1,
        zuteilungen: [
          { svws_lehrer_id: opts.lehrer1, wochenstunden_ch: 400, deputat_stunden_ch: 400, doppelbesetzung: false },
        ],
      },
      {
        svws_key: "KV_401_30_PUK_TG_2",
        fach_statistik_krz: "F6",
        fach_krz: "F6",
        stufe: "Sek I" as const,
        jahrgang: "07",
        bezeichnung: "07a (TG 2)",
        kursart: "Klassenverband",
        wochenstunden_ch: 400,
        schuelerzahl: 14,
        gilt_in: "beide" as const,
        kooperation: "nein" as const,
        schiene: null,
        svws_kurzbez: null,
        klassen_kuerzel: "07a",
        teilgruppen_bf: opts.bf2,
        zuteilungen: [
          { svws_lehrer_id: opts.lehrer2, wochenstunden_ch: 400, deputat_stunden_ch: 400, doppelbesetzung: false },
        ],
      },
    ],
    anrechnungen: [
      {
        svws_lehrer_id: 901,
        anrechnungsgrund_krz: "940",
        bezeichnung: "Ausbildungsbeauftragung (Alt-Topf)",
        stunden_ch: 200,
        topf_vorschlag: "zweckgebundene Zuweisung" as const,
      },
    ],
    funktionen: [],
    summenprobe_quelle: {
      unterricht_deputat_gesamt_ch: 800,
      anrechnung_gesamt_ohne_945_ch: 200,
      je_lehrer_unterricht_ch: jeLehrer,
      je_lehrer_anrechnung_ch: { "901": 200 },
    },
    warnungen: [],
  };
  const sha = crypto.createHash("sha256").update(JSON.stringify(basis), "utf-8").digest("hex");
  return ImportPaketV1Schema.parse({ ...basis, paket_sha256: sha });
}

describe("Gesamtstand-Integration (PR #8 bis #17 auf derselben Datenbank)", () => {
  it("verbindet Migration v6->v8, v_einsatz_unterricht, HMAC-Salt-Import, UV-Versionierung, Ausfall-Ringtausch, GPU002-Export und H2/D1/D2-Betrieb fehlerfrei", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-gesamtstand-v8-"));
    const dbPath = path.join(tmpDir, "kern.sqlite");
    const backupDir = path.join(tmpDir, "backups");
    fs.mkdirSync(backupDir, { recursive: true });

    try {
      // 1. Bestands-Datenbank auf Schema v6 mit veralteter View, Altschreibweise 'zweckgebundene Zuweisung'
      //    und doppelter SVWS-Zuordnung aufsetzen
      const legacy = new Database(dbPath);
      try {
        legacy.pragma("foreign_keys = ON");
        for (const mig of SCHEMA_MIGRATIONS.filter((m) => m.version <= 6)) {
          if (mig.run) mig.run(legacy);
          else if (mig.sql) legacy.exec(mig.sql);
        }
        legacy.exec(`
          DROP VIEW IF EXISTS "v_einsatz_unterricht";
          CREATE VIEW "v_einsatz_unterricht" AS
          SELECT l.plan_id, z.person_id, l.aufgabe_id,
                 SUM(CASE WHEN z.doppelbesetzung = 0 THEN z.deputat_stunden_ch ELSE 0 END) AS unterrichtsstunden_ch,
                 SUM(CASE WHEN z.doppelbesetzung = 1 THEN z.deputat_stunden_ch ELSE 0 END) AS doppelbesetzung_ch
          FROM lerngruppe l JOIN zuteilung z ON z.lerngruppe_id = l.lerngruppe_id
          GROUP BY z.person_id, l.aufgabe_id, l.plan_id;

          INSERT INTO planstand (plan_id, halbjahr, gilt_ab, gilt_bis, art, bezeichnung, erfasst_quelle, stand)
            VALUES ('2025/26-1', '2025/26-1', '2025-08-01', '2026-01-31', 'abgeschlossen', 'Altstand', 'Test', '2025-08-01');
          INSERT INTO person (person_id, kuerzel, name, vorname, erfasst_quelle, stand) VALUES
            ('P_ALT_1', 'AL1', 'AltEins', 'A', 'Test', '2025-08-01'),
            ('P_ALT_2', 'AL2', 'AltZwei', 'B', 'Test', '2025-08-01');
          INSERT INTO person_extern (person_id, quelle, extern_id, gu_id, oidc_sub) VALUES
            ('P_ALT_1', 'SVWS', '555', 'gu-alt-1', NULL),
            ('P_ALT_2', 'SVWS', '555', 'gu-alt-2', NULL);
          INSERT INTO aufgabe (aufgabe_id, bezeichnung, art, erfasst_quelle, stand)
            VALUES ('A_ALT_Z', 'Ausbildung Alt', 'Beauftragung mit Rechtspflicht', 'Test', '2025-08-01');
          INSERT INTO bedarf (aufgabe_id, plan_id, soll_stunden_ch, anrechnung_vorgesehen_ch, anrechnung_aus, herkunft, sicherheit, zeilenart, erfasst_quelle, stand)
            VALUES ('A_ALT_Z', '2025/26-1', 0, 200, 'zweckgebundene Zuweisung', 'Rechtspflicht', 'feststehend', 'importiert', 'Test', '2025-08-01');
          INSERT INTO einsatz (einsatz_id, person_id, aufgabe_id, plan_id, anrechnungsstunden_ch, anrechnung_aus, rolle, detail, zeilenart, erfasst_quelle, stand)
            VALUES ('E_ALT_Z', 'P_ALT_1', 'A_ALT_Z', '2025/26-1', 200, 'zweckgebundene Zuweisung', 'Leitung', '', 'importiert', 'Test', '2025-08-01');
        `);
        legacy.pragma("user_version = 6");
      } finally {
        legacy.close();
      }

      // Öffnen migriert atomar auf Schema v8, erneuert v_einsatz_unterricht und setzt Prüf-Trigger + partielle Unique-Indizes
      const conn = openFachwerkDb(dbPath);
      try {
        expect(getSchemaVersion(conn.sqlite)).toBe(CURRENT_SCHEMA_VERSION);
        expect(CURRENT_SCHEMA_VERSION).toBe(8);

        const viewSql = (
          conn.sqlite
            .prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'v_einsatz_unterricht'`)
            .get() as { sql: string }
        ).sql;
        expect(viewSql).toContain("p.art = 'Planung'");
        expect(viewSql).toContain("p_partner.art = 'Planung'");

        // Altschreibweise bereinigt, neue Alt-Schreibversuche durch v8-Trigger abgewiesen
        expect(
          conn.sqlite.prepare(`SELECT anrechnung_aus FROM bedarf WHERE aufgabe_id = 'A_ALT_Z'`).pluck().get(),
        ).toBe("zweckgebunden");
        expect(
          conn.sqlite.prepare(`SELECT anrechnung_aus FROM einsatz WHERE einsatz_id = 'E_ALT_Z'`).pluck().get(),
        ).toBe("zweckgebunden");
        expect(() =>
          conn.sqlite.exec(
            `UPDATE einsatz SET anrechnung_aus = 'zweckgebundene Zuweisung' WHERE einsatz_id = 'E_ALT_Z'`,
          ),
        ).toThrow(/anrechnung_aus/);

        // Doppelte SVWS-Zuordnung bereinigt und über partiellen Unique-Index geschützt
        expect(
          conn.sqlite
            .prepare(`SELECT person_id FROM person_extern WHERE quelle = 'SVWS' AND extern_id = '555'`)
            .pluck()
            .all(),
        ).toEqual(["P_ALT_1"]);
        expect(() =>
          conn.sqlite.exec(
            `INSERT INTO person_extern (person_id, quelle, extern_id) VALUES ('P_ALT_2', 'SVWS', '555')`,
          ),
        ).toThrow(/UNIQUE/);

        // 2. Vollständige 78-Personen-Musterschule in die migrierte v8-Datenbank laden
        importiereMusterschuleJson(conn, musterschuleRaw);
        const abzugInitial = ladePlanAbzugAusDb(conn.db);
        expect(abzugInitial.personen.length).toBeGreaterThanOrEqual(80);
        expect(Object.isFrozen(abzugInitial.personen)).toBe(true);

        // 3. HMAC-SHA256-Salt-Import (Z3) auf derselben DB inkl. Topf-Normalisierung & Salt-Wechsel-Warnung
        const salt1 = "IntegrationSchulSalt-2026-Alpha!";
        const salt2 = "IntegrationSchulSalt-2026-Bravo!";
        const gruppeA = [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008];
        const gruppeB = [2001, 2002, 2003, 2004, 2005, 2006, 2007, 2008];

        const pkt1 = baueHmacSvwsPaket({
          planId: "2025/26-2",
          giltAb: "2026-02-01",
          giltBis: "2026-07-31",
          salt: salt1,
          bf1: hmacBloom(401, 30, gruppeA, salt1),
          bf2: hmacBloom(401, 30, gruppeB, salt1),
          lehrer1: 901,
          lehrer2: 902,
        });
        uebernehmeImportPaket(conn, pkt1, { backupDir, uebungsdaten: true });

        // Normalisierung der Altschreibweise 'zweckgebundene Zuweisung' aus SVWS-Paket am Eingang
        const impAnrTopf = conn.sqlite
          .prepare(`SELECT anrechnung_aus FROM einsatz WHERE plan_id = '2025/26-2' AND anrechnungsstunden_ch = 200`)
          .pluck()
          .get();
        expect(impAnrTopf).toBe("zweckgebunden");

        // Gespeicherter hmac-v1 Bloom-Filter mit 16-Hex-Fingerabdruck
        const gespeicherteLgs = conn.sqlite
          .prepare(`SELECT lerngruppe_id, svws_lerngruppe_id FROM lerngruppe WHERE plan_id = '2025/26-2' ORDER BY lerngruppe_id`)
          .all() as Array<{ lerngruppe_id: string; svws_lerngruppe_id: string | null }>;
        expect(gespeicherteLgs).toHaveLength(2);
        expect(gespeicherteLgs.every((r) => r.svws_lerngruppe_id?.includes(`|BF1:${saltFingerabdruck(salt1)}:`))).toBe(
          true,
        );

        // Folgepaket mit geänderter Salt-Basis meldet TEILGRUPPEN_SALT_GEWECHSELT
        const pktAndererSalt = baueHmacSvwsPaket({
          planId: "2025/26-2",
          giltAb: "2026-02-01",
          giltBis: "2026-07-31",
          salt: salt2,
          bf1: hmacBloom(401, 30, gruppeA, salt2),
          bf2: hmacBloom(401, 30, gruppeB, salt2),
          lehrer1: 901,
          lehrer2: 902,
        });
        const pruefSaltWechsel = erstelleImportPruefliste(conn.db, pktAndererSalt);
        expect(pruefSaltWechsel.zur_kenntnis.some((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT")).toBe(true);

        // 4. UV-Jahrespaar, Fachrahmen-Versionierung (HTTP 409), Lazy-Loading UV-/GVP-Fassungen & gemischtes Paar
        const plan27 = ladePlanAbzugAusDb(conn.db).planstaende.find((p) => p.plan_id === "2027/28-1")!;
        const startVersion = plan27.version ?? 1;
        const frSave = speichereFachrahmen(conn, {
          plan_id: "2027/28-1",
          person_id: "P_001",
          fach_id: "F_CH",
          stufe: "alle",
          stunden_soll_ch: 1200,
          toleranz_ch: 100,
          benutzer_kennung: "sl@integration.test",
          erwartete_version: startVersion,
        });
        expect(frSave.version).toBe(startVersion + 1);

        // Veraltete erwartete_version liefert Fachfehler 409
        let konfliktErr: unknown = null;
        try {
          entferneFachrahmen(conn, {
            plan_id: "2027/28-1",
            person_id: "P_001",
            fach_id: "F_CH",
            stufe: "alle",
            benutzer_kennung: "sl@integration.test",
            erwartete_version: startVersion,
          });
        } catch (err) {
          konfliktErr = err;
        }
        expect(konfliktErr).toBeInstanceOf(Fachfehler);
        expect((konfliktErr as Fachfehler).status).toBe(409);

        // Aktuelle erwartete_version entfernt den Fachrahmen sauber
        const frDel = entferneFachrahmen(conn, {
          plan_id: "2027/28-1",
          person_id: "P_001",
          fach_id: "F_CH",
          stufe: "alle",
          benutzer_kennung: "sl@integration.test",
          erwartete_version: frSave.version,
        });
        expect(frDel.version).toBe(frSave.version + 1);

        // UV-Fassung + Lazy-Loading-Prüfung (abzug_json im Cache null, Zählungen aus SQLite, Diff über { conn })
        const uvFass = erstelleUvFassung(conn, {
          plan_id: "2027/28-1",
          bezeichnung: "Integrationsfassung 1",
          benutzer_kennung: "sl@integration.test",
          backup_dir: backupDir,
        });
        const abzugNachUv = ladePlanAbzugAusDb(conn.db);
        const uvRec = (abzugNachUv.uv_fassungen ?? []).find((f) => f.fassung_id === uvFass.fassung_id);
        expect(uvRec?.abzug_json).toBeNull();
        expect(uvRec?.lerngruppen_anzahl).toBeGreaterThan(0);
        const uvWs = berechneUvWorkspace(abzugNachUv, "2027/28-1", "2027-04-01");
        expect(uvWs?.fassungen.find((f) => f.fassung_id === uvFass.fassung_id)?.lerngruppen_anzahl).toBe(
          uvRec?.lerngruppen_anzahl,
        );
        const uvDiff = berechneUvFassungsDiff(abzugNachUv, "2027/28-1", uvFass.fassung_id, undefined, { conn });
        expect(uvDiff.fassung_id).toBe(uvFass.fassung_id);

        // Zwei GVP-Fassungen mit echter Zwischenänderung + Nachweis des Lazy-Loadings über diff_zur_vorfassung
        erstelleGvpFassung(conn, abzugNachUv, {
          plan_id: "2027/28-1",
          versionsnummer: "2027/28-v1",
          bemerkung: "Erster Integrationsstand",
          benutzer_kennung: "sl@integration.test",
          backupDir,
        });
        const diffAufgabeName = "Integrations-Sonderaufgabe Diff-Prüfung";
        speichereAufgabe(conn, {
          plan_id: "2027/28-1",
          bezeichnung: diffAufgabeName,
          art: "organisatorische Sonderaufgabe",
          funktionsart: "dauerhaft übertragen",
          gvp_bereich: "2 Schulspezifische Schwerpunkte",
          gvp_sortierung: null,
          aufgabenbeschreibung: "Prüfaufgabe für GVP-Vorfassungs-Diff",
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
          benutzer_kennung: "sl@integration.test",
        });
        erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), {
          plan_id: "2027/28-1",
          versionsnummer: "2027/28-v2",
          bemerkung: "Zweiter Integrationsstand",
          benutzer_kennung: "sl@integration.test",
          backupDir,
        });
        const abzugNachGvp = ladePlanAbzugAusDb(conn.db);
        expect((abzugNachGvp.gvp_fassungen ?? []).every((f) => f.abzug_json === null)).toBe(true);
        const gvpWs = berechneAufgabenGvpWorkspace(abzugNachGvp, "2027/28-1", "2027-04-01", { conn });
        expect(gvpWs?.fassungen.length).toBeGreaterThanOrEqual(2);
        const gvpV2 = gvpWs!.fassungen.find((f) => f.versionsnummer === "2027/28-v2")!;
        expect(gvpV2.diff_zur_vorfassung.length).toBeGreaterThan(0);
        expect(gvpV2.diff_zur_vorfassung.some((d) => d.art === "neu" && d.bezeichnung === diffAufgabeName)).toBe(true);
        // Gegenprobe: ohne { conn } stehen die lazy gespeicherten Abzüge nicht im Cache-Objekt
        const gvpWsOhneConn = berechneAufgabenGvpWorkspace(abzugNachGvp, "2027/28-1", "2027-04-01");
        expect(gvpWsOhneConn!.fassungen.find((f) => f.versionsnummer === "2027/28-v2")!.diff_zur_vorfassung).toEqual(
          [],
        );

        // Gemischtes Jahrespaar (HJ1 gültig + HJ2 Planung): v_einsatz_unterricht zählt HJ1-Lerngruppe NICHT in HJ2 doppelt
        const q = { erfasst_quelle: "Test", stand: "2028-08-15" };
        conn.db
          .insert(planstand)
          .values([
            {
              plan_id: "2028/29-1",
              halbjahr: "2028/29-1",
              gilt_ab: "2028-08-01",
              gilt_bis: "2029-01-31",
              art: "gültig",
              partner_plan_id: null,
              bezeichnung: "Gemischt HJ1",
              ...q,
            },
            {
              plan_id: "2028/29-2",
              halbjahr: "2028/29-2",
              gilt_ab: "2029-02-01",
              gilt_bis: "2029-07-31",
              art: "Planung",
              partner_plan_id: "2028/29-1",
              bezeichnung: "Gemischt HJ2",
              ...q,
            },
          ])
          .run();
        conn.sqlite.prepare(`UPDATE planstand SET partner_plan_id = '2028/29-2' WHERE plan_id = '2028/29-1'`).run();
        conn.db
          .insert(fach)
          .values({ fach_id: "F_GEM", kuerzel: "GEM", bezeichnung: "Gemischtfach", ...q })
          .run();
        conn.db
          .insert(aufgabe)
          .values({
            aufgabe_id: "A_GEM",
            bezeichnung: "Gemischtfach Sek I",
            art: "Unterricht",
            fach_id: "F_GEM",
            stufe: "Sek I",
            ...q,
          })
          .run();
        conn.db
          .insert(person)
          .values({ person_id: "P_GEM", kuerzel: "GEM1", name: "Gemischt", vorname: "G", ...q })
          .run();
        conn.db
          .insert(lerngruppe)
          .values([
            {
              lerngruppe_id: "LG_GEM_1",
              plan_id: "2028/29-1",
              aufgabe_id: "A_GEM",
              jahrgang: "5",
              bezeichnung: "5g",
              kursart: "Klassenverband",
              wochenstunden_ch: 300,
              gilt_in: "beide",
              ...q,
            },
            {
              lerngruppe_id: "LG_GEM_2",
              plan_id: "2028/29-2",
              aufgabe_id: "A_GEM",
              jahrgang: "5",
              bezeichnung: "5g",
              kursart: "Klassenverband",
              wochenstunden_ch: 300,
              gilt_in: "beide",
              ...q,
            },
          ])
          .run();
        conn.db
          .insert(zuteilung)
          .values([
            {
              lerngruppe_id: "LG_GEM_1",
              person_id: "P_GEM",
              ebene: "Entscheidung der Schulleitung",
              gilt_ab: "2028-08-01",
              gilt_bis: "2029-07-31",
              wochenstunden_ch: 300,
              deputat_stunden_ch: 300,
              ...q,
            },
            {
              lerngruppe_id: "LG_GEM_2",
              person_id: "P_GEM",
              ebene: "Entscheidung der Schulleitung",
              gilt_ab: "2029-02-01",
              gilt_bis: "2029-07-31",
              wochenstunden_ch: 300,
              deputat_stunden_ch: 300,
              ...q,
            },
          ])
          .run();
        const gemViewRows = conn.sqlite
          .prepare(`SELECT unterrichtsstunden_ch FROM v_einsatz_unterricht WHERE plan_id = '2028/29-2' AND person_id = 'P_GEM'`)
          .pluck()
          .all();
        expect(gemViewRows).toEqual([300]);

        // 5. Ausfall-Ringtausch auf 2027/28-1 + atomare Anlage als Delta-Variante
        const abzugVorAusfall = ladePlanAbzugAusDb(conn.db);
        const ausfallParams = {
          plan_id: "2027/28-1",
          person_id: "P_002",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
        };
        const ausfallErgebnis = berechneAusfall(abzugVorAusfall, ausfallParams);
        expect(ausfallErgebnis.moeglichkeiten.length).toBeGreaterThan(0);
        const ersteOption = ausfallErgebnis.moeglichkeiten[0]!;
        const auswahl = ersteOption.wechsel.map((w) => ({
          lerngruppe_id: w.lerngruppe_id,
          person_id: w.nach_person_id,
        }));
        const folgen = berechneAusfallFolgen(abzugVorAusfall, ausfallParams, auswahl);
        expect(folgen.aenderungen.length).toBeGreaterThan(0);

        const basisVer = abzugVorAusfall.planstaende.find((p) => p.plan_id === "2027/28-1")!.version ?? 1;
        const ausfallVariante = erstelleDeltaVarianteMitAenderungen(conn, {
          basis_plan_id: "2027/28-1",
          bezeichnung: "Integration Ausfall-Ringtausch",
          benutzer_kennung: "sl@integration.test",
          erwartete_basis_version: basisVer,
          ermittleAenderungen: (aktAbzug) => berechneAusfallFolgen(aktAbzug, ausfallParams, auswahl).aenderungen,
        });
        expect(ausfallVariante.anzahl_aenderungen).toBeGreaterThan(0);

        // 6. Untis GPU002.txt-Export auf Hauptplan UND auf der Ausfall-Variante (46 Spalten, keine Kl.-2/3-Lecks)
        const sentinelWunsch = "GEHEIMER_WUNSCH_SENTINEL_KL2_2027";
        const sentinelVereinbarung = "VERTRAULICHE_VEREINBARUNG_SENTINEL_KL3_2027";
        conn.db
          .insert(wunsch)
          .values({
            wunsch_id: "W_INT_SENTINEL",
            person_id: "P_002",
            fach_id: "F_CH",
            richtung: "übernehmen",
            text_inhalt: sentinelWunsch,
            erfasst_am: "2027-04-01",
            verfaellt_am: "2028-04-01",
            sichtbar_fuer: "nur Schulleitung",
            erfasst_quelle: "Selbstauskunft",
            stand: "2027-04-01",
          })
          .run();
        conn.db
          .insert(vereinbarung)
          .values({
            vereinbarung_id: "V_INT_SENTINEL",
            person_id: "P_002",
            aufgabe_id: "A_U_CH_S1",
            ziel: sentinelVereinbarung,
            unterstuetzung: "Fortbildung",
            status: "offen",
            gespraech_am: "2027-04-01",
            von_beiden_bestaetigt: false,
            erfasst_quelle: "Schulleitung",
            stand: "2027-04-01",
          })
          .run();

        const abzugNachAusfall = ladePlanAbzugAusDb(conn.db);
        const gpuHaupt = erzeugeUntisGpu002Export(abzugNachAusfall, "2027/28-1");
        expect(gpuHaupt.zeilenAnzahl).toBeGreaterThan(50);
        const zeilenHaupt = gpuHaupt.csvText.trim().split("\r\n");
        expect(zeilenHaupt.length).toBe(gpuHaupt.zeilenAnzahl);
        for (const z of zeilenHaupt) {
          expect(z.split(";")).toHaveLength(UNTIS_GPU002_SPALTEN.length);
        }

        const varianteZuts = wendeAusfallAenderungenAn(abzugNachAusfall, folgen.aenderungen);
        const gpuVariante = erzeugeUntisGpu002Export(abzugNachAusfall, "2027/28-1", {
          zuteilungenOverride: varianteZuts,
        });
        expect(gpuVariante.zeilenAnzahl).toBeGreaterThan(50);
        expect(gpuVariante.csvText).not.toBe(gpuHaupt.csvText);
        // Keine echten Wunsch-/Vereinbarungsinhalte (Schutzklasse 2/3) und keine Sentinel-Marker im GPU002-Export
        const kl23Texte = [
          ...conn.db
            .select({ text: wunsch.text_inhalt })
            .from(wunsch)
            .all()
            .map((w) => w.text)
            .filter((t): t is string => Boolean(t?.trim())),
          ...conn.db
            .select({ text: vereinbarung.ziel })
            .from(vereinbarung)
            .all()
            .map((v) => v.text)
            .filter((t): t is string => Boolean(t?.trim())),
        ];
        expect(kl23Texte.length).toBeGreaterThanOrEqual(10);
        expect(kl23Texte).toContain(sentinelWunsch);
        expect(kl23Texte).toContain(sentinelVereinbarung);
        for (const sensibelKl23 of kl23Texte) {
          expect(gpuHaupt.csvText).not.toContain(sensibelKl23);
          expect(gpuVariante.csvText).not.toContain(sensibelKl23);
        }

        // 7. Sicherungs-Löschkonzept (serialisiert, Mindestschutz 3) & klartextfreier D1/D2-Statusbericht
        const extra1 = path.join(backupDir, "sicherung-2026-10-01.sqlite");
        const extra2 = path.join(backupDir, "sicherung-2026-10-02.sqlite");
        createVerifiedBackup(conn.sqlite, extra1);
        createVerifiedBackup(conn.sqlite, extra2);
        const altDatum = new Date(Date.now() - 45 * 86_400_000);
        fs.utimesSync(extra1, altDatum, altDatum);
        fs.utimesSync(extra2, altDatum, altDatum);

        const alleBackups = leseSicherungsDateien(backupDir, { conn });
        expect(alleBackups.length).toBeGreaterThanOrEqual(5);
        const bewertungVorher = bewerteSicherungsAufbewahrung(alleBackups, { aufbewahrungTage: 30, mindestBehalten: 3 });
        expect(bewertungVorher.abgelaufenAnzahl).toBeGreaterThanOrEqual(2);
        expect(bewertungVorher.geschuetzteNamen).toHaveLength(3);

        // Löschen einer geschützten (neuesten) Sicherung wird mit 409 abgewiesen
        let schutzErr: unknown = null;
        try {
          loescheSicherungSicher(backupDir, bewertungVorher.geschuetzteNamen[0]!, {
            conn,
            aufbewahrungTage: 30,
            mindestBehalten: 3,
            benutzer_kennung: "sl@integration.test",
          });
        } catch (err) {
          schutzErr = err;
        }
        expect(schutzErr).toBeInstanceOf(Fachfehler);
        expect((schutzErr as Fachfehler).status).toBe(409);

        // Serialisierte Bereinigung entfernt abgelaufene Sicherungen und protokolliert sie
        const bereinigt = bereinigeAbgelaufeneSicherungen(backupDir, {
          conn,
          aufbewahrungTage: 30,
          mindestBehalten: 3,
          benutzer_kennung: "sl@integration.test",
        });
        expect(bereinigt.geloescht).toEqual(expect.arrayContaining(["sicherung-2026-10-01.sqlite", "sicherung-2026-10-02.sqlite"]));
        expect(bereinigt.verbleibend).toBeGreaterThanOrEqual(3);

        const protokollEintrag = conn.sqlite
          .prepare(`SELECT aktion FROM aenderungsprotokoll WHERE tabelle = 'backup' AND aktion = 'sicherungen_bereinigt'`)
          .get();
        expect(protokollEintrag).toBeDefined();

        // D1/D2-Statusbericht über dieselbe Datenbank: exakte Zählungen & 100 % klartextfrei
        const bericht = erstelleD1D2Statusbericht(conn, {
          backupDir,
          aufbewahrungTage: 30,
          twoFactorRequired: true,
        });
        expect(bericht.d1_verwaltungsdaten.zaehlungen.uv_fassungen).toBeGreaterThanOrEqual(1);
        expect(bericht.d1_verwaltungsdaten.zaehlungen.gvp_fassungen).toBeGreaterThanOrEqual(2);
        expect(bericht.d1_verwaltungsdaten.zaehlungen.planstaende.variante).toBeGreaterThanOrEqual(2);
        expect(bericht.speicherbegrenzung.abgelaufen_anzahl).toBe(0);
        expect(bericht.speicherbegrenzung.sicherungen_anzahl).toBe(bereinigt.verbleibend);

        const berichtJson = JSON.stringify(bericht);
        for (const sensibel of ["Hoffmann", "Demir", "TestAlpha", "TestBeta", "HOF", "DEM", salt1, salt2, "sl@integration.test"]) {
          expect(berichtJson).not.toContain(sensibel);
        }
      } finally {
        conn.sqlite.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("liefert zeitzonenunabhängige deutsche Kalenderdaten (lokalesDatumDe / lokalesDatumAusZeitstempelDe) und erneuert v_einsatz_unterricht auf v8 idempotent", () => {
    // 23:30 UTC am 17.12.2026 ist in Europe/Berlin bereits der 18.12.2026 (unabhängig von TZ=UTC / America/Los_Angeles)
    expect(lokalesDatumDe(new Date("2026-12-17T23:30:00.000Z"))).toBe("2026-12-18");
    expect(lokalesDatumAusZeitstempelDe("2026-12-17T23:30:00.000Z")).toBe("2026-12-18");
    expect(lokalesDatumAusZeitstempelDe("2026-07-31T22:15:00.000Z")).toBe("2026-08-01");
    expect(lokalesDatumAusZeitstempelDe("2026-08-01")).toBe("2026-08-01");

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-v8-idempotent-"));
    const dbPath = path.join(tmpDir, "kern.sqlite");
    try {
      const first = openFachwerkDb(dbPath);
      try {
        expect(getSchemaVersion(first.sqlite)).toBe(8);
        first.sqlite.exec(`DROP VIEW "v_einsatz_unterricht"; CREATE VIEW "v_einsatz_unterricht" AS SELECT 1 AS x;`);
      } finally {
        first.sqlite.close();
      }
      const second = openFachwerkDb(dbPath);
      try {
        expect(getSchemaVersion(second.sqlite)).toBe(8);
        const viewSql = (
          second.sqlite
            .prepare(`SELECT sql FROM sqlite_master WHERE type = 'view' AND name = 'v_einsatz_unterricht'`)
            .get() as { sql: string }
        ).sql;
        expect(viewSql).toContain("p_partner.art = 'Planung'");
        const triggerCount = second.sqlite
          .prepare(`SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name GLOB 'trg_pruefe_*'`)
          .pluck()
          .get() as number;
        expect(triggerCount).toBeGreaterThan(0);
      } finally {
        second.sqlite.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("v_einsatz_unterricht trennt Haupt- und Doppelbesetzung je Ebene analog ermittleWirksameZuteilungen", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const q = { erfasst_quelle: "Test", stand: "2027-08-01" };
      conn.db
        .insert(planstand)
        .values({
          plan_id: "2027/28-1",
          halbjahr: "2027/28-1",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          art: "Planung",
          partner_plan_id: null,
          bezeichnung: "Testplan Doppelbesetzung",
          ...q,
        })
        .run();
      conn.db
        .insert(fach)
        .values({ fach_id: "F_DB", kuerzel: "DB", bezeichnung: "Testfach", ...q })
        .run();
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: "A_DB",
          bezeichnung: "Testfach Sek I",
          art: "Unterricht",
          fach_id: "F_DB",
          stufe: "Sek I",
          ...q,
        })
        .run();
      conn.db
        .insert(person)
        .values([
          { person_id: "P_HAUPT", kuerzel: "HPT", name: "Hauptkraft", vorname: "H", ...q },
          { person_id: "P_DOPPEL", kuerzel: "DPL", name: "Doppelkraft", vorname: "D", ...q },
        ])
        .run();
      conn.db
        .insert(lerngruppe)
        .values({
          lerngruppe_id: "LG_DB_1",
          plan_id: "2027/28-1",
          aufgabe_id: "A_DB",
          jahrgang: "5",
          bezeichnung: "5a",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          gilt_in: "beide",
          ...q,
        })
        .run();
      // Hauptbesetzung (doppelbesetzung = false) auf Ebene Vorbelegung, Doppelbesetzung auf höherer Ebene Entscheidung
      conn.db
        .insert(zuteilung)
        .values([
          {
            lerngruppe_id: "LG_DB_1",
            person_id: "P_HAUPT",
            ebene: "Vorbelegung der Schulleitung",
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            doppelbesetzung: false,
            ...q,
          },
          {
            lerngruppe_id: "LG_DB_1",
            person_id: "P_DOPPEL",
            ebene: "Entscheidung der Schulleitung",
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-01-31",
            wochenstunden_ch: 200,
            deputat_stunden_ch: 200,
            doppelbesetzung: true,
            ...q,
          },
        ])
        .run();

      const viewRows = conn.sqlite
        .prepare(
          `SELECT person_id, unterrichtsstunden_ch, doppelbesetzung_ch
           FROM v_einsatz_unterricht
           WHERE plan_id = '2027/28-1'
           ORDER BY person_id`,
        )
        .all() as Array<{ person_id: string; unterrichtsstunden_ch: number; doppelbesetzung_ch: number }>;

      expect(viewRows).toEqual([
        { person_id: "P_DOPPEL", unterrichtsstunden_ch: 0, doppelbesetzung_ch: 200 },
        { person_id: "P_HAUPT", unterrichtsstunden_ch: 400, doppelbesetzung_ch: 0 },
      ]);

      // Parität zu ermittleWirksameZuteilungen
      const wirksam = ermittleWirksameZuteilungen(ladePlanAbzugAusDb(conn.db), "2027/28-1");
      expect(
        wirksam
          .map((w) => ({
            person_id: w.zuteilung.person_id,
            unterrichtsstunden_ch: w.zuteilung.doppelbesetzung ? 0 : w.zuteilung.deputat_stunden_ch,
            doppelbesetzung_ch: w.zuteilung.doppelbesetzung ? w.zuteilung.deputat_stunden_ch : 0,
          }))
          .sort((a, b) => a.person_id.localeCompare(b.person_id)),
      ).toEqual(viewRows);
    } finally {
      conn.sqlite.close();
    }
  });
});
