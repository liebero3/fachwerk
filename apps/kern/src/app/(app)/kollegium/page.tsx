import { berechneKollegiumListe, berechneKollegiumStufe3Daten, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { KeinPlanstand, KontextHinweis } from "@/components/ui-formular";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { KollegiumStufe3Workspace } from "./KollegiumStufe3Workspace";

export const dynamic = "force-dynamic";

export default async function KollegiumPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; variante?: string; tab?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.plan) {
    return (
      <KeinPlanstand titel="Kollegiumsliste noch leer">
        Es ist noch kein Planstand importiert. Laden Sie zuerst ein SVWS-Importpaket oder die Musterschule.
      </KeinPlanstand>
    );
  }

  const heute = new Date().toISOString().slice(0, 10);
  const zeilen = berechneKollegiumListe(abzug, ctx.plan.plan_id, ctx.zuteilungenOverride);
  const stufe3 = berechneKollegiumStufe3Daten(abzug, ctx.plan.plan_id, heute, ctx.zuteilungenOverride)!;
  const wechselCount = zeilen.filter((z) => z.wechsel_im_halbjahr).length;
  const befristetCount = zeilen.filter((z) => z.befristet_bis !== null).length;

  return (
    <section className="space-y-4">
      <KontextHinweis text={ctx.kontextHinweis} />
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">
          Kollegium – Personaltableau, Belastungsbilanz & Übergaben
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Planstand <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art})
          {ctx.variante ? ` · Variante „${ctx.variante.bezeichnung}“` : ""} · {zeilen.length} Personen ·{" "}
          {befristetCount} befristet · {wechselCount} Wechsel im Halbjahr. Klick auf eine Zeile öffnet das
          Personenblatt in der Schublade.
        </p>
      </div>
      <KollegiumStufe3Workspace
        zeilen={zeilen}
        stufe3={stufe3}
        planId={ctx.plan.plan_id}
        varianteId={ctx.varianteId}
        initialTab={sp.tab ?? "liste"}
      />
    </section>
  );
}
