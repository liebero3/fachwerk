import path from "node:path";
import { and, asc, eq } from "drizzle-orm";
import {
  aenderungsprotokoll,
  createVerifiedBackup,
  eingangsprognose,
  lerngruppe,
  newId,
  person,
  planstand,
  prognoseszenario,
  toCentihours,
  uebergangsannahme,
  variante_aenderung,
  withImmediateTransaction,
  zuteilung,
  type Centihours,
  type FachwerkConnection,
} from "@fachwerk/schema";
import {
  berechneAbgangsvorschau,
  berechneFachbilanz,
  berechneGanzkursKorridor,
  berechneKollegiumListe,
  ermittleWirksameZuteilungen,
  pruefeUnterrichtsQualifikation,
  pruefeUvAbgleich,
  wendeDeltaVarianteAn,
} from "./abfragen.ts";
import { ladePlanAbzugAusDb } from "./import-service.ts";
import { lokalesDatumDe } from "./stufe3-helfer.ts";
import {
  Fachfehler,
  istGueltigesIsoDatum,
  istGueltigesSchuljahr,
  kanonischerJahrgang,
} from "./validierung.ts";
import type {
  KorridorErgebnis,
  KorridorKursEingabe,
  PlanAbzug,
  PrognoseszenarioRec,
  UvKonflikt,
  ZuteilungRec,
} from "./types.ts";

function parseStartJahr(halbjahr: string): number {
  const m = /^(\d{4})/.exec(halbjahr.trim());
  return m ? Number.parseInt(m[1]!, 10) : 2026;
}

function formatSchuljahr(startJahr: number): string {
  const nextTwo = String((startJahr + 1) % 100).padStart(2, "0");
  return `${startJahr}/${nextTwo}`;
}

export interface MehrjahresJahrPunkt {
  jahr_offset: number;
  schuljahr: string;
  stichtag: string;
  zuege_sek1: Record<string, number>;
  sus_sek2: { EF: number; Q1: number; Q2: number };
  sek1_stundentafel_ch: Centihours;
  sek1_rest_ch: Centihours;
  sek1_bedarf_ch: Centihours;
  sek2_rest_ch: Centihours;
  sek2_min_ch: Centihours;
  sek2_max_standard_ch: Centihours;
  sek2_max_konservativ_ch: Centihours;
  sek2_proportional_ch: Centihours;
  gesamt_min_ch: Centihours;
  gesamt_max_standard_ch: Centihours;
  gesamt_max_konservativ_ch: Centihours;
  gesamt_proportional_ch: Centihours;
  korridor_details: KorridorErgebnis["details"];
  kap_bleibend_ch: Centihours;
  kap_bleibend_fachgerecht_ch: Centihours;
  kap_platzhalter_ch: Centihours;
  wegfall_feststehend_ch: Centihours;
  wegfall_angekuendigt_ch: Centihours;
  wegfall_rechnerisch_ch: Centihours;
  kap_ohne_sichere_abgaenge_ch: Centihours;
  kap_ohne_alle_abgaenge_ch: Centihours;
  luecke_sicher_min_ch: Centihours;
  luecke_sicher_max_ch: Centihours;
  luecke_inkl_rechnerisch_min_ch: Centihours;
  luecke_inkl_rechnerisch_max_ch: Centihours;
  /** Unterjähriger Wegfall ab 2. HJ (z. B. Abgang zum 31.01. innerhalb des Schuljahrs, Stufe-4-Vormerkung). */
  unterjaehriger_wegfall_hj2_ch?: Centihours;
  unterjaehrige_abgaenge_hj2?: Array<{ kuerzel: string; datum: string; sicherheit: string; stunden_ch: Centihours }>;
}

export interface FachAbgangPerson {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  abgang_voraussichtlich: string;
  abgang_art: string | null;
  abgang_sicherheit: string;
  stunden_im_fach_ch: Centihours;
  stunden_sek1_ch: Centihours;
  stunden_sek2_ch: Centihours;
}

export interface MehrjahresVorschauDaten {
  fach_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  basis_plan_id: string;
  basis_schuljahr: string;
  bezugs_halbjahr: "1. HJ" | "2. HJ";
  berechnet_fuer_variante: string | null;
  szenario: PrognoseszenarioRec;
  verfuegbare_szenarien: PrognoseszenarioRec[];
  hat_stundentafel: boolean;
  hat_sek2_kurse: boolean;
  annahmen_hinweise: string[];
  jahre: MehrjahresJahrPunkt[];
  abgaenge: FachAbgangPerson[];
}

/**
 * Vollständige 2–7-Jahres-Vorschau für ein Fach (P1-3, P1-4, P2-7, P2-8):
 * - Sek I = Stundentafel-Anteil (skaliert mit Zügen, streng nach Bezugs-Halbjahr) + Rest-Anteil (WP/Förder)
 * - Sek II = Ganzkurs-Korridor (GK/LK) + Rest-Anteil (VTF/PJK/ZK/sonstige)
 * - Invariante bei t=0: sek1_bedarf_ch == basisSek1Soll (wenn vorhanden), sek2_proportional_ch == basisSek2Soll (wenn Kurse vollständig)
 * - Platzhalter-Lehrkräfte werden getrennt von bleibendem Bestand ausgewiesen
 */
