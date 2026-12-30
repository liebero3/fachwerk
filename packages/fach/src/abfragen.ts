import type { Centihours } from "@fachwerk/schema";
import { berechneAnrechnungJePersonMap, istFormaleQualifikation, lokalesDatumDe } from "./stufe3-helfer.ts";
import {
  addiere,
  anhaengen,
  EBENE_ENTSCHEIDUNG,
  ebenePrio,
  ersteKapazitaetJePerson,
  felder,
  giltImJahrespaar,
  giltLerngruppeImPlan,
  rangAusQualifikationsart,
  rangPrio,
  schneideIntervallAus,
  sichtbarFuerPlanung,
  type SaldenMap,
} from "./uv-helfer.ts";
import { Fachfehler } from "./validierung.ts";
import type {
  FachbilanzZeile,
  KapazitaetRec,
  KollegiumZeile,
  KorridorErgebnis,
  KorridorKursEingabe,
  PlanAbzug,
  QualifikationsRang,
  UvKonflikt,
  WirksameZuteilung,
  ZuteilungRec,
} from "./types.ts";

/** Ermittelt den besten Qualifikationsrang einer Person für ein Unterrichtsfach + Stufe. */
export function pruefeUnterrichtsQualifikation(
  abzug: PlanAbzug,
  personId: string,
  fachId: string | null,
  stufe: string | null,
): QualifikationsRang {
  if (!fachId) return "fachfremd";
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  let best: QualifikationsRang = "fachfremd";
  for (const pq of abzug.person_qualifikationen) {
    if (pq.person_id !== personId || !istFormaleQualifikation(pq)) continue;
    const q = qualById.get(pq.qualifikation_id);
    if (!q || q.fach_id !== fachId) continue;
    if (stufe && q.stufe && q.stufe !== stufe) continue;
    const rang = rangAusQualifikationsart(q.art) ?? "fachfremd";
    if (rangPrio(rang) > rangPrio(best)) best = rang;
  }
  return best;
}

/**
 * Projiziert alle Lerngruppen eines Planstands (inkl. Partner-Halbjahr im Jahrespaar)
 * auf das Zielhalbjahr und wendet die Ebenen-Überlagerung (Entscheidung > Vorbelegung > Vorschlag) an.
 */
export function ermittleWirksameZuteilungen(
  abzug: PlanAbzug,
  zielPlanId: string,
  zuteilungenOverride?: ZuteilungRec[],
): WirksameZuteilung[] {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  if (!plan) return [];

  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const zuteilungen = zuteilungenOverride ?? abzug.zuteilungen;

  const partner = plan.partner_plan_id
    ? (abzug.planstaende.find((p) => p.plan_id === plan.partner_plan_id) ?? null)
    : null;
  // Gekoppeltes Jahrespaar gilt ausschließlich, solange beide Pläne gemeinsam in Planung sind.
  // Gültige Pläne führen ihren eigenen vollständigen SVWS-Bestand ohne Fremd-Lerngruppen vom Partner.
  const koppelMitPartner = partner !== null && plan.art === "Planung" && partner.art === "Planung";

  const relevanteLgs = abzug.lerngruppen.filter(
    (l) =>
      (l.plan_id === plan.plan_id || (koppelMitPartner && l.plan_id === partner!.plan_id)) &&
      giltLerngruppeImPlan(l, plan),
  );

  const zByLg = new Map<string, ZuteilungRec[]>();
  for (const z of zuteilungen) {
    if (z.gilt_ab <= plan.gilt_bis && z.gilt_bis >= plan.gilt_ab) anhaengen(zByLg, z.lerngruppe_id, z);
  }

  const pickWirksamFuerGruppe = (gruppe: ZuteilungRec[]): ZuteilungRec[] => {
    if (gruppe.length === 0) return [];
    const aktivAbBeginn = gruppe.filter((z) => z.gilt_ab <= plan.gilt_ab && z.gilt_bis >= plan.gilt_ab);
    let zeitscheibe: ZuteilungRec[];
    if (aktivAbBeginn.length > 0) {
      zeitscheibe = aktivAbBeginn;
    } else {
      const fruehestesAb = gruppe.reduce((min, z) => (z.gilt_ab < min ? z.gilt_ab : min), gruppe[0]!.gilt_ab);
      zeitscheibe = gruppe.filter((z) => z.gilt_ab === fruehestesAb);
    }
    const maxPrio = Math.max(...zeitscheibe.map((c) => ebenePrio(c.ebene)));
    return zeitscheibe.filter((z) => ebenePrio(z.ebene) === maxPrio);
  };

  const result: WirksameZuteilung[] = [];
  for (const lg of relevanteLgs) {
    const aufgabe = aufgabeById.get(lg.aufgabe_id);
    if (!aufgabe) continue;
    const cands = zByLg.get(lg.lerngruppe_id) ?? [];
    if (cands.length === 0) continue;

    // Hauptentwurf 2.2 & P1-4: Auswertung zum Halbjahresbeginn, Ebenen-Priorität getrennt für
    // Haupt- und Doppelbesetzungen (eine Doppelbesetzung als SL-Entscheidung verdrängt niemals
    // eine Hauptbesetzung aus Vorschlag oder Vorbelegung).
    const hauptWirksam = pickWirksamFuerGruppe(cands.filter((z) => !z.doppelbesetzung));
    const doppelWirksam = pickWirksamFuerGruppe(cands.filter((z) => z.doppelbesetzung));
    for (const z of [...hauptWirksam, ...doppelWirksam]) {
      result.push({ lerngruppe: lg, zuteilung: z, aufgabe });
    }
  }
  return result;
}

