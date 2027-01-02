import crypto from "node:crypto";
import path from "node:path";
import { and, desc, eq, lt } from "drizzle-orm";
import type { JWK } from "jose";
import {
  aufgabe,
  createVerifiedBackup,
  fach,
  lerngruppe,
  newId,
  person,
  person_extern,
  person_qualifikation,
  planstand,
  portal_kopplungscode,
  portal_paket_log,
  portal_verbindung,
  qualifikation,
  rueckmeldung,
  schule_einstellung,
  svws_berichtigung,
  vereinbarung,
  withImmediateTransaction,
  wunsch,
  type FachwerkConnection,
} from "@fachwerk/schema";
import {
  berechneJwkFingerabdruck,
  berechneKanalId,
  berechneVereinbarungInhaltHash,
  entpackeRueckPaket,
  erzeugePortalSchluesselSet,
  extrahiereOeffentlichenJwk,
  formatiereFingerabdruckKurz,
  generiereKopplungscode,
  generiereKopplungscodeSalz,
  hashKopplungscode,
  istSelbstauskunftQualifikationArt,
  pruefeOeffentlicheSchluessel,
  verpackeHinPaket,
  type PortalHinPaketV1,
  type PortalRueckPaketV1,
  type PortalUmschlagV1,
  type WunschSichtbarkeit,
} from "@fachwerk/portal-paket";
import { ladePlanAbzugAusDb } from "./import-service.ts";
import { berechnePersonenblatt } from "./stufe1a.ts";
import { protokolliere } from "./protokoll.ts";
import { istFormaleQualifikation, lokalesDatumDe } from "./stufe3-helfer.ts";
import {
  addMonthsIso,
  gruppiere,
  ladePlan,
  nachText,
  nichtGefunden,
  PERSON_KURZ,
  schreibe,
  waehle,
} from "./stufe3-intern.ts";
import type { PersonKurz } from "./types.ts";
import { Fachfehler, istGueltigesIsoDatum } from "./validierung.ts";

export function normalisiereWunschSichtbarkeit(raw: string | null | undefined): WunschSichtbarkeit {
  if (raw === "auch Aufgabenplanung" || raw === "Aufgabenplanung") return "auch Aufgabenplanung";
  if (raw === "auch die eigene Fachschaft" || raw === "Fachschaft") return "auch die eigene Fachschaft";
  return "nur Schulleitung";
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** OIDC-Zuordnung einer Person (höchstens eine Zeile). */
function oidcZuordnung(personId: string) {
  return and(eq(person_extern.person_id, personId), eq(person_extern.quelle, "OIDC"));
}

function kurzHash(oidcSub: string): string {
  return crypto.createHash("sha256").update(oidcSub).digest("hex").slice(0, 16);
}

/** Übernimmt einen bekannten Wert, sonst den Rückfallwert. */
function ausListe<const T extends string>(wert: string, erlaubt: readonly T[], sonst: NoInfer<T>): T {
  return erlaubt.find((e) => e === wert) ?? sonst;
}

/** Prüft eine Portal-URL gegen SSRF/Klartext-HTTP (P1-8 & P2-16). */
export function validierePortalUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Fachfehler("Ungültige Portal-URL.", 400);
  }
  if (parsed.username || parsed.password) {
    throw new Fachfehler("Portal-URL darf keine eingebetteten Zugangsdaten enthalten.", 400);
  }
  const host = parsed.hostname.toLowerCase();
  // Link-Local / Cloud-Metadata-Adressen sowie IPv4-mapped IPv6 und Dezimal-/Hex-IP-Literale sperren (P1-8, P2-16, N-9)
  const istNumerischeSonderIp = /^(?:0x[0-9a-f]+|\d+)$/i.test(host);
  if (
    istNumerischeSonderIp ||
    host === "169.254.169.254" ||
    host.startsWith("169.254.") ||
    host === "0.0.0.0" ||
    host.startsWith("[fe80:") ||
    host.startsWith("fe80:") ||
    host.includes("::ffff:169.254.") ||
    host.includes("::ffff:a9fe:") ||
    host.includes("::ffff:0.0.0.0") ||
    host.includes("::ffff:0:")
  ) {
    throw new Fachfehler("Diese Zieladresse ist als Portal-URL aus Sicherheitsgründen gesperrt.", 400);
  }
  const istLoopback = host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
  const internHttpErlaubt =
    process.env.FACHWERK_ALLOW_INTERNAL_HTTP_PORTAL === "1" ||
    process.env.FACHWERK_ALLOW_INTERNAL_HTTP_PORTAL === "true";

  if (parsed.protocol === "https:" || (parsed.protocol === "http:" && (istLoopback || internHttpErlaubt))) {
    return trimmed;
  }
  throw new Fachfehler(
    "Die Portal-URL muss https:// verwenden (http:// ist nur für Loopback oder mit FACHWERK_ALLOW_INTERNAL_HTTP_PORTAL=1 im internen Netz zulässig).",
    400,
    "PORTAL_URL_HTTPS_ERFORDERLICH",
  );
}

/** P2-10: Löscht verfallene Wünsche (verfaellt_am < heuteIso) auch unabhängig vom Portal-Rücklauf endgültig. */
export function bereinigeVerfalleneWuensche(
  conn: FachwerkConnection,
  heuteIso = lokalesDatumDe(),
): number {
  return withImmediateTransaction(conn.sqlite, () => {
    const res = conn.db.delete(wunsch).where(lt(wunsch.verfaellt_am, heuteIso)).run();
    return res.changes;
  });
}

type VerbindungZeile = typeof portal_verbindung.$inferSelect;

export interface PortalVerbindungIntern extends Omit<VerbindungZeile, `${string}_jwk_json`> {
  kern_sign_jwk: JWK;
  kern_enc_jwk: JWK;
  portal_sign_pub_jwk: JWK | null;
  portal_enc_pub_jwk: JWK | null;
}

/** Kanal-ID aus den Kern-Schlüsseln (hier auf den öffentlichen Teil beschränkt) und den Portal-Schlüsseln. */
function kanalIdFuer(kern: Pick<PortalVerbindungIntern, "kern_sign_jwk" | "kern_enc_jwk">, sign: JWK, enc: JWK) {
  return berechneKanalId({
    kern_sign_pub_jwk: extrahiereOeffentlichenJwk(kern.kern_sign_jwk),
    kern_enc_pub_jwk: extrahiereOeffentlichenJwk(kern.kern_enc_jwk),
    portal_sign_pub_jwk: sign,
    portal_enc_pub_jwk: enc,
  });
}

/**
 * Lädt die Portal-Verbindung oder erzeugt beim ersten Aufruf automatisch das Kern-Schlüsselpaar (Ed25519 + P-256).
 * Hinweis (P2-6): Die privaten JWKs liegen in der mit 0600 geschützten SQLite-DB (verschlüsselte Backups vorausgesetzt).
 */
export async function ladeOderInitialisierePortalVerbindung(
  conn: FachwerkConnection,
): Promise<PortalVerbindungIntern> {
  const existing = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0];
  if (existing) {
    const kern = {
      kern_sign_jwk: JSON.parse(existing.kern_sign_jwk_json) as JWK,
      kern_enc_jwk: JSON.parse(existing.kern_enc_jwk_json) as JWK,
    };
    const lies = (json: string | null) => (json ? (JSON.parse(json) as JWK) : null);
    const portalSign = lies(existing.portal_sign_pub_jwk_json);
    const portalEnc = lies(existing.portal_enc_pub_jwk_json);
    return {
      ...waehle(existing, ["id", "portal_url", "sync_token"]),
      ...kern,
      portal_sign_pub_jwk: portalSign,
      portal_enc_pub_jwk: portalEnc,
      portal_sign_fingerabdruck:
        existing.portal_sign_fingerabdruck ?? (portalSign ? berechneJwkFingerabdruck(portalSign) : null),
      portal_enc_fingerabdruck:
        existing.portal_enc_fingerabdruck ?? (portalEnc ? berechneJwkFingerabdruck(portalEnc) : null),
      kanal_id: existing.kanal_id ?? (portalSign && portalEnc ? kanalIdFuer(kern, portalSign, portalEnc) : null),
      ...waehle(existing, [
        "letzte_hin_nr",
        "letzte_rueck_nr",
        "letzter_export_am",
        "letzter_import_am",
        "aktualisiert_am",
      ]),
    };
  }

  const keys = await erzeugePortalSchluesselSet("kern");
  const jetzt = new Date().toISOString();

  withImmediateTransaction(conn.sqlite, () => {
    const again = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0];
    if (!again) {
      conn.db
        .insert(portal_verbindung)
        .values({
          id: 1,
          kern_sign_jwk_json: JSON.stringify(keys.sign_priv_jwk),
          kern_enc_jwk_json: JSON.stringify(keys.enc_priv_jwk),
          letzte_hin_nr: 0,
          letzte_rueck_nr: 0,
          aktualisiert_am: jetzt,
        })
        .run();
    }
  });

  return ladeOderInitialisierePortalVerbindung(conn);
}

interface SchluesselAnzeige {
  sign_pub_jwk: JWK;
  enc_pub_jwk: JWK;
  sign_fingerabdruck: string;
  enc_fingerabdruck: string;
  sign_fingerabdruck_kurz: string;
  enc_fingerabdruck_kurz: string;
}