export function berechneMehrjahresVorschau(
  abzug: PlanAbzug,
  basisPlanId: string,
  fachId: string,
  szenarioId?: string | null,
  horizontJahre = 7,
  optionen?: {
    zuteilungenOverride?: ZuteilungRec[];
    varianteBezeichnung?: string | null;
  },
): MehrjahresVorschauDaten | null {
  const plan = abzug.planstaende.find((p) => p.plan_id === basisPlanId);
  const f = abzug.faecher.find((x) => x.fach_id === fachId);
  if (!plan || !f) return null;

  const isHj2 = plan.halbjahr.endsWith("-2");
  const bezugsHalbjahr: "1. HJ" | "2. HJ" = isHj2 ? "2. HJ" : "1. HJ";
  const annahmenHinweise: string[] = [];

  const szenarien = abzug.prognoseszenarien ?? [];
  const hasExplicitStandard = szenarien.some((s) => s.ist_standard);
  let gewaehltesSzenario: PrognoseszenarioRec;
  if (szenarioId && szenarien.some((s) => s.szenario_id === szenarioId)) {
    gewaehltesSzenario = szenarien.find((s) => s.szenario_id === szenarioId)!;
  } else if (hasExplicitStandard) {
    gewaehltesSzenario = szenarien.find((s) => s.ist_standard)!;
  } else if (szenarien.length > 0) {
    gewaehltesSzenario = szenarien[0]!;
    annahmenHinweise.push(
      `Kein Standardszenario markiert – es wird das erste Szenario („${gewaehltesSzenario.bezeichnung}“) verwendet.`,
    );
  } else {
    gewaehltesSzenario = {
      szenario_id: "__standard__",
      bezeichnung: "Fortschreibung aktueller Stand",
      beschreibung: "Standard-Fortschreibung ohne gesonderte Eingangsprognose.",
      ist_standard: true,
      kurs_max_gk: 28,
      kurs_max_lk: 24,
    };
    annahmenHinweise.push(
      "Kein Prognoseszenario hinterlegt – es wird mit unveränderter Zügigkeit und Standard-Richtgrößen (GK 28, LK 24) gerechnet.",
    );
  }

  const startJahr = parseStartJahr(plan.halbjahr);
  const eingangMap = new Map<string, { zuege: number; schuelerzahl: number }>();
  for (const ep of abzug.eingangsprognosen ?? []) {
    if (ep.szenario_id === gewaehltesSzenario.szenario_id) {
      eingangMap.set(ep.schuljahr, { zuege: ep.zuege, schuelerzahl: ep.schuelerzahl });
    }
  }
  const uebergangMap = new Map<string, { verbleib_faktor: number; zuzug_extern: number }>();
  for (const ua of abzug.uebergangsannahmen ?? []) {
    if (ua.szenario_id === gewaehltesSzenario.szenario_id) {
      uebergangMap.set(kanonischerJahrgang(ua.ziel_jahrgang), {
        verbleib_faktor: ua.verbleib_faktor,
        zuzug_extern: ua.zuzug_extern,
      });
    }
  }

  // Basis-Jahrgangsgerüst t = 0 aufbauen (falls Partner-Plan es hält, darauf zurückfallen)
  let basisGeruest = abzug.jahrgangsgerueste.filter((g) => g.plan_id === basisPlanId);
  if (basisGeruest.length === 0 && plan.partner_plan_id) {
    basisGeruest = abzug.jahrgangsgerueste.filter((g) => g.plan_id === plan.partner_plan_id);
  }
  const zuegeSerie: Array<Record<string, number>> = [];
  const susSerie: Array<Record<string, number>> = [];

  const z0: Record<string, number> = {};
  const s0: Record<string, number> = {};
  for (const g of basisGeruest) {
    const k = kanonischerJahrgang(g.jahrgang);
    if (g.zuege !== null) z0[k] = g.zuege;
    s0[k] = g.schuelerzahl;
  }
  let fehlendesGeruest = basisGeruest.length === 0;
  const fallbackZuege = z0["5"] ?? z0["6"] ?? 4;
  const fallbackSus = s0["5"] ?? fallbackZuege * 27;
  for (const k of ["5", "6", "7", "8", "9", "10"] as const) {
    if (z0[k] === undefined) {
      z0[k] = fallbackZuege;
      fehlendesGeruest = true;
    }
    if (s0[k] === undefined) s0[k] = z0[k]! * 27;
  }
  for (const k of ["EF", "Q1", "Q2"] as const) {
    if (s0[k] === undefined) s0[k] = s0["10"] ?? fallbackSus;
  }
  if (fehlendesGeruest) {
    annahmenHinweise.push(
      `Jahrgangsgerüst unvollständig – fehlende Jahrgänge mit Rückfallwert (${fallbackZuege} Züge / ~27 SuS je Zug) angesetzt.`,
    );
  }
  zuegeSerie.push(z0);
  susSerie.push(s0);

  let letzterEingang = { zuege: z0["5"] ?? fallbackZuege, schuelerzahl: s0["5"] ?? fallbackSus };
  let fallbackUebergangGenutzt = false;

  for (let t = 1; t <= horizontJahre; t++) {
    const sj = formatSchuljahr(startJahr + t);
    const prevZ = zuegeSerie[t - 1]!;
    const prevS = susSerie[t - 1]!;
    const curZ: Record<string, number> = {};
    const curS: Record<string, number> = {};

    const ep = eingangMap.get(sj) ?? letzterEingang;
    letzterEingang = ep;
    curZ["5"] = ep.zuege;
    curS["5"] = ep.schuelerzahl;

    for (let jg = 6; jg <= 10; jg++) {
      const k = String(jg);
      const prevK = String(jg - 1);
      const ua = uebergangMap.get(k) ?? { verbleib_faktor: 1.0, zuzug_extern: 0 };
      curZ[k] = prevZ[prevK] ?? fallbackZuege;
      curS[k] = Math.max(0, Math.round((prevS[prevK] ?? 0) * ua.verbleib_faktor) + ua.zuzug_extern);
    }

    const uaEf = uebergangMap.get("EF");
    const uaQ1 = uebergangMap.get("Q1");
    const uaQ2 = uebergangMap.get("Q2");
    if (!uaEf || !uaQ1 || !uaQ2) fallbackUebergangGenutzt = true;

    const effEf = uaEf ?? { verbleib_faktor: 0.95, zuzug_extern: 0 };
    const effQ1 = uaQ1 ?? { verbleib_faktor: 0.98, zuzug_extern: 0 };
    const effQ2 = uaQ2 ?? { verbleib_faktor: 0.98, zuzug_extern: 0 };

    curS["EF"] = Math.max(0, Math.round((prevS["10"] ?? 0) * effEf.verbleib_faktor) + effEf.zuzug_extern);
    curS["Q1"] = Math.max(0, Math.round((prevS["EF"] ?? 0) * effQ1.verbleib_faktor) + effQ1.zuzug_extern);
    curS["Q2"] = Math.max(0, Math.round((prevS["Q1"] ?? 0) * effQ2.verbleib_faktor) + effQ2.zuzug_extern);

    zuegeSerie.push(curZ);
    susSerie.push(curS);
  }
  if (fallbackUebergangGenutzt) {
    annahmenHinweise.push(
      "Fehlende Oberstufen-Übergangsannahmen mit Standardfaktoren angesetzt (EF 0,95 · Q1/Q2 0,98 · 0 extern).",
    );
  }

  // Sek I Stundentafel für das Fach (neuestes gueltig_ab <= plan.gilt_ab je kanonischem Jahrgang)
  const sek1Aufgabe = abzug.aufgaben.find((a) => a.fach_id === fachId && a.stufe === "Sek I");
  const sek2Aufgabe = abzug.aufgaben.find((a) => a.fach_id === fachId && a.stufe === "Sek II");

  const stMap = new Map<string, { wochenstunden_ch: Centihours; halbjahre: string; gueltig_ab: string }>();
  if (sek1Aufgabe) {
    const geordnet = abzug.stundentafeln
      .filter((st) => st.aufgabe_id === sek1Aufgabe.aufgabe_id)
      .sort((a, b) => a.gueltig_ab.localeCompare(b.gueltig_ab));
    for (const st of geordnet) {
      if (st.gueltig_ab > plan.gilt_ab && stMap.has(kanonischerJahrgang(st.jahrgang))) {
        continue;
      }
      const k = kanonischerJahrgang(st.jahrgang);
      const prev = stMap.get(k);
      if (!prev || (st.gueltig_ab <= plan.gilt_ab && st.gueltig_ab >= prev.gueltig_ab)) {
        stMap.set(k, {
          wochenstunden_ch: st.wochenstunden_ch,
          halbjahre: st.halbjahre,
          gueltig_ab: st.gueltig_ab,
        });
      }
    }
  }
  const hatStundentafel = stMap.size > 0;
  const basisSek1BedarfCh = sek1Aufgabe
    ? (abzug.bedarfe.find((b) => b.plan_id === basisPlanId && b.aufgabe_id === sek1Aufgabe.aufgabe_id)
        ?.soll_stunden_ch ?? 0)
    : 0;
  const basisSek2BedarfCh = sek2Aufgabe
    ? (abzug.bedarfe.find((b) => b.plan_id === basisPlanId && b.aufgabe_id === sek2Aufgabe.aufgabe_id)
        ?.soll_stunden_ch ?? 0)
    : 0;

  if (!hatStundentafel && basisSek1BedarfCh > 0) {
    annahmenHinweise.push(
      "Keine Sek-I-Stundentafel für dieses Fach hinterlegt – Sek-I-Bedarf wird proportional zu den Zügen fortgeschrieben.",
    );
  }

  // Sek I Stundentafel-Anteil bei t = 0 (streng halbjahresgenau nach bezugsHalbjahr, P1-4)
  let sek1StundentafelT0 = 0;
  if (hatStundentafel) {
    for (const [jgKey, st] of stMap.entries()) {
      if (!isHj2 && st.halbjahre === "nur das zweite") continue;
      if (isHj2 && st.halbjahre === "nur das erste") continue;
      sek1StundentafelT0 += (z0[jgKey] ?? 0) * st.wochenstunden_ch;
    }
  }
  // P1-3: Sek I Rest-Anteil (WP, Förder, sonstige Kurse außerhalb der Klassenverbands-Stundentafel)
  const sek1RestT0 = hatStundentafel ? Math.max(0, basisSek1BedarfCh - sek1StundentafelT0) : 0;
  if (sek1RestT0 > 0) {
    annahmenHinweise.push(
      `Sek I enthält ${(sek1RestT0 / 100).toFixed(1).replace(".", ",")} Std. außerhalb des Klassenverbands (z. B. WP/Förder); dieser Anteil wird proportional zur Sek-I-Zügigkeit fortgeschrieben.`,
    );
  }

  // Sek II Ist-Kurse für Ganzkurs-Korridor sammeln (EF/Q1/Q2, GK/LK) + Rest-Anteil (VTF/PJK/ZK, P1-3)
  const sek2Gruppen = new Map<
    string,
    { jahrgang: "EF" | "Q1" | "Q2"; kursart: "GK" | "LK"; kurse_ist: number; schueler_ist: number; wsSum: number }
  >();
  let sek2GkLkSumChT0 = 0;
  let sek2SonstigeKurseChT0 = 0;
  let fallbackKursSusGenutzt = false;

  if (sek2Aufgabe) {
    for (const lg of abzug.lerngruppen) {
      const imPaar =
        lg.plan_id === plan.plan_id ||
        (plan.partner_plan_id !== null && lg.plan_id === plan.partner_plan_id);
      if (!imPaar || lg.aufgabe_id !== sek2Aufgabe.aufgabe_id) continue;
      if (!isHj2 && !(lg.gilt_in === "beide" || lg.gilt_in === "nur 1. HJ")) continue;
      if (isHj2 && !(lg.gilt_in === "beide" || lg.gilt_in === "nur 2. HJ")) continue;
      if (lg.wochenstunden_ch <= 0 || lg.kooperation === "Kurs an Partnerschule") continue;

      const jg = kanonischerJahrgang(lg.jahrgang);
      const kaNorm = lg.kursart.toUpperCase();
      const kursart: "GK" | "LK" | null =
        kaNorm.startsWith("LK") || kaNorm.includes("LEISTUNGSKURS")
          ? "LK"
          : kaNorm.startsWith("GK") || kaNorm.includes("GRUNDKURS")
            ? "GK"
            : null;

      if ((jg === "EF" || jg === "Q1" || jg === "Q2") && kursart) {
        const key = `${jg}::${kursart}`;
        const cur = sek2Gruppen.get(key) ?? {
          jahrgang: jg,
          kursart,
          kurse_ist: 0,
          schueler_ist: 0,
          wsSum: 0,
        };
        cur.kurse_ist += 1;
        if (lg.schuelerzahl === null) fallbackKursSusGenutzt = true;
        cur.schueler_ist += lg.schuelerzahl ?? (kursart === "LK" ? 16 : 20);
        cur.wsSum += lg.wochenstunden_ch / 100;
        sek2Gruppen.set(key, cur);
        sek2GkLkSumChT0 += lg.wochenstunden_ch;
      } else {
        // VTF, PJK, ZK oder sonstige Sek-II-Kurse (P1-3)
        sek2SonstigeKurseChT0 += lg.wochenstunden_ch;
      }
    }
  }
  const hatSek2Kurse = sek2Gruppen.size > 0;
  // Falls der Sek-II-Sollbedarf höher liegt als GK/LK (z. B. durch VTF/PJK/ZK oder offenen Bedarf),
  // den Restanteil ehrlich erfassen und proportional zur Sek-II-Schülerzahl fortschreiben!
  const sek2RestT0 = hatSek2Kurse
    ? Math.max(sek2SonstigeKurseChT0, Math.max(0, basisSek2BedarfCh - sek2GkLkSumChT0))
    : 0;
  if (fallbackKursSusGenutzt) {
    annahmenHinweise.push(
      "Für einzelne Oberstufenkurse fehlte die Schülerzahl – Rückfallwerte (GK 20, LK 16 SuS) angesetzt.",
    );
  }
  if (sek2RestT0 > 0) {
    annahmenHinweise.push(
      `Sek II enthält ${(sek2RestT0 / 100).toFixed(1).replace(".", ",")} Std. außerhalb von GK/LK (z. B. Vertiefungs-, Projekt- oder Zusatzkurse); proportional zur Sek-II-Schülerzahl fortgeschrieben.`,
    );
  }

  // Aktuelle Stunden je Person im Fach sammeln (für Kapazitätsstapelung & Abgangsliste)
  const wirksam = ermittleWirksameZuteilungen(abzug, basisPlanId, optionen?.zuteilungenOverride);
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const personFachStd = new Map<
    string,
    { gesamt_ch: Centihours; fachgerecht_ch: Centihours; sek1_ch: Centihours; sek2_ch: Centihours }
  >();

  for (const w of wirksam) {
    if (w.aufgabe.fach_id !== fachId || w.zuteilung.doppelbesetzung) continue;
    const pid = w.zuteilung.person_id;
    const cur = personFachStd.get(pid) ?? { gesamt_ch: 0, fachgerecht_ch: 0, sek1_ch: 0, sek2_ch: 0 };
    const std = w.zuteilung.deputat_stunden_ch;
    cur.gesamt_ch += std;
    if (w.aufgabe.stufe === "Sek II") cur.sek2_ch += std;
    else cur.sek1_ch += std;
    const rang = pruefeUnterrichtsQualifikation(abzug, pid, fachId, w.aufgabe.stufe);
    if (rang === "Lehrbefähigung" || rang === "Unterrichtserlaubnis") {
      cur.fachgerecht_ch += std;
    }
    personFachStd.set(pid, cur);
  }

  const basisZuegeSum = ["5", "6", "7", "8", "9", "10"].reduce((a, k) => a + (z0[k] ?? 0), 0) || 1;
  const basisSek2SusSum = (s0["EF"] ?? 0) + (s0["Q1"] ?? 0) + (s0["Q2"] ?? 0);
  const jahre: MehrjahresJahrPunkt[] = [];

  for (let t = 0; t <= horizontJahre; t++) {
    const sj = formatSchuljahr(startJahr + t);
    const stichtag = isHj2 ? `${startJahr + t + 1}-02-01` : `${startJahr + t}-08-01`;
    const curZ = zuegeSerie[t]!;
    const curS = susSerie[t]!;
    const curZuegeSum = ["5", "6", "7", "8", "9", "10"].reduce((a, k) => a + (curZ[k] ?? 0), 0);

    // 1. Sek I Bedarf (Stundentafel exakt + Rest-Anteil proportional zu Zügen)
    let sek1StundentafelCh = 0;
    let sek1RestCh = 0;
    if (hatStundentafel) {
      for (const [jgKey, st] of stMap.entries()) {
        if (!isHj2 && st.halbjahre === "nur das zweite") continue;
        if (isHj2 && st.halbjahre === "nur das erste") continue;
        sek1StundentafelCh += (curZ[jgKey] ?? 0) * st.wochenstunden_ch;
      }
      sek1RestCh =
        t === 0 ? sek1RestT0 : Math.round((sek1RestT0 * curZuegeSum) / basisZuegeSum);
    } else if (basisSek1BedarfCh > 0) {
      sek1RestCh =
        t === 0 ? basisSek1BedarfCh : Math.round((basisSek1BedarfCh * curZuegeSum) / basisZuegeSum);
    }
    const sek1BedarfCh = sek1StundentafelCh + sek1RestCh;

    // 2. Sek II Bedarf (Ganzkurs-Korridor + Rest-Anteil für VTF/PJK/ZK)
    const curSek2SusSum = (curS["EF"] ?? 0) + (curS["Q1"] ?? 0) + (curS["Q2"] ?? 0);
    const sek2RestCh =
      t === 0
        ? sek2RestT0
        : basisSek2SusSum > 0
          ? Math.round((sek2RestT0 * curSek2SusSum) / basisSek2SusSum)
          : sek2RestT0;

    let sek2MinCh = basisSek2BedarfCh;
    let sek2MaxStdCh = basisSek2BedarfCh;
    let sek2MaxKonsCh = basisSek2BedarfCh;
    let sek2PropCh = basisSek2BedarfCh;
    let korridorDetails: KorridorErgebnis["details"] = [];

    if (hatSek2Kurse) {
      if (t === 0) {
        // Bei t=0 sind die aktuellen Kurse Ist-Realität: kein künstliches Auf-/Abrunden im Basisjahr!
        sek2MinCh = sek2GkLkSumChT0 + sek2RestCh;
        sek2MaxStdCh = sek2GkLkSumChT0 + sek2RestCh;
        sek2MaxKonsCh = sek2GkLkSumChT0 + sek2RestCh;
        sek2PropCh = sek2GkLkSumChT0 + sek2RestCh;
        korridorDetails = [...sek2Gruppen.values()].map((g) => ({
          jahrgang: g.jahrgang,
          kursart: g.kursart,
          kurse_min: g.kurse_ist,
          kurse_max_standard: g.kurse_ist,
          kurse_max_konservativ: g.kurse_ist,
          proportional_std: Math.round(g.wsSum * 10) / 10,
        }));
      } else {
        const eingaben: KorridorKursEingabe[] = [];
        for (const g of sek2Gruppen.values()) {
          const baseJgSus = s0[g.jahrgang] ?? 0;
          const curJgSus = curS[g.jahrgang] ?? baseJgSus;
          const faktor = baseJgSus > 0 ? curJgSus / baseJgSus : 1;
          const susProg = Math.round(g.schueler_ist * faktor);
          const wsJeKurs =
            g.kurse_ist > 0 ? Math.round((g.wsSum / g.kurse_ist) * 10) / 10 : g.kursart === "LK" ? 5 : 3;
          eingaben.push({
            jahrgang: g.jahrgang,
            kursart: g.kursart,
            kurse_ist: g.kurse_ist,
            schueler_ist: g.schueler_ist,
            schueler_prog: susProg,
            wochenstunden_je_kurs: wsJeKurs,
          });
        }
        const korr = berechneGanzkursKorridor(eingaben, {
          kursMaxGk: gewaehltesSzenario.kurs_max_gk,
          kursMaxLk: gewaehltesSzenario.kurs_max_lk,
        });
        sek2MinCh = toCentihours(korr.untergrenze_std) + sek2RestCh;
        sek2MaxStdCh = toCentihours(korr.obergrenze_standard_std) + sek2RestCh;
        sek2MaxKonsCh = toCentihours(korr.obergrenze_konservativ_std) + sek2RestCh;
        sek2PropCh = toCentihours(korr.proportional_std) + sek2RestCh;
        korridorDetails = korr.details;
      }
    }

    // 3. Kapazität gestapelt nach Abgangssicherheit (Platzhalter getrennt, P2-8 + 31.01.-Halbjahresgranularität)
    const stichtagHj2 = `${startJahr + t + 1}-02-01`;
    let kapBleibend = 0;
    let kapBleibendFachgerecht = 0;
    let kapPlatzhalter = 0;
    let wegFest = 0;
    let wegAngek = 0;
    let wegRech = 0;
    let unterjaehrigHj2Ch = 0;
    const unterjaehrigHj2Liste: Array<{ kuerzel: string; datum: string; sicherheit: string; stunden_ch: Centihours }> = [];

    for (const [pid, stds] of personFachStd.entries()) {
      const p = personById.get(pid);
      if (p?.ist_platzhalter) {
        kapPlatzhalter += stds.gesamt_ch;
        continue;
      }
      const abg = p?.abgang_voraussichtlich;
      const sich = p?.abgang_sicherheit;
      if (abg && abg < stichtag && sich) {
        if (sich === "feststehend") wegFest += stds.gesamt_ch;
        else if (sich === "angekündigt") wegAngek += stds.gesamt_ch;
        else wegRech += stds.gesamt_ch;
      } else {
        kapBleibend += stds.gesamt_ch;
        kapBleibendFachgerecht += stds.fachgerecht_ch;
        if (!isHj2 && abg && sich && abg >= stichtag && abg < stichtagHj2) {
          unterjaehrigHj2Ch += stds.gesamt_ch;
          unterjaehrigHj2Liste.push({
            kuerzel: p?.kuerzel ?? pid,
            datum: abg,
            sicherheit: sich,
            stunden_ch: stds.gesamt_ch,
          });
        }
      }
    }

    const kapOhneSichere = kapBleibend + wegRech;
    const kapOhneAlle = kapBleibend;
    const gesamtMin = sek1BedarfCh + sek2MinCh;
    const gesamtMaxStd = sek1BedarfCh + sek2MaxStdCh;
    const gesamtMaxKons = sek1BedarfCh + sek2MaxKonsCh;
    const gesamtProp = sek1BedarfCh + sek2PropCh;

    jahre.push({
      jahr_offset: t,
      schuljahr: sj,
      stichtag,
      zuege_sek1: {
        "5": curZ["5"] ?? 0,
        "6": curZ["6"] ?? 0,
        "7": curZ["7"] ?? 0,
        "8": curZ["8"] ?? 0,
        "9": curZ["9"] ?? 0,
        "10": curZ["10"] ?? 0,
      },
      sus_sek2: {
        EF: curS["EF"] ?? 0,
        Q1: curS["Q1"] ?? 0,
        Q2: curS["Q2"] ?? 0,
      },
      sek1_stundentafel_ch: sek1StundentafelCh,
      sek1_rest_ch: sek1RestCh,
      sek1_bedarf_ch: sek1BedarfCh,
      sek2_rest_ch: sek2RestCh,
      sek2_min_ch: sek2MinCh,
      sek2_max_standard_ch: sek2MaxStdCh,
      sek2_max_konservativ_ch: sek2MaxKonsCh,
      sek2_proportional_ch: sek2PropCh,
      gesamt_min_ch: gesamtMin,
      gesamt_max_standard_ch: gesamtMaxStd,
      gesamt_max_konservativ_ch: gesamtMaxKons,
      gesamt_proportional_ch: gesamtProp,
      korridor_details: korridorDetails,
      kap_bleibend_ch: kapBleibend,
      kap_bleibend_fachgerecht_ch: kapBleibendFachgerecht,
      kap_platzhalter_ch: kapPlatzhalter,
      wegfall_feststehend_ch: wegFest,
      wegfall_angekuendigt_ch: wegAngek,
      wegfall_rechnerisch_ch: wegRech,
      kap_ohne_sichere_abgaenge_ch: kapOhneSichere,
      kap_ohne_alle_abgaenge_ch: kapOhneAlle,
      luecke_sicher_min_ch: Math.max(0, gesamtMin - kapOhneSichere),
      luecke_sicher_max_ch: Math.max(0, gesamtMaxStd - kapOhneSichere),
      luecke_inkl_rechnerisch_min_ch: Math.max(0, gesamtMin - kapOhneAlle),
      luecke_inkl_rechnerisch_max_ch: Math.max(0, gesamtMaxStd - kapOhneAlle),
      unterjaehriger_wegfall_hj2_ch: unterjaehrigHj2Ch,
      unterjaehrige_abgaenge_hj2: unterjaehrigHj2Liste,
    });
  }

  // Alle abgängigen Lehrkräfte dieses Fachs innerhalb des Horizonts
  const endStichtag = isHj2
    ? `${startJahr + horizontJahre + 1}-02-01`
    : `${startJahr + horizontJahre}-08-01`;
  const abgaenge: FachAbgangPerson[] = [];
  for (const [pid, stds] of personFachStd.entries()) {
    const p = personById.get(pid);
    if (!p || p.ist_platzhalter || !p.abgang_voraussichtlich || !p.abgang_sicherheit) continue;
    if (p.abgang_voraussichtlich >= endStichtag) continue;
    abgaenge.push({
      person_id: pid,
      kuerzel: p.kuerzel,
      name: p.name,
      vorname: p.vorname,
      abgang_voraussichtlich: p.abgang_voraussichtlich,
      abgang_art: p.abgang_art,
      abgang_sicherheit: p.abgang_sicherheit,
      stunden_im_fach_ch: stds.gesamt_ch,
      stunden_sek1_ch: stds.sek1_ch,
      stunden_sek2_ch: stds.sek2_ch,
    });
  }
  abgaenge.sort((a, b) => a.abgang_voraussichtlich.localeCompare(b.abgang_voraussichtlich));

  return {
    fach_id: f.fach_id,
    fach_kuerzel: f.kuerzel,
    fach_bezeichnung: f.bezeichnung,
    basis_plan_id: basisPlanId,
    basis_schuljahr: formatSchuljahr(startJahr),
    bezugs_halbjahr: bezugsHalbjahr,
    berechnet_fuer_variante: optionen?.varianteBezeichnung ?? null,
    szenario: gewaehltesSzenario,
    verfuegbare_szenarien: szenarien,
    hat_stundentafel: hatStundentafel,
    hat_sek2_kurse: hatSek2Kurse,
    annahmen_hinweise: annahmenHinweise,
    jahre,
    abgaenge,
  };
}