const verfuegbareStunden = (k: KapazitaetRec): Centihours =>
  k.umfang_ch - k.ermaessigung_ch - k.abwesenheit_ch - k.andere_schule_ch + k.mehrleistung_ch;

/** Berechnet das Unterrichtssoll (verfügbare Kapazität minus zeitanteilige Halbjahres-Anrechnungsstunden aktiver Aufgaben) je Person (N-3/N-4). */
export function berechneUnterrichtssollMap(
  abzug: PlanAbzug,
  zielPlanId: string,
): Map<string, { verfuegbar_ch: Centihours; anrechnung_ch: Centihours; soll_ch: Centihours }> {
  const anrMap = berechneAnrechnungJePersonMap(abzug, zielPlanId);
  const res = new Map<string, { verfuegbar_ch: Centihours; anrechnung_ch: Centihours; soll_ch: Centihours }>();
  // Bei mehreren Kapazitätszeilen im Halbjahr zählt zum Halbjahresbeginn die früheste (gilt_ab sortiert)
  for (const k of ersteKapazitaetJePerson(abzug, zielPlanId, true).values()) {
    const verfuegbar = verfuegbareStunden(k);
    const anr = anrMap.get(k.person_id) ?? 0;
    res.set(k.person_id, {
      verfuegbar_ch: Math.max(0, verfuegbar),
      anrechnung_ch: anr,
      soll_ch: Math.max(0, verfuegbar - anr),
    });
  }
  return res;
}

/**
 * Abfrage 1 (Hauptentwurf): Fachbilanz & Fachpotenzial je Fach und Stufe.
 */
export function berechneFachbilanz(
  abzug: PlanAbzug,
  zielPlanId: string,
  zuteilungenOverride?: ZuteilungRec[],
): FachbilanzZeile[] {
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const wirksam = ermittleWirksameZuteilungen(abzug, zielPlanId, zuteilungenOverride);
  const sollMap = berechneUnterrichtssollMap(abzug, zielPlanId);

  const bedarfByAufgabe = new Map<string, Centihours>();
  for (const b of abzug.bedarfe) {
    if (b.plan_id === zielPlanId) {
      bedarfByAufgabe.set(b.aufgabe_id, b.soll_stunden_ch);
    }
  }

  const unterrichtsAufgaben = abzug.aufgaben
    .filter((a) => a.art === "Unterricht" && a.fach_id !== null)
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const zeilen: FachbilanzZeile[] = [];
  for (const aufg of unterrichtsAufgaben) {
    const f = fachById.get(aufg.fach_id!);
    if (!f) continue;
    const soll = bedarfByAufgabe.get(aufg.aufgabe_id) ?? 0;
    let ist = 0;
    let doppel = 0;
    let lb = 0;
    let ue = 0;
    let up = 0;
    let ff = 0;

    for (const w of wirksam) {
      if (w.aufgabe.aufgabe_id !== aufg.aufgabe_id) continue;
      if (w.zuteilung.doppelbesetzung) {
        doppel += w.zuteilung.deputat_stunden_ch;
        continue;
      }
      const std = w.zuteilung.deputat_stunden_ch;
      ist += std;
      const rang = pruefeUnterrichtsQualifikation(abzug, w.zuteilung.person_id, aufg.fach_id, aufg.stufe);
      if (rang === "Lehrbefähigung") lb += std;
      else if (rang === "Unterrichtserlaubnis") ue += std;
      else if (rang === "Unterrichtspraxis") up += std;
      else ff += std;
    }

    // Fachpotenzial: Summe Unterrichtssoll aller aktiven Lehrkräfte mit Lehrbefähigung/Erlaubnis
    let potenzial = 0;
    let qualPers = 0;
    for (const p of abzug.personen) {
      if (p.personalgruppe !== "Lehrkraft") continue;
      const s = sollMap.get(p.person_id);
      if (!s || s.soll_ch <= 0) continue;
      const rang = pruefeUnterrichtsQualifikation(abzug, p.person_id, aufg.fach_id, aufg.stufe);
      if (rang === "Lehrbefähigung" || rang === "Unterrichtserlaubnis") {
        potenzial += s.soll_ch;
        qualPers += 1;
      }
    }

    const unbesetzt = Math.max(0, soll - ist);
    const ampel: FachbilanzZeile["ampel"] =
      unbesetzt > 0 || potenzial < soll ? "kritisch" : ff > 0 || up > 0 ? "hinweis" : "ok";

    zeilen.push({
      fach_id: f.fach_id,
      fach_kuerzel: f.kuerzel,
      fach_bezeichnung: f.bezeichnung,
      aufgabe_id: aufg.aufgabe_id,
      stufe: aufg.stufe ?? "",
      soll_ch: soll,
      ist_ch: ist,
      doppelbesetzung_ch: doppel,
      lehrbefaehigung_ch: lb,
      unterrichtserlaubnis_ch: ue,
      unterrichtspraxis_ch: up,
      fachfremd_ch: ff,
      unbesetzt_ch: unbesetzt,
      fachpotenzial_ch: potenzial,
      qualifizierte_personen: qualPers,
      ampel,
    });
  }

  return zeilen;
}

