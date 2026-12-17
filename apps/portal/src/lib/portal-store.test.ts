import { describe, expect, it } from "vitest";
import {
  berechneVereinbarungInhaltHash,
  erzeugePortalSchluesselSet,
  generiereKopplungscode,
  hashKopplungscode,
  verpackeHinPaket,
  type PortalHinPaketV1,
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

function baueHinPaket(overrides: Partial<PortalHinPaketV1> = {}, codeHash?: string): PortalHinPaketV1 {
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
      qualifikationen: [{ qualifikation_id: "Q_1", bezeichnung: "Erste Hilfe", art: "Fortbildung", fach_id: null, stufe: null }],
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
        oidc_sub: null,
        kopplungscode_hashes: codeHash ? [codeHash] : [],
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
        wuensche: [],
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

describe("@fachwerk/portal – Portal-Store (Quittungsschutz, Isolation, Demo-Verriegelung)", () => {
  it("schützt unquittierte Wünsche gegen Überschreiben durch ein neues Hin-Paket und sperrt formale Qualifikationen", async () => {
    const db = openPortalDb(":memory:");
    try {
      const kernKeys = await erzeugePortalSchluesselSet("kern");
      const portalPub = await holePortalPublicKeys(db);
      await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });

      const code = generiereKopplungscode();
      const hin1 = await verpackeHinPaket(baueHinPaket({ paket_nr: 1 }, hashKopplungscode(code)), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hin1);

      // Replay auf Hin-Paket #1 blockiert
      await expect(verarbeiteHinPaket(db, hin1)).rejects.toThrow(/Replay-Schutz/);

      // Lehrkraft P_1 speichert Wunsch, Kenntnis, Rückmeldung, Vereinbarungs-Bestätigung & OIDC-Kopplung
      const w = speichereWunschImPortal(db, "P_1", {
        fach_id: "F_CH",
        aufgabe_id: null,
        lerngruppe_id: null,
        qualifikation_id: null,
        richtung: "übernehmen",
        erfasst_am: "2026-12-17",
        verfaellt_am: "2028-12-17",
        sichtbar_fuer: "nur Schulleitung",
      });
      expect(() => loescheSelbstQualImPortal(db, "P_1", "PQ_SVWS_1")).toThrow(/Formale Qualifikationen/);
      const sq = speichereSelbstQualImPortal(db, "P_1", { qualifikation_id: "Q_1" });
      meldeUnstimmigkeitImPortal(db, "P_1", { bezug_typ: "kapazitaet", bezug_id: "Soll", text_inhalt: "Prüfbitte" });
      bestaetigeVereinbarungImPortal(db, "P_1", "V_1");
      loeseKopplungscodeEin(db, { oidc_sub: "kc-1", provider_id: "keycloak", raw_code: code });

      // Neues Hin-Paket #2 ohne Quittung (quittierte_ruecklauf_nr = 0): alle 5 Mutationen MÜSSEN überleben!
      const hin2 = await verpackeHinPaket(baueHinPaket({ paket_nr: 2, quittierte_ruecklauf_nr: 0 }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      const r2 = await verarbeiteHinPaket(db, hin2);
      expect(r2.offene_mutationen).toBe(5);
      expect(ladeMeinPersonenblatt(db, "P_1")!.person.wuensche.some((x) => x.wunsch_id === w.wunsch_id)).toBe(true);

      // Löschen eines Wunschs und selbst gemeldeter Kenntnis funktioniert
      loescheWunschImPortal(db, "P_1", w.wunsch_id);
      loescheSelbstQualImPortal(db, "P_1", sq.id);
      expect(ladeMeinPersonenblatt(db, "P_1")!.person.wuensche).toHaveLength(0);

      // Rück-Paket #1 erzeugen und per Hin-Paket #3 (quittierte_ruecklauf_nr = 1) quittieren
      const rueck1 = await erzeugeRueckPaket(db);
      expect(rueck1.leer).toBe(false);
      const hin3 = await verpackeHinPaket(baueHinPaket({ paket_nr: 3, quittierte_ruecklauf_nr: 1 }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      const r3 = await verarbeiteHinPaket(db, hin3);
      expect(r3.offene_mutationen).toBe(0);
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
      await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });

      expect(istDemoLoginErlaubt(db)).toBe(false);
      expect(listeDemoPersonen(db)).toEqual([]);

      const hinDemo = await verpackeHinPaket(baueHinPaket({ paket_nr: 1, uebungsdaten_aktiv: true }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hinDemo);
      expect(istDemoLoginErlaubt(db)).toBe(true);
      expect(listeDemoPersonen(db)).toHaveLength(1);

      const hinProd = await verpackeHinPaket(baueHinPaket({ paket_nr: 2, uebungsdaten_aktiv: false }), {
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