export interface AusschreibungAufgabeBefund {
  aufgabe_id: string;
  bezeichnung: string;
  abgehende_person_id: string;
  abgehende_person_kuerzel: string;
  abgang_voraussichtlich: string;
  abgang_sicherheit: string;
  rolle: string;
  anrechnung_ch: Centihours;
  weitere_traeger: string[];
  qualifizierte_reserve: string[];
  interessierte: string[];
  einzelabhaengig_ohne_reserve: boolean;
}

export interface AusschreibungsGrundlagenDaten {
  vorschau: MehrjahresVorschauDaten;
  ziel_jahr: MehrjahresJahrPunkt;
  max_luecke_sicher_min_ch: Centihours;
  max_luecke_sicher_max_ch: Centihours;
  max_luecke_rechnerisch_max_ch: Centihours;
  aufgaben_kritisch: AusschreibungAufgabeBefund[];
  aufgaben_mit_reserve: AusschreibungAufgabeBefund[];
}

export function berechneAusschreibungsgrundlagen(
  abzug: PlanAbzug,
  basisPlanId: string,
  fachId: string,
  szenarioId?: string | null,
  zielJahre = 3,
  optionen?: {
    zuteilungenOverride?: ZuteilungRec[];
    varianteBezeichnung?: string | null;
  },
): AusschreibungsGrundlagenDaten | null {
  const vorschau = berechneMehrjahresVorschau(abzug, basisPlanId, fachId, szenarioId, 7, optionen);
  if (!vorschau) return null;

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const selbstauskunftAktiv = abzug.schule_einstellung?.selbstauskunft_aktiv ?? false;

  const zielJahr = vorschau.jahre[Math.min(zielJahre, vorschau.jahre.length - 1)]!;
  const maxLueckeSicherMin = Math.max(...vorschau.jahre.map((j) => j.luecke_sicher_min_ch));
  const maxLueckeSicherMax = Math.max(...vorschau.jahre.map((j) => j.luecke_sicher_max_ch));
  const maxLueckeRechMax = Math.max(...vorschau.jahre.map((j) => j.luecke_inkl_rechnerisch_max_ch));

  const kritisch: AusschreibungAufgabeBefund[] = [];
  const mitReserve: AusschreibungAufgabeBefund[] = [];

  const heuteIso = lokalesDatumDe();
  for (const abg of vorschau.abgaenge) {
    const av = berechneAbgangsvorschau(abzug, basisPlanId, abg.person_id, {
      heuteIso,
      nurWennSelbstauskunftAktiv: true,
    });
    for (const a of av.aufgaben) {
      const befund: AusschreibungAufgabeBefund = {
        aufgabe_id: a.aufgabe_id,
        bezeichnung: a.bezeichnung,
        abgehende_person_id: abg.person_id,
        abgehende_person_kuerzel: abg.kuerzel,
        abgang_voraussichtlich: abg.abgang_voraussichtlich,
        abgang_sicherheit: abg.abgang_sicherheit,
        rolle: a.rolle,
        anrechnung_ch: a.anrechnung_ch,
        weitere_traeger: a.weitere_traeger.map((id) => personById.get(id)?.kuerzel ?? id),
        qualifizierte_reserve: a.qualifizierte_reserve.map((id) => personById.get(id)?.kuerzel ?? id),
        interessierte: selbstauskunftAktiv
          ? a.interessierte.map((id) => personById.get(id)?.kuerzel ?? id)
          : [],
        einzelabhaengig_ohne_reserve: a.einzelabhaengig_ohne_reserve,
      };
      if (a.einzelabhaengig_ohne_reserve) kritisch.push(befund);
      else mitReserve.push(befund);
    }
  }

  return {
    vorschau,
    ziel_jahr: zielJahr,
    max_luecke_sicher_min_ch: maxLueckeSicherMin,
    max_luecke_sicher_max_ch: maxLueckeSicherMax,
    max_luecke_rechnerisch_max_ch: maxLueckeRechMax,
    aufgaben_kritisch: kritisch,
    aufgaben_mit_reserve: mitReserve,
  };
}

