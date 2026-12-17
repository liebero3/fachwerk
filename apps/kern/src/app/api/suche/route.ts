import { NextResponse } from "next/server";
import { ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  if (q.length < 1 || q.length > 80) {
    return NextResponse.json({ ok: true, treffer: [] });
  }

  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(
    abzug,
    url.searchParams.get("plan") ?? undefined,
    url.searchParams.get("variante") ?? undefined,
  );
  const qs = new URLSearchParams();
  if (ctx.planId) qs.set("plan", ctx.planId);
  if (ctx.varianteId) qs.set("variante", ctx.varianteId);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";

  const treffer: Array<{ typ: "person" | "fach" | "aufgabe"; titel: string; untertitel: string; href: string }> = [];

  for (const p of abzug.personen) {
    const full = `${p.kuerzel} ${p.name} ${p.vorname}`.toLowerCase();
    if (full.includes(q)) {
      treffer.push({
        typ: "person",
        titel: `${p.kuerzel} – ${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
        untertitel: `${p.personalgruppe}${p.status ? ` · ${p.status}` : ""}`,
        href: `/kollegium/${encodeURIComponent(p.person_id)}${suffix}`,
      });
    }
    if (treffer.length >= 12) break;
  }

  for (const f of abzug.faecher) {
    if (!f.aktiv) continue;
    const full = `${f.kuerzel} ${f.bezeichnung} ${f.faechergruppe}`.toLowerCase();
    if (full.includes(q)) {
      const fQs = new URLSearchParams(qs);
      fQs.set("fach", f.fach_id);
      treffer.push({
        typ: "fach",
        titel: `${f.kuerzel} – ${f.bezeichnung}`,
        untertitel: f.faechergruppe || "Fach",
        href: `/faecher?${fQs.toString()}`,
      });
    }
    if (treffer.length >= 20) break;
  }

  return NextResponse.json({ ok: true, treffer: treffer.slice(0, 15) });
}
