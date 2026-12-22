import { NextResponse } from "next/server";
import { z } from "zod";
import { createDemoSessionCookieValue, PORTAL_SESSION_COOKIE } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import { assertSameOrigin, leseJson } from "@/lib/http";
import { istDemoLoginErlaubt, type DemoPerson } from "@/lib/portal-store";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  person_id: z.string().min(1).max(120),
});

/**
 * Doppelt verriegelter Demo-Login:
 * Nur zulässig, wenn FACHWERK_PORTAL_DEMO_LOGIN aktiv IST UND das kryptografisch signierte
 * Kern-Hin-Paket ausdrücklich `uebungsdaten_aktiv = true` trägt!
 */
export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const db = getPortalDb();
  if (!istDemoLoginErlaubt(db)) {
    return NextResponse.json(
      { error: "Demo-Anmeldung ist nicht erlaubt (erfordert Demo-Flag und signierte Übungsdaten).", code: "DEMO_LOGIN_NICHT_ERLAUBT" },
      { status: 403 },
    );
  }

  const body = await leseJson(req, 8 * 1024, bodySchema, "person_id fehlt.");
  if (body instanceof NextResponse) return body;

  const person = db
    .prepare(`SELECT person_id, kuerzel, name, vorname FROM portal_person_snapshot WHERE person_id = ?`)
    .get(body.data.person_id) as DemoPerson | undefined;
  if (!person) {
    return NextResponse.json({ error: "Fiktive Demo-Person nicht gefunden." }, { status: 404 });
  }

  const cookieVal = createDemoSessionCookieValue(person);
  const res = NextResponse.json({ ok: true, person });
  res.cookies.set(PORTAL_SESSION_COOKIE, cookieVal, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && (process.env.BETTER_AUTH_URL ?? "").startsWith("https://"),
    path: "/",
    maxAge: 8 * 60 * 60,
  });
  return res;
}
