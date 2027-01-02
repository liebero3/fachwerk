import Link from "next/link";
import { eq } from "drizzle-orm";
import { planstand } from "@fachwerk/schema";
import {
  ermittleJahrespaar,
  ermittleWirksameZuteilungen,
  holeJahrespaarLerngruppen,
  istGekoppeltesPlanungsPaar,
  ladePlanAbzugAusDb,
  standardZeitraumFuerLerngruppe,
  vergleicheVarianteMitHauptplan,
} from "@fachwerk/fach";
import { KontextHinweis } from "@/components/ui-formular";
import { lerngruppeMitJahrgang } from "@/lib/anzeige";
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
        <h1 className="text-xl font-semibold text-slate-900">Varianten vergleichen</h1>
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

  const { plan } = ctx;
  const basisVersion =
    db.select().from(planstand).where(eq(planstand.plan_id, plan.plan_id)).all()[0]?.version ?? 1;
  const paar = ermittleJahrespaar(abzug, plan.plan_id);
  const gekoppelt = Boolean(paar && istGekoppeltesPlanungsPaar(paar));
  const partnerGesperrtGrund =
    paar?.partner && !gekoppelt
      ? `Der Partner-Planstand ${paar.partner.halbjahr} hat bereits den Status „${paar.partner.art}“. Arbeitsvarianten können nur auf einem vollständig offenen Planungs-Jahrespaar angelegt werden.`
      : null;

  const varianten = ctx.variantenFuerPlan.map((v) => ({
    plan_id: v.plan_id,
    bezeichnung: v.bezeichnung,
    anzahl_deltas: abzug.variante_aenderungen.filter((d) => d.variante_plan_id === v.plan_id).length,
  }));

  if (partnerGesperrtGrund && varianten.length === 0) {
    const offenePlanungsPlaene = abzug.planstaende.filter((p) => {
      if (p.art !== "Planung") return false;
      const pPaar = ermittleJahrespaar(abzug, p.plan_id);
      return !pPaar?.partner || pPaar.partner.art === "Planung";
    });
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        <KontextHinweis text={ctx.kontextHinweis} />
        <h1 className="text-xl font-semibold text-slate-900">
          Varianten erfordern ein vollständig offenes Planungs-Jahrespaar
        </h1>
        <p className="text-sm text-slate-600">{partnerGesperrtGrund}</p>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/varianten/ausfall?plan=${encodeURIComponent(plan.plan_id)}`}
            className="rounded border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Ausfall einer Lehrkraft für {plan.halbjahr} durchrechnen
          </Link>
          {offenePlanungsPlaene.map((p) => (
            <Link
              key={p.plan_id}
              href={`/varianten?plan=${encodeURIComponent(p.plan_id)}`}
              className="rounded bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800"
            >
              Zu Planungsstand {p.halbjahr} wechseln
            </Link>
          ))}
        </div>
      </div>
    );
  }

  const jahrespaar = paar
    ? [paar.plan, ...(gekoppelt && paar.partner ? [paar.partner] : [])]
    : [plan];
  const hj1Plan = jahrespaar.find((p) => p.halbjahr.endsWith("-1")) ?? null;
  const hj2Plan = jahrespaar.find((p) => p.halbjahr.endsWith("-2")) ?? null;

  // P2-2: Keine implizite Varianten-Auswahl ohne ?variante-Parameter in der URL
  const vergleich = ctx.varianteId ? vergleicheVarianteMitHauptplan(abzug, ctx.varianteId) : null;

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const hauptBesetzung = new Map<string, { person_id: string; gilt_ab: string; gilt_bis: string }>();
  for (const { zuteilung, lerngruppe } of ermittleWirksameZuteilungen(abzug, plan.plan_id)) {
    if (!zuteilung.doppelbesetzung && !hauptBesetzung.has(lerngruppe.lerngruppe_id)) {
      hauptBesetzung.set(lerngruppe.lerngruppe_id, zuteilung);
    }
  }

  const paarLgs = paar ? holeJahrespaarLerngruppen(abzug, paar) : [];

  const lerngruppen = paarLgs
    .filter((l) => l.wochenstunden_ch > 0)
    .map((l) => {
      const aufg = aufgById.get(l.aufgabe_id);
      const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
      const cur = hauptBesetzung.get(l.lerngruppe_id);
      const stdZr = paar
        ? standardZeitraumFuerLerngruppe(l, paar)
        : { gilt_ab: plan.gilt_ab, gilt_bis: plan.gilt_bis };
      const rawAb = cur?.gilt_ab ?? stdZr.gilt_ab;
      const rawBis = cur?.gilt_bis ?? stdZr.gilt_bis;
      const giltAb = rawAb < stdZr.gilt_ab || rawAb > stdZr.gilt_bis ? stdZr.gilt_ab : rawAb;
      const giltBis = rawBis > stdZr.gilt_bis || rawBis < giltAb ? stdZr.gilt_bis : rawBis;
      return {
        lerngruppe_id: l.lerngruppe_id,
        label: `${f?.kuerzel ?? "?"} · ${lerngruppeMitJahrgang(l.jahrgang, l.bezeichnung)} (${l.kursart}, ${l.gilt_in})`,
        wochenstunden_ch: l.wochenstunden_ch,
        aktuell_person_id: cur?.person_id ?? null,
        aktuell_person_kuerzel: cur ? (personById.get(cur.person_id)?.kuerzel ?? cur.person_id) : null,
        aktuell_gilt_ab: giltAb,
        aktuell_gilt_bis: giltBis,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "de"));

  const personen = abzug.personen
    .filter((p) => p.personalgruppe === "Lehrkraft")
    .map((p) => ({ person_id: p.person_id, kuerzel: p.kuerzel, name: p.name }))
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  return (
    <section className="space-y-4">
      <KontextHinweis text={ctx.kontextHinweis} />
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Varianten vergleichen</h1>
        <p className="mt-1 text-sm text-slate-600">
          Planungsstand <strong>{plan.halbjahr}</strong> (Version {basisVersion}) ·{" "}
          {partnerGesperrtGrund
            ? partnerGesperrtGrund
            : gekoppelt
              ? "Eine Variante enthält nur ihre Abweichungen vom Hauptplan; verglichen werden beide Halbjahre."
              : "Eine Variante enthält nur ihre Abweichungen vom Hauptplan; verglichen wird das aktive Halbjahr."}
        </p>
        <Link
          href={`/varianten/ausfall?plan=${encodeURIComponent(ctx.plan.plan_id)}`}
          className="mt-2 inline-block rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Ausfall einer Lehrkraft durchrechnen
        </Link>
      </div>

      <VariantenClient
        key={plan.plan_id}
        planId={plan.plan_id}
        planHalbjahr={plan.halbjahr}
        basisVersion={basisVersion}
        planRange={{ ab: plan.gilt_ab, bis: plan.gilt_bis }}
        hj1Range={hj1Plan ? { ab: hj1Plan.gilt_ab, bis: hj1Plan.gilt_bis } : null}
        hj2Range={hj2Plan ? { ab: hj2Plan.gilt_ab, bis: hj2Plan.gilt_bis } : null}
        anlegenGesperrtHinweis={partnerGesperrtGrund}
        varianten={varianten}
        vergleich={vergleich}
        lerngruppen={lerngruppen}
        personen={personen}
      />
    </section>
  );
}
