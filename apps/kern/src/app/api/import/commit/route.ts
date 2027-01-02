import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { createVerifiedBackup } from "@fachwerk/schema";
import {
  erstelleImportPruefliste,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  uebernehmeImportPaket,
  uebernehmePlanungZuGueltig,
  vergleicheImportPaketMitUvPlan,
} from "@fachwerk/fach";
import { istJsonObjekt } from "@/lib/api-route";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { fachErrorResponse, fehlerAntwort } from "@/lib/http";
import { leseImportAnfrage, pruefeImportPaket } from "@/lib/import-anfrage";
import { isUebungsmodusEnabled } from "@/lib/session";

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
  const anfrage = await leseImportAnfrage(req, {
    sqliteFehler: "Rohe SQLite-Dateien werden vom Kern nicht angenommen.",
    jsonFehler: "Ungültige JSON-Nutzlast.",
    objektFehler: "JSON-Nutzlast muss ein Objekt sein.",
  });
  if (!anfrage.ok) return anfrage.response;
  const body = anfrage.data;
  const conn = getKernConnection();

  if (body.mode === "musterschule") {
    if (!isUebungsmodusEnabled()) {
      return fehlerAntwort(
        "Musterschule-Import ist nur bei explizit aktiviertem Übungsmodus (FACHWERK_UEBUNGSMODUS=1) zulässig.",
        403,
      );
    }
    if (body.confirm !== "BESTAND_ERSETZEN") {
      return fehlerAntwort("Explizite Bestätigung (confirm: 'BESTAND_ERSETZEN') erforderlich.");
    }

    let musterPath: string;
    try {
      musterPath = resolveMusterschulePath();
    } catch (err) {
      return fehlerAntwort(err instanceof Error ? err.message : "Musterschule nicht verfügbar.", 404);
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
  if (!istJsonObjekt(rawPaket)) return fehlerAntwort("Importpaket muss ein JSON-Objekt sein.");

  const parsed = pruefeImportPaket(rawPaket, "Ungültiges Importpaket (fachwerk-import.v1).");
  if (!parsed.ok) return parsed.response;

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
    return fehlerAntwort("Summenprobe vor Übernahme fehlgeschlagen – Übernahme abgebrochen.", 422, {
      summenprobe: pruef.summenprobe,
    });
  }

  try {
    if (modus === "planung_zu_gueltig") {
      const bestaetigeAbweichungen = Array.isArray(body.bestaetige_abweichungen)
        ? body.bestaetige_abweichungen.filter((x): x is string => typeof x === "string")
        : [];
      const res = uebernehmePlanungZuGueltig(conn, parsed.data, {
        uv_plan_id: uvPlanId,
        backup_dir: getBackupDir(),
        benutzer_kennung: anfrage.benutzer,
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
