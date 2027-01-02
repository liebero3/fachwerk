import { NextResponse } from "next/server";
import { z } from "zod";
import { getPortalDb } from "@/lib/db";
import { assertSyncAuth, leseJson, portalErrorResponse } from "@/lib/http";
import { verarbeiteHinPaket } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authErr = assertSyncAuth(req);
  if (authErr) return authErr;

  const body = await leseJson(req, 15 * 1024 * 1024, z.unknown(), "Ungültiger JSON-Body.");
  if (body instanceof NextResponse) return body;
  const raw = body.data;
  const umschlag = raw && typeof raw === "object" && "umschlag" in raw ? raw.umschlag : raw;

  try {
    return NextResponse.json(await verarbeiteHinPaket(getPortalDb(), umschlag));
  } catch (err) {
    return portalErrorResponse(err, "Hin-Paket konnte nicht verarbeitet werden.");
  }
}
