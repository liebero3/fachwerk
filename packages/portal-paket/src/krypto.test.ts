import { describe, expect, it } from "vitest";
import {
  berechneVereinbarungInhaltHash,
  entpackeHinPaket,
  entpackeRueckPaket,
  erzeugePortalSchluesselSet,
  extrahiereOeffentlichenJwk,
  generiereKopplungscode,
  hashKopplungscode,
  PortalWunschDatenSchema,
  pruefeOeffentlicheSchluessel,
  verpackeHinPaket,
  verpackeRueckPaket,
  type PortalHinPaketV1,
  type PortalRueckPaketV1,
} from "./index.ts";

function beispielHinPaket(): PortalHinPaketV1 {
  return {
    schema_version: "1.0",
    richtung: "hin",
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
        { qualifikation_id: "Q_EH", bezeichnung: "Erste Hilfe", art: "Fortbildung", fach_id: null, stufe: null },
      ],
      lerngruppen: [],
    },
    personen: [],
  };
}

function beispielRueckPaket(): PortalRueckPaketV1 {
  return {
    schema_version: "1.0",
    richtung: "rueck",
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

describe("@fachwerk/portal-paket (JWE+JWS & Verträge)", () => {
  it("signiert und verschlüsselt Hin- und Rück-Pakete mit getrennten Schlüsselpaaren und blockt Manipulation/Richtungstausch", async () => {
    const kernKeys = await erzeugePortalSchluesselSet("kern");
    const portalKeys = await erzeugePortalSchluesselSet("portal");
    const fremdKeys = await erzeugePortalSchluesselSet("kern");

    await pruefeOeffentlicheSchluessel(kernKeys.sign_pub_jwk, kernKeys.enc_pub_jwk);
    expect("d" in extrahiereOeffentlichenJwk(kernKeys.sign_priv_jwk)).toBe(false);
    await expect(pruefeOeffentlicheSchluessel(kernKeys.sign_priv_jwk, kernKeys.enc_pub_jwk)).rejects.toThrow();

    const hin = beispielHinPaket();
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
    expect(hinEntpackt.uebungsdaten_aktiv).toBe(true);

    // Falscher Signatur-Schlüssel -> Abbruch
    await expect(
      entpackeHinPaket(hinUmschlag, {
        empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
        senderSignPubJwk: fremdKeys.sign_pub_jwk,
      }),
    ).rejects.toThrow(/Signaturprüfung/);

    // Manipulierte Prüfsumme / JWE -> Abbruch
    await expect(
      entpackeHinPaket(
        { ...hinUmschlag, jwe: `${hinUmschlag.jwe}x` },
        {
          empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
          senderSignPubJwk: kernKeys.sign_pub_jwk,
        },
      ),
    ).rejects.toThrow(/Prüfsumme/);

    // Richtungstausch (Hin-Paket als Rück-Paket einspielen) -> Abbruch
    await expect(
      entpackeRueckPaket(hinUmschlag, {
        empfaengerEncPrivJwk: portalKeys.enc_priv_jwk,
        senderSignPubJwk: kernKeys.sign_pub_jwk,
      }),
    ).rejects.toThrow(/Paketrichtung/);

    // Rück-Paket Roundtrip
    const rueckUmschlag = await verpackeRueckPaket(beispielRueckPaket(), {
      senderSignPrivJwk: portalKeys.sign_priv_jwk,
      empfaengerEncPubJwk: kernKeys.enc_pub_jwk,
    });
    const { paket: rueckEntpackt } = await entpackeRueckPaket(rueckUmschlag, {
      empfaengerEncPrivJwk: kernKeys.enc_priv_jwk,
      senderSignPubJwk: portalKeys.sign_pub_jwk,
    });
    expect(rueckEntpackt.paket_nr).toBe(1);
    expect(rueckEntpackt.quittierte_hin_nr).toBe(1);
  });

  it("erzwingt genau ein Ziel bei Wünschen sowie deterministischen Vereinbarungs-Hash & Kopplungscode-Hash", () => {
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

    const zweiZiele = PortalWunschDatenSchema.safeParse({
      fach_id: "F_CH",
      aufgabe_id: "A_1",
      lerngruppe_id: null,
      qualifikation_id: null,
      richtung: "übernehmen",
      erfasst_am: "2026-12-17",
      verfaellt_am: "2028-12-17",
    });
    expect(zweiZiele.success).toBe(false);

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
    const h3 = berechneVereinbarungInhaltHash({
      person_id: "P_001",
      aufgabe_id: "A_1",
      ziel: "Geändertes Ziel",
      unterstuetzung: "Fortbildung",
      termin: "2027-06-01",
      status: "offen",
      gespraech_am: "2026-12-10",
      ruecksprache_bis: null,
    });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);

    const code = generiereKopplungscode();
    expect(code).toMatch(/^FW-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(hashKopplungscode(code)).toBe(hashKopplungscode(code.toLowerCase().replace(/-/g, " ")));
  });
});
