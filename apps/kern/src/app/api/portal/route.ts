import { NextResponse } from "next/server";
import type { JWK } from "jose";
import { z } from "zod";
import {
  berechneJwkFingerabdruck,
  extrahiereOeffentlichenJwk,
  formatiereFingerabdruckKurz,
  pruefeOeffentlicheSchluessel,
  PublicKeyBundleSchema,
} from "@fachwerk/portal-paket";
import {
  entferneOidcKopplung,
  erzeugeKopplungscode,
  erzeugePortalHinPaket,
  Fachfehler,
  ladeOderInitialisierePortalVerbindung,
  ladePortalStatus,
  speicherePortalKonfiguration,
  uebernehmePortalRueckPaket,
  validierePortalUrl,
} from "@fachwerk/fach";
import { leseRoute, schreibRoute, type SchreibKontext } from "@/lib/api-route";
import { getBackupDir } from "@/lib/db";
import { fehlerAntwort, leseStrom } from "@/lib/http";

export const dynamic = "force-dynamic";

const jwkSchema = z.record(z.unknown());

const postSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("public_keys_vorschau"),
    portal_url: z.string().min(1).max(300),
  }),
  z.object({
    aktion: z.literal("konfig_speichern"),
    portal_url: z.string().max(300).nullable().optional(),
    sync_token: z.string().max(256).nullable().optional(),
    portal_sign_pub_jwk: jwkSchema.nullable().optional(),
    portal_enc_pub_jwk: jwkSchema.nullable().optional(),
    public_keys_abrufen: z.boolean().optional(),
    erwarteter_sign_fingerabdruck: z.string().max(128).nullable().optional(),
    erwarteter_enc_fingerabdruck: z.string().max(128).nullable().optional(),
    schluessel_rotation_bestaetigt: z.boolean().optional(),
  }),
  z.object({
    aktion: z.literal("kopplungscode_erzeugen"),
    person_id: z.string().min(1).max(120),
    gueltig_tage: z.number().int().min(1).max(90).optional(),
    erwartete_kennung: z.string().trim().max(120).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("oidc_entkoppeln"),
    person_id: z.string().min(1).max(120),
  }),
  z.object({
    aktion: z.literal("hin_paket_exportieren"),
    plan_id: z.string().min(1).max(80).optional(),
  }),
  z.object({
    aktion: z.literal("rueck_paket_importieren"),
    umschlag: z.unknown(),
  }),
  z.object({
    aktion: z.literal("sync_mit_portal"),
    plan_id: z.string().min(1).max(80).optional(),
  }),
]);

/** P1-8 & P2-4 & P2-16: Sicheres Outbound-Fetch mit URL-Prüfung, Redirect-Verbot, Timeout und Streaming-Limit. */
async function fetchJsonMitLimit(
  rawUrl: string,
  options: { init?: RequestInit; timeoutMs?: number; maxBytes: number },
): Promise<{ ok: boolean; status: number; json: unknown | null }> {
  const safeUrl = validierePortalUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 10_000);
  try {
    const res = await fetch(safeUrl, {
      ...options.init,
      redirect: "error",
      signal: controller.signal,
      cache: "no-store",
    });

    const cl = Number(res.headers.get("content-length") ?? "0");
    if (Number.isFinite(cl) && cl > options.maxBytes) {
      throw new Fachfehler(`Antwort des Portals überschreitet das Limit von ${options.maxBytes} Bytes.`, 502);
    }

    if (!res.body) {
      return { ok: res.ok, status: res.status, json: null };
    }
    const out = await leseStrom(res.body, options.maxBytes);
    if (!out) {
      throw new Fachfehler(`Antwort des Portals überschreitet das Limit von ${options.maxBytes} Bytes.`, 502);
    }
    let parsedJson: unknown = null;
    try {
      parsedJson = JSON.parse(new TextDecoder().decode(out));
    } catch {
      parsedJson = null;
    }
    return { ok: res.ok, status: res.status, json: parsedJson };
  } finally {
    clearTimeout(timer);
  }
}

