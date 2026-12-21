import type { berechneAbgangsvorschau, PlanAbzug } from "@fachwerk/fach";

type Aufgabe = ReturnType<typeof berechneAbgangsvorschau>["aufgaben"][number];

/** Lesbare Personenangaben zu einer Aufgabe der Abgangsvorschau; Wünsche nur bei aktiver Selbstauskunft. */
export function abgangsLabels(abzug: PlanAbzug) {
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const labels = (ids: string[]) =>
    ids.map((id) => {
      const p = personById.get(id);
      return p ? `${p.kuerzel} (${p.name})` : id;
    });
  const selbstauskunftAktiv = abzug.schule_einstellung?.selbstauskunft_aktiv ?? false;
  return (a: Aufgabe) => {
    const interessierte = selbstauskunftAktiv ? a.interessierte : [];
    return {
      weitere_traeger_labels: labels(a.weitere_traeger),
      qualifizierte_reserve_labels: labels(a.qualifizierte_reserve),
      interessierte,
      interessierte_labels: labels(interessierte),
    };
  };
}
