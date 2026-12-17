import { NextResponse } from "next/server";
import { z } from "zod";
import {
  istGueltigesSchuljahr,
  loeschePrognoseszenario,
  speicherePrognoseszenario,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const szenarioSchema = z.object({
  szenario_id: z.string().max(64).nullable().optional(),
  bezeichnung: z.string().trim().min(2).max(120),
  beschreibung: z.string().trim().max(400).nullable().optional(),
  ist_standard: z.boolean().default(false),
  kurs_max_gk: z.number().int().min(10).max(40),
  kurs_max_lk: z.number().int().min(8).max(35),
  eingangsprognosen: z
    .array(
      z.object({
        schuljahr: z
          .string()
          .refine(istGueltigesSchuljahr, "Ungültiges Schuljahr (erwartet z. B. 2027/28)."),
        zuege: z.number().int().min(1).max(15),
        schuelerzahl: z.number().int().min(10).max(500),
        grundlage: z.string().trim().min(1).max(80),
      }),
    )
    .max(20),
  uebergangsannahmen: z
    .array(
      z.object({
        ziel_jahrgang: z.string().trim().min(1).max(8),
        verbleib_faktor: z.number().min(0.3).max(1.5),
        zuzug_extern: z.number().int().min(0).max(200),
        grundlage: z.string().trim().min(1).max(80),
      }),
    )
    .max(20),
});

const deleteSchema = z.object({
  szenario_id: z.string().min(1).max(64),
});

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, 256 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = szenarioSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Ungültige Szenario-Daten." },
      { status: 400 },
    );
  }

  try {
    const conn = getKernConnection();
    const res = speicherePrognoseszenario(conn, {
      ...parsed.data,
      benutzer_kennung: authCheck.session.user.email || authCheck.session.user.name,
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return fachErrorResponse(err, "Szenario konnte nicht gespeichert werden.");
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
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = deleteSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ungültige Szenario-ID." }, { status: 400 });
  }

  try {
    const conn = getKernConnection();
    loeschePrognoseszenario(conn, {
      szenario_id: parsed.data.szenario_id,
      benutzer_kennung: authCheck.session.user.email || authCheck.session.user.name,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return fachErrorResponse(err, "Szenario konnte nicht gelöscht werden.");
  }
}
