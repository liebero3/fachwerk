import { berechneAufgabenGvpWorkspace, ladePlanAbzugAusDb, lokalesDatumDe } from "@fachwerk/fach";
import { KeinPlanstand, KontextHinweis } from "@/components/ui-formular";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { AufgabenGvpWorkspace } from "./AufgabenGvpWorkspace";

export const dynamic = "force-dynamic";

export default async function AufgabenPage({
  searchParams,
}: {
  searchParams: Promise<{
    plan?: string;
    variante?: string;
    aufgabe?: string;
    tab?: string;
    filter?: string;
  }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.plan) {
    return (
      <KeinPlanstand titel="Aufgaben & Geschäftsverteilungsplan">
        Es ist noch kein Planstand vorhanden. Importieren Sie zuerst ein SVWS-Importpaket oder die Musterschule.
      </KeinPlanstand>
    );
  }

  const heute = lokalesDatumDe();
  const workspace = berechneAufgabenGvpWorkspace(abzug, ctx.plan.plan_id, heute, { conn: db });
  if (!workspace) {
    return <p className="text-sm text-slate-600">Planstand konnte nicht geladen werden.</p>;
  }

  return (
    <section className="space-y-4">
      <KontextHinweis text={ctx.kontextHinweis} />
      {ctx.variante && (
        <div role="status" className="rounded-lg border border-purple-300 bg-purple-50 px-4 py-2.5 text-xs text-purple-950">
          Aufgabenkatalog und GVP gelten für den Hauptplan <strong>{ctx.plan.halbjahr}</strong> – Änderungen am
          Aufgabenkatalog sind in Arbeitsvarianten gesperrt.
        </div>
      )}
      <AufgabenGvpWorkspace
        key={ctx.varianteId ?? ctx.plan.plan_id}
        initialWorkspace={workspace}
        istVariante={Boolean(ctx.variante)}
        initialAufgabeId={sp.aufgabe ?? null}
        initialTab={sp.tab ?? "baum"}
        initialFilter={sp.filter ?? "alle"}
      />
    </section>
  );
}
