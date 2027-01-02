import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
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
import { extrahiereAusBytesWasm, webSha256 } from "./adapters/wasm-sqlite.ts";
import { mapAnrechnungTopf, stufenAusLehramt } from "./asd.ts";
import {
  berechneSaltFingerabdruck,
  berechneTeilgruppenBloomFilter,
  hmacSha256Bytes,
  sha256Bytes,
} from "./bloom-hmac.ts";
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

  it("Z3 Parität: Pure-JS sha256Bytes & hmacSha256Bytes stimmen bit-genau mit node:crypto und RFC 4231 überein", () => {
    const toHex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    const fromHex = (h: string) => new Uint8Array(Buffer.from(h, "hex"));
    const utf8 = (s: string) => new Uint8Array(Buffer.from(s, "utf-8"));

    // SHA-256 Standard- und Blockgrenzen-Fälle (0, 3, 55, 56, 63, 64, 65, 119, 120, 128, 500 Bytes, UTF-8)
    const shaFaelle: Uint8Array[] = [
      new Uint8Array(0),
      utf8("abc"),
      utf8("a".repeat(55)),
      utf8("a".repeat(56)),
      utf8("a".repeat(63)),
      utf8("a".repeat(64)),
      utf8("a".repeat(65)),
      utf8("a".repeat(119)),
      utf8("a".repeat(120)),
      utf8("a".repeat(128)),
      utf8("Fachwerk-Prüfung äöüß € – " + "x".repeat(500)),
    ];
    for (const input of shaFaelle) {
      const erwartet = crypto.createHash("sha256").update(input).digest("hex");
      expect(toHex(sha256Bytes(input))).toBe(erwartet);
    }

    // Offizielle RFC-4231-Testvektoren (Cases 1–7, inkl. 131-Byte-Schlüssel > 64 Bytes)
    const rfc4231: Array<{ name: string; key: Uint8Array; data: Uint8Array; mac: string }> = [
      {
        name: "Case 1",
        key: fromHex("0b".repeat(20)),
        data: utf8("Hi There"),
        mac: "b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7",
      },
      {
        name: "Case 2",
        key: utf8("Jefe"),
        data: utf8("what do ya want for nothing?"),
        mac: "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
      },
      {
        name: "Case 3",
        key: fromHex("aa".repeat(20)),
        data: fromHex("dd".repeat(50)),
        mac: "773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe",
      },
      {
        name: "Case 4",
        key: fromHex("0102030405060708090a0b0c0d0e0f10111213141516171819"),
        data: fromHex("cd".repeat(50)),
        mac: "82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b",
      },
      {
        name: "Case 5 (full SHA-256)",
        key: fromHex("0c".repeat(20)),
        data: utf8("Test With Truncation"),
        mac: "a3b6167473100ee06e0c796c2955552b" + crypto.createHmac("sha256", fromHex("0c".repeat(20))).update("Test With Truncation").digest("hex").slice(32),
      },
      {
        name: "Case 6 (key > 64 bytes: 131 bytes)",
        key: fromHex("aa".repeat(131)),
        data: utf8("Test Using Larger Than Block-Size Key - Hash Key First"),
        mac: "60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54",
      },
      {
        name: "Case 7 (key 131 bytes, data > 64 bytes)",
        key: fromHex("aa".repeat(131)),
        data: utf8("This is a test using a larger than block-size key and a larger than block-size data. The key needs to be hashed before being used by the HMAC algorithm."),
        mac: "9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2",
      },
    ];
    for (const v of rfc4231) {
      const got = toHex(hmacSha256Bytes(v.key, v.data));
      expect(got, v.name).toBe(v.mac);
      expect(got, `${v.name} vs node:crypto`).toBe(crypto.createHmac("sha256", v.key).update(v.data).digest("hex"));
    }

    // Randfälle: leerer Schlüssel, genau 64 Bytes, 65 Bytes, 200 Bytes, leere Nachricht
    for (const keyLen of [0, 1, 32, 64, 65, 200]) {
      const key = new Uint8Array(keyLen).map((_, i) => (i * 37 + 13) & 0xff);
      for (const msg of [new Uint8Array(0), utf8("fachwerk-tg-v1|301|3|42"), utf8("Ü".repeat(90))]) {
        expect(toHex(hmacSha256Bytes(key, msg))).toBe(
          crypto.createHmac("sha256", key).update(msg).digest("hex"),
        );
      }
    }

    // Fingerabdruck-Parität
    const salt = "  SchulSalt-2026-Geheim!  ";
    const erwartetFp = crypto
      .createHash("sha256")
      .update(`fachwerk-bf-salt-fp-v1:${salt.trim()}`, "utf-8")
      .digest("hex")
      .slice(0, 16);
    expect(berechneSaltFingerabdruck(salt)).toBe(erwartetFp);
  });

  it("Z3 Extraktor & CLI: HMAC-Salt erzeugt deterministische Filter, schützt Klartext-Salt und weist zu kurze Salts ab", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-svws-salt-"));
    try {
      const sqlitePath = path.join(tmpDir, "svws-tg.sqlite");
      buildSyntheticSvwsSqlite(sqlitePath);
      const db = new DatabaseSync(sqlitePath);
      db.exec(`
        UPDATE SchuelerLeistungsdaten SET Fachlehrer_ID = 101 WHERE ID = 505;
        INSERT INTO SchuelerLeistungsdaten VALUES (506, 402, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL);
        INSERT INTO SchuelerLeistungsdaten VALUES (507, 404, 3, 'PUK', NULL, 102, 4.0, NULL, '-', NULL, NULL, NULL);
      `);
      db.close();

      const fixZeit = "2026-10-15T10:00:00.000Z";
      const saltA = "GeheimerSchulSalt-Alpha-2026!";
      const saltB = "AndererSchulSalt-Bravo-2026!!";
      const rawBytes = new Uint8Array(fs.readFileSync(sqlitePath));

      // Zu kurzer Salt (< 16 Zeichen) wird abgewiesen, ohne den Klartext-Salt in der Fehlermeldung zu nennen
      for (const kurzerSalt of ["zu-kurz-15zeich", "kurz1234567890", "   123456789012345   "]) {
        const kernSalt = kurzerSalt.trim();
        let syncErr: unknown;
        try {
          berechneTeilgruppenBloomFilter(301, 3, [1, 2], kurzerSalt);
        } catch (err) {
          syncErr = err;
        }
        expect(syncErr).toBeInstanceOf(Error);
        expect((syncErr as Error).message).toMatch(/mindestens 16 Zeichen/);
        expect((syncErr as Error).message).not.toContain(kernSalt);

        let asyncErr: unknown;
        try {
          await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit, teilgruppenSalt: kurzerSalt });
        } catch (err) {
          asyncErr = err;
        }
        expect(asyncErr).toBeInstanceOf(Error);
        expect((asyncErr as Error).message).toMatch(/mindestens 16 Zeichen/);
        expect((asyncErr as Error).message).not.toContain(kernSalt);
      }

      // Ohne Salt -> v0 + Empfehlungshinweis in paket.warnungen
      const pktV0 = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit });
      expect(pktV0.teilgruppen_bf_version).toBe("v0");
      expect(pktV0.teilgruppen_bf_salt_fingerprint).toBeUndefined();
      expect(pktV0.warnungen.some((w) => w.code === "TEILGRUPPEN_BF_OHNE_SALT" && w.kategorie === "zur_kenntnis")).toBe(
        true,
      );

      // Mit Salt A (Node & WASM) -> bit-identisches hmac-v1 Paket, deterministisch, ohne Klartext-Salt
      const pktNodeA1 = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit, teilgruppenSalt: saltA });
      const pktNodeA2 = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit, teilgruppenSalt: `  ${saltA}  ` });
      const pktWasmA = await extrahiereAusBytesWasm(rawBytes, { erzeugtAm: fixZeit, teilgruppenSalt: saltA });

      expect(pktNodeA1.teilgruppen_bf_version).toBe("hmac-v1");
      expect(pktNodeA1.teilgruppen_bf_salt_fingerprint).toBe(berechneSaltFingerabdruck(saltA));
      expect(pktNodeA1.teilgruppen_bf_salt_fingerprint).toMatch(/^[0-9a-f]{16}$/);
      expect(pktNodeA2.paket_sha256).toBe(pktNodeA1.paket_sha256);
      expect(pktWasmA.paket_sha256).toBe(pktNodeA1.paket_sha256);
      expect(pktNodeA1.warnungen.some((w) => w.code === "TEILGRUPPEN_BF_OHNE_SALT")).toBe(false);

      const tgA = pktNodeA1.lerngruppen.filter((l) => l.teilgruppen_bf).map((l) => l.teilgruppen_bf!);
      expect(tgA).toHaveLength(2);
      const serializedA = JSON.stringify(pktNodeA1);
      expect(serializedA).not.toContain(saltA);

      // Mit anderem Salt B -> anderer Fingerabdruck & komplett andere Bloom-Filter
      const pktNodeB = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: fixZeit, teilgruppenSalt: saltB });
      expect(pktNodeB.teilgruppen_bf_version).toBe("hmac-v1");
      expect(pktNodeB.teilgruppen_bf_salt_fingerprint).not.toBe(pktNodeA1.teilgruppen_bf_salt_fingerprint);
      const tgB = pktNodeB.lerngruppen.filter((l) => l.teilgruppen_bf).map((l) => l.teilgruppen_bf!);
      expect(tgB).not.toEqual(tgA);
      expect(JSON.stringify(pktNodeB)).not.toContain(saltB);

      // CLI-Prüfung: Vorrang (--salt / --salt-file vor FACHWERK_BF_SALT), Konflikt-Fehler, kein Salt auf stdout/stderr
      const cliPath = path.resolve(import.meta.dirname, "../../../apps/extraktor/src/cli.ts");
      const saltFilePath = path.join(tmpDir, "salt.txt");
      fs.writeFileSync(saltFilePath, `${saltB}\n`, "utf-8");

      // 1. --salt-file gewinnt vor FACHWERK_BF_SALT; Klartext-Salt niemals in stdout/stderr
      const outFile1 = path.join(tmpDir, "out-file.json");
      const runFile = spawnSync(
        process.execPath,
        ["--experimental-strip-types", cliPath, "extract", sqlitePath, "-o", outFile1, "--salt-file", saltFilePath],
        {
          encoding: "utf-8",
          env: { ...process.env, FACHWERK_BF_SALT: saltA },
        },
      );
      expect(runFile.status).toBe(0);
      expect(runFile.stdout).not.toContain(saltB);
      expect(runFile.stderr).not.toContain(saltB);
      expect(runFile.stderr).not.toContain(saltA);
      expect(runFile.stderr).toContain("hmac-v1");
      expect(runFile.stderr).toContain(berechneSaltFingerabdruck(saltB));
      const cliPkt1 = JSON.parse(fs.readFileSync(outFile1, "utf-8"));
      expect(cliPkt1.teilgruppen_bf_salt_fingerprint).toBe(berechneSaltFingerabdruck(saltB));

      // 2. --salt gewinnt vor FACHWERK_BF_SALT
      const outFile2 = path.join(tmpDir, "out-arg.json");
      const runArg = spawnSync(
        process.execPath,
        ["--experimental-strip-types", cliPath, "extract", sqlitePath, "-o", outFile2, "--salt", saltA],
        {
          encoding: "utf-8",
          env: { ...process.env, FACHWERK_BF_SALT: saltB },
        },
      );
      expect(runArg.status).toBe(0);
      expect(runArg.stderr).not.toContain(saltA);
      expect(runArg.stderr).toContain(berechneSaltFingerabdruck(saltA));
      const cliPkt2 = JSON.parse(fs.readFileSync(outFile2, "utf-8"));
      expect(cliPkt2.teilgruppen_bf_salt_fingerprint).toBe(berechneSaltFingerabdruck(saltA));

      // 3. FACHWERK_BF_SALT greift ohne CLI-Option
      const outFile3 = path.join(tmpDir, "out-env.json");
      const runEnv = spawnSync(
        process.execPath,
        ["--experimental-strip-types", cliPath, "extract", sqlitePath, "-o", outFile3],
        {
          encoding: "utf-8",
          env: { ...process.env, FACHWERK_BF_SALT: saltA },
        },
      );
      expect(runEnv.status).toBe(0);
      expect(runEnv.stderr).not.toContain(saltA);
      expect(JSON.parse(fs.readFileSync(outFile3, "utf-8")).teilgruppen_bf_salt_fingerprint).toBe(
        berechneSaltFingerabdruck(saltA),
      );

      // 4. --salt und --salt-file gleichzeitig -> Fehler
      const runBoth = spawnSync(
        process.execPath,
        [
          "--experimental-strip-types",
          cliPath,
          "extract",
          sqlitePath,
          "-o",
          path.join(tmpDir, "out-err.json"),
          "--salt",
          saltA,
          "--salt-file",
          saltFilePath,
        ],
        { encoding: "utf-8" },
      );
      expect(runBoth.status).not.toBe(0);
      expect(runBoth.stderr).toContain("nicht gleichzeitig");
      expect(runBoth.stderr).not.toContain(saltA);
      expect(runBoth.stderr).not.toContain(saltB);

      // 5. Fehlende --salt-file -> Fehler
      const runCli = (cliArgs: string[], envOverrides: Record<string, string | undefined> = {}) => {
        const env: NodeJS.ProcessEnv = { ...process.env };
        delete env.FACHWERK_BF_SALT;
        for (const [k, v] of Object.entries(envOverrides)) {
          if (v === undefined) delete env[k];
          else env[k] = v;
        }
        return spawnSync(process.execPath, ["--experimental-strip-types", cliPath, ...cliArgs], {
          cwd: tmpDir,
          encoding: "utf-8",
          env,
        });
      };

      const runMissing = runCli(["extract", sqlitePath, "--salt-file", path.join(tmpDir, "existiert-nicht.txt")]);
      expect(runMissing.status).not.toBe(0);
      expect(runMissing.stderr).toContain("nicht lesbar");

      // 6. Optionen vor inputPath funktionieren ohne Klartext-Leak (inkl. --salt=<wert>)
      const outBefore = path.join(tmpDir, "out-before.json");
      const runBefore = runCli(["extract", "--salt", saltA, "-o", outBefore, sqlitePath]);
      expect(runBefore.status).toBe(0);
      expect(runBefore.stdout).not.toContain(saltA);
      expect(runBefore.stderr).not.toContain(saltA);
      expect(JSON.parse(fs.readFileSync(outBefore, "utf-8")).teilgruppen_bf_salt_fingerprint).toBe(
        berechneSaltFingerabdruck(saltA),
      );

      const outEq = path.join(tmpDir, "out-eq.json");
      const runEq = runCli(["extract", `--salt=${saltB}`, `-o=${outEq}`, sqlitePath]);
      expect(runEq.status).toBe(0);
      expect(runEq.stdout).not.toContain(saltB);
      expect(runEq.stderr).not.toContain(saltB);
      expect(JSON.parse(fs.readFileSync(outEq, "utf-8")).teilgruppen_bf_salt_fingerprint).toBe(
        berechneSaltFingerabdruck(saltB),
      );

      // 7. Regressionstests gegen Klartext-Salt-Leak bei CLI-Bedienfehlern
      const leakSecret = "STRENG-GEHEIMER-SALT-LEAK-TEST-2026";
      const dummyPath = path.join(tmpDir, "dummy.sqlite");

      // 7a) extract --salt SECRET dummy.sqlite (nicht-existierende Datei & auch kurzer Salt)
      const runLeak1 = runCli(["extract", "--salt", leakSecret, dummyPath]);
      expect(runLeak1.status).not.toBe(0);
      expect(runLeak1.stdout).not.toContain(leakSecret);
      expect(runLeak1.stderr).not.toContain(leakSecret);

      const kurzLeakSecret = "KURZ-SECRET-12";
      const runLeak1Short = runCli(["extract", "--salt", kurzLeakSecret, dummyPath]);
      expect(runLeak1Short.status).not.toBe(0);
      expect(runLeak1Short.stderr).toMatch(/mindestens 16 Zeichen/);
      expect(runLeak1Short.stdout).not.toContain(kurzLeakSecret);
      expect(runLeak1Short.stderr).not.toContain(kurzLeakSecret);

      // 7b) extract --salt=SECRET (fehlendes Positionsargument, niemals an fs/SQLite durchreichen)
      const runLeak2 = runCli(["extract", `--salt=${leakSecret}`]);
      expect(runLeak2.status).not.toBe(0);
      expect(runLeak2.stdout).not.toContain(leakSecret);
      expect(runLeak2.stderr).not.toContain(leakSecret);

      // 7c) extract dummy.sqlite --slat=SECRET (Tippfehler mit = darf Wert nicht ausgeben)
      const runLeak3 = runCli(["extract", dummyPath, `--slat=${leakSecret}`]);
      expect(runLeak3.status).not.toBe(0);
      expect(runLeak3.stderr).toContain("--slat");
      expect(runLeak3.stdout).not.toContain(leakSecret);
      expect(runLeak3.stderr).not.toContain(leakSecret);

      // 7d) extract dummy.sqlite --slat SECRET & mehrfache Positionsargumente ohne Klartext-Leak
      const runLeak4 = runCli(["extract", dummyPath, "--slat", leakSecret]);
      expect(runLeak4.status).not.toBe(0);
      expect(runLeak4.stderr).toContain("--slat");
      expect(runLeak4.stdout).not.toContain(leakSecret);
      expect(runLeak4.stderr).not.toContain(leakSecret);

      const runExtraPos = runCli(["extract", dummyPath, leakSecret]);
      expect(runExtraPos.status).not.toBe(0);
      expect(runExtraPos.stdout).not.toContain(leakSecret);
      expect(runExtraPos.stderr).not.toContain(leakSecret);

      const runGluedSaltFlag = runCli(["extract", dummyPath, `--salt${leakSecret}`]);
      expect(runGluedSaltFlag.status).not.toBe(0);
      expect(runGluedSaltFlag.stdout).not.toContain(leakSecret);
      expect(runGluedSaltFlag.stderr).not.toContain(leakSecret);

      // 7e) Pfad-Optionen (-o, -o=, --salt-file, --salt-file=) & --abschnitt dürfen keine Flags mit '-' schlucken
      const runOutSwallowSalt = runCli(["extract", sqlitePath, "-o", `--salt=${leakSecret}`]);
      expect(runOutSwallowSalt.status).not.toBe(0);
      expect(fs.existsSync(path.join(tmpDir, `--salt=${leakSecret}`))).toBe(false);
      expect(runOutSwallowSalt.stdout).not.toContain(leakSecret);
      expect(runOutSwallowSalt.stderr).not.toContain(leakSecret);

      const runOutEqSwallowSalt = runCli(["extract", sqlitePath, `-o=--salt=${leakSecret}`]);
      expect(runOutEqSwallowSalt.status).not.toBe(0);
      expect(fs.existsSync(path.join(tmpDir, `--salt=${leakSecret}`))).toBe(false);
      expect(runOutEqSwallowSalt.stdout).not.toContain(leakSecret);
      expect(runOutEqSwallowSalt.stderr).not.toContain(leakSecret);

      const runSaltFileSwallowSalt = runCli(["extract", sqlitePath, "--salt-file", `--salt=${leakSecret}`]);
      expect(runSaltFileSwallowSalt.status).not.toBe(0);
      expect(runSaltFileSwallowSalt.stdout).not.toContain(leakSecret);
      expect(runSaltFileSwallowSalt.stderr).not.toContain(leakSecret);

      const runSaltFileEqSwallowSalt = runCli(["extract", sqlitePath, `--salt-file=--salt=${leakSecret}`]);
      expect(runSaltFileEqSwallowSalt.status).not.toBe(0);
      expect(runSaltFileEqSwallowSalt.stdout).not.toContain(leakSecret);
      expect(runSaltFileEqSwallowSalt.stderr).not.toContain(leakSecret);

      const runOutSaltSpace = runCli(["extract", "-o", "--salt", leakSecret]);
      expect(runOutSaltSpace.status).not.toBe(0);
      expect(fs.existsSync(path.join(tmpDir, "--salt"))).toBe(false);
      expect(runOutSaltSpace.stdout).not.toContain(leakSecret);
      expect(runOutSaltSpace.stderr).not.toContain(leakSecret);

      const runDiagOutSwallowSalt = runCli(["diagnose", sqlitePath, "-o", `--salt=${leakSecret}`]);
      expect(runDiagOutSwallowSalt.status).not.toBe(0);
      expect(fs.existsSync(path.join(tmpDir, `--salt=${leakSecret}`))).toBe(false);
      expect(runDiagOutSwallowSalt.stdout).not.toContain(leakSecret);
      expect(runDiagOutSwallowSalt.stderr).not.toContain(leakSecret);

      const runAbschnittSwallowSalt = runCli(["extract", sqlitePath, "--abschnitt", `--salt=${leakSecret}`]);
      expect(runAbschnittSwallowSalt.status).not.toBe(0);
      expect(runAbschnittSwallowSalt.stdout).not.toContain(leakSecret);
      expect(runAbschnittSwallowSalt.stderr).not.toContain(leakSecret);

      // 7f) --salt selbst akzeptiert weiterhin Salts mit führendem '-'
      const dashSalt = "-GeheimerSaltMitMinus-2026!";
      const outDash = path.join(tmpDir, "out-dash.json");
      const runDashSalt = runCli(["extract", sqlitePath, "-o", outDash, "--salt", dashSalt]);
      expect(runDashSalt.status).toBe(0);
      expect(runDashSalt.stdout).not.toContain(dashSalt);
      expect(runDashSalt.stderr).not.toContain(dashSalt);
      expect(JSON.parse(fs.readFileSync(outDash, "utf-8")).teilgruppen_bf_salt_fingerprint).toBe(
        berechneSaltFingerabdruck(dashSalt),
      );

      const outDashEq = path.join(tmpDir, "out-dash-eq.json");
      const runDashSaltEq = runCli(["extract", `--salt=${dashSalt}`, "-o", outDashEq, sqlitePath]);
      expect(runDashSaltEq.status).toBe(0);
      expect(runDashSaltEq.stdout).not.toContain(dashSalt);
      expect(runDashSaltEq.stderr).not.toContain(dashSalt);
      expect(JSON.parse(fs.readFileSync(outDashEq, "utf-8")).teilgruppen_bf_salt_fingerprint).toBe(
        berechneSaltFingerabdruck(dashSalt),
      );

      // 8. diagnose weist --salt und --salt-file explizit ab (ohne Klartext-Leak)
      const runDiagSalt = runCli(["diagnose", sqlitePath, "--salt", leakSecret]);
      expect(runDiagSalt.status).not.toBe(0);
      expect(runDiagSalt.stderr).toContain("extract");
      expect(runDiagSalt.stdout).not.toContain(leakSecret);
      expect(runDiagSalt.stderr).not.toContain(leakSecret);

      const runDiagSaltEq = runCli(["diagnose", sqlitePath, `--salt=${leakSecret}`]);
      expect(runDiagSaltEq.status).not.toBe(0);
      expect(runDiagSaltEq.stderr).toContain("extract");
      expect(runDiagSaltEq.stdout).not.toContain(leakSecret);
      expect(runDiagSaltEq.stderr).not.toContain(leakSecret);

      const runDiagSaltFile = runCli(["diagnose", sqlitePath, "--salt-file", saltFilePath]);
      expect(runDiagSaltFile.status).not.toBe(0);
      expect(runDiagSaltFile.stderr).toContain("extract");
      expect(runDiagSaltFile.stdout).not.toContain(saltB);
      expect(runDiagSaltFile.stderr).not.toContain(saltB);

      // diagnose funktioniert weiterhin, auch wenn FACHWERK_BF_SALT in der Umgebung gesetzt ist
      const runDiagEnv = runCli(["diagnose", sqlitePath], { FACHWERK_BF_SALT: saltA });
      expect(runDiagEnv.status).toBe(0);
      expect(runDiagEnv.stdout).not.toContain(saltA);
      expect(runDiagEnv.stderr).not.toContain(saltA);

      // 9. CLI-Negativtests: zu kurzes FACHWERK_BF_SALT, --salt=, leeres --salt, leere/kurze/Verzeichnis---salt-file
      const kurzerEnvSalt = "kurzEnvSalt123";
      const runShortEnv = runCli(["extract", sqlitePath, "-o", path.join(tmpDir, "out-short-env.json")], {
        FACHWERK_BF_SALT: kurzerEnvSalt,
      });
      expect(runShortEnv.status).not.toBe(0);
      expect(runShortEnv.stderr).toMatch(/mindestens 16 Zeichen/);
      expect(runShortEnv.stdout).not.toContain(kurzerEnvSalt);
      expect(runShortEnv.stderr).not.toContain(kurzerEnvSalt);

      const runEmptySaltEq = runCli(["extract", sqlitePath, "--salt="], { FACHWERK_BF_SALT: saltA });
      expect(runEmptySaltEq.status).not.toBe(0);
      expect(runEmptySaltEq.stderr).toContain("darf nicht leer sein");
      expect(runEmptySaltEq.stdout).not.toContain(saltA);
      expect(runEmptySaltEq.stderr).not.toContain(saltA);

      const runEmptySaltVal = runCli(["extract", sqlitePath, "--salt", "   "], { FACHWERK_BF_SALT: saltA });
      expect(runEmptySaltVal.status).not.toBe(0);
      expect(runEmptySaltVal.stderr).toContain("darf nicht leer sein");
      expect(runEmptySaltVal.stdout).not.toContain(saltA);
      expect(runEmptySaltVal.stderr).not.toContain(saltA);

      const runMissingSaltVal = runCli(["extract", sqlitePath, "--salt"]);
      expect(runMissingSaltVal.status).not.toBe(0);
      expect(runMissingSaltVal.stderr).toContain("erfordert einen Wert");

      // 9b) --salt darf keine bekannten CLI-Flags als Salt-Wert verschlucken
      const outSwallow = path.join(tmpDir, "sollte-nicht-existieren.json");
      for (const flagArgs of [
        ["extract", sqlitePath, "--salt", `-o=${outSwallow}`],
        ["extract", sqlitePath, "--salt", `--out=${outSwallow}`],
        ["extract", sqlitePath, "--salt", `--salt-file=${saltFilePath}`],
        ["extract", sqlitePath, "--salt", "--abschnitt=1"],
        ["extract", sqlitePath, "--salt", "--help"],
        ["extract", sqlitePath, "--salt", "-h"],
      ]) {
        const res = runCli(flagArgs);
        expect(res.status).not.toBe(0);
        expect(res.stderr).toContain("erfordert einen Wert");
        expect(res.stderr).not.toContain(outSwallow);
        expect(res.stderr).not.toContain(saltFilePath);
        expect(fs.existsSync(outSwallow)).toBe(false);
      }

      // 9c) Keine Klartext-Salt-Leaks bei verwechseltem --salt-file oder vertipptem Flag (-salt<GEHEIM>, --slat<GEHEIM>)
      const geheimeEingabe = "GEHEIMER_SALT_2026_KEIN_LEAK";
      for (const leakArgs of [
        ["extract", sqlitePath, "--salt-file", geheimeEingabe],
        ["extract", sqlitePath, `-salt${geheimeEingabe}`],
        ["extract", sqlitePath, `--slat${geheimeEingabe}`],
      ]) {
        const res = runCli(leakArgs);
        expect(res.status).not.toBe(0);
        expect(res.stdout).not.toContain(geheimeEingabe);
        expect(res.stderr).not.toContain(geheimeEingabe);
      }

      // 9d) Salt-Datei: Größenlimit (> 4 KiB) und Binär-/Nullbyte-Schutz (z. B. versehentliche .sqlite-Datei)
      const hugeSaltFile = path.join(tmpDir, "huge-salt.txt");
      const hugeMarker = "HUGE_SALT_MARKER_XYZ_2026";
      fs.writeFileSync(hugeSaltFile, `${hugeMarker}${"x".repeat(5000)}`, "utf-8");
      const runHugeSaltFile = runCli(["extract", sqlitePath, "--salt-file", hugeSaltFile]);
      expect(runHugeSaltFile.status).not.toBe(0);
      expect(runHugeSaltFile.stderr).toContain("zu groß");
      expect(runHugeSaltFile.stderr).not.toContain(hugeSaltFile);
      expect(runHugeSaltFile.stderr).not.toContain(hugeMarker);

      const binSaltFile = path.join(tmpDir, "bin-salt.dat");
      fs.writeFileSync(binSaltFile, Buffer.from("SQLite format 3\0geheimer-inhalt-bin-2026"));
      const runBinSaltFile = runCli(["extract", sqlitePath, "--salt-file", binSaltFile]);
      expect(runBinSaltFile.status).not.toBe(0);
      expect(runBinSaltFile.stderr).toContain("Nullbytes");
      expect(runBinSaltFile.stderr).not.toContain(binSaltFile);
      expect(runBinSaltFile.stderr).not.toContain("geheimer-inhalt-bin-2026");

      const emptySaltFile = path.join(tmpDir, "empty-salt.txt");
      fs.writeFileSync(emptySaltFile, "   \n", "utf-8");
      const runEmptySaltFile = runCli(["extract", sqlitePath, "--salt-file", emptySaltFile], {
        FACHWERK_BF_SALT: saltA,
      });
      expect(runEmptySaltFile.status).not.toBe(0);
      expect(runEmptySaltFile.stderr).toContain("Salt-Datei ist leer");
      expect(runEmptySaltFile.stderr).not.toContain(emptySaltFile);
      expect(runEmptySaltFile.stdout).not.toContain(saltA);
      expect(runEmptySaltFile.stderr).not.toContain(saltA);

      const shortSaltFile = path.join(tmpDir, "short-salt.txt");
      const kurzerDateiSalt = "kurzDateiSalt1";
      fs.writeFileSync(shortSaltFile, `${kurzerDateiSalt}\n`, "utf-8");
      const runShortSaltFile = runCli(["extract", sqlitePath, "--salt-file", shortSaltFile]);
      expect(runShortSaltFile.status).not.toBe(0);
      expect(runShortSaltFile.stderr).toMatch(/mindestens 16 Zeichen/);
      expect(runShortSaltFile.stdout).not.toContain(kurzerDateiSalt);
      expect(runShortSaltFile.stderr).not.toContain(kurzerDateiSalt);

      const runDirSaltFile = runCli(["extract", sqlitePath, "--salt-file", tmpDir]);
      expect(runDirSaltFile.status).not.toBe(0);
      expect(runDirSaltFile.stderr).toContain("keine reguläre Datei");
      expect(runDirSaltFile.stderr).not.toContain(tmpDir);

      const runEmptySaltFileArg = runCli(["extract", sqlitePath, "--salt-file="]);
      expect(runEmptySaltFileArg.status).not.toBe(0);
      expect(runEmptySaltFileArg.stderr).toContain("erfordert einen Dateipfad");

      // 9e) Diagnosemodus zählt bei Teilgruppen keine irreführende TEILGRUPPEN_BF_OHNE_SALT-Warnung mit
      const paketOhneSalt = await extrahiereAusDateiNode(sqlitePath, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
      expect(paketOhneSalt.warnungen.some((w) => w.code === "TEILGRUPPEN_BF_OHNE_SALT")).toBe(true);
      const diagnoseBericht = await diagnoseAusDateiNode(sqlitePath, { erzeugtAm: "2026-10-15T10:00:00.000Z" });
      const erwarteteZurKenntnis = paketOhneSalt.warnungen.filter(
        (w) => w.kategorie === "zur_kenntnis" && w.code !== "TEILGRUPPEN_BF_OHNE_SALT",
      ).length;
      expect(diagnoseBericht.warnungen_anzahl.zur_kenntnis).toBe(erwarteteZurKenntnis);

      // 10. usage()-Dokumentation ohne widersprüchliche Priorität 1/2
      const runUsage = runCli([]);
      expect(runUsage.status).not.toBe(0);
      expect(runUsage.stderr).not.toContain("Priorität 1");
      expect(runUsage.stderr).not.toContain("Priorität 2");
      expect(runUsage.stderr).toContain("schließen sich gegenseitig aus");
      expect(runUsage.stderr).toContain("FACHWERK_BF_SALT");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("webSha256 fällt ohne crypto.subtle (Non-Secure-Context) bit-identisch auf Pure-JS sha256Bytes zurück", async () => {
    const proben = ["", "abc", "Fachwerk-Prüfung äöüß €", "a".repeat(200)];
    // Normalpfad mit crypto.subtle
    for (const text of proben) {
      const erwartet = crypto.createHash("sha256").update(text, "utf-8").digest("hex");
      expect(await webSha256(text)).toBe(erwartet);
    }
    // Non-Secure-Context ohne crypto.subtle
    const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", {
      value: { subtle: undefined },
      configurable: true,
      writable: true,
    });
    try {
      for (const text of proben) {
        const erwartet = crypto.createHash("sha256").update(text, "utf-8").digest("hex");
        expect(await webSha256(text)).toBe(erwartet);
      }
    } finally {
      if (origCryptoDesc) {
        Object.defineProperty(globalThis, "crypto", origCryptoDesc);
      }
    }
  });
});
