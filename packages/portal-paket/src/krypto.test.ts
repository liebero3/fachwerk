import { describe, expect, it } from "vitest";
import { exportJWK, generateKeyPair } from "jose";
import {
  berechneJwkFingerabdruck,
  berechneKanalId,
  berechneVereinbarungInhaltHash,
  entpackeHinPaket,
  entpackeRueckPaket,
  erzeugePortalSchluesselSet,
  extrahiereOeffentlichenJwk,
  formatiereFingerabdruckKurz,
  generiereKopplungscode,
  generiereKopplungscodeSalz,
  hashKopplungscode,
  istSelbstauskunftQualifikationArt,
  PortalWunschDatenSchema,
  pruefeOeffentlicheSchluessel,
  verpackeHinPaket,
  verpackeRueckPaket,
  type PortalHinPaketV1,
  type PortalRueckPaketV1,
} from "./index.ts";

function beispielHinPaket(kanalId: string): PortalHinPaketV1 {
  return {
    schema_version: "1.0",
    richtung: "hin",
    kanal_id: kanalId,
    paket_nr: 1,
    quittierte_ruecklauf_nr: 0,
    erstellt_am: "2026-12-17T20:00:00.000Z",
    stand: "2026-12-17",
    schulnummer: "123456",
    schulname: "Muster-Gymnasium",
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
      aufgaben: [{ aufgabe_id: "A_GVP_JUFO", bezeichnung: "Jugend forscht", art: "Schulprogramm", gvp_bereich: "2.3" }],
      qualifikationen: [
        { qualifikation_id: "Q_FB", bezeichnung: "Projektmanagement", art: "Fortbildung", fach_id: null, stufe: null },
      ],
      lerngruppen: [],
    },
    personen: [],
  };
}

function beispielRueckPaket(kanalId: string): PortalRueckPaketV1 {
  return {
    schema_version: "1.0",
    richtung: "rueck",
    kanal_id: kanalId,
    paket_nr: 1,
    quittierte_hin_nr: 1,
    erstellt_am: "2026-12-17T20:05:00.000Z",
    schulnummer: "123456",
    wunsch_mutationen: [],
    qualifikation_mutationen: [],
    rueckmeldungen: [],
    vereinbarung_bestaetigungen: [],
    oidc_kopplungen: [],
  };
}