// ---------------------------------------------------------------------------
// Delta-Varianten: Vergleich (beide HJ!), Erstellen, Prüfen, Atomare Übernahme
// ---------------------------------------------------------------------------

export interface HalbjahrDiffDaten {
  plan_id: string;
  halbjahr: string;
  betroffene_faecher: Array<{
    aufgabe_id: string;
    fach_kuerzel: string;
    fach_bezeichnung: string;
    stufe: string;
    alt_ist_ch: Centihours;
    neu_ist_ch: Centihours;
    alt_fachfremd_ch: Centihours;
    neu_fachfremd_ch: Centihours;
    alt_unbesetzt_ch: Centihours;
    neu_unbesetzt_ch: Centihours;
  }>;
  betroffene_personen: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    soll_ch: Centihours;
    alt_ist_ch: Centihours;
    neu_ist_ch: Centihours;
    alt_saldo_ch: Centihours;
    neu_saldo_ch: Centihours;
  }>;
  geloeste_konflikte: UvKonflikt[];
  neue_konflikte: UvKonflikt[];
}

export interface VarianteVergleichDaten extends HalbjahrDiffDaten {
  variante_plan_id: string;
  variante_bezeichnung: string;
  basis_plan_id: string;
  basis_halbjahr: string;
  basis_erstellt_version: number;
  basis_aktuell_version: number;
  basis_geaendert_seit_erstellung: boolean;
  partner_vergleich: HalbjahrDiffDaten | null;
  deltas: Array<{
    aenderung_id: string;
    aktion: string;
    lerngruppe_id: string;
    lerngruppe_bezeichnung: string;
    fach_kuerzel: string;
    alt_person_kuerzel: string | null;
    neu_person_kuerzel: string | null;
    gilt_ab: string;
    gilt_bis: string;
    deputat_stunden_ch: Centihours;
    begruendung: string | null;
    hauptplan_konflikt: boolean;
    konflikt_text: string | null;
  }>;
  hauptplan_konflikte_anzahl: number;
}

