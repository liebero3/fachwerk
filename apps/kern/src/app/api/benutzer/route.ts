import { NextResponse } from "next/server";
import { z } from "zod";
import { BENUTZER_ROLLEN } from "@fachwerk/schema";
import {
  createAccountAsSchulleitung,
  entferneBenutzerKontoAsSchulleitung,
  listBenutzerKonten,
  resetBenutzerPasswortAsSchulleitung,
} from "@/lib/auth";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;

const createUserSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(200),
  password: z.string().min(10).max(128),
  role: z.enum(BENUTZER_ROLLEN),
});

const resetPasswordSchema = z.object({
  userId: z.string().min(1).max(120),
  newPassword: z.string().min(10).max(128),
});

const deleteUserSchema = z.object({
  userId: z.string().min(1).max(120),
});

export async function GET() {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  try {
    return NextResponse.json(
      { ok: true, konten: listBenutzerKonten() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return fachErrorResponse(err, "Benutzerkonten konnten nicht geladen werden.");
  }
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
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

  const parsed = createUserSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Eingaben ungültig (gültige E-Mail, Rolle sekretariat/schulleitung und Passwort ab 10 Zeichen erforderlich).",
        details: parsed.error.issues.slice(0, 5),
      },
      { status: 400 },
    );
  }

  try {
    const konto = await createAccountAsSchulleitung({
      ...parsed.data,
      benutzer_kennung: authCheck.session.user.email,
    });
    return NextResponse.json(
      { ok: true, konto },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return fachErrorResponse(err, "Benutzerkonto konnte nicht angelegt werden.");
  }
}

export async function PATCH(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, MAX_BODY_BYTES);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = resetPasswordSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Benutzer-ID und neues Passwort (ab 10 Zeichen) erforderlich." }, { status: 400 });
  }

  try {
    const res = await resetBenutzerPasswortAsSchulleitung({
      ...parsed.data,
      actorUserId: authCheck.session.user.id,
      benutzer_kennung: authCheck.session.user.email,
    });
    return NextResponse.json(res, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return fachErrorResponse(err, "Passwort konnte nicht zurückgesetzt werden.");
  }
}

export async function DELETE(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, MAX_BODY_BYTES);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = deleteUserSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Benutzer-ID erforderlich." }, { status: 400 });
  }

  try {
    const res = entferneBenutzerKontoAsSchulleitung({
      userId: parsed.data.userId,
      actorUserId: authCheck.session.user.id,
      benutzer_kennung: authCheck.session.user.email,
    });
    return NextResponse.json(res, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return fachErrorResponse(err, "Benutzerkonto konnte nicht entfernt werden.");
  }
}
