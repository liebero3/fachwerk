import path from "node:path";
import { and, eq } from "drizzle-orm";
import {
  aenderungsprotokoll,
  createVerifiedBackup,
  eingangsprognose,
  newId,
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
import type {
  KorridorErgebnis,
  KorridorKursEingabe,
  PlanAbzug,
  PrognoseszenarioRec,
  UvKonflikt,
} from "./types.ts";

function parseStartJahr(halbjahr: string): number {
  const m = /^(\d{4})/.exec(halbjahr.trim());
  return m ? Number.parseInt(m[1]!, 10) : 2026;
}

function formatSchuljahr(startJahr: number): string {
  const nextTwo = String((startJahr + 1) % 100).padStart(2, "0");
  return `${startJahr}/${nextTwo}`;
}

function normJahrgangKey(jg: string): string {
  const trim = jg.trim().toUpperCase();
  if (trim === "EF" || trim === "Q1" || trim === "Q2") return trim;
  const num = Number.parseInt(trim, 10);
  if (!Number.isNaN(num)) return String(num);
  return trim;
}

export interface MehrjahresJahrPunkt {
  jahr_offset: number;
  schuljahr: string;
  stichtag: string;
  zuege_sek1: Record<string, number>;
  sus_sek2: { EF: number; Q1: number; Q2: number };
  sek1_bedarf_ch: Centihours;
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
  wegfall_feststehend_ch: Centihours;
  wegfall_angekuendigt_ch: Centihours;
  wegfall_rechnerisch_ch: Centihours;
  // Kapazität ohne feststehend/angekündigt (= konservativ-sicher) vs. ohne rechnerisch
  kap_ohne_sichere_abgaenge_ch: Centihours;
  kap_ohne_alle_abgaenge_ch: Centihours;
  luecke_sicher_min_ch: Centihours;
  luecke_sicher_max_ch: Centihours;
  luecke_inkl_rechnerisch_min_ch: Centihours;
  luecke_inkl_rechnerisch_max_ch: Centihours;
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
  szenario: PrognoseszenarioRec;
  verfuegbare_szenarien: PrognoseszenarioRec[];
  hat_stundentafel: boolean;
  hat_sek2_kurse: boolean;
  jahre: MehrjahresJahrPunkt[];
  abgaenge: FachAbgangPerson[];
}

/**
 * Vollständige 2–7-Jahres-Vorschau für ein Fach (Sek I exakt + Sek II Ganzkurs-Korridor
 * gegen nach Sicherheit gestapelte Kapazität).
 */
export function berechneMehrjahresVorschau(
  abzug: PlanAbzug,
  basisPlanId: string,
  fachId: string,
  szenarioId?: string | null,
  horizontJahre = 7,
): MehrjahresVorschauDaten | null {
  const plan = abzug.planstaende.find((p) => p.plan_id === basisPlanId);
  const f = abzug.faecher.find((x) => x.fach_id === fachId);
  if (!plan || !f) return null;

  const szenarien = abzug.prognoseszenarien ?? [];
  const gewaehltesSzenario: PrognoseszenarioRec =
    (szenarioId ? szenarien.find((s) => s.szenario_id === szenarioId) : undefined) ??
    szenarien.find((s) => s.ist_standard) ??
    szenarien[0] ?? {
      szenario_id: "__standard__",
      bezeichnung: "Fortschreibung aktueller Stand",
      beschreibung: "Standard-Fortschreibung ohne gesonderte Eingangsprognose.",
      ist_standard: true,
      kurs_max_gk: 28,
      kurs_max_lk: 24,
    };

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
      uebergangMap.set(normJahrgangKey(ua.ziel_jahrgang), {
        verbleib_faktor: ua.verbleib_faktor,
        zuzug_extern: ua.zuzug_extern,
      });
    }
  }

  // Basis-Jahrgangsgerüst t = 0 aufbauen
  const basisGeruest = abzug.jahrgangsgerueste.filter((g) => g.plan_id === basisPlanId);
  const jgKeys = ["5", "6", "7", "8", "9", "10", "EF", "Q1", "Q2"] as const;
  const zuegeSerie: Array<Record<string, number>> = [];
  const susSerie: Array<Record<string, number>> = [];

  const z0: Record<string, number> = {};
  const s0: Record<string, number> = {};
  for (const g of basisGeruest) {
    const k = normJahrgangKey(g.jahrgang);
    if (g.zuege !== null) z0[k] = g.zuege;
    s0[k] = g.schuelerzahl;
  }
  // Defaults falls ein Jahrgang fehlt
  const fallbackZuege = z0["5"] ?? z0["6"] ?? 4;
  const fallbackSus = s0["5"] ?? fallbackZuege * 27;
  for (const k of ["5", "6", "7", "8", "9", "10"] as const) {
    if (z0[k] === undefined) z0[k] = fallbackZuege;
    if (s0[k] === undefined) s0[k] = z0[k]! * 27;
  }
  for (const k of ["EF", "Q1", "Q2"] as const) {
    if (s0[k] === undefined) s0[k] = s0["10"] ?? fallbackSus;
  }
  zuegeSerie.push(z0);
  susSerie.push(s0);

  let letzterEingang = { zuege: z0["5"] ?? fallbackZuege, schuelerzahl: s0["5"] ?? fallbackSus };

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

    const uaEf = uebergangMap.get("EF") ?? { verbleib_faktor: 0.95, zuzug_extern: 0 };
    const uaQ1 = uebergangMap.get("Q1") ?? { verbleib_faktor: 0.98, zuzug_extern: 0 };
    const uaQ2 = uebergangMap.get("Q2") ?? { verbleib_faktor: 0.98, zuzug_extern: 0 };

    curS["EF"] = Math.max(0, Math.round((prevS["10"] ?? 0) * uaEf.verbleib_faktor) + uaEf.zuzug_extern);
    curS["Q1"] = Math.max(0, Math.round((prevS["EF"] ?? 0) * uaQ1.verbleib_faktor) + uaQ1.zuzug_extern);
    curS["Q2"] = Math.max(0, Math.round((prevS["Q1"] ?? 0) * uaQ2.verbleib_faktor) + uaQ2.zuzug_extern);

    zuegeSerie.push(curZ);
    susSerie.push(curS);
  }

  // Sek I Stundentafel für das Fach (neuestes gueltig_ab je Jahrgang)
  const sek1Aufgabe = abzug.aufgaben.find((a) => a.fach_id === fachId && a.stufe === "Sek I");
  const sek2Aufgabe = abzug.aufgaben.find((a) => a.fach_id === fachId && a.stufe === "Sek II");

  const stMap = new Map<string, { wochenstunden_ch: Centihours; halbjahre: string; gueltig_ab: string }>();
  if (sek1Aufgabe) {
    for (const st of abzug.stundentafeln) {
      if (st.aufgabe_id !== sek1Aufgabe.aufgabe_id) continue;
      const k = normJahrgangKey(st.jahrgang);
      const prev = stMap.get(k);
      if (!prev || st.gueltig_ab >= prev.gueltig_ab) {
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

  // Sek II Ist-Kurse für Ganzkurs-Korridor sammeln (EF/Q1/Q2, GK/LK)
  const sek2Gruppen = new Map<
    string,
    { jahrgang: "EF" | "Q1" | "Q2"; kursart: "GK" | "LK"; kurse_ist: number; schueler_ist: number; wsSum: number }
  >();
  if (sek2Aufgabe) {
    const isHj1 = plan.halbjahr.endsWith("-1");
    const isHj2 = plan.halbjahr.endsWith("-2");
    for (const lg of abzug.lerngruppen) {
      const imPaar =
        lg.plan_id === plan.plan_id ||
        (plan.partner_plan_id !== null && lg.plan_id === plan.partner_plan_id);
      if (!imPaar || lg.aufgabe_id !== sek2Aufgabe.aufgabe_id) continue;
      if (isHj1 && !(lg.gilt_in === "beide" || lg.gilt_in === "nur 1. HJ")) continue;
      if (isHj2 && !(lg.gilt_in === "beide" || lg.gilt_in === "nur 2. HJ")) continue;
      const jg = normJahrgangKey(lg.jahrgang);
      if (jg !== "EF" && jg !== "Q1" && jg !== "Q2") continue;
      const kaNorm = lg.kursart.toUpperCase();
      const kursart: "GK" | "LK" | null =
        kaNorm.startsWith("LK") || kaNorm.includes("LEISTUNGSKURS")
          ? "LK"
          : kaNorm.startsWith("GK") || kaNorm.includes("GRUNDKURS")
            ? "GK"
            : null;
      if (!kursart) continue;
      const key = `${jg}::${kursart}`;
      const cur = sek2Gruppen.get(key) ?? {
        jahrgang: jg,
        kursart,
        kurse_ist: 0,
        schueler_ist: 0,
        wsSum: 0,
      };
      cur.kurse_ist += 1;
      cur.schueler_ist += lg.schuelerzahl ?? (kursart === "LK" ? 16 : 20);
      cur.wsSum += lg.wochenstunden_ch / 100;
      sek2Gruppen.set(key, cur);
    }
  }
  const hatSek2Kurse = sek2Gruppen.size > 0;

  // Aktuelle Stunden je Person im Fach sammeln (für Kapazitätsstapelung & Abgangsliste)
  const wirksam = ermittleWirksameZuteilungen(abzug, basisPlanId);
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
  const jahre: MehrjahresJahrPunkt[] = [];

  for (let t = 0; t <= horizontJahre; t++) {
    const sj = formatSchuljahr(startJahr + t);
    const stichtag = `${startJahr + t}-08-01`;
    const curZ = zuegeSerie[t]!;
    const curS = susSerie[t]!;

    // 1. Sek I Bedarf
    let sek1BedarfCh = 0;
    if (hatStundentafel) {
      for (const [jgKey, st] of stMap.entries()) {
        if (st.halbjahre === "nur das zweite") continue;
        sek1BedarfCh += (curZ[jgKey] ?? 0) * st.wochenstunden_ch;
      }
    } else if (basisSek1BedarfCh > 0) {
      const curZuegeSum = ["5", "6", "7", "8", "9", "10"].reduce((a, k) => a + (curZ[k] ?? 0), 0);
      sek1BedarfCh = Math.round((basisSek1BedarfCh * curZuegeSum) / basisZuegeSum);
    }

    // 2. Sek II Bedarf (Ganzkurs-Korridor)
    let sek2MinCh = basisSek2BedarfCh;
    let sek2MaxStdCh = basisSek2BedarfCh;
    let sek2MaxKonsCh = basisSek2BedarfCh;
    let sek2PropCh = basisSek2BedarfCh;
    let korridorDetails: KorridorErgebnis["details"] = [];

    if (hatSek2Kurse) {
      const eingaben: KorridorKursEingabe[] = [];
      for (const g of sek2Gruppen.values()) {
        const baseJgSus = s0[g.jahrgang] || 1;
        const curJgSus = curS[g.jahrgang] ?? baseJgSus;
        const faktor = baseJgSus > 0 ? curJgSus / baseJgSus : 1;
        const susProg = Math.round(g.schueler_ist * faktor);
        const wsJeKurs = g.kurse_ist > 0 ? Math.round((g.wsSum / g.kurse_ist) * 10) / 10 : g.kursart === "LK" ? 5 : 3;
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
      sek2MinCh = toCentihours(korr.untergrenze_std);
      sek2MaxStdCh = toCentihours(korr.obergrenze_standard_std);
      sek2MaxKonsCh = toCentihours(korr.obergrenze_konservativ_std);
      sek2PropCh = toCentihours(korr.proportional_std);
      korridorDetails = korr.details;
    }

    // 3. Kapazität gestapelt nach Abgangssicherheit
    let kapBleibend = 0;
    let kapBleibendFachgerecht = 0;
    let wegFest = 0;
    let wegAngek = 0;
    let wegRech = 0;

    for (const [pid, stds] of personFachStd.entries()) {
      const p = personById.get(pid);
      const abg = p?.abgang_voraussichtlich;
      const sich = p?.abgang_sicherheit;
      if (abg && abg < stichtag && sich) {
        if (sich === "feststehend") wegFest += stds.gesamt_ch;
        else if (sich === "angekündigt") wegAngek += stds.gesamt_ch;
        else wegRech += stds.gesamt_ch;
      } else {
        kapBleibend += stds.gesamt_ch;
        kapBleibendFachgerecht += stds.fachgerecht_ch;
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
      sek1_bedarf_ch: sek1BedarfCh,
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
      wegfall_feststehend_ch: wegFest,
      wegfall_angekuendigt_ch: wegAngek,
      wegfall_rechnerisch_ch: wegRech,
      kap_ohne_sichere_abgaenge_ch: kapOhneSichere,
      kap_ohne_alle_abgaenge_ch: kapOhneAlle,
      luecke_sicher_min_ch: Math.max(0, gesamtMin - kapOhneSichere),
      luecke_sicher_max_ch: Math.max(0, gesamtMaxStd - kapOhneSichere),
      luecke_inkl_rechnerisch_min_ch: Math.max(0, gesamtMin - kapOhneAlle),
      luecke_inkl_rechnerisch_max_ch: Math.max(0, gesamtMaxStd - kapOhneAlle),
    });
  }

  // Alle abgängigen Lehrkräfte dieses Fachs innerhalb des Horizonts
  const endStichtag = `${startJahr + horizontJahre}-08-01`;
  const abgaenge: FachAbgangPerson[] = [];
  for (const [pid, stds] of personFachStd.entries()) {
    const p = personById.get(pid);
    if (!p?.abgang_voraussichtlich || !p.abgang_sicherheit) continue;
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
    szenario: gewaehltesSzenario,
    verfuegbare_szenarien: szenarien,
    hat_stundentafel: hatStundentafel,
    hat_sek2_kurse: hatSek2Kurse,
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

/**
 * Führt für ein Fach Mehrjahres-Lücke und betroffene Sonderaufgaben aus den Abgangsvorschauen zusammen
 * (Reiter 3: Grundlagen der Ausschreibung – Übersicht, keine Entscheidung).
 */
export function berechneAusschreibungsgrundlagen(
  abzug: PlanAbzug,
  basisPlanId: string,
  fachId: string,
  szenarioId?: string | null,
  zielJahre = 3,
): AusschreibungsGrundlagenDaten | null {
  const vorschau = berechneMehrjahresVorschau(abzug, basisPlanId, fachId, szenarioId, 7);
  if (!vorschau) return null;

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const selbstauskunftAktiv = abzug.schule_einstellung?.selbstauskunft_aktiv ?? false;

  const zielJahr = vorschau.jahre[Math.min(zielJahre, vorschau.jahre.length - 1)]!;
  const maxLueckeSicherMin = Math.max(...vorschau.jahre.map((j) => j.luecke_sicher_min_ch));
  const maxLueckeSicherMax = Math.max(...vorschau.jahre.map((j) => j.luecke_sicher_max_ch));
  const maxLueckeRechMax = Math.max(...vorschau.jahre.map((j) => j.luecke_inkl_rechnerisch_max_ch));

  const kritisch: AusschreibungAufgabeBefund[] = [];
  const mitReserve: AusschreibungAufgabeBefund[] = [];

  for (const abg of vorschau.abgaenge) {
    const av = berechneAbgangsvorschau(abzug, basisPlanId, abg.person_id);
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
// Delta-Varianten: Vergleich, Erstellen, Bearbeiten, Atomare Übernahme, Verwerfen
// ---------------------------------------------------------------------------

export interface VarianteVergleichDaten {
  variante_plan_id: string;
  variante_bezeichnung: string;
  basis_plan_id: string;
  basis_halbjahr: string;
  deltas: Array<{
    aenderung_id: string;
    aktion: string;
    lerngruppe_id: string;
    lerngruppe_bezeichnung: string;
    fach_kuerzel: string;
    alt_person_kuerzel: string | null;
    neu_person_kuerzel: string | null;
    deputat_stunden_ch: Centihours;
    begruendung: string | null;
    hauptplan_konflikt: boolean;
  }>;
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
  hauptplan_konflikte_anzahl: number;
}

export function vergleicheVarianteMitHauptplan(
  abzug: PlanAbzug,
  variantePlanId: string,
): VarianteVergleichDaten | null {
  const variante = abzug.planstaende.find((p) => p.plan_id === variantePlanId && p.art === "Variante");
  if (!variante || !variante.basis_plan_id) return null;
  const basis = abzug.planstaende.find((p) => p.plan_id === variante.basis_plan_id);
  if (!basis) return null;

  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const aufgById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));

  const varZuteilungen = wendeDeltaVarianteAn(abzug, variantePlanId);
  const rawDeltas = abzug.variante_aenderungen.filter((v) => v.variante_plan_id === variantePlanId);

  const deltas: VarianteVergleichDaten["deltas"] = rawDeltas.map((d) => {
    const p = JSON.parse(d.payload_json) as {
      lerngruppe_id: string;
      person_id?: string;
      ersetzt_person_id?: string;
      deputat_stunden?: number;
      deputat_stunden_ch?: number;
      begruendung?: string;
    };
    const lg = lgById.get(p.lerngruppe_id);
    const aufg = lg ? aufgById.get(lg.aufgabe_id) : undefined;
    const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;

    // Prüfen, ob die zu ersetzende Zuteilung im Hauptplan noch existiert
    const hauptplanKonflikt =
      Boolean(p.ersetzt_person_id) &&
      !abzug.zuteilungen.some(
        (z) => z.lerngruppe_id === p.lerngruppe_id && z.person_id === p.ersetzt_person_id,
      );

    return {
      aenderung_id: d.aenderung_id,
      aktion: d.aktion,
      lerngruppe_id: p.lerngruppe_id,
      lerngruppe_bezeichnung: lg ? `${lg.jahrgang} ${lg.bezeichnung}` : p.lerngruppe_id,
      fach_kuerzel: f?.kuerzel ?? "?",
      alt_person_kuerzel: p.ersetzt_person_id ? (personById.get(p.ersetzt_person_id)?.kuerzel ?? p.ersetzt_person_id) : null,
      neu_person_kuerzel: p.person_id ? (personById.get(p.person_id)?.kuerzel ?? p.person_id) : null,
      deputat_stunden_ch: p.deputat_stunden_ch ?? Math.round((p.deputat_stunden ?? 0) * 100),
      begruendung: p.begruendung ?? null,
      hauptplan_konflikt: hauptplanKonflikt,
    };
  });

  // Fächer-Diff
  const altBilanz = berechneFachbilanz(abzug, basis.plan_id);
  const neuBilanz = berechneFachbilanz(abzug, basis.plan_id, varZuteilungen);
  const altBilMap = new Map(altBilanz.map((z) => [z.aufgabe_id, z]));

  const betroffeneFaecher: VarianteVergleichDaten["betroffene_faecher"] = [];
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

  // Personen-Diff
  const altKoll = berechneKollegiumListe(abzug, basis.plan_id);
  const neuKoll = berechneKollegiumListe(abzug, basis.plan_id, varZuteilungen);
  const altKollMap = new Map(altKoll.map((z) => [z.person_id, z]));

  const betroffenePersonen: VarianteVergleichDaten["betroffene_personen"] = [];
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

  // Konflikt-Diff (Abfrage 5)
  const toleranz = abzug.schule_einstellung?.saldo_toleranz_ch ?? 100;
  const blocker = abzug.schule_einstellung?.saldo_blocker_ch ?? 300;
  const altCheck = pruefeUvAbgleich(abzug, basis.plan_id, {
    saldoToleranzCh: toleranz,
    saldoBlockerCh: blocker,
  });
  const neuCheck = pruefeUvAbgleich(abzug, basis.plan_id, {
    saldoToleranzCh: toleranz,
    saldoBlockerCh: blocker,
    zuteilungenOverride: varZuteilungen,
  });

  const kKey = (k: UvKonflikt) =>
    `${k.stufe}|${k.code}|${k.person_id ?? ""}|${k.lerngruppe_id ?? ""}|${k.text}`;
  const altSet = new Set(altCheck.konflikte.map(kKey));
  const neuSet = new Set(neuCheck.konflikte.map(kKey));

  const geloeste = altCheck.konflikte.filter((k) => !neuSet.has(kKey(k)));
  const neue = neuCheck.konflikte.filter((k) => !altSet.has(kKey(k)));

  return {
    variante_plan_id: variante.plan_id,
    variante_bezeichnung: variante.bezeichnung,
    basis_plan_id: basis.plan_id,
    basis_halbjahr: basis.halbjahr,
    deltas,
    betroffene_faecher: betroffeneFaecher,
    betroffene_personen: betroffenePersonen,
    geloeste_konflikte: geloeste,
    neue_konflikte: neue,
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
    if (!basis) throw new Error(`Basis-Planstand nicht gefunden: ${params.basis_plan_id}`);
    if (basis.art !== "Planung") {
      throw new Error("Varianten können ausschließlich für Planstände mit Status „Planung“ angelegt werden.");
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
        version: 1,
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
        neu_wert_json: JSON.stringify({ basis_plan_id: basis.plan_id, bezeichnung: params.bezeichnung.trim() }),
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
  },
): { aenderung_id: string } {
  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const vPlan = conn.db
      .select()
      .from(planstand)
      .where(eq(planstand.plan_id, params.variante_plan_id))
      .all()[0];
    if (!vPlan || vPlan.art !== "Variante" || !vPlan.basis_plan_id) {
      throw new Error("Zielplan ist keine gültige Arbeitsvariante.");
    }

    const aenderungId = newId("VA");
    const payload = {
      lerngruppe_id: params.lerngruppe_id,
      person_id: params.person_id,
      ersetzt_person_id: params.ersetzt_person_id || undefined,
      ebene: "Entscheidung der Schulleitung",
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
        aktion: "set",
        payload_json: JSON.stringify(payload),
        erstellt_am: stand,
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
        tabelle: "variante_aenderung",
        datensatz_id: aenderungId,
        aktion: "variante_delta_hinzugefuegt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify(payload),
      })
      .run();

    return { aenderung_id: aenderungId };
  });
}

export function entferneVarianteDelta(
  conn: FachwerkConnection,
  params: { variante_plan_id: string; aenderung_id: string; benutzer_kennung: string },
): void {
  const jetzt = new Date().toISOString();
  withImmediateTransaction(conn.sqlite, () => {
    conn.db
      .delete(variante_aenderung)
      .where(
        and(
          eq(variante_aenderung.variante_plan_id, params.variante_plan_id),
          eq(variante_aenderung.aenderung_id, params.aenderung_id),
        ),
      )
      .run();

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
 * Übernimmt alle Deltas einer Variante atomar in den Hauptplan (mit automatischem Vorab-Backup).
 */
export function uebernehmeDeltaVariante(
  conn: FachwerkConnection,
  params: { variante_plan_id: string; backup_dir: string; benutzer_kennung: string },
): { angewandte_deltas: number; backup_datei: string; basis_plan_id: string } {
  // Vor destruktiver/atomarer Übernahme zwingend verifiziertes VACUUM INTO Backup anlegen
  const backupName = `vor-variante-${new Date().toISOString().replace(/[:.]/g, "-")}.sqlite`;
  const backupPath = path.join(params.backup_dir, backupName);
  const backupRes = createVerifiedBackup(conn.sqlite, backupPath);
  if (!backupRes.integrityOk || backupRes.foreignKeyErrors > 0) {
    throw new Error("Vorab-Sicherungspunkt fehlgeschlagen; Varianten-Übernahme abgebrochen.");
  }

  const jetzt = new Date().toISOString();
  const stand = jetzt.slice(0, 10);

  return withImmediateTransaction(conn.sqlite, () => {
    const vPlan = conn.db
      .select()
      .from(planstand)
      .where(eq(planstand.plan_id, params.variante_plan_id))
      .all()[0];
    if (!vPlan || vPlan.art !== "Variante" || !vPlan.basis_plan_id) {
      throw new Error("Variante nicht gefunden.");
    }
    const basis = conn.db
      .select()
      .from(planstand)
      .where(eq(planstand.plan_id, vPlan.basis_plan_id))
      .all()[0];
    if (!basis || basis.art !== "Planung") {
      throw new Error("Übernahme ist nur in einen Planstand mit Status „Planung“ zulässig.");
    }

    const deltas = conn.db
      .select()
      .from(variante_aenderung)
      .where(eq(variante_aenderung.variante_plan_id, params.variante_plan_id))
      .all();

    for (const d of deltas) {
      if (d.ziel_tabelle !== "zuteilung") {
        throw new Error(`Nicht unterstützte Zieltabelle: ${d.ziel_tabelle}`);
      }
      const p = JSON.parse(d.payload_json) as {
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
      const ebene = p.ebene ?? "Entscheidung der Schulleitung";
      const giltAb = p.gilt_ab ?? basis.gilt_ab;
      const giltBis = p.gilt_bis ?? basis.gilt_bis;
      const wsCh = p.wochenstunden_ch ?? Math.round((p.wochenstunden ?? 0) * 100);
      const depCh = p.deputat_stunden_ch ?? Math.round((p.deputat_stunden ?? 0) * 100);

      if (d.aktion === "delete") {
        conn.db
          .delete(zuteilung)
          .where(
            and(
              eq(zuteilung.lerngruppe_id, p.lerngruppe_id),
              eq(zuteilung.person_id, p.person_id),
            ),
          )
          .run();
      } else if (d.aktion === "set" || d.aktion === "insert") {
        if (d.aktion === "set" && p.ersetzt_person_id) {
          conn.db
            .delete(zuteilung)
            .where(
              and(
                eq(zuteilung.lerngruppe_id, p.lerngruppe_id),
                eq(zuteilung.person_id, p.ersetzt_person_id),
              ),
            )
            .run();
        }
        conn.db
          .delete(zuteilung)
          .where(
            and(
              eq(zuteilung.lerngruppe_id, p.lerngruppe_id),
              eq(zuteilung.person_id, p.person_id),
              eq(zuteilung.ebene, ebene),
              eq(zuteilung.gilt_ab, giltAb),
            ),
          )
          .run();
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: p.lerngruppe_id,
            person_id: p.person_id,
            ebene,
            gilt_ab: giltAb,
            gilt_bis: giltBis,
            wochenstunden_ch: wsCh,
            deputat_stunden_ch: depCh,
            doppelbesetzung: Boolean(p.doppelbesetzung),
            zeilenart: "geplant",
            erfasst_quelle: "Schulleitung",
            stand,
          })
          .run();
      }
    }

    conn.db
      .update(planstand)
      .set({ version: basis.version + 1, stand })
      .where(eq(planstand.plan_id, basis.plan_id))
      .run();

    // Variante nach Übernahme sauber entfernen (Deltas kaskadieren)
    conn.db.delete(planstand).where(eq(planstand.plan_id, params.variante_plan_id)).run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: basis.plan_id,
        aktion: "variante_uebernommen",
        alt_wert_json: JSON.stringify({ variante_plan_id: params.variante_plan_id, bezeichnung: vPlan.bezeichnung }),
        neu_wert_json: JSON.stringify({ angewandte_deltas: deltas.length, backup_datei: backupName }),
      })
      .run();

    return { angewandte_deltas: deltas.length, backup_datei: backupName, basis_plan_id: basis.plan_id };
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
      throw new Error("Variante nicht gefunden.");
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
// Prognoseszenarien verwalten (eingangsprognose + uebergangsannahme)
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
    for (const ua of params.uebergangsannahmen) {
      conn.db
        .insert(uebergangsannahme)
        .values({
          szenario_id: id,
          ziel_jahrgang: ua.ziel_jahrgang.trim(),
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
