import { NextResponse } from "next/server";
import { z } from "zod";
import { speichereStundentafelUndBedarf } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const stundentafelSchema = z.object({
  plan_id: z.string().min(1).max(64),
  gueltig_ab: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT erwartet"),
  bedarf_aktualisieren: z.boolean().default(true),
  eintraege: z
    .array(
      z.object({
        aufgabe_id: z.string().min(1).max(80),
        jahrgang: z.string().min(1).max(16),
        wochenstunden_ch: z.number().int().min(0).max(2000),
        halbjahre: z.enum(["beide", "nur das erste", "nur das zweite"]),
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
      { error: "Eingaben ungültig.", details: parsed.error.issues.slice(0, 5) },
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
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Speichern fehlgeschlagen." },
      { status: 400 },
    );
  }
}
