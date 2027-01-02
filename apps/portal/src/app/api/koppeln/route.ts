import { NextResponse } from "next/server";
import { z } from "zod";
import { getActivePortalSession } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import {
  assertSameOrigin,
  clientKeyAusRequest,
  leseJson,
  portalErrorResponse,
  pruefeRateLimit,
  verbucheFehlversuch,
} from "@/lib/http";
import { loeseKopplungscodeEin, PortalFehler } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

const KOPPELN_FENSTER_MS = 15 * 60 * 1000;
const KOPPELN_MAX_VERSUCHE = 5;

const bodySchema = z.object({
  code: z.string().min(6).max(64),
});

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const session = await getActivePortalSession();
  if (!session || session.modus !== "oidc" || !session.oidc_sub || !session.provider_id) {
    return NextResponse.json({ error: "OIDC-Anmeldung erforderlich." }, { status: 401 });
  }

  // P1-4 / P2-21 / N-3: Ratenbegrenzung je authentisiertem OIDC-Konto (+ Client-IP nur bei FACHWERK_TRUST_PROXY=1)
  const subKey = `koppeln:sub:${session.provider_id}:${session.oidc_sub}`;
  const ipKey = clientKeyAusRequest(req, "koppeln:ip");
  const rlSub = pruefeRateLimit(subKey, KOPPELN_MAX_VERSUCHE, KOPPELN_FENSTER_MS);
  if (rlSub) return rlSub;
  if (ipKey) {
    const rlIp = pruefeRateLimit(ipKey, KOPPELN_MAX_VERSUCHE * 2, KOPPELN_FENSTER_MS);
    if (rlIp) return rlIp;
  }

  const zaehleFehlversuch = () => {
    verbucheFehlversuch(subKey, KOPPELN_FENSTER_MS);
    if (ipKey) verbucheFehlversuch(ipKey, KOPPELN_FENSTER_MS);
  };
  const body = await leseJson(
    req,
    8 * 1024,
    bodySchema,
    "Bitte einen gültigen Kopplungscode eingeben.",
    zaehleFehlversuch,
  );
  if (body instanceof NextResponse) return body;

  try {
    const res = await loeseKopplungscodeEin(getPortalDb(), {
      oidc_sub: session.oidc_sub,
      provider_id: session.provider_id,
      raw_code: body.data.code,
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    if (err instanceof PortalFehler && err.status === 400) zaehleFehlversuch();
    return portalErrorResponse(err, "Kopplung fehlgeschlagen.");
  }
}
