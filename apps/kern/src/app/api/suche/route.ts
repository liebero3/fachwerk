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

  const treffer: Array<{
    typ: "person" | "fach" | "aufgabe" | "lerngruppe";
    titel: string;
    untertitel: string;
    href: string;
  }> = [];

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
    if (treffer.length >= 8) break;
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
    if (treffer.length >= 13) break;
  }

  // P2-12: Aufgaben & Lerngruppen ebenfalls durchsuchen
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const aufgById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));

  if (ctx.planId && treffer.length < 18) {
    for (const a of abzug.aufgaben) {
      if (a.art === "Unterricht") continue;
      const full = `${a.bezeichnung} ${a.gvp_bereich ?? ""}`.toLowerCase();
      if (!full.includes(q)) continue;
      const traeger = abzug.einsaetze
        .filter((e) => e.plan_id === ctx.planId && e.aufgabe_id === a.aufgabe_id)
        .map((e) => personById.get(e.person_id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p));
      const targetHref = traeger[0]
        ? `/kollegium/${encodeURIComponent(traeger[0].person_id)}${suffix}`
        : `/kollegium${suffix}`;
      treffer.push({
        typ: "aufgabe",
        titel: a.bezeichnung,
        untertitel:
          traeger.length > 0
            ? `Aufgabe · Träger: ${traeger.map((p) => p.kuerzel).join(", ")}`
            : `Aufgabe · ${a.gvp_bereich ?? a.art}`,
        href: targetHref,
      });
      if (treffer.length >= 18) break;
    }
  }

  if (ctx.plan && treffer.length < 22) {
    for (const lg of abzug.lerngruppen) {
      const imPaar =
        lg.plan_id === ctx.plan.plan_id ||
        (ctx.plan.partner_plan_id !== null && lg.plan_id === ctx.plan.partner_plan_id);
      if (!imPaar) continue;
      const aufg = aufgById.get(lg.aufgabe_id);
      const full = `${lg.bezeichnung} ${lg.jahrgang} ${lg.kursart} ${aufg?.bezeichnung ?? ""}`.toLowerCase();
      if (!full.includes(q)) continue;
      const uvQs = new URLSearchParams(qs);
      uvQs.set("schritt", "5");
      uvQs.set("lg", lg.lerngruppe_id);
      treffer.push({
        typ: "lerngruppe",
        titel: `${lg.bezeichnung} (${aufg?.bezeichnung ?? lg.aufgabe_id})`,
        untertitel: `Lerngruppe · Jg. ${lg.jahrgang} · ${lg.kursart}`,
        href: `/uv?${uvQs.toString()}`,
      });
      if (treffer.length >= 22) break;
    }
  }

  return NextResponse.json({ ok: true, treffer: treffer.slice(0, 18) });
}
