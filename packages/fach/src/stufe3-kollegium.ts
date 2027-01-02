import { normalisiereAnrechnungTopf, type Centihours } from "@fachwerk/schema";
import { berechneAbgangsvorschau, berechneFachbilanz, berechneKollegiumListe, ermittleWirksameZuteilungen } from "./abfragen.ts";
import {
  ermittleAktuellsteNachweise,
  ermittleHalbjahresAnrechnungen,
  hatEinsatzNachfolge,
  istFormaleQualifikation,
  istWunschSichtbarFuerSchulleitung,
  lokalesDatumDe,
  neutralisiereAbgangGrund,
} from "./stufe3-helfer.ts";
import { gruppiere, nachText, PERSON_KURZ } from "./stufe3-intern.ts";
import { felder } from "./uv-helfer.ts";
import { addMonthsIso } from "./validierung.ts";
import type { AufgabeRec, EinsatzRec, KollegiumZeile, PersonKurz, PlanAbzug, ZuteilungRec } from "./types.ts";

export interface BelastungsbilanzZeile
  extends PersonKurz,
    Pick<KollegiumZeile, "personalgruppe" | "unterrichtssoll_ch" | "unterricht_ist_ch" | "saldo_ch"> {
  aufgaben_gesamt: number;
  aufgaben_angerechnet: number;
  aufgaben_ohne_anrechnung: number;
  hat_klassenleitung: boolean;
  anrechnung_gesamt_ch: Centihours;
  anrechnung_schule_ch: Centihours;
  anrechnung_leitungszeit_ch: Centihours;
  anrechnung_zweckgebunden_ch: Centihours;
  aufgaben: Array<
    Pick<AufgabeRec, "aufgabe_id" | "bezeichnung" | "art"> &
      Pick<EinsatzRec, "rolle" | "detail" | "anrechnungsstunden_ch" | "anrechnung_aus">
  >;
}

export interface UngenutzteQualifikationZeile extends PersonKurz {
  qualifikation_id: string;
  qualifikation_bezeichnung: string;
  qualifikation_art: string;
  typ: "fach" | "sonderaufgabe";
  fach_kuerzel: string | null;
  stufe: string | null;
  gueltig_bis: string | null;
  bedarf_im_haus: boolean;
  bedarf_hinweis: string | null;
}

export interface AufgabenAbgangZeile extends PersonKurz {
  datum: string;
  grund: string;
  sicherheit: string;
  aufgaben_anzahl: number;
  anrechnung_gesamt_ch: Centihours;
  einzelabhaengig_ohne_reserve: number;
  aufgaben: Array<{
    aufgabe_id: string;
    bezeichnung: string;
    rolle: string;
    anrechnung_ch: Centihours;
    weitere_traeger_kuerzel: string[];
    reserve_kuerzel: string[];
    einzelabhaengig_ohne_reserve: boolean;
    hat_besetzungsvorgang: boolean;
  }>;
}

export interface GespraechsanlassZeile extends PersonKurz {
  id: string;
  kategorie:
    | "abgang_uebergabe"
    | "aufgabenbuendelung"
    | "wahlamt_befristung"
    | "nachweis_ablauf"
    | "ruecksprache_hinweis";
  dringlichkeit: "hoch" | "mittel" | "info";
  titel: string;
  detail: string;
  datum: string | null;
}

export interface WunschBedarfTrefferZeile extends Omit<PersonKurz, "vorname"> {
  wunsch_id: string;
  aufgabe_id: string;
  aufgabe_bezeichnung: string;
  richtung: string;
  sichtbar_fuer: string;
  aufgabe_status: string;
}

export interface KollegiumStufe3Daten {
  plan_id: string;
  halbjahr: string;
  selbstauskunft_aktiv: boolean;
  belastungsbilanz: BelastungsbilanzZeile[];
  ungenutzte_qualifikationen: UngenutzteQualifikationZeile[];
  aufgaben_abgangsvorschau: AufgabenAbgangZeile[];
  gespraechsanlaesse: GespraechsanlassZeile[];
  wunsch_bedarf_abgleich: WunschBedarfTrefferZeile[];
}

