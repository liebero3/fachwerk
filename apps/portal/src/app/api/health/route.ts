import { NextResponse } from "next/server";
import { getPortalDb } from "@/lib/db";
import { istDemoLoginErlaubt, ladeOderInitialisierePortalConfig } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

export async function GET() {
  const db = getPortalDb();
  const cfg = await ladeOderInitialisierePortalConfig(db);
  const personenCount = (
    db.prepare(`SELECT COUNT(*) AS cnt FROM portal_person_snapshot`).get() as { cnt: number }
  ).cnt;
  return NextResponse.json({
    ok: true,
    service: "fachwerk-portal",
    stand: cfg.stand,
    letzte_hin_nr: cfg.letzte_hin_nr,
    personen: personenCount,
    uebungsdaten_aktiv: cfg.uebungsdaten_aktiv === 1,
    demo_login_aktiv: istDemoLoginErlaubt(db),
  });
}
