import { NextResponse } from "next/server";
import { getPortalDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** P2-18: Minimaler Healthcheck ohne interne Zähler, Personenzahlen oder Betriebsmodus. */
export async function GET() {
  const db = getPortalDb();
  db.prepare(`SELECT 1 AS ok`).get();
  return NextResponse.json({
    ok: true,
    service: "fachwerk-portal",
  });
}
