import Link from "next/link";
import {
  berechneAusschreibungsgrundlagen,
  berechneFachbilanz,
  berechneFachDetail,
  berechneMehrjahresVorschau,
  ladePlanAbzugAusDb,
} from "@fachwerk/fach";
import { Kontexthinweis } from "@/components/AppShell";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { nachDringlichkeit } from "./ampel";
import { FaecherWorkspace } from "./FaecherWorkspace";

export const dynamic = "force-dynamic";

export default async function FaecherPage({
  searchParams,
}: {
  searchParams: Promise<{ [name in "plan" | "variante" | "fach" | "tab" | "szenario"]?: string }>;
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
  const selectedFachId =
    abzug.faecher.find((f) => f.fach_id === sp.fach)?.fach_id ??
    [...bilanzZeilen].sort(nachDringlichkeit)[0]?.fach_id ??
    null;

  const fachDetail = selectedFachId
    ? berechneFachDetail(abzug, ctx.plan.plan_id, selectedFachId, ctx.zuteilungenOverride)
    : null;

  const activeTab = sp.tab === "vorschau" || sp.tab === "ausschreibung" ? sp.tab : "bilanz";

  const vorschauOpt = {
    zuteilungenOverride: ctx.zuteilungenOverride,
    varianteBezeichnung: ctx.variante?.bezeichnung ?? null,
  };
  const eingabe = [abzug, ctx.plan.plan_id, selectedFachId ?? "", sp.szenario] as const;

  return (
    <section className="space-y-4">
      <Kontexthinweis text={ctx.kontextHinweis} />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Fächer & Vorschau</h1>
          <p className="mt-1 text-sm text-slate-600">
            Planstand <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art})
            {ctx.variante ? ` · Variante „${ctx.variante.bezeichnung}“` : ""} · Qualifikationsrangfolge:
            Lehrbefähigung &gt; Unterrichtserlaubnis &gt; Unterrichtspraxis &gt; fachfremd.
          </p>
        </div>
        {ctx.plan.art === "Planung" && (
          <Link
            href={`/varianten?plan=${encodeURIComponent(ctx.plan.plan_id)}${ctx.varianteId ? `&variante=${encodeURIComponent(ctx.varianteId)}` : ""}`}
            className="rounded border border-purple-300 bg-purple-50 px-3 py-1.5 text-xs font-medium text-purple-900 hover:bg-purple-100"
          >
            Delta-Varianten vergleichen / anlegen →
          </Link>
        )}
      </div>

      <FaecherWorkspace
        planId={ctx.plan.plan_id}
        varianteId={ctx.varianteId}
        bilanzZeilen={bilanzZeilen}
        selectedFachId={selectedFachId}
        fachDetail={fachDetail}
        activeTab={activeTab}
        vorschau={activeTab === "vorschau" ? berechneMehrjahresVorschau(...eingabe, 7, vorschauOpt) : null}
        ausschreibung={
          activeTab === "ausschreibung" ? berechneAusschreibungsgrundlagen(...eingabe, 3, vorschauOpt) : null
        }
      />
    </section>
  );
}
