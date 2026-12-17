import { berechneSekretariatWorkspace, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSekretariatOderSchulleitung } from "@/lib/session";
import { SekretariatClient } from "./SekretariatClient";

export const dynamic = "force-dynamic";

export default async function SekretariatPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; tab?: string }>;
}) {
  await requireSekretariatOderSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan);
  const heute = new Date().toISOString().slice(0, 10);
  const workspace = berechneSekretariatWorkspace(abzug, ctx.plan?.plan_id ?? null, heute);

  return (
    <section className="space-y-4">
      <SekretariatClient
        initialWorkspace={workspace}
        initialTab={sp.tab === "svws" ? "svws" : "nachweise"}
      />
    </section>
  );
}
