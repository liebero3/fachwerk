import { NextResponse } from "next/server";
import { getPortalDb } from "@/lib/db";
import { assertSyncAuth, portalErrorResponse } from "@/lib/http";
import { erzeugeRueckPaket } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authErr = assertSyncAuth(req);
  if (authErr) return authErr;

  try {
    const db = getPortalDb();
    const res = await erzeugeRueckPaket(db);
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return portalErrorResponse(err, "Rück-Paket konnte nicht erzeugt werden.");
  }
}
