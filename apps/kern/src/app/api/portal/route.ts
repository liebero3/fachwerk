import { NextResponse } from "next/server";
import type { JWK } from "jose";
import { z } from "zod";
import { PublicKeyBundleSchema } from "@fachwerk/portal-paket";
import {
  entferneOidcKopplung,
  erzeugeKopplungscode,
  erzeugePortalHinPaket,
  ladeOderInitialisierePortalVerbindung,
  ladePortalStatus,
  speicherePortalKonfiguration,
  uebernehmePortalRueckPaket,
} from "@fachwerk/fach";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const jwkSchema = z.record(z.unknown());

const postSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("konfig_speichern"),
    portal_url: z.string().max(300).nullable().optional(),
    sync_token: z.string().max(256).nullable().optional(),
    portal_sign_pub_jwk: jwkSchema.nullable().optional(),
    portal_enc_pub_jwk: jwkSchema.nullable().optional(),
    public_keys_abrufen: z.boolean().optional(),
  }),
  z.object({
    aktion: z.literal("kopplungscode_erzeugen"),
    person_id: z.string().min(1).max(120),
    gueltig_tage: z.number().int().min(1).max(90).optional(),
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

async function fetchMitTimeout(url: string, init?: RequestInit, timeoutMs = 10_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: "no-store" });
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

    if (data.aktion === "konfig_speichern") {
      let signPub = data.portal_sign_pub_jwk as JWK | null | undefined;
      let encPub = data.portal_enc_pub_jwk as JWK | null | undefined;

      if (data.public_keys_abrufen && data.portal_url?.trim()) {
        const cleanUrl = data.portal_url.trim().replace(/\/+$/, "");
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(cleanUrl);
        } catch {
          return NextResponse.json({ error: "Ungültige Portal-URL." }, { status: 400 });
        }
        if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
          return NextResponse.json({ error: "Portal-URL muss http:// oder https:// verwenden." }, { status: 400 });
        }
        const pkRes = await fetchMitTimeout(`${cleanUrl}/api/public-keys`);
        if (!pkRes.ok) {
          return NextResponse.json(
            { error: `Öffentliche Schlüssel konnten vom Portal nicht abgerufen werden (HTTP ${pkRes.status}).` },
            { status: 502 },
          );
        }
        const pkJson = PublicKeyBundleSchema.safeParse(await pkRes.json());
        if (!pkJson.success) {
          return NextResponse.json(
            { error: "Das Portal hat kein gültiges Schlüsselbündel geliefert." },
            { status: 502 },
          );
        }
        signPub = pkJson.data.sign_pub_jwk as JWK;
        encPub = pkJson.data.enc_pub_jwk as JWK;
      }

      await speicherePortalKonfiguration(conn, {
        portal_url: data.portal_url,
        sync_token: data.sync_token,
        portal_sign_pub_jwk: signPub,
        portal_enc_pub_jwk: encPub,
        benutzer_kennung: benutzer,
      });
      const status = await ladePortalStatus(conn);
      return NextResponse.json({ ok: true, status });
    }

    if (data.aktion === "kopplungscode_erzeugen") {
      const code = erzeugeKopplungscode(conn, {
        person_id: data.person_id,
        gueltig_tage: data.gueltig_tage,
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
    // Schritt 1: Offene Rückläufe vom Portal abholen (sofern Portal bereits Daten hat)
    const pullRes = await fetchMitTimeout(`${verb.portal_url}/api/sync/rueck`, {
      method: "POST",
      headers,
      body: JSON.stringify({}),
    });
    if (pullRes.ok) {
      const pullJson = (await pullRes.json()) as { ok?: boolean; leer?: boolean; umschlag?: unknown };
      if (pullJson.ok && !pullJson.leer && pullJson.umschlag) {
        importErgebnis = await uebernehmePortalRueckPaket(conn, {
          umschlag: pullJson.umschlag,
          uebertragungsweg: "https_sync",
          backupDir: getBackupDir(),
          benutzer_kennung: benutzer,
        });
      }
    } else if (pullRes.status !== 409) {
      // 409 = Portal noch nicht initialisiert; andere Fehler melden
      const errBody = (await pullRes.json().catch(() => ({}))) as { error?: string };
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
    const pushRes = await fetchMitTimeout(`${verb.portal_url}/api/sync/hin`, {
      method: "POST",
      headers,
      body: JSON.stringify({ umschlag: hin.umschlag }),
    });
    if (!pushRes.ok) {
      const errBody = (await pushRes.json().catch(() => ({}))) as { error?: string };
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
      status,
    });
  } catch (err) {
    return fachErrorResponse(err, "Portal-Aktion fehlgeschlagen.");
  }
}
