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
  kontextHinweis: string | null;
}

/**
 * Löst ?plan und ?variante konsistent auf.
 * Varianten sind ausschließlich für Planstände mit art === "Planung" zulässig.
 * Ungültige URL-Parameter werden nicht still ignoriert, sondern über `kontextHinweis` gemeldet (P2-2).
 */
export function loesePlanKontext(
  abzug: PlanAbzug,
  requestedPlanId?: string,
  requestedVarianteId?: string,
): AktiverPlanKontext {
  const hauptPlaene = abzug.planstaende
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr));

  const standardPlan = hauptPlaene.find((p) => p.art === "gültig") ?? hauptPlaene[0] ?? null;
  const hinweise: string[] = [];

  let plan = standardPlan;
  if (requestedPlanId) {
    const gefunden = hauptPlaene.find((p) => p.plan_id === requestedPlanId);
    if (gefunden) {
      plan = gefunden;
    } else if (standardPlan) {
      hinweise.push(
        `Angeforderter Planstand „${requestedPlanId}“ existiert nicht – Anzeige erfolgt für ${standardPlan.halbjahr}.`,
      );
    }
  }

  if (!plan) {
    return {
      hauptPlaene,
      plan: null,
      planId: null,
      variantenFuerPlan: [],
      variante: null,
      varianteId: null,
      zuteilungenOverride: undefined,
      kontextHinweis: hinweise.length > 0 ? hinweise.join(" ") : null,
    };
  }

  const variantenFuerPlan =
    plan.art === "Planung"
      ? abzug.planstaende
          .filter((p) => p.art === "Variante" && p.basis_plan_id === plan.plan_id)
          .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"))
      : [];

  let variante: PlanstandRec | null = null;
  if (requestedVarianteId) {
    const gefVar = variantenFuerPlan.find((v) => v.plan_id === requestedVarianteId) ?? null;
    if (gefVar) {
      variante = gefVar;
    } else {
      hinweise.push(
        `Angeforderte Variante „${requestedVarianteId}“ gilt nicht für ${plan.halbjahr} – Anzeige erfolgt für den Hauptplan.`,
      );
    }
  }

  const zuteilungenOverride = variante ? wendeDeltaVarianteAn(abzug, variante.plan_id) : undefined;

  return {
    hauptPlaene,
    plan,
    planId: plan.plan_id,
    variantenFuerPlan,
    variante,
    varianteId: variante?.plan_id ?? null,
    zuteilungenOverride,
    kontextHinweis: hinweise.length > 0 ? hinweise.join(" ") : null,
  };
}
