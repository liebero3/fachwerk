import { NextResponse } from "next/server";
import { z } from "zod";
import {
  entferneVarianteDelta,
  istGueltigesIsoDatum,
  speichereVarianteZuteilungDelta,
  uebernehmeDeltaVariante,
  verwerfeDeltaVariante,
} from "@fachwerk/fach";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const isoDate = z
  .string()
  .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100).");

const actionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("delta_hinzufuegen"),
    lerngruppe_id: z.string().min(1).max(80),
    person_id: z.string().min(1).max(80),
    ersetzt_person_id: z.string().max(80).nullable().optional(),
    gilt_ab: isoDate,
    gilt_bis: isoDate,
    wochenstunden_ch: z.number().int().min(1).max(3000),
    deputat_stunden_ch: z.number().int().min(1).max(3000),
    begruendung: z.string().trim().max(240).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("delta_entfernen"),
    aenderung_id: z.string().min(1).max(80),
  }),
  z.object({
    aktion: z.literal("uebernehmen"),
    erwartete_basis_version: z.number().int().min(1).optional(),
    bestaetige_basis_aenderung: z.boolean().optional(),
  }),
  z.object({
    aktion: z.literal("verwerfen"),
  }),
]);

export async function POST(
  req: Request,
  context: { params: Promise<{ varianteId: string }> },
) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const { varianteId } = await context.params;
  const bodyRes = await readLimitedBody(req, 128 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Ungültige Eingaben." },
      { status: 400 },
    );
  }

  const conn = getKernConnection();
  const userKennung = authCheck.session.user.email || authCheck.session.user.name;

  try {
    if (parsed.data.aktion === "delta_hinzufuegen") {
      const res = speichereVarianteZuteilungDelta(conn, {
        variante_plan_id: varianteId,
        lerngruppe_id: parsed.data.lerngruppe_id,
        person_id: parsed.data.person_id,
        ersetzt_person_id: parsed.data.ersetzt_person_id ?? null,
        gilt_ab: parsed.data.gilt_ab,
        gilt_bis: parsed.data.gilt_bis,
        wochenstunden_ch: parsed.data.wochenstunden_ch,
        deputat_stunden_ch: parsed.data.deputat_stunden_ch,
        begruendung: parsed.data.begruendung ?? null,
        benutzer_kennung: userKennung,
      });
      return NextResponse.json({ ok: true, ...res });
    }

    if (parsed.data.aktion === "delta_entfernen") {
      entferneVarianteDelta(conn, {
        variante_plan_id: varianteId,
        aenderung_id: parsed.data.aenderung_id,
        benutzer_kennung: userKennung,
      });
      return NextResponse.json({ ok: true });
    }

    if (parsed.data.aktion === "uebernehmen") {
      const res = uebernehmeDeltaVariante(conn, {
        variante_plan_id: varianteId,
        backup_dir: getBackupDir(),
        benutzer_kennung: userKennung,
        erwartete_basis_version: parsed.data.erwartete_basis_version,
        bestaetige_basis_aenderung: parsed.data.bestaetige_basis_aenderung,
      });
      return NextResponse.json({ ok: true, ...res });
    }

    const res = verwerfeDeltaVariante(conn, {
      variante_plan_id: varianteId,
      benutzer_kennung: userKennung,
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return fachErrorResponse(err, "Varianten-Aktion fehlgeschlagen.");
  }
}
