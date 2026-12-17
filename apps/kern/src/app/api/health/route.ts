import { NextResponse } from "next/server";
import { getKernConnection } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const { sqlite } = getKernConnection();
  const res = sqlite.prepare("SELECT 1 AS ok").get() as { ok: number };
  return NextResponse.json({ ok: res.ok === 1, service: "fachwerk-kern" });
}
