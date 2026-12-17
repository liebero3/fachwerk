import { planstand, schule_einstellung } from "@fachwerk/schema";
import { AppShell, type ShellPlanOption, type ShellVarianteOption } from "@/components/AppShell";
import { getKernConnection } from "@/lib/db";
import { isTwoFactorRequired, requireSekretariatOderSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  // Layout erlaubt Zugriff auf /system zur 2FA-Ersteinrichtung; jede Fachseite prüft ihre Rolle selbst.
  const session = await requireSekretariatOderSchulleitung({ allowWithoutTwoFactor: true });
  const u = session.user as { name: string; role?: string; twoFactorEnabled?: boolean };
  const userRole = u.role ?? "schulleitung";
  const twoFactorEnabled = Boolean(u.twoFactorEnabled);
  const twoFactorPending = isTwoFactorRequired() && !twoFactorEnabled;

  // P2-1: Solange 2FA nicht erfüllt ist, keinerlei Schulnamen, Planstände oder Variantennamen ausliefern!
  if (twoFactorPending) {
    return (
      <AppShell
        schuleName="Fachwerk"
        uebungsdatenAktiv={false}
        userName={session.user.name}
        userRole={userRole}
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

  const plaene: ShellPlanOption[] = allePlaene
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr))
    .map((p) => ({
      plan_id: p.plan_id,
      halbjahr: p.halbjahr,
      art: p.art,
      partner_plan_id: p.partner_plan_id,
      bezeichnung: p.bezeichnung,
    }));

  const planArtById = new Map(plaene.map((p) => [p.plan_id, p.art]));
  // Sekretariat erhält keine Schulleitungs-Variantennamen
  const varianten: ShellVarianteOption[] =
    userRole === "schulleitung"
      ? allePlaene
          .filter(
            (p) =>
              p.art === "Variante" &&
              p.basis_plan_id !== null &&
              planArtById.get(p.basis_plan_id) === "Planung",
          )
          .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"))
          .map((v) => ({
            plan_id: v.plan_id,
            basis_plan_id: v.basis_plan_id!,
            halbjahr: v.halbjahr,
            bezeichnung: v.bezeichnung,
          }))
      : [];

  const standardPlan = plaene.find((p) => p.art === "gültig")?.plan_id ?? plaene[0]?.plan_id ?? null;

  return (
    <AppShell
      schuleName={einstellung?.schulname ?? "Noch nicht eingerichtet"}
      uebungsdatenAktiv={einstellung?.uebungsdaten_aktiv ?? false}
      userName={session.user.name}
      userRole={userRole}
      plaene={plaene}
      varianten={varianten}
      aktiverPlanId={standardPlan}
    >
      {children}
    </AppShell>
  );
}
