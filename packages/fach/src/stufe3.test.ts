import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openFachwerkDb, type ImportPaketV1 } from "@fachwerk/schema";
import {
  aktualisiereExternenVertrag,
  aktualisiereGvpFassungNachweise,
  aktualisierePlanAnrechnungstoepfe,
  aktualisiereSchuleEinstellungen,
  berechneAufgabenGvpWorkspace,
  berechneKollegiumListe,
  berechneKollegiumStufe3Daten,
  berechneLagebild,
  berechneSekretariatWorkspace,
  berechneUnterrichtssollMap,
  berechneUvWorkspace,
  erstelleAufgabeAusPruefliste,
  erstelleGvpFassung,
  erstelleSvwsBerichtigung,
  erzeugeGvpAusgabeDaten,
  erzeugeGvpCsv,
  importiereGvpTabelle,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  parseGvpTabellenText,
  setzeAufgabeAktiv,
  setzeSvwsBerichtigungStatus,
  speichereAufgabe,
  speichereAufgabeEinsatz,
  trageNeuenNachweisEin,
  uebernehmeImportPaket,
  verschiebeAufgabeSortierung,
  wechselAufgabeEinsatzAbDatum,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");
const musterschuleRaw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8")) as Record<string, unknown>;

describe("@fachwerk/fach – Stufe 3 (Aufgabenkatalog, GVP, Sekretariat & Kollegium-Ausbau)", () => {
  it("berechnet GVP-Baum, 4 Ein-Personen-Zustände, Klassenleitungen, Anrechnungsbilanz, Schulprogramm-Deckung & Prüfliste auf der Musterschule", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug = ladePlanAbzugAusDb(conn.db);
      const ws = berechneAufgabenGvpWorkspace(abzug, "2026/27-1", "2026-10-15");
      expect(ws).not.toBeNull();

      // Alle 7 GVP-Bereiche + 66 aktive Aufgaben
      expect(ws!.zaehler.gesamt_aktiv).toBe(66);
      expect(ws!.bereiche.length).toBeGreaterThanOrEqual(7);
      expect(ws!.zaehler.unbesetzt).toBeGreaterThan(0);
      expect(ws!.zaehler.allein_besetzt).toBeGreaterThan(0);

      // NN-Rückfallzuständigkeit über uebergeordnete_aufgabe_id aufgelöst
      const alleAufgaben = ws!.bereiche.flatMap((b) => b.aufgaben);
      const unbesetztMitRueckfall = alleAufgaben.filter(
        (a) => a.zustaende.unbesetzt && a.nn_rueckfall !== null,
      );
      expect(unbesetztMitRueckfall.length).toBeGreaterThan(0);

      // Schulprogramm-Deckung erkennt ungedecktes Ziel Z_NACHH an erster Stelle
      expect(ws!.schulprogramm[0]?.ziel_id).toBe("Z_NACHH");
      expect(ws!.schulprogramm[0]?.status).toBe("ungedeckt_ohne_aufgabe");

      // Anrechnungsbilanz getrennt nach Schule / Leitungszeit / zweckgebunden
      const schuleTopf = ws!.anrechnungsbilanz.find((t) => t.topf === "Anrechnungsstunden der Schule");
      const leitungTopf = ws!.anrechnungsbilanz.find((t) => t.topf === "Leitungszeit");
      expect(schuleTopf?.budget_ch).toBeGreaterThan(0);
      expect(schuleTopf?.vergeben_ch).toBeGreaterThan(0);
      expect(leitungTopf?.budget_ch).toBeGreaterThan(0);

      // Klassenleitungen aus Jahrgangsgerüst
      expect(ws!.klassenleitungen.soll_klassen_aus_geruest).toBeGreaterThan(0);
      expect(ws!.klassenleitungen.zeilen.length).toBeGreaterThan(0);

      // Rechtliche Prüfliste (22 NRW-Funktionen)
      expect(ws!.pruefliste.length).toBe(22);
      expect(ws!.pruefliste.some((p) => p.status === "besetzt")).toBe(true);

      // Schutzklasse 2: Wünsche strikt leer solange selbstauskunft_aktiv === false
      expect(ws!.selbstauskunft_aktiv).toBe(false);
      for (const a of alleAufgaben) {
        expect(a.wuensche).toEqual([]);
      }
    } finally {
      conn.sqlite.close();
    }
  });

  it("erzeugt alle 3 GVP-Ausgaben mit strengem Verwechslungsschutz, unveränderlicher gvp_fassung, Vorab-Backup & Änderungsliste", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-stufe3-gvp-"));
    const dbPath = path.join(tmp, "kern.sqlite");
    const backupDir = path.join(tmp, "backups");
    const conn = openFachwerkDb(dbPath);
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug1 = ladePlanAbzugAusDb(conn.db);

      // 1. Ausgabe „Aufgabenstruktur (ohne Namen)“ darf KEINE Personennamen oder Kürzel enthalten!
      const struktur = erzeugeGvpAusgabeDaten(abzug1, "2026/27-1", "struktur", { heuteIso: "2026-10-15" });
      const strukturJson = JSON.stringify(struktur);
      const strukturCsv = erzeugeGvpCsv(struktur);
      for (const b of struktur.bereiche) {
        for (const z of b.zeilen) {
          expect(z.zustaendige).toEqual([]);
        }
      }
      for (const p of abzug1.personen.slice(0, 15)) {
        expect(strukturJson).not.toContain(`"${p.name}"`);
        expect(strukturCsv).not.toContain(`(${p.kuerzel},`);
      }

      // 2. Ausgabe „Zuständigkeiten (Kollegium)“: Anrechnung standardmäßig AUS, keine Abgangsdaten/Befristungen
      const kollegium = erzeugeGvpAusgabeDaten(abzug1, "2026/27-1", "kollegium", { heuteIso: "2026-10-15" });
      expect(kollegium.anrechnung_angezeigt).toBe(false);
      expect(kollegium.vertraulich_hinweis).toBeNull();
      const kollegiumJson = JSON.stringify(kollegium);
      expect(kollegiumJson).not.toContain("anrechnungsstunden_ch");
      expect(kollegiumJson).not.toContain("befristet_bis");

      // Mit Schalter in schule_einstellung aktiviert -> Anrechnungen erscheinen
      aktualisiereSchuleEinstellungen(conn, { gvp_anrechnung_kollegium: true, benutzer_kennung: "sl@test" });
      const kollegiumMitAnr = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "kollegium", {
        heuteIso: "2026-10-15",
      });
      expect(kollegiumMitAnr.anrechnung_angezeigt).toBe(true);

      // 3. Ausgabe „Vollfassung (Schulleitung & Schulaufsicht)“: Vertraulich-Hinweis + Topf-Bilanz
      const voll = erzeugeGvpAusgabeDaten(abzug1, "2026/27-1", "vollfassung", { heuteIso: "2026-10-15" });
      expect(voll.vertraulich_hinweis).toContain("NICHT ZUR VERÖFFENTLICHUNG");
      expect(voll.fusszeile).toContain("NICHT ZUR VERÖFFENTLICHUNG");
      expect(voll.toepfe_zusammenfassung).toBeDefined();

      // Entwurf-Wasserzeichen auf Planungs-Planstand
      const entwurf = erzeugeGvpAusgabeDaten(abzug1, "2027/28-1", "kollegium", { heuteIso: "2026-10-15" });
      expect(entwurf.wasserzeichen).toContain("ENTWURF");

      // GVP-Fassung 1 festhalten -> automatisches VACUUM-INTO-Backup
      const f1 = erstelleGvpFassung(conn, abzug1, {
        plan_id: "2026/27-1",
        versionsnummer: "2026/27-v1",
        bemerkung: "Vor Lehrerkonferenz",
        benutzer_kennung: "sl@test",
        backupDir,
      });
      expect(f1.backupName).toMatch(/^vor-gvp-fassung-.*\.sqlite$/);
      expect(fs.existsSync(path.join(backupDir, f1.backupName!))).toBe(true);

      // Nachweise (BASS 21-02 Nr. 5/7) pflegen
      aktualisiereGvpFassungNachweise(conn, {
        fassung_id: f1.fassung_id,
        geprueft_am: "2026-10-20",
        benehmen_am: "2026-10-22",
        genehmigung_am: "2026-11-05",
        aktenzeichen: "43.1-GVP-2026",
        bemerkung: "Genehmigt",
        benutzer_kennung: "sl@test",
      });

      // Änderung am Bestand: neue Aufgabe anlegen + Träger zuweisen -> Fassung 2 zeigt Änderungsliste!
      const neu = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: "Koordination BNE / Nachhaltigkeit",
        art: "pädagogische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: "Umsetzung des Schulprogrammziels BNE.",
        uebergeordnete_aufgabe_id: "A_GVP_LEITUNG",
        ziel_id: "Z_NACHH",
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Schulprogramm",
        soll_personen: 1,
        soll_vertretung: 1,
        anrechnung_vorgesehen_std: 1,
        anrechnung_aus: "Anrechnungsstunden der Schule",
      });
      speichereAufgabeEinsatz(conn, {
        plan_id: "2026/27-1",
        aufgabe_id: neu.aufgabe_id,
        person_id: "P_003",
        rolle: "Leitung",
        anrechnungsstunden_std: 1,
        anrechnung_aus: "Anrechnungsstunden der Schule",
        beginnt_am: "2026-08-01",
        endet_am: null,
        benutzer_kennung: "sl@test",
      });

      const abzug2 = ladePlanAbzugAusDb(conn.db);
      erstelleGvpFassung(conn, abzug2, {
        plan_id: "2026/27-1",
        versionsnummer: "2026/27-v2",
        benutzer_kennung: "sl@test",
        backupDir,
      });

      const wsDanach = berechneAufgabenGvpWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15", {
        conn,
      })!;
      expect(wsDanach.fassungen).toHaveLength(2);
      const latest = wsDanach.fassungen[0]!;
      expect(latest.versionsnummer).toBe("2026/27-v2");
      expect(latest.diff_zur_vorfassung.some((d) => d.aufgabe_id === neu.aufgabe_id && d.art === "neu")).toBe(true);

      // Gespeicherte Fassung 1 bleibt unveränderlich (enthält die neue Aufgabe NICHT!)
      const f1Ausgabe = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "vollfassung", {
        fassungId: f1.fassung_id,
        conn,
      });
      expect(f1Ausgabe.nachweise?.aktenzeichen).toBe("43.1-GVP-2026");
      expect(
        f1Ausgabe.bereiche.flatMap((b) => b.zeilen).some((z) => z.aufgabe_id === neu.aufgabe_id),
      ).toBe(false);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("erzwingt Herkunft, Zyklusschutz, optimistische Sperre, unterjährigen Wechsel, Prüfliste & Tabellen-Einfügen", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // Keine Rechtspflicht ohne Fundstelle
      expect(() =>
        speichereAufgabe(conn, {
          plan_id: "2026/27-1",
          benutzer_kennung: "sl@test",
          bezeichnung: "Ohne Fundstelle",
          art: "Beauftragung mit Rechtspflicht",
          funktionsart: "schriftlich bestellt",
          gvp_bereich: "1.5 Fächerübergreifende Schwerpunkte",
          gvp_sortierung: null,
          aufgabenbeschreibung: null,
          uebergeordnete_aufgabe_id: null,
          ziel_id: null,
          fundstelle: null,
          besetzung_durch: "Schulleitung",
          aktiv: true,
          herkunft: "Rechtspflicht",
          soll_personen: 1,
          soll_vertretung: 0,
          anrechnung_vorgesehen_std: 0,
          anrechnung_aus: null,
        }),
      ).toThrow(/Fundstelle/);

      // Zyklusschutz: A_GVP_LEITUNG darf nicht A_GVP_STELLV als übergeordnet bekommen (STELLV -> LEITUNG existiert bereits!)
      expect(() =>
        speichereAufgabe(conn, {
          aufgabe_id: "A_GVP_LEITUNG",
          plan_id: "2027/28-1",
          erwartete_version: 1,
          benutzer_kennung: "sl@test",
          bezeichnung: "Schulleitung (Gesamtleitung)",
          art: "Funktion",
          funktionsart: "Schulleitungsmitglied",
          gvp_bereich: "1.1 Schulleitung",
          gvp_sortierung: 10,
          aufgabenbeschreibung: null,
          uebergeordnete_aufgabe_id: "A_GVP_STELLV",
          ziel_id: null,
          fundstelle: "§ 59 SchulG",
          besetzung_durch: "Schulaufsicht",
          aktiv: true,
          herkunft: "Rechtspflicht",
          soll_personen: 1,
          soll_vertretung: 1,
          anrechnung_vorgesehen_std: 0,
          anrechnung_aus: null,
        }),
      ).toThrow(/Zyklus/);

      // Optimistische Sperre (Version 99 != 1 -> 409)
      expect(() =>
        speichereAufgabe(conn, {
          aufgabe_id: "A_GVP_STELLV",
          plan_id: "2026/27-1",
          erwartete_version: 99,
          benutzer_kennung: "sl@test",
          bezeichnung: "Ständige Vertretung",
          art: "Funktion",
          funktionsart: "Schulleitungsmitglied",
          gvp_bereich: "1.1 Schulleitung",
          gvp_sortierung: 20,
          aufgabenbeschreibung: null,
          uebergeordnete_aufgabe_id: "A_GVP_LEITUNG",
          ziel_id: null,
          fundstelle: "§ 60 SchulG",
          besetzung_durch: "Schulaufsicht",
          aktiv: true,
          herkunft: "Rechtspflicht",
          soll_personen: 1,
          soll_vertretung: 0,
          anrechnung_vorgesehen_std: 0,
          anrechnung_aus: null,
        }),
      ).toThrow(/Version/);

      // Variante sperrt Aufgaben-Änderung
      expect(() =>
        aktualisierePlanAnrechnungstoepfe(conn, {
          plan_id: "2027/28-1-V1",
          anrechnungskontingent_std: 50,
          leitungszeit_std: 30,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/variante/i);

      // 1-Klick-Anlage aus Rechtlicher Prüfliste (fehlenden Eintrag suchen) + Sortierung verschieben
      const wsVorPl = berechneAufgabenGvpWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15")!;
      const fehlenderPl = wsVorPl.pruefliste.find((p) => p.status === "fehlt")?.eintrag.schluessel ?? "RP_SCHULKONFERENZ";
      const plRes = erstelleAufgabeAusPruefliste(conn, {
        plan_id: "2026/27-1",
        schluessel: fehlenderPl,
        benutzer_kennung: "sl@test",
      });
      expect(plRes.aufgabe_id).toMatch(/^A_GVP_/);
      expect(verschiebeAufgabeSortierung(conn, { aufgabe_id: plRes.aufgabe_id, richtung: "hoch", benutzer_kennung: "sl@test" }).ok).toBe(true);

      // Unterjähriger Wechsel ab Datum (endet am Vortag + neuer Einsatz ab Datum)
      const ein = speichereAufgabeEinsatz(conn, {
        plan_id: "2027/28-1",
        aufgabe_id: plRes.aufgabe_id,
        person_id: "P_002",
        rolle: "Leitung",
        anrechnungsstunden_std: 1,
        anrechnung_aus: "Anrechnungsstunden der Schule",
        beginnt_am: "2027-08-01",
        endet_am: null,
        benutzer_kennung: "sl@test",
      });
      const wechsel = wechselAufgabeEinsatzAbDatum(conn, {
        einsatz_id: ein.einsatz_id,
        nachfolge_person_id: "P_003",
        ab_datum: "2027-11-01",
        benutzer_kennung: "sl@test",
      });
      const abzugNachWechsel = ladePlanAbzugAusDb(conn.db);
      const altEin = abzugNachWechsel.einsaetze.find((e) => e.einsatz_id === wechsel.beendet_einsatz_id);
      const neuEin = abzugNachWechsel.einsaetze.find((e) => e.einsatz_id === wechsel.neuer_einsatz_id);
      expect(altEin?.endet_am).toBe("2027-10-31");
      expect(neuEin?.beginnt_am).toBe("2027-11-01");
      expect(neuEin?.person_id).toBe("P_003");

      // Tabellen-Einfügen (TSV) parsen und übernehmen
      const tsv = [
        "Bezeichnung\tBereich\tKürzel\tRolle\tAnrechnung\tTopf\tHerkunft\tFundstelle",
        "Schulsanitätsdienst-Leitung\t2 Schulspezifische Schwerpunkte\tHOF\tLeitung\t0,5\tAnrechnungsstunden der Schule\tOrganisation\t",
      ].join("\n");
      const preview = parseGvpTabellenText(tsv);
      expect(preview).toHaveLength(1);
      expect(preview[0]?.fehler).toBeNull();
      const impRes = importiereGvpTabelle(conn, {
        plan_id: "2027/28-1",
        text: tsv,
        benutzer_kennung: "sl@test",
      });
      expect(impRes.aufgaben_angelegt).toBe(1);
      expect(impRes.einsaetze_angelegt).toBe(1);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Sekretariat: Nachweis-Historie erhalten, Externe-Schutz & Auto-Abhaken der SVWS-Berichtigungsliste beim Folgeimport", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug = ladePlanAbzugAusDb(conn.db);
      const sek1 = berechneSekretariatWorkspace(abzug, "2026/27-1", "2026-10-15");
      expect(sek1.nachweise.length).toBeGreaterThan(0);

      // Keine Geburtsdaten im Sekretariat-Workspace!
      const sekJson = JSON.stringify(sek1);
      for (const p of (musterschuleRaw.person as Array<{ geburtsdatum?: string }>)) {
        if (p.geburtsdatum) expect(sekJson).not.toContain(p.geburtsdatum);
      }

      // Neuen Nachweis eintragen -> legt NEUE Zeile an (Historie bleibt erhalten!)
      const zielNw = sek1.nachweise[0]!;
      const vorherCount = zielNw.historie_anzahl;
      trageNeuenNachweisEin(conn, {
        person_id: zielNw.person_id,
        qualifikation_id: zielNw.qualifikation_id,
        nachweis: "Auffrischungskurs 2026",
        erworben_am: "2026-10-10",
        gueltig_bis: "2028-10-10",
        benutzer_kennung: "sek@test",
      });

      // Ungültiges Datum & umgekehrter Zeitraum abgewiesen
      expect(() =>
        trageNeuenNachweisEin(conn, {
          person_id: zielNw.person_id,
          qualifikation_id: zielNw.qualifikation_id,
          nachweis: "Kaputt",
          erworben_am: "2027-02-31",
          gueltig_bis: "2029-01-01",
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/Ungültiges/);
      expect(() =>
        trageNeuenNachweisEin(conn, {
          person_id: zielNw.person_id,
          qualifikation_id: zielNw.qualifikation_id,
          nachweis: "Rückwärts",
          erworben_am: "2026-10-10",
          gueltig_bis: "2025-10-10",
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/vor dem Ausstellungsdatum/);

      const sek2 = berechneSekretariatWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15");
      const nachher = sek2.nachweise.find((n) => n.key === zielNw.key)!;
      expect(nachher.historie_anzahl).toBe(vorherCount + 1);
      expect(nachher.gueltig_bis).toBe("2028-10-10");
      expect(nachher.status).toBe("gueltig");

      // Externer Vertrag: Landes-Lehrkraft abgewiesen (403), nichtlehrend/extern erlaubt
      const landesLk = abzug.personen.find((p) => p.dienstherr === "Land" && p.personalgruppe === "Lehrkraft")!;
      expect(() =>
        aktualisiereExternenVertrag(conn, {
          person_id: landesLk.person_id,
          dienstherr: "Land",
          befristet_bis: "2028-07-31",
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/Landes-Lehrkräften/);
      const ext = sek2.externe_vertraege[0]!;
      expect(
        aktualisiereExternenVertrag(conn, {
          person_id: ext.person_id,
          dienstherr: ext.dienstherr,
          befristet_bis: "2028-07-31",
          benutzer_kennung: "sek@test",
        }).ok,
      ).toBe(true);

      // Manueller SVWS-Hinweis anlegen & abhaken
      const man = erstelleSvwsBerichtigung(conn, {
        plan_id: "2026/27-1",
        text_inhalt: "Kürzel prüfen in SchILD",
        bezug: "HOF",
        benutzer_kennung: "sek@test",
      });
      setzeSvwsBerichtigungStatus(conn, {
        berichtigung_id: man.berichtigung_id,
        status: "erledigt",
        benutzer_kennung: "sek@test",
      });

      // Auto-Abhaken beim SVWS-Folgeimport!
      const basisPaket: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2028-08-20T10:00:00Z",
        extraktor_version: "0.1.0",
        paket_sha256: "0".repeat(64),
        schule: {
          schulnummer: "999001",
          schulform: "GY",
          bezeichnung: "Test",
          svws_revision: 70,
          is_tainted: false,
        },
        abschnitt: {
          svws_abschnitt_id: 99,
          schuljahr: "2028/29",
          halbjahr: "2028/29-1",
          gilt_ab: "2028-08-01",
          gilt_bis: "2029-01-31",
        },
        profil: "klassisch",
        faecher: [
          {
            svws_id: 1,
            fach_krz: "M",
            statistik_krz: "M",
            bezeichnung: "Mathematik",
            faechergruppe: "MINT",
            sichtbar: true,
          },
        ],
        personen: [
          {
            svws_id: 101,
            gu_id: null,
            kuerzel: "AA",
            name: "Alpha",
            vorname: "Ada",
            person_typ: "LEHRKRAFT",
            status: "Beamter",
            amt: "StR",
            eintritt_schule: null,
            sichtbar: true,
            abgang_vollzogen: null,
            abgang_grund: null,
          },
        ],
        kapazitaeten: [
          {
            svws_lehrer_id: 101,
            einheit: "Unterrichtsstunden",
            umfang_ch: 2550,
            ermaessigung_ch: 0,
            abwesenheit_ch: 0,
            mehrleistung_ch: 0,
            einsatzstatus: "nur hier tätig",
            stammschul_nr: null,
            rechtsverhaeltnis: null,
            beschaeftigungsart: null,
            svws_pflicht_soll_ch: 2550,
          },
        ],
        qualifikationen: [],
        jahrgaenge: [
          {
            jahrgang: "5",
            sek_stufe: "Sek I",
            zuege: 1,
            schuelerzahl: 25,
            klassen: [{ svws_klasse_id: 1, klassen_kuerzel: "05a", vklasse_kuerzel: null }],
          },
        ],
        klassenleitungen: [],
        lerngruppen: [],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: {
          unterricht_deputat_gesamt_ch: 0,
          anrechnung_gesamt_ohne_945_ch: 0,
          je_lehrer_unterricht_ch: {},
          je_lehrer_anrechnung_ch: {},
        },
        warnungen: [
          {
            kategorie: "im_svws_berichtigen",
            code: "KURS_OHNE_LEHRER",
            text: "Kurs M-GK1 hat im SVWS keine Lehrkraft.",
            bezug: "M-GK1",
          },
        ],
      };

      uebernehmeImportPaket(conn, basisPaket);
      let sekImp = berechneSekretariatWorkspace(ladePlanAbzugAusDb(conn.db), "2028/29-1", "2028-09-01");
      expect(sekImp.berichtigungen.some((b) => b.code === "KURS_OHNE_LEHRER" && b.status === "offen")).toBe(true);

      // Zweiter Import ohne diesen Fehler -> automatisch abgehakt!
      uebernehmeImportPaket(conn, { ...basisPaket, warnungen: [] });
      sekImp = berechneSekretariatWorkspace(ladePlanAbzugAusDb(conn.db), "2028/29-1", "2028-09-02");
      const behoben = sekImp.berichtigungen.find((b) => b.code === "KURS_OHNE_LEHRER");
      expect(behoben?.status).toBe("erledigt");
      expect(behoben?.erledigt_von).toBe("Auto-Abgleich Folgeimport");
    } finally {
      conn.sqlite.close();
    }
  });

  it("Kollegium-Ausbau: Belastungsbilanz, ungenutzte Qualifikationen, Aufgaben-Abgangsvorschau & Gesprächsanlässe", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug = ladePlanAbzugAusDb(conn.db);
      const k3 = berechneKollegiumStufe3Daten(abzug, "2026/27-1", "2026-10-15")!;

      expect(k3.belastungsbilanz.length).toBeGreaterThan(70);
      expect(k3.belastungsbilanz[0]!.aufgaben_ohne_anrechnung).toBeGreaterThanOrEqual(
        k3.belastungsbilanz[k3.belastungsbilanz.length - 1]!.aufgaben_ohne_anrechnung,
      );
      expect(k3.ungenutzte_qualifikationen.length).toBeGreaterThan(0);
      expect(k3.aufgaben_abgangsvorschau.length).toBeGreaterThan(0);
      expect(k3.gespraechsanlaesse.length).toBeGreaterThan(0);
      // Schutzklasse 2: Solange selbstauskunft_aktiv === false, strikt leer!
      expect(k3.selbstauskunft_aktiv).toBe(false);
      expect(k3.wunsch_bedarf_abgleich).toEqual([]);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Review-Regression P1-1, P1-2, P1-3, P2-8, P2-9, P2-10, P2-11, P2-12: SVWS-Sperre, Tabellen-Parser & Aufgaben-Schutz", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug = ladePlanAbzugAusDb(conn.db);

      const svwsAufgabe = abzug.aufgaben.find((a) => a.art !== "Unterricht" && a.fuehrende_quelle === "SVWS")!;
      const werkzeugAufgabe = abzug.aufgaben.find((a) => a.art !== "Unterricht" && a.fuehrende_quelle === "Werkzeug")!;
      const svwsEinsatz = abzug.einsaetze.find(
        (e) => e.plan_id === "2026/27-1" && e.aufgabe_id === svwsAufgabe.aufgabe_id,
      )!;
      const unterrichtAufgabe = abzug.aufgaben.find((a) => a.art === "Unterricht")!;

      // P1-1: Fremde aufgabe_id darf SVWS-Einsatz nicht ändern!
      expect(() =>
        speichereAufgabeEinsatz(conn, {
          einsatz_id: svwsEinsatz.einsatz_id,
          plan_id: "2026/27-1",
          aufgabe_id: werkzeugAufgabe.aufgabe_id,
          person_id: svwsEinsatz.person_id,
          rolle: "Leitung",
          anrechnungsstunden_std: 5,
          anrechnung_aus: "Anrechnungsstunden der Schule",
          beginnt_am: null,
          endet_am: null,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/anderen Aufgabe/);

      // P1-3: SVWS-Aufgabe im gültigen Plan darf nicht umbenannt, umklassifiziert oder deaktiviert werden
      expect(() =>
        speichereAufgabe(conn, {
          aufgabe_id: svwsAufgabe.aufgabe_id,
          plan_id: "2026/27-1",
          erwartete_version: svwsAufgabe.version,
          benutzer_kennung: "sl@test",
          bezeichnung: "Umbenannt trotz SVWS",
          art: svwsAufgabe.art,
          funktionsart: svwsAufgabe.funktionsart,
          gvp_bereich: svwsAufgabe.gvp_bereich,
          gvp_sortierung: svwsAufgabe.gvp_sortierung,
          aufgabenbeschreibung: svwsAufgabe.aufgabenbeschreibung ?? null,
          uebergeordnete_aufgabe_id: svwsAufgabe.uebergeordnete_aufgabe_id ?? null,
          ziel_id: svwsAufgabe.ziel_id,
          fundstelle: svwsAufgabe.fundstelle ?? "§ 18 ADO",
          besetzung_durch: svwsAufgabe.besetzung_durch,
          aktiv: true,
          herkunft: "Organisation",
          soll_personen: 1,
          soll_vertretung: 0,
          anrechnung_vorgesehen_std: 0,
          anrechnung_aus: null,
        }),
      ).toThrow(/SVWS/);

      expect(() =>
        setzeAufgabeAktiv(conn, {
          aufgabe_id: svwsAufgabe.aufgabe_id,
          plan_id: "2026/27-1",
          aktiv: false,
          erwartete_version: svwsAufgabe.version ?? 1,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/SVWS/);

      // P2-10: setzeAufgabeAktiv ändert NUR aktiv & version, fasst bedarf.soll_personen nicht an
      const klNeu = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: "Test-Sonderaufgabe AktivToggle",
        art: "organisatorische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: null,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 3,
        soll_vertretung: 1,
        anrechnung_vorgesehen_std: 0,
        anrechnung_aus: null,
      });
      setzeAufgabeAktiv(conn, {
        aufgabe_id: klNeu.aufgabe_id,
        plan_id: "2026/27-1",
        aktiv: false,
        erwartete_version: klNeu.version,
        benutzer_kennung: "sl@test",
      });
      const bedarfDanach = ladePlanAbzugAusDb(conn.db).bedarfe.find(
        (b) => b.aufgabe_id === klNeu.aufgabe_id && b.plan_id === "2026/27-1",
      );
      expect(bedarfDanach?.soll_personen).toBe(3);

      // P1-2: Tabellen-Einfügen lehnt SVWS-Aufgabe auf gültig, Unterrichtsaufgabe & deaktivierte Aufgabe ab
      expect(() =>
        importiereGvpTabelle(conn, {
          plan_id: "2026/27-1",
          text: `${svwsAufgabe.bezeichnung}\t1.3 Stufenkoordination\tHOF\tLeitung\t0\t\tOrganisation\t`,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/SVWS/);

      expect(() =>
        importiereGvpTabelle(conn, {
          plan_id: "2026/27-1",
          text: `${unterrichtAufgabe.bezeichnung}\t2 Schulspezifische Schwerpunkte\tHOF\tLeitung\t0\t\tOrganisation\t`,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/Unterricht/);

      expect(() =>
        importiereGvpTabelle(conn, {
          plan_id: "2026/27-1",
          text: `Test-Sonderaufgabe AktivToggle\t2 Schulspezifische Schwerpunkte\tHOF\tLeitung\t0\t\tOrganisation\t`,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/deaktiviert/);

      // P2-9: Parser kennt Anführungszeichen mit Semikolon innen und lehnt „2 Std“ strikt ab
      const parsedQuote = parseGvpTabellenText(
        `"Koordination; MINT & Technik";2 Schulspezifische Schwerpunkte;HOF;Leitung;1,5;Anrechnungsstunden der Schule;Organisation;`,
      );
      expect(parsedQuote[0]?.bezeichnung).toBe("Koordination; MINT & Technik");
      expect(parsedQuote[0]?.anrechnung_std).toBe(1.5);
      expect(parsedQuote[0]?.fehler).toBeNull();

      const parsedBadNum = parseGvpTabellenText(
        `Ungültige Zahl;2 Schulspezifische Schwerpunkte;HOF;Leitung;2 Std;Anrechnungsstunden der Schule;Organisation;`,
      );
      expect(parsedBadNum[0]?.fehler).toMatch(/Ungültige Anrechnung/);

      // P2-12: Unterricht darf nicht uebergeordnete_aufgabe_id sein
      expect(() =>
        speichereAufgabe(conn, {
          plan_id: "2026/27-1",
          benutzer_kennung: "sl@test",
          bezeichnung: "Ungültiger Parent",
          art: "organisatorische Sonderaufgabe",
          funktionsart: "dauerhaft übertragen",
          gvp_bereich: "2 Schulspezifische Schwerpunkte",
          gvp_sortierung: null,
          aufgabenbeschreibung: null,
          uebergeordnete_aufgabe_id: unterrichtAufgabe.aufgabe_id,
          ziel_id: null,
          fundstelle: null,
          besetzung_durch: "Schulleitung",
          aktiv: true,
          herkunft: "Organisation",
          soll_personen: 1,
          soll_vertretung: 0,
          anrechnung_vorgesehen_std: 0,
          anrechnung_aus: null,
        }),
      ).toThrow(/Unterricht/);

      // P2-7: Zweiter Klick auf bereits vorhandenen Prüflisten-Eintrag wirft 409
      const wsPl = berechneAufgabenGvpWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15")!;
      const fehlend = wsPl.pruefliste.find((p) => p.status === "fehlt")?.eintrag.schluessel;
      if (fehlend) {
        erstelleAufgabeAusPruefliste(conn, {
          plan_id: "2026/27-1",
          schluessel: fehlend,
          benutzer_kennung: "sl@test",
        });
      }
      expect(() =>
        erstelleAufgabeAusPruefliste(conn, {
          plan_id: "2026/27-1",
          schluessel: fehlend ?? "RP_SCHUTZKONZEPT",
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/bereits/);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Review-Regression P1-4, P1-5, P2-5, P2-6: Wechsel ab Datum mit Partner-Nachzug, keine Doppelzählung & keine Schein-Fristen", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // Neue Aufgabe mit 2 Std. Anrechnung im 1. UND 2. Planungs-HJ anlegen
      const aufg = speichereAufgabe(conn, {
        plan_id: "2027/28-1",
        benutzer_kennung: "sl@test",
        bezeichnung: "Stichtag-Test Aufgabe",
        art: "organisatorische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: null,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 2,
        anrechnung_aus: "Anrechnungsstunden der Schule",
      });
      const ein1 = speichereAufgabeEinsatz(conn, {
        plan_id: "2027/28-1",
        aufgabe_id: aufg.aufgabe_id,
        person_id: "P_004",
        rolle: "Leitung",
        anrechnungsstunden_std: 2,
        anrechnung_aus: "Anrechnungsstunden der Schule",
        beginnt_am: "2027-08-01",
        endet_am: null,
        benutzer_kennung: "sl@test",
      });
      // Im Partner-Halbjahr 2027/28-2 steht zunächst noch P_004
      speichereAufgabeEinsatz(conn, {
        plan_id: "2027/28-2",
        aufgabe_id: aufg.aufgabe_id,
        person_id: "P_004",
        rolle: "Leitung",
        anrechnungsstunden_std: 2,
        anrechnung_aus: "Anrechnungsstunden der Schule",
        beginnt_am: "2028-02-01",
        endet_am: null,
        benutzer_kennung: "sl@test",
      });

      // P1-4: Datum außerhalb des Schuljahres -> 400
      expect(() =>
        wechselAufgabeEinsatzAbDatum(conn, {
          einsatz_id: ein1.einsatz_id,
          nachfolge_person_id: "P_005",
          ab_datum: "2030-05-01",
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/außerhalb/);

      // P2-6: Tag 1 -> verständliche Meldung
      expect(() =>
        wechselAufgabeEinsatzAbDatum(conn, {
          einsatz_id: ein1.einsatz_id,
          nachfolge_person_id: "P_005",
          ab_datum: "2027-08-01",
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/ersten Geltungstag/);

      // Unterjähriger Wechsel am 2027-11-01 im 1. HJ -> Partner-2.-HJ wird automatisch auf P_005 nachgezogen!
      const wechsel = wechselAufgabeEinsatzAbDatum(conn, {
        einsatz_id: ein1.einsatz_id,
        nachfolge_person_id: "P_005",
        ab_datum: "2027-11-01",
        benutzer_kennung: "sl@test",
      });
      expect(wechsel.partner_nachgezogen).toBe(true);

      const abzugNach = ladePlanAbzugAusDb(conn.db);
      const hj2Einsaetze = abzugNach.einsaetze.filter(
        (e) => e.plan_id === "2027/28-2" && e.aufgabe_id === aufg.aufgabe_id,
      );
      expect(hj2Einsaetze).toHaveLength(1);
      expect(hj2Einsaetze[0]?.person_id).toBe("P_005");

      // P1-4: Bereits beendeter Einsatz darf nicht nochmals gewechselt / verlängert werden
      expect(() =>
        wechselAufgabeEinsatzAbDatum(conn, {
          einsatz_id: ein1.einsatz_id,
          nachfolge_person_id: "P_006",
          ab_datum: "2027-12-01",
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/bereits/);

      // P1-5 / N-3 / N-4: Zeitanteilige Halbjahres-Anrechnung ohne Doppelzählung (92/184 = 100 ch + 92/184 = 100 ch = 200 ch) –
      // konsistent über GVP, Topf-Bilanz, berechneUnterrichtssollMap, berechneKollegiumListe, berechneUvWorkspace & Belastungsbilanz!
      const abzugVorWechsel = ladePlanAbzugAusDb(conn.db);
      const wsNov = berechneAufgabenGvpWorkspace(abzugNach, "2027/28-1", "2027-11-15")!;
      const knotenNov = wsNov.bereiche.flatMap((b) => b.aufgaben).find((a) => a.aufgabe_id === aufg.aufgabe_id)!;
      expect(knotenNov.anrechnung_vergeben_ch).toBe(200);
      expect(knotenNov.ist_personen).toBe(1);
      const schulePos = wsNov.anrechnungsbilanz
        .find((t) => t.topf === "Anrechnungsstunden der Schule")
        ?.positionen.find((p) => p.aufgabe_id === aufg.aufgabe_id);
      expect(schulePos?.vergeben_ch).toBe(200);

      // Kalendertagsunabhängige zeitanteilige Aufteilung: P_004 bekommt 100 ch, P_005 bekommt 100 ch (Summe exakt 200 ch!)
      const sollMap = berechneUnterrichtssollMap(abzugNach, "2027/28-1");
      const kolListe = berechneKollegiumListe(abzugNach, "2027/28-1");
      const uvWs = berechneUvWorkspace(abzugNach, "2027/28-1", "2026-10-15")!;
      const k3Check = berechneKollegiumStufe3Daten(abzugNach, "2027/28-1", "2026-10-15")!;
      const p4Soll = sollMap.get("P_004")?.anrechnung_ch ?? 0;
      const p5Soll = sollMap.get("P_005")?.anrechnung_ch ?? 0;
      expect(kolListe.find((k) => k.person_id === "P_004")?.anrechnung_ch).toBe(p4Soll);
      expect(kolListe.find((k) => k.person_id === "P_005")?.anrechnung_ch).toBe(p5Soll);
      expect(uvWs.lehrkraefte.find((l) => l.person_id === "P_004")?.anrechnung_ch).toBe(p4Soll);
      expect(uvWs.lehrkraefte.find((l) => l.person_id === "P_005")?.anrechnung_ch).toBe(p5Soll);
      expect(k3Check.belastungsbilanz.find((b) => b.person_id === "P_004")?.anrechnung_gesamt_ch).toBe(p4Soll);
      expect(k3Check.belastungsbilanz.find((b) => b.person_id === "P_005")?.anrechnung_gesamt_ch).toBe(p5Soll);
      expect(abzugVorWechsel.einsaetze.length).toBeGreaterThan(0);

      // Ausgabe 2 (Kollegium) zeigt am 2027-11-15 (laufendes HJ) nur P_005, nicht mehr den abgelösten P_004
      const kolAusgabe = erzeugeGvpAusgabeDaten(abzugNach, "2027/28-1", "kollegium", { heuteIso: "2027-11-15" });
      const kolZeile = kolAusgabe.bereiche.flatMap((b) => b.zeilen).find((z) => z.aufgabe_id === aufg.aufgabe_id)!;
      expect(kolZeile.zustaendige).toHaveLength(1);

      // P2-5: Der abgelöste Einsatz ein1 erzeugt am 2027-10-01 und 2027-11-15 KEINE dringende Frist in GVP, Lagebild oder Kollegium!
      const wsOkt = berechneAufgabenGvpWorkspace(abzugNach, "2027/28-1", "2027-10-01")!;
      expect(wsOkt.fristen.some((f) => f.id === `wahl_${ein1.einsatz_id}`)).toBe(false);
      const lbNov = berechneLagebild(abzugNach, "2027/28-1", "2027-11-15");
      expect(lbNov.fristen.some((f) => f.id === `wahl_${ein1.einsatz_id}`)).toBe(false);
      const k3Nov = berechneKollegiumStufe3Daten(abzugNach, "2027/28-1", "2027-11-15")!;
      expect(k3Nov.gespraechsanlaesse.some((g) => g.person_id === "P_004" && g.titel.includes("Stichtag-Test Aufgabe"))).toBe(false);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Review-Regression P1-6, P1-7, P1-8, P1-10, P2-15: Ausgabe-1-Schwärzung, verbindliches gvp_anrechnung_kollegium, CSV-Kennzeichnung & Fassungs-Sortierung", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-stufe3-reg-"));
    const dbPath = path.join(tmp, "kern.sqlite");
    const backupDir = path.join(tmp, "backups");
    const conn = openFachwerkDb(dbPath);
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const p1 = ladePlanAbzugAusDb(conn.db).personen[0]!;

      // P1-6: Aufgabe mit Name + Kürzel im Freitext
      const mitNamen = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: `Betreuung Bibliothek (${p1.name} / ${p1.kuerzel})`,
        art: "organisatorische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "1.4 Büchereien/Sammlungen",
        gvp_sortierung: null,
        aufgabenbeschreibung: `Ansprechperson ist Frau ${p1.name} (${p1.kuerzel}), Vertretung ${p1.vorname}.`,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: `Aktennotiz ${p1.name}`,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 0,
        anrechnung_aus: null,
      });

      const abzugMitNamen = ladePlanAbzugAusDb(conn.db);
      const ws = berechneAufgabenGvpWorkspace(abzugMitNamen, "2026/27-1", "2026-10-15")!;
      expect(ws.vorab_pruefung.some((h) => h.code === "PERSONENDATEN_IN_FREITEXT" && h.aufgabe_id === mitNamen.aufgabe_id)).toBe(true);

      const f1 = erstelleGvpFassung(conn, abzugMitNamen, {
        plan_id: "2026/27-1",
        versionsnummer: "2026/27-v9",
        bemerkung: `Abgestimmt mit ${p1.name} (${p1.kuerzel})`,
        benutzer_kennung: "sl@test",
        backupDir,
      });

      // P1-6: Ausgabe 1 schwärzt Personennamen & Kürzel auch aus Freitexten und liefert keine Bemerkung/Aktenzeichen
      const strAusgabe = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "struktur", {
        fassungId: f1.fassung_id,
        conn,
      });
      const strJson = JSON.stringify(strAusgabe);
      const strCsv = erzeugeGvpCsv(strAusgabe);
      expect(strAusgabe.nachweise?.bemerkung).toBeNull();
      expect(strJson).not.toContain(p1.name);
      expect(strJson).not.toContain(p1.kuerzel);
      expect(strCsv).not.toContain(p1.name);
      expect(strCsv).not.toContain(p1.kuerzel);

      // P1-7: gvp_anrechnung_kollegium = false darf durch anrechnungAnzeigen: true NICHT umgangen werden!
      const kolBypass = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "kollegium", {
        anrechnungAnzeigen: true,
        heuteIso: "2026-10-15",
      });
      expect(kolBypass.anrechnung_angezeigt).toBe(false);
      expect(JSON.stringify(kolBypass)).not.toContain("anrechnungsstunden_ch");

      // P1-8: CSV enthält Metadaten-Kopfzeilen, Vertraulichkeitshinweis und Spalte „Ausgabe“
      const vollAusgabe = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "vollfassung", {
        fassungId: f1.fassung_id,
        conn,
      });
      const vollCsv = erzeugeGvpCsv(vollAusgabe);
      expect(vollCsv).toContain("# Vertraulichkeit;VERTRAULICH – NICHT ZUR VERÖFFENTLICHUNG");
      expect(vollCsv).toContain("# Fassung / Stand;2026/27-v9");
      expect(vollCsv).toContain("VERTRAULICH – Vollfassung");

      // P1-10: Doppelte Versionsnummer wird VOR dem Backup abgelehnt (409)
      const backupsVorher = fs.readdirSync(backupDir).length;
      expect(() =>
        erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), {
          plan_id: "2026/27-1",
          versionsnummer: "2026/27-v9",
          benutzer_kennung: "sl@test",
          backupDir,
        }),
      ).toThrow(/bereits/);
      expect(fs.readdirSync(backupDir).length).toBe(backupsVorher);

      // P1-10: Chronologische Sortierung v9 vor v10 (nicht lexikografisch!)
      // Sicherstellen, dass f2 mindestens 2 ms nach f1 liegt (für deterministisches erstellt_am)
      const waitUntil = Date.now() + 3;
      while (Date.now() < waitUntil) {
        // kurzer Taktabstand für ISO-Millisekundenstempel
      }
      const f2 = erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), {
        plan_id: "2026/27-1",
        versionsnummer: "2026/27-v10",
        benutzer_kennung: "sl@test",
      });
      expect(f2.versionsnummer).toBe("2026/27-v10");
      const wsFass = berechneAufgabenGvpWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15")!;
      // Neueste zuerst: v10 vor v9!
      expect(wsFass.fassungen[0]?.versionsnummer).toBe("2026/27-v10");
      expect(wsFass.fassungen[1]?.versionsnummer).toBe("2026/27-v9");

      // P2-15: DB-Trigger blockiert nachträgliche Manipulation von abzug_json!
      expect(() =>
        conn.sqlite.prepare(`UPDATE gvp_fassung SET abzug_json = '{}' WHERE fassung_id = ?`).run(f1.fassung_id),
      ).toThrow(/unveraenderlich/);
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("Review-Regression P1-11, P1-12, P2-19, P2-21, P2-22, P2-23, P2-24: Erneuerte Nachweise, Lehrbefähigungs-Sperre & Sekretariat-Grenzen", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug1 = ladePlanAbzugAusDb(conn.db);

      // P1-12: Fach-Lehrbefähigung darf im Sekretariat nicht eingetragen werden (403)
      const lehrbefaehigung = abzug1.qualifikationen.find((q) => q.art === "Lehrbefähigung")!;
      expect(() =>
        trageNeuenNachweisEin(conn, {
          person_id: "P_001",
          qualifikation_id: lehrbefaehigung.qualifikation_id,
          nachweis: "Unzulässiger Eintrag",
          erworben_am: "2026-09-01",
          gueltig_bis: null,
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/Pflichtnachweise/);

      // P2-22: Künftiges Ausstellungsdatum wird abgelehnt
      const pflichtQual = abzug1.qualifikationen.find((q) => q.fach_id === null)!;
      expect(() =>
        trageNeuenNachweisEin(conn, {
          person_id: "P_001",
          qualifikation_id: pflichtQual.qualifikation_id,
          nachweis: "Zukunft",
          erworben_am: "2099-01-01",
          gueltig_bis: null,
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/Zukunft/);

      // P1-11: Abgelaufenen Pflichtnachweis anlegen (muss überall gemeldet werden), dann erneuern -> weder Lagebild, GVP-Fristen, Gesprächsanlässe noch Sekretariat melden „abgelaufen“!
      trageNeuenNachweisEin(conn, {
        person_id: "P_002",
        qualifikation_id: pflichtQual.qualifikation_id,
        nachweis: "Alter Kurs 2024",
        erworben_am: "2024-01-10",
        gueltig_bis: "2026-01-10",
        benutzer_kennung: "sek@test",
      });
      const lbVorher = berechneLagebild(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15");
      expect(
        lbVorher.fristen.some((f) => f.id.startsWith(`nachw_P_002_${pflichtQual.qualifikation_id}_`)),
      ).toBe(true);

      trageNeuenNachweisEin(conn, {
        person_id: "P_002",
        qualifikation_id: pflichtQual.qualifikation_id,
        nachweis: "Auffrischung 2026",
        erworben_am: "2026-10-01",
        gueltig_bis: "2028-10-01",
        benutzer_kennung: "sek@test",
      });
      const abzugErneuert = ladePlanAbzugAusDb(conn.db);
      const lb = berechneLagebild(abzugErneuert, "2026/27-1", "2026-10-15");
      expect(
        lb.fristen.some(
          (f) => f.id.startsWith(`nachw_P_002_${pflichtQual.qualifikation_id}_`),
        ),
      ).toBe(false);
      const k3 = berechneKollegiumStufe3Daten(abzugErneuert, "2026/27-1", "2026-10-15")!;
      expect(
        k3.gespraechsanlaesse.some(
          (g) =>
            g.person_id === "P_002" &&
            g.titel.includes("abgelaufen") &&
            g.detail.includes("2026-01-10"),
        ),
      ).toBe(false);
      const gvpWs = berechneAufgabenGvpWorkspace(abzugErneuert, "2026/27-1", "2026-10-15")!;
      expect(
        gvpWs.fristen.some(
          (f) => f.id.startsWith(`nw_P_002_${pflichtQual.qualifikation_id}_`),
        ),
      ).toBe(false);

      // P2-19: Varianten-ID im Sekretariat abgewiesen (400)
      expect(() => berechneSekretariatWorkspace(abzugErneuert, "2027/28-1-V1", "2026-10-15")).toThrow(/Arbeitsvariante/);

      // P2-23: Externe Person darf nicht auf dienstherr="Land" umgestellt werden
      const extPers = abzugErneuert.personen.find((p) => p.dienstherr !== "Land" && !p.ist_platzhalter)!;
      expect(() =>
        aktualisiereExternenVertrag(conn, {
          person_id: extPers.person_id,
          dienstherr: "Land",
          befristet_bis: null,
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/Land/);

      // P2-24: Idempotentes Abhaken bewahrt erledigt_am / erledigt_von
      const ber = erstelleSvwsBerichtigung(conn, {
        plan_id: "2026/27-1",
        text_inhalt: "Prüfpunkt Test",
        bezug: "TEST",
        benutzer_kennung: "sek1@test",
      });
      setzeSvwsBerichtigungStatus(conn, {
        berichtigung_id: ber.berichtigung_id,
        status: "erledigt",
        benutzer_kennung: "sek1@test",
      });
      const nach1 = ladePlanAbzugAusDb(conn.db).svws_berichtigungen!.find((b) => b.berichtigung_id === ber.berichtigung_id)!;
      setzeSvwsBerichtigungStatus(conn, {
        berichtigung_id: ber.berichtigung_id,
        status: "erledigt",
        benutzer_kennung: "sek2@test",
      });
      const nach2 = ladePlanAbzugAusDb(conn.db).svws_berichtigungen!.find((b) => b.berichtigung_id === ber.berichtigung_id)!;
      expect(nach2.erledigt_von).toBe(nach1.erledigt_von);
      expect(nach2.erledigt_am).toBe(nach1.erledigt_am);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Nach-Review-Regression N-2, N-3, N-4, N-5, P2-a, P2-c, P2-d, P2-e, P2-f, P2-g", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      const abzug = ladePlanAbzugAusDb(conn.db);
      const svwsAufgabe = abzug.aufgaben.find((a) => a.art !== "Unterricht" && a.fuehrende_quelle === "SVWS")!;

      // N-2: SVWS-Sperre greift auch über einen Planungsstand (2027/28-1)!
      expect(() =>
        setzeAufgabeAktiv(conn, {
          aufgabe_id: svwsAufgabe.aufgabe_id,
          plan_id: "2027/28-1",
          aktiv: false,
          erwartete_version: svwsAufgabe.version ?? 1,
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/SVWS/);

      expect(() =>
        speichereAufgabe(conn, {
          aufgabe_id: svwsAufgabe.aufgabe_id,
          plan_id: "2027/28-1",
          erwartete_version: svwsAufgabe.version ?? 1,
          benutzer_kennung: "sl@test",
          bezeichnung: "Umbenannt über Planungsstand",
          art: svwsAufgabe.art,
          funktionsart: svwsAufgabe.funktionsart,
          gvp_bereich: svwsAufgabe.gvp_bereich,
          gvp_sortierung: svwsAufgabe.gvp_sortierung,
          aufgabenbeschreibung: svwsAufgabe.aufgabenbeschreibung ?? null,
          uebergeordnete_aufgabe_id: svwsAufgabe.uebergeordnete_aufgabe_id ?? null,
          ziel_id: svwsAufgabe.ziel_id,
          fundstelle: svwsAufgabe.fundstelle ?? "§ 18 ADO",
          besetzung_durch: svwsAufgabe.besetzung_durch,
          aktiv: true,
          herkunft: "Organisation",
          soll_personen: 1,
          soll_vertretung: 0,
          anrechnung_vorgesehen_std: 0,
          anrechnung_aus: null,
        }),
      ).toThrow(/SVWS/);

      // N-4 + N-3: Teilweiser Einsatz ab Tag 2 (2027-08-02) im künftigen Plan 2027/28-1 zählt als besetzt (NICHT unbesetzt!)
      // und bringt zeitanteilig 199 ch (183/184 von 200 ch) in ALLEN Sichten!
      const p6Basis = berechneUnterrichtssollMap(abzug, "2027/28-1").get("P_006")?.anrechnung_ch ?? 0;
      const teilAufg = speichereAufgabe(conn, {
        plan_id: "2027/28-1",
        benutzer_kennung: "sl@test",
        bezeichnung: "Teilzeitraum-Aufgabe Tag 2",
        art: "organisatorische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: null,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 2,
        anrechnung_aus: "Anrechnungsstunden der Schule",
      });
      speichereAufgabeEinsatz(conn, {
        plan_id: "2027/28-1",
        aufgabe_id: teilAufg.aufgabe_id,
        person_id: "P_006",
        rolle: "Leitung",
        anrechnungsstunden_std: 2,
        anrechnung_aus: "Anrechnungsstunden der Schule",
        beginnt_am: "2027-08-02",
        endet_am: null,
        benutzer_kennung: "sl@test",
      });

      const abzugTeil = ladePlanAbzugAusDb(conn.db);
      const wsZukunft = berechneAufgabenGvpWorkspace(abzugTeil, "2027/28-1", "2026-10-15")!;
      const knotenTeil = wsZukunft.bereiche.flatMap((b) => b.aufgaben).find((a) => a.aufgabe_id === teilAufg.aufgabe_id)!;
      expect(knotenTeil.zustaende.unbesetzt).toBe(false);
      expect(knotenTeil.ist_personen).toBe(1);
      expect(knotenTeil.anrechnung_vergeben_ch).toBe(199);

      const kolAusgabeTeil = erzeugeGvpAusgabeDaten(abzugTeil, "2027/28-1", "kollegium", { heuteIso: "2026-10-15" });
      const zeileTeil = kolAusgabeTeil.bereiche.flatMap((b) => b.zeilen).find((z) => z.aufgabe_id === teilAufg.aufgabe_id)!;
      expect(zeileTeil.zustaendige).toHaveLength(1);
      expect(zeileTeil.zustaendige[0]?.beginnt_am).toBe("2027-08-02");

      // N-3: Unterrichtssoll, Kollegiumsliste & UV-Workspace alle exakt +199 ch!
      expect((berechneUnterrichtssollMap(abzugTeil, "2027/28-1").get("P_006")?.anrechnung_ch ?? 0) - p6Basis).toBe(199);
      expect((berechneKollegiumListe(abzugTeil, "2027/28-1").find((k) => k.person_id === "P_006")?.anrechnung_ch ?? 0) - p6Basis).toBe(199);
      expect((berechneUvWorkspace(abzugTeil, "2027/28-1", "2026-10-15")!.lehrkraefte.find((l) => l.person_id === "P_006")?.anrechnung_ch ?? 0) - p6Basis).toBe(199);

      // N-3: Deaktivierte Aufgabe zählt auch in berechneKollegiumListe & berechneUvWorkspace 0 ch!
      setzeAufgabeAktiv(conn, {
        aufgabe_id: teilAufg.aufgabe_id,
        plan_id: "2027/28-1",
        aktiv: false,
        erwartete_version: teilAufg.version,
        benutzer_kennung: "sl@test",
      });
      const abzugDeakt = ladePlanAbzugAusDb(conn.db);
      expect(berechneKollegiumListe(abzugDeakt, "2027/28-1").find((k) => k.person_id === "P_006")?.anrechnung_ch).toBe(p6Basis);
      expect(berechneUvWorkspace(abzugDeakt, "2027/28-1", "2026-10-15")!.lehrkraefte.find((l) => l.person_id === "P_006")?.anrechnung_ch).toBe(p6Basis);

      // N-5 + P2-c + P2-d: Archivierte Fassung schwärzt auch gelöschte Personen, erhält Fachkürzel (FRA/ENG) & Komposita!
      const pTest = ladePlanAbzugAusDb(conn.db).personen.find((p) => p.person_id === "P_007")!;
      const schwaerzAufg = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: `Fachschaftsarbeit FRA und ENG`,
        art: "organisatorische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "1.2 Fachbereichskoordination",
        gvp_sortierung: null,
        aufgabenbeschreibung: `Betreuung für Klein- und Großgruppen, Winter-Sportfest, Martin-Luther-Tag, schwarz-weiß. Kontakt: ${pTest.name}s (${pTest.kuerzel}).`,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 0,
        anrechnung_aus: null,
      });
      speichereAufgabeEinsatz(conn, {
        plan_id: "2026/27-1",
        aufgabe_id: schwaerzAufg.aufgabe_id,
        person_id: pTest.person_id,
        rolle: "Leitung",
        anrechnungsstunden_std: 0,
        anrechnung_aus: null,
        beginnt_am: null,
        endet_am: null,
        benutzer_kennung: "sl@test",
      });
      const fArchiv = erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), {
        plan_id: "2026/27-1",
        versionsnummer: "2026/27-archiv-n5",
        benutzer_kennung: "sl@test",
      });
      // Person pTest aus dem aktuellen Bestand entfernen (simuliert späteren Abgang/Löschung)
      conn.sqlite.prepare(`DELETE FROM person WHERE person_id = ?`).run(pTest.person_id);
      const ausgabeArchiv = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "struktur", {
        fassungId: fArchiv.fassung_id,
        conn,
      });
      const zeileArchiv = ausgabeArchiv.bereiche
        .flatMap((b) => b.zeilen)
        .find((z) => z.aufgabe_id === schwaerzAufg.aufgabe_id)!;
      // N-5 + P2-d: Ausgeschiedene Person & Genitiv-s geschwärzt!
      expect(zeileArchiv.aufgabenbeschreibung).not.toContain(pTest.name);
      expect(zeileArchiv.aufgabenbeschreibung).not.toContain(pTest.kuerzel);
      // P2-c: Fachkürzel & Komposita bleiben intakt!
      expect(zeileArchiv.bezeichnung).toContain("FRA");
      expect(zeileArchiv.bezeichnung).toContain("ENG");
      expect(zeileArchiv.aufgabenbeschreibung).toContain("Klein- und Großgruppen");
      expect(zeileArchiv.aufgabenbeschreibung).toContain("Winter-Sportfest");
      expect(zeileArchiv.aufgabenbeschreibung).toContain("Martin-Luther-Tag");
      expect(zeileArchiv.aufgabenbeschreibung).toContain("schwarz-weiß");

      // P2-f: Unausgeglichene Anführungszeichen & Herkunft „Schulprogramm“ werden vom Tabellen-Parser abgelehnt
      const badQuote = parseGvpTabellenText(`"Unbeendet;2 Schulspezifische Schwerpunkte;HOF;Leitung;0;;Organisation;`);
      expect(badQuote[0]?.fehler).toMatch(/Anführungszeichen/);
      const badSp = parseGvpTabellenText(`Ohne Ziel;2 Schulspezifische Schwerpunkte;HOF;Leitung;0;;Schulprogramm;`);
      expect(badSp[0]?.fehler).toMatch(/Schulprogrammziel/);

      // P2-g: „Land NRW“ wird abgewiesen und Wechsel weg von „Land“ bei nichtlehrendem Landespersonal gesperrt
      const extPers = ladePlanAbzugAusDb(conn.db).personen.find((p) => p.dienstherr !== "Land" && !p.ist_platzhalter)!;
      expect(() =>
        aktualisiereExternenVertrag(conn, {
          person_id: extPers.person_id,
          dienstherr: "Land NRW",
          befristet_bis: null,
          benutzer_kennung: "sek@test",
        }),
      ).toThrow(/Land/);

      // P2-a: Zahländerung im SVWS-Warnungstext erledigt den Eintrag NICHT fälschlich und behält die Notiz!
      const baseImp: ImportPaketV1 = {
        format: "fachwerk-import.v1",
        erzeugt_am: "2028-09-01T10:00:00Z",
        extraktor_version: "0.1.0",
        paket_sha256: "0".repeat(64),
        schule: {
          schulnummer: "999999",
          schulform: "GY",
          bezeichnung: "Test",
          svws_revision: 70,
          is_tainted: false,
        },
        abschnitt: {
          svws_abschnitt_id: 99,
          schuljahr: "2028/29",
          halbjahr: "2028/29-1",
          gilt_ab: "2028-08-01",
          gilt_bis: "2029-01-31",
        },
        profil: "klassisch",
        faecher: [],
        personen: [],
        kapazitaeten: [],
        qualifikationen: [],
        jahrgaenge: [],
        klassenleitungen: [],
        lerngruppen: [],
        anrechnungen: [],
        funktionen: [],
        summenprobe_quelle: {
          unterricht_deputat_gesamt_ch: 0,
          anrechnung_gesamt_ohne_945_ch: 0,
          je_lehrer_unterricht_ch: {},
          je_lehrer_anrechnung_ch: {},
        },
        warnungen: [
          {
            kategorie: "im_svws_berichtigen",
            code: "UEBERLAPPUNG",
            text: "Überlappende Schülergruppen (3 gemeinsame Einträge)",
            bezug: "M-GK1",
          },
        ],
      };
      uebernehmeImportPaket(conn, baseImp);
      const berVor = ladePlanAbzugAusDb(conn.db).svws_berichtigungen!.find((b) => b.code === "UEBERLAPPUNG")!;
      setzeSvwsBerichtigungStatus(conn, {
        berichtigung_id: berVor.berichtigung_id,
        status: "offen",
        notiz: "Rückfrage an Kursleitung läuft",
        benutzer_kennung: "sek@test",
      });
      // Folgeimport mit geänderter Zahl (4 statt 3)
      uebernehmeImportPaket(conn, {
        ...baseImp,
        warnungen: [
          {
            kategorie: "im_svws_berichtigen",
            code: "UEBERLAPPUNG",
            text: "Überlappende Schülergruppen (4 gemeinsame Einträge)",
            bezug: "M-GK1",
          },
        ],
      });
      const alleUeberl = ladePlanAbzugAusDb(conn.db).svws_berichtigungen!.filter((b) => b.code === "UEBERLAPPUNG");
      expect(alleUeberl).toHaveLength(1);
      expect(alleUeberl[0]?.status).toBe("offen");
      expect(alleUeberl[0]?.text_inhalt).toContain("4 gemeinsame Einträge");
      expect(alleUeberl[0]?.notiz).toBe("Rückfrage an Kursleitung läuft");

      // A-1: Namen in Bindestrich-Wörtern („Hoffmann-AG Robotik“, „Schulz-Hoffmann koordiniert“) erzeugen
      // Vorab-Warnung (PERSONENDATEN_VERDACHT_IN_FREITEXT), ohne echte Komposita in Ausgabe 1 blind zu zerstören!
      const pHof = ladePlanAbzugAusDb(conn.db).personen.find((p) => p.name.length >= 5 && !p.ist_platzhalter)!;
      const bindestrichAufg = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: `${pHof.name}-AG Robotik`,
        art: "AG",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: `Koordination durch das ${pHof.name}-Team.`,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 0,
        anrechnung_aus: null,
      });
      const wsA1 = berechneAufgabenGvpWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15")!;
      expect(
        wsA1.vorab_pruefung.some(
          (h) =>
            h.code === "PERSONENDATEN_VERDACHT_IN_FREITEXT" &&
            h.aufgabe_id === bindestrichAufg.aufgabe_id &&
            h.detail.includes(pHof.name),
        ),
      ).toBe(true);
    } finally {
      conn.sqlite.close();
    }
  });

  it("normalisiert leere Zeichenketten für anrechnung_aus, beginnt_am und endet_am auf null (ohne v7-Trigger-Fehler)", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);
      // Aufgabe ohne Anrechnung mit leerem String für anrechnung_aus -> NULL statt ''
      const aLeer = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: "Aufgabe mit leerem Topf",
        art: "organisatorische Sonderaufgabe",
        funktionsart: "",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: "   ",
        uebergeordnete_aufgabe_id: "",
        ziel_id: "",
        fundstelle: "",
        besetzung_durch: "   ",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 0,
        anrechnung_aus: "",
      });
      const bedarfLeer = conn.sqlite
        .prepare(`SELECT anrechnung_aus FROM bedarf WHERE aufgabe_id = ? AND plan_id = '2026/27-1'`)
        .get(aLeer.aufgabe_id) as { anrechnung_aus: string | null };
      expect(bedarfLeer.anrechnung_aus).toBeNull();

      // Aufgabe mit Anrechnung > 0 und nur Whitespace im Topf -> Fallback auf Standard-Topf
      const aMitAnr = speichereAufgabe(conn, {
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
        bezeichnung: "Aufgabe mit Fallback-Topf",
        art: "organisatorische Sonderaufgabe",
        funktionsart: "dauerhaft übertragen",
        gvp_bereich: "2 Schulspezifische Schwerpunkte",
        gvp_sortierung: null,
        aufgabenbeschreibung: null,
        uebergeordnete_aufgabe_id: null,
        ziel_id: null,
        fundstelle: null,
        besetzung_durch: "Schulleitung",
        aktiv: true,
        herkunft: "Organisation",
        soll_personen: 1,
        soll_vertretung: 0,
        anrechnung_vorgesehen_std: 1,
        anrechnung_aus: "   ",
      });
      const bedarfMitAnr = conn.sqlite
        .prepare(`SELECT anrechnung_aus FROM bedarf WHERE aufgabe_id = ? AND plan_id = '2026/27-1'`)
        .get(aMitAnr.aufgabe_id) as { anrechnung_aus: string | null };
      expect(bedarfMitAnr.anrechnung_aus).toBe("Anrechnungsstunden der Schule");

      // Einsatz mit anrechnung_aus: "", beginnt_am: "2026-08-01", endet_am: "" -> kein Zeitraum-/Enum-Trigger-Fehler
      const ein1 = speichereAufgabeEinsatz(conn, {
        plan_id: "2026/27-1",
        aufgabe_id: aMitAnr.aufgabe_id,
        person_id: "P_006",
        rolle: "Leitung",
        anrechnungsstunden_std: 1,
        anrechnung_aus: "",
        beginnt_am: "2026-08-01",
        endet_am: "",
        benutzer_kennung: "sl@test",
      });
      const ein1Row = conn.sqlite
        .prepare(`SELECT anrechnung_aus, beginnt_am, endet_am FROM einsatz WHERE einsatz_id = ?`)
        .get(ein1.einsatz_id) as { anrechnung_aus: string | null; beginnt_am: string | null; endet_am: string | null };
      expect(ein1Row).toEqual({
        anrechnung_aus: "Anrechnungsstunden der Schule",
        beginnt_am: "2026-08-01",
        endet_am: null,
      });

      // Update mit beginnt_am: "", endet_am: "2027-01-31", anrechnung_aus: "  " und 0 Std. -> NULL
      speichereAufgabeEinsatz(conn, {
        einsatz_id: ein1.einsatz_id,
        plan_id: "2026/27-1",
        aufgabe_id: aMitAnr.aufgabe_id,
        person_id: "P_006",
        rolle: "Leitung",
        anrechnungsstunden_std: 0,
        anrechnung_aus: "   ",
        beginnt_am: "",
        endet_am: "2027-01-31",
        benutzer_kennung: "sl@test",
      });
      const ein1Updated = conn.sqlite
        .prepare(`SELECT anrechnung_aus, beginnt_am, endet_am FROM einsatz WHERE einsatz_id = ?`)
        .get(ein1.einsatz_id) as { anrechnung_aus: string | null; beginnt_am: string | null; endet_am: string | null };
      expect(ein1Updated).toEqual({
        anrechnung_aus: null,
        beginnt_am: null,
        endet_am: "2027-01-31",
      });
    } finally {
      conn.sqlite.close();
    }
  });
});
