import { describe, expect, it } from "vitest";
import {
  berechneVereinbarungInhaltHash,
  erzeugePortalSchluesselSet,
  generiereKopplungscode,
  generiereKopplungscodeSalz,
  hashKopplungscode,
  MAX_RUECK_RUECKMELDUNGEN,
  verpackeHinPaket,
  type PortalHinPaketV1,
  type PortalKopplungscodeEintrag,
} from "@fachwerk/portal-paket";
import { openPortalDb } from "./db";
import { assertSyncAuth, clientKeyAusRequest } from "./http";
import {
  bestaetigeVereinbarungImPortal,
  erzeugeRueckPaket,
  holePortalPublicKeys,
  holeQuarantaeneGesamtAnzahl,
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

      const code = generiereKopplungscode("KPL_TEST_1");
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
      await loeseKopplungscodeEin(db, {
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
      await expect(
        loeseKopplungscodeEin(db, {
          oidc_sub: "angreifer-sub",
          provider_id: "keycloak",
          raw_code: code,
          heuteIso: "2026-12-17",
        }),
      ).rejects.toThrow(/ungültig, abgelaufen oder bereits eingelöst/);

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
      // N-6: Quarantäne ist sowohl im Personenblatt der Lehrkraft als auch für /admin sichtbar!
      expect(ladeMeinPersonenblatt(db, "P_1")!.quarantaene_anzahl).toBe(1);
      expect(holeQuarantaeneGesamtAnzahl(db)).toBe(1);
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
      const expiredCode = generiereKopplungscode("KPL_EXPIRED");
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

      await expect(
        loeseKopplungscodeEin(db, {
          oidc_sub: "kc-exp",
          provider_id: "keycloak",
          raw_code: expiredCode,
          heuteIso: "2026-12-17",
        }),
      ).rejects.toThrow(/ungültig, abgelaufen/);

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

  it("N-2 (PROBE-V): begrenzt offene Mutationen je Person und teilt >1000 Rückmeldungen sauber auf Folgepakete auf", async () => {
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

      // 1. Pro-Person-Limit greift bei 21. offener Rückmeldung (429)
      for (let i = 0; i < 20; i++) {
        meldeUnstimmigkeitImPortal(db, "P_1", {
          bezug_typ: "sonstiges",
          bezug_id: `B_${i}`,
          text_inhalt: `Hinweis Nr. ${i + 1}`,
        });
      }
      expect(() =>
        meldeUnstimmigkeitImPortal(db, "P_1", {
          bezug_typ: "sonstiges",
          bezug_id: "B_21",
          text_inhalt: "Über Limit",
        }),
      ).toThrow(/Obergrenze von 20/);

      // 2. Tiefenverteidigung: Selbst bei 1005 gültigen offenen Rückmeldungen (z. B. viele Lehrkräfte)
      //    teilt erzeugeRueckPaket sauber an MAX_RUECK_RUECKMELDUNGEN (1000) auf!
      const ins = db.prepare(
        `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
         VALUES (?, 'P_1', 'rueckmeldung', ?, ?)`,
      );
      db.transaction(() => {
        for (let i = 0; i < 985; i++) {
          const rid = `RM_BULK_${i}`;
          const ts = `2026-12-17T21:00:${String(i % 60).padStart(2, "0")}.${String(i).padStart(3, "0")}Z`;
          ins.run(
            `MUT_BULK_${i}`,
            JSON.stringify({
              rueckmeldung_id: rid,
              person_id: "P_1",
              bezug_typ: "sonstiges",
              bezug_id: "Bulk",
              text_inhalt: `Massentest ${i}`,
              erstellt_am: ts,
            }),
            ts,
          );
        }
      })();

      const chunk1 = await erzeugeRueckPaket(db);
      expect(chunk1.leer).toBe(false);
      if (!chunk1.leer) {
        expect(chunk1.offene_mutationen).toBe(MAX_RUECK_RUECKMELDUNGEN);
        expect(chunk1.weitere_offen).toBe(true);
        expect(chunk1.verbleibende_mutationen).toBe(5);
      }

      // Nach Quittung für Rück-Paket #1 werden die verbleibenden 5 Einträge in Rück-Paket #2 geliefert!
      const hin2 = await verpackeHinPaket(baueHinPaket(kanal_id, { paket_nr: 2, quittierte_ruecklauf_nr: 1 }), {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hin2);

      const chunk2 = await erzeugeRueckPaket(db);
      expect(chunk2.leer).toBe(false);
      if (!chunk2.leer) {
        expect(chunk2.paket_nr).toBe(2);
        expect(chunk2.offene_mutationen).toBe(5);
        expect(chunk2.weitere_offen).toBe(false);
        expect(chunk2.verbleibende_mutationen).toBe(0);
      }
    } finally {
      db.close();
    }
  });

  it("N-3 (PROBE-L): gültiges Sync-Token wird niemals durch fremde Fehlversuche ausgesperrt; XFF nur mit FACHWERK_TRUST_PROXY", () => {
    const prevToken = process.env.FACHWERK_PORTAL_SYNC_TOKEN;
    const prevTrust = process.env.FACHWERK_TRUST_PROXY;
    const validToken = "a".repeat(40);
    process.env.FACHWERK_PORTAL_SYNC_TOKEN = validToken;
    delete process.env.FACHWERK_TRUST_PROXY;
    try {
      // 15 Fehlversuche ohne XFF und mit gefälschtem XFF -> immer 401
      for (let i = 0; i < 15; i++) {
        const badReq = new Request("http://127.0.0.1:3001/api/sync/rueck", {
          method: "POST",
          headers: {
            Authorization: "Bearer falsches-token",
            ...(i % 2 === 0 ? { "X-Forwarded-For": "10.0.0.99" } : {}),
          },
        });
        expect(assertSyncAuth(badReq)?.status).toBe(401);
      }

      // Kern mit gültigem Token wird SOFORT akzeptiert (null = autorisiert, NIEMALS 429!)
      const goodReq = new Request("http://127.0.0.1:3001/api/sync/rueck", {
        method: "POST",
        headers: { Authorization: `Bearer ${validToken}` },
      });
      expect(assertSyncAuth(goodReq)).toBeNull();

      // Ohne FACHWERK_TRUST_PROXY wird XFF ignoriert (null)
      const spoofReq = new Request("http://127.0.0.1:3001/api/koppeln", {
        headers: { "X-Forwarded-For": "1.2.3.4, 5.6.7.8" },
      });
      expect(clientKeyAusRequest(spoofReq, "k")).toBeNull();

      // Mit FACHWERK_TRUST_PROXY=1 wird der vom Proxy rechts angehängte Hop verwendet
      process.env.FACHWERK_TRUST_PROXY = "1";
      expect(clientKeyAusRequest(spoofReq, "k")).toBe("k:5.6.7.8");
    } finally {
      if (prevToken === undefined) delete process.env.FACHWERK_PORTAL_SYNC_TOKEN;
      else process.env.FACHWERK_PORTAL_SYNC_TOKEN = prevToken;
      if (prevTrust === undefined) delete process.env.FACHWERK_TRUST_PROXY;
      else process.env.FACHWERK_TRUST_PROXY = prevTrust;
    }
  });

  it("N-4 (PROBE-T): O(1)-Tag + asynchrones scrypt bleibt auch bei 100 offenen Codes schnell und blockiert nicht", async () => {
    const db = openPortalDb(":memory:");
    try {
      const kernKeys = await erzeugePortalSchluesselSet("kern");
      const portalPub = await holePortalPublicKeys(db);
      const { kanal_id } = await speichereKernPublicKeys(db, {
        sign_pub_jwk: kernKeys.sign_pub_jwk,
        enc_pub_jwk: kernKeys.enc_pub_jwk,
      });

      const base = baueHinPaket(kanal_id, { paket_nr: 1 });
      const tpl = base.personen[0]!;
      const personen: PortalHinPaketV1["personen"] = [];
      let targetCode = "";
      for (let i = 0; i < 100; i++) {
        const cid = `KPL_MASS_${i}`;
        const code = generiereKopplungscode(cid);
        const salt = generiereKopplungscodeSalz();
        // Nur für den letzten Code echten scrypt-Hash rechnen (Test-Setup-Zeit sparen; Tag-Filter verhindert scrypt bei den anderen 99!)
        const hash = i === 99 ? hashKopplungscode(code, salt) : "0".repeat(64);
        if (i === 99) targetCode = code;
        personen.push({
          ...tpl,
          person_id: `P_${i}`,
          kuerzel: `K${String(i).padStart(2, "0")}`,
          kopplungscodes: [{ code_id: cid, code_salt: salt, code_hash: hash, gueltig_bis: "2027-06-01" }],
        });
      }
      const hin = await verpackeHinPaket({ ...base, personen }, {
        senderSignPrivJwk: kernKeys.sign_priv_jwk,
        empfaengerEncPubJwk: portalPub.enc_pub_jwk,
      });
      await verarbeiteHinPaket(db, hin);

      // Fehlversuch bei 100 offenen Codes: < 250ms (O(1) statt ~1800ms linear!)
      const t0 = Date.now();
      await expect(
        loeseKopplungscodeEin(db, {
          oidc_sub: "kc-bad",
          provider_id: "keycloak",
          raw_code: "FW-2222-3333-4444-5555",
          heuteIso: "2026-12-17",
        }),
      ).rejects.toThrow(/ungültig/);
      expect(Date.now() - t0).toBeLessThan(250);

      // Gültiger 100. Code wird gezielt in O(1) eingelöst (< 250ms)
      const t1 = Date.now();
      const res = await loeseKopplungscodeEin(db, {
        oidc_sub: "kc-99",
        provider_id: "keycloak",
        raw_code: targetCode,
        heuteIso: "2026-12-17",
      });
      expect(Date.now() - t1).toBeLessThan(250);
      expect(res.person_id).toBe("P_99");
    } finally {
      db.close();
    }
  });
});
