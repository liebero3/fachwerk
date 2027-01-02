import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  aenderungsprotokoll,
  openFachwerkDb,
  person,
  portal_kopplungscode,
  portal_verbindung,
  rueckmeldung,
  svws_berichtigung,
  user,
  vereinbarung,
  wunsch,
} from "@fachwerk/schema";
import {
  bereinigeAbgelaufeneSicherungen,
  bewerteSicherungsAufbewahrung,
  erstelleD1D2Statusbericht,
  Fachfehler,
  importiereMusterschuleJson,
  klassifiziereSicherungsHerkunft,
  leseSicherungsDateien,
  loescheSicherungSicher,
  parseAufbewahrungTageQuery,
  type SicherungsDateiInfo,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");

function erstelleTempBackupOrdner(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "fachwerk-betrieb-d1d2-"));
}

function schreibeBackupDatei(dir: string, name: string, alterTage: number, jetztMs: number, inhalt = "sqlite-test") {
  const fullPath = path.join(dir, name);
  fs.writeFileSync(fullPath, inhalt);
  const mtime = new Date(jetztMs - alterTage * 86_400_000);
  fs.utimesSync(fullPath, mtime, mtime);
  return fullPath;
}

function erwarteFachfehler(fn: () => unknown, erwarteterStatus: number, erwarteterCode?: string) {
  try {
    fn();
    expect.fail(`Erwarteter Fachfehler mit Status ${erwarteterStatus} wurde nicht geworfen.`);
  } catch (err) {
    expect(err).toBeInstanceOf(Fachfehler);
    expect((err as Fachfehler).status).toBe(erwarteterStatus);
    if (erwarteterCode) {
      expect((err as Fachfehler).code).toBe(erwarteterCode);
    }
  }
}