describe("@fachwerk/portal-paket (JWE+JWS, Kurvenbindung, Kanal-ID & Verträge)", () => {
  it("signiert und verschlüsselt Hin- und Rück-Pakete, bindet Kurven (Ed25519/P-256) und blockt Manipulation/Richtungstausch", async () => {
    const kernKeys = await erzeugePortalSchluesselSet("kern");
    const portalKeys = await erzeugePortalSchluesselSet("portal");
    const fremdKeys = await erzeugePortalSchluesselSet("kern");

    await pruefeOeffentlicheSchluessel(kernKeys.sign_pub_jwk, kernKeys.enc_pub_jwk);
    expect("d" in extrahiereOeffentlichenJwk(kernKeys.sign_priv_jwk)).toBe(false);
    await expect(pruefeOeffentlicheSchluessel(kernKeys.sign_priv_jwk, kernKeys.enc_pub_jwk)).rejects.toThrow();

    // P2-1: Fremde Kurven (P-384 statt P-256) müssen abgewiesen werden!
    const p384 = await generateKeyPair("ECDH-ES+A256KW", { crv: "P-384", extractable: true });
    const p384Pub = await exportJWK(p384.publicKey);
    await expect(pruefeOeffentlicheSchluessel(kernKeys.sign_pub_jwk, p384Pub)).rejects.toThrow(/P-256/);

    const kanalId = berechneKanalId({
      kern_sign_pub_jwk: kernKeys.sign_pub_jwk,
      kern_enc_pub_jwk: kernKeys.enc_pub_jwk,
      portal_sign_pub_jwk: portalKeys.sign_pub_jwk,
      portal_enc_pub_jwk: portalKeys.enc_pub_jwk,
    });
    expect(kanalId).toMatch(/^[0-9a-f]{64}$/);
    expect(formatiereFingerabdruckKurz(berechneJwkFingerabdruck(kernKeys.sign_pub_jwk))).toMatch(
      /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/,
    );

    const hin = beispielHinPaket(kanalId);
    const hinUmschlag = await verpackeHinPaket(hin, {
      senderSignPrivJwk: kernKeys.sign_priv_jwk,
      empfaengerEncPubJwk: portalKeys.enc_pub_jwk,
    });

    // Keine Klartext-Schuldaten außerhalb des JWE
    expect(JSON.stringify(hinUmschlag)).not.toContain("Muster-Gymnasium");
    expect(JSON.stringify(hinUmschlag)).not.toContain("Jugend forscht");

    // Gültiges Entpacken
    const { paket: hinEntpackt } = await entpackeHinPaket(hinUmschlag, {
      empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
      senderSignPubJwk: kernKeys.sign_pub_jwk,
    });
    expect(hinEntpackt.schulname).toBe("Muster-Gymnasium");
    expect(hinEntpackt.kanal_id).toBe(kanalId);

    // P2-3: Manipuliertes erstellt_am im Umschlag -> Abbruch!
    await expect(
      entpackeHinPaket(
        { ...hinUmschlag, erstellt_am: "2026-12-18T00:00:00.000Z" },
        {
          empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
          senderSignPubJwk: kernKeys.sign_pub_jwk,
        },
      ),
    ).rejects.toThrow(/Zeitstempel/);

    // Falscher Signatur-Schlüssel -> Abbruch
    await expect(
      entpackeHinPaket(hinUmschlag, {
        empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
        senderSignPubJwk: fremdKeys.sign_pub_jwk,
      }),
    ).rejects.toThrow(/Signaturprüfung/);

    // Richtungstausch -> Abbruch
    await expect(
      entpackeRueckPaket(hinUmschlag, {
        empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
        senderSignPubJwk: kernKeys.sign_pub_jwk,
      }),
    ).rejects.toThrow(/Paketrichtung/);

    // Rück-Paket Roundtrip
    const rueckUmschlag = await verpackeRueckPaket(beispielRueckPaket(kanalId), {
      senderSignPrivJwk: portalKeys.sign_priv_jwk,
      empfaengerEncPubJwk: kernKeys.enc_pub_jwk,
    });
    const { paket: rueckEntpackt } = await entpackeRueckPaket(rueckUmschlag, {
      empfaengerEncPrivJwk: kernKeys.enc_priv_jwk,
      senderSignPubJwk: portalKeys.sign_pub_jwk,
    });
    expect(rueckEntpackt.paket_nr).toBe(1);
    expect(rueckEntpackt.kanal_id).toBe(kanalId);
  });

  it("erzwingt XOR-Wunschziel, Positivliste Selbstauskunft, Vereinbarungs-Hash & gesalzenen scrypt-Kopplungscode", () => {
    expect(istSelbstauskunftQualifikationArt("Pflichtnachweis")).toBe(false);
    expect(istSelbstauskunftQualifikationArt("Lehrbefähigung")).toBe(false);
    expect(istSelbstauskunftQualifikationArt("Unterrichtserlaubnis")).toBe(false);
    expect(istSelbstauskunftQualifikationArt("Fortbildung")).toBe(true);
    expect(istSelbstauskunftQualifikationArt("Kenntnis")).toBe(true);

    const ok = PortalWunschDatenSchema.safeParse({
      fach_id: "F_CH",
      aufgabe_id: null,
      lerngruppe_id: null,
      qualifikation_id: null,
      richtung: "übernehmen",
      erfasst_am: "2026-12-17",
      verfaellt_am: "2028-12-17",
      sichtbar_fuer: "nur Schulleitung",
    });
    expect(ok.success).toBe(true);

    const h1 = berechneVereinbarungInhaltHash({
      person_id: "P_001",
      aufgabe_id: "A_1",
      ziel: "Einarbeitung",
      unterstuetzung: "Fortbildung",
      termin: "2027-06-01",
      status: "offen",
      gespraech_am: "2026-12-10",
      ruecksprache_bis: null,
    });
    const h2 = berechneVereinbarungInhaltHash({
      person_id: "P_001",
      aufgabe_id: "A_1",
      ziel: "Einarbeitung ",
      unterstuetzung: "Fortbildung",
      termin: "2027-06-01",
      status: "offen",
      gespraech_am: "2026-12-10",
      ruecksprache_bis: null,
    });
    expect(h1).toBe(h2);

    const code = generiereKopplungscode();
    const salt = generiereKopplungscodeSalz();
    expect(code).toMatch(/^FW-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    expect(hashKopplungscode(code, salt)).toBe(hashKopplungscode(code.toLowerCase().replace(/-/g, " "), salt));
    expect(hashKopplungscode(code, salt)).not.toBe(hashKopplungscode(code, generiereKopplungscodeSalz()));
  });
});
