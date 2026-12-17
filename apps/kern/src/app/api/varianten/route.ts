import { NextResponse } from "next/server";
import { z } from "zod";
import { erstelleDeltaVariante } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  basis_plan_id: z.string().min(1).max(64),
  bezeichnung: z.string().trim().min(2, "Bitte eine Bezeichnung angeben.").max(120),
});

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
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Ungültige Eingaben." },
      { status: 400 },
    );
  }

  try {
    const conn = getKernConnection();
    const res = erstelleDeltaVariante(conn, {
      basis_plan_id: parsed.data.basis_plan_id,
      bezeichnung: parsed.data.bezeichnung,
      benutzer_kennung: authCheck.session.user.email || authCheck.session.user.name,
    });
    return NextResponse.json({ ok: true, ...res }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Variante konnte nicht erstellt werden." },
      { status: 400 },
    );
  }
}
