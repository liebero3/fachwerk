import Link from "next/link";
import { redirect } from "next/navigation";
import { berechneUvWorkspace, hatRueckgaengigeUvAktion, ladePlanAbzugAusDb, lokalesDatumDe } from "@fachwerk/fach";
import { KontextHinweis } from "@/components/ui-formular";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { UvWorkspaceClient } from "./UvWorkspaceClient";

export const dynamic = "force-dynamic";

export default async function UvPage({
  searchParams,
}: {
  searchParams: Promise<{ [name in "plan" | "variante" | "schritt" | "sicht" | "fach" | "lg"]?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);

  const planungsPlaene = abzug.planstaende
    .filter((p) => p.art === "Planung")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr));
  // Ohne Planangabe führt die Seite zur ersten Planung; erst mit der Adresse zeigt auch die Kopfzeile diesen Planstand
  if (!sp.plan && planungsPlaene[0]) {
    redirect(`/uv?${new URLSearchParams({ ...sp, plan: planungsPlaene[0].plan_id })}`);
  }

  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);
  if (!ctx.planId) {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900">Unterrichtsverteilung</h1>
        <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Noch kein Planstand vorhanden. Bitte führen Sie zuerst einen{" "}
          <Link href="/import" className="font-medium text-blue-700 hover:underline">
            SVWS-Import oder Musterschul-Import
          </Link>{" "}
          durch.
        </div>
      </section>
    );
  }

  const ws = berechneUvWorkspace(abzug, ctx.planId, lokalesDatumDe(), {
    zuteilungenOverride: ctx.zuteilungenOverride,
    varianteBezeichnung: ctx.variante?.bezeichnung ?? null,
    hatRueckgaengig: !ctx.variante && hatRueckgaengigeUvAktion(conn, ctx.planId),
  });

  if (!ws) {
    return (
      <section className="space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900">Unterrichtsverteilung</h1>
        <p className="text-sm text-slate-600">Planstand konnte nicht geladen werden.</p>
      </section>
    );
  }

  const alleFaecher = abzug.faecher
    .filter((f) => f.aktiv)
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"))
    .map((f) => ({ fach_id: f.fach_id, kuerzel: f.kuerzel, bezeichnung: f.bezeichnung }));

  return (
    <section className="space-y-4">
      <KontextHinweis text={ctx.kontextHinweis} />
      <UvWorkspaceClient
        key={ctx.varianteId ?? ctx.planId}
        ws={ws}
        alleFaecher={alleFaecher}
        varianteId={ctx.varianteId}
        planungsPlaene={planungsPlaene.map(({ plan_id, halbjahr }) => ({ plan_id, halbjahr }))}
      />
    </section>
  );
}
