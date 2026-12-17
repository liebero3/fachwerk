import { NextResponse } from "next/server";
import { hasSqliteMagicBytes, ImportPaketV1Schema } from "@fachwerk/schema";
import {
  erstelleImportPruefliste,
  ladePlanAbzugAusDb,
  vergleicheImportPaketMitUvPlan,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody, verifyImportPaketSha256 } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authRes = await requireSchulleitungApi();
  if (!authRes.ok) return authRes.response;

  const bodyRes = await readLimitedBody(req);
  if (!bodyRes.ok) return bodyRes.response;

  if (hasSqliteMagicBytes(bodyRes.bytes)) {
    return NextResponse.json(
      {
        error:
          "Rohe SVWS-SQLite-Dateien werden vom Fachwerk-Kern abgewiesen. Bitte erzeugen Sie zuerst ein schmales Importpaket mit dem eigenständigen Extraktor.",
      },
      { status: 400 },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültige JSON-Datei." }, { status: 400 });
  }

  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    return NextResponse.json({ error: "Importpaket muss ein JSON-Objekt sein." }, { status: 400 });
  }

  const envelope = parsedJson as Record<string, unknown>;
  const rawPaket =
    envelope.paket && typeof envelope.paket === "object" && !Array.isArray(envelope.paket)
      ? (envelope.paket as Record<string, unknown>)
      : envelope;
  const requestedUvPlanId = typeof envelope.uv_plan_id === "string" && envelope.uv_plan_id ? envelope.uv_plan_id : null;

  const parsed = ImportPaketV1Schema.safeParse(rawPaket);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültiges Importpaket (erwartet fachwerk-import.v1).", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  if (!verifyImportPaketSha256(rawPaket)) {
    return NextResponse.json(
      { error: "Prüfsumme (paket_sha256) stimmt nicht mit dem Paketinhalt überein." },
      { status: 400 },
    );
  }

  const conn = getKernConnection();
  try {
    const pruefliste = erstelleImportPruefliste(conn.db, parsed.data);
    const abzug = ladePlanAbzugAusDb(conn.db);
    const planungsPlaene = abzug.planstaende
      .filter((p) => p.art === "Planung")
      .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr))
      .map((p) => ({ plan_id: p.plan_id, halbjahr: p.halbjahr, bezeichnung: p.bezeichnung }));

    const zielUvPlanId =
      requestedUvPlanId ??
      abzug.planstaende.find(
        (p) => p.art === "Planung" && p.halbjahr === parsed.data.abschnitt.halbjahr,
      )?.plan_id ??
      null;

    const rueckkontrolle = zielUvPlanId
      ? vergleicheImportPaketMitUvPlan(abzug, zielUvPlanId, parsed.data)
      : null;

    return NextResponse.json({ pruefliste, rueckkontrolle, planungsPlaene });
  } catch (err) {
    return fachErrorResponse(err, "Prüfliste konnte nicht erstellt werden.");
  }
}
