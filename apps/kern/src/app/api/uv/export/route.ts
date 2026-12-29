import { NextResponse } from "next/server";
import {
  berechneWeg1Uebergabeliste,
  erzeugeWeg1UebergabelisteCsv,
  erzeugeWeg1UebergabelisteExcel,
  ladePlanAbzugAusDb,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { fachErrorResponse } from "@/lib/http";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const url = new URL(req.url);
  const reqPlan = url.searchParams.get("plan") ?? undefined;
  const reqVariante = url.searchParams.get("variante") ?? undefined;
  const format = url.searchParams.get("format") ?? "xlsx";
  const seitFassung = url.searchParams.get("seit_fassung") || undefined;

  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, reqPlan, reqVariante);
  if (!ctx.planId) {
    return NextResponse.json({ error: "Kein Planstand vorhanden." }, { status: 404 });
  }

  try {
    const daten = berechneWeg1Uebergabeliste(abzug, ctx.planId, {
      seitFassungId: seitFassung,
      zuteilungenOverride: ctx.zuteilungenOverride,
      conn,
    });

    if (format === "json") {
      return NextResponse.json({ ok: true, daten });
    }

    const safeSj = daten.schuljahr.replace(/[^0-9A-Za-z_-]/g, "-");
    const suffix = daten.delta_seit_fassung ? "-delta" : "";

    if (format === "csv") {
      const csv = erzeugeWeg1UebergabelisteCsv(daten);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="fachwerk-uebergabeliste-${safeSj}${suffix}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const { buffer, filename } = await erzeugeWeg1UebergabelisteExcel(daten);
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return fachErrorResponse(err, "Übergabeliste konnte nicht erzeugt werden.");
  }
}