/**
 * Abfrage 2 (Hauptentwurf): Mehrjahresvorschau für ein Fach (Fortschreibung + Abgänge nach Sicherheit).
 */
export function berechneFachVorschau(
  abzug: PlanAbzug,
  basisPlanId: string,
  fachId: string,
  zielDatum: string,
  jahreVoraus: number,
  sicherheitenEinbezogen: Array<"feststehend" | "angekündigt" | "rechnerisch"> = [
    "feststehend",
    "angekündigt",
  ],
): {
  sek1_bedarf_ch: Centihours;
  sek2_bedarf_ch: Centihours;
  fortgeschrieben_ist_ch: Centihours;
  fortgeschrieben_fachgerecht_ch: Centihours;
  unbesetzt_ch: Centihours;
  nicht_fachgerecht_ch: Centihours;
  abgaenge: Array<{ person_id: string; kuerzel: string; abgang: string; sicherheit: string }>;
} {
  const abgangSet = new Set<string>();
  const abgaenge: ReturnType<typeof berechneFachVorschau>["abgaenge"] = [];
  for (const p of abzug.personen) {
    if (
      p.abgang_voraussichtlich &&
      p.abgang_voraussichtlich < zielDatum &&
      p.abgang_sicherheit &&
      sicherheitenEinbezogen.includes(p.abgang_sicherheit as "feststehend" | "angekündigt" | "rechnerisch")
    ) {
      abgangSet.add(p.person_id);
      abgaenge.push({
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        abgang: p.abgang_voraussichtlich,
        sicherheit: p.abgang_sicherheit,
      });
    }
  }

  // Jahrgangsgerüst um jahreVoraus weiterrücken (Sek I Klassenverband aus Stundentafel)
  const geruestBasis = abzug.jahrgangsgerueste.filter((g) => g.plan_id === basisPlanId && g.zuege !== null);
  const zuegeBasis = new Map<number, number>();
  for (const g of geruestBasis) {
    const num = Number.parseInt(g.jahrgang, 10);
    if (!Number.isNaN(num) && g.zuege !== null) zuegeBasis.set(num, g.zuege);
  }
  const eingangZuege = zuegeBasis.get(5) ?? 0;

  const planBedarf = (aufgabeId: string): Centihours =>
    abzug.bedarfe.find((b) => b.plan_id === basisPlanId && b.aufgabe_id === aufgabeId)?.soll_stunden_ch ?? 0;
  const sek1Aufgabe = abzug.aufgaben.find((a) => a.fach_id === fachId && a.stufe === "Sek I");
  const sek2Aufgabe = abzug.aufgaben.find((a) => a.fach_id === fachId && a.stufe === "Sek II");

  let sek1Bedarf = 0;
  if (sek1Aufgabe) {
    const stRows = abzug.stundentafeln.filter((s) => s.aufgabe_id === sek1Aufgabe.aufgabe_id);
    for (const st of stRows) {
      if (st.halbjahre === "nur das zweite") continue;
      const herkunftJg = Number.parseInt(st.jahrgang, 10) - jahreVoraus;
      sek1Bedarf += (zuegeBasis.get(herkunftJg) ?? eingangZuege) * st.wochenstunden_ch;
    }
    if (stRows.length === 0) sek1Bedarf = planBedarf(sek1Aufgabe.aufgabe_id);
  }
  const sek2Bedarf = sek2Aufgabe ? planBedarf(sek2Aufgabe.aufgabe_id) : 0;

  const wirksam = ermittleWirksameZuteilungen(abzug, basisPlanId);
  let fortIst = 0;
  let fortFachgerecht = 0;
  for (const w of wirksam) {
    if (w.aufgabe.fach_id !== fachId || w.zuteilung.doppelbesetzung) continue;
    if (abgangSet.has(w.zuteilung.person_id)) continue;
    fortIst += w.zuteilung.deputat_stunden_ch;
    const rang = pruefeUnterrichtsQualifikation(abzug, w.zuteilung.person_id, fachId, w.aufgabe.stufe);
    if (rang === "Lehrbefähigung" || rang === "Unterrichtserlaubnis") {
      fortFachgerecht += w.zuteilung.deputat_stunden_ch;
    }
  }

  const gesamtBedarf = sek1Bedarf + sek2Bedarf;
  return {
    sek1_bedarf_ch: sek1Bedarf,
    sek2_bedarf_ch: sek2Bedarf,
    fortgeschrieben_ist_ch: fortIst,
    fortgeschrieben_fachgerecht_ch: fortFachgerecht,
    unbesetzt_ch: Math.max(0, gesamtBedarf - fortIst),
    nicht_fachgerecht_ch: Math.max(0, gesamtBedarf - fortFachgerecht),
    abgaenge,
  };
}

