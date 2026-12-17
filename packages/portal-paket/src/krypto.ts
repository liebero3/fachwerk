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

/** Erzeugt getrennte Schlüsselpaare für Signatur (OKP/Ed25519) und Verschlüsselung (EC/P-256). */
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

/** Entfernt alle privaten JWK-Felder strikt vor Weitergabe oder Speicherung als Public Key. */
export function extrahiereOeffentlichenJwk(jwk: JWK): JWK {
  const { d: _d, p: _p, q: _q, dp: _dp, dq: _dq, qi: _qi, oth: _oth, ...pub } = jwk;
  return pub;
}

/** Prüft feste Kurven- & Typbindung: Signatur = OKP/Ed25519, Verschlüsselung = EC/P-256 (P2-1). */
export async function pruefeOeffentlicheSchluessel(signPub: JWK, encPub: JWK): Promise<void> {
  if ("d" in signPub || "d" in encPub) {
    throw new Error("Öffentliche Schlüssel dürfen keinen privaten Schlüsselanteil (`d`) enthalten.");
  }
  if (signPub.kty !== "OKP" || signPub.crv !== "Ed25519" || typeof signPub.x !== "string") {
    throw new Error("Signaturschlüssel muss ein OKP/Ed25519-JWK sein.");
  }
  if (signPub.use && signPub.use !== "sig") {
    throw new Error("Signaturschlüssel hat unzulässige Verwendung (`use`).");
  }
  if (
    encPub.kty !== "EC" ||
    encPub.crv !== "P-256" ||
    typeof encPub.x !== "string" ||
    typeof encPub.y !== "string"
  ) {
    throw new Error("Verschlüsselungsschlüssel muss ein EC/P-256-JWK sein.");
  }
  if (encPub.use && encPub.use !== "enc") {
    throw new Error("Verschlüsselungsschlüssel hat unzulässige Verwendung (`use`).");
  }
  await importJWK(signPub, SIGN_ALG);
  await importJWK(encPub, ENC_ALG);
}

/** Berechnet einen kanonischen SHA-256-Fingerabdruck (RFC 7638-kompatibel) über die öffentlichen JWK-Koordinaten. */
export function berechneJwkFingerabdruck(jwk: JWK): string {
  const pub = extrahiereOeffentlichenJwk(jwk);
  let kanonisch: string;
  if (pub.kty === "OKP") {
    kanonisch = JSON.stringify({ crv: pub.crv ?? "", kty: "OKP", x: pub.x ?? "" });
  } else if (pub.kty === "EC") {
    kanonisch = JSON.stringify({ crv: pub.crv ?? "", kty: "EC", x: pub.x ?? "", y: pub.y ?? "" });
  } else {
    throw new Error(`Nicht unterstützter JWK-Typ für Fingerabdruck: ${String(pub.kty)}`);
  }
  return crypto.createHash("sha256").update(kanonisch, "utf8").digest("hex");
}

/** Formatiert einen 64-Hex-Fingerabdruck kompakt zum Sichtvergleich (z. B. AB12-CD34-EF56-7890). */
export function formatiereFingerabdruckKurz(hex64: string): string {
  const upper = hex64.slice(0, 16).toUpperCase();
  return `${upper.slice(0, 4)}-${upper.slice(4, 8)}-${upper.slice(8, 12)}-${upper.slice(12, 16)}`;
}

/**
 * Berechnet eine deterministische Kanal-ID (Epochenbindung, P1-3) über alle vier öffentlichen
 * Schlüssel eines Kern↔Portal-Paars. Jeder Schlüsselwechsel erzeugt eine neue Kanal-ID.
 */