function berechneHalbjahrDiff(
  abzug: PlanAbzug,
  planId: string,
  halbjahr: string,
  varZuteilungen: ZuteilungRec[],
): HalbjahrDiffDaten {
  const altBilanz = berechneFachbilanz(abzug, planId);
  const neuBilanz = berechneFachbilanz(abzug, planId, varZuteilungen);
  const altBilMap = new Map(altBilanz.map((z) => [z.aufgabe_id, z]));

  const betroffeneFaecher: HalbjahrDiffDaten["betroffene_faecher"] = [];
  for (const neu of neuBilanz) {
    const alt = altBilMap.get(neu.aufgabe_id);
    if (!alt) continue;
    if (
      alt.ist_ch !== neu.ist_ch ||
      alt.fachfremd_ch !== neu.fachfremd_ch ||
      alt.unbesetzt_ch !== neu.unbesetzt_ch
    ) {
      betroffeneFaecher.push({
        aufgabe_id: neu.aufgabe_id,
        fach_kuerzel: neu.fach_kuerzel,
        fach_bezeichnung: neu.fach_bezeichnung,
        stufe: neu.stufe,
        alt_ist_ch: alt.ist_ch,
        neu_ist_ch: neu.ist_ch,
        alt_fachfremd_ch: alt.fachfremd_ch,
        neu_fachfremd_ch: neu.fachfremd_ch,
        alt_unbesetzt_ch: alt.unbesetzt_ch,
        neu_unbesetzt_ch: neu.unbesetzt_ch,
      });
    }
  }

  const altKoll = berechneKollegiumListe(abzug, planId);
  const neuKoll = berechneKollegiumListe(abzug, planId, varZuteilungen);
  const altKollMap = new Map(altKoll.map((z) => [z.person_id, z]));

  const betroffenePersonen: HalbjahrDiffDaten["betroffene_personen"] = [];
  for (const neu of neuKoll) {
    const alt = altKollMap.get(neu.person_id);
    if (!alt) continue;
    const altIst = alt.unterricht_ist_ch + alt.doppelbesetzung_ch;
    const neuIst = neu.unterricht_ist_ch + neu.doppelbesetzung_ch;
    if (altIst !== neuIst || alt.saldo_ch !== neu.saldo_ch) {
      betroffenePersonen.push({
        person_id: neu.person_id,
        kuerzel: neu.kuerzel,
        name: neu.name,
        soll_ch: neu.unterrichtssoll_ch,
        alt_ist_ch: altIst,
        neu_ist_ch: neuIst,
        alt_saldo_ch: alt.saldo_ch,
        neu_saldo_ch: neu.saldo_ch,
      });
    }
  }

  const toleranz = abzug.schule_einstellung?.saldo_toleranz_ch ?? 100;
  const blocker = abzug.schule_einstellung?.saldo_blocker_ch ?? 300;
  const altCheck = pruefeUvAbgleich(abzug, planId, {
    saldoToleranzCh: toleranz,
    saldoBlockerCh: blocker,
  });
  const neuCheck = pruefeUvAbgleich(abzug, planId, {
    saldoToleranzCh: toleranz,
    saldoBlockerCh: blocker,
    zuteilungenOverride: varZuteilungen,
  });

  const kKey = (k: UvKonflikt) =>
    `${k.stufe}|${k.code}|${k.person_id ?? ""}|${k.lerngruppe_id ?? ""}|${k.text}`;
  const altSet = new Set(altCheck.konflikte.map(kKey));
  const neuSet = new Set(neuCheck.konflikte.map(kKey));

  return {
    plan_id: planId,
    halbjahr,
    betroffene_faecher: betroffeneFaecher,
    betroffene_personen: betroffenePersonen,
    geloeste_konflikte: altCheck.konflikte.filter((k) => !neuSet.has(kKey(k))),
    neue_konflikte: neuCheck.konflikte.filter((k) => !altSet.has(kKey(k))),
  };
}

/** Prüft alle Deltas einer Variante zeitraum- und jahrespaargenau gegen den aktuellen Bestand (P1-1, P1-2). */
function pruefeDeltaGegenBestand(
  abzug: PlanAbzug,
  basisPlanId: string,
  payload: {
    lerngruppe_id: string;
    person_id: string;
    ersetzt_person_id?: string | null;
    gilt_ab: string;
    gilt_bis: string;
  },
  aktuelleZuteilungen: ZuteilungRec[],
): { ok: true } | { ok: false; grund: string; status: number; istKonflikt?: boolean } {
  const basis = abzug.planstaende.find((p) => p.plan_id === basisPlanId);
  if (!basis || basis.art !== "Planung") {
    return { ok: false, grund: "Basis-Planstand hat nicht den Status „Planung“.", status: 400 };
  }
  const partner = basis.partner_plan_id
    ? abzug.planstaende.find((p) => p.plan_id === basis.partner_plan_id)
    : undefined;
  if (partner && partner.art !== "Planung") {
    return {
      ok: false,
      grund: `Partner-Planstand ${partner.halbjahr} ist nicht im Status „Planung“ (${partner.art}).`,
      status: 400,
    };
  }

  if (!istGueltigesIsoDatum(payload.gilt_ab) || !istGueltigesIsoDatum(payload.gilt_bis)) {
    return { ok: false, grund: "Zeitraum enthält kein gültiges Kalenderdatum.", status: 400 };
  }
  if (payload.gilt_ab > payload.gilt_bis) {
    return { ok: false, grund: "Startdatum (gilt_ab) darf nicht nach dem Enddatum (gilt_bis) liegen.", status: 400 };
  }

  const paarAb = partner && partner.gilt_ab < basis.gilt_ab ? partner.gilt_ab : basis.gilt_ab;
  const paarBis = partner && partner.gilt_bis > basis.gilt_bis ? partner.gilt_bis : basis.gilt_bis;
  if (payload.gilt_ab < paarAb || payload.gilt_bis > paarBis) {
    return {
      ok: false,
      grund: `Zeitraum ${payload.gilt_ab}–${payload.gilt_bis} liegt außerhalb des Jahrespaars (${paarAb}–${paarBis}).`,
      status: 400,
    };
  }

  const lg = abzug.lerngruppen.find((l) => l.lerngruppe_id === payload.lerngruppe_id);
  if (!lg) {
    return { ok: false, grund: `Lerngruppe nicht gefunden: ${payload.lerngruppe_id}`, status: 400 };
  }
  const imPaar =
    lg.plan_id === basis.plan_id ||
    (basis.partner_plan_id !== null && lg.plan_id === basis.partner_plan_id);
  if (!imPaar) {
    return {
      ok: false,
      grund: `Lerngruppe ${lg.bezeichnung} gehört zum Planstand ${lg.plan_id} und nicht zum Planungs-Jahrespaar von ${basis.halbjahr}.`,
      status: 400,
    };
  }

  if (!abzug.personen.some((p) => p.person_id === payload.person_id)) {
    return { ok: false, grund: `Zielperson nicht gefunden: ${payload.person_id}`, status: 400 };
  }

  if (payload.ersetzt_person_id) {
    if (!abzug.personen.some((p) => p.person_id === payload.ersetzt_person_id)) {
      return { ok: false, grund: `Zu ersetzende Person nicht gefunden: ${payload.ersetzt_person_id}`, status: 400 };
    }
    const hatUeberlappendeAltZuteilung = aktuelleZuteilungen.some(
      (z) =>
        z.lerngruppe_id === payload.lerngruppe_id &&
        z.person_id === payload.ersetzt_person_id &&
        z.gilt_ab <= payload.gilt_bis &&
        z.gilt_bis >= payload.gilt_ab,
    );
    if (!hatUeberlappendeAltZuteilung) {
      return {
        ok: false,
        grund: `Konflikt mit Hauptplan: Die zu ersetzende Zuteilung von ${payload.ersetzt_person_id} an Lerngruppe ${lg.bezeichnung} existiert im Zeitraum ${payload.gilt_ab}–${payload.gilt_bis} nicht mehr.`,
        status: 409,
        istKonflikt: true,
      };
    }
  } else {
    // N3: Ohne ersetzt_person_id darf keine andere aktive Hauptbesetzung still dupliziert werden
    const fremdeHauptbesetzung = aktuelleZuteilungen.find(
      (z) =>
        z.lerngruppe_id === payload.lerngruppe_id &&
        !z.doppelbesetzung &&
        z.person_id !== payload.person_id &&
        z.gilt_ab <= payload.gilt_bis &&
        z.gilt_bis >= payload.gilt_ab,
    );
    if (fremdeHauptbesetzung) {
      return {
        ok: false,
        grund: `Lerngruppe ${lg.bezeichnung} ist im Zeitraum ${payload.gilt_ab}–${payload.gilt_bis} bereits durch ${fremdeHauptbesetzung.person_id} besetzt – bitte die zu ersetzende Person angeben.`,
        status: 409,
        istKonflikt: true,
      };
    }
  }

  return { ok: true };
}

