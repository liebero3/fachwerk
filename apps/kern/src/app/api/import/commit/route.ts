import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { createVerifiedBackup, hasSqliteMagicBytes, ImportPaketV1Schema } from "@fachwerk/schema";
import {
  erstelleImportPruefliste,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  uebernehmeImportPaket,
  uebernehmePlanungZuGueltig,
  vergleicheImportPaketMitUvPlan,
} from "@fachwerk/fach";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody, verifyImportPaketSha256 } from "@/lib/http";
import { isUebungsmodusEnabled, requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

function resolveMusterschulePath(): string {
  const candidates = [
    ...(process.env.FACHWERK_MUSTERSCHULE_PATH ? [path.resolve(process.env.FACHWERK_MUSTERSCHULE_PATH)] : []),
    path.resolve(process.cwd(), "musterschule/musterschule.json"),
    path.resolve(process.cwd(), "../../musterschule/musterschule.json"),
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error("musterschule.json wurde im Arbeitsverzeichnis nicht gefunden.");
  }
  return found;
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authRes = await requireSchulleitungApi();
  if (!authRes.ok) return authRes.response;

  const bodyRes = await readLimitedBody(req);
  if (!bodyRes.ok) return bodyRes.response;

  if (hasSqliteMagicBytes(bodyRes.bytes)) {
    return NextResponse.json(
      { error: "Rohe SQLite-Dateien werden vom Kern nicht angenommen." },
      { status: 400 },
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültige JSON-Nutzlast." }, { status: 400 });
  }

  if (!parsedRaw || typeof parsedRaw !== "object" || Array.isArray(parsedRaw)) {
    return NextResponse.json({ error: "JSON-Nutzlast muss ein Objekt sein." }, { status: 400 });
  }
  const body = parsedRaw as Record<string, unknown>;
  const conn = getKernConnection();

  if (body.mode === "musterschule") {
    if (!isUebungsmodusEnabled()) {
      return NextResponse.json(
        { error: "Musterschule-Import ist nur bei explizit aktiviertem Übungsmodus (FACHWERK_UEBUNGSMODUS=1) zulässig." },
        { status: 403 },
      );
    }
    if (body.confirm !== "BESTAND_ERSETZEN") {
      return NextResponse.json(
        { error: "Explizite Bestätigung (confirm: 'BESTAND_ERSETZEN') erforderlich." },
        { status: 400 },
      );
    }

    let musterPath: string;
    try {
      musterPath = resolveMusterschulePath();
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Musterschule nicht verfügbar." },
        { status: 404 },
      );
    }

    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const backupTarget = path.join(getBackupDir(), `vor-musterschule-${ts}.sqlite`);
    const backup = createVerifiedBackup(conn.sqlite, backupTarget);

    const rawMuster = JSON.parse(fs.readFileSync(musterPath, "utf-8")) as Record<string, unknown>;
    const res = importiereMusterschuleJson(conn, rawMuster);
    return NextResponse.json({
      ok: true,
      mode: "musterschule",
      planId: "2026/27-1",
      backupPath: path.basename(backup.backupPath),
      ...res,
    });
  }

  const rawPaket = body.paket !== undefined ? body.paket : body;
  if (!rawPaket || typeof rawPaket !== "object" || Array.isArray(rawPaket)) {
    return NextResponse.json({ error: "Importpaket muss ein JSON-Objekt sein." }, { status: 400 });
  }

  const parsed = ImportPaketV1Schema.safeParse(rawPaket);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültiges Importpaket (fachwerk-import.v1).", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  if (!verifyImportPaketSha256(rawPaket as Record<string, unknown>)) {
    return NextResponse.json(
      { error: "Prüfsumme (paket_sha256) stimmt nicht mit dem Paketinhalt überein." },
      { status: 400 },
    );
  }

  const modus = typeof body.modus === "string" ? body.modus : "aktualisieren";
  const uvPlanId = typeof body.uv_plan_id === "string" ? body.uv_plan_id : parsed.data.abschnitt.halbjahr;

  if (modus === "rueckkontrolle") {
    try {
      const abzug = ladePlanAbzugAusDb(conn.db);
      const rueckkontrolle = vergleicheImportPaketMitUvPlan(abzug, uvPlanId, parsed.data);
      return NextResponse.json({ ok: true, mode: "rueckkontrolle", rueckkontrolle });
    } catch (err) {
      return fachErrorResponse(err, "Rückkontroll-Abgleich fehlgeschlagen.");
    }
  }

  const pruef = erstelleImportPruefliste(conn.db, parsed.data);
  if (!pruef.summenprobe.ok) {
    return NextResponse.json(
      { error: "Summenprobe vor Übernahme fehlgeschlagen – Übernahme abgebrochen.", summenprobe: pruef.summenprobe },
      { status: 422 },
    );
  }

  try {
    if (modus === "planung_zu_gueltig") {
      const userKennung = authRes.session.user.email || authRes.session.user.name;
      const bestaetigeAbweichungen = Array.isArray(body.bestaetige_abweichungen)
        ? body.bestaetige_abweichungen.filter((x): x is string => typeof x === "string")
        : [];
      const res = uebernehmePlanungZuGueltig(conn, parsed.data, {
        uv_plan_id: uvPlanId,
        backup_dir: getBackupDir(),
        benutzer_kennung: userKennung,
        uebungsdaten: Boolean(body.uebungsdaten ?? false),
        bestaetige_abweichungen: bestaetigeAbweichungen,
      });
      return NextResponse.json({
        ok: true,
        mode: "planung_zu_gueltig",
        ...res,
        backupPath: res.backupPath ? path.basename(res.backupPath) : null,
      });
    }

    const res = uebernehmeImportPaket(conn, parsed.data, {
      backupDir: getBackupDir(),
      uebungsdaten: Boolean(body.uebungsdaten ?? false),
    });
    return NextResponse.json({
      ok: true,
      mode: "svws",
      ...res,
      backupPath: res.backupPath ? path.basename(res.backupPath) : null,
    });
  } catch (err) {
    return fachErrorResponse(err, "Übernahme fehlgeschlagen (Transaktion zurückgerollt).");
  }
}
