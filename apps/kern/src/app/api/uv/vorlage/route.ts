import { NextResponse } from "next/server";
import { hasSqliteMagicBytes } from "@fachwerk/schema";
import {
  berechneFachschaftsVorlageDaten,
  erzeugeFachschaftsExcel,
  ladePlanAbzugAusDb,
  pruefeFachschaftsExcel,
  setzeFachschaftsstatus,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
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
  const userKennung = authCheck.session.user.email || authCheck.session.user.name;

  try {
    if (format === "json") {
      const daten = berechneFachschaftsVorlageDaten(abzug, planId, fachId);
      return NextResponse.json({ ok: true, daten });
    }

    const { buffer, filename } = await erzeugeFachschaftsExcel(abzug, planId, fachId);

    // Status automatisch auf "vorlage_ausgegeben" setzen, wenn noch "offen" und Planung
    const plan = abzug.planstaende.find((p) => p.plan_id === planId);
    const curStatus = (abzug.fachschaftsstatus ?? []).find(
      (fs) => fs.plan_id === planId && fs.fach_id === fachId,
    )?.status;
    if (plan?.art === "Planung" && (!curStatus || curStatus === "offen")) {
      setzeFachschaftsstatus(conn, {
        plan_id: planId,
        fach_id: fachId,
        status: "vorlage_ausgegeben",
        quelle_formular: filename,
        benutzer_kennung: userKennung,
      });
    }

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
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const url = new URL(req.url);
  const planId = url.searchParams.get("plan") ?? "";
  const fachId = url.searchParams.get("fach") || undefined;
  if (!planId) {
    return NextResponse.json({ error: "Parameter plan ist erforderlich." }, { status: 400 });
  }

  const bodyRes = await readLimitedBody(req, MAX_EXCEL_BYTES);
  if (!bodyRes.ok) return bodyRes.response;

  if (bodyRes.bytes.byteLength === 0) {
    return NextResponse.json({ error: "Leere Datei hochgeladen." }, { status: 400 });
  }
  if (hasSqliteMagicBytes(bodyRes.bytes)) {
    return NextResponse.json(
      { error: "Rohe SQLite-Dateien werden hier nicht angenommen. Bitte eine Excel-Fachschaftsvorlage (.xlsx) wählen." },
      { status: 400 },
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
