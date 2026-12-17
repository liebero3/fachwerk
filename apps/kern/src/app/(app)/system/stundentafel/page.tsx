import Link from "next/link";
import {
  berechneStundentafelBedarfsVorschau,
  ladePlanAbzugAusDb,
  leiteStundentafelAusIstAb,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { StundentafelAssistent } from "./StundentafelAssistent";

export const dynamic = "force-dynamic";

export default async function StundentafelPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan);

  if (!ctx.plan) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Stundentafel ableiten</h1>
        <p className="mt-2 text-sm text-slate-600">
          Es ist noch kein Planstand importiert. Laden Sie zuerst ein SVWS-Importpaket oder die Musterschule.
        </p>
        <Link
          href="/import"
          className="mt-4 inline-block rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
        >
          Zum SVWS-Import
        </Link>
      </div>
    );
  }

  const partnerPlan = ctx.plan.partner_plan_id
    ? abzug.planstaende.find((p) => p.plan_id === ctx.plan!.partner_plan_id)
    : undefined;
  const gueltigAbDefault =
    partnerPlan && partnerPlan.gilt_ab < ctx.plan.gilt_ab ? partnerPlan.gilt_ab : ctx.plan.gilt_ab;

  const vorschlaege = leiteStundentafelAusIstAb(abzug, ctx.plan.plan_id);
  const bedarfsVorschau =
    ctx.plan.art === "Planung"
      ? berechneStundentafelBedarfsVorschau(
          abzug,
          ctx.plan.plan_id,
          gueltigAbDefault,
          vorschlaege.map((v) => ({
            aufgabe_id: v.aufgabe_id,
            jahrgang: v.jahrgang,
            wochenstunden_ch: v.vorgeschlagen_ch,
            halbjahre: v.halbjahre,
          })),
        )
      : [];

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            Erststart-Assistent: Stundentafel aus dem Ist ableiten
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Häufigste Wochenstunden je Fach und Sek-I-Jahrgang aus dem Klassenverband des Planstands{" "}
            <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art}, {vorschlaege.length} Vorschläge). Alle
            Werte lassen sich vor der Übernahme anpassen.
          </p>
        </div>
        <Link
          href={`/system?plan=${encodeURIComponent(ctx.plan.plan_id)}`}
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          ← Zurück zu System
        </Link>
      </div>

      {vorschlaege.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Im Planstand {ctx.plan.halbjahr} wurden keine Sek-I-Klassenverbands-Lerngruppen gefunden, aus denen
          eine Stundentafel abgeleitet werden könnte.
        </div>
      ) : (
        <StundentafelAssistent
          planId={ctx.plan.plan_id}
          planArt={ctx.plan.art}
          gueltigAbDefault={gueltigAbDefault}
          vorschlaege={vorschlaege}
          bedarfsVorschau={bedarfsVorschau}
        />
      )}
    </section>
  );
}
