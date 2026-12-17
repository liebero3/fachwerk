import {
  wendeDeltaVarianteAn,
  type PlanAbzug,
  type PlanstandRec,
  type ZuteilungRec,
} from "@fachwerk/fach";

export interface AktiverPlanKontext {
  hauptPlaene: PlanstandRec[];
  plan: PlanstandRec | null;
  planId: string | null;
  variantenFuerPlan: PlanstandRec[];
  variante: PlanstandRec | null;
  varianteId: string | null;
  zuteilungenOverride: ZuteilungRec[] | undefined;
}

/**
 * Löst ?plan und ?variante konsistent auf.
 * Varianten sind ausschließlich für Planstände mit art === "Planung" zulässig.
 */
export function loesePlanKontext(
  abzug: PlanAbzug,
  requestedPlanId?: string,
  requestedVarianteId?: string,
): AktiverPlanKontext {
  const hauptPlaene = abzug.planstaende
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr));

  const plan =
    (requestedPlanId ? hauptPlaene.find((p) => p.plan_id === requestedPlanId) : undefined) ??
    hauptPlaene.find((p) => p.art === "gültig") ??
    hauptPlaene[0] ??
    null;

  if (!plan) {
    return {
      hauptPlaene,
      plan: null,
      planId: null,
      variantenFuerPlan: [],
      variante: null,
      varianteId: null,
      zuteilungenOverride: undefined,
    };
  }

  const variantenFuerPlan =
    plan.art === "Planung"
      ? abzug.planstaende
          .filter((p) => p.art === "Variante" && p.basis_plan_id === plan.plan_id)
          .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"))
      : [];

  const variante = requestedVarianteId
    ? (variantenFuerPlan.find((v) => v.plan_id === requestedVarianteId) ?? null)
    : null;

  const zuteilungenOverride = variante ? wendeDeltaVarianteAn(abzug, variante.plan_id) : undefined;

  return {
    hauptPlaene,
    plan,
    planId: plan.plan_id,
    variantenFuerPlan,
    variante,
    varianteId: variante?.plan_id ?? null,
    zuteilungenOverride,
  };
}
