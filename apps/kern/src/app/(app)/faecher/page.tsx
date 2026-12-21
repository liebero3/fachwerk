import Link from "next/link";
import {
  berechneAusschreibungsgrundlagen,
  berechneFachbilanz,
  berechneFachDetail,
  berechneMehrjahresVorschau,
  ladePlanAbzugAusDb,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { nachDringlichkeit } from "./ampel";
import { AusschreibungPanel } from "./AusschreibungPanel";
import { FaecherWorkspace } from "./FaecherWorkspace";
import { MehrjahresVorschauPanel } from "./MehrjahresVorschauPanel";

export const dynamic = "force-dynamic";

export default async function FaecherPage({
  searchParams,
}: {
  searchParams: Promise<{
    plan?: string;
    variante?: string;
    fach?: string;
    tab?: string;
    szenario?: string;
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

  let extraTabContent: React.ReactNode = null;
  if (selectedFachId && activeTab !== "bilanz") {
    const kontext = { planId: ctx.plan.plan_id, varianteId: ctx.varianteId };
    const vorschauOpt = {
      zuteilungenOverride: ctx.zuteilungenOverride,
      varianteBezeichnung: ctx.variante?.bezeichnung ?? null,
    };
    const eingabe = [abzug, ctx.plan.plan_id, selectedFachId, sp.szenario] as const;
    if (activeTab === "vorschau") {
      const daten = berechneMehrjahresVorschau(...eingabe, 7, vorschauOpt);
      extraTabContent = daten && <MehrjahresVorschauPanel daten={daten} {...kontext} />;
    } else {
      const daten = berechneAusschreibungsgrundlagen(...eingabe, 3, vorschauOpt);
      extraTabContent = daten && <AusschreibungPanel daten={daten} {...kontext} />;
    }
  }

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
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
        extraTabContent={extraTabContent}
      />
    </section>
  );
}
