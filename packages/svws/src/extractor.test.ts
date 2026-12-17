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

    CREATE TABLE EigeneSchule_Jahrgaenge (ID INTEGER PRIMARY KEY, InternKrz TEXT, ASDJahrgang TEXT, SekStufe TEXT);
    INSERT INTO EigeneSchule_Jahrgaenge VALUES (1, '07', '07', 'SI');
    INSERT INTO EigeneSchule_Jahrgaenge VALUES (2, 'Q1', 'Q1', 'SII');

    CREATE TABLE K_Lehrer (ID INTEGER PRIMARY KEY, GU_ID TEXT, Kuerzel TEXT, Nachname TEXT, Vorname TEXT, PersonTyp TEXT, Amtsbezeichnung TEXT, DatumZugang TEXT, DatumAbgang TEXT, GrundAbgang TEXT, Sichtbar TEXT);
    INSERT INTO K_Lehrer VALUES (101, 'gu-101', 'HOF', 'Hoffmann', 'Alex', 'LEHRKRAFT', 'OStR', '2005-08-01', NULL, NULL, '+');
    INSERT INTO K_Lehrer VALUES (102, 'gu-102', 'DEM', 'Demir', 'Derya', 'LEHRKRAFT', 'StR', '2012-08-01', NULL, NULL, '+');

    CREATE TABLE LehrerAbschnittsdaten (ID INTEGER PRIMARY KEY, Lehrer_ID INTEGER, Schuljahresabschnitts_ID INTEGER, Rechtsverhaeltnis TEXT, Beschaeftigungsart TEXT, Einsatzstatus TEXT, StammschulNr TEXT, PflichtstdSoll REAL);
    INSERT INTO LehrerAbschnittsdaten VALUES (201, 101, 10, 'L', 'V', '*', '999002', 25.5);
    INSERT INTO LehrerAbschnittsdaten VALUES (202, 102, 10, 'L', 'V', '*', '999002', 25.0);

    CREATE TABLE LehrerEntlastung (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, EntlastungsgrundKrz TEXT, EntlastungStd REAL);
    INSERT INTO LehrerEntlastung VALUES (1, 201, '200', 3.0); -- Altersermäßigung -> ermaessigung_ch (Grund bleibt im Extraktor!)

    CREATE TABLE LehrerMehrleistung (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, MehrleistungsgrundKrz TEXT, MehrleistungStd REAL);
    INSERT INTO LehrerMehrleistung VALUES (1, 202, '150', 0.5); -- Aufrundung -> umfang_ch (25.0 + 0.5 = 25.5!)

    CREATE TABLE LehrerAnrechnung (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, AnrechnungsgrundKrz TEXT, AnrechnungStd REAL);
    INSERT INTO LehrerAnrechnung VALUES (1, 201, '910', 1.0);
    INSERT INTO LehrerAnrechnung VALUES (2, 202, '945', 2.0); -- 945 darf nicht in Anrechnungs-Summe zählen!

    CREATE TABLE LehrerPersonaldatenLehramt (ID INTEGER PRIMARY KEY, Lehrer_ID INTEGER, Lehramt_Katalog_ID INTEGER);
    INSERT INTO LehrerPersonaldatenLehramt VALUES (1, 101, 97); -- Gymnasium
    INSERT INTO LehrerPersonaldatenLehramt VALUES (2, 102, 97);

    CREATE TABLE LehrerPersonaldatenLehramtLehrbefaehigung (ID INTEGER PRIMARY KEY, Lehreramt_ID INTEGER, Lehrbefaehigung_Katalog_ID INTEGER, LehrbefaehigungAnerkennung_Katalog_ID INTEGER);
    INSERT INTO LehrerPersonaldatenLehramtLehrbefaehigung VALUES (1, 1, 183, 1); -- 183 = CH
    INSERT INTO LehrerPersonaldatenLehramtLehrbefaehigung VALUES (2, 2, 183, 1); -- 183 = CH

    CREATE TABLE Klassen (ID INTEGER PRIMARY KEY, Schuljahresabschnitts_ID INTEGER, Klasse TEXT, Jahrgang_ID INTEGER, VKlasse TEXT);
    INSERT INTO Klassen VALUES (301, 10, '07a', 1, '06a');

    CREATE TABLE KlassenLehrer (Klassen_ID INTEGER, Lehrer_ID INTEGER, Reihenfolge INTEGER);
    INSERT INTO KlassenLehrer VALUES (301, 102, 1);

    CREATE TABLE Schueler (ID INTEGER PRIMARY KEY, Status INTEGER, Geloescht TEXT, Name TEXT);
    INSERT INTO Schueler VALUES (1, 2, '-', 'GEHEIMER_SCHUELERNAME_1');
    INSERT INTO Schueler VALUES (2, 2, '-', 'GEHEIMER_SCHUELERNAME_2');
    INSERT INTO Schueler VALUES (3, 2, '+', 'GELOESCHTER_SCHUELER_3'); -- muss rausgefiltert werden!

    CREATE TABLE SchuelerLernabschnittsdaten (ID INTEGER PRIMARY KEY, Schueler_ID INTEGER, Schuljahresabschnitts_ID INTEGER, WechselNr INTEGER, Klassen_ID INTEGER);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (401, 1, 10, 0, 301);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (402, 2, 10, 0, 301);
    INSERT INTO SchuelerLernabschnittsdaten VALUES (403, 3, 10, 0, 301);

    CREATE TABLE SchuelerLeistungsdaten (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, Fach_ID INTEGER, KursartAllg TEXT, Kurs_ID INTEGER, Fachlehrer_ID INTEGER, Wochenstunden REAL, AbschlussJahrgang TEXT, VorherAbgeschl TEXT, SchulNr TEXT, Zusatzkraft_ID INTEGER, WochenstdZusatzkraft REAL);
    INSERT INTO SchuelerLeistungsdaten VALUES (501, 401, 1, 'PUK', NULL, 102, 2.0, NULL, '-', NULL, 101, 1.0);
    INSERT INTO SchuelerLeistungsdaten VALUES (502, 402, 1, 'PUK', NULL, 102, 2.0, NULL, '-', NULL, 101, 1.0);
    INSERT INTO SchuelerLeistungsdaten VALUES (503, 403, 1, 'PUK', NULL, 102, 2.0, NULL, '-', NULL, NULL, NULL); -- gelöschter Schüler

    CREATE TABLE Kurse (ID INTEGER PRIMARY KEY, Schuljahresabschnitts_ID INTEGER, KurzBez TEXT, Jahrgang_ID INTEGER, ASDJahrgang TEXT, Fach_ID INTEGER, KursartAllg TEXT, WochenStd REAL, WochenstdKL REAL, Lehrer_ID INTEGER, Schienen TEXT, EpochU TEXT, SchulNr TEXT);
    INSERT INTO Kurse VALUES (601, 10, 'CH-LK1', 2, 'Q1', 1, 'LK', 5.0, 5.0, 101, '1', '-', NULL);

    CREATE TABLE KursLehrer (Kurs_ID INTEGER, Lehrer_ID INTEGER, Anteil REAL);
    CREATE TABLE Kurs_Schueler (Kurs_ID INTEGER, Schueler_ID INTEGER, LernabschnittWechselNr INTEGER);
    INSERT INTO Kurs_Schueler VALUES (601, 1, 0);
    INSERT INTO Kurs_Schueler VALUES (601, 2, 0);

    CREATE TABLE K_Schulfunktionen (ID INTEGER PRIMARY KEY, Bezeichnung TEXT, Sichtbar TEXT);
    CREATE TABLE LehrerFunktionen (ID INTEGER PRIMARY KEY, Abschnitt_ID INTEGER, Funktion_ID INTEGER);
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

      // Datenschutz-Garantie: weder Credentials noch Schülernamen noch Einzelgründe im Paket!
      const serialized = JSON.stringify(pktNode);
      expect(serialized).not.toContain("GEHEIMER_HASH");
      expect(serialized).not.toContain("GEHEIMER_SCHUELERNAME");
      expect(serialized).not.toContain("GELOESCHTER_SCHUELER");
      expect(serialized).not.toContain("EntlastungsgrundKrz");

      // Fachliche Prüfpunkte:
      // - 2 Schüler in Klasse 07a (gelöschter Schüler 3 gefiltert!)
      expect(pktNode.jahrgaenge[0]?.schuelerzahl).toBe(2);
      // - Mehrleistung 150 (Aufrundung +0,5) auf Umfang addiert -> DEM = 25,5 Std.
      const demKap = pktNode.kapazitaeten.find((k) => k.svws_lehrer_id === 102);
      expect(demKap?.umfang_ch).toBe(toCentihours(25.5));
      // - Minderleistung 200 -> HOF Ermäßigung 3,0 Std.
      const hofKap = pktNode.kapazitaeten.find((k) => k.svws_lehrer_id === 101);
      expect(hofKap?.ermaessigung_ch).toBe(toCentihours(3.0));
      // - Anrechnung ohne Schlüssel 945 = 1,0 Std.
      expect(pktNode.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch).toBe(toCentihours(1.0));
      // - Unterricht: 5 Std. CH-LK1 (HOF) + 2 Std. 07a CH (DEM) + 1 Std. Doppelbesetzung (HOF) = 8,0 Std.
      expect(pktNode.summenprobe_quelle.unterricht_deputat_gesamt_ch).toBe(toCentihours(8.0));

      // Diagnosemodus enthält keinerlei Namen oder Kürzel!
      const diag = await diagnoseAusDateiNode(sqlitePath, { erzeugtAm: fixZeit });
      const diagStr = JSON.stringify(diag);
      expect(diagStr).not.toContain("Hoffmann");
      expect(diagStr).not.toContain("Demir");
      expect(diagStr).not.toContain("HOF");
      expect(diag.zaehlungen.lehrkraefte_im_abschnitt).toBe(2);
      expect(diag.zaehlungen.kurse_im_abschnitt).toBe(1);
      expect(diag.zaehlungen.klassenverband_gruppen).toBe(1);

      // Durchstich: Prüfliste + Summenprobe + Import in Kern-DB + Fachbilanz + Kollegium
      const conn = openFachwerkDb(":memory:");
      try {
        const pruef = erstelleImportPruefliste(conn.db, pktNode);
        expect(pruef.summenprobe.ok).toBe(true);
        expect(pruef.zusammenfassung.ist_erstimport).toBe(true);

        const imp = uebernehmeImportPaket(conn, pktNode, { uebungsdaten: true });
        expect(imp.personen).toBe(2);
        expect(imp.lerngruppen).toBe(2);

        const abzug = ladePlanAbzugAusDb(conn.db);
        const bilanz = berechneFachbilanz(abzug, "2026/27-1");
        const chSek1 = bilanz.find((b) => b.stufe === "Sek I" && b.fach_kuerzel === "CH");
        const chSek2 = bilanz.find((b) => b.stufe === "Sek II" && b.fach_kuerzel === "CH");
        expect(chSek1?.ist_ch).toBe(toCentihours(2));
        expect(chSek1?.doppelbesetzung_ch).toBe(toCentihours(1));
        expect(chSek2?.ist_ch).toBe(toCentihours(5));

        const kollegium = berechneKollegiumListe(abzug, "2026/27-1");
        expect(kollegium).toHaveLength(2);
      } finally {
        conn.sqlite.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
