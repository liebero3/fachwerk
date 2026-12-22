import { planstand, schule_einstellung } from "@fachwerk/schema";
import { AppShell } from "@/components/AppShell";
import { getKernConnection } from "@/lib/db";
import { isTwoFactorRequired, requireSekretariatOderSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  // Layout erlaubt Zugriff auf /system zur 2FA-Ersteinrichtung; jede Fachseite prüft ihre Rolle selbst.
  const session = await requireSekretariatOderSchulleitung({ allowWithoutTwoFactor: true });
  const u = session.user as { name: string; role?: string; twoFactorEnabled?: boolean };
  const benutzer = { userName: session.user.name, userRole: u.role ?? "schulleitung" };
  const twoFactorPending = isTwoFactorRequired() && !u.twoFactorEnabled;

  // P2-1: Solange 2FA nicht erfüllt ist, keinerlei Schulnamen, Planstände oder Variantennamen ausliefern!
  if (twoFactorPending) {
    return (
      <AppShell
        schuleName="Fachwerk"
        uebungsdatenAktiv={false}
        {...benutzer}
        plaene={[]}
        varianten={[]}
        aktiverPlanId={null}
      >
        {children}
      </AppShell>
    );
  }

  const { db } = getKernConnection();
  const einstellung = db.select().from(schule_einstellung).limit(1).all()[0];
  const allePlaene = db
    .select({
      plan_id: planstand.plan_id,
      halbjahr: planstand.halbjahr,
      art: planstand.art,
      basis_plan_id: planstand.basis_plan_id,
      partner_plan_id: planstand.partner_plan_id,
      bezeichnung: planstand.bezeichnung,
    })
    .from(planstand)
    .all();

  const plaene = allePlaene
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr));
  const planungen = new Set(plaene.filter((p) => p.art === "Planung").map((p) => p.plan_id));
  // Sekretariat erhält keine Schulleitungs-Variantennamen
  const varianten = allePlaene
    .filter((p) => benutzer.userRole === "schulleitung" && p.art === "Variante" && planungen.has(p.basis_plan_id ?? ""))
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const standardPlan = plaene.find((p) => p.art === "gültig")?.plan_id ?? plaene[0]?.plan_id ?? null;

  return (
    <AppShell
      schuleName={einstellung?.schulname ?? "Noch nicht eingerichtet"}
      uebungsdatenAktiv={einstellung?.uebungsdaten_aktiv ?? false}
      {...benutzer}
      plaene={plaene}
      varianten={varianten}
      aktiverPlanId={standardPlan}
    >
      {children}
    </AppShell>
  );
}