describe("@fachwerk/fach – H2-Betrieb, Sicherungs-Aufbewahrung & D1/D2-Datenschutz", () => {
  it("klassifiziert Sicherungsherkunft anhand der Dateinamenpräfixe", () => {
    expect(klassifiziereSicherungsHerkunft("sicherung-2026-12-01.sqlite")).toMatchObject({
      herkunft: "manuell",
      kategorie: "manuell",
    });
    expect(klassifiziereSicherungsHerkunft("sicherungspunkt-uv-2026-12-01.sqlite")).toMatchObject({
      herkunft: "manuell",
      kategorie: "manuell",
    });
    expect(klassifiziereSicherungsHerkunft("vor-import-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_import",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("vor-uv-fassung-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_uv_fassung",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("vor-uebergang-planung-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_uebergang_planung",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("vor-gvp-fassung-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_gvp_fassung",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("vor-variante-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_variante",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("vor-portal-sync-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_portal_sync",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("vor-portal-rueck-2026-12-01.sqlite")).toMatchObject({
      herkunft: "vor_portal_sync",
      kategorie: "automatisch",
    });
    expect(klassifiziereSicherungsHerkunft("fachwerk-backup-2026-12-01.sqlite")).toMatchObject({
      herkunft: "sonstige",
      kategorie: "sonstige",
    });
  });

  it("schützt die neuesten 3 Sicherungen selbst dann, wenn alle älter als 30 Tage sind", () => {
    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    const tag = (tageVorher: number) => new Date(jetzt.getTime() - tageVorher * 86_400_000).toISOString();

    const nurDreiAlte: SicherungsDateiInfo[] = [
      { name: "sicherung-alt-1.sqlite", sizeBytes: 1000, modifiedAt: tag(40) },
      { name: "vor-import-alt-2.sqlite", sizeBytes: 2000, modifiedAt: tag(55) },
      { name: "vor-gvp-fassung-alt-3.sqlite", sizeBytes: 3000, modifiedAt: tag(90) },
    ];
    const bew3 = bewerteSicherungsAufbewahrung(nurDreiAlte, { jetzt });
    expect(bew3.aufbewahrungTage).toBe(30);
    expect(bew3.mindestBehalten).toBe(3);
    expect(bew3.geschuetzteNamen).toEqual([
      "sicherung-alt-1.sqlite",
      "vor-import-alt-2.sqlite",
      "vor-gvp-fassung-alt-3.sqlite",
    ]);
    expect(bew3.abgelaufenAnzahl).toBe(0);
    expect(bew3.eintraege.every((e) => e.geschuetzt && !e.abgelaufen && !e.loeschbar && e.ueberFrist)).toBe(true);
    expect(bew3.gesamtBytes).toBe(6000);
    expect(bew3.aeltesteSicherung).toBe(tag(90));

    // Bei 5 alten Sicherungen bleiben die neuesten 3 geschützt, genau 2 gelten als abgelaufen
    const fuenfAlte: SicherungsDateiInfo[] = [
      ...nurDreiAlte,
      { name: "vor-variante-alt-4.sqlite", sizeBytes: 4000, modifiedAt: tag(100) },
      { name: "vor-uv-fassung-alt-5.sqlite", sizeBytes: 5000, modifiedAt: tag(120) },
    ];
    const bew5 = bewerteSicherungsAufbewahrung(fuenfAlte, { jetzt });
    expect(bew5.geschuetzteNamen).toHaveLength(3);
    expect(bew5.abgelaufenAnzahl).toBe(2);
    expect(bew5.abgelaufeneNamen).toEqual(["vor-variante-alt-4.sqlite", "vor-uv-fassung-alt-5.sqlite"]);
    expect(bew5.eintraege[3]).toMatchObject({ geschuetzt: false, abgelaufen: true, loeschbar: true });
    expect(bew5.eintraege[4]).toMatchObject({ geschuetzt: false, abgelaufen: true, loeschbar: true });

    // Ungültige Optionen abweisen
    erwarteFachfehler(() => bewerteSicherungsAufbewahrung([], { aufbewahrungTage: 6 }), 400);
    erwarteFachfehler(() => bewerteSicherungsAufbewahrung([], { aufbewahrungTage: 366 }), 400);
    erwarteFachfehler(() => bewerteSicherungsAufbewahrung([], { aufbewahrungTage: 14.5 }), 400);
    erwarteFachfehler(() => bewerteSicherungsAufbewahrung([], { mindestBehalten: 0 }), 400);
  });

  it("führt Einzel-Löschung und Sammelbereinigung sicher durch und protokolliert im aenderungsprotokoll", () => {
    const tmpDir = erstelleTempBackupOrdner();
    const conn = openFachwerkDb(":memory:");
    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    const jetztMs = jetzt.getTime();
    try {
      schreibeBackupDatei(tmpDir, "sicherung-neu-1.sqlite", 1, jetztMs, "a".repeat(100));
      schreibeBackupDatei(tmpDir, "vor-import-neu-2.sqlite", 5, jetztMs, "b".repeat(200));
      schreibeBackupDatei(tmpDir, "vor-uv-fassung-neu-3.sqlite", 10, jetztMs, "c".repeat(300));
      schreibeBackupDatei(tmpDir, "vor-variante-mittel-4.sqlite", 20, jetztMs, "d".repeat(400));
      schreibeBackupDatei(tmpDir, "vor-gvp-fassung-alt-5.sqlite", 45, jetztMs, "e".repeat(500));
      schreibeBackupDatei(tmpDir, "vor-portal-sync-alt-6.sqlite", 60, jetztMs, "f".repeat(600));

      // Einzel-Löschung einer nicht geschützten Datei
      const einzel = loescheSicherungSicher(tmpDir, "vor-variante-mittel-4.sqlite", {
        conn,
        benutzer_kennung: "sl@schule.test",
        jetzt,
      });
      expect(einzel).toEqual({
        geloescht: ["vor-variante-mittel-4.sqlite"],
        verbleibend: 5,
        freigegebenBytes: 400,
      });
      expect(fs.existsSync(path.join(tmpDir, "vor-variante-mittel-4.sqlite"))).toBe(false);

      // Sammelbereinigung abgelaufener Sicherungen (> 30 Tage)
      const sammel = bereinigeAbgelaufeneSicherungen(tmpDir, {
        aufbewahrungTage: 30,
        conn,
        benutzer_kennung: "sl@schule.test",
        jetzt,
      });
      expect(sammel.geloescht.sort()).toEqual([
        "vor-gvp-fassung-alt-5.sqlite",
        "vor-portal-sync-alt-6.sqlite",
      ]);
      expect(sammel.verbleibend).toBe(3);
      expect(sammel.freigegebenBytes).toBe(1100);
      expect(leseSicherungsDateien(tmpDir).map((d) => d.name)).toEqual([
        "sicherung-neu-1.sqlite",
        "vor-import-neu-2.sqlite",
        "vor-uv-fassung-neu-3.sqlite",
      ]);

      // Selbst wenn die verbleibenden 3 Dateien 50 Tage alt wären: Bereinigung löscht 0!
      const zukunft = new Date(jetztMs + 50 * 86_400_000);
      const leer = bereinigeAbgelaufeneSicherungen(tmpDir, {
        aufbewahrungTage: 30,
        conn,
        benutzer_kennung: "sl@schule.test",
        jetzt: zukunft,
      });
      expect(leer.geloescht).toEqual([]);
      expect(leer.verbleibend).toBe(3);

      // Änderungsprotokoll prüfen
      const logs = conn.db.select().from(aenderungsprotokoll).all();
      expect(logs).toHaveLength(2);
      expect(logs[0]).toMatchObject({
        tabelle: "backup",
        datensatz_id: "vor-variante-mittel-4.sqlite",
        aktion: "sicherung_geloescht",
      });
      expect(logs[1]).toMatchObject({
        tabelle: "backup",
        datensatz_id: "bereinigung",
        aktion: "sicherungen_bereinigt",
      });
      expect(JSON.parse(logs[1]!.neu_wert_json!)).toMatchObject({
        verbleibend: 3,
        aufbewahrungTage: 30,
        mindestBehalten: 3,
      });
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("weist Path-Traversal, Nicht-.sqlite-Dateien, Symlinks und Löschen geschützter Sicherungen ab", () => {
    const rootTmp = erstelleTempBackupOrdner();
    const backupDir = path.join(rootTmp, "backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const aussenDb = path.join(rootTmp, "fachwerk.sqlite");
    fs.writeFileSync(aussenDb, "PRODUKTIV-DB");

    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    const jetztMs = jetzt.getTime();
    try {
      schreibeBackupDatei(backupDir, "sicherung-1.sqlite", 1, jetztMs);
      schreibeBackupDatei(backupDir, "sicherung-2.sqlite", 2, jetztMs);
      schreibeBackupDatei(backupDir, "sicherung-3.sqlite", 3, jetztMs);
      schreibeBackupDatei(backupDir, "sicherung-4.sqlite", 40, jetztMs);
      fs.writeFileSync(path.join(backupDir, "notiz.txt"), "kein backup");
      fs.mkdirSync(path.join(backupDir, "ordner.sqlite"));
      fs.symlinkSync(aussenDb, path.join(backupDir, "link-aussen.sqlite"));
      fs.symlinkSync(path.join(backupDir, "sicherung-4.sqlite"), path.join(backupDir, "link-innen.sqlite"));

      // leseSicherungsDateien ignoriert Symlinks, Ordner und Nicht-.sqlite-Dateien
      expect(leseSicherungsDateien(backupDir).map((d) => d.name)).toEqual([
        "sicherung-1.sqlite",
        "sicherung-2.sqlite",
        "sicherung-3.sqlite",
        "sicherung-4.sqlite",
      ]);

      // 1) Path-Traversal -> 400, äußere Datei bleibt unberührt
      for (const boese of [
        "../fachwerk.sqlite",
        "../../etc/passwd",
        "sub/sicherung-4.sqlite",
        "sub\\sicherung-4.sqlite",
        "sicherung..4.sqlite",
        ".versteckt.sqlite",
        "",
      ]) {
        erwarteFachfehler(() => loescheSicherungSicher(backupDir, boese, { jetzt }), 400);
      }
      expect(fs.existsSync(aussenDb)).toBe(true);

      // 2) Nicht-.sqlite-Dateien -> 400, Datei bleibt erhalten
      for (const fremd of ["notiz.txt", "sicherung-4.sqlite.bak", "sicherung-4.db"]) {
        erwarteFachfehler(() => loescheSicherungSicher(backupDir, fremd, { jetzt }), 400);
      }
      expect(fs.existsSync(path.join(backupDir, "notiz.txt"))).toBe(true);

      // 3) Symlinks & Verzeichnis mit .sqlite-Endung -> 400, Ziel & Link bleiben unberührt
      erwarteFachfehler(() => loescheSicherungSicher(backupDir, "link-aussen.sqlite", { jetzt }), 400);
      erwarteFachfehler(() => loescheSicherungSicher(backupDir, "link-innen.sqlite", { jetzt }), 400);
      erwarteFachfehler(() => loescheSicherungSicher(backupDir, "ordner.sqlite", { jetzt }), 400);
      expect(fs.existsSync(aussenDb)).toBe(true);
      expect(fs.lstatSync(path.join(backupDir, "link-aussen.sqlite")).isSymbolicLink()).toBe(true);
      expect(fs.existsSync(path.join(backupDir, "sicherung-4.sqlite"))).toBe(true);

      // 4) Geschützte neueste 3 Sicherungen -> 409!
      for (const geschuetzt of ["sicherung-1.sqlite", "sicherung-2.sqlite", "sicherung-3.sqlite"]) {
        erwarteFachfehler(() => loescheSicherungSicher(backupDir, geschuetzt, { jetzt }), 409);
        expect(fs.existsSync(path.join(backupDir, geschuetzt))).toBe(true);
      }

      // 5) Nicht existierende Datei -> 404
      erwarteFachfehler(() => loescheSicherungSicher(backupDir, "nicht-da.sqlite", { jetzt }), 404);

      // 6) Nach Löschen der 4. Datei verweigert Mindestschutz das Löschen jeder der 3 übrigen
      expect(loescheSicherungSicher(backupDir, "sicherung-4.sqlite", { jetzt }).verbleibend).toBe(3);
      erwarteFachfehler(() => loescheSicherungSicher(backupDir, "sicherung-3.sqlite", { jetzt }), 409);
    } finally {
      fs.rmSync(rootTmp, { recursive: true, force: true });
    }
  });

  it("parst den Query-Parameter aufbewahrungTage streng im Bereich 7–365", () => {
    expect(parseAufbewahrungTageQuery(new URLSearchParams(""))).toBeUndefined();
    expect(parseAufbewahrungTageQuery(new URLSearchParams("aufbewahrungTage="))).toBeUndefined();
    expect(parseAufbewahrungTageQuery(new URLSearchParams("aufbewahrungTage=7"))).toBe(7);
    expect(parseAufbewahrungTageQuery(new URLSearchParams("aufbewahrungTage=365"))).toBe(365);
    expect(parseAufbewahrungTageQuery("90")).toBe(90);
    for (const schlecht of ["6", "366", "0", "-10", "14.5", "abc"]) {
      erwarteFachfehler(
        () => parseAufbewahrungTageQuery(new URLSearchParams(`aufbewahrungTage=${schlecht}`)),
        400,
        "UNGUELTIGE_AUFBEWAHRUNGSFRIST",
      );
    }
  });

  it("bewahrt bei Teilfehler nach erstem unlink das Änderungsprotokoll und behandelt ENOENT sauber", () => {
    const tmpDir = erstelleTempBackupOrdner();
    const conn = openFachwerkDb(":memory:");
    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    const jetztMs = jetzt.getTime();
    try {
      // Fall 1: Teilfehler beim 2. Kandidaten -> 1. Löschung bleibt im Änderungsprotokoll committed!
      schreibeBackupDatei(tmpDir, "sicherung-neu-1.sqlite", 1, jetztMs, "a".repeat(100));
      schreibeBackupDatei(tmpDir, "sicherung-neu-2.sqlite", 2, jetztMs, "b".repeat(100));
      schreibeBackupDatei(tmpDir, "sicherung-neu-3.sqlite", 3, jetztMs, "c".repeat(100));
      const alt5Path = schreibeBackupDatei(tmpDir, "vor-gvp-fassung-alt-5.sqlite", 45, jetztMs, "d".repeat(250));
      const alt6Path = schreibeBackupDatei(tmpDir, "vor-portal-sync-alt-6.sqlite", 60, jetztMs, "e".repeat(350));

      const realUnlink = fs.unlinkSync.bind(fs);
      const teilfehlerSpy = vi.spyOn(fs, "unlinkSync").mockImplementation((p) => {
        if (String(p) === alt5Path) {
          throw Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" });
        }
        return realUnlink(p);
      });
      try {
        expect(() =>
          bereinigeAbgelaufeneSicherungen(tmpDir, {
            aufbewahrungTage: 30,
            conn,
            benutzer_kennung: "sl@schule.test",
            jetzt,
          }),
        ).toThrow("EACCES");
      } finally {
        teilfehlerSpy.mockRestore();
      }

      expect(fs.existsSync(alt6Path)).toBe(false);
      expect(fs.existsSync(alt5Path)).toBe(true);
      const logsNachTeilfehler = conn.db.select().from(aenderungsprotokoll).all();
      expect(logsNachTeilfehler).toHaveLength(1);
      expect(logsNachTeilfehler[0]).toMatchObject({
        tabelle: "backup",
        datensatz_id: "bereinigung",
        aktion: "sicherungen_bereinigt",
      });
      expect(JSON.parse(logsNachTeilfehler[0]!.alt_wert_json!)).toEqual({
        anzahl: 1,
        dateien: ["vor-portal-sync-alt-6.sqlite"],
        freigegebenBytes: 350,
      });
      expect(JSON.parse(logsNachTeilfehler[0]!.neu_wert_json!)).toMatchObject({
        verbleibend: 4,
        aufbewahrungTage: 30,
        mindestBehalten: 3,
        teilfehler: true,
      });

      // Fall 2: ENOENT beim unlink in loescheSicherungSicher -> Fachfehler 404 ohne Protokolleintrag
      const enoentEinzelPath = schreibeBackupDatei(tmpDir, "vor-variante-enoent.sqlite", 50, jetztMs, "f".repeat(120));
      const enoentEinzelSpy = vi.spyOn(fs, "unlinkSync").mockImplementation((p) => {
        if (String(p) === enoentEinzelPath) {
          realUnlink(p);
          throw Object.assign(new Error("ENOENT: no such file"), { code: "ENOENT" });
        }
        return realUnlink(p);
      });
      try {
        erwarteFachfehler(
          () =>
            loescheSicherungSicher(tmpDir, "vor-variante-enoent.sqlite", {
              conn,
              benutzer_kennung: "sl@schule.test",
              jetzt,
            }),
          404,
          "SICHERUNG_NICHT_GEFUNDEN",
        );
      } finally {
        enoentEinzelSpy.mockRestore();
      }
      expect(conn.db.select().from(aenderungsprotokoll).all()).toHaveLength(1);

      // Fall 3: ENOENT beim 1. Kandidaten in bereinigeAbgelaufeneSicherungen -> überspringen, Rest frisch zählen & 2. löschen
      const alt7Path = schreibeBackupDatei(tmpDir, "vor-import-alt-7.sqlite", 70, jetztMs, "g".repeat(180));
      const enoentBatchSpy = vi.spyOn(fs, "unlinkSync").mockImplementation((p) => {
        if (String(p) === alt7Path) {
          realUnlink(p);
          throw Object.assign(new Error("ENOENT: already gone"), { code: "ENOENT" });
        }
        return realUnlink(p);
      });
      let batchRes;
      try {
        batchRes = bereinigeAbgelaufeneSicherungen(tmpDir, {
          aufbewahrungTage: 30,
          conn,
          benutzer_kennung: "sl@schule.test",
          jetzt,
        });
      } finally {
        enoentBatchSpy.mockRestore();
      }
      expect(batchRes).toMatchObject({
        geloescht: ["vor-gvp-fassung-alt-5.sqlite"],
        verbleibend: 3,
        freigegebenBytes: 250,
      });
      expect(conn.db.select().from(aenderungsprotokoll).all()).toHaveLength(2);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("schützt die aktive SQLite-Datenbankdatei bei gemeinsamem DB- und Backup-Ordner", () => {
    const gemeinsamerOrdner = erstelleTempBackupOrdner();
    const aktiveDbPath = path.join(gemeinsamerOrdner, "fachwerk.sqlite");
    const conn = openFachwerkDb(aktiveDbPath);
    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    const jetztMs = jetzt.getTime();
    try {
      // Aktive DB bewusst auf 120 Tage zurückdatieren, damit sie ohne Schutz als abgelaufen erscheinen würde
      const altMtime = new Date(jetztMs - 120 * 86_400_000);
      fs.utimesSync(aktiveDbPath, altMtime, altMtime);

      schreibeBackupDatei(gemeinsamerOrdner, "sicherung-neu-1.sqlite", 1, jetztMs, "a".repeat(100));
      schreibeBackupDatei(gemeinsamerOrdner, "sicherung-neu-2.sqlite", 2, jetztMs, "b".repeat(100));
      schreibeBackupDatei(gemeinsamerOrdner, "sicherung-neu-3.sqlite", 3, jetztMs, "c".repeat(100));
      schreibeBackupDatei(gemeinsamerOrdner, "vor-import-alt-4.sqlite", 60, jetztMs, "d".repeat(200));

      // Auflistung schließt die aktive DB aus
      expect(leseSicherungsDateien(gemeinsamerOrdner, { conn }).map((d) => d.name)).toEqual([
        "sicherung-neu-1.sqlite",
        "sicherung-neu-2.sqlite",
        "sicherung-neu-3.sqlite",
        "vor-import-alt-4.sqlite",
      ]);

      // Gezieltes Löschen der aktiven DB wird mit 409 abgewiesen
      erwarteFachfehler(
        () => loescheSicherungSicher(gemeinsamerOrdner, "fachwerk.sqlite", { conn, jetzt }),
        409,
        "AKTIVE_DATENBANK_GESCHUETZT",
      );
      expect(fs.existsSync(aktiveDbPath)).toBe(true);

      // Sammelbereinigung entfernt nur das abgelaufene Backup und lässt die aktive DB unangetastet
      const res = bereinigeAbgelaufeneSicherungen(gemeinsamerOrdner, { conn, jetzt });
      expect(res.geloescht).toEqual(["vor-import-alt-4.sqlite"]);
      expect(res.verbleibend).toBe(3);
      expect(fs.existsSync(aktiveDbPath)).toBe(true);

      // Statusbericht zählt ebenfalls nur die 3 Sicherungen, nicht die aktive DB
      const bericht = erstelleD1D2Statusbericht(conn, { backupDir: gemeinsamerOrdner, jetzt });
      expect(bericht.speicherbegrenzung.sicherungen_anzahl).toBe(3);
    } finally {
      conn.sqlite.close();
      fs.rmSync(gemeinsamerOrdner, { recursive: true, force: true });
    }
  });

  it("erstellt den D1/D2-Statusbericht gegen die 78-Personen-Musterschule zu 100 % klartextfrei", () => {
    const conn = openFachwerkDb(":memory:");
    const tmpBackup = erstelleTempBackupOrdner();
    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    const jetztMs = jetzt.getTime();
    try {
      const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8"));
      importiereMusterschuleJson(conn, raw);

      // Zusätzliche realistische Testdaten in allen Schutzklassen anlegen, um jede Zählung & Null-Leak zu prüfen
      conn.db
        .insert(user)
        .values([
          {
            id: "u-sl-1",
            name: "Dr. Klara Schulleitung",
            email: "schulleitung.geheim@musterschule.nrw.de",
            emailVerified: true,
            role: "schulleitung",
            twoFactorEnabled: true,
            createdAt: jetzt,
            updatedAt: jetzt,
          },
          {
            id: "u-sek-1",
            name: "Petra Sekretariat",
            email: "sekretariat.geheim@musterschule.nrw.de",
            emailVerified: true,
            role: "sekretariat",
            twoFactorEnabled: false,
            createdAt: jetzt,
            updatedAt: jetzt,
          },
        ])
        .run();

      const geheimerWunschText = "GEHEIMER_WUNSCH_KLASSE_2_KEIN_LEAK";
      const abgelaufenerWunschText = "ABGELAUFENER_WUNSCH_TEXT_KEIN_LEAK";
      conn.db
        .insert(wunsch)
        .values([
          {
            wunsch_id: "W_TEST_AKTIV",
            person_id: "P_001",
            richtung: "bevorzugt",
            text_inhalt: geheimerWunschText,
            erfasst_am: "2026-11-01",
            verfaellt_am: "2027-07-31",
            sichtbar_fuer: "nur Schulleitung",
            erfasst_quelle: "Selbstauskunft",
            stand: "2026-11-01",
          },
          {
            wunsch_id: "W_TEST_ALT",
            person_id: "P_002",
            richtung: "lieber nicht",
            text_inhalt: abgelaufenerWunschText,
            erfasst_am: "2025-11-01",
            verfaellt_am: "2026-07-31",
            sichtbar_fuer: "nur Schulleitung",
            erfasst_quelle: "Selbstauskunft",
            stand: "2025-11-01",
          },
        ])
        .run();

      const geheimeRueckmeldung = "GEHEIME_RUECKMELDUNG_PERSON_001";
      conn.db
        .insert(rueckmeldung)
        .values({
          rueckmeldung_id: "RM_TEST_1",
          person_id: "P_001",
          bezug_typ: "kapazitaet",
          bezug_id: "2026/27-1",
          text_inhalt: geheimeRueckmeldung,
          status: "offen",
          erstellt_am: "2026-12-01",
        })
        .run();

      conn.db
        .insert(svws_berichtigung)
        .values({
          berichtigung_id: "SB_TEST_1",
          plan_id: "2026/27-1",
          schluessel: "test-berichtigung-1",
          code: "TEST",
          text_inhalt: "GEHEIME_SVWS_NOTIZ_P001",
          status: "offen",
          erstellt_am: "2026-12-01",
        })
        .run();

      conn.db
        .insert(portal_kopplungscode)
        .values({
          code_id: "KC_TEST_1",
          person_id: "P_001",
          code_salt: "salt",
          code_hash: "hash-geheim-1",
          erwartete_kennung: "p001@schule.nrw.de",
          gueltig_bis: "2027-01-15",
          erstellt_am: "2026-12-20",
        })
        .run();

      // 5 Sicherungen im Backup-Ordner (davon 2 abgelaufen + ein benannter UV-Punkt mit Klartext-Slug)
      schreibeBackupDatei(tmpBackup, "sicherung-2026-12-28.sqlite", 1, jetztMs, "1".repeat(500));
      schreibeBackupDatei(tmpBackup, "sicherungspunkt-geheimslug-2026-12-25.sqlite", 4, jetztMs, "2".repeat(500));
      schreibeBackupDatei(tmpBackup, "vor-import-2026-12-20.sqlite", 9, jetztMs, "3".repeat(500));
      schreibeBackupDatei(tmpBackup, "vor-variante-2026-11-10.sqlite", 49, jetztMs, "4".repeat(500));
      schreibeBackupDatei(tmpBackup, "vor-gvp-fassung-2026-10-01.sqlite", 89, jetztMs, "5".repeat(500));

      const bericht = erstelleD1D2Statusbericht(conn, {
        backupDir: tmpBackup,
        twoFactorRequired: true,
        jetzt,
      });

      // Aggregat-Zahlen gegen Musterschule + Testdaten prüfen
      expect(bericht.schul_rahmen.uebungsdaten_aktiv).toBe(true);
      expect(bericht.schul_rahmen.schulform).toBe("GY");
      expect(bericht.schul_rahmen.benutzerkonten).toEqual({
        gesamt: 2,
        schulleitung: 1,
        sekretariat: 1,
        sonstige: 0,
        mit_2fa: 1,
        ohne_2fa: 1,
      });

      expect(bericht.d1_verwaltungsdaten.schalter).toEqual({
        geburtsdatum_abgang: false,
        probezeit_hinweis: false,
        gvp_anrechnung_kollegium: false,
        alle_standard_aus: true,
      });
      expect(bericht.d1_verwaltungsdaten.zaehlungen.aktive_personen).toBe(84);
      expect(bericht.d1_verwaltungsdaten.zaehlungen.platzhalter).toBe(1);
      expect(bericht.d1_verwaltungsdaten.zaehlungen.planstaende).toMatchObject({
        gesamt: 4,
        gueltig: 1,
        planung: 2,
        variante: 1,
        abgeschlossen: 0,
      });
      expect(bericht.d1_verwaltungsdaten.zaehlungen.offene_rueckmeldungen).toBe(1);
      expect(bericht.d1_verwaltungsdaten.zaehlungen.offene_svws_berichtigungen).toBe(1);

      expect(bericht.d2_selbstauskunft_vereinbarungen.schalter.selbstauskunft_aktiv).toBe(false);
      expect(bericht.d2_selbstauskunft_vereinbarungen.zaehlungen.wuensche_gesamt).toBe(11);
      expect(bericht.d2_selbstauskunft_vereinbarungen.zaehlungen.wuensche_abgelaufen).toBeGreaterThanOrEqual(1);
      expect(bericht.d2_selbstauskunft_vereinbarungen.zaehlungen.wuensche_aktiv).toBeGreaterThanOrEqual(1);
      expect(bericht.d2_selbstauskunft_vereinbarungen.zaehlungen.freiwillige_kenntnisse).toBe(1);
      expect(bericht.d2_selbstauskunft_vereinbarungen.zaehlungen.vereinbarungen_gesamt).toBe(3);
      expect(bericht.d2_selbstauskunft_vereinbarungen.portal_kopplung).toEqual({
        konfiguriert: false,
        gekoppelte_personen: 0,
        offene_kopplungscodes: 1,
        ausgetauschte_pakete: 0,
        pakete_hin: 0,
        pakete_rueck: 0,
      });

      expect(bericht.speicherbegrenzung).toMatchObject({
        aufbewahrung_tage: 30,
        mindest_behalten: 3,
        sicherungen_anzahl: 5,
        gesamt_bytes: 2500,
        abgelaufen_anzahl: 2,
        geschuetzt_anzahl: 3,
      });
      expect(bericht.speicherbegrenzung.aelteste_sicherung).not.toBeNull();
      expect(bericht.speicherbegrenzung.hinweis_kl2_kl3_in_sicherungen).toContain("Schutzklassen 2");

      expect(bericht.technische_schutzmassnahmen.find((m) => m.id === "sqlite_secure_delete")?.status).toBe("aktiv");
      expect(bericht.technische_schutzmassnahmen.find((m) => m.id === "sqlite_foreign_keys")?.status).toBe("aktiv");
      expect(bericht.technische_schutzmassnahmen.find((m) => m.id === "protokoll_klartextausschluss")?.status).toBe(
        "aktiv",
      );

      // HARTE KLARTEXTFREIHEITS-PRÜFUNG über die gesamte 78-Personen-Musterschule!
      const json = JSON.stringify(bericht);
      const allePersonen = conn.db.select().from(person).all();
      expect(allePersonen.length).toBeGreaterThanOrEqual(78);

      for (const p of allePersonen) {
        expect(json, `Nachname „${p.name}“ darf nicht im D1/D2-Bericht vorkommen`).not.toContain(p.name);
        if (p.vorname && p.vorname.length >= 3) {
          expect(json, `Vorname „${p.vorname}“ darf nicht im D1/D2-Bericht vorkommen`).not.toContain(p.vorname);
        }
        expect(json, `Kürzel „${p.kuerzel}“ darf nicht im D1/D2-Bericht vorkommen`).not.toContain(p.kuerzel);
        if (p.geburtsdatum) {
          expect(json, `Geburtsdatum „${p.geburtsdatum}“ darf nicht im D1/D2-Bericht vorkommen`).not.toContain(
            p.geburtsdatum,
          );
        }
      }

      // Benutzerkonten-Namen & E-Mails dürfen nicht vorkommen
      for (const u of conn.db.select().from(user).all()) {
        expect(json).not.toContain(u.email);
        expect(json).not.toContain(u.name);
      }

      // Wunsch- und Vereinbarungsinhalte dürfen nicht vorkommen
      for (const w of conn.db.select().from(wunsch).all()) {
        if (w.text_inhalt) expect(json).not.toContain(w.text_inhalt);
      }
      for (const v of conn.db.select().from(vereinbarung).all()) {
        expect(json).not.toContain(v.ziel);
        expect(json).not.toContain(v.unterstuetzung);
      }

      // Rückmeldungen, SVWS-Berichtigungen, Backup-Dateinamen-Slugs & Schulname dürfen nicht vorkommen
      expect(json).not.toContain(geheimeRueckmeldung);
      expect(json).not.toContain("GEHEIME_SVWS_NOTIZ_P001");
      expect(json).not.toContain("geheimslug");
      expect(json).not.toContain("Muster-Gymnasium");
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmpBackup, { recursive: true, force: true });
    }
  });

  it("meldet bei leerer schule_einstellung eingerichtet=false und deckt 2FA-Testmodus, Portal-Kopplung sowie Klartext-Fund im Protokoll ab", () => {
    const conn = openFachwerkDb(":memory:");
    const jetzt = new Date("2026-12-29T12:00:00.000Z");
    try {
      // 1) Leere schule_einstellung + twoFactorRequired=false
      const leerBericht = erstelleD1D2Statusbericht(conn, { twoFactorRequired: false, jetzt });
      expect(leerBericht.schul_rahmen).toMatchObject({
        eingerichtet: false,
        uebungsdaten_aktiv: false,
        schulform: "nicht gesetzt",
      });
      expect(leerBericht.technische_schutzmassnahmen.find((m) => m.id === "totp_2fa")).toMatchObject({
        status: "hinweis",
        statusLabel: "Testmodus (deaktiviert)",
      });
      expect(leerBericht.technische_schutzmassnahmen.find((m) => m.id === "sicherungs_aufbewahrung")).toMatchObject({
        status: "hinweis",
        statusLabel: "Keine lokale Sicherung",
      });

      // 2) Portal-Kopplung konfiguriert=true + Negativtest für protokoll_klartextausschluss ("text_inhalt" & "ziel")
      conn.db
        .insert(portal_verbindung)
        .values({
          id: 1,
          kern_sign_jwk_json: '{"kty":"EC"}',
          kern_enc_jwk_json: '{"kty":"EC"}',
          portal_sign_pub_jwk_json: '{"kty":"EC"}',
          portal_enc_pub_jwk_json: '{"kty":"EC"}',
          kanal_id: "kanal-test-1",
          aktualisiert_am: jetzt.toISOString(),
        })
        .run();

      conn.db
        .insert(aenderungsprotokoll)
        .values([
          {
            log_id: "LOG_KLARTEXT_WUNSCH",
            zeitpunkt: jetzt.toISOString(),
            benutzer_kennung: "test",
            tabelle: "wunsch",
            datensatz_id: "W_1",
            aktion: "insert",
            alt_wert_json: null,
            neu_wert_json: JSON.stringify({ text_inhalt: "GEHEIMER_WUNSCH_IM_PROTOKOLL" }),
          },
          {
            log_id: "LOG_KLARTEXT_VEREINBARUNG",
            zeitpunkt: jetzt.toISOString(),
            benutzer_kennung: "test",
            tabelle: "vereinbarung",
            datensatz_id: "V_1",
            aktion: "update",
            alt_wert_json: JSON.stringify({ ziel: "GEHEIMES_ZIEL_IM_PROTOKOLL" }),
            neu_wert_json: null,
          },
        ])
        .run();

      const pruefBericht = erstelleD1D2Statusbericht(conn, { twoFactorRequired: false, jetzt });
      expect(pruefBericht.d2_selbstauskunft_vereinbarungen.portal_kopplung.konfiguriert).toBe(true);
      expect(pruefBericht.technische_schutzmassnahmen.find((m) => m.id === "portal_jwe_jws")).toMatchObject({
        status: "aktiv",
        statusLabel: "Aktiv (JWE+JWS konfiguriert)",
      });
      expect(
        pruefBericht.technische_schutzmassnahmen.find((m) => m.id === "protokoll_klartextausschluss"),
      ).toMatchObject({
        status: "inaktiv",
        statusLabel: "Prüfbedarf",
      });
      expect(
        pruefBericht.technische_schutzmassnahmen.find((m) => m.id === "protokoll_klartextausschluss")?.detail,
      ).toContain("2 Protokolleinträge");

      // Auch bei Prüfbedarf-Treffer dürfen die Klartext-Werte aus dem Protokoll selbst NICHT im Bericht erscheinen
      const json = JSON.stringify(pruefBericht);
      expect(json).not.toContain("GEHEIMER_WUNSCH_IM_PROTOKOLL");
      expect(json).not.toContain("GEHEIMES_ZIEL_IM_PROTOKOLL");
    } finally {
      conn.sqlite.close();
    }
  });
});
