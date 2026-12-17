import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  aenderungsprotokoll,
  openFachwerkDb,
  person,
  person_extern,
  person_qualifikation,
  svws_berichtigung,
  vereinbarung,
  wunsch,
} from "@fachwerk/schema";
import { eq } from "drizzle-orm";
import {
  entpackeHinPaket,
  erzeugePortalSchluesselSet,
  generiereKopplungscode,
  hashKopplungscode,
  verpackeRueckPaket,
} from "@fachwerk/portal-paket";
import {
  aktualisiereSchuleEinstellungen,
  beantworteRueckmeldung,
  berechneAbgangsvorschau,
  berechneLagebild,
  berechneMehrjahresVorschau,
  berechnePersonenblatt,
  erzeugeKopplungscode,
  erzeugePortalHinPaket,
  importiereMusterschuleJson,
  ladeOderInitialisierePortalVerbindung,
  ladePlanAbzugAusDb,
  ladePortalStatus,
  listeRueckmeldungen,
  listeVereinbarungenFuerPerson,
  speicherePortalKonfiguration,
  speichereVereinbarung,
  uebernehmePortalRueckPaket,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");

function setupKernMitMusterschule() {
  const conn = openFachwerkDb(":memory:");
  const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8"));
  importiereMusterschuleJson(conn, raw);
  return conn;
}

describe("@fachwerk/fach – Stufe 4 (Portal-Paketaustausch, Vereinbarungen, Rückmeldungen & Vormerkungen)", () => {
  it("führt einen vollständigen Hin-/Rück-Abgleich im Kern mit echter Löschung, Zwei-Seiten-Vereinbarung, 4-Stationen-Rückmeldung & OIDC-Kopplung durch", async () => {
    const conn = setupKernMitMusterschule();
    try {
      const portalKeys = await erzeugePortalSchluesselSet("portal");
      const kernStatusVor = await ladePortalStatus(conn);
      await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });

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
      expect(p2Ausschnitt.kopplungscode_hashes).toContain(hashKopplungscode(kpl.code));
      const verImHin = p1Ausschnitt.vereinbarungen.find((v) => v.vereinbarung_id === ver.vereinbarung_id)!;

      // Rück-Paket #1 vom Portal erstellen und einspielen
      const rueck1Umschlag = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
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
              code_hash: hashKopplungscode(kpl.code),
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

      // Zwei-Seiten-Bestätigung aktiv!
      const verBest = listeVereinbarungenFuerPerson(conn, "P_001").find(
        (v) => v.vereinbarung_id === ver.vereinbarung_id,
      )!;
      expect(verBest.von_beiden_bestaetigt).toBe(true);

      // OIDC-Kopplung gespeichert
      const oidcP2 = conn.db
        .select()
        .from(person_extern)
        .where(eq(person_extern.person_id, "P_002"))
        .all()
        .find((r) => r.quelle === "OIDC");
      expect(oidcP2?.oidc_sub).toBe("kc-sub-p002");

      // Replay-Schutz auf Rück-Paket #1 -> 409!
      await expect(
        uebernehmePortalRueckPaket(conn, { umschlag: rueck1Umschlag, benutzer_kennung: "sl@test" }),
      ).rejects.toThrow(/Replay-Schutz/);

      // 4-Stationen-Rückmeldung: Im Lagebild -> SL antwortet im_svws_berichtigen -> auto svws_berichtigung!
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
      const berRow = conn.db
        .select()
        .from(svws_berichtigung)
        .where(eq(svws_berichtigung.berichtigung_id, ant.svws_berichtigung_id!))
        .all()[0];
      expect(berRow?.quelle).toBe("Rueckmeldung");
      expect(listeRueckmeldungen(conn, { person_id: "P_001" })[0]?.status).toBe("im_svws_berichtigen");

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
      await speicherePortalKonfiguration(conn, {
        portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
        portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
        benutzer_kennung: "sl@test",
      });
      const verb = await ladeOderInitialisierePortalVerbindung(conn);
      const gefaelscht = await verpackeRueckPaket(
        {
          schema_version: "1.0",
          richtung: "rueck",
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

      expect(hashKopplungscode(generiereKopplungscode())).toHaveLength(64);
    } finally {
      conn.sqlite.close();
    }
  });
});
