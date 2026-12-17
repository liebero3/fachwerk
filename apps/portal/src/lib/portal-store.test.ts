import { describe, expect, it } from "vitest";
import {
  berechneVereinbarungInhaltHash,
  erzeugePortalSchluesselSet,
  generiereKopplungscode,
  generiereKopplungscodeSalz,
  hashKopplungscode,
  verpackeHinPaket,
  type PortalHinPaketV1,
  type PortalKopplungscodeEintrag,
} from "@fachwerk/portal-paket";
import { openPortalDb } from "./db";
import {
  bestaetigeVereinbarungImPortal,
  erzeugeRueckPaket,
  holePortalPublicKeys,
  istDemoLoginErlaubt,
  ladeMeinPersonenblatt,
  listeDemoPersonen,
  loescheSelbstQualImPortal,
  loescheWunschImPortal,
  loeseKopplungscodeEin,
  meldeUnstimmigkeitImPortal,
  speichereKernPublicKeys,
  speichereSelbstQualImPortal,
  speichereWunschImPortal,
  verarbeiteHinPaket,
} from "./portal-store";

function baueHinPaket(
  kanalId: string,
  overrides: Partial<PortalHinPaketV1> = {},
  kopplungscodes: PortalKopplungscodeEintrag[] = [],
): PortalHinPaketV1 {
  const verHash = berechneVereinbarungInhaltHash({
    person_id: "P_1",
    aufgabe_id: "A_1",
    ziel: "Tandem",
    unterstuetzung: "Einarbeitung im Tandem",
    termin: "2027-06-01",
    status: "offen",
    gespraech_am: "2026-12-10",
    ruecksprache_bis: null,
  });
  return {
    schema_version: "1.0",
    richtung: "hin",
    kanal_id: kanalId,
    paket_nr: 1,
    quittierte_ruecklauf_nr: 0,
    erstellt_am: "2026-12-17T20:00:00.000Z",
    stand: "2026-12-17",
    schulnummer: "123456",
    schulname: "Muster-Schule",
    uebungsdaten_aktiv: true,
    selbstauskunft_aktiv: true,
    planstand: {
      plan_id: "2026/27-1",
      halbjahr: "2026/27-1",
      art: "gültig",
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
    },
    kataloge: {
      faecher: [{ fach_id: "F_CH", kuerzel: "CH", bezeichnung: "Chemie" }],
      aufgaben: [{ aufgabe_id: "A_1", bezeichnung: "Jugend forscht", art: "Schulprogramm", gvp_bereich: "2.3" }],
      qualifikationen: [
        { qualifikation_id: "Q_1", bezeichnung: "Erste Hilfe", art: "Fortbildung", fach_id: null, stufe: null },
        { qualifikation_id: "Q_GEFAHR", bezeichnung: "Fachkunde Gefahrstoffe", art: "Pflichtnachweis", fach_id: null, stufe: null },
      ],
      lerngruppen: [],
    },
    personen: [
      {
        person_id: "P_1",
        kuerzel: "HOF",
        name: "Hofmann",
        vorname: "Sabine",
        personalgruppe: "Lehrkraft",
        dienstherr: "Land",
        status: "verbeamtet",
        amt: "OStR",
        befristet_bis: null,
        oidc_bindung: null,
        kopplungscodes,
        kopfrechnung: null,
        unterricht: [],
        aufgaben: [],
        qualifikationen: [
          {
            id: "PQ_SVWS_1",
            qualifikation_id: "Q_1",
            bezeichnung: "Erste Hilfe",
            art: "Fortbildung",
            fach_kuerzel: null,
            stufe: null,
            nachweis: "SVWS",
            erfasst_quelle: "SVWS",
            erworben_am: null,
            gueltig_bis: null,
          },
        ],
        geschichte: [],
        wuensche: [
          {
            wunsch_id: "W_ALT_1",
            fach_id: "F_CH",
            aufgabe_id: null,
            lerngruppe_id: null,
            qualifikation_id: null,
            ziel_label: "Chemie",
            richtung: "übernehmen",
            stufe: null,
            jahrgang: null,
            stunden_von_ch: null,
            stunden_bis_ch: null,
            ab_halbjahr: null,
            text_inhalt: "Altbestand",
            erfasst_am: "2026-10-01",
            verfaellt_am: "2028-10-01",
            sichtbar_fuer: "nur Schulleitung",
          },
        ],
        vereinbarungen: [
          {
            vereinbarung_id: "V_1",
            aufgabe_id: "A_1",
            aufgabe_bezeichnung: "Jugend forscht",
            ziel: "Tandem",
            unterstuetzung: "Einarbeitung im Tandem",
            termin: "2027-06-01",
            status: "offen",
            gespraech_am: "2026-12-10",
            sl_bestaetigt_am: "2026-12-10T10:00:00.000Z",
            lk_bestaetigt_am: null,
            von_beiden_bestaetigt: false,
            ruecksprache_bis: null,
            inhalt_hash: verHash,
          },
        ],
        rueckmeldungen: [],
      },
    ],
    ...overrides,
  };
}

