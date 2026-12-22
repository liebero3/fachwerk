import { berechneSekretariatWorkspace, ladePlanAbzugAusDb, lokalesDatumDe } from "@fachwerk/fach";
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
  const session = await requireSekretariatOderSchulleitung();
  const role = (session.user as { role?: string }).role ?? "schulleitung";
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan);
  const heute = lokalesDatumDe();
  const workspace = berechneSekretariatWorkspace(abzug, ctx.plan?.plan_id ?? null, heute, {
    nurGueltigeAufgaben: role === "sekretariat",
  });

  return (
    <section className="space-y-4">
      <SekretariatClient
        key={ctx.plan?.plan_id}
        heute={heute}
        initialWorkspace={workspace}
        initialTab={sp.tab === "svws" ? "svws" : "nachweise"}
      />
    </section>
  );
}
