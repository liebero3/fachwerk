import Link from "next/link";
import { ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { requireSchulleitung } from "@/lib/session";
import { SzenarienClient } from "./SzenarienClient";

export const dynamic = "force-dynamic";

export default async function SzenarienPage() {
  await requireSchulleitung();
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);

  const bundles = (abzug.prognoseszenarien ?? []).map((sz) => ({
    szenario: sz,
    eingangsprognosen: (abzug.eingangsprognosen ?? [])
      .filter((e) => e.szenario_id === sz.szenario_id)
      .sort((a, b) => a.schuljahr.localeCompare(b.schuljahr)),
    uebergangsannahmen: (abzug.uebergangsannahmen ?? []).filter((u) => u.szenario_id === sz.szenario_id),
  }));

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Prognoseszenarien & Übergangsannahmen</h1>
          <p className="mt-1 text-sm text-slate-600">
            Steuern Eingangs-Zügigkeit, Oberstufen-Übergänge (mit additivem externen Zuzug) und
            Kurs-Richtgrößen für den Ganzkurs-Korridor in der Mehrjahresvorschau.
          </p>
        </div>
        <Link
          href="/system"
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          ← Zurück zu System
        </Link>
      </div>

      <SzenarienClient bundles={bundles} />
    </section>
  );
}