/** Zeigt ausschließlich die öffentlichen Schlüsselteile samt Fingerabdrücken. */
function zeigeSchluessel(sign: JWK, enc: JWK): SchluesselAnzeige {
  const signPub = extrahiereOeffentlichenJwk(sign);
  const encPub = extrahiereOeffentlichenJwk(enc);
  const signFp = berechneJwkFingerabdruck(signPub);
  const encFp = berechneJwkFingerabdruck(encPub);
  return {
    sign_pub_jwk: signPub,
    enc_pub_jwk: encPub,
    sign_fingerabdruck: signFp,
    enc_fingerabdruck: encFp,
    sign_fingerabdruck_kurz: formatiereFingerabdruckKurz(signFp),
    enc_fingerabdruck_kurz: formatiereFingerabdruckKurz(encFp),
  };
}

export interface PortalStatusAnsicht {
  konfiguriert: boolean;
  portal_url: string | null;
  hat_sync_token: boolean;
  kanal_id: string | null;
  kern_public_keys: SchluesselAnzeige;
  portal_public_keys: SchluesselAnzeige | null;
  letzte_hin_nr: number;
  letzte_rueck_nr: number;
  letzter_export_am: string | null;
  letzter_import_am: string | null;
  selbstauskunft_aktiv: boolean;
  uebungsdaten_aktiv: boolean;
  offene_rueckmeldungen: number;
  personen_kopplung: Array<
    PersonKurz & {
      oidc_gekoppelt: boolean;
      oidc_provider: string | null;
      offene_codes: number;
      naechster_code_gueltig_bis: string | null;
    }
  >;
  paket_log: Array<typeof portal_paket_log.$inferSelect>;
}

/** Liefert den sicheren Portal-Status für die Schulleitungs-UI (NIEMALS private Schlüssel oder sync_token!). */
export async function ladePortalStatus(
  conn: FachwerkConnection,
  heuteIso = lokalesDatumDe(),
): Promise<PortalStatusAnsicht> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  const einst = conn.db.select().from(schule_einstellung).limit(1).all()[0];
  const personen = conn.db
    .select()
    .from(person)
    .all()
    .filter((p) => !p.ist_platzhalter)
    .sort(nachText((p) => p.kuerzel));

  const oidcRows = conn.db.select().from(person_extern).where(eq(person_extern.quelle, "OIDC")).all();
  const oidcByPerson = new Map(oidcRows.map((r) => [r.person_id, r]));

  const offeneCodes = conn.db
    .select()
    .from(portal_kopplungscode)
    .all()
    .filter((c) => !c.eingeloest_am && c.gueltig_bis >= heuteIso);
  const codesByPerson = gruppiere(offeneCodes, (c) => c.person_id);

  const offeneRm = conn.db
    .select({ id: rueckmeldung.rueckmeldung_id })
    .from(rueckmeldung)
    .where(eq(rueckmeldung.status, "offen"))
    .all().length;

  const logs = conn.db
    .select()
    .from(portal_paket_log)
    .orderBy(desc(portal_paket_log.zeitpunkt))
    .limit(20)
    .all();

  const portalKeys =
    verb.portal_sign_pub_jwk && verb.portal_enc_pub_jwk
      ? zeigeSchluessel(verb.portal_sign_pub_jwk, verb.portal_enc_pub_jwk)
      : null;

  return {
    konfiguriert: Boolean(portalKeys && verb.kanal_id),
    portal_url: verb.portal_url,
    hat_sync_token: Boolean(verb.sync_token),
    kanal_id: verb.kanal_id,
    kern_public_keys: zeigeSchluessel(verb.kern_sign_jwk, verb.kern_enc_jwk),
    portal_public_keys: portalKeys,
    ...waehle(verb, ["letzte_hin_nr", "letzte_rueck_nr", "letzter_export_am", "letzter_import_am"]),
    selbstauskunft_aktiv: Boolean(einst?.selbstauskunft_aktiv),
    // P2-12: Strikte Fail-Closed-Vorgabe (nie ?? true!)
    uebungsdaten_aktiv: Boolean(einst?.uebungsdaten_aktiv),
    offene_rueckmeldungen: offeneRm,
    personen_kopplung: personen.map((p) => {
      const o = oidcByPerson.get(p.person_id);
      const pc = (codesByPerson.get(p.person_id) ?? []).sort((a, b) => a.gueltig_bis.localeCompare(b.gueltig_bis));
      return {
        ...waehle(p, PERSON_KURZ),
        oidc_gekoppelt: Boolean(o?.oidc_sub),
        oidc_provider: o?.extern_id ?? null,
        offene_codes: pc.length,
        naechster_code_gueltig_bis: pc[0]?.gueltig_bis ?? null,
      };
    }),
    paket_log: logs,
  };
}

/** P1-8: Falls ein Fingerabdruck zur Gegenprüfung übergeben wurde, strikt vergleichen! */
function pruefeFingerabdruck(was: string, fingerabdruck: string, erwartet: string | null | undefined): void {
  if (!erwartet) return;
  const exp = erwartet.trim().toLowerCase().replace(/-/g, "");
  if (!fingerabdruck.toLowerCase().startsWith(exp) || exp.length < 16) {
    throw new Fachfehler(
      `${was}-Fingerabdruck des Portals stimmt nicht mit der Bestätigung überein.`,
      400,
      "FINGERABDRUCK_KONFLIKT",
    );
  }
}

/**
 * Speichert Portal-URL, optionales Sync-Token und die öffentlichen Schlüssel des Portals (JWE+JWS).
 * - P1-3: Jeder Schlüsselwechsel erzeugt eine neue `kanal_id` und setzt `letzte_hin_nr`/`letzte_rueck_nr` atomar auf 0 zurück.
 * - P1-7 & P1-8: Erzwingt HTTPS (außer Loopback/internes Flag), prüft optional/bei Rotation Fingerabdrücke
 *   und protokolliert alte & neue Schlüssel-Fingerabdrücke im Änderungsprotokoll.
 */
export async function speicherePortalKonfiguration(
  conn: FachwerkConnection,
  params: {
    portal_url?: string | null;
    sync_token?: string | null;
    portal_sign_pub_jwk?: JWK | null;
    portal_enc_pub_jwk?: JWK | null;
    erwarteter_sign_fingerabdruck?: string | null;
    erwarteter_enc_fingerabdruck?: string | null;
    schluessel_rotation_bestaetigt?: boolean;
    benutzer_kennung: string;
  },
): Promise<{ ok: boolean; kanal_gewechselt: boolean; kanal_id: string | null }> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);

  let nextUrl = verb.portal_url;
  if (params.portal_url !== undefined) {
    const trimmed = params.portal_url?.trim() || null;
    nextUrl = trimmed ? validierePortalUrl(trimmed) : null;
  }

  let next = waehle(verb, [
    "portal_sign_pub_jwk",
    "portal_enc_pub_jwk",
    "portal_sign_fingerabdruck",
    "portal_enc_fingerabdruck",
    "kanal_id",
  ]);
  let kanalGewechselt = false;

  if (params.portal_sign_pub_jwk !== undefined || params.portal_enc_pub_jwk !== undefined) {
    if (!params.portal_sign_pub_jwk || !params.portal_enc_pub_jwk) {
      throw new Fachfehler(
        "Sowohl Signatur- als auch Verschlüsselungs-Public-Key des Portals müssen zusammen angegeben werden.",
        400,
      );
    }
    try {
      await pruefeOeffentlicheSchluessel(params.portal_sign_pub_jwk, params.portal_enc_pub_jwk);
    } catch (err) {
      throw new Fachfehler(
        `Ungültige öffentliche Portal-Schlüssel: ${err instanceof Error ? err.message : "Formatfehler"}`,
        400,
      );
    }
    const cleanSign = extrahiereOeffentlichenJwk(params.portal_sign_pub_jwk);
    const cleanEnc = extrahiereOeffentlichenJwk(params.portal_enc_pub_jwk);
    const signFp = berechneJwkFingerabdruck(cleanSign);
    const encFp = berechneJwkFingerabdruck(cleanEnc);

    pruefeFingerabdruck("Signatur", signFp, params.erwarteter_sign_fingerabdruck);
    pruefeFingerabdruck("Verschlüsselungs", encFp, params.erwarteter_enc_fingerabdruck);

    const computedKanalId = kanalIdFuer(verb, cleanSign, cleanEnc);

    // P1-7(a): Bestehende Portal-Schlüssel dürfen nicht still überschrieben werden!
    if (verb.kanal_id && verb.kanal_id !== computedKanalId && !params.schluessel_rotation_bestaetigt) {
      throw new Fachfehler(
        "Es sind bereits Portal-Schlüssel gekoppelt. Ein Schlüsseltausch erfordert eine ausdrückliche Rotations-Bestätigung (`schluessel_rotation_bestaetigt = true`) und wird mit Fingerabdrücken protokolliert.",
        409,
        "SCHLUESSEL_ROTATION_BESTAETIGUNG_ERFORDERLICH",
      );
    }

    kanalGewechselt = Boolean(verb.kanal_id && verb.kanal_id !== computedKanalId);
    next = {
      portal_sign_pub_jwk: cleanSign,
      portal_enc_pub_jwk: cleanEnc,
      portal_sign_fingerabdruck: signFp,
      portal_enc_fingerabdruck: encFp,
      kanal_id: computedKanalId,
    };
  }

  let nextToken = verb.sync_token;
  if (params.sync_token !== undefined) {
    const trimmed = params.sync_token?.trim() || null;
    if (trimmed && trimmed.length < 32) {
      throw new Fachfehler("Das Sync-Token muss mindestens 32 Zeichen lang sein.", 400);
    }
    nextToken = trimmed;
  }

  const protokollWerte = (portal_url: string | null, k: typeof next) => ({
    portal_url,
    kanal_id: k.kanal_id,
    portal_sign_fp: k.portal_sign_fingerabdruck?.slice(0, 16) ?? null,
    portal_enc_fp: k.portal_enc_fingerabdruck?.slice(0, 16) ?? null,
  });
  schreibe(conn, params.benutzer_kennung, ({ jetzt, protokoll }) => {
    conn.db
      .update(portal_verbindung)
      .set({
        portal_url: nextUrl,
        sync_token: nextToken,
        portal_sign_pub_jwk_json: next.portal_sign_pub_jwk ? JSON.stringify(next.portal_sign_pub_jwk) : null,
        portal_enc_pub_jwk_json: next.portal_enc_pub_jwk ? JSON.stringify(next.portal_enc_pub_jwk) : null,
        ...waehle(next, ["portal_sign_fingerabdruck", "portal_enc_fingerabdruck", "kanal_id"]),
        // P1-3: Bei neuem Schlüsselpaar / neuer Kanal-ID beide Zähler atomar auf 0 zurücksetzen!
        ...(kanalGewechselt ? { letzte_hin_nr: 0, letzte_rueck_nr: 0 } : {}),
        aktualisiert_am: jetzt,
      })
      .where(eq(portal_verbindung.id, 1))
      .run();
    protokoll(
      "portal_verbindung",
      "1",
      kanalGewechselt ? "portal_schluessel_rotiert" : "portal_konfig_aktualisiert",
      protokollWerte(verb.portal_url, verb),
      protokollWerte(nextUrl, next),
    );
  });

  return { ok: true, kanal_gewechselt: kanalGewechselt, kanal_id: next.kanal_id };
}

