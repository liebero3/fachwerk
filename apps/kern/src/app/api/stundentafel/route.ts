import { NextResponse } from "next/server";
import { z } from "zod";
import { STUNDENTAFEL_HALBJAHRE } from "@fachwerk/schema";
import { istGueltigesIsoDatum, speichereStundentafelUndBedarf } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const stundentafelSchema = z.object({
  plan_id: z.string().min(1).max(64),
  gueltig_ab: z
    .string()
    .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100)."),
  bedarf_aktualisieren: z.boolean().default(false),
  eintraege: z
    .array(
      z.object({
        aufgabe_id: z.string().min(1).max(80),
        jahrgang: z.string().min(1).max(16),
        wochenstunden_ch: z.number().int().min(0).max(2000),
        halbjahre: z.enum(STUNDENTAFEL_HALBJAHRE),
      }),
    )
    .min(1)
    .max(500),
});

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, 1024 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = stundentafelSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Eingaben ungültig." },
      { status: 400 },
    );
  }

  try {
    const conn = getKernConnection();
    const res = speichereStundentafelUndBedarf(conn, {
      ...parsed.data,
      benutzer_kennung: authCheck.session.user.email || authCheck.session.user.name,
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return fachErrorResponse(err, "Speichern der Stundentafel fehlgeschlagen.");
  }
}
