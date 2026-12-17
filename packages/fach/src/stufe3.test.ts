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
  berechneKollegiumStufe3Daten,
  berechneSekretariatWorkspace,
  erstelleAufgabeAusPruefliste,
  erstelleGvpFassung,
  erstelleSvwsBerichtigung,
  erzeugeGvpAusgabeDaten,
  erzeugeGvpCsv,
  importiereGvpTabelle,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  parseGvpTabellenText,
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

      const wsDanach = berechneAufgabenGvpWorkspace(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-10-15")!;
      expect(wsDanach.fassungen).toHaveLength(2);
      const latest = wsDanach.fassungen[0]!;
      expect(latest.versionsnummer).toBe("2026/27-v2");
      expect(latest.diff_zur_vorfassung.some((d) => d.aufgabe_id === neu.aufgabe_id && d.art === "neu")).toBe(true);

      // Gespeicherte Fassung 1 bleibt unveränderlich (enthält die neue Aufgabe NICHT!)
      const f1Ausgabe = erzeugeGvpAusgabeDaten(ladePlanAbzugAusDb(conn.db), "2026/27-1", "vollfassung", {
        fassungId: f1.fassung_id,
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
          plan_id: "2026/27-1",
          benutzer_kennung: "sl@test",
          bezeichnung: "Schulleitung",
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

      // 1-Klick-Anlage aus Rechtlicher Prüfliste + Sortierung verschieben
      const plRes = erstelleAufgabeAusPruefliste(conn, {
        plan_id: "2026/27-1",
        schluessel: "RP_SCHUTZKONZEPT",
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
});
