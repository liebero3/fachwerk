import crypto from "node:crypto";
import {
  CompactEncrypt,
  CompactSign,
  compactDecrypt,
  compactVerify,
  exportJWK,
  generateKeyPair,
  importJWK,
  type JWK,
} from "jose";
import {
  PortalHinPaketSchema,
  PortalRueckPaketSchema,
  PortalUmschlagSchema,
  type PortalHinPaketV1,
  type PortalRueckPaketV1,
  type PortalUmschlagV1,
} from "./types.ts";

export interface PortalSchluesselSet {
  sign_priv_jwk: JWK;
  sign_pub_jwk: JWK;
  enc_priv_jwk: JWK;
  enc_pub_jwk: JWK;
}

const SIGN_ALG = "EdDSA";
const ENC_ALG = "ECDH-ES+A256KW";
const ENC_CONTENT = "A256GCM";

/** Erzeugt getrennte Schlüsselpaare für Signatur (Ed25519) und Verschlüsselung (P-256). */
export async function erzeugePortalSchluesselSet(prefix: "kern" | "portal"): Promise<PortalSchluesselSet> {
  const suffix = crypto.randomBytes(6).toString("hex");
  const signKp = await generateKeyPair(SIGN_ALG, { crv: "Ed25519", extractable: true });
  const encKp = await generateKeyPair(ENC_ALG, { crv: "P-256", extractable: true });

  const signPriv = await exportJWK(signKp.privateKey);
  const signPub = await exportJWK(signKp.publicKey);
  const encPriv = await exportJWK(encKp.privateKey);
  const encPub = await exportJWK(encKp.publicKey);

  const signKid = `${prefix}-sign-${suffix}`;
  const encKid = `${prefix}-enc-${suffix}`;

  return {
    sign_priv_jwk: { ...signPriv, kid: signKid, use: "sig", alg: SIGN_ALG },
    sign_pub_jwk: { ...signPub, kid: signKid, use: "sig", alg: SIGN_ALG },
    enc_priv_jwk: { ...encPriv, kid: encKid, use: "enc", alg: ENC_ALG },
    enc_pub_jwk: { ...encPub, kid: encKid, use: "enc", alg: ENC_ALG },
  };
}

/** Prüft, ob ein JWK ein gültiger öffentlicher Signatur- oder Verschlüsselungsschlüssel ohne Privatanteil ist. */
export function extrahiereOeffentlichenJwk(jwk: JWK): JWK {
  // Sicherheitsnetz: Private Felder (`d`, `p`, `q`, `dp`, `dq`, `qi`, `oth`) strikt entfernen
  const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, oth: _oth, ...pub } = jwk;
  return pub;
}

export async function pruefeOeffentlicheSchluessel(signPub: JWK, encPub: JWK): Promise<void> {
  if ("d" in signPub || "d" in encPub) {
    throw new Error("Öffentliche Schlüssel dürfen keinen privaten Schlüsselanteil (`d`) enthalten.");
  }
  await importJWK(signPub, SIGN_ALG);
  await importJWK(encPub, ENC_ALG);
}

/** Deterministischer Inhalts-Hash einer Vereinbarung (Klasse 3) für Zwei-Seiten-Bestätigung ohne Drift. */
export function berechneVereinbarungInhaltHash(v: {
  person_id: string;
  aufgabe_id: string;
  ziel: string;
  unterstuetzung: string;
  termin: string | null;
  status: string;
  gespraech_am: string;
  ruecksprache_bis: string | null;
}): string {
  const kanonisch = JSON.stringify({
    person_id: v.person_id,
    aufgabe_id: v.aufgabe_id,
    ziel: v.ziel.trim(),
    unterstuetzung: v.unterstuetzung.trim(),
    termin: v.termin ?? null,
    status: v.status,
    gespraech_am: v.gespraech_am,
    ruecksprache_bis: v.ruecksprache_bis ?? null,
  });
  return crypto.createHash("sha256").update(kanonisch, "utf8").digest("hex");
}

