import { NextResponse } from "next/server";
import { z } from "zod";
import { schule_einstellung } from "@fachwerk/schema";
import { aktualisiereSchuleEinstellungen } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  gvp_anrechnung_kollegium: z.boolean().optional(),
  selbstauskunft_aktiv: z.boolean().optional(),
  probezeit_hinweis: z.boolean().optional(),
  geburtsdatum_abgang: z.boolean().optional(),
  schulname: z.string().min(1).max(160).optional(),
});

export async function GET() {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;
  const { db } = getKernConnection();
  const row = db.select().from(schule_einstellung).limit(1).all()[0] ?? null;
  return NextResponse.json({ ok: true, einstellung: row });
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, 64 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = updateSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ungültige Einstellungen." }, { status: 400 });
  }

  try {
    const conn = getKernConnection();
    aktualisiereSchuleEinstellungen(conn, {
      ...parsed.data,
      benutzer_kennung: authCheck.session.user.email,
    });
    const row = conn.db.select().from(schule_einstellung).limit(1).all()[0] ?? null;
    return NextResponse.json({ ok: true, einstellung: row });
  } catch (err) {
    return fachErrorResponse(err, "Einstellungen konnten nicht gespeichert werden.");
  }
}
