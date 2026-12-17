import Link from "next/link";
import { berechneUvWorkspace, hatRueckgaengigeUvAktion, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { UvWorkspaceClient } from "./UvWorkspaceClient";
import type { AbgleichSicht } from "./Schritt5Abgleich";

export const dynamic = "force-dynamic";

export default async function UvPage({
  searchParams,
}: {
  searchParams: Promise<{
    plan?: string;
    variante?: string;
    schritt?: string;
    sicht?: string;
    fach?: string;
    lg?: string;
  }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);

  // Wenn kein ?plan angegeben ist, bevorzuge den ersten Planungs-Stand (falls vorhanden), sonst Standard
  const planungsPlaene = abzug.planstaende
    .filter((p) => p.art === "Planung")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr));
  const defaultPlanId = sp.plan ?? planungsPlaene[0]?.plan_id;

  const ctx = loesePlanKontext(abzug, defaultPlanId, sp.variante);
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

  const heute = new Date().toISOString().slice(0, 10);
  const ws = berechneUvWorkspace(abzug, ctx.planId, heute, {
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

  const parsedSchritt = Number.parseInt(sp.schritt ?? "", 10);
  const initialSchritt =
    parsedSchritt >= 1 && parsedSchritt <= 6 ? parsedSchritt : sp.lg ? 5 : ws.ist_planung ? 5 : 1;
  const validSichten: AbgleichSicht[] = ["konflikte", "tafel", "kurse", "lehrkraefte"];
  const initialSicht: AbgleichSicht = validSichten.includes(sp.sicht as AbgleichSicht)
    ? (sp.sicht as AbgleichSicht)
    : "konflikte";
  const initialFachId =
    sp.fach && ws.faecher.some((f) => f.fach_id === sp.fach)
      ? sp.fach
      : ws.faecher[0]?.fach_id ?? "";
  const initialLgId =
    sp.lg && ws.lerngruppen.some((l) => l.lerngruppe_id === sp.lg) ? sp.lg : null;

  const alleFaecher = abzug.faecher
    .filter((f) => f.aktiv)
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"))
    .map((f) => ({ fach_id: f.fach_id, kuerzel: f.kuerzel, bezeichnung: f.bezeichnung }));

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      <UvWorkspaceClient
        ws={ws}
        alleFaecher={alleFaecher}
        varianteId={ctx.varianteId}
        initialSchritt={initialSchritt}
        initialSicht={initialSicht}
        initialFachId={initialFachId}
        initialLgId={initialLgId}
        planungsPlaene={planungsPlaene.map((p) => ({
          plan_id: p.plan_id,
          halbjahr: p.halbjahr,
          bezeichnung: p.bezeichnung,
        }))}
      />
    </section>
  );
}