/**
 * Erzeugt einen offline gültigen Einmal-Kopplungscode (gesalzenes scrypt) für die OIDC-Erstkopplung einer Person.
 * P1-7(b): Lehnt das Erzeugen für bereits gekoppelte Personen ab (zuerst ausdrücklich entkoppeln).
 */
export function erzeugeKopplungscode(
  conn: FachwerkConnection,
  params: {
    person_id: string;
    gueltig_tage?: number;
    erwartete_kennung?: string | null;
    benutzer_kennung: string;
    heuteIso?: string;
  },
): { code_id: string; person_id: string; kuerzel: string; code: string; gueltig_bis: string } {
  const tage = Math.min(90, Math.max(1, Math.round(params.gueltig_tage ?? 30)));
  const heute = params.heuteIso ?? lokalesDatumDe();
  const gueltigBis = addDaysIso(heute, tage);
  const codeId = newId("KPL");
  // N-4: Code trägt ein nicht geheimes 4-Zeichen-Tag aus codeId für O(1)-Lookup im Portal
  const code = generiereKopplungscode(codeId);
  const codeSalt = generiereKopplungscodeSalz();
  const codeHash = hashKopplungscode(code, codeSalt);
  const erwarteteKennung = params.erwartete_kennung?.trim().toLowerCase() || null;

  return schreibe(conn, params.benutzer_kennung, ({ jetzt, protokoll }) => {
    const p = conn.db.select().from(person).where(eq(person.person_id, params.person_id)).all()[0];
    if (!p || p.ist_platzhalter) {
      throw new Fachfehler(`Person nicht gefunden oder Platzhalter-Stelle: ${params.person_id}`, 404);
    }

    const bereitsGekoppelt = conn.db
      .select({ sub: person_extern.oidc_sub })
      .from(person_extern)
      .where(oidcZuordnung(p.person_id))
      .all()[0];
    if (bereitsGekoppelt?.sub) {
      throw new Fachfehler(
        `${p.kuerzel} ist bereits per OIDC gekoppelt. Für eine Neukopplung muss die bestehende Zuordnung zuerst ausdrücklich aufgehoben werden.`,
        409,
        "BEREITS_OIDC_GEKOPPELT",
      );
    }

    conn.db
      .insert(portal_kopplungscode)
      .values({
        code_id: codeId,
        person_id: p.person_id,
        code_salt: codeSalt,
        code_hash: codeHash,
        erwartete_kennung: erwarteteKennung,
        gueltig_bis: gueltigBis,
        erstellt_am: jetzt,
      })
      .run();

    const person_id = p.person_id;
    protokoll("portal_kopplungscode", codeId, "kopplungscode_erzeugt", null, { person_id, gueltig_bis: gueltigBis });

    return { code_id: codeId, person_id, kuerzel: p.kuerzel, code, gueltig_bis: gueltigBis };
  });
}

/** Hebt eine bestehende OIDC-Zuordnung einer Person auf (z. B. nach Kontowechsel) und löscht offene Codes. */
export function entferneOidcKopplung(
  conn: FachwerkConnection,
  params: { person_id: string; benutzer_kennung: string },
): { ok: boolean } {
  return schreibe(conn, params.benutzer_kennung, ({ protokoll }) => {
    const zuordnung = oidcZuordnung(params.person_id);
    const alt = conn.db.select().from(person_extern).where(zuordnung).all()[0];
    conn.db.delete(person_extern).where(zuordnung).run();
    conn.db
      .delete(portal_kopplungscode)
      .where(eq(portal_kopplungscode.person_id, params.person_id))
      .run();
    protokoll(
      "person_extern",
      params.person_id,
      "oidc_kopplung_entfernt",
      alt ? { provider_id: alt.extern_id, sub_hash: alt.oidc_sub ? kurzHash(alt.oidc_sub) : null } : null,
      { person_id: params.person_id },
    );
    return { ok: true };
  });
}

type Uebertragungsweg = "datei" | "https_sync";

function protokollierePaket(
  conn: FachwerkConnection,
  params: { uebertragungsweg?: Uebertragungsweg; benutzer_kennung: string },
  eintrag: Omit<typeof portal_paket_log.$inferInsert, "eintrag_id" | "uebertragungsweg" | "benutzer_kennung">,
): void {
  conn.db
    .insert(portal_paket_log)
    .values({
      ...eintrag,
      eintrag_id: newId("PPL"),
      uebertragungsweg: params.uebertragungsweg ?? "datei",
      benutzer_kennung: params.benutzer_kennung,
    })
    .run();
}

function gueltigerInhaltHash(v: typeof vereinbarung.$inferSelect): string {
  return v.inhalt_hash || berechneVereinbarungInhaltHash(v);
}

/**
 * Erzeugt ein signiertes und verschlüsseltes Hin-Paket (Kern → Portal) mit streng minimalen
 * Personenblatt-Ausschnitten:
 * - Ohne Geburtsdaten, ohne Abgangsdaten, ohne Varianten.
 * - P0-1: Qualifikations-Katalog für Selbstauskunft strikt auf Positivliste (`Fortbildung`/`Kenntnis`/...) begrenzt.
 * - P1-2: Bestehende eigene Wünsche/Selbstauskunft-Kenntnisse bleiben auch bei ausgeschaltetem Schalter widerrufbar.
 * - P2-11: Im Produktivmodus (`uebungsdaten_aktiv = false`) nur OIDC-gekoppelte Personen oder Personen mit offenem Code;
 *   erledigte Vereinbarungen nur innerhalb eines weiteren Schuljahrs (14 Monate).
 */