export function vergleicheVarianteMitHauptplan(
  abzug: PlanAbzug,
  variantePlanId: string,
): VarianteVergleichDaten | null {
  const variante = abzug.planstaende.find((p) => p.plan_id === variantePlanId && p.art === "Variante");
  if (!variante || !variante.basis_plan_id) return null;
  const basis = abzug.planstaende.find((p) => p.plan_id === variante.basis_plan_id);
  if (!basis) return null;
  const partner = basis.partner_plan_id
    ? abzug.planstaende.find((p) => p.plan_id === basis.partner_plan_id)
    : null;

  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const aufgById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));

  const varZuteilungen = wendeDeltaVarianteAn(abzug, variantePlanId);
  const rawDeltas = abzug.variante_aenderungen
    .filter((v) => v.variante_plan_id === variantePlanId)
    .sort((a, b) => a.aenderung_id.localeCompare(b.aenderung_id));

  // Sequentiell prüfen, damit auch verkettete Deltas auf derselben Lerngruppe korrekt geprüft werden
  let simZuteilungen = abzug.zuteilungen.map((z) => ({ ...z }));
  const deltas: VarianteVergleichDaten["deltas"] = rawDeltas.map((d) => {
    const p = JSON.parse(d.payload_json) as {
      lerngruppe_id: string;
      person_id?: string;
      ersetzt_person_id?: string;
      gilt_ab?: string;
      gilt_bis?: string;
      deputat_stunden?: number;
      deputat_stunden_ch?: number;
      begruendung?: string;
    };
    const entfernt = d.aktion === "delete";
    const lg = lgById.get(p.lerngruppe_id);
    const aufg = lg ? aufgById.get(lg.aufgabe_id) : undefined;
    const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const giltAb = p.gilt_ab ?? basis.gilt_ab;
    const giltBis = p.gilt_bis ?? basis.gilt_bis;

    const check = pruefeDeltaGegenBestand(
      abzug,
      basis.plan_id,
      {
        lerngruppe_id: p.lerngruppe_id,
        person_id: p.person_id ?? "",
        ersetzt_person_id: p.ersetzt_person_id ?? null,
        gilt_ab: giltAb,
        gilt_bis: giltBis,
      },
      simZuteilungen,
    );

    // Simulierten Zustand für das nächste Delta fortschreiben
    simZuteilungen = wendeDeltaVarianteAn(
      { ...abzug, zuteilungen: simZuteilungen, variante_aenderungen: [d] },
      variantePlanId,
    );

    return {
      aenderung_id: d.aenderung_id,
      aktion: d.aktion,
      lerngruppe_id: p.lerngruppe_id,
      lerngruppe_bezeichnung: lg ? `${lg.jahrgang} ${lg.bezeichnung}` : p.lerngruppe_id,
      fach_kuerzel: f?.kuerzel ?? "?",
      alt_person_kuerzel: p.ersetzt_person_id
        ? (personById.get(p.ersetzt_person_id)?.kuerzel ?? p.ersetzt_person_id)
        : null,
      neu_person_kuerzel: p.person_id && !entfernt ? (personById.get(p.person_id)?.kuerzel ?? p.person_id) : null,
      gilt_ab: giltAb,
      gilt_bis: giltBis,
      deputat_stunden_ch: p.deputat_stunden_ch ?? Math.round((p.deputat_stunden ?? 0) * 100),
      begruendung: p.begruendung ?? null,
      hauptplan_konflikt: !check.ok,
      konflikt_text: check.ok ? null : check.grund,
    };
  });

  const basisDiff = berechneHalbjahrDiff(abzug, basis.plan_id, basis.halbjahr, varZuteilungen);
  const partnerDiff = partner
    ? berechneHalbjahrDiff(abzug, partner.plan_id, partner.halbjahr, varZuteilungen)
    : null;

  const basisErstelltVersion = variante.version ?? 1;
  const basisAktuellVersion = basis.version ?? 1;

  return {
    ...basisDiff,
    variante_plan_id: variante.plan_id,
    variante_bezeichnung: variante.bezeichnung,
    basis_plan_id: basis.plan_id,
    basis_halbjahr: basis.halbjahr,
    basis_erstellt_version: basisErstelltVersion,
    basis_aktuell_version: basisAktuellVersion,
    basis_geaendert_seit_erstellung: basisAktuellVersion !== basisErstelltVersion,
    partner_vergleich: partnerDiff,
    deltas,
    hauptplan_konflikte_anzahl: deltas.filter((d) => d.hauptplan_konflikt).length,
  };
}

export function erstelleDeltaVariante(
  conn: FachwerkConnection,
  params: { basis_plan_id: string; bezeichnung: string; benutzer_kennung: string },
): { variante_plan_id: string } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const basis = conn.db
      .select()
      .from(planstand)
      .where(eq(planstand.plan_id, params.basis_plan_id))
      .all()[0];
    if (!basis) throw new Fachfehler(`Basis-Planstand nicht gefunden: ${params.basis_plan_id}`, 404);
    if (basis.art !== "Planung") {
      throw new Fachfehler(
        "Varianten können ausschließlich für Planstände mit Status „Planung“ angelegt werden.",
        400,
      );
    }
    if (basis.partner_plan_id) {
      const partner = conn.db
        .select()
        .from(planstand)
        .where(eq(planstand.plan_id, basis.partner_plan_id))
        .all()[0];
      if (partner && partner.art !== "Planung") {
        throw new Fachfehler(
          `Partner-Planstand ${partner.halbjahr} hat Status „${partner.art}“ – Varianten erfordern ein vollständig offenes Planungs-Jahrespaar.`,
          400,
        );
      }
    }

    const varianteId = `${basis.plan_id}-V-${newId().slice(-6)}`;
    conn.db
      .insert(planstand)
      .values({
        plan_id: varianteId,
        halbjahr: basis.halbjahr,
        gilt_ab: basis.gilt_ab,
        gilt_bis: basis.gilt_bis,
        art: "Variante",
        basis_plan_id: basis.plan_id,
        partner_plan_id: null,
        bezeichnung: params.bezeichnung.trim(),
        anrechnungskontingent_ch: basis.anrechnungskontingent_ch,
        leitungszeit_ch: basis.leitungszeit_ch,
        stellen_soll_ch: basis.stellen_soll_ch,
        svws_planungsabschnitt_id: null,
        // Speichert die Basis-Version zum Zeitpunkt der Erstellung (P1-2)
        version: basis.version,
        erfasst_quelle: "Schulleitung",
        stand,
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: varianteId,
        aktion: "variante_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({
          basis_plan_id: basis.plan_id,
          basis_version: basis.version,
          bezeichnung: params.bezeichnung.trim(),
        }),
      })
      .run();

    return { variante_plan_id: varianteId };
  });
}

export function speichereVarianteZuteilungDelta(
  conn: FachwerkConnection,
  params: {
    variante_plan_id: string;
    lerngruppe_id: string;
    person_id: string;
    ersetzt_person_id?: string | null;
    gilt_ab: string;
    gilt_bis: string;
    wochenstunden_ch: Centihours;
    deputat_stunden_ch: Centihours;
    begruendung?: string | null;
    benutzer_kennung: string;
    /** „delete“ nimmt die Zuteilung von `person_id` im Zeitraum heraus, die Lerngruppe bleibt offen. */
    aktion?: "set" | "delete";
  },
): { aenderung_id: string } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const abzug = ladePlanAbzugAusDb(conn.db);
    const vPlan = abzug.planstaende.find((p) => p.plan_id === params.variante_plan_id);
    if (!vPlan || vPlan.art !== "Variante" || !vPlan.basis_plan_id) {
      throw new Fachfehler("Zielplan ist keine gültige Arbeitsvariante.", 404);
    }

    // Aktuellen Varianten-Zustand nach bisherigen Deltas prüfen (erlaubt verkettete Deltas, blockt ungültige!)
    const zustandVorher = wendeDeltaVarianteAn(abzug, params.variante_plan_id);
    const check = pruefeDeltaGegenBestand(
      abzug,
      vPlan.basis_plan_id,
      {
        lerngruppe_id: params.lerngruppe_id,
        person_id: params.person_id,
        ersetzt_person_id: params.ersetzt_person_id ?? null,
        gilt_ab: params.gilt_ab,
        gilt_bis: params.gilt_bis,
      },
      zustandVorher,
    );
    if (!check.ok) {
      throw new Fachfehler(check.grund, check.status, check.istKonflikt ? "DELTA_KONFLIKT" : "DELTA_UNGUELTIG");
    }

    const aenderungId = newId("VA");
    const aktion = params.aktion ?? "set";
    const payload = {
      lerngruppe_id: params.lerngruppe_id,
      person_id: params.person_id,
      ersetzt_person_id: params.ersetzt_person_id || undefined,
      // Beim Herausnehmen ohne Ebene, damit keine tiefere Ebene derselben Person nachrückt.
      ebene: aktion === "set" ? "Entscheidung der Schulleitung" : undefined,
      gilt_ab: params.gilt_ab,
      gilt_bis: params.gilt_bis,
      wochenstunden_ch: params.wochenstunden_ch,
      deputat_stunden_ch: params.deputat_stunden_ch,
      doppelbesetzung: false,
      begruendung: params.begruendung?.trim() || undefined,
    };

    conn.db
      .insert(variante_aenderung)
      .values({
        aenderung_id: aenderungId,
        variante_plan_id: params.variante_plan_id,
        ziel_tabelle: "zuteilung",
        ziel_id: params.lerngruppe_id,
        aktion,
        payload_json: JSON.stringify(payload),
        erstellt_am: stand,
        erfasst_quelle: "Schulleitung",
        stand,
      })
      .run();

    // R9: Temporäre Freitext-Begründung nur im Varianten-Delta halten, nicht dauerhaft im Änderungsprotokoll
    const { begruendung: _omitBegruendung, ...auditPayload } = payload;
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "variante_aenderung",
        datensatz_id: aenderungId,
        aktion: "variante_delta_hinzugefuegt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ ...auditPayload, ...(aktion === "delete" ? { aktion } : {}), basis_plan_id: vPlan.basis_plan_id }),
      })
      .run();

    return { aenderung_id: aenderungId };
  });
}

/**
 * Legt eine Variante samt aller Änderungen in einer Transaktion an: entweder vollständig oder gar nicht.
 * `ermittleAenderungen` läuft innerhalb der Transaktion auf dem dann gültigen Bestand.
 */
export function erstelleDeltaVarianteMitAenderungen(
  conn: FachwerkConnection,
  params: {
    basis_plan_id: string;
    bezeichnung: string;
    benutzer_kennung: string;
    erwartete_basis_version: number;
    ermittleAenderungen: (abzug: PlanAbzug) => Array<{
      aktion: "set" | "delete";
      lerngruppe_id: string;
      person_id: string;
      ersetzt_person_id: string | null;
      gilt_ab: string;
      gilt_bis: string;
      wochenstunden_ch: Centihours;
      deputat_stunden_ch: Centihours;
      begruendung?: string | null;
    }>;
  },
): { variante_plan_id: string; anzahl_aenderungen: number } {
  return withImmediateTransaction(conn.sqlite, () => {
    const abzug = ladePlanAbzugAusDb(conn.db);
    const basis = abzug.planstaende.find((p) => p.plan_id === params.basis_plan_id);
    if (basis && (basis.version ?? 1) !== params.erwartete_basis_version) {
      throw new Fachfehler(
        `Der Hauptplan ${basis.halbjahr} wurde zwischenzeitlich geändert. Bitte neu rechnen.`,
        409,
        "VERSION_KONFLIKT",
      );
    }
    // Innere Transaktionen werden von better-sqlite3 als Sicherungspunkte dieser Transaktion geführt.
    const { variante_plan_id } = erstelleDeltaVariante(conn, params);
    const aenderungen = params.ermittleAenderungen(abzug);
    if (aenderungen.length === 0) throw new Fachfehler("Es gibt keine Änderungen für eine Variante.", 400);
    for (const a of aenderungen) {
      speichereVarianteZuteilungDelta(conn, { ...a, variante_plan_id, benutzer_kennung: params.benutzer_kennung });
    }
    return { variante_plan_id, anzahl_aenderungen: aenderungen.length };
  });
}