/**
 * Abfrage 3 (Hauptentwurf): Abgangsvorschau einer Person (Unterricht + Sonderaufgaben + Reserve + Wünsche).
 * Filtert Wünsche stets nach `verfaellt_am` und `sichtbar_fuer` (Stufe-4-Vormerkung aus Stufe-1-Review).
 */
export function berechneAbgangsvorschau(
  abzug: PlanAbzug,
  planId: string,
  personId: string,
  optionen?: {
    heuteIso?: string;
    nurWennSelbstauskunftAktiv?: boolean;
  },
) {
  const plan = abzug.planstaende.find((p) => p.plan_id === planId);
  const heute = lokalesDatumDe();
  // P2-31: Standardstichtag ist max(heute, plan.gilt_ab), damit zwischen Planbeginn und heute verfallene Wünsche ausscheiden
  const stichtag =
    optionen?.heuteIso ?? (plan && plan.gilt_ab > heute ? plan.gilt_ab : heute);
  const wuenscheErlaubt =
    !optionen?.nurWennSelbstauskunftAktiv || Boolean(abzug.schule_einstellung?.selbstauskunft_aktiv);
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const wirksam = ermittleWirksameZuteilungen(abzug, planId);

  const unterricht = new Map<string, Centihours>();
  for (const w of wirksam) {
    if (w.zuteilung.person_id === personId && !w.zuteilung.doppelbesetzung) {
      addiere(unterricht, w.aufgabe.aufgabe_id, w.zuteilung.deputat_stunden_ch);
    }
  }

  const aufgaben = abzug.einsaetze
    .filter((e) => e.plan_id === planId && e.person_id === personId)
    .map((e) => {
      const aufg = aufgabeById.get(e.aufgabe_id);
      const weitereTraeger = abzug.einsaetze
        .filter((x) => x.plan_id === planId && x.aufgabe_id === e.aufgabe_id && x.person_id !== personId)
        .map((x) => x.person_id);
      const pflichtQuals = abzug.voraussetzungen
        .filter((v) => v.aufgabe_id === e.aufgabe_id && v.pflicht)
        .map((v) => v.qualifikation_id);
      const reserve = abzug.personen
        .filter((p) => p.person_id !== personId && !weitereTraeger.includes(p.person_id))
        .filter((p) =>
          pflichtQuals.every((qid) =>
            abzug.person_qualifikationen.some(
              (pq) =>
                pq.person_id === p.person_id &&
                pq.qualifikation_id === qid &&
                istFormaleQualifikation(pq) &&
                (!pq.gueltig_bis || pq.gueltig_bis >= stichtag),
            ),
          ),
        )
        .map((p) => p.person_id);
      const interessierte = wuenscheErlaubt
        ? abzug.wuensche
            .filter(
              (w) =>
                w.aufgabe_id === e.aufgabe_id &&
                w.richtung === "übernehmen" &&
                !(w.verfaellt_am && w.verfaellt_am < stichtag) &&
                sichtbarFuerPlanung(w),
            )
            .map((w) => w.person_id)
        : [];
      return {
        aufgabe_id: e.aufgabe_id,
        bezeichnung: aufg?.bezeichnung ?? e.aufgabe_id,
        rolle: e.rolle,
        anrechnung_ch: e.anrechnungsstunden_ch,
        weitere_traeger: [...new Set(weitereTraeger)],
        qualifizierte_reserve: pflichtQuals.length > 0 ? reserve : [],
        interessierte: [...new Set(interessierte)],
        einzelabhaengig_ohne_reserve: weitereTraeger.length === 0 && pflichtQuals.length > 0 && reserve.length === 0,
      };
    });

  return {
    person_id: personId,
    unterricht: [...unterricht.entries()].map(([aufgabe_id, stunden_ch]) => ({
      aufgabe_id,
      bezeichnung: aufgabeById.get(aufgabe_id)?.bezeichnung ?? aufgabe_id,
      stunden_ch,
    })),
    aufgaben,
  };
}

