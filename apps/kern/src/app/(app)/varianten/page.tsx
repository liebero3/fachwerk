import Link from "next/link";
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

  // Bevorzuge expliziten Planstand, sonst ersten Planungsstand (Varianten gelten nur für Planung!)
  const fallbackPlan =
    sp.plan ??
    abzug.planstaende.find((p) => p.art === "Planung")?.plan_id ??
    abzug.planstaende.find((p) => p.art === "gültig")?.plan_id;
  const ctx = loesePlanKontext(abzug, fallbackPlan, sp.variante);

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

  const varianten = ctx.variantenFuerPlan.map((v) => ({
    plan_id: v.plan_id,
    bezeichnung: v.bezeichnung,
    anzahl_deltas: abzug.variante_aenderungen.filter((d) => d.variante_plan_id === v.plan_id).length,
  }));

  const aktiveVarianteId = ctx.varianteId ?? varianten[0]?.plan_id ?? null;
  const vergleich = aktiveVarianteId ? vergleicheVarianteMitHauptplan(abzug, aktiveVarianteId) : null;

  // Optionen für das schnelle Test-Delta-Formular
  const wirksam = ermittleWirksameZuteilungen(abzug, ctx.plan.plan_id);
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const hauptBesetzung = new Map<string, string>();
  for (const w of wirksam) {
    if (!w.zuteilung.doppelbesetzung && !hauptBesetzung.has(w.lerngruppe.lerngruppe_id)) {
      hauptBesetzung.set(w.lerngruppe.lerngruppe_id, w.zuteilung.person_id);
    }
  }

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
      const curPid = hauptBesetzung.get(l.lerngruppe_id) ?? null;
      return {
        lerngruppe_id: l.lerngruppe_id,
        label: `${f?.kuerzel ?? "?"} · ${l.jahrgang} ${l.bezeichnung} (${l.kursart})`,
        wochenstunden_ch: l.wochenstunden_ch,
        aktuell_person_id: curPid,
        aktuell_person_kuerzel: curPid ? (personById.get(curPid)?.kuerzel ?? curPid) : null,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "de"));

  const personen = abzug.personen
    .filter((p) => p.personalgruppe === "Lehrkraft")
    .map((p) => ({ person_id: p.person_id, kuerzel: p.kuerzel, name: p.name }))
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Delta-Variantenvergleich</h1>
        <p className="mt-1 text-sm text-slate-600">
          Planungsstand <strong>{ctx.plan.halbjahr}</strong> · Änderungen werden als leichtgewichtige Deltas
          geführt und vor einer Übernahme gegen den Hauptplan verglichen.
        </p>
      </div>

      <VariantenClient
        planId={ctx.plan.plan_id}
        planHalbjahr={ctx.plan.halbjahr}
        planGiltAb={ctx.plan.gilt_ab}
        planGiltBis={ctx.plan.gilt_bis}
        varianten={varianten}
        vergleich={vergleich}
        lerngruppen={lerngruppen}
        personen={personen}
      />
    </section>
  );
}
