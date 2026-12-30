import type { UvLerngruppeZeile, UvWorkspaceDaten } from "@fachwerk/fach";

type UvZeitraumWs = Pick<UvWorkspaceDaten, "plan" | "partner" | "schuljahr" | "paar_ab" | "paar_bis">;
type UvZeitraumLg = Pick<UvLerngruppeZeile, "gilt_in" | "wirksam" | "entscheidung">;

/**
 * Zulässiger Planungszeitraum einer Lerngruppe in der UV-Schublade (spiegelt `standardZeitraumFuerLerngruppe`).
 * Nur bei beidseitiger Planung (`ws.plan.art === "Planung" && ws.partner?.art === "Planung"`)
 * wird auf das Jahrespaar ausgedehnt; sonst bleibt der Zeitraum strikt auf `ws.plan` begrenzt.
 */
export function erlaubterUvZeitraum(
  ws: Pick<UvWorkspaceDaten, "plan" | "partner" | "paar_ab" | "paar_bis">,
  lg: Pick<UvLerngruppeZeile, "gilt_in">,
): { ab: string; bis: string; istGanzjahr: boolean } {
  const gekoppelt = ws.plan.art === "Planung" && ws.partner?.art === "Planung";
  if (!gekoppelt) {
    return { ab: ws.plan.gilt_ab, bis: ws.plan.gilt_bis, istGanzjahr: false };
  }
  const plaene = [ws.plan, ws.partner].filter((p): p is NonNullable<typeof p> => Boolean(p));
  const hj1 = plaene.find((p) => p.halbjahr.endsWith("-1")) ?? null;
  const hj2 = plaene.find((p) => p.halbjahr.endsWith("-2")) ?? null;
  if (lg.gilt_in === "nur 1. HJ" && hj1) {
    return { ab: hj1.gilt_ab, bis: hj1.gilt_bis, istGanzjahr: false };
  }
  if (lg.gilt_in === "nur 2. HJ" && hj2) {
    return { ab: hj2.gilt_ab, bis: hj2.gilt_bis, istGanzjahr: false };
  }
  return { ab: ws.paar_ab, bis: ws.paar_bis, istGanzjahr: true };
}

/** Vorbelegte Entscheidungsfelder: wirksame Zuteilung (auf erlaubten Planungszeitraum geklemmt), sonst zulässiger Zeitraum. */
export function uvStartwerte(ws: UvZeitraumWs, lg: UvZeitraumLg) {
  const erlaubt = erlaubterUvZeitraum(ws, lg);
  const rawAb = lg.wirksam?.gilt_ab ?? erlaubt.ab;
  const rawBis = lg.wirksam?.gilt_bis ?? erlaubt.bis;
  const giltAb = rawAb < erlaubt.ab || rawAb > erlaubt.bis ? erlaubt.ab : rawAb;
  const giltBis = rawBis > erlaubt.bis || rawBis < giltAb ? erlaubt.bis : rawBis;
  return {
    personId: lg.wirksam?.person_id ?? "",
    giltAb,
    giltBis,
    bemerkung: lg.entscheidung?.bemerkung ?? "",
  };
}

/** Schnellwahl-Knöpfe für den Zeitraum; bietet nur Zeitpunkte an, die strikt innerhalb des erlaubten Planungszeitraums liegen. */
export function uvZeitraumSchnellwahl(
  ws: UvZeitraumWs,
  lg: Pick<UvLerngruppeZeile, "gilt_in">,
): Array<{ label: string; ab: string; bis: string }> {
  const erlaubt = erlaubterUvZeitraum(ws, lg);
  const startJahr = ws.schuljahr.slice(0, 4);
  const novDatum = `${startJahr}-11-01`;
  const febDatum = `${Number(startJahr) + 1}-02-01`;
  const optionen: Array<{ label: string; ab: string; bis: string }> = [
    { label: erlaubt.istGanzjahr ? "Ganzjahr" : "Gesamtes Halbjahr", ab: erlaubt.ab, bis: erlaubt.bis },
  ];
  if (febDatum > erlaubt.ab && febDatum <= erlaubt.bis) {
    optionen.push({ label: "Ab 1. Feb.", ab: febDatum, bis: erlaubt.bis });
  }
  if (novDatum > erlaubt.ab && novDatum <= erlaubt.bis) {
    optionen.push({ label: "Ab 1. Nov.", ab: novDatum, bis: erlaubt.bis });
  }
  return optionen;
}
