import { NextResponse } from "next/server";
import { getKernConnection } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET() {
  if (
    process.env.NODE_ENV === "production" &&
    (process.env.BETTER_AUTH_SECRET?.trim().length ?? 0) < 32
  ) {
    return NextResponse.json(
      { ok: false, service: "fachwerk-kern", error: "BETTER_AUTH_SECRET nicht oder zu kurz konfiguriert." },
      { status: 500 },
    );
  }
  const { sqlite } = getKernConnection();
  const res = sqlite.prepare("SELECT 1 AS ok").get() as { ok: number };
  return NextResponse.json({ ok: res.ok === 1, service: "fachwerk-kern" });
}