/** Ruft das öffentliche Schlüsselbündel des Portals ab; Fehlschläge kommen als fertige 502-Antwort zurück. */
async function holePortalSchluessel(portalUrl: string): Promise<{ sign: JWK; enc: JWK } | NextResponse> {
  const res = await fetchJsonMitLimit(`${portalUrl}/api/public-keys`, { maxBytes: 64 * 1024 });
  if (!res.ok) {
    return fehlerAntwort(
      `Öffentliche Schlüssel konnten vom Portal nicht abgerufen werden (HTTP ${res.status}).`,
      502,
    );
  }
  const buendel = PublicKeyBundleSchema.safeParse(res.json);
  if (!buendel.success) return fehlerAntwort("Das Portal hat kein gültiges Schlüsselbündel geliefert.", 502);
  return { sign: buendel.data.sign_pub_jwk as JWK, enc: buendel.data.enc_pub_jwk as JWK };
}

type PortalKontext = SchreibKontext<z.infer<typeof postSchema>>;

/** P1-8, Schritt 1: Öffentliche Portal-Schlüssel und Fingerabdrücke nur zur Vorschau abrufen (noch NICHT speichern!). */
async function schluesselVorschau(portalUrl: string) {
  const cleanUrl = validierePortalUrl(portalUrl);
  const schluessel = await holePortalSchluessel(cleanUrl);
  if (schluessel instanceof NextResponse) return schluessel;
  const signPub = extrahiereOeffentlichenJwk(schluessel.sign);
  const encPub = extrahiereOeffentlichenJwk(schluessel.enc);
  await pruefeOeffentlicheSchluessel(signPub, encPub);
  const signFp = berechneJwkFingerabdruck(signPub);
  const encFp = berechneJwkFingerabdruck(encPub);
  return {
    vorschau: {
      portal_url: cleanUrl,
      sign_pub_jwk: signPub,
      enc_pub_jwk: encPub,
      sign_fingerabdruck: signFp,
      enc_fingerabdruck: encFp,
      sign_fingerabdruck_kurz: formatiereFingerabdruckKurz(signFp),
      enc_fingerabdruck_kurz: formatiereFingerabdruckKurz(encFp),
    },
  };
}