export function entferneVarianteDelta(
  conn: FachwerkConnection,
  params: { variante_plan_id: string; aenderung_id: string; benutzer_kennung: string },
): void {
  const jetzt = new Date().toISOString();
  withImmediateTransaction(conn.sqlite, () => {
    const res = conn.db
      .delete(variante_aenderung)
      .where(
        and(
          eq(variante_aenderung.variante_plan_id, params.variante_plan_id),
          eq(variante_aenderung.aenderung_id, params.aenderung_id),
        ),
      )
      .run();

    if (res.changes === 0) {
      throw new Fachfehler("Delta-Änderung in dieser Variante nicht gefunden.", 404);
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "variante_aenderung",
        datensatz_id: params.aenderung_id,
        aktion: "variante_delta_entfernt",
        alt_wert_json: null,
        neu_wert_json: null,
      })
      .run();
  });
}

/**
 * Übernimmt alle Deltas einer Variante atomar in den Hauptplan (P0-1, P1-1, P1-2, P2-4):
 * 1. Erst vollständig prüfen (Status, Jahrespaar, Personen, Zeiträume, Hauptplan-Konflikte & Version)
 * 2. Zielzustand über dieselbe reine Funktion `wendeDeltaVarianteAn` berechnen wie der Vergleich
 * 3. Erst nach bestandener Prüfung verifiziertes `VACUUM INTO`-Vorab-Backup (mit maxBackups) anlegen
 * 4. Zielzustand der betroffenen Lerngruppen atomar in `BEGIN IMMEDIATE` synchronisieren
 */
export function uebernehmeDeltaVariante(
  conn: FachwerkConnection,
  params: {
    variante_plan_id: string;
    backup_dir: string;
    benutzer_kennung: string;
    erwartete_basis_version?: number;
    bestaetige_basis_aenderung?: boolean;
  },
): { angewandte_deltas: number; backup_datei: string; basis_plan_id: string } {
  // Phase 1: Vorab-Validierung OHNE Backup (verhindert Backup-Flut bei Fehlern, P2-4)
  const vorabAbzug = ladePlanAbzugAusDb(conn.db);
  const vPlanRow = conn.db
    .select()
    .from(planstand)
    .where(eq(planstand.plan_id, params.variante_plan_id))
    .all()[0];
  if (!vPlanRow || vPlanRow.art !== "Variante" || !vPlanRow.basis_plan_id) {
    throw new Fachfehler("Variante nicht gefunden.", 404);
  }
  const basisRow = conn.db
    .select()
    .from(planstand)
    .where(eq(planstand.plan_id, vPlanRow.basis_plan_id))
    .all()[0];
  if (!basisRow || basisRow.art !== "Planung") {
    throw new Fachfehler("Übernahme ist nur in einen Planstand mit Status „Planung“ zulässig.", 400);
  }

  // R1: Prüfe sowohl die seit Anlage der Variante geänderte Basis-Version als auch die erwartete Version
  if (vPlanRow.version !== basisRow.version && !params.bestaetige_basis_aenderung) {
    throw new Fachfehler(
      `Der Hauptplan ${basisRow.halbjahr} wurde seit Anlage der Variante verändert (Version ${basisRow.version} statt ${vPlanRow.version} bei Anlage). Bitte Vergleich prüfen und Übernahme ausdrücklich bestätigen.`,
      409,
      "BASIS_VERSION_GEAENDERT",
    );
  }

  if (
    params.erwartete_basis_version !== undefined &&
    basisRow.version !== params.erwartete_basis_version
  ) {
    throw new Fachfehler(
      `Der Hauptplan ${basisRow.halbjahr} wurde zwischenzeitlich geändert (Version ${basisRow.version} statt erwartet ${params.erwartete_basis_version}). Bitte Vergleich neu laden.`,
      409,
      "VERSION_KONFLIKT",
    );
  }

  const deltasVorab = conn.db
    .select()
    .from(variante_aenderung)
    .where(eq(variante_aenderung.variante_plan_id, params.variante_plan_id))
    .orderBy(asc(variante_aenderung.aenderung_id))
    .all();

  if (deltasVorab.length === 0) {
    throw new Fachfehler("Variante enthält keine Änderungen zum Übernehmen.", 400);
  }

  const assertFachNichtAbgeschlossen = (abzugCheck: PlanAbzug, basisId: string, partnerId: string | null, lgId: string) => {
    const lgRec = abzugCheck.lerngruppen.find((l) => l.lerngruppe_id === lgId);
    const aufgRec = lgRec ? abzugCheck.aufgaben.find((a) => a.aufgabe_id === lgRec.aufgabe_id) : undefined;
    if (!aufgRec?.fach_id) return;
    // R1: Nur Pläne im Status „Planung“ berücksichtigen (ein gültiges Partner-Halbjahr darf die 2.-HJ-Planung nicht sperren)
    const partnerRec = partnerId ? abzugCheck.planstaende.find((p) => p.plan_id === partnerId) : undefined;
    const planIds = new Set([basisId, ...(partnerRec && partnerRec.art === "Planung" ? [partnerRec.plan_id] : [])]);
    const gesperrt = (abzugCheck.fachschaftsstatus ?? []).some(
      (fs) => planIds.has(fs.plan_id) && fs.fach_id === aufgRec.fach_id && fs.status === "entschieden",
    );
    if (gesperrt) {
      throw new Fachfehler(
        "Mindestens ein betroffenes Fach ist bereits als „entschieden“ festgeschrieben. Bitte öffnen Sie das Fach zuerst wieder in Schritt 6.",
        409,
        "FACH_ABGESCHLOSSEN",
      );
    }
  };

  // Jedes Delta sequentiell gegen den aktuellen Bestand validieren (inkl. Konflikt- & Fachsperren-Prüfung, P1-3!)
  let simZ = vorabAbzug.zuteilungen.map((z) => ({ ...z }));
  const betroffeneLgIds = new Set<string>();
  for (const d of deltasVorab) {
    if (d.ziel_tabelle !== "zuteilung") {
      throw new Fachfehler(`Nicht unterstützte Zieltabelle: ${d.ziel_tabelle}`, 400);
    }
    const p = JSON.parse(d.payload_json) as {
      lerngruppe_id: string;
      person_id: string;
      ersetzt_person_id?: string;
      gilt_ab?: string;
      gilt_bis?: string;
    };
    assertFachNichtAbgeschlossen(vorabAbzug, basisRow.plan_id, basisRow.partner_plan_id, p.lerngruppe_id);
    const giltAb = p.gilt_ab ?? basisRow.gilt_ab;
    const giltBis = p.gilt_bis ?? basisRow.gilt_bis;
    const check = pruefeDeltaGegenBestand(
      vorabAbzug,
      basisRow.plan_id,
      {
        lerngruppe_id: p.lerngruppe_id,
        person_id: p.person_id,
        ersetzt_person_id: p.ersetzt_person_id ?? null,
        gilt_ab: giltAb,
        gilt_bis: giltBis,
      },
      simZ,
    );
    if (!check.ok) {
      throw new Fachfehler(check.grund, check.status, check.istKonflikt ? "HAUPTPLAN_KONFLIKT" : "DELTA_UNGUELTIG");
    }
    betroffeneLgIds.add(p.lerngruppe_id);
    simZ = wendeDeltaVarianteAn(
      { ...vorabAbzug, zuteilungen: simZ, variante_aenderungen: [d] },
      params.variante_plan_id,
    );
  }

  // Phase 2: Verifiziertes VACUUM INTO Vorab-Backup (rotiert ausschließlich vor-variante-* Dateien, N1)
  const backupName = `vor-variante-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`;
  const backupPath = path.join(params.backup_dir, backupName);
  const backupRes = createVerifiedBackup(conn.sqlite, backupPath, {
    maxBackups: 30,
    prefix: "vor-variante-",
  });
  if (!backupRes.integrityOk || backupRes.foreignKeyErrors > 0) {
    throw new Fachfehler("Vorab-Sicherungspunkt fehlgeschlagen; Varianten-Übernahme abgebrochen.", 500);
  }

  // Phase 3: Atomare Übernahme in BEGIN IMMEDIATE (mit erneuter Versionsprüfung gegen TOCTOU!)
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const abzugLive = ladePlanAbzugAusDb(conn.db);
    const basisLive = conn.db
      .select()
      .from(planstand)
      .where(eq(planstand.plan_id, basisRow.plan_id))
      .all()[0];
    if (!basisLive || basisLive.art !== "Planung" || basisLive.version !== basisRow.version) {
      throw new Fachfehler(
        "Hauptplan wurde während der Übernahme parallel verändert – Vorgang abgebrochen.",
        409,
        "VERSION_KONFLIKT",
      );
    }

    // Exakter Zielzustand über dieselbe reine Funktion wie der Vergleich (P0-1 Garantie!)
    const zielZuteilungen = wendeDeltaVarianteAn(abzugLive, params.variante_plan_id);

    for (const lgId of betroffeneLgIds) {
      // P1-3: Auch in Phase 3 (innerhalb BEGIN IMMEDIATE) Fach-Abschluss-Sperre gegen TOCTOU prüfen!
      assertFachNichtAbgeschlossen(abzugLive, basisLive.plan_id, basisLive.partner_plan_id, lgId);
      // Nochmals sicherstellen, dass Lerngruppe im Planungs-Jahrespaar liegt und ihr Plan selbst noch Planung ist
      const lgRow = conn.db.select().from(lerngruppe).where(eq(lerngruppe.lerngruppe_id, lgId)).all()[0];
      if (
        !lgRow ||
        (lgRow.plan_id !== basisLive.plan_id && lgRow.plan_id !== basisLive.partner_plan_id)
      ) {
        throw new Fachfehler(`Lerngruppe ${lgId} gehört nicht zum Planungs-Jahrespaar.`, 400);
      }
      const lgPlan = abzugLive.planstaende.find((p) => p.plan_id === lgRow.plan_id);
      if (!lgPlan || lgPlan.art !== "Planung") {
        throw new Fachfehler(`Lerngruppe ${lgId} gehört zu einem nicht mehr änderbaren Planstand.`, 400);
      }

      const zielFuerLg = zielZuteilungen.filter((z) => z.lerngruppe_id === lgId);
      const altZeilen = conn.db
        .select()
        .from(zuteilung)
        .where(eq(zuteilung.lerngruppe_id, lgId))
        .all();
      const altMeta = new Map(
        altZeilen.map((a) => [`${a.person_id}|${a.ebene}|${a.gilt_ab}|${a.gilt_bis}`, a]),
      );

      conn.db.delete(zuteilung).where(eq(zuteilung.lerngruppe_id, lgId)).run();
      for (const z of zielFuerLg) {
        const unveraendert = altMeta.get(`${z.person_id}|${z.ebene}|${z.gilt_ab}|${z.gilt_bis}`);
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: z.lerngruppe_id,
            person_id: z.person_id,
            ebene: z.ebene,
            gilt_ab: z.gilt_ab,
            gilt_bis: z.gilt_bis,
            wochenstunden_ch: z.wochenstunden_ch,
            deputat_stunden_ch: z.deputat_stunden_ch,
            doppelbesetzung: z.doppelbesetzung,
            zeilenart: unveraendert?.zeilenart ?? "geplant",
            erfasst_quelle: unveraendert?.erfasst_quelle ?? "Schulleitung",
            stand: unveraendert?.stand ?? stand,
          })
          .run();
      }
    }

    conn.db
      .update(planstand)
      .set({ version: basisLive.version + 1, stand })
      .where(eq(planstand.plan_id, basisLive.plan_id))
      .run();

    if (basisLive.partner_plan_id) {
      const partnerLive = conn.db
        .select()
        .from(planstand)
        .where(eq(planstand.plan_id, basisLive.partner_plan_id))
        .all()[0];
      if (partnerLive) {
        conn.db
          .update(planstand)
          .set({ version: partnerLive.version + 1, stand })
          .where(eq(planstand.plan_id, partnerLive.plan_id))
          .run();
      }
    }

    conn.db.delete(planstand).where(eq(planstand.plan_id, params.variante_plan_id)).run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: basisLive.plan_id,
        aktion: "variante_uebernommen",
        alt_wert_json: JSON.stringify({
          variante_plan_id: params.variante_plan_id,
          bezeichnung: vPlanRow.bezeichnung,
        }),
        neu_wert_json: JSON.stringify({
          angewandte_deltas: deltasVorab.length,
          backup_datei: backupName,
        }),
      })
      .run();

    return { angewandte_deltas: deltasVorab.length, backup_datei: backupName, basis_plan_id: basisLive.plan_id };
  });
}

