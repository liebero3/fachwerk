import { NextResponse } from "next/server";
import type { JWK } from "jose";
import { PublicKeyBundleSchema } from "@fachwerk/portal-paket";
import { getPortalDb } from "@/lib/db";
import { assertSyncAuth, leseJson, portalErrorResponse } from "@/lib/http";
import { speichereKernPublicKeys } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authErr = assertSyncAuth(req);
  if (authErr) return authErr;

  const body = await leseJson(
    req,
    32 * 1024,
    PublicKeyBundleSchema,
    "Ungültiges Kern-Schlüsselbündel (erwartet sign_pub_jwk & enc_pub_jwk).",
  );
  if (body instanceof NextResponse) return body;

  try {
    // P1-6: Nur Erstkopplung erlaubt (`allowOverwrite: false`); spätere Schlüsselrotation ausschließlich per Env + Neustart
    const res = await speichereKernPublicKeys(
      getPortalDb(),
      { sign_pub_jwk: body.data.sign_pub_jwk as JWK, enc_pub_jwk: body.data.enc_pub_jwk as JWK },
      { allowOverwrite: false },
    );
    return NextResponse.json({ ok: true, kanal_id: res.kanal_id });
  } catch (err) {
    return portalErrorResponse(err, "Kern-Schlüssel konnten nicht gespeichert werden.");
  }
}