/**
 * Rest einer Zuteilung außerhalb des Änderungszeitraums [ab, bis] (0, 1 oder 2 Segmente; Split-Semantik).
 * Ohne vollständigen Zeitraum bleibt nur eine Zeile bestehen, die an einem anderen Tag als `ab` beginnt.
 */
function restAusserhalb(z: ZuteilungRec, ab: string | undefined, bis: string | undefined): ZuteilungRec[] {
  if (ab && bis) return schneideIntervallAus(z, ab, bis);
  return ab && z.gilt_ab !== ab ? [z] : [];
}

/**
 * Abfrage 4 (Hauptentwurf): Wendet eine Delta-Variante auf einen Basisplan an.
 * Gemeinsame einzige Quelle für Variantenvergleich UND atomare Varianten-Übernahme (P0-1).
 */
export function wendeDeltaVarianteAn(abzug: PlanAbzug, variantePlanId: string): ZuteilungRec[] {
  const deltas = abzug.variante_aenderungen
    .filter((v) => v.variante_plan_id === variantePlanId)
    .sort((a, b) => a.aenderung_id.localeCompare(b.aenderung_id));
  let kopie = abzug.zuteilungen.map((z) => ({ ...z }));

  for (const d of deltas) {
    if (d.ziel_tabelle !== "zuteilung") {
      throw new Fachfehler(`Nicht unterstützte Zieltabelle in variante_aenderung: ${d.ziel_tabelle}`, 400);
    }
    const payload = JSON.parse(d.payload_json) as {
      lerngruppe_id: string;
      person_id: string;
      ersetzt_person_id?: string;
      ebene?: string;
      gilt_ab?: string;
      gilt_bis?: string;
      wochenstunden?: number;
      wochenstunden_ch?: number;
      deputat_stunden?: number;
      deputat_stunden_ch?: number;
      doppelbesetzung?: boolean;
    };

    if (d.aktion === "delete") {
      const doppel = payload.doppelbesetzung;
      kopie = kopie.flatMap((z) =>
        z.lerngruppe_id === payload.lerngruppe_id &&
        z.person_id === payload.person_id &&
        (!payload.ebene || z.ebene === payload.ebene) &&
        (doppel === undefined || z.doppelbesetzung === doppel)
          ? restAusserhalb(z, payload.gilt_ab, payload.gilt_bis)
          : [z],
      );
      continue;
    }
    if (d.aktion !== "set" && d.aktion !== "insert") {
      throw new Fachfehler(`Unbekannte Aktion in variante_aenderung: ${d.aktion}`, 400);
    }

    const ebene = payload.ebene ?? EBENE_ENTSCHEIDUNG;
    const giltAb = payload.gilt_ab ?? "";
    const giltBis = payload.gilt_bis ?? "";
    const doppel = Boolean(payload.doppelbesetzung);
    // „set“ kürzt zusätzlich die Zuteilung der ersetzten Person
    const ersetztePerson = d.aktion === "set" ? (payload.ersetzt_person_id ?? payload.person_id) : null;
    kopie = kopie.flatMap((z) => {
      if (z.lerngruppe_id !== payload.lerngruppe_id || z.doppelbesetzung !== doppel) return [z];
      // Zuteilung der ersetzten Person (erhält Partner-HJ!) sowie überlappende Zuteilung derselben
      // Zielperson auf gleicher Ebene zeitlich split-sicher kürzen
      const betroffen = z.person_id === ersetztePerson || (z.person_id === payload.person_id && z.ebene === ebene);
      return betroffen ? restAusserhalb(z, giltAb, giltBis) : [z];
    });
    kopie.push({
      lerngruppe_id: payload.lerngruppe_id,
      person_id: payload.person_id,
      ebene,
      gilt_ab: giltAb,
      gilt_bis: giltBis,
      wochenstunden_ch: payload.wochenstunden_ch ?? Math.round((payload.wochenstunden ?? 0) * 100),
      deputat_stunden_ch: payload.deputat_stunden_ch ?? Math.round((payload.deputat_stunden ?? 0) * 100),
      doppelbesetzung: doppel,
    });
  }
  return kopie;
}

/**
 * Abfrage 5 (Hauptentwurf): UV-Abgleich in 3 Dringlichkeitsstufen (Blocker, bewusst zu entscheiden, Hinweis).
 */
