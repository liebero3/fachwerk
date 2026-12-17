import Link from "next/link";
import { berechneFachbilanz, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { requireSchulleitung } from "@/lib/session";
import { FachbilanzTable } from "./FachbilanzTable";

export const dynamic = "force-dynamic";

export default async function FaecherPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const plaene = abzug.planstaende.filter((p) => p.art !== "Variante");
  const planId = sp.plan || plaene.find((p) => p.art === "gültig")?.plan_id || plaene[0]?.plan_id;

  if (!planId) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Fachbilanz noch leer</h1>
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

  const zeilen = berechneFachbilanz(abzug, planId);

  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Fachbilanz Ist & Fachpotenzial</h1>
        <p className="mt-1 text-sm text-slate-600">
          Planstand <strong>{planId}</strong> · Qualifikationsrangfolge: Lehrbefähigung &gt; Unterrichtserlaubnis
          &gt; Unterrichtspraxis &gt; fachfremd. Hinweis: Das <strong>Fachpotenzial</strong> ist eine Obergrenze
          (dieselben Stunden zählen auch im Zweitfach).
        </p>
      </div>
      <FachbilanzTable zeilen={zeilen} />
    </section>
  );
}