export async function erzeugePortalHinPaket(
  conn: FachwerkConnection,
  params: {
    plan_id?: string;
    uebertragungsweg?: Uebertragungsweg;
    benutzer_kennung: string;
    heuteIso?: string;
  },
): Promise<{ umschlag: PortalUmschlagV1; paket_nr: number; personen_anzahl: number; stand: string }> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  if (!verb.portal_sign_pub_jwk || !verb.portal_enc_pub_jwk || !verb.kanal_id) {
    throw new Fachfehler(
      "Das Portal ist noch nicht gekoppelt (öffentliche Schlüssel des Portals fehlen).",
      400,
      "PORTAL_NICHT_GEKOPPELT",
    );
  }

  const heute = params.heuteIso ?? lokalesDatumDe();
  const jetzt = new Date().toISOString();
  const aufbewahrungGrenze = addMonthsIso(heute, -14);

  // P2-10: Abgelaufene Wünsche vor Paket-Erzeugung bereinigen
  bereinigeVerfalleneWuensche(conn, heute);

  const abzug = ladePlanAbzugAusDb(conn.db);
  const einst = abzug.schule_einstellung;

  const hauptPlaene = abzug.planstaende
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => b.halbjahr.localeCompare(a.halbjahr));
  const zielPlan =
    (params.plan_id ? hauptPlaene.find((p) => p.plan_id === params.plan_id) : undefined) ??
    hauptPlaene.find((p) => p.art === "gültig") ??
    hauptPlaene[0];

  if (!zielPlan) {
    throw new Fachfehler("Es ist noch kein Planstand vorhanden, der ans Portal übertragen werden könnte.", 400);
  }

  const selbstauskunftAktiv = Boolean(einst?.selbstauskunft_aktiv);
  // P2-12: Strikte Fail-Closed-Vorgabe (nie ?? true!)
  const uebungsdatenAktiv = Boolean(einst?.uebungsdaten_aktiv);
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));

  const oidcRows = conn.db.select().from(person_extern).where(eq(person_extern.quelle, "OIDC")).all();
  const oidcByPerson = new Map(
    oidcRows
      .filter((r) => Boolean(r.oidc_sub && r.extern_id))
      .map((r) => [r.person_id, { provider_id: r.extern_id, oidc_sub: r.oidc_sub! }]),
  );

  const offeneCodes = conn.db
    .select()
    .from(portal_kopplungscode)
    .all()
    .filter((c) => !c.eingeloest_am && c.gueltig_bis >= heute && c.code_salt);
  const codesByPerson = gruppiere(offeneCodes, (c) => c.person_id);

  // P2-11: Vereinbarungen nach Aufbewahrungsregel (Hauptentwurf 6.2: offen oder innerhalb 14 Monate erledigt)
  const alleVereinbarungen = conn.db
    .select()
    .from(vereinbarung)
    .all()
    .filter((v) => v.status === "offen" || v.stand >= aufbewahrungGrenze);
  const vereinbarungenByPerson = gruppiere(alleVereinbarungen, (v) => v.person_id);
  const pqByPerson = gruppiere(conn.db.select().from(person_qualifikation).all(), (pq) => pq.person_id);
  const rmByPerson = gruppiere(conn.db.select().from(rueckmeldung).all(), (rm) => rm.person_id);

  // P1-2: Unverfallene eigene Wünsche immer an die eigene Lehrkraft mitgeben, damit Widerruf auch bei Schalter „aus“ möglich bleibt!
  const alleWuensche = conn.db.select().from(wunsch).all().filter((w) => w.verfaellt_am >= heute);
  const wuenscheByPerson = gruppiere(alleWuensche, (w) => w.person_id);

  // Kataloge für Wunsch- & Kenntnis-Auswahl
  const katalogFaecher = abzug.faecher
    .filter((f) => f.aktiv)
    .map((f) => waehle(f, ["fach_id", "kuerzel", "bezeichnung"]))
    .sort(nachText((f) => f.bezeichnung));

  const katalogAufgaben = abzug.aufgaben
    .filter((a) => a.aktiv !== false && a.art !== "Unterricht")
    .map((a) => waehle(a, ["aufgabe_id", "bezeichnung", "art", "gvp_bereich"]))
    .sort(nachText((a) => a.bezeichnung));

  // P0-1: Qualifikations-Katalog für Selbstauskunft strikt auf Positivliste begrenzen (KEINE Pflichtnachweise / Lehrbefähigungen!)
  const katalogQualifikationen = abzug.qualifikationen
    .filter((q) => istSelbstauskunftQualifikationArt(q.art))
    .map((q) => waehle(q, ["qualifikation_id", "bezeichnung", "art", "fach_id", "stufe"]))
    .sort((a, b) => a.art.localeCompare(b.art, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const planungsPlan =
    abzug.planstaende
      .filter((p) => p.art === "Planung")
      .sort((a, b) => b.halbjahr.localeCompare(a.halbjahr))[0] ?? zielPlan;

  const katalogLerngruppen = abzug.lerngruppen
    .filter((l) => l.plan_id === planungsPlan.plan_id || l.plan_id === zielPlan.plan_id)
    .slice(0, 400)
    .map((l) => {
      const a = aufgabeById.get(l.aufgabe_id);
      const f = a?.fach_id ? fachById.get(a.fach_id) : undefined;
      return {
        ...waehle(l, ["lerngruppe_id", "bezeichnung", "jahrgang"]),
        fach_kuerzel: f?.kuerzel ?? "?",
        kursart: l.kursart,
      };
    })
    .sort((a, b) => a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const personenAusschnitte: PortalHinPaketV1["personen"] = [];

  for (const p of abzug.personen) {
    if (p.ist_platzhalter) continue;
    const oidcBindung = oidcByPerson.get(p.person_id) ?? null;
    const pCodes = (codesByPerson.get(p.person_id) ?? [])
      .slice(0, 10)
      .map((c) => waehle(c, ["code_id", "code_salt", "code_hash", "gueltig_bis"]));

    // P2-11: Im Produktivbetrieb (uebungsdaten_aktiv = false) strenge DMZ-Datenminimierung:
    // Nur gekoppelte Personen oder Personen mit aktivem Kopplungscode ins ausgelagerte Portal exportieren!
    if (!uebungsdatenAktiv && !oidcBindung && pCodes.length === 0) {
      continue;
    }

    const blatt = berechnePersonenblatt(abzug, zielPlan.plan_id, p.person_id, heute);
    if (!blatt) continue;

    const pQuals = (pqByPerson.get(p.person_id) ?? []).map((pq) => {
      const q = qualById.get(pq.qualifikation_id);
      const f = q?.fach_id ? fachById.get(q.fach_id) : undefined;
      return {
        ...waehle(pq, ["id", "qualifikation_id"]),
        bezeichnung: q?.bezeichnung ?? pq.qualifikation_id,
        art: q?.art ?? "Qualifikation",
        fach_kuerzel: f?.kuerzel ?? null,
        stufe: q?.stufe ?? null,
        ...waehle(pq, ["nachweis", "erfasst_quelle"]),
        sichtbar_fuer: !istFormaleQualifikation(pq)
          ? normalisiereWunschSichtbarkeit(pq.sichtbar_fuer)
          : null,
        ...waehle(pq, ["erworben_am", "gueltig_bis"]),
      };
    });

    const pWuensche = (wuenscheByPerson.get(p.person_id) ?? []).map((w) => {
      let zielLabel = "Wunsch";
      if (w.fach_id) {
        const f = fachById.get(w.fach_id);
        zielLabel = f ? `Fach ${f.bezeichnung} (${f.kuerzel})` : w.fach_id;
      } else if (w.aufgabe_id) {
        zielLabel = aufgabeById.get(w.aufgabe_id)?.bezeichnung ?? w.aufgabe_id;
      } else if (w.lerngruppe_id) {
        const lg = lgById.get(w.lerngruppe_id);
        zielLabel = lg ? `Lerngruppe ${lg.bezeichnung}` : w.lerngruppe_id;
      } else if (w.qualifikation_id) {
        zielLabel = qualById.get(w.qualifikation_id)?.bezeichnung ?? w.qualifikation_id;
      }
      return {
        ...waehle(w, ["wunsch_id", "fach_id", "aufgabe_id", "lerngruppe_id", "qualifikation_id"]),
        ziel_label: zielLabel,
        richtung: ausListe(w.richtung, ["übernehmen", "weiterführen", "abgeben", "fortbilden"], "übernehmen"),
        ...waehle(w, ["stufe", "jahrgang", "stunden_von_ch", "stunden_bis_ch", "ab_halbjahr"]),
        ...waehle(w, ["text_inhalt", "erfasst_am", "verfaellt_am"]),
        sichtbar_fuer: normalisiereWunschSichtbarkeit(w.sichtbar_fuer),
      };
    });

    const pVereinbarungen = (vereinbarungenByPerson.get(p.person_id) ?? []).map((v) => ({
      ...waehle(v, ["vereinbarung_id", "aufgabe_id"]),
      aufgabe_bezeichnung: aufgabeById.get(v.aufgabe_id)?.bezeichnung ?? v.aufgabe_id,
      ...waehle(v, ["ziel", "unterstuetzung", "termin"]),
      status: ausListe(v.status, ["offen", "erreicht", "beendet"], "offen"),
      ...waehle(v, ["gespraech_am", "sl_bestaetigt_am", "lk_bestaetigt_am", "von_beiden_bestaetigt", "ruecksprache_bis"]),
      inhalt_hash: gueltigerInhaltHash(v),
    }));

    const pRueckmeldungen = (rmByPerson.get(p.person_id) ?? [])
      .map((r) => ({
        ...waehle(r, ["rueckmeldung_id", "bezug_typ", "bezug_id", "text_inhalt"]),
        status: ausListe(
          r.status,
          ["offen", "im_svws_berichtigen", "im_werkzeug_berichtigt", "bestaetigt"],
          "offen",
        ),
        ...waehle(r, ["antwort_text", "erstellt_am", "erledigt_am"]),
      }))
      .sort((a, b) => b.erstellt_am.localeCompare(a.erstellt_am));

    personenAusschnitte.push({
      ...waehle(p, PERSON_KURZ),
      ...waehle(p, ["personalgruppe", "dienstherr", "status", "amt", "befristet_bis"]),
      oidc_bindung: oidcBindung,
      kopplungscodes: pCodes,
      kopfrechnung: blatt.kopfrechnung,
      unterricht: blatt.unterricht.map((u) =>
        waehle(u, [
          "lerngruppe_id",
          "bezeichnung",
          "jahrgang",
          "kursart",
          "fach_kuerzel",
          "fach_bezeichnung",
          "stufe",
          "wochenstunden_ch",
          "deputat_stunden_ch",
          "doppelbesetzung",
          "gilt_ab",
          "gilt_bis",
        ]),
      ),
      aufgaben: blatt.aufgaben,
      qualifikationen: pQuals,
      geschichte: blatt.geschichte.map((g) =>
        waehle(g, ["halbjahr", "art", "unterricht_ist_ch", "einsatz_je_fach", "aufgaben"]),
      ),
      wuensche: pWuensche,
      vereinbarungen: pVereinbarungen,
      rueckmeldungen: pRueckmeldungen,
    });
  }

  // Monotone Hin-Paketnummer atomar je Kanal vergeben
  const { paketNr, quittierteRueckNr, kanalId } = withImmediateTransaction(conn.sqlite, () => {
    const cur = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0]!;
    if (!cur.kanal_id) {
      throw new Fachfehler("Kanal-ID fehlt – bitte Portal-Schlüssel erneut koppeln.", 400);
    }
    const nextNr = cur.letzte_hin_nr + 1;
    conn.db
      .update(portal_verbindung)
      .set({
        letzte_hin_nr: nextNr,
        letzter_export_am: jetzt,
        aktualisiert_am: jetzt,
      })
      .where(eq(portal_verbindung.id, 1))
      .run();
    return { paketNr: nextNr, quittierteRueckNr: cur.letzte_rueck_nr, kanalId: cur.kanal_id };
  });

  const payload: PortalHinPaketV1 = {
    schema_version: "1.0",
    richtung: "hin",
    kanal_id: kanalId,
    paket_nr: paketNr,
    quittierte_ruecklauf_nr: quittierteRueckNr,
    erstellt_am: jetzt,
    stand: heute,
    schulnummer: einst?.schulnummer ?? "",
    schulname: einst?.schulname ?? "Muster-Schule",
    uebungsdaten_aktiv: uebungsdatenAktiv,
    selbstauskunft_aktiv: selbstauskunftAktiv,
    planstand: waehle(zielPlan, ["plan_id", "halbjahr", "art", "gilt_ab", "gilt_bis"]),
    kataloge: {
      faecher: katalogFaecher,
      aufgaben: katalogAufgaben,
      qualifikationen: katalogQualifikationen,
      lerngruppen: katalogLerngruppen,
    },
    personen: personenAusschnitte,
  };

  const umschlag = await verpackeHinPaket(payload, {
    senderSignPrivJwk: verb.kern_sign_jwk,
    empfaengerEncPubJwk: verb.portal_enc_pub_jwk,
  });

  withImmediateTransaction(conn.sqlite, () => {
    protokollierePaket(conn, params, {
      kanal_id: kanalId,
      richtung: "hin",
      paket_nr: paketNr,
      paket_sha256: umschlag.paket_sha256,
      personen_anzahl: personenAusschnitte.length,
      zeitpunkt: jetzt,
    });
  });

  return {
    umschlag,
    paket_nr: paketNr,
    personen_anzahl: personenAusschnitte.length,
    stand: heute,
  };
}

export interface PortalRueckImportErgebnis {
  ok: true;
  paket_nr: number;
  wuensche_gesetzt: number;
  wuensche_geloescht: number;
  wuensche_verfallen_bereinigt: number;
  qualifikationen_gesetzt: number;
  qualifikationen_geloescht: number;
  rueckmeldungen_neu: number;
  vereinbarungen_bestaetigt: number;
  oidc_kopplungen: number;
  warnungen: string[];
}

/** Kanal- und Replay-Schutz; `kanalZusatz` ergänzt den Fehlertext der Vorprüfung. */
function pruefeKanalUndReplay(
  paket: PortalRueckPaketV1,
  verb: Pick<VerbindungZeile, "kanal_id" | "letzte_rueck_nr">,
  kanalZusatz = "",
): void {
  if (paket.kanal_id !== verb.kanal_id) {
    throw new Fachfehler(
      `Kanal-ID des Rück-Pakets stimmt nicht mit der aktuellen Portal-Kopplung überein${kanalZusatz}.`,
      409,
      "PORTAL_KANAL_KONFLIKT",
    );
  }
  if (paket.paket_nr <= verb.letzte_rueck_nr) {
    throw new Fachfehler(
      `Replay-Schutz: Rück-Paket Nr. ${paket.paket_nr} wurde bereits verarbeitet (aktueller Stand: Nr. ${verb.letzte_rueck_nr}).`,
      409,
      "PORTAL_PAKET_REPLAY",
    );
  }
}

/**
 * Prüft, entschlüsselt und übernimmt ein Rück-Paket (Portal → Kern) atomar mit:
 * - Kanal-ID- und Replay-Schutz VOR der Backup-Erstellung (P1-3, P2-23)
 * - P0-1: Positivliste für Selbstauskunft-Qualifikationen (keine Pflichtnachweise/Lehrbefähigungen!)
 * - P1-2: Widerruf/Löschung von Wünschen & Selbstauskunft-Kenntnissen IMMER anwenden (auch bei Schalter „aus“)
 * - P1-5 & P2-24: OIDC-Bindung auf (provider_id, oidc_sub), idempotent & ohne stilles Überschreiben
 * - P1-7 & P1-9: Provenance-Speicherung (`herkunft_paket_nr`/`herkunft_sign_fingerabdruck`) und
 *   vollständige Metadaten-Einträge im `aenderungsprotokoll` (strikt ohne Klartext Klasse 2/3!)
 */
export async function uebernehmePortalRueckPaket(
  conn: FachwerkConnection,
  params: {
    umschlag: unknown;
    uebertragungsweg?: Uebertragungsweg;
    backupDir?: string;
    benutzer_kennung: string;
    heuteIso?: string;
  },
): Promise<PortalRueckImportErgebnis> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  if (!verb.portal_sign_pub_jwk || !verb.portal_enc_pub_jwk || !verb.kanal_id) {
    throw new Fachfehler("Das Portal ist nicht gekoppelt (öffentlicher Signaturschlüssel fehlt).", 400);
  }

  let entpackt: Awaited<ReturnType<typeof entpackeRueckPaket>>;
  try {
    entpackt = await entpackeRueckPaket(params.umschlag, {
      empfaengerEncPrivJwk: verb.kern_enc_jwk,
      senderSignPubJwk: verb.portal_sign_pub_jwk,
    });
  } catch (err) {
    throw new Fachfehler(
      err instanceof Error ? err.message : "Rück-Paket konnte nicht entschlüsselt oder verifiziert werden.",
      400,
      "PORTAL_PAKET_UNGUELTIG",
    );
  }

  const { umschlag, paket } = entpackt;
  const heute = params.heuteIso ?? lokalesDatumDe();
  const jetzt = new Date().toISOString();
  const signFp = verb.portal_sign_fingerabdruck ?? berechneJwkFingerabdruck(verb.portal_sign_pub_jwk);

  // P2-23: Billige Kanal- & Replay-Vorprüfung VOR dem VACUUM INTO-Backup!
  pruefeKanalUndReplay(paket, verb, " (veraltetes Schlüsselpaar oder fremdes Portal)");

  if (params.backupDir && conn.dbPath !== ":memory:") {
    const stamp = jetzt.replace(/[:.]/g, "-");
    createVerifiedBackup(conn.sqlite, path.join(params.backupDir, `vor-portal-rueck-${stamp}.sqlite`), {
      maxBackups: 15,
      prefix: "vor-portal-rueck-",
    });
  }

  return withImmediateTransaction(conn.sqlite, () => {
    const liveVerb = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0]!;
    pruefeKanalUndReplay(paket, liveVerb);

    const einst = conn.db.select().from(schule_einstellung).limit(1).all()[0];
    if (einst?.schulnummer && paket.schulnummer && einst.schulnummer !== paket.schulnummer) {
      throw new Fachfehler(
        `Schulnummer des Rück-Pakets (${paket.schulnummer}) passt nicht zur Schule im Kern (${einst.schulnummer}).`,
        400,
        "PORTAL_SCHULNUMMER_FALSCH",
      );
    }

    const selbstauskunftAktiv = Boolean(einst?.selbstauskunft_aktiv);
    const ids = (zeilen: Array<{ id: string }>) => new Set(zeilen.map((x) => x.id));
    const bekanntePersonen = ids(conn.db.select({ id: person.person_id }).from(person).all());
    const bekannteFaecher = ids(conn.db.select({ id: fach.fach_id }).from(fach).all());
    const bekannteAufgaben = ids(conn.db.select({ id: aufgabe.aufgabe_id }).from(aufgabe).all());
    const bekannteLgs = ids(conn.db.select({ id: lerngruppe.lerngruppe_id }).from(lerngruppe).all());
    const qualMap = new Map(
      conn.db
        .select({ id: qualifikation.qualifikation_id, art: qualifikation.art })
        .from(qualifikation)
        .all()
        .map((q) => [q.id, q]),
    );

    const warnungen: string[] = [];
    const zaehler = {
      wuensche_gesetzt: 0,
      wuensche_geloescht: 0,
      wuensche_verfallen_bereinigt: 0,
      qualifikationen_gesetzt: 0,
      qualifikationen_geloescht: 0,
      rueckmeldungen_neu: 0,
      vereinbarungen_bestaetigt: 0,
      oidc_kopplungen: 0,
    };
    const betroffenePersonen = new Set<string>();

    const logMeta = (tabelle: string, datensatzId: string, aktion: string, meta: Record<string, unknown>) => {
      protokolliere(conn, {
        zeitpunkt: jetzt,
        benutzer_kennung: `portal#${paket.paket_nr}`,
        tabelle,
        datensatz_id: datensatzId,
        aktion,
        neu: { ...meta, paket_nr: paket.paket_nr, sign_fp: signFp.slice(0, 16) },
      });
    };

    // 1. Wünsche (Schutzklasse 2):
    // P1-2: Widerruf/Löschung (`loeschen`) IMMER anwenden, unabhängig vom Schalter! Nur `setzen` erfordert `selbstauskunft_aktiv`.
    let wunschSetzenIgnoriert = 0;
    for (const m of paket.wunsch_mutationen) {
      if (!bekanntePersonen.has(m.person_id)) {
        warnungen.push("Unbekannte Person in Wunsch-Mutation übersprungen.");
        continue;
      }
      betroffenePersonen.add(m.person_id);
      if (m.aktion === "loeschen") {
        const del = conn.db
          .delete(wunsch)
          .where(and(eq(wunsch.wunsch_id, m.wunsch_id), eq(wunsch.person_id, m.person_id)))
          .run();
        if (del.changes > 0) {
          zaehler.wuensche_geloescht += 1;
          logMeta("wunsch", m.wunsch_id, "wunsch_widerrufen", { person_id: m.person_id });
        }
        continue;
      }

      if (!selbstauskunftAktiv) {
        wunschSetzenIgnoriert += 1;
        continue;
      }

      const d = m.daten;
      const ziele: Array<[string, string | null, { has(id: string): boolean }]> = [
        ["Fach", d.fach_id, bekannteFaecher],
        ["Aufgabe", d.aufgabe_id, bekannteAufgaben],
        ["Lerngruppe", d.lerngruppe_id, bekannteLgs],
        ["Qualifikation", d.qualifikation_id, qualMap],
      ];
      const fehlend = ziele.find(([, id, bekannt]) => id && !bekannt.has(id));
      if (fehlend) {
        warnungen.push(`Wunsch übersprungen: ${fehlend[0]} nicht gefunden.`);
        continue;
      }
      const maxVerfall = addMonthsIso(d.erfasst_am, 24);
      const effektiverVerfall = d.verfaellt_am > maxVerfall ? maxVerfall : d.verfaellt_am;
      if (effektiverVerfall < heute) {
        continue;
      }

      const ex = conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, m.wunsch_id)).all()[0];
      if (ex && ex.person_id !== m.person_id) {
        warnungen.push("Wunsch-ID-Konflikt mit anderer Person abgelehnt.");
        continue;
      }

      const row = {
        wunsch_id: m.wunsch_id,
        person_id: m.person_id,
        ...waehle(d, ["fach_id", "aufgabe_id", "lerngruppe_id", "qualifikation_id", "richtung"]),
        stufe: d.stufe ?? null,
        jahrgang: d.jahrgang ?? null,
        stunden_von_ch: d.stunden_von_ch ?? null,
        stunden_bis_ch: d.stunden_bis_ch ?? null,
        ab_halbjahr: d.ab_halbjahr ?? null,
        text_inhalt: d.text_inhalt?.trim() || null,
        erfasst_am: d.erfasst_am,
        verfaellt_am: effektiverVerfall,
        sichtbar_fuer: d.sichtbar_fuer,
        herkunft_paket_nr: paket.paket_nr,
        herkunft_sign_fingerabdruck: signFp,
        erfasst_quelle: "Selbstauskunft",
        stand: heute,
      };

      if (ex) {
        conn.db.update(wunsch).set(row).where(eq(wunsch.wunsch_id, m.wunsch_id)).run();
      } else {
        conn.db.insert(wunsch).values(row).run();
      }
      zaehler.wuensche_gesetzt += 1;
      logMeta("wunsch", m.wunsch_id, ex ? "wunsch_aktualisiert" : "wunsch_erfasst", {
        person_id: m.person_id,
        sichtbar_fuer: d.sichtbar_fuer,
      });
    }
    if (wunschSetzenIgnoriert > 0) {
      warnungen.push(
        `${wunschSetzenIgnoriert} neue Wunsch-Einträge ignoriert, da der Schalter „Selbstauskunft“ im Kern ausgeschaltet ist (Widerrufe wurden weiterhin ausgeführt).`,
      );
    }

    // Automatischer Verfall abgelaufener Wünsche (physische Löschung mit secure_delete = ON)
    zaehler.wuensche_verfallen_bereinigt = conn.db
      .delete(wunsch)
      .where(lt(wunsch.verfaellt_am, heute))
      .run().changes;

    // 2. Selbst gemeldete Kenntnisse (Schutzklasse 2):
    // P1-2: Löschen IMMER erlaubt (nur eigene Selbstauskunft); P0-1: Setzen strikt nur auf Positivliste!
    let qualSetzenIgnoriert = 0;
    for (const m of paket.qualifikation_mutationen) {
      if (!bekanntePersonen.has(m.person_id)) continue;
      betroffenePersonen.add(m.person_id);
      if (m.aktion === "loeschen") {
        const del = conn.db
          .delete(person_qualifikation)
          .where(
            and(
              eq(person_qualifikation.id, m.id),
              eq(person_qualifikation.person_id, m.person_id),
              eq(person_qualifikation.erfasst_quelle, "Selbstauskunft"),
            ),
          )
          .run();
        if (del.changes > 0) {
          zaehler.qualifikationen_geloescht += 1;
          logMeta("person_qualifikation", m.id, "selbstauskunft_kenntnis_geloescht", { person_id: m.person_id });
        }
        continue;
      }

      if (!selbstauskunftAktiv) {
        qualSetzenIgnoriert += 1;
        continue;
      }

      const qMeta = qualMap.get(m.daten.qualifikation_id);
      if (!qMeta) {
        warnungen.push("Selbst gemeldete Kenntnis übersprungen: Qualifikation nicht im Katalog.");
        continue;
      }
      // P0-1: Pflichtnachweise & Lehrbefähigungen dürfen NIEMALS per Selbstauskunft angelegt werden!
      if (!istSelbstauskunftQualifikationArt(qMeta.art)) {
        warnungen.push(
          `Selbstauskunft abgelehnt: Qualifikationsart „${qMeta.art}“ erfordert einen formalen Nachweis und ist für Selbstauskunft gesperrt.`,
        );
        continue;
      }

      const ex = conn.db
        .select()
        .from(person_qualifikation)
        .where(eq(person_qualifikation.id, m.id))
        .all()[0];
      if (ex && (ex.person_id !== m.person_id || ex.erfasst_quelle !== "Selbstauskunft")) {
        warnungen.push("Formale Qualifikation darf durch Selbstauskunft nicht überschrieben werden.");
        continue;
      }
      const felder = {
        ...waehle(m.daten, ["qualifikation_id", "sichtbar_fuer"]),
        erworben_am: m.daten.erworben_am ?? null,
        gueltig_bis: m.daten.gueltig_bis ?? null,
        stand: heute,
      };
      if (ex) {
        conn.db.update(person_qualifikation).set(felder).where(eq(person_qualifikation.id, m.id)).run();
      } else {
        conn.db
          .insert(person_qualifikation)
          .values({
            ...felder,
            id: m.id,
            person_id: m.person_id,
            nachweis: "Selbstauskunft",
            erfasst_quelle: "Selbstauskunft",
          })
          .run();
      }
      zaehler.qualifikationen_gesetzt += 1;
      logMeta("person_qualifikation", m.id, "selbstauskunft_kenntnis_erfasst", {
        person_id: m.person_id,
        sichtbar_fuer: m.daten.sichtbar_fuer,
      });
    }
    if (qualSetzenIgnoriert > 0) {
      warnungen.push(
        `${qualSetzenIgnoriert} neue Kenntnis-Einträge ignoriert, da „Selbstauskunft“ ausgeschaltet ist (Löschungen wurden weiterhin ausgeführt).`,
      );
    }

    // 3. Rückmeldungen („Unstimmigkeit melden“, 4-Stationen-Ablauf, Schutzklasse 1)
    for (const r of paket.rueckmeldungen) {
      if (!bekanntePersonen.has(r.person_id)) continue;
      betroffenePersonen.add(r.person_id);
      const ex = conn.db
        .select({ id: rueckmeldung.rueckmeldung_id, person_id: rueckmeldung.person_id })
        .from(rueckmeldung)
        .where(eq(rueckmeldung.rueckmeldung_id, r.rueckmeldung_id))
        .all()[0];
      if (ex) {
        // P2-25: Kollision mit fremder Person ausdrücklich melden statt still zu ignorieren!
        if (ex.person_id !== r.person_id) {
          warnungen.push("RUECKMELDUNG_ID_KONFLIKT: Rückmeldungs-ID gehört bereits zu einer anderen Person.");
        }
        continue;
      }
      conn.db
        .insert(rueckmeldung)
        .values({
          ...waehle(r, ["rueckmeldung_id", "person_id", "bezug_typ", "bezug_id", "erstellt_am"]),
          text_inhalt: r.text_inhalt.trim(),
          status: "offen",
        })
        .run();
      zaehler.rueckmeldungen_neu += 1;
      logMeta("rueckmeldung", r.rueckmeldung_id, "rueckmeldung_eingegangen", {
        person_id: r.person_id,
        bezug_typ: r.bezug_typ,
      });
    }

    // 4. Vereinbarungs-Bestätigungen (Klasse 3: streng gegen aktuellen inhalt_hash prüfen!)
    for (const b of paket.vereinbarung_bestaetigungen) {
      const v = conn.db
        .select()
        .from(vereinbarung)
        .where(eq(vereinbarung.vereinbarung_id, b.vereinbarung_id))
        .all()[0];
      if (!v || v.person_id !== b.person_id) {
        warnungen.push("Vereinbarungs-Bestätigung übersprungen: Datensatz nicht gefunden oder falsche Person.");
        continue;
      }
      betroffenePersonen.add(b.person_id);
      if (gueltigerInhaltHash(v) !== b.inhalt_hash) {
        warnungen.push(
          "VEREINBARUNG_GEAENDERT_NEU_BESTAETIGEN: Eine Vereinbarung wurde nach dem letzten Portal-Abgleich im Kern geändert und benötigt nach erneutem Abgleich eine frische Bestätigung.",
        );
        continue;
      }
      // Idempotenz: falls bereits bestätigt, keinen doppelten Audit-Eintrag
      if (v.lk_bestaetigt_am && v.von_beiden_bestaetigt) {
        continue;
      }
      conn.db
        .update(vereinbarung)
        .set({
          lk_bestaetigt_am: b.bestaetigt_am,
          von_beiden_bestaetigt: Boolean(v.sl_bestaetigt_am),
          herkunft_paket_nr: paket.paket_nr,
          herkunft_sign_fingerabdruck: signFp,
          stand: heute,
        })
        .where(eq(vereinbarung.vereinbarung_id, v.vereinbarung_id))
        .run();
      zaehler.vereinbarungen_bestaetigt += 1;
      logMeta("vereinbarung", v.vereinbarung_id, "vereinbarung_durch_lehrkraft_bestaetigt", {
        person_id: b.person_id,
        von_beiden_bestaetigt: Boolean(v.sl_bestaetigt_am),
      });
    }

    // 5. OIDC-Erstkopplungen (über geprüften Einmal-Kopplungscode & Paar (provider_id, oidc_sub)!)
    for (const k of paket.oidc_kopplungen) {
      if (!bekanntePersonen.has(k.person_id)) continue;

      // P2-24: Idempotenz bei wiederholter Zustellung derselben bereits gebundenen Kopplung erkennen
      const exExt = conn.db
        .select()
        .from(person_extern)
        .where(oidcZuordnung(k.person_id))
        .all()[0];
      if (exExt && exExt.extern_id === k.provider_id && exExt.oidc_sub === k.oidc_sub) {
        continue;
      }
      // P1-7(b): Bestehende andere OIDC-Bindung darf nicht still überschrieben werden!
      if (exExt && exExt.oidc_sub) {
        warnungen.push("OIDC-Kopplung abgelehnt: Person ist bereits an ein anderes OIDC-Konto gebunden.");
        continue;
      }

      const codeRow = conn.db
        .select()
        .from(portal_kopplungscode)
        .where(
          and(
            eq(portal_kopplungscode.code_id, k.code_id),
            eq(portal_kopplungscode.code_hash, k.code_hash),
            eq(portal_kopplungscode.person_id, k.person_id),
          ),
        )
        .all()[0];
      if (!codeRow || codeRow.eingeloest_am || codeRow.gueltig_bis < heute) {
        warnungen.push("OIDC-Kopplung abgelehnt: Kopplungscode ungültig, abgelaufen oder bereits eingelöst.");
        continue;
      }

      // P1-5: Kollision auf dem Paar (provider_id, oidc_sub) prüfen!
      const fremdSub = conn.db
        .select()
        .from(person_extern)
        .where(
          and(
            eq(person_extern.quelle, "OIDC"),
            eq(person_extern.extern_id, k.provider_id),
            eq(person_extern.oidc_sub, k.oidc_sub),
          ),
        )
        .all()
        .find((r) => r.person_id !== k.person_id);
      if (fremdSub) {
        warnungen.push("OIDC-Kopplung abgelehnt: Dieses OIDC-Konto ist bereits einer anderen Person zugeordnet.");
        continue;
      }

      betroffenePersonen.add(k.person_id);
      conn.db
        .update(portal_kopplungscode)
        .set({ eingeloest_am: k.gekoppelt_am })
        .where(eq(portal_kopplungscode.code_id, codeRow.code_id))
        .run();

      conn.db
        .insert(person_extern)
        .values({
          person_id: k.person_id,
          quelle: "OIDC",
          extern_id: k.provider_id,
          oidc_sub: k.oidc_sub,
        })
        .run();
      zaehler.oidc_kopplungen += 1;
      logMeta("person_extern", k.person_id, "oidc_kopplung_eingeloest", {
        provider_id: k.provider_id,
        sub_hash: kurzHash(k.oidc_sub),
        code_id: k.code_id,
      });
    }

    conn.db
      .update(portal_verbindung)
      .set({
        letzte_rueck_nr: paket.paket_nr,
        letzter_import_am: jetzt,
        aktualisiert_am: jetzt,
      })
      .where(eq(portal_verbindung.id, 1))
      .run();

    protokollierePaket(conn, params, {
      kanal_id: paket.kanal_id,
      richtung: "rueck",
      paket_nr: paket.paket_nr,
      paket_sha256: umschlag.paket_sha256,
      personen_anzahl: betroffenePersonen.size,
      zeitpunkt: jetzt,
    });

    return { ok: true as const, paket_nr: paket.paket_nr, ...zaehler, warnungen };
  });
}