export function pruefeUvAbgleich(
  abzug: PlanAbzug,
  zielPlanId: string,
  optionen?: {
    saldoToleranzCh?: Centihours;
    saldoBlockerCh?: Centihours;
    zuteilungenOverride?: ZuteilungRec[];
  },
): {
  konflikte: UvKonflikt[];
  salden: SaldenMap;
} {
  const toleranz = optionen?.saldoToleranzCh ?? 100;
  const blocker = optionen?.saldoBlockerCh ?? 300;
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  const konflikte: UvKonflikt[] = [];
  const salden: SaldenMap = new Map();
  if (!plan) return { konflikte, salden };

  const relevanteLgs = abzug.lerngruppen.filter((l) => giltImJahrespaar(l, plan));

  const wirksam = ermittleWirksameZuteilungen(abzug, zielPlanId, optionen?.zuteilungenOverride);
  const sollMap = berechneUnterrichtssollMap(abzug, zielPlanId);
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const kapByPerson = ersteKapazitaetJePerson(abzug, zielPlanId, false);
  const kuerzelVon = (pid: string) => personById.get(pid)?.kuerzel ?? pid;

  const istByPerson = new Map<string, Centihours>();
  const hauptBesetzteLgs = new Set<string>();

  for (const w of wirksam) {
    if (!w.zuteilung.doppelbesetzung) {
      hauptBesetzteLgs.add(w.lerngruppe.lerngruppe_id);
    }
    addiere(istByPerson, w.zuteilung.person_id, w.zuteilung.deputat_stunden_ch);

    const p = personById.get(w.zuteilung.person_id);
    const kap = kapByPerson.get(w.zuteilung.person_id);
    const krz = kuerzelVon(w.zuteilung.person_id);
    const bezug = { person_id: w.zuteilung.person_id, lerngruppe_id: w.lerngruppe.lerngruppe_id };
    const abwesend = (text: string) => konflikte.push({ stufe: "blocker", code: "PERSON_ABWESEND", ...bezug, text });
    const abgangBekannt =
      p?.abgang_voraussichtlich && p.abgang_sicherheit !== "rechnerisch" ? p.abgang_voraussichtlich : null;
    if (abgangBekannt && abgangBekannt < plan.gilt_ab) {
      abwesend(`${krz} ist im Zeitraum bereits ausgeschieden (${abgangBekannt}).`);
    } else if (
      abgangBekannt &&
      abgangBekannt <= plan.gilt_bis &&
      w.zuteilung.gilt_bis > abgangBekannt
    ) {
      abwesend(
        `${krz} scheidet im laufenden Halbjahr aus (${abgangBekannt}) – Anschlusszuteilung fehlt.`,
      );
    } else if (kap && kap.umfang_ch > 0 && kap.abwesenheit_ch >= kap.umfang_ch) {
      abwesend(`${krz} ist im Halbjahr vollständig abwesend.`);
    }

    if (!w.zuteilung.doppelbesetzung) {
      const rang = pruefeUnterrichtsQualifikation(abzug, w.zuteilung.person_id, w.aufgabe.fach_id, w.aufgabe.stufe);
      if (rang === "fachfremd") {
        konflikte.push({
          stufe: "entscheiden",
          code: "FACHFREMD",
          ...bezug,
          text: `${krz} ohne Lehrbefähigung in ${w.aufgabe.bezeichnung} (${w.lerngruppe.bezeichnung}).`,
        });
      }
    }
  }

  // Unbesetzte Lerngruppen als Blocker melden
  for (const lg of relevanteLgs) {
    if (lg.wochenstunden_ch <= 0 || lg.kooperation === "Kurs an Partnerschule") continue;
    if (!hauptBesetzteLgs.has(lg.lerngruppe_id)) {
      const aufg = aufgabeById.get(lg.aufgabe_id);
      konflikte.push({
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        lerngruppe_id: lg.lerngruppe_id,
        text: `Lerngruppe ${lg.bezeichnung} (${aufg?.bezeichnung ?? lg.aufgabe_id}, ${(lg.wochenstunden_ch / 100).toFixed(1)} Std.) ist unbesetzt.`,
      });
    }
  }

  for (const [pid, s] of sollMap.entries()) {
    const ist = istByPerson.get(pid) ?? 0;
    const saldo = ist - s.soll_ch;
    salden.set(pid, { soll_ch: s.soll_ch, ist_ch: ist, saldo_ch: saldo });
    if (ist <= 0 && s.soll_ch <= 0) continue;
    const saldoText = `${kuerzelVon(pid)}: Saldo ${(saldo / 100).toFixed(1)} Std.`;
    if (Math.abs(saldo) > blocker) {
      const text = `${saldoText} überschreitet harte Grenze.`;
      konflikte.push({ stufe: "blocker", code: "SALDO_BLOCKER", person_id: pid, text });
    } else if (Math.abs(saldo) > toleranz) {
      const text = `${saldoText} außerhalb Toleranz.`;
      konflikte.push({ stufe: "entscheiden", code: "SALDO_TOLERANZ", person_id: pid, text });
    }
  }

  return { konflikte, salden };
}

