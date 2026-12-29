import { NextResponse } from "next/server";
import { z } from "zod";
import { RUECKMELDUNG_STATUS_WERTE } from "@fachwerk/schema";
import { beantworteRueckmeldung, listeRueckmeldungen } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

type AntwortRueckmeldungStatus = Exclude<(typeof RUECKMELDUNG_STATUS_WERTE)[number], "offen">;
const ANTWORT_RUECKMELDUNG_STATUS = RUECKMELDUNG_STATUS_WERTE.filter(
  (s): s is AntwortRueckmeldungStatus => s !== "offen",
) as [AntwortRueckmeldungStatus, ...AntwortRueckmeldungStatus[]];

const answerSchema = z.object({
  rueckmeldung_id: z.string().min(1).max(120),
  status: z.enum(ANTWORT_RUECKMELDUNG_STATUS),
  antwort_text: z.string().min(1).max(600),
  plan_id: z.string().min(1).max(80).nullable().optional(),
});

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;
  const { searchParams } = new URL(req.url);
  const personId = searchParams.get("personId")?.trim() || undefined;
  const nurOffen = searchParams.get("nurOffen") === "1";
  const conn = getKernConnection();
  return NextResponse.json({
    ok: true,
    rueckmeldungen: listeRueckmeldungen(conn, { person_id: personId, nur_offen: nurOffen }),
  });
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, 32 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = answerSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ungültige Antwort auf Rückmeldung." }, { status: 400 });
  }

  try {
    const conn = getKernConnection();
    const res = beantworteRueckmeldung(conn, {
      ...parsed.data,
      benutzer_kennung: authCheck.session.user.email,
    });
    return NextResponse.json(res);
  } catch (err) {
    return fachErrorResponse(err, "Rückmeldung konnte nicht beantwortet werden.");
  }
}