// ---------------------------------------------------------------------------
// Vereinbarungen (Schutzklasse 3 – Schulleitungsseite im Kern)
// ---------------------------------------------------------------------------

export interface VereinbarungDetailRec extends Omit<typeof vereinbarung.$inferSelect, "erfasst_quelle" | "stand"> {
  aufgabe_bezeichnung: string;
}

export function listeVereinbarungenFuerPerson(
  conn: FachwerkConnection,
  personId: string,
): VereinbarungDetailRec[] {
  const aufgaben = new Map(
    conn.db.select({ id: aufgabe.aufgabe_id, bez: aufgabe.bezeichnung }).from(aufgabe).all().map((a) => [a.id, a.bez]),
  );
  return conn.db
    .select()
    .from(vereinbarung)
    .where(eq(vereinbarung.person_id, personId))
    .all()
    .map((v) => ({
      ...waehle(v, ["vereinbarung_id", "person_id", "aufgabe_id"]),
      aufgabe_bezeichnung: aufgaben.get(v.aufgabe_id) ?? v.aufgabe_id,
      ...waehle(v, ["ziel", "unterstuetzung", "termin", "status", "gespraech_am"]),
      ...waehle(v, ["sl_bestaetigt_am", "lk_bestaetigt_am", "von_beiden_bestaetigt", "ruecksprache_bis", "inhalt_hash"]),
      ...waehle(v, ["herkunft_paket_nr", "herkunft_sign_fingerabdruck", "version"]),
    }))
    .sort((a, b) => b.gespraech_am.localeCompare(a.gespraech_am));
}

