import { NextResponse } from "next/server";
import { getPortalDb } from "@/lib/db";
import { holePortalPublicKeys } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

/** Liefert ausschließlich die öffentlichen Schlüssel (Ed25519 + P-256) dieses Portals (niemals private Anteile!). */
export async function GET() {
  const db = getPortalDb();
  const keys = await holePortalPublicKeys(db);
  return NextResponse.json(keys);
}
