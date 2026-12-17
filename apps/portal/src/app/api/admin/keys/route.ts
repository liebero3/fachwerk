import { NextResponse } from "next/server";
import type { JWK } from "jose";
import { PublicKeyBundleSchema } from "@fachwerk/portal-paket";
import { getPortalDb } from "@/lib/db";
import { assertSyncAuth, portalErrorResponse, readLimitedBody } from "@/lib/http";
import { speichereKernPublicKeys } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authErr = assertSyncAuth(req);
  if (authErr) return authErr;

  const bodyRes = await readLimitedBody(req, 32 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }

  const parsed = PublicKeyBundleSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültiges Kern-Schlüsselbündel (erwartet sign_pub_jwk & enc_pub_jwk)." },
      { status: 400 },
    );
  }

  try {
    const db = getPortalDb();
    // P1-6: Nur Erstkopplung erlaubt (`allowOverwrite: false`); spätere Schlüsselrotation ausschließlich per Env + Neustart
    const res = await speichereKernPublicKeys(
      db,
      {
        sign_pub_jwk: parsed.data.sign_pub_jwk as JWK,
        enc_pub_jwk: parsed.data.enc_pub_jwk as JWK,
      },
      { allowOverwrite: false },
    );
    return NextResponse.json({ ok: true, kanal_id: res.kanal_id });
  } catch (err) {
    return portalErrorResponse(err, "Kern-Schlüssel konnten nicht gespeichert werden.");
  }
}
