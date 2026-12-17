import Link from "next/link";
import { berechneKollegiumListe, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { KollegiumTable } from "./KollegiumTable";

export const dynamic = "force-dynamic";

export default async function KollegiumPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; variante?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.plan) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Kollegiumsliste noch leer</h1>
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

  const zeilen = berechneKollegiumListe(abzug, ctx.plan.plan_id, ctx.zuteilungenOverride);
  const wechselCount = zeilen.filter((z) => z.wechsel_im_halbjahr).length;
  const befristetCount = zeilen.filter((z) => z.befristet_bis !== null).length;

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">
          Kollegium – Personaltableau, Befristungen & Wechsel im Halbjahr
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Planstand <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art})
          {ctx.variante ? ` · Variante „${ctx.variante.bezeichnung}“` : ""} · {zeilen.length} Personen ·{" "}
          {befristetCount} befristet · {wechselCount} Wechsel im Halbjahr. Klick auf eine Zeile öffnet das
          Personenblatt in der Schublade.
        </p>
      </div>
      <KollegiumTable zeilen={zeilen} planId={ctx.plan.plan_id} varianteId={ctx.varianteId} />
    </section>
  );
}
