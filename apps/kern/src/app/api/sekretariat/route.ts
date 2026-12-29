import { NextResponse } from "next/server";
import { z } from "zod";
import { BERICHTIGUNG_STATUS_WERTE } from "@fachwerk/schema";
import {
  aktualisiereExternenVertrag,
  berechneSekretariatWorkspace,
  erstelleSvwsBerichtigung,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
  setzeSvwsBerichtigungStatus,
  trageNeuenNachweisEin,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSekretariatOderSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 256 * 1024;

const actionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("neuer_nachweis"),
    person_id: z.string().min(1).max(80),
    qualifikation_id: z.string().min(1).max(80),
    nachweis: z.string().min(1).max(200),
    erworben_am: z.string().min(10).max(10),
    gueltig_bis: z.string().max(10).nullable().default(null),
  }),
  z.object({
    aktion: z.literal("externer_vertrag"),
    person_id: z.string().min(1).max(80),
    dienstherr: z.string().min(1).max(80),
    befristet_bis: z.string().max(10).nullable().default(null),
  }),
  z.object({
    aktion: z.literal("berichtigung_neu"),
    plan_id: z.string().max(60).nullable().default(null),
    text_inhalt: z.string().min(1).max(300),
    bezug: z.string().max(80).nullable().optional(),
    code: z.string().max(40).optional(),
  }),
  z.object({
    aktion: z.literal("berichtigung_status"),
    berichtigung_id: z.string().min(1).max(80),
    status: z.enum(BERICHTIGUNG_STATUS_WERTE),
    notiz: z.string().max(300).nullable().optional(),
  }),
]);

export async function GET(req: Request) {
  const authCheck = await requireSekretariatOderSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  try {
    const url = new URL(req.url);
    const conn = getKernConnection();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const planId =
      url.searchParams.get("plan") ||
      abzug.planstaende.find((p) => p.art === "gültig")?.plan_id ||
      abzug.planstaende.find((p) => p.art !== "Variante")?.plan_id ||
      null;
    const heute = lokalesDatumDe();
    const role = (authCheck.session.user as { role?: string }).role ?? "schulleitung";
    const workspace = berechneSekretariatWorkspace(abzug, planId, heute, {
      nurGueltigeAufgaben: role === "sekretariat",
    });
    return NextResponse.json({ ok: true, workspace });
  } catch (err) {
    return fachErrorResponse(err, "Sekretariatsdaten konnten nicht geladen werden.");
  }
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSekretariatOderSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, MAX_BODY_BYTES);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ error: "JSON-Objekt erwartet." }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Eingaben ungültig.", details: parsed.error.issues.slice(0, 5) },
      { status: 400 },
    );
  }

  const benutzer = authCheck.session.user.email;
  const conn = getKernConnection();
  const data = parsed.data;

  try {
    switch (data.aktion) {
      case "neuer_nachweis": {
        const res = trageNeuenNachweisEin(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "externer_vertrag": {
        const res = aktualisiereExternenVertrag(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
      case "berichtigung_neu": {
        const res = erstelleSvwsBerichtigung(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "berichtigung_status": {
        const res = setzeSvwsBerichtigungStatus(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
    }
  } catch (err) {
    return fachErrorResponse(err, "Sekretariatsaktion fehlgeschlagen.");
  }
}
