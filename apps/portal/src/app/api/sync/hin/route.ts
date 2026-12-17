import { NextResponse } from "next/server";
import { getPortalDb } from "@/lib/db";
import { assertSyncAuth, portalErrorResponse, readLimitedBody } from "@/lib/http";
import { verarbeiteHinPaket } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const authErr = assertSyncAuth(req);
  if (authErr) return authErr;

  const bodyRes = await readLimitedBody(req, 15 * 1024 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }

  const umschlag =
    raw && typeof raw === "object" && "umschlag" in raw
      ? (raw as { umschlag: unknown }).umschlag
      : raw;

  try {
    const db = getPortalDb();
    const res = await verarbeiteHinPaket(db, umschlag);
    return NextResponse.json(res);
  } catch (err) {
    return portalErrorResponse(err, "Hin-Paket konnte nicht verarbeitet werden.");
  }
}
