import Link from "next/link";
import { berechneFachbilanz, berechneFachDetail, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { FaecherWorkspace } from "./FaecherWorkspace";

export const dynamic = "force-dynamic";

export default async function FaecherPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; variante?: string; fach?: string; tab?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.plan) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Fächer & Vorschau noch leer</h1>
        <p className="mt-2 text-sm text-slate-600">
          Importieren Sie zuerst ein SVWS-Importpaket oder laden Sie die Musterschule.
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

  const bilanzZeilen = berechneFachbilanz(abzug, ctx.plan.plan_id, ctx.zuteilungenOverride);
  const prio = { kritisch: 0, hinweis: 1, ok: 2 };
  const sortedForDefault = [...bilanzZeilen].sort(
    (a, b) =>
      prio[a.ampel] - prio[b.ampel] ||
      b.unbesetzt_ch - a.unbesetzt_ch ||
      b.fachfremd_ch - a.fachfremd_ch ||
      a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de"),
  );
  const selectedFachId =
    (sp.fach && abzug.faecher.some((f) => f.fach_id === sp.fach) ? sp.fach : null) ??
    sortedForDefault[0]?.fach_id ??
    null;

  const fachDetail = selectedFachId
    ? berechneFachDetail(abzug, ctx.plan.plan_id, selectedFachId, ctx.zuteilungenOverride)
    : null;

  const activeTab =
    sp.tab === "vorschau" || sp.tab === "ausschreibung" ? sp.tab : "bilanz";

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Fächer & Vorschau</h1>
        <p className="mt-1 text-sm text-slate-600">
          Planstand <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art})
          {ctx.variante ? ` · Variante „${ctx.variante.bezeichnung}“` : ""} · Qualifikationsrangfolge:
          Lehrbefähigung &gt; Unterrichtserlaubnis &gt; Unterrichtspraxis &gt; fachfremd.
        </p>
      </div>

      <FaecherWorkspace
        planId={ctx.plan.plan_id}
        varianteId={ctx.varianteId}
        bilanzZeilen={bilanzZeilen}
        selectedFachId={selectedFachId}
        fachDetail={fachDetail}
        activeTab={activeTab}
      />
    </section>
  );
}
