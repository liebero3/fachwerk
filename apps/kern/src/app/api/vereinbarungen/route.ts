import { NextResponse } from "next/server";
import { z } from "zod";
import { VEREINBARUNG_STATUS_WERTE } from "@fachwerk/schema";
import {
  listeVereinbarungenFuerPerson,
  loescheVereinbarung,
  speichereVereinbarung,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

// Schutzklasse 3: Schulleitung kann lk_bestaetigt_am / von_beiden_bestaetigt NICHT setzen (.strict()!).
const saveSchema = z
  .object({
    vereinbarung_id: z.string().min(1).max(120).optional(),
    person_id: z.string().min(1).max(120),
    aufgabe_id: z.string().min(1).max(120),
    ziel: z.string().min(1).max(1000),
    unterstuetzung: z.string().min(1).max(120),
    termin: z.string().max(10).nullable(),
    status: z.enum(VEREINBARUNG_STATUS_WERTE).default("offen"),
    gespraech_am: z.string().min(10).max(10),
    ruecksprache_bis: z.string().max(10).nullable(),
    expected_version: z.number().int().min(1).optional(),
  })
  .strict();

const deleteSchema = z.object({
  vereinbarung_id: z.string().min(1).max(120),
});

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;
  const { searchParams } = new URL(req.url);
  const personId = searchParams.get("personId")?.trim() ?? "";
  if (!personId) {
    return NextResponse.json({ error: "Parameter personId fehlt." }, { status: 400 });
  }
  const conn = getKernConnection();
  return NextResponse.json({ ok: true, vereinbarungen: listeVereinbarungenFuerPerson(conn, personId) });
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
  const parsed = saveSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültige Vereinbarungsdaten (unzulässige oder fehlende Felder)." },
      { status: 400 },
    );
  }

  try {
    const conn = getKernConnection();
    const res = speichereVereinbarung(conn, {
      ...parsed.data,
      benutzer_kennung: authCheck.session.user.email,
    });
    const liste = listeVereinbarungenFuerPerson(conn, parsed.data.person_id);
    return NextResponse.json({ ok: true, ...res, vereinbarungen: liste });
  } catch (err) {
    return fachErrorResponse(err, "Vereinbarung konnte nicht gespeichert werden.");
  }
}

export async function DELETE(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, 16 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = deleteSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "vereinbarung_id fehlt." }, { status: 400 });
  }

  try {
    const conn = getKernConnection();
    loescheVereinbarung(conn, {
      vereinbarung_id: parsed.data.vereinbarung_id,
      benutzer_kennung: authCheck.session.user.email,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fachErrorResponse(err, "Vereinbarung konnte nicht gelöscht werden.");
  }
}
