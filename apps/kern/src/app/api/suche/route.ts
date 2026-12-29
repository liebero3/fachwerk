import { ladePlanAbzugAusDb } from "@fachwerk/fach";
import { leseRoute } from "@/lib/api-route";
import { loesePlanKontext } from "@/lib/plan-context";

export const dynamic = "force-dynamic";

export const GET = leseRoute({}, ({ conn, query }) => {
  const q = (query.get("q") ?? "").trim().toLowerCase();
  if (q.length < 1 || q.length > 80) return { treffer: [] };

  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, query.get("plan") ?? undefined, query.get("variante") ?? undefined);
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
      const aufgQs = new URLSearchParams(qs);
      aufgQs.set("aufgabe", a.aufgabe_id);
      treffer.push({
        typ: "aufgabe",
        titel: a.bezeichnung,
        untertitel:
          traeger.length > 0
            ? `Aufgabe · Träger: ${traeger.map((p) => p.kuerzel).join(", ")}`
            : `Aufgabe · ${a.gvp_bereich ?? a.art}`,
        href: `/aufgaben?${aufgQs.toString()}`,
      });
      if (treffer.length >= 18) break;
    }
  }

  if (ctx.plan && treffer.length < 22) {
    const partnerPlan = ctx.plan.partner_plan_id
      ? abzug.planstaende.find((p) => p.plan_id === ctx.plan!.partner_plan_id && p.art !== "Variante")
      : null;
    const koppelMitPartner = ctx.plan.art === "Planung" && partnerPlan?.art === "Planung";
    for (const lg of abzug.lerngruppen) {
      const imPaar =
        lg.plan_id === ctx.plan.plan_id ||
        (koppelMitPartner && lg.plan_id === partnerPlan!.plan_id);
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

  return { treffer: treffer.slice(0, 18) };
});