/**
 * Legt eine Vereinbarung (Klasse 3) an oder bearbeitet sie seitens der Schulleitung.
 * - Die Schulleitung kann `lk_bestaetigt_am` / `von_beiden_bestaetigt` NIEMALS einseitig setzen.
 * - Jede inhaltliche Änderung setzt eine bestehende Lehrkraft-Bestätigung automatisch zurück.
 * - Das Änderungsprotokoll speichert KEINEN Klartext von `ziel` oder `unterstuetzung`.
 */
export function speichereVereinbarung(
  conn: FachwerkConnection,
  params: {
    vereinbarung_id?: string;
    person_id: string;
    aufgabe_id: string;
    ziel: string;
    unterstuetzung: string;
    termin: string | null;
    status: "offen" | "erreicht" | "beendet";
    gespraech_am: string;
    ruecksprache_bis: string | null;
    expected_version?: number;
    benutzer_kennung: string;
  },
): { vereinbarung_id: string; version: number; bestaetigung_zurueckgesetzt: boolean } {
  const ziel = params.ziel.trim();
  const unterstuetzung = params.unterstuetzung.trim();
  if (!ziel || ziel.length > 1000) {
    throw new Fachfehler("Ziel der Vereinbarung muss zwischen 1 und 1000 Zeichen lang sein.", 400);
  }
  if (!unterstuetzung || unterstuetzung.length > 120) {
    throw new Fachfehler("Unterstützung muss angegeben werden.", 400);
  }
  if (!istGueltigesIsoDatum(params.gespraech_am)) {
    throw new Fachfehler(`Ungültiges Gesprächsdatum: ${params.gespraech_am}`, 400);
  }
  if (params.termin !== null && !istGueltigesIsoDatum(params.termin)) {
    throw new Fachfehler(`Ungültiger Termin: ${params.termin}`, 400);
  }
  if (params.ruecksprache_bis !== null && !istGueltigesIsoDatum(params.ruecksprache_bis)) {
    throw new Fachfehler(`Ungültiges Rücksprache-Datum: ${params.ruecksprache_bis}`, 400);
  }

  const inhalt = {
    ...waehle(params, ["person_id", "aufgabe_id", "termin", "status", "gespraech_am", "ruecksprache_bis"]),
    ziel,
    unterstuetzung,
  };

  return schreibe(conn, params.benutzer_kennung, ({ jetzt, stand, protokoll }) => {
    const p = conn.db.select().from(person).where(eq(person.person_id, params.person_id)).all()[0];
    if (!p || p.ist_platzhalter) throw nichtGefunden("Person", params.person_id);
    const a = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, params.aufgabe_id)).all()[0];
    if (!a) throw nichtGefunden("Aufgabe", params.aufgabe_id);

    const newHash = berechneVereinbarungInhaltHash(inhalt);

    if (params.vereinbarung_id) {
      const alt = conn.db
        .select()
        .from(vereinbarung)
        .where(eq(vereinbarung.vereinbarung_id, params.vereinbarung_id))
        .all()[0];
      if (!alt) throw nichtGefunden("Vereinbarung", params.vereinbarung_id);
      if (alt.person_id !== params.person_id) {
        throw new Fachfehler("Die Person einer bestehenden Vereinbarung kann nicht gewechselt werden.", 400);
      }
      if (params.expected_version !== undefined && alt.version !== params.expected_version) {
        throw new Fachfehler(
          "Die Vereinbarung wurde zwischenzeitlich bearbeitet. Bitte neu laden.",
          409,
          "VERSION_KONFLIKT",
        );
      }

      const geaendert = alt.inhalt_hash !== newHash;
      const nextBeide = geaendert ? false : Boolean(alt.von_beiden_bestaetigt);
      const nextVersion = alt.version + 1;

      conn.db
        .update(vereinbarung)
        .set({
          ...inhalt,
          sl_bestaetigt_am: jetzt,
          lk_bestaetigt_am: geaendert ? null : alt.lk_bestaetigt_am,
          von_beiden_bestaetigt: nextBeide,
          herkunft_paket_nr: geaendert ? null : alt.herkunft_paket_nr,
          herkunft_sign_fingerabdruck: geaendert ? null : alt.herkunft_sign_fingerabdruck,
          inhalt_hash: newHash,
          version: nextVersion,
          stand,
        })
        .where(eq(vereinbarung.vereinbarung_id, alt.vereinbarung_id))
        .run();

      protokoll(
        "vereinbarung",
        alt.vereinbarung_id,
        "vereinbarung_aktualisiert",
        waehle(alt, ["status", "von_beiden_bestaetigt"]),
        { status: params.status, von_beiden_bestaetigt: nextBeide },
      );

      return {
        vereinbarung_id: alt.vereinbarung_id,
        version: nextVersion,
        bestaetigung_zurueckgesetzt: geaendert && Boolean(alt.lk_bestaetigt_am),
      };
    }

    const vid = newId("VER");
    conn.db
      .insert(vereinbarung)
      .values({
        ...inhalt,
        vereinbarung_id: vid,
        sl_bestaetigt_am: jetzt,
        lk_bestaetigt_am: null,
        von_beiden_bestaetigt: false,
        inhalt_hash: newHash,
        version: 1,
        erfasst_quelle: "Gespräch",
        stand,
      })
      .run();

    const neu = { status: params.status, von_beiden_bestaetigt: false };
    protokoll("vereinbarung", vid, "vereinbarung_angelegt", null, neu);

    return { vereinbarung_id: vid, version: 1, bestaetigung_zurueckgesetzt: false };
  });
}

