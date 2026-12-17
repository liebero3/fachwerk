import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  aenderungsprotokoll,
  openFachwerkDb,
  person,
  person_extern,
  person_qualifikation,
  schule_einstellung,
  svws_berichtigung,
  vereinbarung,
  wunsch,
} from "@fachwerk/schema";
import { eq } from "drizzle-orm";
import {
  berechneJwkFingerabdruck,
  berechneVereinbarungInhaltHash,
  entpackeHinPaket,
  erzeugePortalSchluesselSet,
  generiereKopplungscode,
  generiereKopplungscodeSalz,
  hashKopplungscode,
  istSelbstauskunftQualifikationArt,
  verpackeRueckPaket,
} from "@fachwerk/portal-paket";
import {
  aktualisiereSchuleEinstellungen,
  beantworteRueckmeldung,
  berechneAbgangsvorschau,
  berechneLagebild,
  berechneMehrjahresVorschau,
  berechnePersonenblatt,
  berechneSekretariatWorkspace,
  bereinigeVerfalleneWuensche,
  erzeugeKopplungscode,
  erzeugePortalHinPaket,
  importiereMusterschuleJson,
  ladeOderInitialisierePortalVerbindung,
  ladePlanAbzugAusDb,
  ladePortalStatus,
  listeRueckmeldungen,
  listeVereinbarungenFuerPerson,
  setzeSvwsBerichtigungStatus,
  speicherePortalKonfiguration,
  speichereVereinbarung,
  uebernehmePortalRueckPaket,
  validierePortalUrl,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");

function setupKernMitMusterschule() {
  const conn = openFachwerkDb(":memory:");
  const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8"));
  importiereMusterschuleJson(conn, raw);
  return conn;
}

describe("@fachwerk/fach – Stufe 4 (Portal-Paketaustausch, Vereinbarungen, Rückmeldungen & Sicherheitshärtung)", () => {
  it("führt einen vollständigen Hin-/Rück-Abgleich im Kern mit echter Löschung, Zwei-Seiten-Vereinbarung, 4-Stationen-Rückmeldung, OIDC-Kopplung & Audit-Log durch", async () => {
    const conn = setupKernMitMusterschule();
    try {
      const portalKeys = await erzeugePortalSchluesselSet("portal");
      const kernStatusVor = await ladePortalStatus(conn);
      const konf = await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        erwarteter_sign_fingerabdruck: berechneJwkFingerabdruck(portalKeys.sign_pub_jwk),
        erwarteter_enc_fingerabdruck: berechneJwkFingerabdruck(portalKeys.enc_pub_jwk),
        benutzer_kennung: "sl@test",
      });
      expect(konf.kanal_id).toMatch(/^[0-9a-f]{64}$/);
      const kanalId = konf.kanal_id!;

      aktualisiereSchuleEinstellungen(conn, {
        selbstauskunft_aktiv: true,
        benutzer_kennung: "sl@test",
      });

      // Schulleitung legt Vereinbarung (Klasse 3) an -> darf NICHT einseitig von beiden bestätigt sein
      const ver = speichereVereinbarung(conn, {
        person_id: "P_001",
        aufgabe_id: "A_GVP_JUFO",
        ziel: "Übergabe Jugend forscht im Tandem bis Ende Schuljahr",
        unterstuetzung: "Einarbeitung im Tandem",
        termin: "2027-06-15",
        status: "offen",
        gespraech_am: "2026-12-10",
        ruecksprache_bis: "2027-07-31",
        benutzer_kennung: "sl@test",
      });
      const verNachAnlage = listeVereinbarungenFuerPerson(conn, "P_001").find(
        (v) => v.vereinbarung_id === ver.vereinbarung_id,
      )!;
      expect(verNachAnlage.von_beiden_bestaetigt).toBe(false);
      expect(verNachAnlage.lk_bestaetigt_am).toBeNull();

      // Datenschutz-Audit: KEIN Klartext der Vereinbarung im Änderungsprotokoll!
      const verLogs = conn.db
        .select()
        .from(aenderungsprotokoll)
        .where(eq(aenderungsprotokoll.tabelle, "vereinbarung"))
        .all();
      expect(JSON.stringify(verLogs)).not.toContain("Übergabe Jugend forscht");
      expect(JSON.stringify(verLogs)).not.toContain("Einarbeitung im Tandem");

      // Einmal-Kopplungscode für P_002 erzeugen
      const kpl = erzeugeKopplungscode(conn, {
        person_id: "P_002",
        gueltig_tage: 30,
        benutzer_kennung: "sl@test",
        heuteIso: "2026-12-17",
      });

      // Hin-Paket #1 erzeugen & entschlüsseln
      const hin1 = await erzeugePortalHinPaket(conn, {
        benutzer_kennung: "sl@test",
        heuteIso: "2026-12-17",
      });
      expect(hin1.paket_nr).toBe(1);
      expect(hin1.personen_anzahl).toBeGreaterThanOrEqual(75);

      const { paket: hin1Plain } = await entpackeHinPaket(hin1.umschlag, {
        empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
        senderSignPubJwk: kernStatusVor.kern_public_keys.sign_pub_jwk,
      });
      expect(hin1Plain.kanal_id).toBe(kanalId);

      // P0-1: Qualifikationskatalog im Hin-Paket enthält KEINE Pflichtnachweise / Lehrbefähigungen!
      expect(hin1Plain.kataloge.qualifikationen.length).toBeGreaterThan(0);
      for (const q of hin1Plain.kataloge.qualifikationen) {
        expect(istSelbstauskunftQualifikationArt(q.art)).toBe(true);
      }

      // Datenschutz-Audit: KEINE Geburtsdaten und KEINE Abgangsdaten im Hin-Paket!
      const hin1Str = JSON.stringify(hin1Plain);
      expect(hin1Str).not.toContain("geburtsdatum");
      expect(hin1Str).not.toContain("abgang_voraussichtlich");
      const alleGeb = conn.db
        .select({ g: person.geburtsdatum })
        .from(person)
        .all()
        .map((r) => r.g)
        .filter(Boolean);
      for (const g of alleGeb) {
        expect(hin1Str).not.toContain(g!);
      }

      const p1Ausschnitt = hin1Plain.personen.find((p) => p.person_id === "P_001")!;
      const p2Ausschnitt = hin1Plain.personen.find((p) => p.person_id === "P_002")!;
      expect(p2Ausschnitt.kopplungscodes).toHaveLength(1);
      const codeEntry = p2Ausschnitt.kopplungscodes[0]!;
      expect(codeEntry.code_hash).toBe(hashKopplungscode(kpl.code, codeEntry.code_salt));
      const verImHin = p1Ausschnitt.vereinbarungen.find((v) => v.vereinbarung_id === ver.vereinbarung_id)!;

      // Rück-Paket #1 vom Portal erstellen und einspielen
      const rueck1Umschlag = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
          kanal_id: kanalId,
          paket_nr: 1,
          quittierte_hin_nr: 1,
          erstellt_am: "2026-12-17T21:00:00.000Z",
          schulnummer: hin1Plain.schulnummer,
          wunsch_mutationen: [
            {
              mutation_id: "MUT_1",
              person_id: "P_001",
              aktion: "setzen",
              wunsch_id: "W_NEU_1",
              zeitpunkt: "2026-12-17T21:00:00.000Z",
              daten: {
                fach_id: "F_CH",
                aufgabe_id: null,
                lerngruppe_id: null,
                qualifikation_id: null,
                richtung: "fortbilden",
                text_inhalt: "Neue Experimentier-Fortbildung",
                erfasst_am: "2026-12-17",
                verfaellt_am: "2028-12-17",
                sichtbar_fuer: "nur Schulleitung",
              },
            },
            {
              mutation_id: "MUT_2",
              person_id: "P_001",
              aktion: "loeschen",
              wunsch_id: "W_002",
              zeitpunkt: "2026-12-17T21:00:00.000Z",
            },
          ],
          qualifikation_mutationen: [
            {
              mutation_id: "MUT_3",
              person_id: "P_001",
              aktion: "setzen",
              id: "PQ_SA_1",
              zeitpunkt: "2026-12-17T21:00:00.000Z",
              daten: {
                qualifikation_id: hin1Plain.kataloge.qualifikationen[0]!.qualifikation_id,
                sichtbar_fuer: "nur Schulleitung",
              },
            },
          ],
          rueckmeldungen: [
            {
              rueckmeldung_id: "RM_TEST_1",
              person_id: "P_001",
              bezug_typ: "kapazitaet",
              bezug_id: "Pflichtstunden",
              text_inhalt: "Anrechnungsstunde für Sammlungsleitung fehlt im Stand.",
              erstellt_am: "2026-12-17T21:00:00.000Z",
            },
          ],
          vereinbarung_bestaetigungen: [
            {
              mutation_id: "MUT_4",
              person_id: "P_001",
              vereinbarung_id: ver.vereinbarung_id,
              inhalt_hash: verImHin.inhalt_hash,
              bestaetigt_am: "2026-12-17T21:00:00.000Z",
            },
          ],
          oidc_kopplungen: [
            {
              mutation_id: "MUT_5",
              person_id: "P_002",
              oidc_sub: "kc-sub-p002",
              provider_id: "keycloak",
              code_id: codeEntry.code_id,
              code_hash: codeEntry.code_hash,
              gekoppelt_am: "2026-12-17T21:00:00.000Z",
            },
          ],
        },
        {
          senderSignPrivJwk: portalKeys.sign_priv_jwk,
          empfaengerEncPubJwk: kernStatusVor.kern_public_keys.enc_pub_jwk,
        },
      );

      const imp1 = await uebernehmePortalRueckPaket(conn, {
        umschlag: rueck1Umschlag,
        benutzer_kennung: "sl@test",
        heuteIso: "2026-12-17",
      });
      expect(imp1.wuensche_gesetzt).toBe(1);
      expect(imp1.wuensche_geloescht).toBe(1);
      expect(imp1.qualifikationen_gesetzt).toBe(1);
      expect(imp1.rueckmeldungen_neu).toBe(1);
      expect(imp1.vereinbarungen_bestaetigt).toBe(1);
      expect(imp1.oidc_kopplungen).toBe(1);

      // Echte Löschung prüfen: W_002 physisch aus DB verschwunden!
      expect(conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, "W_002")).all()).toHaveLength(0);
      expect(conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, "W_NEU_1")).all()).toHaveLength(1);
      expect(
        conn.db.select().from(person_qualifikation).where(eq(person_qualifikation.id, "PQ_SA_1")).all()[0]
          ?.erfasst_quelle,
      ).toBe("Selbstauskunft");

      // P1-9: Einzelprotokollierung im aenderungsprotokoll OHNE Klartext!
      const alleLogs = conn.db.select().from(aenderungsprotokoll).all();
      const aktionen = new Set(alleLogs.map((l) => l.aktion));
      expect(aktionen.has("wunsch_erfasst")).toBe(true);
      expect(aktionen.has("wunsch_widerrufen")).toBe(true);
      expect(aktionen.has("selbstauskunft_kenntnis_erfasst")).toBe(true);
      expect(aktionen.has("rueckmeldung_eingegangen")).toBe(true);
      expect(aktionen.has("vereinbarung_durch_lehrkraft_bestaetigt")).toBe(true);
      expect(aktionen.has("oidc_kopplung_eingeloest")).toBe(true);
      expect(JSON.stringify(alleLogs)).not.toContain("Neue Experimentier-Fortbildung");
      expect(JSON.stringify(alleLogs)).not.toContain("kc-sub-p002");

      // Zwei-Seiten-Bestätigung + Herkunft (P1-7a) aktiv!
      const verBest = listeVereinbarungenFuerPerson(conn, "P_001").find(
        (v) => v.vereinbarung_id === ver.vereinbarung_id,
      )!;
      expect(verBest.von_beiden_bestaetigt).toBe(true);
      expect(verBest.herkunft_paket_nr).toBe(1);
      expect(verBest.herkunft_sign_fingerabdruck).toBe(berechneJwkFingerabdruck(portalKeys.sign_pub_jwk));

      // OIDC-Kopplung gespeichert + weiterer Code für bereits gekoppelte Person gesperrt (P1-7b)!
      const oidcP2 = conn.db
        .select()
        .from(person_extern)
        .where(eq(person_extern.person_id, "P_002"))
        .all()
        .find((r) => r.quelle === "OIDC");
      expect(oidcP2?.oidc_sub).toBe("kc-sub-p002");
      expect(() =>
        erzeugeKopplungscode(conn, { person_id: "P_002", benutzer_kennung: "sl@test" }),
      ).toThrow(/bereits per OIDC gekoppelt/);

      // Replay-Schutz auf Rück-Paket #1 -> 409!
      await expect(
        uebernehmePortalRueckPaket(conn, { umschlag: rueck1Umschlag, benutzer_kennung: "sl@test" }),
      ).rejects.toThrow(/Replay-Schutz/);

      // 4-Stationen-Rückmeldung + P2-34 / N-5:
      // - In Station 3 (`im_svws_berichtigen`) bleibt `erledigt_am` noch NULL (Sekretariat hat noch nicht berichtigt!)
      // - Schlüssel trägt das einheitliche Präfix `RUECKMELDUNG::RM_TEST_1`
      // - Abhaken im Sekretariat setzt `erledigt_am`, Wiederöffnen setzt es wieder auf NULL!
      // - Statuswechsel weg von `im_svws_berichtigen` schließt `svws_berichtigung` und setzt `erledigt_am`.
      const lage = berechneLagebild(ladePlanAbzugAusDb(conn.db), "2026/27-1", "2026-12-17");
      expect(lage.fristen.some((f) => f.kategorie === "rueckmeldung" && f.id === "rm_RM_TEST_1")).toBe(true);
      const ant = beantworteRueckmeldung(conn, {
        rueckmeldung_id: "RM_TEST_1",
        status: "im_svws_berichtigen",
        antwort_text: "Wird durch das Sekretariat im SVWS korrigiert.",
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
      });
      expect(ant.svws_berichtigung_id).toBeTruthy();
      const berRowInit = conn.db
        .select()
        .from(svws_berichtigung)
        .where(eq(svws_berichtigung.berichtigung_id, ant.svws_berichtigung_id!))
        .all()[0]!;
      expect(berRowInit.schluessel).toBe("RUECKMELDUNG::RM_TEST_1");
      expect(listeRueckmeldungen(conn, { person_id: "P_001" })[0]?.erledigt_am).toBeNull();

      setzeSvwsBerichtigungStatus(conn, {
        berichtigung_id: ant.svws_berichtigung_id!,
        status: "erledigt",
        benutzer_kennung: "sek@test",
      });
      expect(listeRueckmeldungen(conn, { person_id: "P_001" })[0]?.erledigt_am).toBeTruthy();

      // Wieder öffnen -> `erledigt_am` wird wieder auf NULL zurückgesetzt (N-5)!
      setzeSvwsBerichtigungStatus(conn, {
        berichtigung_id: ant.svws_berichtigung_id!,
        status: "offen",
        benutzer_kennung: "sek@test",
      });
      expect(listeRueckmeldungen(conn, { person_id: "P_001" })[0]?.erledigt_am).toBeNull();

      // Statuswechsel weg von im_svws_berichtigen -> schließt svws_berichtigung & setzt erledigt_am!
      beantworteRueckmeldung(conn, {
        rueckmeldung_id: "RM_TEST_1",
        status: "bestaetigt",
        antwort_text: "Angabe im Plan war doch korrekt.",
        plan_id: "2026/27-1",
        benutzer_kennung: "sl@test",
      });
      const berRowAfter = conn.db
        .select()
        .from(svws_berichtigung)
        .where(eq(svws_berichtigung.berichtigung_id, ant.svws_berichtigung_id!))
        .all()[0]!;
      expect(berRowAfter.status).toBe("erledigt");
      expect(listeRueckmeldungen(conn, { person_id: "P_001" })[0]?.erledigt_am).toBeTruthy();

      // Ungültige plan_id bei beantworteRueckmeldung -> 400 (nicht 500 FK-Fehler, P2-34)
      expect(() =>
        beantworteRueckmeldung(conn, {
          rueckmeldung_id: "RM_TEST_1",
          status: "im_svws_berichtigen",
          antwort_text: "Test",
          plan_id: "GIBT_ES_NICHT",
          benutzer_kennung: "sl@test",
        }),
      ).toThrow(/Planstand nicht gefunden/);

      // Inhaltliche Änderung einer Vereinbarung setzt Bestätigung zurück & lehnt alten Hash ab!
      const alterHash = verBest.inhalt_hash;
      const editRes = speichereVereinbarung(conn, {
        vereinbarung_id: ver.vereinbarung_id,
        person_id: "P_001",
        aufgabe_id: "A_GVP_JUFO",
        ziel: "Geändertes Ziel nach neuem Gespräch",
        unterstuetzung: "Entlastung",
        termin: "2027-07-01",
        status: "offen",
        gespraech_am: "2026-12-10",
        ruecksprache_bis: "2027-07-31",
        expected_version: verBest.version,
        benutzer_kennung: "sl@test",
      });
      expect(editRes.bestaetigung_zurueckgesetzt).toBe(true);
      const verReset = conn.db
        .select()
        .from(vereinbarung)
        .where(eq(vereinbarung.vereinbarung_id, ver.vereinbarung_id))
        .all()[0]!;
      expect(verReset.von_beiden_bestaetigt).toBe(false);
      expect(verReset.lk_bestaetigt_am).toBeNull();

      const staleUmschlag = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
          kanal_id: kanalId,
          paket_nr: 2,
          quittierte_hin_nr: 1,
          erstellt_am: "2026-12-17T22:00:00.000Z",
          schulnummer: hin1Plain.schulnummer,
          wunsch_mutationen: [],
          qualifikation_mutationen: [],
          rueckmeldungen: [],
          vereinbarung_bestaetigungen: [
            {
              mutation_id: "MUT_STALE",
              person_id: "P_001",
              vereinbarung_id: ver.vereinbarung_id,
              inhalt_hash: alterHash,
              bestaetigt_am: "2026-12-17T22:00:00.000Z",
            },
          ],
          oidc_kopplungen: [],
        },
        {
          senderSignPrivJwk: portalKeys.sign_priv_jwk,
          empfaengerEncPubJwk: kernStatusVor.kern_public_keys.enc_pub_jwk,
        },
      );
      const impStale = await uebernehmePortalRueckPaket(conn, {
        umschlag: staleUmschlag,
        benutzer_kennung: "sl@test",
      });
      expect(impStale.vereinbarungen_bestaetigt).toBe(0);
      expect(impStale.warnungen.some((w) => w.includes("VEREINBARUNG_GEAENDERT_NEU_BESTAETIGEN"))).toBe(true);
    } finally {
      conn.sqlite.close();
    }
  });

  it("P0-1: Selbstauskunft ersetzt NIEMALS Pflichtnachweise und bleibt für das Sekretariat & die qualifizierte Reserve unsichtbar", async () => {
    const conn = setupKernMitMusterschule();
    try {
      const portalKeys = await erzeugePortalSchluesselSet("portal");
      const konf = await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });
      const verb = await ladeOderInitialisierePortalVerbindung(conn);
      aktualisiereSchuleEinstellungen(conn, { selbstauskunft_aktiv: true, benutzer_kennung: "sl@test" });

      // 1. Rück-Paket versucht einen Pflichtnachweis (Q_GEFAHR) als Selbstauskunft einzuschleusen -> wird abgelehnt!
      const badRueck = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
          kanal_id: konf.kanal_id!,
          paket_nr: 1,
          quittierte_hin_nr: 0,
          erstellt_am: "2026-12-17T21:00:00.000Z",
          schulnummer: "",
          wunsch_mutationen: [],
          qualifikation_mutationen: [
            {
              mutation_id: "MUT_GEFAHR",
              person_id: "P_010",
              aktion: "setzen",
              id: "PQ_SA_GEFAHR",
              zeitpunkt: "2026-12-17T21:00:00.000Z",
              daten: {
                qualifikation_id: "Q_GEFAHR",
                sichtbar_fuer: "nur Schulleitung",
                erworben_am: "2026-12-01",
                gueltig_bis: "2030-12-01",
              },
            },
          ],
          rueckmeldungen: [],
          vereinbarung_bestaetigungen: [],
          oidc_kopplungen: [],
        },
        {
          senderSignPrivJwk: portalKeys.sign_priv_jwk,
          empfaengerEncPubJwk: verb.kern_enc_jwk,
        },
      );
      const imp = await uebernehmePortalRueckPaket(conn, { umschlag: badRueck, benutzer_kennung: "sl@test" });
      expect(imp.qualifikationen_gesetzt).toBe(0);
      expect(imp.warnungen.some((w) => w.includes("erfordert einen formalen Nachweis"))).toBe(true);
      expect(
        conn.db.select().from(person_qualifikation).where(eq(person_qualifikation.id, "PQ_SA_GEFAHR")).all(),
      ).toHaveLength(0);

      // 2. Tiefenverteidigung: Selbst wenn ein Selbstauskunft-Datensatz direkt in der DB stünde,
      //    ignoriert ihn das Sekretariat, die qualifizierte Reserve UND das formale Personenblatt (Zone 3)!
      conn.db
        .insert(person_qualifikation)
        .values({
          id: "PQ_SA_INJECTED",
          person_id: "P_010",
          qualifikation_id: "Q_GEFAHR",
          nachweis: "Selbstangabe",
          erworben_am: "2026-12-01",
          gueltig_bis: "2030-12-01",
          sichtbar_fuer: "nur Schulleitung",
          erfasst_quelle: "Selbstauskunft",
          stand: "2026-12-17",
        })
        .run();

      const abzug = ladePlanAbzugAusDb(conn.db);
      const sekWs = berechneSekretariatWorkspace(abzug, "2026/27-1", "2026-12-17");
      expect(
        sekWs.nachweise.some((n) => n.person_id === "P_010" && n.qualifikation_id === "Q_GEFAHR"),
      ).toBe(false);

      // Qualifizierte Reserve für Gefahrstoffbeauftragte darf P_010 NICHT enthalten!
      const av = berechneAbgangsvorschau(abzug, "2026/27-1", "P_001", { heuteIso: "2026-12-17" });
      for (const a of av.aufgaben) {
        if (a.aufgabe_id === "A_GVP_GEFAHR") {
          expect(a.qualifizierte_reserve).not.toContain("P_010");
        }
      }

      // Personenblatt Zone 3 (formal) enthält PQ_SA_INJECTED NICHT; Zone 4 (selbst_qualifikationen) nur bei Schalter an!
      const blattAn = berechnePersonenblatt(abzug, "2026/27-1", "P_010", "2026-12-17")!;
      expect(blattAn.qualifikationen.some((q) => q.qualifikation_id === "Q_GEFAHR")).toBe(false);
      expect(blattAn.selbst_qualifikationen?.some((q) => q.id === "PQ_SA_INJECTED")).toBe(true);

      aktualisiereSchuleEinstellungen(conn, { selbstauskunft_aktiv: false, benutzer_kennung: "sl@test" });
      const blattAus = berechnePersonenblatt(ladePlanAbzugAusDb(conn.db), "2026/27-1", "P_010", "2026-12-17")!;
      expect(blattAus.selbst_qualifikationen).toEqual([]);
    } finally {
      conn.sqlite.close();
    }
  });

  it("P1-2: Widerruf/Löschen eines bestehenden Wunschs funktioniert im Kern auch bei ausgeschalteter Selbstauskunft, Neuanlage bleibt gesperrt", async () => {
    const conn = setupKernMitMusterschule();
    try {
      const portalKeys = await erzeugePortalSchluesselSet("portal");
      const konf = await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });
      const verb = await ladeOderInitialisierePortalVerbindung(conn);

      // Selbstauskunft ist AUS (Standard vor D2), P_001 hat aber bereits W_002 aus Altbestand
      aktualisiereSchuleEinstellungen(conn, { selbstauskunft_aktiv: false, benutzer_kennung: "sl@test" });
      expect(conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, "W_002")).all()).toHaveLength(1);

      // Hin-Paket enthält W_002 weiterhin für die betroffene Lehrkraft zum Widerruf!
      const hin = await erzeugePortalHinPaket(conn, { benutzer_kennung: "sl@test", heuteIso: "2026-12-17" });
      const { paket: hinPlain } = await entpackeHinPaket(hin.umschlag, {
        empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
        senderSignPubJwk: verb.kern_sign_jwk,
      });
      expect(hinPlain.selbstauskunft_aktiv).toBe(false);
      expect(hinPlain.personen.find((p) => p.person_id === "P_001")!.wuensche.some((w) => w.wunsch_id === "W_002")).toBe(
        true,
      );

      // Rück-Paket enthält Löschen (muss durch!) UND Neuanlage (muss abgelehnt werden!)
      const rueck = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
          kanal_id: konf.kanal_id!,
          paket_nr: 1,
          quittierte_hin_nr: 1,
          erstellt_am: "2026-12-17T21:00:00.000Z",
          schulnummer: hinPlain.schulnummer,
          wunsch_mutationen: [
            {
              mutation_id: "MUT_DEL_OFF",
              person_id: "P_001",
              aktion: "loeschen",
              wunsch_id: "W_002",
              zeitpunkt: "2026-12-17T21:00:00.000Z",
            },
            {
              mutation_id: "MUT_ADD_OFF",
              person_id: "P_001",
              aktion: "setzen",
              wunsch_id: "W_BLOCKED",
              zeitpunkt: "2026-12-17T21:00:00.000Z",
              daten: {
                fach_id: "F_CH",
                aufgabe_id: null,
                lerngruppe_id: null,
                qualifikation_id: null,
                richtung: "übernehmen",
                erfasst_am: "2026-12-17",
                verfaellt_am: "2028-12-17",
                sichtbar_fuer: "nur Schulleitung",
              },
            },
          ],
          qualifikation_mutationen: [],
          rueckmeldungen: [],
          vereinbarung_bestaetigungen: [],
          oidc_kopplungen: [],
        },
        {
          senderSignPrivJwk: portalKeys.sign_priv_jwk,
          empfaengerEncPubJwk: verb.kern_enc_jwk,
        },
      );
      const imp = await uebernehmePortalRueckPaket(conn, { umschlag: rueck, benutzer_kennung: "sl@test" });
      expect(imp.wuensche_geloescht).toBe(1);
      expect(imp.wuensche_gesetzt).toBe(0);
      expect(imp.warnungen.some((w) => w.includes("ausgeschaltet ist"))).toBe(true);
      expect(conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, "W_002")).all()).toHaveLength(0);
      expect(conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, "W_BLOCKED")).all()).toHaveLength(0);
    } finally {
      conn.sqlite.close();
    }
  });

  it("P1-3, P1-7a, P1-8: erzwingt Rotationsbestätigung, prüft Kanal-ID, setzt Zähler bei Rotation zurück und lehnt Klartext-HTTP ab", async () => {
    const conn = setupKernMitMusterschule();
    try {
      expect(() => validierePortalUrl("http://portal.schule.example")).toThrow(/https:\/\//);
      expect(() => validierePortalUrl("http://169.254.169.254/latest")).toThrow(/gesperrt/);
      expect(() => validierePortalUrl("https://[::ffff:169.254.169.254]/")).toThrow(/gesperrt/);
      expect(() => validierePortalUrl("https://2852039166/")).toThrow(/gesperrt/);
      expect(() => validierePortalUrl("https://user:pass@portal.schule.example")).toThrow(/Zugangsdaten/);
      expect(validierePortalUrl("https://portal.schule.example/")).toBe("https://portal.schule.example");
      expect(validierePortalUrl("http://127.0.0.1:3001")).toBe("http://127.0.0.1:3001");

      const keys1 = await erzeugePortalSchluesselSet("portal");
      const keys2 = await erzeugePortalSchluesselSet("portal");

      const konf1 = await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: keys1.sign_pub_jwk,
        portal_enc_pub_jwk: keys1.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });
      await erzeugePortalHinPaket(conn, { benutzer_kennung: "sl@test", heuteIso: "2026-12-17" });
      expect((await ladePortalStatus(conn)).letzte_hin_nr).toBe(1);

      // Rück-Paket mit falscher Kanal-ID wird abgelehnt (P1-3)
      const verb = await ladeOderInitialisierePortalVerbindung(conn);
      const wrongKanal = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
          kanal_id: "0".repeat(64),
          paket_nr: 1,
          quittierte_hin_nr: 1,
          erstellt_am: "2026-12-17T21:00:00.000Z",
          schulnummer: "",
          wunsch_mutationen: [],
          qualifikation_mutationen: [],
          rueckmeldungen: [],
          vereinbarung_bestaetigungen: [],
          oidc_kopplungen: [],
        },
        { senderSignPrivJwk: keys1.sign_priv_jwk, empfaengerEncPubJwk: verb.kern_enc_jwk },
      );
      await expect(
        uebernehmePortalRueckPaket(conn, { umschlag: wrongKanal, benutzer_kennung: "sl@test" }),
      ).rejects.toThrow(/Kanal-ID/);

      // Schlüsselrotation OHNE explizite Bestätigung -> 409 (P1-7a)
      await expect(
        speicherePortalKonfiguration(conn, {
          portal_sign_pub_jwk: keys2.sign_pub_jwk,
          portal_enc_pub_jwk: keys2.enc_pub_jwk,
          benutzer_kennung: "sl@test",
        }),
      ).rejects.toThrow(/Rotations-Bestätigung/);

      // Schlüsselrotation MIT expliziter Bestätigung -> neuer Kanal + Zähler zurückgesetzt + Fingerabdrücke im Audit-Log!
      const konf2 = await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: keys2.sign_pub_jwk,
        portal_enc_pub_jwk: keys2.enc_pub_jwk,
        schluessel_rotation_bestaetigt: true,
        benutzer_kennung: "sl@test",
      });
      expect(konf2.kanal_gewechselt).toBe(true);
      expect(konf2.kanal_id).not.toBe(konf1.kanal_id);
      const st2 = await ladePortalStatus(conn);
      expect(st2.letzte_hin_nr).toBe(0);
      expect(st2.letzte_rueck_nr).toBe(0);

      const rotLogs = conn.db
        .select()
        .from(aenderungsprotokoll)
        .where(eq(aenderungsprotokoll.aktion, "portal_schluessel_rotiert"))
        .all();
      expect(rotLogs).toHaveLength(1);
      expect(rotLogs[0]!.alt_wert_json).toContain(berechneJwkFingerabdruck(keys1.sign_pub_jwk).slice(0, 16));
      expect(rotLogs[0]!.neu_wert_json).toContain(berechneJwkFingerabdruck(keys2.sign_pub_jwk).slice(0, 16));
    } finally {
      conn.sqlite.close();
    }
  });

  it("P2-5, P2-10, P2-11, P2-12: prüft Hash-Konsistenz, Wunsch-Verfall-Bereinigung, DMZ-Datenminimierung & Fail-Closed uebungsdaten_aktiv", async () => {
    const conn = setupKernMitMusterschule();
    try {
      // P2-5: Hash aus Schema-v6-Migration / Musterschule-Import stimmt exakt mit berechneVereinbarungInhaltHash überein
      const alleVer = conn.db.select().from(vereinbarung).all();
      expect(alleVer.length).toBeGreaterThan(0);
      for (const v of alleVer) {
        const expected = berechneVereinbarungInhaltHash({
          person_id: v.person_id,
          aufgabe_id: v.aufgabe_id,
          ziel: v.ziel,
          unterstuetzung: v.unterstuetzung,
          termin: v.termin,
          status: v.status,
          gespraech_am: v.gespraech_am,
          ruecksprache_bis: v.ruecksprache_bis,
        });
        expect(v.inhalt_hash).toBe(expected);
      }

      // P2-10: bereinigeVerfalleneWuensche löscht abgelaufene Wünsche auch ohne Portal-Rücklauf
      conn.db
        .insert(wunsch)
        .values({
          wunsch_id: "W_ALT_VERFALLEN",
          person_id: "P_005",
          aufgabe_id: "A_GVP_JUFO",
          richtung: "übernehmen",
          erfasst_am: "2023-01-01",
          verfaellt_am: "2025-01-01",
          sichtbar_fuer: "nur Schulleitung",
          erfasst_quelle: "Selbstauskunft",
          stand: "2023-01-01",
        })
        .run();
      expect(bereinigeVerfalleneWuensche(conn, "2026-12-17")).toBeGreaterThanOrEqual(1);
      expect(conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, "W_ALT_VERFALLEN")).all()).toHaveLength(0);

      // P2-11: Im Produktivmodus (uebungsdaten_aktiv = false) gehen NUR gekoppelte Personen / Personen mit offenem Code ins Hin-Paket!
      const portalKeys = await erzeugePortalSchluesselSet("portal");
      await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });
      conn.db.update(schule_einstellung).set({ uebungsdaten_aktiv: false }).run();
      erzeugeKopplungscode(conn, { person_id: "P_003", benutzer_kennung: "sl@test", heuteIso: "2026-12-17" });
      const hinProd = await erzeugePortalHinPaket(conn, { benutzer_kennung: "sl@test", heuteIso: "2026-12-17" });
      expect(hinProd.personen_anzahl).toBe(1);

      // P2-12: Fehlt die schule_einstellung-Zeile, ist uebungsdaten_aktiv strikt false (Fail-Closed!)
      conn.db.delete(schule_einstellung).run();
      const statusOhneEinst = await ladePortalStatus(conn);
      expect(statusOhneEinst.uebungsdaten_aktiv).toBe(false);
    } finally {
      conn.sqlite.close();
    }
  });

  it("erfüllt die Vormerkungen aus dem Stufe-1-Review: Abgangsvorschau-Wunschfilter und 31.01.-Halbjahresgranularität", () => {
    const conn = setupKernMitMusterschule();
    try {
      conn.db
        .insert(wunsch)
        .values([
          {
            wunsch_id: "W_EXPIRED",
            person_id: "P_005",
            aufgabe_id: "A_GVP_JUFO",
            richtung: "übernehmen",
            erfasst_am: "2023-01-01",
            verfaellt_am: "2025-01-01",
            sichtbar_fuer: "nur Schulleitung",
            erfasst_quelle: "Selbstauskunft",
            stand: "2023-01-01",
          },
          {
            wunsch_id: "W_PRIVATE",
            person_id: "P_006",
            aufgabe_id: "A_GVP_JUFO",
            richtung: "übernehmen",
            erfasst_am: "2026-10-01",
            verfaellt_am: "2028-10-01",
            sichtbar_fuer: "nur ich",
            erfasst_quelle: "Selbstauskunft",
            stand: "2026-10-01",
          },
        ])
        .run();

      const abzug = ladePlanAbzugAusDb(conn.db);
      const av = berechneAbgangsvorschau(abzug, "2026/27-1", "P_001", { heuteIso: "2026-12-17" });
      const jufo = av.aufgaben.find((a) => a.aufgabe_id === "A_GVP_JUFO")!;
      expect(jufo.interessierte).not.toContain("P_005");
      expect(jufo.interessierte).not.toContain("P_006");

      const avGesperrt = berechneAbgangsvorschau(abzug, "2026/27-1", "P_001", {
        heuteIso: "2026-12-17",
        nurWennSelbstauskunftAktiv: true,
      });
      expect(avGesperrt.aufgaben.find((a) => a.aufgabe_id === "A_GVP_JUFO")!.interessierte).toEqual([]);

      const blattAus = berechnePersonenblatt(abzug, "2026/27-1", "P_001", "2026-12-17")!;
      expect(blattAus.wuensche).toEqual([]);

      conn.db
        .update(person)
        .set({ abgang_voraussichtlich: "2028-01-31", abgang_sicherheit: "feststehend", abgang_art: "Ruhestand" })
        .where(eq(person.person_id, "P_002"))
        .run();
      const vorschau = berechneMehrjahresVorschau(ladePlanAbzugAusDb(conn.db), "2026/27-1", "F_CH", null, 4)!;
      const sj2728 = vorschau.jahre.find((j) => j.schuljahr === "2027/28")!;
      expect(sj2728.unterjaehriger_wegfall_hj2_ch ?? 0).toBeGreaterThan(0);
      expect(sj2728.unterjaehrige_abgaenge_hj2?.some((x) => x.datum === "2028-01-31")).toBe(true);
    } finally {
      conn.sqlite.close();
    }
  });

  it("lehnt fremd signierte Rück-Pakete strikt ab", async () => {
    const conn = setupKernMitMusterschule();
    try {
      const portalKeys = await erzeugePortalSchluesselSet("portal");
      const fremdKeys = await erzeugePortalSchluesselSet("portal");
      const konf = await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });
      const verb = await ladeOderInitialisierePortalVerbindung(conn);
      const gefaelscht = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
          kanal_id: konf.kanal_id!,
          paket_nr: 1,
          quittierte_hin_nr: 0,
          erstellt_am: "2026-12-17T22:00:00.000Z",
          schulnummer: "",
          wunsch_mutationen: [],
          qualifikation_mutationen: [],
          rueckmeldungen: [],
          vereinbarung_bestaetigungen: [],
          oidc_kopplungen: [],
        },
        {
          senderSignPrivJwk: fremdKeys.sign_priv_jwk,
          empfaengerEncPubJwk: verb.kern_enc_jwk,
        },
      );
      await expect(
        uebernehmePortalRueckPaket(conn, { umschlag: gefaelscht, benutzer_kennung: "sl@test" }),
      ).rejects.toThrow(/Signaturprüfung/);

      expect(hashKopplungscode(generiereKopplungscode(), generiereKopplungscodeSalz())).toHaveLength(64);
    } finally {
      conn.sqlite.close();
    }
  });
});