/**
 * Berechnet die Stufe-3-Unteransichten für den Arbeitsraum „5. Kollegium“:
 * - Unteransicht 2: Belastungsbilanz & ungenutzte Qualifikationen (Hauptentwurf Abschnitt 4)
 * - Unteransicht 3: Aufgaben-Abgangsvorschau (gesamt), sachliche Gesprächsanlässe
 *   & optionaler Wunsch-Bedarf-Abgleich (strikt nur bei selbstauskunft_aktiv === true).
 */
export function berechneKollegiumStufe3Daten(
  abzug: PlanAbzug,
  zielPlanId: string,
  heuteIso = lokalesDatumDe(),
  zuteilungenOverride?: ZuteilungRec[],
): KollegiumStufe3Daten | null {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  if (!plan) return null;

  const selbstauskunftAktiv = Boolean(abzug.schule_einstellung?.selbstauskunft_aktiv);
  const kollegium = berechneKollegiumListe(abzug, zielPlanId, zuteilungenOverride);
  const kollegiumById = new Map(kollegium.map((z) => [z.person_id, z]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));

  const in6Monaten = addMonthsIso(heuteIso, 6);
  const in18Monaten = addMonthsIso(heuteIso, 18);

  // N-3 / N-4: Einheitliche zeitanteilige Halbjahres-Anrechnung aktiver Aufgaben (deterministisch, keine Doppelzählung)
  const halbjahresEinsaetze = ermittleHalbjahresAnrechnungen(abzug, zielPlanId);
  const wirksameEinsaetze = halbjahresEinsaetze.map((x) => x.einsatz);
  const einsaetzeByPerson = gruppiere(halbjahresEinsaetze, (x) => x.einsatz.person_id);
  const traegerByAufgabe = gruppiere(wirksameEinsaetze, (e) => e.aufgabe_id);

  // 1. Belastungsbilanz (Hauptentwurf Abschnitt 4)
  const belastungsbilanz: BelastungsbilanzZeile[] = kollegium
    .filter((z) => !z.ist_platzhalter)
    .map((z) => {
      const eins = einsaetzeByPerson.get(z.person_id) ?? [];
      let angerechnet = 0;
      let ohneAnrechnung = 0;
      let anrSchule = 0;
      let anrLeitung = 0;
      let anrZweck = 0;
      let anrSonst = 0;
      let hatKl = false;

      const aufgList = eins
        .map(({ einsatz: e, anrechnung_anteil_ch: anrCh }) => {
          const a = aufgabeById.get(e.aufgabe_id);
          if (a?.art === "Klassenleitung") hatKl = true;
          if (anrCh > 0) angerechnet += 1;
          else ohneAnrechnung += 1;

          const topf = normalisiereAnrechnungTopf(e.anrechnung_aus);
          if (topf === "Anrechnungsstunden der Schule") anrSchule += anrCh;
          else if (topf === "Leitungszeit") anrLeitung += anrCh;
          else if (topf === "zweckgebunden") anrZweck += anrCh;
          else anrSonst += anrCh;

          return {
            aufgabe_id: e.aufgabe_id,
            bezeichnung: a?.bezeichnung ?? e.aufgabe_id,
            art: a?.art ?? "Sonstiges",
            rolle: e.rolle,
            detail: e.detail,
            anrechnungsstunden_ch: anrCh,
            anrechnung_aus: e.anrechnung_aus,
          };
        })
        .sort((a, b) => b.anrechnungsstunden_ch - a.anrechnungsstunden_ch || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

      return {
        ...felder(z, ...PERSON_KURZ),
        personalgruppe: z.personalgruppe,
        unterrichtssoll_ch: z.unterrichtssoll_ch,
        unterricht_ist_ch: z.unterricht_ist_ch + z.doppelbesetzung_ch,
        saldo_ch: z.saldo_ch,
        aufgaben_gesamt: aufgList.length,
        aufgaben_angerechnet: angerechnet,
        aufgaben_ohne_anrechnung: ohneAnrechnung,
        hat_klassenleitung: hatKl,
        anrechnung_gesamt_ch: anrSchule + anrLeitung + anrZweck + anrSonst,
        anrechnung_schule_ch: anrSchule,
        anrechnung_leitungszeit_ch: anrLeitung,
        anrechnung_zweckgebunden_ch: anrZweck,
        aufgaben: aufgList,
      };
    })
    .sort(
      (a, b) =>
        b.aufgaben_ohne_anrechnung - a.aufgaben_ohne_anrechnung ||
        b.aufgaben_gesamt - a.aufgaben_gesamt ||
        a.kuerzel.localeCompare(b.kuerzel, "de"),
    );

  // 2. Ungenutzte Qualifikationen (Fach-Lehrbefähigungen & Sonder-Qualifikationen)
  const wirksam = ermittleWirksameZuteilungen(abzug, zielPlanId, zuteilungenOverride);
  const unterrichtet = new Set<string>();
  for (const { aufgabe: a, zuteilung } of wirksam) {
    if (!a.fach_id) continue;
    unterrichtet.add(`${zuteilung.person_id}::${a.fach_id}::${a.stufe ?? ""}`);
    unterrichtet.add(`${zuteilung.person_id}::${a.fach_id}::*`);
  }

  const fachbilanz = berechneFachbilanz(abzug, zielPlanId, zuteilungenOverride);
  const fachBedarfHinweis = new Map<string, string>();
  for (const fb of fachbilanz) {
    const teile: string[] = [];
    if (fb.unbesetzt_ch > 0) teile.push(`${(fb.unbesetzt_ch / 100).toFixed(1)} Std. unbesetzt`);
    if (fb.fachfremd_ch > 0) teile.push(`${(fb.fachfremd_ch / 100).toFixed(1)} Std. fachfremd`);
    if (teile.length > 0) fachBedarfHinweis.set(`${fb.fach_id}::${fb.stufe}`, teile.join(", "));
  }

  const voraussetzungenJeQual = gruppiere(abzug.voraussetzungen, (v) => v.qualifikation_id);

  // P1-11 & P0-1: Nur aktuellste FORMALE Qualifikationen/Nachweise (ohne Selbstauskunft Klasse 2!)
  const aktuellsteNachweise = ermittleAktuellsteNachweise(
    abzug.person_qualifikationen.filter((pq) => istFormaleQualifikation(pq)),
  );
  const ungenutzte: UngenutzteQualifikationZeile[] = [];

  for (const { neuester: pq } of aktuellsteNachweise.values()) {
    if (pq.gueltig_bis && pq.gueltig_bis < heuteIso) continue; // Abgelaufener Nachweis ist keine sofort nutzbare Qualifikation
    const kz = kollegiumById.get(pq.person_id);
    if (!kz || kz.ist_platzhalter) continue;
    // P2-25: Voll abwesende Personen (verfuegbar_ch <= 0) nicht als ungenutzte Reserve zeigen
    if (kz.verfuegbar_ch <= 0) continue;

    const q = qualById.get(pq.qualifikation_id);
    if (!q) continue;
    const melde = (
      typ: UngenutzteQualifikationZeile["typ"],
      fach_kuerzel: string | null,
      stufe: string | null,
      hinweis: string | null,
    ) =>
      ungenutzte.push({
        ...felder(kz, ...PERSON_KURZ),
        qualifikation_id: q.qualifikation_id,
        qualifikation_bezeichnung: q.bezeichnung,
        qualifikation_art: q.art,
        typ,
        fach_kuerzel,
        stufe,
        gueltig_bis: pq.gueltig_bis,
        bedarf_im_haus: hinweis !== null,
        bedarf_hinweis: hinweis,
      });

    if (q.fach_id) {
      if (q.art !== "Lehrbefähigung" && q.art !== "Unterrichtserlaubnis") continue;
      if (kz.unterrichtssoll_ch <= 0) continue;
      if (unterrichtet.has(`${pq.person_id}::${q.fach_id}::${q.stufe || "*"}`)) continue;

      const f = fachById.get(q.fach_id);
      const hinweis = q.stufe
        ? (fachBedarfHinweis.get(`${q.fach_id}::${q.stufe}`) ?? null)
        : (fachBedarfHinweis.get(`${q.fach_id}::Sek I`) ?? fachBedarfHinweis.get(`${q.fach_id}::Sek II`) ?? null);

      melde("fach", f?.kuerzel ?? null, q.stufe, hinweis);
    } else {
      // Sonder-Qualifikation (z. B. Gefahrstoffe, Strahlenschutz, Beratung, Erste Hilfe, Rettungsfähigkeit)
      const passendeAufgIds = (voraussetzungenJeQual.get(q.qualifikation_id) ?? []).map((v) => v.aufgabe_id);
      const personAufgIds = new Set((einsaetzeByPerson.get(pq.person_id) ?? []).map((e) => e.einsatz.aufgabe_id));
      if (passendeAufgIds.some((aid) => personAufgIds.has(aid))) continue;

      const kritischePassende = passendeAufgIds
        .map((aid) => aufgabeById.get(aid))
        .filter((a): a is NonNullable<typeof a> => Boolean(a && a.aktiv !== false))
        .filter((a) => (traegerByAufgabe.get(a.aufgabe_id)?.length ?? 0) <= 1);

      const namen = kritischePassende.map((a) => a.bezeichnung).join(", ");
      melde("sonderaufgabe", null, null, kritischePassende.length > 0 ? `Reserve für: ${namen}` : null);
    }
  }

  ungenutzte.sort(
    (a, b) =>
      Number(b.bedarf_im_haus) - Number(a.bedarf_im_haus) ||
      a.typ.localeCompare(b.typ) ||
      a.qualifikation_bezeichnung.localeCompare(b.qualifikation_bezeichnung, "de") ||
      a.kuerzel.localeCompare(b.kuerzel, "de"),
  );

  // 3. Aufgaben-Abgangsvorschau (alle aktiven Personen mit Abgang/Befristung und Sonderaufgaben)
  const vorgangSet = new Set(
    (abzug.besetzungsvorgaenge ?? [])
      .filter((v) => v.plan_id === zielPlanId)
      .map((v) => v.aufgabe_id),
  );
  const abgangsvorschau: AufgabenAbgangZeile[] = [];
  const kuerzelListe = (ids: string[]) =>
    ids.map((pid) => personById.get(pid)?.kuerzel ?? pid).sort(nachText((k) => k));

  for (const kz of kollegium) {
    if (kz.ist_platzhalter) continue;
    const datum = kz.abgang_voraussichtlich ?? kz.befristet_bis;
    if (!datum) continue;
    const eins = einsaetzeByPerson.get(kz.person_id) ?? [];
    if (eins.length === 0) continue;

    const av = berechneAbgangsvorschau(abzug, zielPlanId, kz.person_id, { heuteIso });
    const wirksameIds = new Set(eins.map((e) => e.einsatz.aufgabe_id));
    const aufgabenDetails = av.aufgaben
      .filter((a) => wirksameIds.has(a.aufgabe_id))
      .map((a) => ({
        ...felder(a, "aufgabe_id", "bezeichnung", "rolle", "anrechnung_ch"),
        weitere_traeger_kuerzel: kuerzelListe(a.weitere_traeger),
        reserve_kuerzel: kuerzelListe(a.qualifizierte_reserve),
        einzelabhaengig_ohne_reserve: a.einzelabhaengig_ohne_reserve,
        hat_besetzungsvorgang: vorgangSet.has(a.aufgabe_id),
      }));
    if (aufgabenDetails.length === 0) continue;

    abgangsvorschau.push({
      ...felder(kz, ...PERSON_KURZ),
      datum,
      grund: kz.abgang_voraussichtlich ? neutralisiereAbgangGrund(kz.abgang_art) : "Befristung endet",
      sicherheit: kz.abgang_voraussichtlich ? (kz.abgang_sicherheit ?? "angekündigt") : "feststehend",
      aufgaben_anzahl: aufgabenDetails.length,
      anrechnung_gesamt_ch: aufgabenDetails.reduce((s, a) => s + a.anrechnung_ch, 0),
      einzelabhaengig_ohne_reserve: aufgabenDetails.filter((a) => a.einzelabhaengig_ohne_reserve).length,
      aufgaben: aufgabenDetails,
    });
  }

  abgangsvorschau.sort(
    (a, b) =>
      b.einzelabhaengig_ohne_reserve - a.einzelabhaengig_ohne_reserve ||
      a.datum.localeCompare(b.datum) ||
      a.kuerzel.localeCompare(b.kuerzel, "de"),
  );

  // 4. Sachliche Gesprächsanlässe (Schutzklasse 1 + neutraler rücksprache_bis-Hinweis)
  const anlaesse: GespraechsanlassZeile[] = [];

  for (const av of abgangsvorschau) {
    if (av.datum <= in18Monaten && av.sicherheit !== "rechnerisch") {
      anlaesse.push({
        id: `ga_abg_${av.person_id}`,
        ...felder(av, ...PERSON_KURZ),
        kategorie: "abgang_uebergabe",
        dringlichkeit: av.einzelabhaengig_ohne_reserve > 0 || av.datum <= in6Monaten ? "hoch" : "mittel",
        titel: `Übergabe klären (${av.aufgaben_anzahl} Aufgabe${av.aufgaben_anzahl === 1 ? "" : "n"})`,
        detail: `${av.grund} am ${av.datum} (${av.sicherheit})${
          av.einzelabhaengig_ohne_reserve > 0
            ? ` · ${av.einzelabhaengig_ohne_reserve} einzelabhängig ohne Reserve`
            : ""
        }`,
        datum: av.datum,
      });
    }
  }

  for (const bb of belastungsbilanz) {
    if (bb.aufgaben_ohne_anrechnung >= 3) {
      anlaesse.push({
        id: `ga_bel_${bb.person_id}`,
        ...felder(bb, ...PERSON_KURZ),
        kategorie: "aufgabenbuendelung",
        dringlichkeit: "mittel",
        titel: `Hohe Aufgabenbündelung ohne Anrechnung (${bb.aufgaben_ohne_anrechnung} von ${bb.aufgaben_gesamt})`,
        detail: `Aufgaben: ${bb.aufgaben.map((a) => a.bezeichnung).slice(0, 4).join(", ")}${bb.aufgaben.length > 4 ? " …" : ""}`,
        datum: null,
      });
    }
  }

  // P2-5: Nur anstehende (nicht bereits beendete und nicht bereits übergebene) Einsätze als Gesprächsanlass!
  for (const e of wirksameEinsaetze) {
    if (!e.endet_am || e.endet_am < heuteIso || e.endet_am > in18Monaten) continue;
    if (hatEinsatzNachfolge(abzug.einsaetze, e, plan.partner_plan_id)) continue;
    const p = personById.get(e.person_id);
    const a = aufgabeById.get(e.aufgabe_id);
    if (!p || !a || p.ist_platzhalter) continue;
    anlaesse.push({
      id: `ga_end_${e.einsatz_id}`,
      ...felder(p, ...PERSON_KURZ),
      kategorie: "wahlamt_befristung",
      dringlichkeit: e.endet_am <= in6Monaten ? "hoch" : "info",
      titel: `Befristeter Einsatz / Wahlamt endet: ${a.bezeichnung}`,
      detail: `Rolle: ${e.rolle} · endet am ${e.endet_am}`,
      datum: e.endet_am,
    });
  }

  // P1-11: Nur den jeweils aktuellsten Nachweis auswerten (erneuerte Nachweise lösen keinen Alarm mehr aus!)
  for (const { neuester: pq } of aktuellsteNachweise.values()) {
    if (!pq.gueltig_bis || pq.gueltig_bis > in6Monaten) continue;
    const kz = kollegiumById.get(pq.person_id);
    if (!kz || kz.ist_platzhalter) continue;
    const q = qualById.get(pq.qualifikation_id);
    if (!q) continue;
    anlaesse.push({
      id: `ga_nw_${pq.person_id}_${pq.qualifikation_id}_${pq.gueltig_bis}`,
      ...felder(kz, ...PERSON_KURZ),
      kategorie: "nachweis_ablauf",
      dringlichkeit: pq.gueltig_bis < heuteIso ? "hoch" : "mittel",
      titel: `Pflichtnachweis ${pq.gueltig_bis < heuteIso ? "abgelaufen" : "läuft bald ab"}: ${q.bezeichnung}`,
      detail: `Gültig bis ${pq.gueltig_bis} · Auffrischung / neuen Nachweis anstoßen`,
      datum: pq.gueltig_bis,
    });
  }

  // Neutraler rücksprache_bis-Hinweis (ohne Inhalt der Vereinbarung Klasse 3!)
  const seenRuecksprache = new Set<string>();
  for (const vh of abzug.vereinbarung_hinweise ?? []) {
    if (!vh.ruecksprache_bis || vh.ruecksprache_bis < heuteIso) continue;
    if (seenRuecksprache.has(vh.person_id)) continue;
    seenRuecksprache.add(vh.person_id);
    const kz = kollegiumById.get(vh.person_id);
    if (!kz || kz.ist_platzhalter) continue;
    anlaesse.push({
      id: `ga_rs_${kz.person_id}`,
      ...felder(kz, ...PERSON_KURZ),
      kategorie: "ruecksprache_hinweis",
      dringlichkeit: "info",
      titel: `Rücksprache vor neuen Zusatzaufgaben vereinbart`,
      detail: `Neutraler Planungshinweis aktiv bis ${vh.ruecksprache_bis}`,
      datum: vh.ruecksprache_bis,
    });
  }

  const dringPrio = { hoch: 0, mittel: 1, info: 2 };
  anlaesse.sort(
    (a, b) =>
      dringPrio[a.dringlichkeit] - dringPrio[b.dringlichkeit] ||
      (a.datum ?? "9999-99-99").localeCompare(b.datum ?? "9999-99-99") ||
      a.kuerzel.localeCompare(b.kuerzel, "de"),
  );

  // 5. Wunsch-Bedarf-Abgleich (strikt NUR wenn selbstauskunft_aktiv === true!)
  const wunschBedarf: WunschBedarfTrefferZeile[] = [];
  if (selbstauskunftAktiv) {
    for (const w of abzug.wuensche) {
      if (!w.aufgabe_id) continue;
      if (w.verfaellt_am && w.verfaellt_am < heuteIso) continue;
      if (!istWunschSichtbarFuerSchulleitung(w.sichtbar_fuer)) continue;
      const p = personById.get(w.person_id);
      const a = aufgabeById.get(w.aufgabe_id);
      if (!p || !a || a.aktiv === false) continue;
      const cnt = traegerByAufgabe.get(a.aufgabe_id)?.length ?? 0;
      wunschBedarf.push({
        wunsch_id: w.wunsch_id,
        ...felder(p, "person_id", "kuerzel", "name"),
        aufgabe_id: a.aufgabe_id,
        aufgabe_bezeichnung: a.bezeichnung,
        richtung: w.richtung,
        sichtbar_fuer: w.sichtbar_fuer,
        aufgabe_status: cnt === 0 ? "unbesetzt" : cnt === 1 ? "allein besetzt" : `${cnt} Träger`,
      });
    }
  }

  return {
    plan_id: plan.plan_id,
    halbjahr: plan.halbjahr,
    selbstauskunft_aktiv: selbstauskunftAktiv,
    belastungsbilanz,
    ungenutzte_qualifikationen: ungenutzte,
    aufgaben_abgangsvorschau: abgangsvorschau,
    gespraechsanlaesse: anlaesse,
    wunsch_bedarf_abgleich: wunschBedarf,
  };
}