/** 1-Klick-HTTPS-Abgleich: (1) ggf. offene Rückläufe abholen & einspielen, (2) frisches Hin-Paket senden (inkl. Quittung!) */
async function gleicheMitPortalAb({ conn, benutzer }: PortalKontext, planId: string | undefined) {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  if (!verb.portal_url || !verb.portal_sign_pub_jwk || !verb.portal_enc_pub_jwk) {
    return fehlerAntwort("Für den direkten Abgleich müssen Portal-URL und öffentliche Portal-Schlüssel hinterlegt sein.");
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (verb.sync_token) {
    headers.Authorization = `Bearer ${verb.sync_token}`;
  }
  const sende = (weg: "rueck" | "hin", body: object, maxBytes: number) =>
    fetchJsonMitLimit(`${verb.portal_url}/api/sync/${weg}`, {
      init: { method: "POST", headers, body: JSON.stringify(body) },
      maxBytes,
    });
  const portalFehler = (vorgang: string, res: { status: number; json: unknown }) => {
    const { error } = (res.json ?? {}) as { error?: string };
    return fehlerAntwort(`${vorgang} fehlgeschlagen (HTTP ${res.status}): ${error ?? "Fehler"}`, 502);
  };

  // Schritt 1: Offene Rückläufe vom Portal abholen (sofern Portal bereits Daten hat)
  const pullRes = await sende("rueck", {}, 10 * 1024 * 1024);
  if (!pullRes.ok && pullRes.status !== 409) return portalFehler("Rücklauf-Abruf vom Portal", pullRes);
  const rueck = ((pullRes.ok && pullRes.json) || {}) as {
    ok?: boolean;
    leer?: boolean;
    umschlag?: unknown;
    quarantaene_anzahl?: number;
    weitere_offen?: boolean;
  };
  const importErgebnis =
    rueck.ok && !rueck.leer && rueck.umschlag
      ? await uebernehmePortalRueckPaket(conn, {
          umschlag: rueck.umschlag,
          uebertragungsweg: "https_sync",
          backupDir: getBackupDir(),
          benutzer_kennung: benutzer,
        })
      : null;

  // Schritt 2: Frisches Hin-Paket (inkl. Quittung für gerade abgeholten Rücklauf!) ans Portal senden
  const hin = await erzeugePortalHinPaket(conn, {
    plan_id: planId,
    uebertragungsweg: "https_sync",
    benutzer_kennung: benutzer,
  });
  const pushRes = await sende("hin", { umschlag: hin.umschlag }, 256 * 1024);
  if (!pushRes.ok) return portalFehler("Übertragung ans Portal", pushRes);

  return {
    hin_paket_nr: hin.paket_nr,
    personen_anzahl: hin.personen_anzahl,
    import_ergebnis: importErgebnis,
    portal_quarantaene_anzahl: rueck.quarantaene_anzahl ?? 0,
    portal_weitere_offen: Boolean(rueck.weitere_offen),
    status: await ladePortalStatus(conn),
  };
}

export const GET = leseRoute({ fehler: "Portal-Status konnte nicht geladen werden." }, async ({ conn }) => ({
  status: await ladePortalStatus(conn),
}));

export const POST = schreibRoute(
  {
    // Rück-Pakete können mehrere MiB groß sein (max. 10 MiB)
    maxBytes: 10 * 1024 * 1024,
    schema: postSchema,
    schemaFehler: (err) => ({ error: "Ungültige Portal-Anfrage.", details: err.issues[0]?.message }),
    fehler: "Portal-Aktion fehlgeschlagen.",
  },
  async (k: PortalKontext) => {
    const { conn, data, benutzer } = k;
    const p = { ...data, benutzer_kennung: benutzer };
    switch (p.aktion) {
      case "public_keys_vorschau":
        return schluesselVorschau(p.portal_url);

      case "konfig_speichern": {
        let signPub = p.portal_sign_pub_jwk as JWK | null | undefined;
        let encPub = p.portal_enc_pub_jwk as JWK | null | undefined;

        if (p.public_keys_abrufen && p.portal_url?.trim()) {
          // P1-8: Direkter Netzabruf darf Schlüssel niemals ungeprüft übernehmen – Fingerabdruck-Bestätigung ist Pflicht!
          if (!p.erwarteter_sign_fingerabdruck?.trim() || !p.erwarteter_enc_fingerabdruck?.trim()) {
            return fehlerAntwort(
              "Für den Abruf über die Portal-URL müssen die beiden bestätigten SHA-256-Fingerabdrücke (Signatur & Verschlüsselung) mitgesendet werden.",
              400,
              { code: "FINGERABDRUCK_ERFORDERLICH" },
            );
          }
          const schluessel = await holePortalSchluessel(validierePortalUrl(p.portal_url));
          if (schluessel instanceof NextResponse) return schluessel;
          signPub = schluessel.sign;
          encPub = schluessel.enc;
        }

        const res = await speicherePortalKonfiguration(conn, {
          ...p,
          portal_sign_pub_jwk: signPub,
          portal_enc_pub_jwk: encPub,
        });
        return { kanal_gewechselt: res.kanal_gewechselt, status: await ladePortalStatus(conn) };
      }

      case "kopplungscode_erzeugen":
        return { kopplungscode: erzeugeKopplungscode(conn, p) };

      case "oidc_entkoppeln":
        entferneOidcKopplung(conn, p);
        return { status: await ladePortalStatus(conn) };

      case "hin_paket_exportieren": {
        const paket = await erzeugePortalHinPaket(conn, { ...p, uebertragungsweg: "datei" });
        return { ...paket, status: await ladePortalStatus(conn) };
      }

      case "rueck_paket_importieren": {
        const imp = await uebernehmePortalRueckPaket(conn, {
          umschlag: p.umschlag,
          uebertragungsweg: "datei",
          backupDir: getBackupDir(),
          benutzer_kennung: benutzer,
        });
        return { import_ergebnis: imp, status: await ladePortalStatus(conn) };
      }

      case "sync_mit_portal":
        return gleicheMitPortalAb(k, p.plan_id);
    }
  },
);