export function berechneKanalId(keys: {
  kern_sign_pub_jwk: JWK;
  kern_enc_pub_jwk: JWK;
  portal_sign_pub_jwk: JWK;
  portal_enc_pub_jwk: JWK;
}): string {
  const kanonisch = JSON.stringify({
    ks: berechneJwkFingerabdruck(keys.kern_sign_pub_jwk),
    ke: berechneJwkFingerabdruck(keys.kern_enc_pub_jwk),
    ps: berechneJwkFingerabdruck(keys.portal_sign_pub_jwk),
    pe: berechneJwkFingerabdruck(keys.portal_enc_pub_jwk),
  });
  return crypto.createHash("sha256").update(`fachwerk-kanal-v1:${kanonisch}`, "utf8").digest("hex");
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

/** Erzeugt ein zufälliges 16-Byte-Salz (32 Hex-Zeichen) für einen Einmal-Kopplungscode. */
export function generiereKopplungscodeSalz(): string {
  return crypto.randomBytes(16).toString("hex");
}

const KOPPLUNGSCODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;

function normalisiereKopplungscode(rawCode: string): string {
  return rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Berechnet ein nicht geheimes 4-Zeichen-Nachschlage-Tag aus einer `code_id` (N-4),
 * damit das Portal bei der Einlösung O(1) gezielt nur den passenden Code mit scrypt prüft.
 */
export function berechneKopplungscodeTag(codeId: string): string {
  const digest = crypto.createHash("sha256").update(`fachwerk-kpl-tag-v1:${codeId}`, "utf8").digest();
  let tag = "";
  for (let i = 0; i < 4; i++) {
    tag += KOPPLUNGSCODE_ALPHABET[digest[i]! % KOPPLUNGSCODE_ALPHABET.length];
  }
  return tag;
}

/** Extrahiert das 4-Zeichen-Nachschlage-Tag aus einem getaggten Kopplungscode (`FW-TTTT-XXXX-XXXX-XXXX`). */
export function extrahiereKopplungscodeTag(rawCode: string): string | null {
  const norm = normalisiereKopplungscode(rawCode);
  // Format mit Tag: "FW" (2) + Tag (4) + 12 Zufallszeichen = 18 Zeichen
  if (norm.startsWith("FW") && norm.length === 18) {
    return norm.slice(2, 6);
  }
  return null;
}

/**
 * Normalisiert und hasht einen Einmal-Kopplungscode synchron mit scrypt (N=16384, r=8, p=1) und individuellem Salz (P2-2).
 */
export function hashKopplungscode(rawCode: string, saltHex: string): string {
  const normalized = normalisiereKopplungscode(rawCode);
  return crypto
    .scryptSync(`fachwerk-oidc-kopplung-v2:${normalized}`, Buffer.from(saltHex, "hex"), 32, SCRYPT_PARAMS)
    .toString("hex");
}

/**
 * Asynchrones scrypt für die Code-Prüfung im Portal (N-4: blockiert weder Event-Loop noch SQLite-Transaktionen).
 */
export function hashKopplungscodeAsync(rawCode: string, saltHex: string): Promise<string> {
  const normalized = normalisiereKopplungscode(rawCode);
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      `fachwerk-oidc-kopplung-v2:${normalized}`,
      Buffer.from(saltHex, "hex"),
      32,
      SCRYPT_PARAMS,
      (err, derived) => {
        if (err) reject(err);
        else resolve(derived.toString("hex"));
      },
    );
  });
}

/** Vergleicht zwei 64-Hex-Hashes konstantzeitig. */
export function vergleicheHashKonstantzeit(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, "utf8");
  const b = Buffer.from(bHex, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Erzeugt einen menschenlesbaren Einmal-Kopplungscode mit Rejection-Sampling ohne Modulo-Bias (P2-2).
 * Bei Angabe einer `codeId` wird ein nicht geheimes 4-Zeichen-Nachschlage-Tag vorangestellt (N-4, O(1)-Lookup),
 * ohne die vollen 12 geheimen Zufallszeichen (~59,4 Bit Entropie) zu verkürzen.
 */
export function generiereKopplungscode(codeId?: string): string {
  // 31 Zeichen (ohne verwechselbare 0/O, 1/I/L); 31 * 8 = 248 -> Bytes >= 248 verwerfen
  const maxUnbiased = 248;
  let chars = "";
  while (chars.length < 12) {
    const buf = crypto.randomBytes(16);
    for (let i = 0; i < buf.length && chars.length < 12; i++) {
      const b = buf[i]!;
      if (b < maxUnbiased) {
        chars += KOPPLUNGSCODE_ALPHABET[b % KOPPLUNGSCODE_ALPHABET.length];
      }
    }
  }
  const secretPart = `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
  if (codeId) {
    return `FW-${berechneKopplungscodeTag(codeId)}-${secretPart}`;
  }
  return `FW-${secretPart}`;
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
  if (senderSignPrivJwk.kty !== "OKP" || senderSignPrivJwk.crv !== "Ed25519") {
    throw new Error("Privater Signaturschlüssel muss OKP/Ed25519 sein.");
  }
  const cleanEncPub = extrahiereOeffentlichenJwk(empfaengerEncPubJwk);
  if (cleanEncPub.kty !== "EC" || cleanEncPub.crv !== "P-256") {
    throw new Error("Empfänger-Verschlüsselungsschlüssel muss EC/P-256 sein.");
  }

  const signKey = await importJWK(senderSignPrivJwk, SIGN_ALG);
  const encKey = await importJWK(cleanEncPub, ENC_ALG);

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
      kid: typeof cleanEncPub.kid === "string" ? cleanEncPub.kid : undefined,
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

  const cleanSignPub = extrahiereOeffentlichenJwk(senderSignPubJwk);
  if (cleanSignPub.kty !== "OKP" || cleanSignPub.crv !== "Ed25519") {
    throw new Error("Absender-Signaturschlüssel muss OKP/Ed25519 sein.");
  }
  if (empfaengerEncPrivJwk.kty !== "EC" || empfaengerEncPrivJwk.crv !== "P-256") {
    throw new Error("Empfänger-Entschlüsselungsschlüssel muss EC/P-256 sein.");
  }

  const encKey = await importJWK(empfaengerEncPrivJwk, ENC_ALG);
  const signKey = await importJWK(cleanSignPub, SIGN_ALG);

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
  if (paket.erstellt_am !== umschlag.erstellt_am) {
    throw new Error("Zeitstempel im Umschlag stimmt nicht mit dem signierten Zeitstempel überein.");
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
  if (paket.erstellt_am !== umschlag.erstellt_am) {
    throw new Error("Zeitstempel im Umschlag stimmt nicht mit dem signierten Zeitstempel überein.");
  }
  return { umschlag, paket };
}
