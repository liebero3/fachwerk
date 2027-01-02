import { NextResponse } from "next/server";
import { z } from "zod";
import {
  erzeugeUntisGpu002Export,
  ladePlanAbzugAusDb,
  wendeDeltaVarianteAn,
  type ZuteilungRec,
} from "@fachwerk/fach";
import { leseRoute } from "@/lib/api-route";
import { assertSameOrigin, fehlerAntwort } from "@/lib/http";

export const dynamic = "force-dynamic";

const boolFlagSchema = z
  .enum(["0", "1"], { message: "Schalter-Parameter muss 0 oder 1 sein." })
  .optional()
  .default("0")
  .transform((v) => v === "1");

const untisQuerySchema = z.object({
  planId: z.string({ required_error: "Parameter planId fehlt." }).trim().min(1, "Parameter planId fehlt.").max(80),
  variante: z.string().trim().min(1, "Ungültiger Parameter variante.").max(80).optional(),
  format: z
    .enum(["vorschau", "txt"], { message: "Ungültiges Format. Zulässig sind vorschau oder txt." })
    .optional()
    .default("vorschau"),
  ohnePlatzhalter: boolFlagSchema,
  nurBesetzte: boolFlagSchema,
});

const bearbeiteUntisGet = leseRoute(
  { fehler: "Untis-GPU002-Export konnte nicht erzeugt werden." },
  ({ conn, query }) => {
    const parsed = untisQuerySchema.safeParse({
      planId: query.get("planId") ?? undefined,
      variante: query.get("variante") ?? undefined,
      format: query.get("format") ?? undefined,
      ohnePlatzhalter: query.get("ohnePlatzhalter") ?? undefined,
      nurBesetzte: query.get("nurBesetzte") ?? undefined,
    });
    if (!parsed.success) {
      return fehlerAntwort(parsed.error.issues[0]?.message || "Ungültige Abfrageparameter.", 400);
    }

    const { planId, variante, format, ohnePlatzhalter, nurBesetzte } = parsed.data;
    const abzug = ladePlanAbzugAusDb(conn.db);

    const plan = abzug.planstaende.find((p) => p.plan_id === planId && p.art !== "Variante");
    if (!plan) {
      return fehlerAntwort(`Planstand nicht gefunden: ${planId}`, 404);
    }

    let zuteilungenOverride: ZuteilungRec[] | undefined;
    if (variante) {
      if (plan.art !== "Planung") {
        return fehlerAntwort("Varianten sind nur für Planstände im Status „Planung“ zulässig.", 400);
      }
      const varPlan = abzug.planstaende.find(
        (p) => p.plan_id === variante && p.art === "Variante" && p.basis_plan_id === plan.plan_id,
      );
      if (!varPlan) {
        return fehlerAntwort(`Variante nicht gefunden: ${variante}`, 404);
      }
      zuteilungenOverride = wendeDeltaVarianteAn(abzug, varPlan.plan_id);
    }

    const exportDaten = erzeugeUntisGpu002Export(abzug, plan.plan_id, {
      ohnePlatzhalter,
      nurBesetzte,
      zuteilungenOverride,
    });

    if (format === "txt") {
      return new NextResponse(exportDaten.csvText, {
        status: 200,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Disposition": `attachment; filename="${exportDaten.dateiname}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      });
    }

    const vorschauCsvZeilen = exportDaten.csvText
      ? exportDaten.csvText.trimEnd().split("\r\n").slice(0, 15)
      : [];

    return NextResponse.json(
      {
        ok: true,
        planId: exportDaten.planId,
        halbjahr: exportDaten.halbjahr,
        schuljahr: exportDaten.schuljahr,
        dateiname: exportDaten.dateiname,
        zeilenAnzahl: exportDaten.zeilenAnzahl,
        lerngruppenAnzahl: exportDaten.lerngruppenAnzahl,
        ausgelassenUnbesetzt: exportDaten.ausgelassenUnbesetzt,
        ausgelassenPlatzhalter: exportDaten.ausgelassenPlatzhalter,
        warnungen: exportDaten.warnungen,
        vorschauZeilen: exportDaten.zeilen.slice(0, 50),
        vorschauCsvZeilen,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  },
);

export async function GET(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  return bearbeiteUntisGet(req, { params: Promise.resolve(undefined) });
}
