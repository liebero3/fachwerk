import { NextResponse } from "next/server";
import {
  erzeugeGvpAusgabeDaten,
  erzeugeGvpCsv,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
  type GvpAusgabeProfil,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { fachErrorResponse } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  try {
    const url = new URL(req.url);
    const profilRaw = url.searchParams.get("profil") ?? "struktur";
    if (profilRaw !== "struktur" && profilRaw !== "kollegium" && profilRaw !== "vollfassung") {
      return NextResponse.json(
        { error: "Ungültiges GVP-Profil. Zulässig: struktur, kollegium, vollfassung." },
        { status: 400 },
      );
    }
    const profil: GvpAusgabeProfil = profilRaw;
    const format = url.searchParams.get("format") ?? "json";
    const fassungId = url.searchParams.get("fassung") || null;
    const anrParam = url.searchParams.get("anrechnung");
    const anrechnungAnzeigen =
      anrParam === "1" ? true : anrParam === "0" ? false : undefined;

    const conn = getKernConnection();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const fassungObj = fassungId
      ? (abzug.gvp_fassungen ?? []).find((f) => f.fassung_id === fassungId) ?? null
      : null;
    const planId =
      url.searchParams.get("plan") ||
      fassungObj?.plan_id ||
      abzug.planstaende.find((p) => p.art === "gültig")?.plan_id ||
      abzug.planstaende.find((p) => p.art !== "Variante")?.plan_id ||
      abzug.planstaende[0]?.plan_id;
    if (!planId && !fassungId) {
      return NextResponse.json({ error: "Kein Planstand vorhanden." }, { status: 404 });
    }

    const ausgabe = erzeugeGvpAusgabeDaten(abzug, planId ?? "", profil, {
      fassungId,
      anrechnungAnzeigen,
      heuteIso: lokalesDatumDe(),
      conn,
    });

    if (format === "csv") {
      const csv = erzeugeGvpCsv(ausgabe);
      const slug = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_").replace(/_+/g, "_");
      const vertraulichSuffix = profil === "vollfassung" ? "-VERTRAULICH" : "";
      const safeName = `gvp-${profil}${vertraulichSuffix}-${slug(ausgabe.halbjahr)}-${slug(ausgabe.versionsnummer)}-${slug(ausgabe.stand)}.csv`;
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${safeName}"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return NextResponse.json({ ok: true, ausgabe });
  } catch (err) {
    return fachErrorResponse(err, "GVP-Ausgabe konnte nicht erzeugt werden.");
  }
}
