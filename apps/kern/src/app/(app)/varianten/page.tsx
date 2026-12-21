import Link from "next/link";
import { eq } from "drizzle-orm";
import { planstand } from "@fachwerk/schema";
import {
  ermittleWirksameZuteilungen,
  ladePlanAbzugAusDb,
  vergleicheVarianteMitHauptplan,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { VariantenClient } from "./VariantenClient";

export const dynamic = "force-dynamic";

export default async function VariantenPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; variante?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);

  // P2-2: Kein stiller Wechsel auf einen anderen Planstand – nutzt exakt dieselbe Plan-Auflösung wie AppShell!
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.plan) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Delta-Variantenvergleich</h1>
        <p className="mt-2 text-sm text-slate-600">Es ist noch kein Planstand vorhanden.</p>
      </div>
    );
  }

  if (ctx.plan.art !== "Planung") {
    const planungsPlaene = abzug.planstaende.filter((p) => p.art === "Planung");
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        {ctx.kontextHinweis && (
          <div role="status" className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
            {ctx.kontextHinweis}
          </div>
        )}
        <h1 className="text-xl font-semibold text-slate-900">
          Varianten gelten nur für Planungsstände
        </h1>
        <p className="text-sm text-slate-600">
          Der aktuell gewählte Planstand <strong>{ctx.plan.halbjahr}</strong> hat den Status{" "}
          <strong>{ctx.plan.art}</strong>. Arbeitsvarianten lassen sich ausschließlich für Planstände mit
          Status <strong>Planung</strong> anlegen und vergleichen.
        </p>
        {planungsPlaene.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {planungsPlaene.map((p) => (
              <Link
                key={p.plan_id}
                href={`/varianten?plan=${encodeURIComponent(p.plan_id)}`}
                className="rounded bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                Zu Planungsstand {p.halbjahr} wechseln
              </Link>
            ))}
          </div>
        )}
      </div>
    );
  }

  const basisRow = db.select().from(planstand).where(eq(planstand.plan_id, ctx.plan.plan_id)).all()[0];
  const partnerPlan = ctx.plan.partner_plan_id
    ? (abzug.planstaende.find((p) => p.plan_id === ctx.plan!.partner_plan_id) ?? null)
    : null;
  const hj1Plan = ctx.plan.halbjahr.endsWith("-1")
    ? ctx.plan
    : partnerPlan?.halbjahr.endsWith("-1")
      ? partnerPlan
      : ctx.plan;
  const hj2Plan = ctx.plan.halbjahr.endsWith("-2")
    ? ctx.plan
    : partnerPlan?.halbjahr.endsWith("-2")
      ? partnerPlan
      : null;

  const varianten = ctx.variantenFuerPlan.map((v) => ({
    plan_id: v.plan_id,
    bezeichnung: v.bezeichnung,
    anzahl_deltas: abzug.variante_aenderungen.filter((d) => d.variante_plan_id === v.plan_id).length,
  }));

  // P2-2: Keine implizite Varianten-Auswahl ohne ?variante-Parameter in der URL
  const vergleich = ctx.varianteId ? vergleicheVarianteMitHauptplan(abzug, ctx.varianteId) : null;

  const wirksam = ermittleWirksameZuteilungen(abzug, ctx.plan.plan_id);
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const hauptBesetzung = new Map<string, { person_id: string; gilt_ab: string; gilt_bis: string }>();
  for (const w of wirksam) {
    if (!w.zuteilung.doppelbesetzung && !hauptBesetzung.has(w.lerngruppe.lerngruppe_id)) {
      hauptBesetzung.set(w.lerngruppe.lerngruppe_id, {
        person_id: w.zuteilung.person_id,
        gilt_ab: w.zuteilung.gilt_ab,
        gilt_bis: w.zuteilung.gilt_bis,
      });
    }
  }

  const paarAb = hj1Plan.gilt_ab;
  const paarBis = hj2Plan ? hj2Plan.gilt_bis : hj1Plan.gilt_bis;

  const lerngruppen = abzug.lerngruppen
    .filter(
      (l) =>
        (l.plan_id === ctx.plan!.plan_id ||
          (ctx.plan!.partner_plan_id !== null && l.plan_id === ctx.plan!.partner_plan_id)) &&
        l.wochenstunden_ch > 0,
    )
    .map((l) => {
      const aufg = aufgById.get(l.aufgabe_id);
      const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
      const cur = hauptBesetzung.get(l.lerngruppe_id);
      return {
        lerngruppe_id: l.lerngruppe_id,
        label: `${f?.kuerzel ?? "?"} · ${l.jahrgang} ${l.bezeichnung} (${l.kursart}, ${l.gilt_in})`,
        wochenstunden_ch: l.wochenstunden_ch,
        gilt_in: l.gilt_in,
        aktuell_person_id: cur?.person_id ?? null,
        aktuell_person_kuerzel: cur ? (personById.get(cur.person_id)?.kuerzel ?? cur.person_id) : null,
        aktuell_gilt_ab: cur?.gilt_ab ?? (l.gilt_in === "nur 2. HJ" && hj2Plan ? hj2Plan.gilt_ab : paarAb),
        aktuell_gilt_bis: cur?.gilt_bis ?? (l.gilt_in === "nur 1. HJ" ? hj1Plan.gilt_bis : paarBis),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "de"));

  const personen = abzug.personen
    .filter((p) => p.personalgruppe === "Lehrkraft")
    .map((p) => ({ person_id: p.person_id, kuerzel: p.kuerzel, name: p.name }))
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Delta-Variantenvergleich</h1>
        <p className="mt-1 text-sm text-slate-600">
          Planungsstand <strong>{ctx.plan.halbjahr}</strong> (Version {basisRow?.version ?? 1}) · Änderungen
          werden als leichtgewichtige Deltas geführt und über das gesamte Jahrespaar verglichen.
        </p>
        <Link
          href={`/varianten/ausfall?plan=${encodeURIComponent(ctx.plan.plan_id)}`}
          className="mt-2 inline-block rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Ausfall einer Lehrkraft durchrechnen
        </Link>
      </div>

      <VariantenClient
        planId={ctx.plan.plan_id}
        planHalbjahr={ctx.plan.halbjahr}
        basisVersion={basisRow?.version ?? 1}
        hj1Range={{ ab: hj1Plan.gilt_ab, bis: hj1Plan.gilt_bis }}
        hj2Range={hj2Plan ? { ab: hj2Plan.gilt_ab, bis: hj2Plan.gilt_bis } : null}
        varianten={varianten}
        vergleich={vergleich}
        lerngruppen={lerngruppen}
        personen={personen}
      />
    </section>
  );
}
