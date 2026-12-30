import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, toCentihours } from "@fachwerk/schema";
import {
  berechneFachbilanz,
  berechneKollegiumListe,
  erstelleImportPruefliste,
  ladePlanAbzugAusDb,
  uebernehmeImportPaket,
} from "@fachwerk/fach";
import { diagnoseAusDateiNode, extrahiereAusDateiNode } from "./adapters/node-sqlite.ts";
import { extrahiereAusBytesWasm } from "./adapters/wasm-sqlite.ts";
import { mapAnrechnungTopf, stufenAusLehramt } from "./asd.ts";
import { extractSqliteFromZipSafe } from "./zip-safe.ts";

function buildSyntheticSvwsSqlite(dbPath: string): void {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE Schema_Status (Revision INTEGER, IsTainted INTEGER);
    INSERT INTO Schema_Status VALUES (70, 0);

    CREATE TABLE Credentials (ID INTEGER PRIMARY KEY, Benutzername TEXT, PasswordHash TEXT);
    INSERT INTO Credentials VALUES (1, 'admin', 'GEHEIMER_HASH_DARF_NIE_ERSCHEINEN');

    CREATE TABLE Benutzer (ID INTEGER PRIMARY KEY, Typ INTEGER, Credential_ID INTEGER);
    INSERT INTO Benutzer VALUES (1, 1, 1);

    CREATE TABLE EigeneSchule (SchulNr TEXT, SchulformKrz TEXT, Bezeichnung1 TEXT, Schuljahresabschnitts_ID INTEGER);
    INSERT INTO EigeneSchule VALUES ('999002', 'GY', 'Test-Gymnasium Synthetik', 10);

    CREATE TABLE Schuljahresabschnitte (ID INTEGER PRIMARY KEY, Jahr INTEGER, Abschnitt INTEGER);
    INSERT INTO Schuljahresabschnitte VALUES (10, 2026, 1);

    CREATE TABLE EigeneSchule_Faecher (ID INTEGER PRIMARY KEY, FachKrz TEXT, Bezeichnung TEXT, StatistikKrz TEXT, Sichtbar TEXT, Aufgabenfeld TEXT);
    INSERT INTO EigeneSchule_Faecher VALUES (1, 'CH', 'Chemie', 'CH', '+', 'III');
    INSERT INTO EigeneSchule_Faecher VALUES (2, 'M', 'Mathematik', 'M', '+', 'III');
    INSERT INTO EigeneSchule_Faecher VALUES (3, 'F6', 'Französisch ab Jg. 6', 'F6', '+', 'I');

    CREATE TABLE EigeneSchule_Jahrgaenge (ID INTEGER PRIMARY KEY, InternKrz TEXT, ASDJahrgang TEXT, SekStufe TEXT);
    INSERT INTO EigeneSchule_Jahrgaenge VALUES (1, '07', '07', 'SI');
    INSERT INTO EigeneSchule_Jahrgaenge VALUES (2, 'Q1', 'Q1', 'SII');

    CREATE TABLE K_Lehrer (ID INTEGER PRIMARY KEY, GU_ID TEXT, Kuerzel TEXT, Nachname TEXT, Vorname TEXT, PersonTyp TEXT, Amtsbezeichnung TEXT, DatumZugang TEXT, DatumAbgang TEXT, GrundAbgang TEXT, Sichtbar TEXT);
    INSERT INTO K_Lehrer VALUES (101, 'gu-101', 'HOF', 'Hoffmann', 'Alex', 'LEHRKRAFT', 'OStR', '2005-08-01', NULL, NULL, '+');
    INSERT INTO K_Lehrer VALUES (102, 'gu-102', 'DEM', 'Demir', 'Derya', 'LEHRKRAFT', 'StR', '2012-08-01', NULL, NULL, '+');
    INSERT INTO K_Lehrer VALUES (199, 'gu-199', 'ALT', 'Ausgeschieden', 'Ehemalig', 'LEHRKRAFT', 'StR', '1990-08-01', '2020-07-31', 'Ruhestand', '-');

    CREATE TABLE LehrerAbschnittsdaten (ID INTEGER PRIMARY KEY, Lehrer_ID INTEGER, Schuljahresabschnitts_ID INTEGER, Rechtsverhaeltnis TEXT, Beschaeftigungsart TEXT, Einsatzstatus TEXT, StammschulNr TEXT, PflichtstdSoll REAL);
    INSERT INTO LehrerAbschnittsdaten VALUES (201, 101, 10, 'L', 'V', '*', '999002', 25.5);
    INSERT INTO LehrerAbschnittsdaten VALUES (202, 102, 10, 'L', 'V', '*', '999002', 25.0);

    CREATE TABLE LehrerEntlastung (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, EntlastungsgrundKrz TEXT, EntlastungStd REAL);
    INSERT INTO LehrerEntlastung VALUES (1, 201, '200', 3.0); -- Altersermäßigung -> ermaessigung_ch
    INSERT INTO LehrerEntlastung VALUES (2, 202, '240', 4.5); -- Langfristige Erkrankung -> abwesenheit_ch, Schlüssel & Stunden NIE im Output!

    CREATE TABLE LehrerMehrleistung (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, MehrleistungsgrundKrz TEXT, MehrleistungStd REAL);
    INSERT INTO LehrerMehrleistung VALUES (1, 202, '150', 0.5); -- Aufrundung -> umfang_ch (25.0 + 0.5 = 25.5!)

    CREATE TABLE LehrerAnrechnung (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, AnrechnungsgrundKrz TEXT, AnrechnungStd REAL);
    INSERT INTO LehrerAnrechnung VALUES (1, 201, '910', 1.0);
    INSERT INTO LehrerAnrechnung VALUES (2, 202, '945', 2.0); -- 945 darf nicht in Anrechnungs-Summe zählen!

    CREATE TABLE LehrerPersonaldatenLehramt (ID INTEGER PRIMARY KEY, Lehrer_ID INTEGER, Lehramt_Katalog_ID INTEGER);
    INSERT INTO LehrerPersonaldatenLehramt VALUES (1, 101, 97); -- Gymnasium (Sek I + Sek II)
    INSERT INTO LehrerPersonaldatenLehramt VALUES (2, 102, 126); -- HRGe (nur Sek I!)

    CREATE TABLE LehrerPersonaldatenLehramtLehrbefaehigung (ID INTEGER PRIMARY KEY, Lehreramt_ID INTEGER, Lehrbefaehigung_Katalog_ID INTEGER, LehrbefaehigungAnerkennung_Katalog_ID INTEGER);
    INSERT INTO LehrerPersonaldatenLehramtLehrbefaehigung VALUES (1, 1, 183, 1); -- 183 = CH
    INSERT INTO LehrerPersonaldatenLehramtLehrbefaehigung VALUES (2, 2, 183, 1); -- 183 = CH
    INSERT INTO LehrerPersonaldatenLehramtLehrbefaehigung VALUES (3, 2, 190, 1); -- 190 = F -> muss F6 matchen!

    CREATE TABLE Klassen (ID INTEGER PRIMARY KEY, Schuljahresabschnitts_ID INTEGER, Klasse TEXT, Jahrgang_ID INTEGER, VKlasse TEXT);
    INSERT INTO Klassen VALUES (301, 10, '07a', 1, '06a');

    CREATE TABLE KlassenLehrer (Klassen_ID INTEGER, Lehrer_ID INTEGER, Reihenfolge INTEGER);
    INSERT INTO KlassenLehrer VALUES (301, 102, 1);

    CREATE TABLE Schueler (ID INTEGER PRIMARY KEY, Status INTEGER, Geloescht TEXT, Name TEXT);
    INSERT INTO Schueler VALUES (1, 2, '-', 'GEHEIMER_SCHUELERNAME_1');
    INSERT INTO Schueler VALUES (2, 2, '-', 'GEHEIMER_SCHUELERNAME_2');
    INSERT INTO Schueler VALUES (3, 2, '+', 'GELOESCHTER_SCHUELER_3'); -- muss rausgefiltert werden!
    INSERT INTO Schueler VALUES (4, 2, '-', 'GEHEIMER_SCHUELERNAME_4');

    CREATE TABLE SchuelerLernabschnittsdaten (ID INTEGER PRIMARY KEY, Schueler_ID INTEGER, Schuljahresabschnitts_ID INTEGER, WechselNr INTEGER, Klassen_ID INTEGER);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (401, 1, 10, 0, 301);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (402, 2, 10, 0, 301);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (403, 3, 10, 0, 301);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (404, 4, 10, 0, 301);

    CREATE TABLE SchuelerLeistungsdaten (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, Fach_ID INTEGER, KursartAllg TEXT, Kurs_ID INTEGER, Fachlehrer_ID INTEGER, Wochenstunden REAL, AbschlussJahrgang TEXT, VorherAbgeschl TEXT, SchulNr TEXT, Zusatzkraft_ID INTEGER, WochenstdZusatzkraft REAL);
    INSERT INTO SchuelerLeistungsdaten VALUES (501, 401, 1, 'PUK', NULL, 102, 2.0, NULL, '-', NULL, 101, 1.0);
    INSERT INTO SchuelerLeistungsdaten VALUES (502, 402, 1, 'PUK', NULL, 102, 2.0, NULL, '-', NULL, 101, 1.0);
    INSERT INTO SchuelerLeistungsdaten VALUES (503, 403, 1, 'PUK', NULL, 102, 2.0, NULL, '-', NULL, NULL, NULL); -- gelöschter Schüler
    INSERT INTO SchuelerLeistungsdaten VALUES (504, 404, 1, 'PUK', NULL, NULL, 2.0, NULL, '-', NULL, NULL, NULL); -- E8: Scheingruppe ohne Fachlehrkraft!
    INSERT INTO SchuelerLeistungsdaten VALUES (505, 401, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL); -- F6 Unterricht durch DEM (Lehrbef. F)!

    CREATE TABLE Kurse (ID INTEGER PRIMARY KEY, Schuljahresabschnitts_ID INTEGER, KurzBez TEXT, Jahrgang_ID INTEGER, ASDJahrgang TEXT, Fach_ID INTEGER, KursartAllg TEXT, WochenStd REAL, WochenstdKL REAL, Lehrer_ID INTEGER, Schienen TEXT, EpochU TEXT, SchulNr TEXT);
    INSERT INTO Kurse VALUES (601, 10, 'CH-LK1', 2, 'Q1', 1, 'LK', 5.0, 5.0, 101, '1', '-', NULL);

    CREATE TABLE KursLehrer (Kurs_ID INTEGER, Lehrer_ID INTEGER, Anteil REAL);
    CREATE TABLE Kurs_Schueler (Kurs_ID INTEGER, Schueler_ID INTEGER, LernabschnittWechselNr INTEGER);
    INSERT INTO Kurs_Schueler VALUES (601, 1, 0);
    INSERT INTO Kurs_Schueler VALUES (601, 2, 0);

    CREATE TABLE K_Schulfunktionen (ID INTEGER PRIMARY KEY, Bezeichnung TEXT, Sichtbar TEXT);
    INSERT INTO K_Schulfunktionen VALUES (1, 'Sammlungsleitung Chemie', '+');
    CREATE TABLE LehrerFunktionen (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, Funktion_ID INTEGER);
    INSERT INTO LehrerFunktionen VALUES (1, 201, 1);
  `);
  db.close();
}

describe("@fachwerk/svws – Lokaler Extraktor (node:sqlite & SQLite-WASM) + Durchstich", () => {
  it("erzeugt über node:sqlite, ZIP und SQLite-WASM identische Pakete ohne sensible Rohdaten", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-svws-test-"));
    try {
      const sqlitePath = path.join(tmpDir, "svws.sqlite");
      const zipPath = path.join(tmpDir, "svws.zip");
      buildSyntheticSvwsSqlite(sqlitePath);

      const rawBytes = new Uint8Array(fs.readFileSync(sqlitePath));
      const zipBytes = zipSync({ "backup/svws.sqlite": rawBytes });
      fs.writeFileSync(zipPath, zipBytes);

      const fixZeit = "2026-10-15T10:00:00.000Z";
      const pktNode = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit });
      const pktZip = await extrahiereAusDateiNode(zipPath, { erzeugtAm: fixZeit });
      const pktWasm = await extrahiereAusBytesWasm(rawBytes, { erzeugtAm: fixZeit });

      // 100 % deterministisch identisch über alle drei Wege!
      expect(pktZip.paket_sha256).toBe(pktNode.paket_sha256);
      expect(pktWasm.paket_sha256).toBe(pktNode.paket_sha256);

      // Datenschutz-Garantie (E1): weder Credentials noch Schülernamen noch Einzelgründe/Stunden (240 / 4.5) im Paket!
      const serialized = JSON.stringify(pktNode);
      expect(serialized).not.toContain("GEHEIMER_HASH");
      expect(serialized).not.toContain("GEHEIMER_SCHUELERNAME");
      expect(serialized).not.toContain("GELOESCHTER_SCHUELER");
      expect(serialized).not.toContain("EntlastungsgrundKrz");
      expect(JSON.stringify(pktNode.warnungen)).not.toContain("240");
      expect(JSON.stringify(pktNode.warnungen)).not.toContain("4.5");
      expect(pktNode.warnungen.some((w) => w.code === "MINDERLEISTUNG_PRUEFEN")).toBe(true);

      // E2: Ausgeschiedene Lehrkraft 199 (ALT) ohne Abschnittsbezug nicht exportiert!
      expect(pktNode.personen.map((p) => p.kuerzel)).toEqual(["HOF", "DEM"]);

      // E6: HRGe (126) erhält NUR Sek I, niemals Sek II!
      expect(stufenAusLehramt(126).stufen).toEqual(["Sek I"]);
      expect(stufenAusLehramt(999999).stufen).toEqual([]);
      expect(stufenAusLehramt(999999).hinweis).toBe(true);
      expect(pktNode.qualifikationen.filter((q) => q.svws_lehrer_id === 102 && q.stufe === "Sek II")).toHaveLength(0);

      // E7 & E8 & N5: Deterministischer KV-Schlüssel ohne Lehrkraft und ohne Laufindex + Scheingruppe!
      const scheingruppe = pktNode.lerngruppen.find((l) => l.svws_key.startsWith("KV_301_1_PUK_SCHEIN_"));
      expect(scheingruppe?.scheingruppe_ohne_bedarf).toBe(true);
      expect(scheingruppe?.wochenstunden_ch).toBe(0);
      expect(pktNode.warnungen.some((w) => w.code === "TEILGRUPPE_OHNE_LEHRKRAFT")).toBe(true);
      // Einzelne KV-Gruppe trägt KEINE Lehrkraft im Schlüssel (N5)!
      const chKv = pktNode.lerngruppen.find((l) => l.svws_key === "KV_301_1_PUK");
      expect(chKv).toBeDefined();
      expect(pktNode.lerngruppen.find((l) => l.svws_key === "KV_301_3_PUK")).toBeDefined();

      // Fachliche Prüfpunkte:
      // - 3 aktive Schüler in Klasse 07a (gelöschter Schüler 3 gefiltert!)
      expect(pktNode.jahrgaenge[0]?.schuelerzahl).toBe(3);
      // - Mehrleistung 150 (Aufrundung +0,5) auf Umfang addiert -> DEM = 25,5 Std., Abwesenheit 4,5 Std.
      const demKap = pktNode.kapazitaeten.find((k) => k.svws_lehrer_id === 102);
      expect(demKap?.umfang_ch).toBe(toCentihours(25.5));
      expect(demKap?.abwesenheit_ch).toBe(toCentihours(4.5));
      // - Minderleistung 200 -> HOF Ermäßigung 3,0 Std.
      const hofKap = pktNode.kapazitaeten.find((k) => k.svws_lehrer_id === 101);
      expect(hofKap?.ermaessigung_ch).toBe(toCentihours(3.0));
      // - Anrechnung ohne Schlüssel 945 = 1,0 Std.
      expect(pktNode.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch).toBe(toCentihours(1.0));
      // - Unterricht: 5 Std. CH-LK1 (HOF) + 2 Std. 07a CH (DEM) + 1 Std. Doppelbesetzung (HOF) + 4 Std. 07a F6 (DEM) = 12,0 Std.
      expect(pktNode.summenprobe_quelle.unterricht_deputat_gesamt_ch).toBe(toCentihours(12.0));

      // E3: ZIP-Größenlimit lehnt übergroße Dateien ab
      expect(() => extractSqliteFromZipSafe(zipBytes, 1024)).toThrow(/überschreitet das Limit/);

      // Diagnosemodus enthält keinerlei Namen oder Kürzel!
      const diag = await diagnoseAusDateiNode(sqlitePath, { erzeugtAm: fixZeit });
      const diagStr = JSON.stringify(diag);
      expect(diagStr).not.toContain("Hoffmann");
      expect(diagStr).not.toContain("Demir");
      expect(diagStr).not.toContain("HOF");
      expect(diag.zaehlungen.lehrkraefte_im_abschnitt).toBe(2);
      expect(diag.zaehlungen.kurse_im_abschnitt).toBe(1);
      expect(diag.zaehlungen.klassenverband_gruppen).toBe(3);

      // Durchstich: Prüfliste + Summenprobe + Import in Kern-DB + Fachbilanz + Kollegium
      const conn = openFachwerkDb(":memory:");
      try {
        const pruef = erstelleImportPruefliste(conn.db, pktNode);
        expect(pruef.summenprobe.ok).toBe(true);
        expect(pruef.zusammenfassung.ist_erstimport).toBe(true);

        const imp = uebernehmeImportPaket(conn, pktNode, { uebungsdaten: true });
        expect(imp.personen).toBe(2);
        expect(imp.lerngruppen).toBe(4);
        expect(imp.anrechnungen).toBe(1); // I3: 910 importiert, 945 ausgelassen
        expect(imp.funktionen).toBe(1); // I3: Sammlungsleitung Chemie

        const abzug = ladePlanAbzugAusDb(conn.db);
        const bilanz = berechneFachbilanz(abzug, "2026/27-1");
        const chSek1 = bilanz.find((b) => b.stufe === "Sek I" && b.fach_kuerzel === "CH");
        const chSek2 = bilanz.find((b) => b.stufe === "Sek II" && b.fach_kuerzel === "CH");
        const f6Sek1 = bilanz.find((b) => b.stufe === "Sek I" && b.fach_kuerzel === "F6");
        // E8: Bedarf CH Sek I ist 2,0 Std. (NICHT 4,0 Std. durch Scheingruppe!)
        expect(chSek1?.soll_ch).toBe(toCentihours(2));
        expect(chSek1?.ist_ch).toBe(toCentihours(2));
        expect(chSek1?.doppelbesetzung_ch).toBe(toCentihours(1));
        expect(chSek2?.ist_ch).toBe(toCentihours(5));
        // E5/I10: Lehrbefähigung F trifft F6!
        expect(f6Sek1?.lehrbefaehigung_ch).toBe(toCentihours(4));
        expect(f6Sek1?.fachfremd_ch).toBe(0);

        const kollegium = berechneKollegiumListe(abzug, "2026/27-1");
        expect(kollegium).toHaveLength(2);
        // I3: HOF Unterrichtssoll = 25,5 - 3,0 Ermäßigung - 1,0 Anrechnung = 21,5 Std.!
        const hof = kollegium.find((k) => k.kuerzel === "HOF");
        expect(hof?.anrechnung_ch).toBe(toCentihours(1.0));
        expect(hof?.unterrichtssoll_ch).toBe(toCentihours(21.5));

        // I1 & I2: Folgeimport-Test (Lehrkraftwechsel in CH-LK1 + manuell geplante Kapazität schützen!)
        conn.sqlite
          .prepare(
            `UPDATE kapazitaet SET umfang_ch = 2400, zeilenart = 'geplant' WHERE person_id = 'P_SVWS_101' AND plan_id = '2026/27-1'`,
          )
          .run();
        const rawDb = new DatabaseSync(sqlitePath);
        rawDb.exec(`UPDATE Kurse SET Lehrer_ID = 102 WHERE ID = 601`);
        rawDb.exec(`UPDATE K_Lehrer SET GU_ID = 'gu-101-neu' WHERE ID = 101`);
        rawDb.close();

        const pktFolge = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit });
        const impFolge = uebernehmeImportPaket(conn, pktFolge, { uebungsdaten: true });
        expect(impFolge.entfernteVeralteteZuteilungen).toBe(1); // alte HOF-Zuteilung entfernt!
        expect(impFolge.geschuetzteGeplantZeilen).toBeGreaterThanOrEqual(1);

        // Gesamt-Unterricht bleibt exakt 12,0 Std. (kein Anwachsen auf 17,0 Std.!)
        const viewSum = conn.sqlite
          .prepare(
            `SELECT SUM(unterrichtsstunden_ch + doppelbesetzung_ch) AS s FROM v_einsatz_unterricht WHERE plan_id = '2026/27-1'`,
          )
          .get() as { s: number };
        expect(viewSum.s).toBe(toCentihours(12.0));

        // Geplante Kapazität von HOF wurde NICHT überschrieben (24,0 Std.)!
        const hofKapDb = conn.sqlite
          .prepare(`SELECT umfang_ch, zeilenart FROM kapazitaet WHERE person_id = 'P_SVWS_101' AND plan_id = '2026/27-1'`)
          .get() as { umfang_ch: number; zeilenart: string };
        expect(hofKapDb).toEqual({ umfang_ch: 2400, zeilenart: "geplant" });

        // I5: gu_id wurde aktualisiert!
        const ext = conn.sqlite
          .prepare(`SELECT gu_id FROM person_extern WHERE person_id = 'P_SVWS_101' AND quelle = 'SVWS'`)
          .get() as { gu_id: string };
        expect(ext.gu_id).toBe("gu-101-neu");

        // N5: Lehrkraftwechsel im Klassenverband erhält exakt dieselbe Lerngruppen-ID (kein Duplikat!)
        conn.sqlite
          .prepare(
            `INSERT INTO zuteilung (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, erfasst_quelle, stand)
             VALUES ('LG_2026/27-1_KV_301_3_PUK', 'P_SVWS_102', 'Vorschlag der Fachschaft', '2026-08-01', '2027-01-31', 400, 400, 0, 'geplant', 'Fachschaft', '2026-10-15')`,
          )
          .run();
        // N6: Vorgänger- und Wunsch-Verweis auf Kurs 601 anlegen und Kurs 601 im SVWS entfernen!
        conn.sqlite
          .prepare(
            `INSERT INTO lerngruppe (lerngruppe_id, plan_id, aufgabe_id, jahrgang, bezeichnung, kursart, wochenstunden_ch, gilt_in, kooperation, vorgaenger_id, zeilenart, erfasst_quelle, stand)
             VALUES ('LG_2026/27-1_GEPL_N6', '2026/27-1', 'A_U_CH_SEK2', 'Q2', 'CH-LK1-Folge', 'LK', 500, 'beide', 'nein', 'LG_2026/27-1_K_601', 'geplant', 'Schulleitung', '2026-10-15')`,
          )
          .run();
        conn.sqlite
          .prepare(
            `INSERT INTO wunsch (wunsch_id, person_id, lerngruppe_id, richtung, erfasst_am, verfaellt_am, sichtbar_fuer, erfasst_quelle, stand)
             VALUES ('W_N6', 'P_SVWS_101', 'LG_2026/27-1_K_601', 'weiterführen', '2026-10-15', '2027-07-31', 'nur Schulleitung', 'Selbstauskunft', '2026-10-15')`,
          )
          .run();

        const rawDb2 = new DatabaseSync(sqlitePath);
        // KV F6 von Lehrer 102 auf 101 wechseln + Kurs 601 löschen
        rawDb2.exec(`UPDATE SchuelerLeistungsdaten SET Fachlehrer_ID = 101 WHERE ID = 505`);
        rawDb2.exec(`DELETE FROM Kurs_Schueler WHERE Kurs_ID = 601; DELETE FROM Kurse WHERE ID = 601`);
        rawDb2.close();

        const pktN5N6 = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit });
        const pruefN5N6 = erstelleImportPruefliste(conn.db, pktN5N6);
        expect(pruefN5N6.zu_entscheiden.some((w) => w.code === "VERWEISE_AUF_ENTFALLENE_LERNGRUPPEN")).toBe(true);
        expect(pruefN5N6.zu_entscheiden.some((w) => w.code === "GEPLANTE_LERNGRUPPE_FEHLT_IM_PAKET")).toBe(true);

        const impN5N6 = uebernehmeImportPaket(conn, pktN5N6, { uebungsdaten: true });
        expect(impN5N6.geloesteVerweise).toBe(2); // vorgaenger_id + wunsch.lerngruppe_id sauber gelöst!

        // N5-Beweis: genau 1 Lerngruppe für F6 in 07a (kein Duplikat!), Vorschlag erhalten, Fachbilanz exakt 4,0 Std.
        const f6Lgs = conn.sqlite
          .prepare(`SELECT lerngruppe_id FROM lerngruppe WHERE plan_id = '2026/27-1' AND aufgabe_id = 'A_U_F6_SEK1'`)
          .all() as Array<{ lerngruppe_id: string }>;
        expect(f6Lgs).toEqual([{ lerngruppe_id: "LG_2026/27-1_KV_301_3_PUK" }]);
        const abzugN5 = ladePlanAbzugAusDb(conn.db);
        const f6Bil = berechneFachbilanz(abzugN5, "2026/27-1").find((b) => b.fach_kuerzel === "F6");
        expect(f6Bil?.ist_ch).toBe(toCentihours(4));
        expect(f6Bil?.soll_ch).toBe(toCentihours(4));
      } finally {
        conn.sqlite.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("P1-17 & P2-15: Teilgruppen-svws_key bleibt bei Schülerzugang stabil und bei gleicher Schülermenge eindeutig", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-svws-tg-"));
    try {
      const sqlitePath = path.join(tmpDir, "svws.sqlite");
      buildSyntheticSvwsSqlite(sqlitePath);

      // Zwei Teilgruppen für F6 in 07a anlegen: Gruppe 1 (Schüler 1, Lehrer 101) & Gruppe 2 (Schüler 2, Lehrer 102)
      const db1 = new DatabaseSync(sqlitePath);
      db1.exec(`
        INSERT INTO Schueler VALUES (5, 2, '-', 'NEUER_SCHUELER_5');
        INSERT INTO SchuelerLernabschnittsdaten VALUES (405, 5, 10, 0, 301);
        UPDATE SchuelerLeistungsdaten SET Fachlehrer_ID = 101 WHERE ID = 505;
        INSERT INTO SchuelerLeistungsdaten VALUES (506, 402, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL);
      `);
      db1.close();

      const pktVor = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
      const tgVor = pktVor.lerngruppen.filter((l) => l.fach_krz === "F6").map((l) => l.svws_key).sort();
      expect(tgVor).toEqual(["KV_301_3_PUK_TG_1", "KV_301_3_PUK_TG_2"]);

      // P1-17: Schüler 5 kommt zu Teilgruppe 2 (Lehrer 102) hinzu -> Schlüssel bleiben unverändert!
      const db2 = new DatabaseSync(sqlitePath);
      db2.exec(`INSERT INTO SchuelerLeistungsdaten VALUES (507, 405, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL)`);
      db2.close();

      const pktNach = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
      const tgNach = pktNach.lerngruppen.filter((l) => l.fach_krz === "F6").map((l) => l.svws_key).sort();
      expect(tgNach).toEqual(tgVor);

      // P2-15: Zwei Teilgruppen mit identischer Schülermenge erhalten eindeutige Schlüssel (kein stilles Zusammenführen)
      const db3 = new DatabaseSync(sqlitePath);
      db3.exec(`
        DELETE FROM SchuelerLeistungsdaten WHERE ID IN (506, 507);
        INSERT INTO SchuelerLeistungsdaten VALUES (508, 401, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL);
      `);
      db3.close();

      const pktIdent = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
      const tgIdent = pktIdent.lerngruppen.filter((l) => l.fach_krz === "F6").map((l) => l.svws_key);
      expect(tgIdent).toHaveLength(2);
      expect(new Set(tgIdent).size).toBe(2);

      // R8: Opus-Repro gegen stilles Slot-Kippen ({1, 8} vs {4, 6}, dann Schüler 2 zu {4, 6} -> Median kippt, aber Schnittmengen-Matching hält Zuordnung!)
      const sqliteR8 = path.join(tmpDir, "svws-r8.sqlite");
      buildSyntheticSvwsSqlite(sqliteR8);
      const dbR8 = new DatabaseSync(sqliteR8);
      dbR8.exec(`
        INSERT INTO Schueler VALUES (6, 2, '-', 'SUS_6');
        INSERT INTO Schueler VALUES (8, 2, '-', 'SUS_8');
        INSERT INTO SchuelerLernabschnittsdaten VALUES (406, 6, 10, 0, 301);
        INSERT INTO SchuelerLernabschnittsdaten VALUES (408, 8, 10, 0, 301);
        DELETE FROM SchuelerLeistungsdaten WHERE Fach_ID = 3;
        -- Gruppe HOF (101): Schüler {1, 8}
        INSERT INTO SchuelerLeistungsdaten VALUES (601, 401, 3, 'PUK', NULL, 101, 4.0, NULL, '-', NULL, NULL, NULL);
        INSERT INTO SchuelerLeistungsdaten VALUES (602, 408, 3, 'PUK', NULL, 101, 4.0, NULL, '-', NULL, NULL, NULL);
        -- Gruppe DEM (102): Schüler {4, 6}
        INSERT INTO SchuelerLeistungsdaten VALUES (603, 404, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL);
        INSERT INTO SchuelerLeistungsdaten VALUES (604, 406, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL);
      `);
      dbR8.close();

      const pktR8Vor = await extrahiereAusDateiNode(sqliteR8, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
      const connR8 = openFachwerkDb(":memory:");
      try {
        uebernehmeImportPaket(connR8, pktR8Vor, { uebungsdaten: true });
        const vorMap = new Map(
          (
            connR8.sqlite
              .prepare(
                `SELECT l.lerngruppe_id, z.person_id
                 FROM lerngruppe l JOIN zuteilung z ON z.lerngruppe_id = l.lerngruppe_id
                 WHERE l.aufgabe_id = 'A_U_F6_SEK1' AND z.doppelbesetzung = 0`,
              )
              .all() as Array<{ lerngruppe_id: string; person_id: string }>
          ).map((r) => [r.person_id, r.lerngruppe_id]),
        );
        const lgIdHofVor = vorMap.get("P_SVWS_101")!;
        const lgIdDemVor = vorMap.get("P_SVWS_102")!;
        expect(lgIdHofVor).toBeTruthy();
        expect(lgIdDemVor).toBeTruthy();

        // Geplanten Vorschlag an DEM-Gruppe hängen
        connR8.sqlite
          .prepare(
            `INSERT INTO zuteilung (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, erfasst_quelle, stand)
             VALUES (?, 'P_SVWS_102', 'Vorschlag der Fachschaft', '2026-08-01', '2027-01-31', 400, 400, 0, 'geplant', 'Fachschaft', '2026-10-15')`,
          )
          .run(lgIdDemVor);

        // Jetzt kommt Schüler 2 (Abschnitt 402) zu DEM {2, 4, 6} -> Median von DEM kippt unter Median von HOF!
        const dbR8Nach = new DatabaseSync(sqliteR8);
        dbR8Nach.exec(
          `INSERT INTO SchuelerLeistungsdaten VALUES (605, 402, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL)`,
        );
        dbR8Nach.close();

        const pktR8Nach = await extrahiereAusDateiNode(sqliteR8, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
        uebernehmeImportPaket(connR8, pktR8Nach, { uebungsdaten: true });

        const nachMap = new Map(
          (
            connR8.sqlite
              .prepare(
                `SELECT l.lerngruppe_id, z.person_id
                 FROM lerngruppe l JOIN zuteilung z ON z.lerngruppe_id = l.lerngruppe_id
                 WHERE l.aufgabe_id = 'A_U_F6_SEK1' AND z.zeilenart = 'importiert' AND z.doppelbesetzung = 0`,
              )
              .all() as Array<{ lerngruppe_id: string; person_id: string }>
          ).map((r) => [r.person_id, r.lerngruppe_id]),
        );
        // R8-Beweis: KEIN Slot-Kippen! HOF und DEM behalten exakt ihre Lerngruppen-IDs (und der DEM-Vorschlag bleibt an DEM)!
        expect(nachMap.get("P_SVWS_101")).toBe(lgIdHofVor);
        expect(nachMap.get("P_SVWS_102")).toBe(lgIdDemVor);
      } finally {
        connR8.sqlite.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("mapAnrechnungTopf ordnet zweckgebundene Schlüssel kanonisch auf 'zweckgebunden' zu", () => {
    expect(mapAnrechnungTopf("940")).toBe("zweckgebunden");
    expect(mapAnrechnungTopf("960")).toBe("zweckgebunden");
    expect(mapAnrechnungTopf("605")).toBe("zweckgebunden");
    expect(mapAnrechnungTopf("610")).toBe("zweckgebunden");
    expect(mapAnrechnungTopf("900")).toBe("Leitungszeit");
    expect(mapAnrechnungTopf("905")).toBe("Leitungszeit");
    expect(mapAnrechnungTopf("915")).toBe("Leitungszeit");
    expect(mapAnrechnungTopf("910")).toBe("Anrechnungsstunden der Schule");
  });
});
