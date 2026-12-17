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
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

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
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > options.maxBytes) {
        await reader.cancel();
        throw new Fachfehler(`Antwort des Portals überschreitet das Limit von ${options.maxBytes} Bytes.`, 502);
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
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

export async function GET() {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;
  try {
    const conn = getKernConnection();
    const status = await ladePortalStatus(conn);
    return NextResponse.json({ ok: true, status });
  } catch (err) {
    return fachErrorResponse(err, "Portal-Status konnte nicht geladen werden.");
  }
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  // Rück-Pakete können mehrere MiB groß sein (max. 10 MiB)
  const bodyRes = await readLimitedBody(req, 10 * 1024 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültige Portal-Anfrage.", details: parsed.error.issues[0]?.message },
      { status: 400 },
    );
  }

  const conn = getKernConnection();
  const benutzer = authCheck.session.user.email;

  try {
    const data = parsed.data;

    // P1-8: Schritt 1 – Öffentliche Portal-Schlüssel & Fingerabdrücke nur zur Vorschau abrufen (noch NICHT speichern!)
    if (data.aktion === "public_keys_vorschau") {
      const cleanUrl = validierePortalUrl(data.portal_url);
      const pkRes = await fetchJsonMitLimit(`${cleanUrl}/api/public-keys`, { maxBytes: 64 * 1024 });
      if (!pkRes.ok) {
        return NextResponse.json(
          { error: `Öffentliche Schlüssel konnten vom Portal nicht abgerufen werden (HTTP ${pkRes.status}).` },
          { status: 502 },
        );
      }
      const pkJson = PublicKeyBundleSchema.safeParse(pkRes.json);
      if (!pkJson.success) {
        return NextResponse.json(
          { error: "Das Portal hat kein gültiges Schlüsselbündel geliefert." },
          { status: 502 },
        );
      }
      const signPub = extrahiereOeffentlichenJwk(pkJson.data.sign_pub_jwk as JWK);
      const encPub = extrahiereOeffentlichenJwk(pkJson.data.enc_pub_jwk as JWK);
      await pruefeOeffentlicheSchluessel(signPub, encPub);
      const signFp = berechneJwkFingerabdruck(signPub);
      const encFp = berechneJwkFingerabdruck(encPub);
      return NextResponse.json({
        ok: true,
        vorschau: {
          portal_url: cleanUrl,
          sign_pub_jwk: signPub,
          enc_pub_jwk: encPub,
          sign_fingerabdruck: signFp,
          enc_fingerabdruck: encFp,
          sign_fingerabdruck_kurz: formatiereFingerabdruckKurz(signFp),
          enc_fingerabdruck_kurz: formatiereFingerabdruckKurz(encFp),
        },
      });
    }

    if (data.aktion === "konfig_speichern") {
      let signPub = data.portal_sign_pub_jwk as JWK | null | undefined;
      let encPub = data.portal_enc_pub_jwk as JWK | null | undefined;

      if (data.public_keys_abrufen && data.portal_url?.trim()) {
        // P1-8: Direkter Netzabruf darf Schlüssel niemals ungeprüft übernehmen – Fingerabdruck-Bestätigung ist Pflicht!
        if (!data.erwarteter_sign_fingerabdruck?.trim() || !data.erwarteter_enc_fingerabdruck?.trim()) {
          return NextResponse.json(
            {
              error:
                "Für den Abruf über die Portal-URL müssen die beiden bestätigten SHA-256-Fingerabdrücke (Signatur & Verschlüsselung) mitgesendet werden.",
              code: "FINGERABDRUCK_ERFORDERLICH",
            },
            { status: 400 },
          );
        }
        const cleanUrl = validierePortalUrl(data.portal_url);
        const pkRes = await fetchJsonMitLimit(`${cleanUrl}/api/public-keys`, { maxBytes: 64 * 1024 });
        if (!pkRes.ok) {
          return NextResponse.json(
            { error: `Öffentliche Schlüssel konnten vom Portal nicht abgerufen werden (HTTP ${pkRes.status}).` },
            { status: 502 },
          );
        }
        const pkJson = PublicKeyBundleSchema.safeParse(pkRes.json);
        if (!pkJson.success) {
          return NextResponse.json(
            { error: "Das Portal hat kein gültiges Schlüsselbündel geliefert." },
            { status: 502 },
          );
        }
        signPub = pkJson.data.sign_pub_jwk as JWK;
        encPub = pkJson.data.enc_pub_jwk as JWK;
      }

      const res = await speicherePortalKonfiguration(conn, {
        portal_url: data.portal_url,
        sync_token: data.sync_token,
        portal_sign_pub_jwk: signPub,
        portal_enc_pub_jwk: encPub,
        erwarteter_sign_fingerabdruck: data.erwarteter_sign_fingerabdruck,
        erwarteter_enc_fingerabdruck: data.erwarteter_enc_fingerabdruck,
        schluessel_rotation_bestaetigt: data.schluessel_rotation_bestaetigt,
        benutzer_kennung: benutzer,
      });
      const status = await ladePortalStatus(conn);
      return NextResponse.json({ ok: true, kanal_gewechselt: res.kanal_gewechselt, status });
    }

    if (data.aktion === "kopplungscode_erzeugen") {
      const code = erzeugeKopplungscode(conn, {
        person_id: data.person_id,
        gueltig_tage: data.gueltig_tage,
        erwartete_kennung: data.erwartete_kennung,
        benutzer_kennung: benutzer,
      });
      return NextResponse.json({ ok: true, kopplungscode: code });
    }

    if (data.aktion === "oidc_entkoppeln") {
      entferneOidcKopplung(conn, {
        person_id: data.person_id,
        benutzer_kennung: benutzer,
      });
      const status = await ladePortalStatus(conn);
      return NextResponse.json({ ok: true, status });
    }

    if (data.aktion === "hin_paket_exportieren") {
      const exp = await erzeugePortalHinPaket(conn, {
        plan_id: data.plan_id,
        uebertragungsweg: "datei",
        benutzer_kennung: benutzer,
      });
      const status = await ladePortalStatus(conn);
      return NextResponse.json({
        ok: true,
        paket_nr: exp.paket_nr,
        personen_anzahl: exp.personen_anzahl,
        stand: exp.stand,
        umschlag: exp.umschlag,
        status,
      });
    }

    if (data.aktion === "rueck_paket_importieren") {
      const imp = await uebernehmePortalRueckPaket(conn, {
        umschlag: data.umschlag,
        uebertragungsweg: "datei",
        backupDir: getBackupDir(),
        benutzer_kennung: benutzer,
      });
      const status = await ladePortalStatus(conn);
      return NextResponse.json({ ok: true, import_ergebnis: imp, status });
    }

    // 1-Klick-HTTPS-Abgleich: (1) ggf. offene Rückläufe abholen & einspielen, (2) frisches Hin-Paket senden (inkl. Quittung!)
    const verb = await ladeOderInitialisierePortalVerbindung(conn);
    if (!verb.portal_url || !verb.portal_sign_pub_jwk || !verb.portal_enc_pub_jwk) {
      return NextResponse.json(
        { error: "Für den direkten Abgleich müssen Portal-URL und öffentliche Portal-Schlüssel hinterlegt sein." },
        { status: 400 },
      );
    }

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (verb.sync_token) {
      headers.Authorization = `Bearer ${verb.sync_token}`;
    }

    let importErgebnis: Awaited<ReturnType<typeof uebernehmePortalRueckPaket>> | null = null;
    let portalQuarantaeneAnzahl = 0;
    let portalWeitereOffen = false;
    // Schritt 1: Offene Rückläufe vom Portal abholen (sofern Portal bereits Daten hat)
    const pullRes = await fetchJsonMitLimit(`${verb.portal_url}/api/sync/rueck`, {
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({}),
      },
      maxBytes: 10 * 1024 * 1024,
    });
    if (pullRes.ok) {
      const pullJson = (pullRes.json ?? {}) as {
        ok?: boolean;
        leer?: boolean;
        umschlag?: unknown;
        quarantaene_anzahl?: number;
        weitere_offen?: boolean;
      };
      portalQuarantaeneAnzahl = pullJson.quarantaene_anzahl ?? 0;
      portalWeitereOffen = Boolean(pullJson.weitere_offen);
      if (pullJson.ok && !pullJson.leer && pullJson.umschlag) {
        importErgebnis = await uebernehmePortalRueckPaket(conn, {
          umschlag: pullJson.umschlag,
          uebertragungsweg: "https_sync",
          backupDir: getBackupDir(),
          benutzer_kennung: benutzer,
        });
      }
    } else if (pullRes.status !== 409) {
      const errBody = (pullRes.json ?? {}) as { error?: string };
      return NextResponse.json(
        { error: `Rücklauf-Abruf vom Portal fehlgeschlagen (HTTP ${pullRes.status}): ${errBody.error ?? "Fehler"}` },
        { status: 502 },
      );
    }

    // Schritt 2: Frisches Hin-Paket (inkl. Quittung für gerade abgeholten Rücklauf!) ans Portal senden
    const hin = await erzeugePortalHinPaket(conn, {
      plan_id: data.plan_id,
      uebertragungsweg: "https_sync",
      benutzer_kennung: benutzer,
    });
    const pushRes = await fetchJsonMitLimit(`${verb.portal_url}/api/sync/hin`, {
      init: {
        method: "POST",
        headers,
        body: JSON.stringify({ umschlag: hin.umschlag }),
      },
      maxBytes: 256 * 1024,
    });
    if (!pushRes.ok) {
      const errBody = (pushRes.json ?? {}) as { error?: string };
      return NextResponse.json(
        { error: `Übertragung ans Portal fehlgeschlagen (HTTP ${pushRes.status}): ${errBody.error ?? "Fehler"}` },
        { status: 502 },
      );
    }

    const status = await ladePortalStatus(conn);
    return NextResponse.json({
      ok: true,
      hin_paket_nr: hin.paket_nr,
      personen_anzahl: hin.personen_anzahl,
      import_ergebnis: importErgebnis,
      portal_quarantaene_anzahl: portalQuarantaeneAnzahl,
      portal_weitere_offen: portalWeitereOffen,
      status,
    });
  } catch (err) {
    return fachErrorResponse(err, "Portal-Aktion fehlgeschlagen.");
  }
}