/**
 * Abfrage 6 (Hauptentwurf & B5 Abschnitt 4.4): Verbindlicher Algorithmus für den Ganzkurs-Korridor (Sek II).
 */
export function berechneGanzkursKorridor(
  kurse: KorridorKursEingabe[],
  optionen?: { kursMaxGk?: number; kursMaxLk?: number; kursMinGk?: number; kursMinLk?: number },
): KorridorErgebnis {
  const maxGk = optionen?.kursMaxGk ?? 28;
  const maxLk = optionen?.kursMaxLk ?? 24;
  const minGk = optionen?.kursMinGk ?? 10;
  const minLk = optionen?.kursMinLk ?? 12;

  let propSum = 0;
  let minSum = 0;
  let maxStdSum = 0;
  let maxKonsSum = 0;
  const details: KorridorErgebnis["details"] = [];

  for (const k of kurse) {
    const kursMax = k.kursart === "LK" ? maxLk : maxGk;
    const kursMin = k.kursart === "LK" ? minLk : minGk;
    const prop = k.schueler_ist > 0 ? k.kurse_ist * k.wochenstunden_je_kurs * (k.schueler_prog / k.schueler_ist) : 0;

    let kMin = k.schueler_prog >= kursMin ? Math.max(1, Math.ceil(k.schueler_prog / kursMax)) : 0;
    const avgSize = k.kurse_ist > 0 ? k.schueler_ist / k.kurse_ist : kursMax;
    const kKonservativ = Math.max(kMin, avgSize > 0 ? Math.ceil(k.schueler_prog / avgSize) : kMin);
    const kStandard =
      k.kursart === "LK"
        ? Math.max(kMin, Math.ceil(k.schueler_prog / maxLk))
        : kKonservativ;

    propSum += prop;
    minSum += kMin * k.wochenstunden_je_kurs;
    maxStdSum += kStandard * k.wochenstunden_je_kurs;
    maxKonsSum += kKonservativ * k.wochenstunden_je_kurs;

    details.push({
      jahrgang: k.jahrgang,
      kursart: k.kursart,
      kurse_min: kMin,
      kurse_max_standard: kStandard,
      kurse_max_konservativ: kKonservativ,
      proportional_std: Math.round(prop * 10) / 10,
    });
  }

  return {
    proportional_std: Math.round(propSum * 10) / 10,
    untergrenze_std: minSum,
    obergrenze_standard_std: maxStdSum,
    obergrenze_konservativ_std: maxKonsSum,
    details,
  };
}

/**
 * Berechnet die vollständige Kollegiumsliste (erzeugtes Personaltableau) für einen Planstand.
 */