export function verwerfeDeltaVariante(
  conn: FachwerkConnection,
  params: { variante_plan_id: string; benutzer_kennung: string },
): { basis_plan_id: string } {
  const jetzt = new Date().toISOString();
  return withImmediateTransaction(conn.sqlite, () => {
    const vPlan = conn.db
      .select()
      .from(planstand)
      .where(eq(planstand.plan_id, params.variante_plan_id))
      .all()[0];
    if (!vPlan || vPlan.art !== "Variante" || !vPlan.basis_plan_id) {
      throw new Fachfehler("Variante nicht gefunden.", 404);
    }
    conn.db.delete(planstand).where(eq(planstand.plan_id, params.variante_plan_id)).run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: params.variante_plan_id,
        aktion: "variante_verworfen",
        alt_wert_json: JSON.stringify({ basis_plan_id: vPlan.basis_plan_id, bezeichnung: vPlan.bezeichnung }),
        neu_wert_json: null,
      })
      .run();

    return { basis_plan_id: vPlan.basis_plan_id };
  });
}

// ---------------------------------------------------------------------------
// Prognoseszenarien verwalten (mit strenger Validierung & Löschfunktion)
// ---------------------------------------------------------------------------

export function speicherePrognoseszenario(
  conn: FachwerkConnection,
  params: {
    szenario_id?: string | null;
    bezeichnung: string;
    beschreibung?: string | null;
    ist_standard: boolean;
    kurs_max_gk: number;
    kurs_max_lk: number;
    eingangsprognosen: Array<{ schuljahr: string; zuege: number; schuelerzahl: number; grundlage: string }>;
    uebergangsannahmen: Array<{
      ziel_jahrgang: string;
      verbleib_faktor: number;
      zuzug_extern: number;
      grundlage: string;
    }>;
    benutzer_kennung: string;
  },
): { szenario_id: string } {
  // Strenge Vorabprüfung auf doppelte Schuljahre, echte Schuljahre (P1-5) und kanonische Jahrgänge (P2-6)
  const seenSj = new Set<string>();
  for (const ep of params.eingangsprognosen) {
    const sj = ep.schuljahr.trim();
    if (!istGueltigesSchuljahr(sj)) {
      throw new Fachfehler(`Ungültiges Schuljahr in Eingangsprognose: „${sj}“ (erwartet z. B. 2027/28).`, 400);
    }
    if (seenSj.has(sj)) {
      throw new Fachfehler(`Doppeltes Schuljahr in Eingangsprognose: „${sj}“.`, 400);
    }
    seenSj.add(sj);
  }

  const seenJg = new Set<string>();
  const normUebergaenge = params.uebergangsannahmen.map((ua) => {
    const jg = kanonischerJahrgang(ua.ziel_jahrgang);
    if (seenJg.has(jg)) {
      throw new Fachfehler(`Doppelter Ziel-Jahrgang in Übergangsannahmen: „${jg}“.`, 400);
    }
    seenJg.add(jg);
    return { ...ua, ziel_jahrgang: jg };
  });

  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    if (params.ist_standard) {
      conn.db.update(prognoseszenario).set({ ist_standard: false }).run();
    }

    const id = params.szenario_id?.trim() || newId("sz");
    const ex = conn.db
      .select()
      .from(prognoseszenario)
      .where(eq(prognoseszenario.szenario_id, id))
      .all()[0];

    if (ex) {
      conn.db
        .update(prognoseszenario)
        .set({
          bezeichnung: params.bezeichnung.trim(),
          beschreibung: params.beschreibung?.trim() || null,
          ist_standard: params.ist_standard,
          kurs_max_gk: params.kurs_max_gk,
          kurs_max_lk: params.kurs_max_lk,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .where(eq(prognoseszenario.szenario_id, id))
        .run();
    } else {
      conn.db
        .insert(prognoseszenario)
        .values({
          szenario_id: id,
          bezeichnung: params.bezeichnung.trim(),
          beschreibung: params.beschreibung?.trim() || null,
          ist_standard: params.ist_standard,
          kurs_max_gk: params.kurs_max_gk,
          kurs_max_lk: params.kurs_max_lk,
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }

    conn.db.delete(eingangsprognose).where(eq(eingangsprognose.szenario_id, id)).run();
    for (const ep of params.eingangsprognosen) {
      conn.db
        .insert(eingangsprognose)
        .values({
          szenario_id: id,
          schuljahr: ep.schuljahr.trim(),
          zuege: ep.zuege,
          schuelerzahl: ep.schuelerzahl,
          grundlage: ep.grundlage.trim() || "Annahme",
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }

    conn.db.delete(uebergangsannahme).where(eq(uebergangsannahme.szenario_id, id)).run();
    for (const ua of normUebergaenge) {
      conn.db
        .insert(uebergangsannahme)
        .values({
          szenario_id: id,
          ziel_jahrgang: ua.ziel_jahrgang,
          verbleib_faktor: ua.verbleib_faktor,
          zuzug_extern: ua.zuzug_extern,
          grundlage: ua.grundlage.trim() || "Mittelwert",
          erfasst_quelle: "Schulleitung",
          stand,
        })
        .run();
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "prognoseszenario",
        datensatz_id: id,
        aktion: ex ? "szenario_aktualisiert" : "szenario_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({
          bezeichnung: params.bezeichnung.trim(),
          kurs_max_gk: params.kurs_max_gk,
          kurs_max_lk: params.kurs_max_lk,
        }),
      })
      .run();

    return { szenario_id: id };
  });
}

export function loeschePrognoseszenario(
  conn: FachwerkConnection,
  params: { szenario_id: string; benutzer_kennung: string },
): void {
  const jetzt = new Date().toISOString();
  withImmediateTransaction(conn.sqlite, () => {
    const ex = conn.db
      .select()
      .from(prognoseszenario)
      .where(eq(prognoseszenario.szenario_id, params.szenario_id))
      .all()[0];
    if (!ex) {
      throw new Fachfehler("Prognoseszenario nicht gefunden.", 404);
    }
    conn.db.delete(prognoseszenario).where(eq(prognoseszenario.szenario_id, params.szenario_id)).run();
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "prognoseszenario",
        datensatz_id: params.szenario_id,
        aktion: "szenario_geloescht",
        alt_wert_json: JSON.stringify({ bezeichnung: ex.bezeichnung }),
        neu_wert_json: null,
      })
      .run();
  });
}
