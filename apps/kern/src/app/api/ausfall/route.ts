import { NextResponse } from "next/server";
import { z } from "zod";
import {
  berechneAusfall,
  berechneAusfallFolgen,
  erstelleDeltaVarianteMitAenderungen,
  istGueltigesIsoDatum,
  ladePlanAbzugAusDb,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const id = z.string().min(1).max(80);
const isoDate = z
  .string()
  .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100).");
const wechselListe = z.array(z.object({ lerngruppe_id: id, person_id: id })).max(60);

const grundlage = {
  plan_id: z.string().min(1).max(64),
  person_id: id,
  gilt_ab: isoDate,
  gilt_bis: isoDate,
  abgewaehlt: z.array(id).max(60).default([]),
  ausgenommen: z.array(id).max(200).default([]),
  obergrenze: z.enum(["toleranz", "blocker"]).default("toleranz"),
  fachfremd: z.boolean().default(false),
};

const schema = z.discriminatedUnion("aktion", [
  z.object({ aktion: z.literal("berechnen"), ...grundlage, vorgaben: wechselListe.default([]) }),
  z.object({ aktion: z.literal("folgen"), ...grundlage, auswahl: wechselListe.min(1) }),
  z.object({
    aktion: z.literal("variante_anlegen"),
    ...grundlage,
    auswahl: wechselListe.min(1),
    bezeichnung: z.string().trim().min(2, "Bitte eine Bezeichnung angeben.").max(120),
    plan_version: z.number().int().min(1),
  }),
]);

/** Ausfall durchrechnen (nur lesend) und eine ausgewählte Möglichkeit als Variante anlegen. */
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

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Ungültige Eingaben." },
      { status: 400 },
    );
  }
  const eingabe = parsed.data;

  try {
    const conn = getKernConnection();
    if (eingabe.aktion === "berechnen") {
      return NextResponse.json({ ok: true, ergebnis: berechneAusfall(ladePlanAbzugAusDb(conn.db), eingabe) });
    }
    if (eingabe.aktion === "folgen") {
      const folgen = berechneAusfallFolgen(ladePlanAbzugAusDb(conn.db), eingabe, eingabe.auswahl);
      return NextResponse.json({ ok: true, folgen });
    }
    const res = erstelleDeltaVarianteMitAenderungen(conn, {
      basis_plan_id: eingabe.plan_id,
      bezeichnung: eingabe.bezeichnung,
      benutzer_kennung: authCheck.session.user.email || authCheck.session.user.name,
      erwartete_basis_version: eingabe.plan_version,
      // Die Auswahl aus dem Browser wird hier noch einmal vollständig gegen den Bestand geprüft.
      ermittleAenderungen: (abzug) => berechneAusfallFolgen(abzug, eingabe, eingabe.auswahl).aenderungen,
    });
    return NextResponse.json({ ok: true, ...res }, { status: 201 });
  } catch (err) {
    return fachErrorResponse(err, "Der Ausfall konnte nicht durchgerechnet werden.");
  }
}
