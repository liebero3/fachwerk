import { NextResponse } from "next/server";
import {
  erstelleImportPruefliste,
  ladePlanAbzugAusDb,
  vergleicheImportPaketMitUvPlan,
} from "@fachwerk/fach";
import { istJsonObjekt } from "@/lib/api-route";
import { getKernConnection } from "@/lib/db";
import { fachErrorResponse } from "@/lib/http";
import { leseImportAnfrage, pruefeImportPaket } from "@/lib/import-anfrage";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const anfrage = await leseImportAnfrage(req, {
    sqliteFehler:
      "Rohe SVWS-SQLite-Dateien werden vom Fachwerk-Kern abgewiesen. Bitte erzeugen Sie zuerst ein schmales Importpaket mit dem eigenständigen Extraktor.",
    jsonFehler: "Ungültige JSON-Datei.",
    objektFehler: "Importpaket muss ein JSON-Objekt sein.",
  });
  if (!anfrage.ok) return anfrage.response;
  const envelope = anfrage.data;
  const rawPaket = istJsonObjekt(envelope.paket) ? envelope.paket : envelope;
  const requestedUvPlanId = typeof envelope.uv_plan_id === "string" && envelope.uv_plan_id ? envelope.uv_plan_id : null;

  const parsed = pruefeImportPaket(rawPaket, "Ungültiges Importpaket (erwartet fachwerk-import.v1).");
  if (!parsed.ok) return parsed.response;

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