describe("@fachwerk/portal – Portal-Store (Quittungsschutz, Isolation, Demo-Verriegelung & Review-Proben)", () => {
  it("schützt unquittierte Wünsche, erzwingt secure_delete, verhindert freie Wunsch-ID (P2-22) und sperrt formale Qualifikationen", async () => {
    const db = openPortalDb(":memory:");
    try {
      // P2-9: secure_delete muss aktiv sein
      expect(db.pragma("secure_delete", { simple: true })).toBe(1);

      const kernKeys = await erzeugePortalSchluesselSet("kern");
      const portalPub = await holePortalPublicKeys(db);
      const { kanal_id } = await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });

      const code = generiereKopplungscode();
      const salt = generiereKopplungscodeSalz();
      const codeEntry: PortalKopplungscodeEintrag = {
        code_id: "KPL_TEST_1",
        code_salt: salt,
        code_hash: hashKopplungscode(code, salt),
        gueltig_bis: "2027-01-17",
      };
      const hin1 = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 1 }, [codeEntry]), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hin1);

      // Replay auf Hin-Paket #1 blockiert
      await expect(verarbeiteHinPaket(db, hin1)).rejects.toThrow(/Replay-Schutz/);

      // P2-22 (PROBE-D): Client kann keine beliebige fremde wunsch_id einschleusen!
      const w = speichereWunschImPortal(
        db,
        "P_1",
        {
          fach_id: "F_CH",
          aufgabe_id: null,
          lerngruppe_id: null,
          qualifikation_id: null,
          richtung: "übernehmen",
          erfasst_am: "2026-12-17",
          verfaellt_am: "2028-12-17",
          sichtbar_fuer: "nur Schulleitung",
        },
        "W_FREMD_999",
      );
      expect(w.wunsch_id).not.toBe("W_FREMD_999");

      // Formale Qualifikationen & Pflichtnachweise gesperrt (P0-1)
      expect(() => loescheSelbstQualImPortal(db, "P_1", "PQ_SVWS_1")).toThrow(/Formale Qualifikationen/);
      expect(() => speichereSelbstQualImPortal(db, "P_1", { qualifikation_id: "Q_GEFAHR" })).toThrow(/formalen Nachweis/);

      const sq = speichereSelbstQualImPortal(db, "P_1", {
        qualifikation_id: "Q_1",
        sichtbar_fuer: "nur Schulleitung",
      });
      meldeUnstimmigkeitImPortal(db, "P_1", { bezug_typ: "kapazitaet", bezug_id: "Soll", text_inhalt: "Prüfbitte" });
      bestaetigeVereinbarungImPortal(db, "P_1", "V_1");
      // P2-35: Doppelklick-Idempotenz -> erzeugt keine 2. Bestätigungs-Mutation!
      bestaetigeVereinbarungImPortal(db, "P_1", "V_1");
      loeseKopplungscodeEin(db, {
        oidc_sub: "kc-1",
        provider_id: "keycloak",
        raw_code: code,
        heuteIso: "2026-12-17",
      });

      // Neues Hin-Paket #2 ohne Quittung (quittierte_ruecklauf_nr = 0): alle 5 Mutationen MÜSSEN überleben!
      const hin2 = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 2, quittierte_ruecklauf_nr: 0 }, [codeEntry]), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      const r2 = await verarbeiteHinPaket(db, hin2);
      expect(r2.offene_mutationen).toBe(5);
      expect(ladeMeinPersonenblatt(db, "P_1")!.person.wuensche.some((x) => x.wunsch_id === w.wunsch_id)).toBe(true);

      // P1-4 (PROBE-B): Bereits eingelöster Einmal-Code bleibt auch nach neuem Hin-Paket dauerhaft gesperrt!
      expect(() =>
        loeseKopplungscodeEin(db, {
          oidc_sub: "angreifer-sub",
          provider_id: "keycloak",
          raw_code: code,
          heuteIso: "2026-12-17",
        }),
      ).toThrow(/ungültig, abgelaufen oder bereits eingelöst/);

      // Löschen funktioniert
      loescheWunschImPortal(db, "P_1", w.wunsch_id);
      loescheSelbstQualImPortal(db, "P_1", sq.id);

      // Rück-Paket #1 erzeugen und per Hin-Paket #3 (quittierte_ruecklauf_nr = 1) quittieren
      const rueck1 = await erzeugeRueckPaket(db);
      expect(rueck1.leer).toBe(false);
      const hin3 = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 3, quittierte_ruecklauf_nr: 1 }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      const r3 = await verarbeiteHinPaket(db, hin3);
      expect(r3.offene_mutationen).toBe(0);
    } finally {
      db.close();
    }
  });

  it("P1-1 (PROBE-A): lehnt ungültige Daten beim Speichern ab und isoliert korrupte Mutationen in Quarantäne", async () => {
    const db = openPortalDb(":memory:");
    try {
      const kernKeys = await erzeugePortalSchluesselSet("kern");
      const portalPub = await holePortalPublicKeys(db);
      const { kanal_id } = await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });
      const hin1 = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 1 }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hin1);

      // Ungültiges Datum wird bereits beim Speichern abgewiesen
      expect(() =>
        speichereSelbstQualImPortal(db, "P_1", { qualifikation_id: "Q_1", erworben_am: "abcdefghij" }),
      ).toThrow(/Ungültiges Erwerbsdatum/);

      // Tiefenverteidigung: Selbst eine direkt in der DB korrumpierte Zeile blockiert NICHT den Rücklauf!
      db.prepare(
        `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
         VALUES ('MUT_POISON', 'P_1', 'qual_setzen', '{"kaputt":true}', '2026-12-17T21:00:00.000Z')`,
      ).run();
      meldeUnstimmigkeitImPortal(db, "P_1", { bezug_typ: "kapazitaet", bezug_id: "Soll", text_inhalt: "Gültige Meldung" });

      const rueck = await erzeugeRueckPaket(db);
      expect(rueck.leer).toBe(false);
      expect(rueck.quarantaene_anzahl).toBe(1);
      expect(rueck.offene_mutationen).toBe(1);
    } finally {
      db.close();
    }
  });

  it("P1-2 (PROBE-E), P1-3 (PROBE-C), P1-4 (Ablaufdatum) & P1-6 (Key-Pinning)", async () => {
    const db = openPortalDb(":memory:");
    try {
      const kernKeys = await erzeugePortalSchluesselSet("kern");
      const fremdKernKeys = await erzeugePortalSchluesselSet("kern");
      const portalPub = await holePortalPublicKeys(db);
      const { kanal_id } = await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });

      // P1-6: Zweites Speichern anderer Kern-Schlüssel ohne allowOverwrite -> 409!
      await expect(
        speichereKernPublicKeys(
          db,
          { sign_pub_jwk: fremdKernKeys.sign_pub_jwk, enc_pub_jwk: fremdKernKeys.enc_pub_jwk },
          { allowOverwrite: false },
        ),
      ).rejects.toThrow(/bereits gepinnt/);

      // P1-4: Abgelaufener Kopplungscode wird abgelehnt
      const expiredCode = generiereKopplungscode();
      const expiredSalt = generiereKopplungscodeSalz();
      const expiredEntry: PortalKopplungscodeEintrag = {
        code_id: "KPL_EXPIRED",
        code_salt: expiredSalt,
        code_hash: hashKopplungscode(expiredCode, expiredSalt),
        gueltig_bis: "2026-01-01",
      };

      // P1-2: Schalter AUS -> Neuanlage gesperrt (403), Widerruf eines bestehenden Wunschs ERLAUBT!
      const hinAus = await verpackeHinPaket(
        baueHinPaket(kanal_id, { paket_nr: 1, selbstauskunft_aktiv: false }, [expiredEntry]),
        { senderSignPrivJwk: kernKeys.sign_priv_jwk, empfaengerEncPubJwk: portalPub.enc_pub_jwk },
      );
      await verarbeiteHinPaket(db, hinAus);

      expect(() =>
        loeseKopplungscodeEin(db, {
          oidc_sub: "kc-exp",
          provider_id: "keycloak",
          raw_code: expiredCode,
          heuteIso: "2026-12-17",
        }),
      ).toThrow(/ungültig, abgelaufen/);

      expect(() =>
        speichereWunschImPortal(db, "P_1", {
          fach_id: "F_CH",
          aufgabe_id: null,
          lerngruppe_id: null,
          qualifikation_id: null,
          richtung: "übernehmen",
          erfasst_am: "2026-12-17",
          verfaellt_am: "2028-12-17",
          sichtbar_fuer: "nur Schulleitung",
        }),
      ).toThrow(/nicht freigeschaltet/);

      // Bestehender Wunsch W_ALT_1 darf trotz Schalter AUS widerrufen werden!
      loescheWunschImPortal(db, "P_1", "W_ALT_1");
      expect(ladeMeinPersonenblatt(db, "P_1")!.offene_aenderungen_anzahl).toBe(1);

      // P1-3 (PROBE-C): Unmögliche Quittung (quittierte_ruecklauf_nr = 5 > letzte_rueck_nr = 0) wird mit 409 abgelehnt,
      // und die offene Widerrufs-Mutation bleibt unverändert erhalten!
      const hinDesync = await verpackeHinPaket(
        baueHinPaket(kanal_id, { paket_nr: 2, quittierte_ruecklauf_nr: 5, selbstauskunft_aktiv: false }),
        { senderSignPrivJwk: kernKeys.sign_priv_jwk, empfaengerEncPubJwk: portalPub.enc_pub_jwk },
      );
      await expect(verarbeiteHinPaket(db, hinDesync)).rejects.toThrow(/quittiert Rücklauf/);
      expect(ladeMeinPersonenblatt(db, "P_1")!.offene_aenderungen_anzahl).toBe(1);
    } finally {
      db.close();
    }
  });

  it("verriegelt den Demo-Login doppelt: bei uebungsdaten_aktiv = false sofort gesperrt", async () => {
    const prev = process.env.FACHWERK_PORTAL_DEMO_LOGIN;
    process.env.FACHWERK_PORTAL_DEMO_LOGIN = "1";
    const db = openPortalDb(":memory:");
    try {
      const kernKeys = await erzeugePortalSchluesselSet("kern");
      const portalPub = await holePortalPublicKeys(db);
      const { kanal_id } = await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });

      expect(istDemoLoginErlaubt(db)).toBe(false);
      expect(listeDemoPersonen(db)).toEqual([]);

      const hinDemo = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 1, uebungsdaten_aktiv: true }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hinDemo);
      expect(istDemoLoginErlaubt(db)).toBe(true);
      expect(listeDemoPersonen(db)).toHaveLength(1);

      const hinProd = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 2, uebungsdaten_aktiv: false }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hinProd);
      expect(istDemoLoginErlaubt(db)).toBe(false);
      expect(listeDemoPersonen(db)).toEqual([]);
    } finally {
      if (prev === undefined) delete process.env.FACHWERK_PORTAL_DEMO_LOGIN;
      else process.env.FACHWERK_PORTAL_DEMO_LOGIN = prev;
      db.close();
    }
  });
});