export function berechneKollegiumListe(
  abzug: PlanAbzug,
  zielPlanId: string,
  zuteilungenOverride?: ZuteilungRec[],
): KollegiumZeile[] {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const wirksam = ermittleWirksameZuteilungen(abzug, zielPlanId, zuteilungenOverride);
  const alleZuteilungen = zuteilungenOverride ?? abzug.zuteilungen;

  const relevanteLgIds = new Set(
    plan ? abzug.lerngruppen.filter((l) => giltImJahrespaar(l, plan)).map((l) => l.lerngruppe_id) : [],
  );

  // N-3 / N-4: Einheitliche zeitanteilige Halbjahres-Anrechnung aktiver Aufgaben (keine Doppelzählung, keine inaktiven Aufgaben)
  const anrMap = berechneAnrechnungJePersonMap(abzug, zielPlanId);

  const istMap = new Map<string, Centihours>();
  const dopMap = new Map<string, Centihours>();
  const fachStdMap = new Map<string, Map<string, Centihours>>();

  for (const w of wirksam) {
    const pid = w.zuteilung.person_id;
    addiere(w.zuteilung.doppelbesetzung ? dopMap : istMap, pid, w.zuteilung.deputat_stunden_ch);
    const fKrz = w.aufgabe.fach_id ? (fachById.get(w.aufgabe.fach_id)?.kuerzel ?? "?") : "?";
    const m = fachStdMap.get(pid) ?? new Map<string, Centihours>();
    addiere(m, fKrz, w.zuteilung.deputat_stunden_ch);
    fachStdMap.set(pid, m);
  }

  const kapAllByPerson = new Map<string, KapazitaetRec[]>();
  for (const k of abzug.kapazitaeten
    .filter((x) => x.plan_id === zielPlanId)
    .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab))) {
    anhaengen(kapAllByPerson, k.person_id, k);
  }

  // Unterjährige Zuteilungswechsel (gilt_ab > plan.gilt_ab oder gilt_bis < plan.gilt_bis)
  const zutWechselByPerson = new Map<string, string>();
  if (plan) {
    for (const z of alleZuteilungen) {
      if (!relevanteLgIds.has(z.lerngruppe_id)) continue;
      if (z.gilt_ab > plan.gilt_bis || z.gilt_bis < plan.gilt_ab || zutWechselByPerson.has(z.person_id)) continue;
      if (z.gilt_ab > plan.gilt_ab) zutWechselByPerson.set(z.person_id, `Zuteilung ab ${z.gilt_ab}`);
      else if (z.gilt_bis < plan.gilt_bis) zutWechselByPerson.set(z.person_id, `Zuteilung bis ${z.gilt_bis}`);
    }
  }

  const zeilen: KollegiumZeile[] = [];
  for (const p of abzug.personen) {
    const kaps = kapAllByPerson.get(p.person_id) ?? [];
    const k = kaps[0];
    if (!k) continue;

    const faecherSet = new Set<string>();
    for (const pq of abzug.person_qualifikationen) {
      if (pq.person_id !== p.person_id || !istFormaleQualifikation(pq)) continue;
      const q = qualById.get(pq.qualifikation_id);
      if (q?.fach_id && (q.art === "Lehrbefähigung" || q.art === "Unterrichtserlaubnis")) {
        const f = fachById.get(q.fach_id);
        if (f) faecherSet.add(f.kuerzel);
      }
    }

    const verfuegbar = Math.max(0, verfuegbareStunden(k));
    const anr = anrMap.get(p.person_id) ?? 0;
    const isLk = k.einheit === "Unterrichtsstunden";
    const soll = isLk ? Math.max(0, verfuegbar - anr) : 0;
    const ist = istMap.get(p.person_id) ?? 0;
    const dop = dopMap.get(p.person_id) ?? 0;
    const einsatzJeFach = [...(fachStdMap.get(p.person_id)?.entries() ?? [])]
      .map(([kuerzel, stunden_ch]) => ({ kuerzel, stunden_ch }))
      .sort((a, b) => b.stunden_ch - a.stunden_ch);

    // Wechsel im Halbjahr erkennen
    const hinweise: string[] = [];
    if (kaps.length > 1) {
      hinweise.push(`Kapazitätsänderung ab ${kaps[1]!.gilt_ab}`);
    } else if (plan && (k.gilt_ab > plan.gilt_ab || k.gilt_bis < plan.gilt_bis)) {
      hinweise.push(`Kapazität ${k.gilt_ab}–${k.gilt_bis}`);
    }
    const zHinw = zutWechselByPerson.get(p.person_id);
    if (zHinw) hinweise.push(zHinw);
    if (plan && p.befristet_bis && p.befristet_bis >= plan.gilt_ab && p.befristet_bis <= plan.gilt_bis) {
      hinweise.push(`Befristet bis ${p.befristet_bis}`);
    }
    if (
      plan &&
      p.abgang_voraussichtlich &&
      p.abgang_sicherheit !== "rechnerisch" &&
      p.abgang_voraussichtlich >= plan.gilt_ab &&
      p.abgang_voraussichtlich <= plan.gilt_bis
    ) {
      hinweise.push(`Abgang ${p.abgang_voraussichtlich}`);
    }

    zeilen.push({
      ...felder(p, "person_id", "kuerzel", "name", "vorname", "personalgruppe", "status", "ist_platzhalter"),
      ...felder(k, "einheit", "umfang_ch", "ermaessigung_ch", "abwesenheit_ch", "andere_schule_ch"),
      mehrleistung_ch: k.mehrleistung_ch,
      verfuegbar_ch: verfuegbar,
      anrechnung_ch: anr,
      unterrichtssoll_ch: soll,
      unterricht_ist_ch: ist,
      doppelbesetzung_ch: dop,
      saldo_ch: isLk ? ist + dop - soll : 0,
      faecher: [...faecherSet].sort((a, b) => a.localeCompare(b, "de")),
      einsatz_je_fach: einsatzJeFach,
      befristet_bis: p.befristet_bis,
      abgang_voraussichtlich: p.abgang_voraussichtlich,
      abgang_art: p.abgang_art,
      abgang_sicherheit: p.abgang_sicherheit,
      wechsel_im_halbjahr: hinweise.length > 0,
      wechsel_hinweis: hinweise.length > 0 ? hinweise.join(" · ") : null,
    });
  }

  return zeilen.sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));
}
