import { NextResponse } from "next/server";
import { z } from "zod";
import { getActivePortalSession } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import { assertSameOrigin, portalErrorResponse, readLimitedBody } from "@/lib/http";
import { loeseKopplungscodeEin } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  code: z.string().min(6).max(64),
});

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const session = await getActivePortalSession();
  if (!session || session.modus !== "oidc" || !session.oidc_sub) {
    return NextResponse.json({ error: "OIDC-Anmeldung erforderlich." }, { status: 401 });
  }

  const bodyRes = await readLimitedBody(req, 8 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Bitte einen gültigen Kopplungscode eingeben." }, { status: 400 });
  }

  try {
    const db = getPortalDb();
    const res = loeseKopplungscodeEin(db, {
      oidc_sub: session.oidc_sub,
      provider_id: session.provider_id ?? "oidc",
      raw_code: parsed.data.code,
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return portalErrorResponse(err, "Kopplung fehlgeschlagen.");
  }
}