/** Normalisiert und hasht einen Einmal-Kopplungscode (SHA-256) für offline OIDC-Erstkopplung. */
export function hashKopplungscode(rawCode: string): string {
  const normalized = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  return crypto.createHash("sha256").update(`fachwerk-oidc-kopplung-v1:${normalized}`, "utf8").digest("hex");
}

/** Erzeugt einen menschenlesbaren Einmal-Kopplungscode mit hoher Entropie (~60 Bit). */
export function generiereKopplungscode(): string {
  // Ohne verwechselbare Zeichen (0/O, 1/I/L)
  const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const bytes = crypto.randomBytes(12);
  let chars = "";
  for (let i = 0; i < 12; i++) {
    chars += alphabet[bytes[i]! % alphabet.length];
  }
  return `FW-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

function sha256Hex(input: string): string {
  return crypto.createHash("sha256").update(input, "utf8").digest("hex");
}

async function verpackeIntern(
  richtung: "hin" | "rueck",
  paketNr: number,
  erstelltAm: string,
  payloadJson: string,
  senderSignPrivJwk: JWK,
  empfaengerEncPubJwk: JWK,
): Promise<PortalUmschlagV1> {
  const signKey = await importJWK(senderSignPrivJwk, SIGN_ALG);
  const encKey = await importJWK(extrahiereOeffentlichenJwk(empfaengerEncPubJwk), ENC_ALG);

  const jws = await new CompactSign(new TextEncoder().encode(payloadJson))
    .setProtectedHeader({
      alg: SIGN_ALG,
      typ: `fachwerk-${richtung}+jws`,
      kid: typeof senderSignPrivJwk.kid === "string" ? senderSignPrivJwk.kid : undefined,
    })
    .sign(signKey);

  const jwe = await new CompactEncrypt(new TextEncoder().encode(jws))
    .setProtectedHeader({
      alg: ENC_ALG,
      enc: ENC_CONTENT,
      typ: `fachwerk-${richtung}+jwe`,
      cty: "JWT",
      kid: typeof empfaengerEncPubJwk.kid === "string" ? empfaengerEncPubJwk.kid : undefined,
    })
    .encrypt(encKey);

  return {
    format: "fachwerk-portal-paket.v1",
    richtung,
    paket_nr: paketNr,
    erstellt_am: erstelltAm,
    jwe,
    paket_sha256: sha256Hex(jwe),
  };
}

async function entpackeIntern(
  rawUmschlag: unknown,
  erwarteteRichtung: "hin" | "rueck",
  empfaengerEncPrivJwk: JWK,
  senderSignPubJwk: JWK,
): Promise<{ umschlag: PortalUmschlagV1; rawPayload: unknown }> {
  const parsed = PortalUmschlagSchema.safeParse(rawUmschlag);
  if (!parsed.success) {
    throw new Error("Ungültiger Portal-Paketumschlag (Formatprüfung fehlgeschlagen).");
  }
  const umschlag = parsed.data;
  if (umschlag.richtung !== erwarteteRichtung) {
    throw new Error(
      `Falsche Paketrichtung: erwartet „${erwarteteRichtung}“, erhalten „${umschlag.richtung}“.`,
    );
  }
  if (sha256Hex(umschlag.jwe) !== umschlag.paket_sha256) {
    throw new Error("Prüfsumme (paket_sha256) des Portal-Pakets stimmt nicht überein.");
  }

  const encKey = await importJWK(empfaengerEncPrivJwk, ENC_ALG);
  const signKey = await importJWK(extrahiereOeffentlichenJwk(senderSignPubJwk), SIGN_ALG);

  let jwsText: string;
  try {
    const decrypted = await compactDecrypt(umschlag.jwe, encKey, {
      keyManagementAlgorithms: [ENC_ALG],
      contentEncryptionAlgorithms: [ENC_CONTENT],
    });
    if (decrypted.protectedHeader.typ !== `fachwerk-${erwarteteRichtung}+jwe`) {
      throw new Error("JWE-Header-Typ stimmt nicht mit der erwarteten Paketrichtung überein.");
    }
    jwsText = new TextDecoder().decode(decrypted.plaintext);
  } catch (err) {
    throw new Error(
      `Entschlüsselung des Portal-Pakets fehlgeschlagen: ${err instanceof Error ? err.message : "ungültiger Schlüssel"}`,
    );
  }

  let payloadText: string;
  try {
    const verified = await compactVerify(jwsText, signKey, {
      algorithms: [SIGN_ALG],
    });
    if (verified.protectedHeader.typ !== `fachwerk-${erwarteteRichtung}+jws`) {
      throw new Error("JWS-Header-Typ stimmt nicht mit der erwarteten Paketrichtung überein.");
    }
    payloadText = new TextDecoder().decode(verified.payload);
  } catch (err) {
    throw new Error(
      `Signaturprüfung des Portal-Pakets fehlgeschlagen: ${err instanceof Error ? err.message : "ungültige Signatur"}`,
    );
  }

  const rawPayload = JSON.parse(payloadText) as unknown;
  return { umschlag, rawPayload };
}

/** Signiert (Ed25519) und verschlüsselt (ECDH-ES+A256KW / A256GCM) ein Hin-Paket (Kern → Portal). */
export async function verpackeHinPaket(
  paket: PortalHinPaketV1,
  keys: { senderSignPrivJwk: JWK; empfaengerEncPubJwk: JWK },
): Promise<PortalUmschlagV1> {
  const validiert = PortalHinPaketSchema.parse(paket);
  return verpackeIntern(
    "hin",
    validiert.paket_nr,
    validiert.erstellt_am,
    JSON.stringify(validiert),
    keys.senderSignPrivJwk,
    keys.empfaengerEncPubJwk,
  );
}

/** Entschlüsselt, prüft die Signatur und validiert ein Hin-Paket (Kern → Portal). */
export async function entpackeHinPaket(
  rawUmschlag: unknown,
  keys: { empfaengerEncPrivJwk: JWK; senderSignPubJwk: JWK },
): Promise<{ umschlag: PortalUmschlagV1; paket: PortalHinPaketV1 }> {
  const { umschlag, rawPayload } = await entpackeIntern(
    rawUmschlag,
    "hin",
    keys.empfaengerEncPrivJwk,
    keys.senderSignPubJwk,
  );
  const paket = PortalHinPaketSchema.parse(rawPayload);
  if (paket.paket_nr !== umschlag.paket_nr) {
    throw new Error("Paketnummer im Umschlag stimmt nicht mit der signierten Paketnummer überein.");
  }
  return { umschlag, paket };
}

/** Signiert (Ed25519) und verschlüsselt (ECDH-ES+A256KW / A256GCM) ein Rück-Paket (Portal → Kern). */
export async function verpackeRueckPaket(
  paket: PortalRueckPaketV1,
  keys: { senderSignPrivJwk: JWK; empfaengerEncPubJwk: JWK },
): Promise<PortalUmschlagV1> {
  const validiert = PortalRueckPaketSchema.parse(paket);
  return verpackeIntern(
    "rueck",
    validiert.paket_nr,
    validiert.erstellt_am,
    JSON.stringify(validiert),
    keys.senderSignPrivJwk,
    keys.empfaengerEncPubJwk,
  );
}

/** Entschlüsselt, prüft die Signatur und validiert ein Rück-Paket (Portal → Kern). */
export async function entpackeRueckPaket(
  rawUmschlag: unknown,
  keys: { empfaengerEncPrivJwk: JWK; senderSignPubJwk: JWK },
): Promise<{ umschlag: PortalUmschlagV1; paket: PortalRueckPaketV1 }> {
  const { umschlag, rawPayload } = await entpackeIntern(
    rawUmschlag,
    "rueck",
    keys.empfaengerEncPrivJwk,
    keys.senderSignPubJwk,
  );
  const paket = PortalRueckPaketSchema.parse(rawPayload);
  if (paket.paket_nr !== umschlag.paket_nr) {
    throw new Error("Paketnummer im Umschlag stimmt nicht mit der signierten Paketnummer überein.");
  }
  return { umschlag, paket };
}