export function loescheVereinbarung(
  conn: FachwerkConnection,
  params: { vereinbarung_id: string; benutzer_kennung: string },
): { ok: boolean } {
  return schreibe(conn, params.benutzer_kennung, ({ protokoll }) => {
    const zeile = eq(vereinbarung.vereinbarung_id, params.vereinbarung_id);
    const alt = conn.db.select({ status: vereinbarung.status }).from(vereinbarung).where(zeile).all()[0];
    if (!alt) throw nichtGefunden("Vereinbarung", params.vereinbarung_id);
    conn.db.delete(vereinbarung).where(zeile).run();
    protokoll("vereinbarung", params.vereinbarung_id, "vereinbarung_geloescht", { status: alt.status }, null);
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Rückmeldungen („Unstimmigkeit melden“, 4-Stationen-Ablauf, Schutzklasse 1)
// ---------------------------------------------------------------------------

type RueckmeldungRow = typeof rueckmeldung.$inferSelect;

export interface RueckmeldungDetailRec extends RueckmeldungRow, Omit<PersonKurz, "person_id"> {}

export function listeRueckmeldungen(
  conn: FachwerkConnection,
  filter?: { person_id?: string; nur_offen?: boolean },
): RueckmeldungDetailRec[] {
  const personen = new Map(conn.db.select().from(person).all().map((p) => [p.person_id, p]));

  return conn.db
    .select()
    .from(rueckmeldung)
    .all()
    .filter((r) => !filter?.person_id || r.person_id === filter.person_id)
    .filter((r) => !filter?.nur_offen || r.status === "offen")
    .map((r) => {
      const p = personen.get(r.person_id);
      return {
        ...waehle(r, ["rueckmeldung_id", "person_id"]),
        kuerzel: p?.kuerzel ?? r.person_id,
        name: p?.name ?? r.person_id,
        vorname: p?.vorname ?? "",
        ...waehle(r, ["bezug_typ", "bezug_id", "text_inhalt", "status"]),
        ...waehle(r, ["antwort_text", "erstellt_am", "erledigt_am"]),
      };
    })
    .sort((a, b) => {
      if (a.status === "offen" && b.status !== "offen") return -1;
      if (a.status !== "offen" && b.status === "offen") return 1;
      return b.erstellt_am.localeCompare(a.erstellt_am);
    });
}

/**
 * Station 3 des 4-Stationen-Ablaufs: Schulleitung beantwortet eine Rückmeldung aus dem Portal.
 * - Bei Status `im_svws_berichtigen` wird automatisch ein Eintrag für das Sekretariat angelegt.
 * - P2-34: Existenzprüfung für `plan_id` (400 statt FK-500); Wechsel weg von `im_svws_berichtigen`
 *   schließt den zugehörigen Sekretariatseintrag sauber.
 */
export function beantworteRueckmeldung(
  conn: FachwerkConnection,
  params: {
    rueckmeldung_id: string;
    status: "im_svws_berichtigen" | "im_werkzeug_berichtigt" | "bestaetigt";
    antwort_text: string;
    plan_id?: string | null;
    benutzer_kennung: string;
  },
): { ok: boolean; svws_berichtigung_id: string | null } {
  const antwort = params.antwort_text.trim();
  if (!antwort || antwort.length > 600) {
    throw new Fachfehler("Bitte eine kurze Antwort (1 bis 600 Zeichen) eintragen.", 400);
  }
  return schreibe(conn, params.benutzer_kennung, ({ jetzt, protokoll }) => {
    const rmZeile = eq(rueckmeldung.rueckmeldung_id, params.rueckmeldung_id);
    const rm = conn.db.select().from(rueckmeldung).where(rmZeile).all()[0];
    if (!rm) throw nichtGefunden("Rückmeldung", params.rueckmeldung_id);

    if (params.plan_id) ladePlan(conn, params.plan_id, 400);

    const p = conn.db.select().from(person).where(eq(person.person_id, rm.person_id)).all()[0];

    // N-5: Bei `im_svws_berichtigen` ist Station 4 (Sekretariat) noch offen -> `erledigt_am` erst beim Abhaken setzen!
    conn.db
      .update(rueckmeldung)
      .set({
        status: params.status,
        antwort_text: antwort,
        erledigt_am: params.status === "im_svws_berichtigen" ? null : jetzt,
      })
      .where(rmZeile)
      .run();

    // N-5: Einheitliches Präfix `RUECKMELDUNG::<id>` (Abwärtskompatibilität für Alt-Einträge mit `RM_<id>`)
    const schluessel = `RUECKMELDUNG::${rm.rueckmeldung_id}`;
    const findeBerichtigung = (s: string) =>
      conn.db.select().from(svws_berichtigung).where(eq(svws_berichtigung.schluessel, s)).all()[0];
    const existingBer = findeBerichtigung(schluessel) ?? findeBerichtigung(`RM_${rm.rueckmeldung_id}`);

    let berId: string | null = null;
    if (params.status === "im_svws_berichtigen") {
      const zielPlanId =
        params.plan_id ??
        conn.db
          .select({ id: planstand.plan_id, art: planstand.art, hj: planstand.halbjahr })
          .from(planstand)
          .all()
          .filter((x) => x.art === "gültig")
          .sort((a, b) => b.hj.localeCompare(a.hj))[0]?.id ??
        null;

      const berText = `Rückmeldung ${p?.kuerzel ?? rm.person_id} (${rm.bezug_typ}): ${antwort}`;
      if (existingBer) {
        conn.db
          .update(svws_berichtigung)
          .set({ status: "offen", text_inhalt: berText, erledigt_am: null, erledigt_von: null })
          .where(eq(svws_berichtigung.berichtigung_id, existingBer.berichtigung_id))
          .run();
        berId = existingBer.berichtigung_id;
      } else {
        berId = newId("BER");
        conn.db
          .insert(svws_berichtigung)
          .values({
            berichtigung_id: berId,
            plan_id: zielPlanId,
            schluessel,
            code: "RUECKMELDUNG_KOLLEGIUM",
            text_inhalt: berText,
            bezug: p?.kuerzel ?? rm.bezug_id,
            quelle: "Rueckmeldung",
            status: "offen",
            erstellt_am: jetzt,
          })
          .run();
      }
    } else if (existingBer && existingBer.status === "offen") {
      // P2-34: Bei Statuswechsel weg von `im_svws_berichtigen` den offenen Sekretariatseintrag schließen
      conn.db
        .update(svws_berichtigung)
        .set({
          status: "erledigt",
          erledigt_am: jetzt,
          erledigt_von: params.benutzer_kennung,
          notiz: `Rückmeldung durch Schulleitung auf „${params.status}“ umgestellt`,
        })
        .where(eq(svws_berichtigung.berichtigung_id, existingBer.berichtigung_id))
        .run();
    }

    protokoll(
      "rueckmeldung",
      rm.rueckmeldung_id,
      "rueckmeldung_beantwortet",
      { status: rm.status },
      { status: params.status, svws_berichtigung_id: berId },
    );

    return { ok: true, svws_berichtigung_id: berId };
  });
}
