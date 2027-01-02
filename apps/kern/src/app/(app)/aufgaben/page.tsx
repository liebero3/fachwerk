import Link from "next/link";
import { berechneAufgabenGvpWorkspace, ladePlanAbzugAusDb, lokalesDatumDe } from "@fachwerk/fach";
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
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Aufgaben & Geschäftsverteilungsplan</h1>
        <p className="mt-2 text-sm text-slate-600">
          Es ist noch kein Planstand vorhanden. Importieren Sie zuerst ein SVWS-Importpaket oder die Musterschule.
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

  const heute = lokalesDatumDe();
  const workspace = berechneAufgabenGvpWorkspace(abzug, ctx.plan.plan_id, heute, { conn: db });
  if (!workspace) {
    return <p className="text-sm text-slate-600">Planstand konnte nicht geladen werden.</p>;
  }

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      {ctx.variante && (
        <div role="status" className="rounded-lg border border-purple-300 bg-purple-50 px-4 py-2.5 text-xs text-purple-950">
          Aufgabenkatalog und GVP gelten für den Hauptplan <strong>{ctx.plan.halbjahr}</strong> – Änderungen am
          Aufgabenkatalog sind in Arbeitsvarianten gesperrt.
        </div>
      )}
      <AufgabenGvpWorkspace
        initialWorkspace={workspace}
        istVariante={Boolean(ctx.variante)}
        initialAufgabeId={sp.aufgabe ?? null}
        initialTab={sp.tab ?? "baum"}
        initialFilter={sp.filter ?? "alle"}
      />
    </section>
  );
}
