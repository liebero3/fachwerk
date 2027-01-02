import { NextResponse } from "next/server";
import { hasSqliteMagicBytes } from "@fachwerk/schema";
import {
  berechneFachschaftsVorlageDaten,
  erzeugeFachschaftsExcel,
  ladePlanAbzugAusDb,
  pruefeFachschaftsExcel,
} from "@fachwerk/fach";
import { pruefeSchreibzugriff } from "@/lib/api-route";
import { getKernConnection } from "@/lib/db";
import { fachErrorResponse, fehlerAntwort, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_EXCEL_BYTES = 5 * 1024 * 1024; // 5 MiB

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const url = new URL(req.url);
  const planId = url.searchParams.get("plan") ?? "";
  const fachId = url.searchParams.get("fach") ?? "";
  const format = url.searchParams.get("format") ?? "xlsx";

  if (!planId || !fachId) {
    return NextResponse.json({ error: "Parameter plan und fach sind erforderlich." }, { status: 400 });
  }

  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);

  try {
    if (format === "json") {
      const daten = berechneFachschaftsVorlageDaten(abzug, planId, fachId);
      return NextResponse.json({ ok: true, daten });
    }

    // P2-1: GET ist strikt lesend (Statuswechsel „vorlage_ausgegeben“ läuft CSRF-geschützt über POST /api/uv)
    const { buffer, filename } = await erzeugeFachschaftsExcel(abzug, planId, fachId);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return fachErrorResponse(err, "Fachschaftsvorlage konnte nicht erzeugt werden.");
  }
}

/** Prüft eine hochgeladene Excel-Fachschaftsvorlage (.xlsx) für die Vergleichsansicht „Quelle gegen Entscheidung“. */
export async function POST(req: Request) {
  const zugriff = await pruefeSchreibzugriff(req);
  if (!zugriff.ok) return zugriff.response;

  const url = new URL(req.url);
  const planId = url.searchParams.get("plan") ?? "";
  const fachId = url.searchParams.get("fach") || undefined;
  if (!planId) {
    return fehlerAntwort("Parameter plan ist erforderlich.");
  }

  const bodyRes = await readLimitedBody(req, MAX_EXCEL_BYTES);
  if (!bodyRes.ok) return bodyRes.response;

  if (bodyRes.bytes.byteLength === 0) {
    return fehlerAntwort("Leere Datei hochgeladen.");
  }
  if (hasSqliteMagicBytes(bodyRes.bytes)) {
    return fehlerAntwort(
      "Rohe SQLite-Dateien werden hier nicht angenommen. Bitte eine Excel-Fachschaftsvorlage (.xlsx) wählen.",
    );
  }

  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);

  try {
    const pruefung = await pruefeFachschaftsExcel(abzug, planId, bodyRes.bytes, fachId);
    return NextResponse.json({ ok: true, pruefung });
  } catch (err) {
    return fachErrorResponse(err, "Excel-Vorlage konnte nicht geprüft werden.");
  }
}
