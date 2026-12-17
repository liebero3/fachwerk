import { planstand, schule_einstellung } from "@fachwerk/schema";
import { AppShell } from "@/components/AppShell";
import { getKernConnection } from "@/lib/db";
import { requireSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  // Layout erlaubt Zugriff auf /system zur 2FA-Ersteinrichtung; jede Fachseite prüft requireSchulleitung() selbst.
  const session = await requireSchulleitung({ allowWithoutTwoFactor: true });
  const { db } = getKernConnection();
  const einstellung = db.select().from(schule_einstellung).limit(1).all()[0];
  const plaene = db
    .select({
      plan_id: planstand.plan_id,
      halbjahr: planstand.halbjahr,
      art: planstand.art,
      bezeichnung: planstand.bezeichnung,
    })
    .from(planstand)
    .all()
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr));

  const standardPlan = plaene.find((p) => p.art === "gültig")?.plan_id ?? plaene[0]?.plan_id ?? null;

  return (
    <AppShell
      schuleName={einstellung?.schulname ?? "Noch nicht eingerichtet"}
      uebungsdatenAktiv={einstellung?.uebungsdaten_aktiv ?? false}
      userName={session.user.name}
      plaene={plaene}
      aktiverPlanId={standardPlan}
    >
      {children}
    </AppShell>
  );
}
