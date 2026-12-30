import type { Centihours } from "@fachwerk/schema";
import {
  berechneUnterrichtssollMap,
  ermittleWirksameZuteilungen,
  pruefeUnterrichtsQualifikation,
  wendeDeltaVarianteAn,
} from "./abfragen.ts";
import {
  berechneErweiterteUvKonflikte,
  EBENE_ENTSCHEIDUNG,
  EBENE_VORBELEGUNG,
  EBENE_VORSCHLAG,
  ermittleJahrespaar,
  giltLerngruppeImPlan,
  istKlassenverbandKursart,
  type UvKonfliktErweitert,
} from "./stufe2-uv.ts";
import { tageInklusiv } from "./stufe3-helfer.ts";
import { ersteKapazitaetJePerson } from "./uv-helfer.ts";
import { addDaysIso, Fachfehler, istGueltigesIsoDatum } from "./validierung.ts";
import type {
  LerngruppeRec,
  PersonRec,
  PlanAbzug,
  PlanstandRec,
  QualifikationsRang,
  ZuteilungRec,
} from "./types.ts";

/**
 * Ausfall einer Lehrkraft durchrechnen: direkte Übernahmen und Folgetäusche (Ketten).
 *
 * Rein rechnend, ohne Datenbank, deterministisch. Alle Regeln (Wirksamkeit, Soll, Qualifikation, Konflikte)
 * kommen aus den bestehenden Funktionen; hier steht nur die Suche. Wünsche (Schutzklasse 2) fließen nicht ein.
 *
 * Suchraum: Jede Lerngruppe der ausfallenden Person geht an eine einsetzbare Lehrkraft oder bleibt offen.
 * Wer dadurch über die Obergrenze käme, gibt eigene Lerngruppen ab (jede Abgabe muss nötig sein), höchstens
 * bis zur dritten Stufe. Gesucht wird nach steigender Zahl zusätzlicher Wechsel; eine höhere Zahl wird nur
 * gezeigt, wenn sie weniger offene oder weniger fachfremde Stunden bringt.
 */

export const AUSFALL_MAX_STUFE = 3;
export const AUSFALL_MAX_ZUSATZWECHSEL = 6;
export const AUSFALL_MAX_SCHRITTE = 1_200_000;
const MAX_MOEGLICHKEITEN_JE_STUFE = 4;
const MAX_KETTEN_JE_LERNGRUPPE = 30;

export type AusfallObergrenze = "toleranz" | "blocker";
export type AusfallSortierung = "offen" | "wechsel" | "saldo";

export interface AusfallWechselEingabe {
  lerngruppe_id: string;
  person_id: string;
}

export interface AusfallParams {
  plan_id: string;
  person_id: string;
  gilt_ab: string;
  gilt_bis: string;
  /** Lerngruppen, die nicht mitgerechnet werden sollen. */
  abgewaehlt?: string[];
  /** Personen, die nichts übernehmen und nichts abgeben sollen. */
  ausgenommen?: string[];
  /** Von der Schulleitung festgelegte Übernahmen. */
  vorgaben?: AusfallWechselEingabe[];
  obergrenze?: AusfallObergrenze;
  /** Unterrichtspraxis und fachfremd bei direkter Übernahme zulassen. */
  fachfremd?: boolean;
  max_schritte?: number;
}

export interface AusfallAbschnitt {
  plan_id: string;
  halbjahr: string;
  gilt_ab: string;
  gilt_bis: string;
  tage: number;
}

export interface AusfallAusschluss {
  person_id: string;
  kuerzel: string;
  grund: string;
}

export interface AusfallKandidat {
  person_id: string;
  kuerzel: string;
  name: string;
  rang: QualifikationsRang;
  kennt_klasse: boolean;
  /** Saldo je Zeitabschnitt, wenn nur diese Lerngruppe dazukommt. */
  saldo_vorher_ch: Centihours[];
  saldo_nachher_ch: Centihours[];
}

export interface AusfallLerngruppe {
  lerngruppe_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  bezeichnung: string;
  klasse: string;
  stunden_ch: Centihours;
  gilt_ab: string;
  gilt_bis: string;
  vorbelegt: boolean;
  vorschlag_kuerzel: string | null;
  gesperrt_grund: string | null;
  einbezogen: boolean;
  vorgabe_person_id: string | null;
  direkt: AusfallKandidat[];
  /** Kandidaten, die erst nach eigener Abgabe übernehmen können. */
  ketten: AusfallMoeglichkeit[];
  ketten_vollstaendig: boolean;
  ausgeschlossen: AusfallAusschluss[];
}

export interface AusfallWechsel {
  lerngruppe_id: string;
  fach_kuerzel: string;
  bezeichnung: string;
  klasse: string;
  stunden_ch: Centihours;
  von_person_id: string;
  von_kuerzel: string;
  nach_person_id: string;
  nach_kuerzel: string;
  rang: QualifikationsRang;
  /** 1 = Lerngruppe der ausfallenden Person, 2 und 3 = Folgetausch. */
  stufe: number;
}

export interface AusfallBeteiligte {
  person_id: string;
  kuerzel: string;
  saldo_vorher_ch: Centihours[];
  saldo_nachher_ch: Centihours[];
}

export interface AusfallMoeglichkeit {
  schluessel: string;
  wechsel: AusfallWechsel[];
  offene_lerngruppen: string[];
  /** Wochenstunden im Durchschnitt des Zeitraums. */
  offen_ch: Centihours;
  fachfremd_ch: Centihours;
  zusatzwechsel: number;
  /** Veränderung der Summe aller Saldobeträge im Kollegium (ohne ausfallende Person), Durchschnitt des Zeitraums. */
  saldo_abweichung_ch: Centihours;
  beteiligte: AusfallBeteiligte[];
}

export interface AusfallAufgabeHinweis {
  bezeichnung: string;
  detail: string;
  rolle: string;
  anrechnung_ch: Centihours;
  weitere_traeger: string[];
}

export interface AusfallErgebnis {
  plan_id: string;
  halbjahr: string;
  plan_art: string;
  plan_version: number;
  /** Varianten sind nur in offenen Planungsständen möglich. */
  variante_moeglich: boolean;
  person: { person_id: string; kuerzel: string; name: string; vorname: string };
  gilt_ab: string;
  gilt_bis: string;
  abschnitte: AusfallAbschnitt[];
  obergrenze: AusfallObergrenze;
  obergrenze_ch: Centihours;
  toleranz_ch: Centihours;
  lerngruppen: AusfallLerngruppe[];
  aufgaben: AusfallAufgabeHinweis[];
  hinweise: string[];
  betroffen_ch: Centihours;
  moeglichkeiten: AusfallMoeglichkeit[];
  /** Schlüssel der Möglichkeiten je Sortierung. */
  reihenfolge: Record<AusfallSortierung, string[]>;
  suche: {
    schritte: number;
    /** Bis zu dieser Zahl zusätzlicher Wechsel ist die geringste offene Stundenzahl nachgewiesen (−1 = gar nicht). */
    vollstaendig_bis: number;
    max_zusatzwechsel: number;
    /** Rechenschritt-Grenze im ersten Durchgang erreicht (bei `vollstaendig_bis === max_zusatzwechsel` fehlen höchstens Saldo-Alternativen). */
    abgebrochen: boolean;
  };
}

// ---------------------------------------------------------------------------
// Rechenmodell
// ---------------------------------------------------------------------------

interface Teilstueck {
  gilt_ab: string;
  gilt_bis: string;
  wochenstunden_ch: Centihours;
  deputat_stunden_ch: Centihours;
}

/** Eine Lerngruppe in der Hand einer Person, soweit sie in den Ausfallzeitraum fällt. */
interface Posten {
  nr: number;
  lg: LerngruppeRec;
  halter: number;
  last: number[];
  /** Σ Stunden × Tage, exakte Ganzzahl. */
  gewicht: number;
  teile: Teilstueck[];
  gilt_ab: string;
  gilt_bis: string;
  fach_id: string | null;
  stufe: string | null;
  /** Lerngruppen derselben Schiene liegen gleichzeitig. */
  schiene: string | null;
}

/** Eine Doppelbesetzung der ausfallenden Person, soweit sie in den Ausfallzeitraum fällt. */
interface DoppelPosten {
  lg: LerngruppeRec;
  fach_id: string | null;
  last: number[];
  teile: Teilstueck[];
  gilt_ab: string;
  gilt_bis: string;
}

interface Modell {
  abzug: PlanAbzug;
  params: AusfallParams;
  plan: PlanstandRec;
  plaene: PlanstandRec[];
  abschnitte: AusfallAbschnitt[];
  tage: number[];
  gesamtTage: number;
  toleranz: number;
  grenze: number;
  personen: PersonRec[];
  personNr: Map<string, number>;
  ausfallNr: number;
  /** je Person × Abschnitt */
  soll: number[];
  ist: number[];
  max: number[];
  min: number[];
  verfuegbar: boolean[];
  posten: Posten[];
  betroffen: Posten[];
  gesperrt: Map<string, string>;
  /** Wirksame Hauptbesetzungen je Lerngruppe und Zeitabschnitt. */
  hauptInLerngruppe: Map<string, Array<Set<number>>>;
  /** Wirksame Doppelbesetzungen je Lerngruppe und Zeitabschnitt. */
  doppelInLerngruppe: Map<string, Array<Set<number>>>;
  /** Belegte Schienen als „Person|Abschnitt|Schiene“, Doppelbesetzungen zählen wie in der UV nicht. */
  schienenBelegt: Set<string>;
  klassenJePerson: Array<Set<string>>;
  abgebbar: Posten[][];
  doppelbesetzungen: DoppelPosten[];
  rang: (person: number, posten: Posten) => QualifikationsRang;
}

const istQualifiziert = (r: QualifikationsRang) => r === "Lehrbefähigung" || r === "Unterrichtserlaubnis";
const std = (ch: number) => (ch / 100).toFixed(1).replace(".", ",");
const datum = (iso: string) => iso.split("-").reverse().join(".");

function klasseVon(lg: LerngruppeRec): string {
  const k = (lg.klassen_kuerzel ?? "").trim();
  if (k) return k;
  return istKlassenverbandKursart(lg.kursart) || lg.bezeichnung.startsWith(lg.jahrgang)
    ? lg.bezeichnung
    : `${lg.jahrgang} ${lg.bezeichnung}`;
}

function baueModell(abzug: PlanAbzug, params: AusfallParams): Modell {
  const paar = ermittleJahrespaar(abzug, params.plan_id);
  if (!paar) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
  const ausfall = abzug.personen.find((p) => p.person_id === params.person_id);
  if (!ausfall || ausfall.personalgruppe !== "Lehrkraft") {
    throw new Fachfehler("Lehrkraft nicht gefunden.", 404);
  }

  // Gekoppelt wird wie in der UV nur, solange beide Halbjahre in Planung sind.
  const gekoppelt = paar.partner !== null && paar.plan.art === "Planung" && paar.partner.art === "Planung";
  const plaene = (gekoppelt ? [paar.plan, paar.partner!] : [paar.plan]).sort((a, b) =>
    a.gilt_ab.localeCompare(b.gilt_ab),
  );
  const rahmenAb = plaene[0]!.gilt_ab;
  const rahmenBis = plaene[plaene.length - 1]!.gilt_bis;
  if (!istGueltigesIsoDatum(params.gilt_ab) || !istGueltigesIsoDatum(params.gilt_bis)) {
    throw new Fachfehler("Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT).", 400);
  }
  if (params.gilt_ab > params.gilt_bis) {
    throw new Fachfehler("Der Beginn des Ausfalls darf nicht nach dem Ende liegen.", 400);
  }
  if (params.gilt_ab < rahmenAb || params.gilt_bis > rahmenBis) {
    throw new Fachfehler(
      `Der Zeitraum muss zwischen ${datum(rahmenAb)} und ${datum(rahmenBis)} liegen.`,
      400,
    );
  }

  const lgsImRahmen = abzug.lerngruppen.filter((l) => plaene.some((p) => p.plan_id === l.plan_id));
  const lgIds = new Set(lgsImRahmen.map((l) => l.lerngruppe_id));
  const zuteilungen = abzug.zuteilungen.filter(
    (z) => lgIds.has(z.lerngruppe_id) && z.gilt_ab <= params.gilt_bis && z.gilt_bis >= params.gilt_ab,
  );

  // Zeitabschnitte: überall teilen, wo sich Halbjahr, Zuteilung oder Kapazität ändert.
  const abschnitte: AusfallAbschnitt[] = [];
  for (const p of plaene) {
    const ab = p.gilt_ab > params.gilt_ab ? p.gilt_ab : params.gilt_ab;
    const bis = p.gilt_bis < params.gilt_bis ? p.gilt_bis : params.gilt_bis;
    if (ab > bis) continue;
    const schnitte = new Set<string>([ab]);
    const teile = [...zuteilungen, ...abzug.kapazitaeten.filter((k) => k.plan_id === p.plan_id)];
    for (const t of teile) {
      if (t.gilt_ab > ab && t.gilt_ab <= bis) schnitte.add(t.gilt_ab);
      if (t.gilt_bis >= ab && t.gilt_bis < bis) schnitte.add(addDaysIso(t.gilt_bis, 1));
    }
    const punkte = [...schnitte].sort();
    punkte.forEach((start, i) => {
      const ende = i + 1 < punkte.length ? addDaysIso(punkte[i + 1]!, -1) : bis;
      abschnitte.push({
        plan_id: p.plan_id,
        halbjahr: p.halbjahr,
        gilt_ab: start,
        gilt_bis: ende,
        tage: tageInklusiv(start, ende),
      });
    });
  }
  const S = abschnitte.length;
  const tage = abschnitte.map((a) => a.tage);
  const gesamtTage = tage.reduce((a, b) => a + b, 0);

  const personen = [...abzug.personen].sort(
    (a, b) => a.kuerzel.localeCompare(b.kuerzel, "de") || a.person_id.localeCompare(b.person_id),
  );
  const personNr = new Map(personen.map((p, i) => [p.person_id, i]));
  const ausfallNr = personNr.get(params.person_id)!;
  const P = personen.length;
  const toleranz = abzug.schule_einstellung?.saldo_toleranz_ch ?? 100;
  const blocker = abzug.schule_einstellung?.saldo_blocker_ch ?? 300;
  const grenze = params.obergrenze === "blocker" ? Math.max(blocker, toleranz) : toleranz;

  const soll = new Array<number>(P * S).fill(0);
  const ist = new Array<number>(P * S).fill(0);
  const doppelIst = new Array<number>(P * S).fill(0);
  const max = new Array<number>(P * S).fill(0);
  const min = new Array<number>(P * S).fill(0);
  const umfang = new Array<number>(P * S).fill(0);
  const verfuegbar = new Array<boolean>(P * S).fill(false);
  const hauptInLerngruppe = new Map<string, Array<Set<number>>>();
  const doppelInLerngruppe = new Map<string, Array<Set<number>>>();
  const schienenBelegt = new Set<string>();
  const klassenJePerson = personen.map(() => new Set<string>());
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const planById = new Map(plaene.map((p) => [p.plan_id, p]));

  // lerngruppe → Abschnitt → Hauptbesetzungen bzw. Doppelbesetzungen der ausfallenden Person
  const haupt = new Map<string, ZuteilungRec[][]>();
  const doppelAusfall = new Map<string, ZuteilungRec[][]>();

  abschnitte.forEach((a, s) => {
    const kapImAbschnitt = abzug.kapazitaeten.filter(
      (k) => k.plan_id === a.plan_id && k.gilt_ab <= a.gilt_ab && k.gilt_bis >= a.gilt_ab,
    );
    const abzugMitKap = { ...abzug, kapazitaeten: kapImAbschnitt };
    const kapJePerson = ersteKapazitaetJePerson(abzugMitKap, a.plan_id, true);
    const sollMap = berechneUnterrichtssollMap(abzugMitKap, a.plan_id);
    for (const [pid, wert] of sollMap) {
      const nr = personNr.get(pid);
      if (nr === undefined) continue;
      const kap = kapJePerson.get(pid);
      const vollAbwesend = Boolean(kap && kap.umfang_ch > 0 && kap.abwesenheit_ch >= kap.umfang_ch);
      soll[nr * S + s] = wert.soll_ch;
      verfuegbar[nr * S + s] = wert.verfuegbar_ch > 0 && !vollAbwesend;
      umfang[nr * S + s] = kap?.umfang_ch ?? 0;
    }
    // Dieselbe Wirksamkeitsregel wie in der UV, nur auf den Beginn des Abschnitts statt des Halbjahrs bezogen.
    const abzugImAbschnitt: PlanAbzug = {
      ...abzug,
      planstaende: abzug.planstaende.map((p) =>
        p.plan_id === a.plan_id ? { ...p, gilt_ab: a.gilt_ab, gilt_bis: a.gilt_bis } : p,
      ),
    };
    for (const w of ermittleWirksameZuteilungen(abzugImAbschnitt, a.plan_id)) {
      const nr = personNr.get(w.zuteilung.person_id);
      if (nr === undefined) continue;
      ist[nr * S + s]! += w.zuteilung.deputat_stunden_ch;
      const lgId = w.lerngruppe.lerngruppe_id;
      klassenJePerson[nr]!.add(klasseVon(w.lerngruppe));
      if (w.zuteilung.doppelbesetzung) {
        doppelIst[nr * S + s]! += w.zuteilung.deputat_stunden_ch;
        const jeDoppel = doppelInLerngruppe.get(lgId) ?? abschnitte.map(() => new Set<number>());
        jeDoppel[s]!.add(nr);
        doppelInLerngruppe.set(lgId, jeDoppel);
        if (nr === ausfallNr) {
          const je = doppelAusfall.get(lgId) ?? abschnitte.map(() => []);
          je[s]!.push(w.zuteilung);
          doppelAusfall.set(lgId, je);
        }
        continue;
      }
      const jeHaupt = hauptInLerngruppe.get(lgId) ?? abschnitte.map(() => new Set<number>());
      jeHaupt[s]!.add(nr);
      hauptInLerngruppe.set(lgId, jeHaupt);
      const schiene = w.lerngruppe.schiene?.trim();
      if (schiene) schienenBelegt.add(`${nr}|${s}|${schiene}`);
      const je = haupt.get(lgId) ?? abschnitte.map(() => []);
      je[s]!.push(w.zuteilung);
      haupt.set(lgId, je);
    }
  });

  for (let p = 0; p < P; p++) {
    for (let s = 0; s < S; s++) {
      const i = p * S + s;
      max[i] = soll[i]! + grenze;
      if (personen[p]!.status === "Vorbereitungsdienst") {
        // Gleiche Grenze wie VORBEREITUNGSDIENST_LIMIT in der UV: deckelt nur den selbstständigen Unterricht.
        const laaLimit = umfang[i]! > 0 ? Math.min(umfang[i]!, 1000) : 1000;
        max[i] = Math.min(max[i]!, doppelIst[i]! + laaLimit);
      }
      min[i] = Math.min(soll[i]! - toleranz, ist[i]!);
    }
  }

  // Sperren je Lerngruppe
  const gesperrt = new Map<string, string>();
  const planungsIds = new Set(plaene.filter((p) => p.art === "Planung").map((p) => p.plan_id));
  const entschieden = new Set(
    (abzug.fachschaftsstatus ?? [])
      .filter((fs) => planungsIds.has(fs.plan_id) && fs.status === "entschieden")
      .map((fs) => fs.fach_id),
  );
  const lgById = new Map(lgsImRahmen.map((l) => [l.lerngruppe_id, l]));
  const posten: Posten[] = [];
  const abgebbar: Posten[][] = personen.map(() => []);
  const betroffen: Posten[] = [];

  const baueTeilstuecke = (je: ZuteilungRec[][], nr: number) => {
    const last = abschnitte.map((_, s) =>
      je[s]!.filter((z) => personNr.get(z.person_id) === nr).reduce((a, z) => a + z.deputat_stunden_ch, 0),
    );
    const teile: Teilstueck[] = [];
    abschnitte.forEach((a, s) => {
      const z = je[s]!.find((x) => personNr.get(x.person_id) === nr);
      if (!z) return;
      const vor = teile[teile.length - 1];
      if (
        vor &&
        addDaysIso(vor.gilt_bis, 1) === a.gilt_ab &&
        vor.deputat_stunden_ch === last[s] &&
        vor.wochenstunden_ch === z.wochenstunden_ch
      ) {
        vor.gilt_bis = a.gilt_bis;
      } else {
        teile.push({
          gilt_ab: a.gilt_ab,
          gilt_bis: a.gilt_bis,
          wochenstunden_ch: z.wochenstunden_ch,
          deputat_stunden_ch: last[s]!,
        });
      }
    });
    return { last, teile };
  };

  for (const lgId of [...haupt.keys()].sort()) {
    const lg = lgById.get(lgId)!;
    const je = haupt.get(lgId)!;
    const aufg = aufgabeById.get(lg.aufgabe_id);
    if (aufg?.fach_id && entschieden.has(aufg.fach_id)) {
      gesperrt.set(lgId, "Fach ist als „entschieden“ festgeschrieben (UV, Schritt 6).");
    }
    const halter = new Set(je.flat().map((z) => personNr.get(z.person_id)!));
    for (const nr of halter) {
      const { last, teile } = baueTeilstuecke(je, nr);
      const gewicht = last.reduce((sum, l, s) => sum + l * tage[s]!, 0);
      if (gewicht <= 0) continue;
      const pos: Posten = {
        nr: posten.length,
        lg,
        halter: nr,
        last,
        gewicht,
        teile,
        gilt_ab: teile[0]!.gilt_ab,
        gilt_bis: teile[teile.length - 1]!.gilt_bis,
        fach_id: aufg?.fach_id ?? null,
        stufe: aufg?.stufe ?? null,
        schiene: lg.schiene?.trim() || null,
      };
      posten.push(pos);
      if (nr === ausfallNr) {
        betroffen.push(pos);
      } else if (
        // Abgegeben wird nur, was die Person allein und durchgehend führt und was nicht festgelegt ist.
        halter.size === 1 &&
        !gesperrt.has(lgId) &&
        abschnitte.every(
          (a, s) => je[s]!.length === 1 || (je[s]!.length === 0 && !giltLerngruppeImPlan(lg, planById.get(a.plan_id)!)),
        ) &&
        !zuteilungen.some((z) => z.lerngruppe_id === lgId && z.ebene === EBENE_VORBELEGUNG && !z.doppelbesetzung)
      ) {
        abgebbar[nr]!.push(pos);
      }
    }
  }

  const doppelbesetzungen: DoppelPosten[] = [];
  for (const lgId of [...doppelAusfall.keys()].sort()) {
    const lg = lgById.get(lgId)!;
    const aufg = aufgabeById.get(lg.aufgabe_id);
    if (aufg?.fach_id && entschieden.has(aufg.fach_id)) {
      gesperrt.set(lgId, "Fach ist als „entschieden“ festgeschrieben (UV, Schritt 6).");
    }
    const { last, teile } = baueTeilstuecke(doppelAusfall.get(lgId)!, ausfallNr);
    if (teile.length === 0) continue;
    doppelbesetzungen.push({
      lg,
      fach_id: aufg?.fach_id ?? null,
      last,
      teile,
      gilt_ab: teile[0]!.gilt_ab,
      gilt_bis: teile[teile.length - 1]!.gilt_bis,
    });
  }

  const ausgenommen = new Set((params.ausgenommen ?? []).map((id) => personNr.get(id)));
  for (const nr of ausgenommen) if (nr !== undefined) abgebbar[nr] = [];

  const rangCache = new Map<string, QualifikationsRang>();
  const rang = (person: number, pos: Posten) => {
    const key = `${person}|${pos.fach_id}|${pos.stufe}`;
    let r = rangCache.get(key);
    if (!r) {
      r = pruefeUnterrichtsQualifikation(abzug, personen[person]!.person_id, pos.fach_id, pos.stufe);
      rangCache.set(key, r);
    }
    return r;
  };

  return {
    abzug,
    params,
    plan: paar.plan,
    plaene,
    abschnitte,
    tage,
    gesamtTage,
    toleranz,
    grenze,
    personen,
    personNr,
    ausfallNr,
    soll,
    ist,
    max,
    min,
    verfuegbar,
    posten,
    betroffen: betroffen.sort(
      (a, b) =>
        b.gewicht - a.gewicht ||
        (a.fach_id ?? "").localeCompare(b.fach_id ?? "") ||
        (a.stufe ?? "").localeCompare(b.stufe ?? "") ||
        a.lg.lerngruppe_id.localeCompare(b.lg.lerngruppe_id),
    ),
    gesperrt,
    hauptInLerngruppe,
    doppelInLerngruppe,
    schienenBelegt,
    klassenJePerson,
    abgebbar,
    doppelbesetzungen,
    rang,
  };
}

/** Harte Ausschlüsse ohne Blick auf den Saldo. Gibt den Grund zurück oder null, wenn die Person einsetzbar ist. */
function ausschlussGrund(m: Modell, person: number, pos: Posten): string | null {
  const p = m.personen[person]!;
  const S = m.tage.length;
  if (person === m.ausfallNr) return "fällt selbst aus";
  if (p.personalgruppe !== "Lehrkraft") return "keine Lehrkraft";
  if (p.ist_platzhalter) return "Platzhalter-Stelle, noch keine Person";
  if ((m.params.ausgenommen ?? []).includes(p.person_id)) return "von der Schulleitung ausgenommen";
  if (p.abgang_voraussichtlich && p.abgang_voraussichtlich < pos.gilt_bis) {
    return `Abgang am ${datum(p.abgang_voraussichtlich)}`;
  }
  if (p.befristet_bis && p.befristet_bis < pos.gilt_bis) return `befristet bis ${datum(p.befristet_bis)}`;
  for (let s = 0; s < S; s++) {
    if (pos.last[s]! > 0 && !m.verfuegbar[person * S + s]) return "im Zeitraum abwesend oder ohne Stunden";
  }
  for (let s = 0; s < S; s++) {
    if (
      pos.last[s]! > 0 &&
      (m.hauptInLerngruppe.get(pos.lg.lerngruppe_id)?.[s]?.has(person) ||
        m.doppelInLerngruppe.get(pos.lg.lerngruppe_id)?.[s]?.has(person))
    ) {
      return "bereits in dieser Lerngruppe eingesetzt";
    }
  }
  for (let s = 0; pos.schiene && s < S; s++) {
    if (pos.last[s]! > 0 && m.schienenBelegt.has(`${person}|${s}|${pos.schiene}`)) {
      return `unterrichtet gleichzeitig in Schiene ${pos.schiene}`;
    }
  }
  return null;
}

/** Zwei Lerngruppen derselben Schiene, die im selben Zeitabschnitt laufen, kann eine Person nicht beide übernehmen. */
const gleichzeitig = (a: Posten, b: Posten) =>
  a.schiene !== null && a.schiene === b.schiene && a.last.some((l, s) => l > 0 && b.last[s]! > 0);

/** Qualifiziert, oder direkte Übernahme bei zugelassenem fachfremden Einsatz. Folgetäusche sind immer qualifiziert. */
const qualifikationReicht = (m: Modell, person: number, pos: Posten) =>
  istQualifiziert(m.rang(person, pos)) || (pos.halter === m.ausfallNr && m.params.fachfremd === true);

/**
 * Effektive Obergrenze je Person × Abschnitt: Eine bereits vor dem Ausfall bestehende Überschreitung
 * darf nicht weiter ansteigen, blockiert aber keine unveränderten Abschnitte und erzwingt dort keine Abgabe.
 */
const effektiveMax = (m: Modell, i: number) => Math.max(m.max[i]!, m.ist[i]!);

/**
 * Prüft eine Abgabe am Endstand `last`: Sie muss nötig sein (sonst läge die Person über der Grenze) und darf sie
 * nicht unter die Toleranz bringen.
 */
function abgabeFehler(m: Modell, last: number[], pos: Posten): "unnoetig" | "unter" | null {
  if (pos.halter === m.ausfallNr) return null;
  let noetig = false;
  for (let s = 0; s < m.tage.length; s++) {
    const l = pos.last[s]!;
    if (l === 0) continue;
    const i = pos.halter * m.tage.length + s;
    if (last[i]! + l > effektiveMax(m, i)) noetig = true;
    if (last[i]! < m.min[i]!) return "unter";
  }
  return noetig ? null : "unnoetig";
}

/**
 * Prüft, ob eine nicht-leere Teilmenge (≥ 2 Züge) der Folgetausche entfallen könnte, ohne dass irgendeine
 * beteiligte Person über `effektiveMax` oder ein verbleibender Abgebender unter `min` gerät (z. B. unnötige
 * geschlossene Tauschzyklen). Einer-Teilmengen prüft bereits `abgabeFehler`.
 */
function hatUnnoetigeFolgeTeilmenge(m: Modell, zuege: Zug[], last: number[]): boolean {
  const folge: Zug[] = [];
  for (const z of zuege) if (z.pos.halter !== m.ausfallNr) folge.push(z);
  const k = folge.length;
  if (k < 2) return false;
  const S = m.tage.length;
  const beteiligt = [...new Set(folge.flatMap((z) => [z.pos.halter, z.nach]))];
  const rest = new Map<number, number[]>();
  const gesamtMaske = 1 << k;
  for (let mask = 1; mask < gesamtMaske; mask++) {
    if ((mask & (mask - 1)) === 0) continue;
    rest.clear();
    for (const p of beteiligt) {
      const basis = p * S;
      const arr = new Array<number>(S);
      for (let s = 0; s < S; s++) arr[s] = last[basis + s]!;
      rest.set(p, arr);
    }
    for (let bit = 0; bit < k; bit++) {
      if ((mask & (1 << bit)) === 0) continue;
      const z = folge[bit]!;
      const von = rest.get(z.pos.halter)!;
      const nach = rest.get(z.nach)!;
      for (let s = 0; s < S; s++) {
        von[s]! += z.pos.last[s]!;
        nach[s]! -= z.pos.last[s]!;
      }
    }
    let gueltig = true;
    for (const p of beteiligt) {
      const arr = rest.get(p)!;
      const basis = p * S;
      for (let s = 0; s < S; s++) {
        if (arr[s]! > effektiveMax(m, basis + s)) {
          gueltig = false;
          break;
        }
      }
      if (!gueltig) break;
    }
    if (!gueltig) continue;
    for (let bit = 0; bit < k; bit++) {
      if ((mask & (1 << bit)) !== 0) continue;
      const z = folge[bit]!;
      const von = rest.get(z.pos.halter)!;
      const basis = z.pos.halter * S;
      for (let s = 0; s < S; s++) {
        if (z.pos.last[s]! > 0 && von[s]! < m.min[basis + s]!) {
          gueltig = false;
          break;
        }
      }
      if (!gueltig) break;
    }
    if (gueltig) return true;
  }
  return false;
}

/**
 * Prüft, ob die Folgetausche kausal ausgehend von Stufe 1 ausführbar sind: Jeder Folgetausch geht von einer
 * Person aus, die durch die vorangegangenen Züge über `effektiveMax` liegt und deren Kettenstufe unter
 * `AUSFALL_MAX_STUFE` liegt (gleiche Ausführungsregel wie `Suche.laufe`).
 */
function istKausalAusfuehrbar(m: Modell, zuege: Zug[]): boolean {
  const folge: Zug[] = [];
  for (const z of zuege) if (z.pos.halter !== m.ausfallNr) folge.push(z);
  const k = folge.length;
  if (k === 0) return true;
  const S = m.tage.length;
  const cur = [...m.ist];
  const stufe = new Array<number>(m.personen.length).fill(0);
  for (const z of zuege) {
    if (z.pos.halter !== m.ausfallNr) continue;
    stufe[z.nach] = 1;
    for (let s = 0; s < S; s++) cur[z.nach * S + s]! += z.pos.last[s]!;
  }
  const ueberlastet = (p: number) => {
    const basis = p * S;
    for (let s = 0; s < S; s++) {
      if (cur[basis + s]! > effektiveMax(m, basis + s)) return true;
    }
    return false;
  };
  const ziel = (1 << k) - 1;
  const beteiligt = [...new Set(folge.flatMap((z) => [z.pos.halter, z.nach]))];
  const gesehen = new Set<string>();
  const dfs = (mask: number): boolean => {
    if (mask === ziel) return true;
    const key = `${mask}|${beteiligt.map((p) => stufe[p]).join(",")}`;
    if (gesehen.has(key)) return false;
    gesehen.add(key);
    for (let i = 0; i < k; i++) {
      if ((mask & (1 << i)) !== 0) continue;
      const z = folge[i]!;
      const von = z.pos.halter;
      const sVon = stufe[von]!;
      if (sVon === 0 || sVon >= AUSFALL_MAX_STUFE || !ueberlastet(von)) continue;
      const nach = z.nach;
      const altStufe = stufe[nach]!;
      const neuStufe = sVon + 1;
      stufe[nach] = altStufe === 0 ? neuStufe : Math.min(altStufe, neuStufe);
      for (let s = 0; s < S; s++) {
        cur[von * S + s]! -= z.pos.last[s]!;
        cur[nach * S + s]! += z.pos.last[s]!;
      }
      const ok = dfs(mask | (1 << i));
      for (let s = 0; s < S; s++) {
        cur[von * S + s]! += z.pos.last[s]!;
        cur[nach * S + s]! -= z.pos.last[s]!;
      }
      stufe[nach] = altStufe;
      if (ok) return true;
    }
    return false;
  };
  return dfs(0);
}

// ---------------------------------------------------------------------------
// Suche
// ---------------------------------------------------------------------------

interface Zug {
  pos: Posten;
  nach: number;
  stufe: number;
}

interface Loesung {
  zuege: Zug[];
  offen: Posten[];
  offenW: number;
  fremdW: number;
  abwW: number;
  zusatz: number;
}

const UNERREICHBAR = 1_000;

class Suche {
  schritte = 0;
  readonly budget: number;
  readonly m: Modell;
  private readonly S: number;
  private readonly last: number[];
  private readonly stufe: number[];
  private readonly bewegt: boolean[];
  private readonly kandidaten = new Map<number, number[]>();
  /** Je Person und Abschnitt: absteigende Summen abgebbarer Stunden, um aussichtslose Zweige früh zu verlassen. */
  private readonly entlastung: number[][][];
  /** Untere Schranke der nötigen eigenen Abgaben je Person und deren Summe. */
  private readonly noetig: number[];
  private noetigSumme = 0;
  private readonly gleichwertig: number[];
  private zuege: Zug[] = [];
  private offen: Posten[] = [];
  private offenW = 0;
  private fremdW = 0;
  private abwW = 0;

  constructor(m: Modell, budget: number) {
    this.m = m;
    this.budget = budget;
    this.S = m.tage.length;
    this.last = [...m.ist];
    this.stufe = m.personen.map(() => 0);
    this.noetig = m.personen.map(() => 0);
    this.bewegt = m.posten.map(() => false);
    this.gleichwertig = m.posten.map(() => -1);
    this.entlastung = m.abgebbar.map((liste) =>
      m.tage.map((_, s) => {
        let summe = 0;
        return liste
          .map((x) => x.last[s]!)
          .sort((a, b) => b - a)
          .map((x) => (summe += x));
      }),
    );
  }

  kandidatenFuer(pos: Posten): number[] {
    let k = this.kandidaten.get(pos.nr);
    if (!k) {
      const m = this.m;
      const vorgabe = (m.params.vorgaben ?? []).find((v) => v.lerngruppe_id === pos.lg.lerngruppe_id);
      const betroffen = pos.halter === m.ausfallNr;
      k = [];
      for (let p = 0; p < m.personen.length; p++) {
        if (betroffen && vorgabe && m.personen[p]!.person_id !== vorgabe.person_id) continue;
        if (!qualifikationReicht(m, p, pos)) continue;
        if (ausschlussGrund(m, p, pos) === null) k.push(p);
      }
      if (betroffen) {
        // Qualifizierte zuerst probieren, sonst nach Kürzel.
        k.sort((a, b) => Number(istQualifiziert(m.rang(b, pos))) - Number(istQualifiziert(m.rang(a, pos))) || a - b);
      }
      this.kandidaten.set(pos.nr, k);
    }
    return k;
  }

  /** Zwei Lerngruppen sind für die Rechnung gleichwertig, wenn Fach, Stufe, Stunden und Kandidaten übereinstimmen. */
  private klasse(pos: Posten): number {
    let k = this.gleichwertig[pos.nr]!;
    if (k < 0) {
      const sig = `${pos.halter}|${pos.fach_id}|${pos.stufe}|${pos.schiene}|${pos.last.join(",")}|${this.kandidatenFuer(pos).join(",")}`;
      k = this.klassen.get(sig) ?? this.klassen.size;
      this.klassen.set(sig, k);
      this.gleichwertig[pos.nr] = k;
    }
    return k;
  }
  private readonly klassen = new Map<string, number>();

  private bewege(pos: Posten, nach: number, vorzeichen: 1 | -1): void {
    const { tage, soll, ausfallNr } = this.m;
    const { S, last } = this;
    const von = pos.halter;
    for (let s = 0; s < S; s++) {
      const l = pos.last[s]!;
      if (l === 0) continue;
      const i = nach * S + s;
      const alt = last[i]!;
      const neu = alt + vorzeichen * l;
      last[i] = neu;
      this.abwW += tage[s]! * (Math.abs(neu - soll[i]!) - Math.abs(alt - soll[i]!));
      if (von !== ausfallNr) {
        const j = von * S + s;
        const altVon = last[j]!;
        const neuVon = altVon - vorzeichen * l;
        last[j] = neuVon;
        this.abwW += tage[s]! * (Math.abs(neuVon - soll[j]!) - Math.abs(altVon - soll[j]!));
      }
    }
    this.merkeNoetig(nach);
    if (von !== ausfallNr) this.merkeNoetig(von);
  }

  private merkeNoetig(p: number): void {
    const n = this.stufe[p] === 0 ? 0 : this.abgabenBei(p, null);
    this.noetigSumme += n - this.noetig[p]!;
    this.noetig[p] = n;
  }

  /** Mindestzahl eigener Abgaben, bis die Person (mit der zusätzlichen Lerngruppe) wieder in der Grenze liegt. */
  private abgabenBei(p: number, dazu: Posten | null): number {
    let n = 0;
    for (let s = 0; s < this.S; s++) {
      const i = p * this.S + s;
      const mehr = dazu ? dazu.last[s]! : 0;
      const ueber = this.last[i]! + mehr - effektiveMax(this.m, i);
      if (ueber <= 0) continue;
      const summen = this.entlastung[p]![s]!;
      let r = 0;
      while (r < summen.length && summen[r]! < ueber) r++;
      if (r === summen.length) return UNERREICHBAR;
      if (r + 1 > n) n = r + 1;
    }
    return n;
  }

  private setze(pos: Posten, nach: number, stufe: number): number {
    this.schritte++;
    const alteStufe = this.stufe[nach]!;
    this.stufe[nach] = alteStufe === 0 ? stufe : Math.min(alteStufe, stufe);
    this.bewege(pos, nach, 1);
    this.bewegt[pos.nr] = true;
    this.zuege.push({ pos, nach, stufe });
    if (!istQualifiziert(this.m.rang(nach, pos))) this.fremdW += pos.gewicht;
    return alteStufe;
  }

  private nimmZurueck(pos: Posten, nach: number, alteStufe: number): void {
    if (!istQualifiziert(this.m.rang(nach, pos))) this.fremdW -= pos.gewicht;
    this.zuege.pop();
    this.bewegt[pos.nr] = false;
    this.stufe[nach] = alteStufe;
    this.bewege(pos, nach, -1);
  }

  private schieneFrei(pos: Posten, nach: number): boolean {
    return pos.schiene === null || !this.zuege.some((z) => z.nach === nach && gleichzeitig(z.pos, pos));
  }

  private gueltigerEndstand(): boolean {
    return (
      this.zuege.every((z) => abgabeFehler(this.m, this.last, z.pos) === null) &&
      !hatUnnoetigeFolgeTeilmenge(this.m, this.zuege, this.last)
    );
  }

  /**
   * Durchläuft alle Möglichkeiten mit höchstens `zusatz` Folgetäuschen. `schranke` meldet, ob ein Teilstand mit
   * mindestens diesen Werten noch interessant ist, `gefunden` erhält jeden gültigen Endstand (true = genug).
   * Rückgabe: true = vollständig durchlaufen, false = Rechenschritte aufgebraucht.
   */
  laufe(
    posten: Posten[],
    zusatz: number,
    schrittgrenze: number,
    optionen: { darfOffen: boolean; gleichwertigeZusammenfassen: boolean },
    schranke: (offenW: number, fremdW: number, abwW: number) => boolean,
    gefunden: (l: Loesung) => boolean | void,
  ): boolean {
    const limit = Math.min(this.budget, this.schritte + schrittgrenze);
    const { m } = this;
    const n = posten.length;
    let abbruch = false;
    let genug = false;
    let maxGewicht = 0;
    for (const liste of m.abgebbar) for (const x of liste) if (x.gewicht > maxGewicht) maxGewicht = x.gewicht;
    const rest = new Array<number>(n + 1).fill(0);
    for (let i = n - 1; i >= 0; i--) rest[i] = posten[i]!.gewicht + rest[i + 1]!;
    const vorgegeben = new Set((m.params.vorgaben ?? []).map((v) => v.lerngruppe_id));
    const zusammen = optionen.gleichwertigeZusammenfassen;
    const wahl = new Array<number>(n).fill(-1);
    // Anzahl gleichwertiger Lerngruppen, die unmittelbar davor stehen (Tausch unter ihnen ändert nichts).
    const wieVorige = posten.map(
      (p, i) =>
        zusammen &&
        i > 0 &&
        !vorgegeben.has(p.lg.lerngruppe_id) &&
        !vorgegeben.has(posten[i - 1]!.lg.lerngruppe_id) &&
        this.klasse(p) === this.klasse(posten[i - 1]!),
    );

    // Folgetäusche: die Person mit der niedrigsten Stufe über der Grenze gibt etwas ab.
    const loese = (uebrig: number): void => {
      if (this.schritte >= limit) {
        abbruch = true;
        return;
      }
      if (!schranke(this.offenW, this.fremdW, this.abwW - 2 * uebrig * maxGewicht)) return;
      if (this.noetigSumme === 0) {
        if (!schranke(this.offenW, this.fremdW, this.abwW) || !this.gueltigerEndstand()) return;
        genug =
          gefunden({
            zuege: [...this.zuege],
            offen: [...this.offen],
            offenW: this.offenW,
            fremdW: this.fremdW,
            abwW: this.abwW,
            zusatz: this.zuege.filter((z) => z.pos.halter !== m.ausfallNr).length,
          }) === true;
        return;
      }
      let person = -1;
      for (const z of this.zuege) {
        if (this.noetig[z.nach]! > 0 && (person === -1 || this.stufe[z.nach]! < this.stufe[person]!)) person = z.nach;
      }
      const stufe = this.stufe[person]! + 1;
      if (stufe > AUSFALL_MAX_STUFE) return;
      const probiert = new Set<number>();
      for (const y of m.abgebbar[person]!) {
        if (this.bewegt[y.nr]) continue;
        if (zusammen) {
          const k = this.klasse(y);
          if (probiert.has(k)) continue;
          probiert.add(k);
        }
        for (const q of this.kandidatenFuer(y)) {
          if (!this.schieneFrei(y, q)) continue;
          const alt = this.setze(y, q, stufe);
          if (this.noetigSumme <= uebrig - 1) loese(uebrig - 1);
          this.nimmZurueck(y, q, alt);
          if (abbruch || genug) return;
        }
      }
    };

    /** Lerngruppen, die ab hier niemand mehr übernehmen kann, bleiben sicher offen (Belastung wächst nur). */
    const sicherOffen = (ab: number): number => {
      let summe = 0;
      const spielraum = zusatz - this.noetigSumme;
      for (let i = ab; i < n; i++) {
        const pos = posten[i]!;
        const geht = this.kandidatenFuer(pos).some(
          (p) => this.abgabenBei(p, pos) - this.noetig[p]! <= spielraum,
        );
        if (!geht) summe += pos.gewicht;
      }
      return summe;
    };

    const verteile = (i: number): void => {
      if (this.schritte >= limit) {
        abbruch = true;
        return;
      }
      const abwMin = this.abwW - rest[i]! - 2 * zusatz * maxGewicht;
      if (!schranke(this.offenW, this.fremdW, abwMin)) return;
      if (i === n) {
        loese(zusatz);
        return;
      }
      if (!schranke(this.offenW + sicherOffen(i), this.fremdW, abwMin)) return;
      const pos = posten[i]!;
      const kandidaten = this.kandidatenFuer(pos);
      for (let j = wieVorige[i] ? wahl[i - 1]! : 0; j < kandidaten.length; j++) {
        const p = kandidaten[j]!;
        if (!this.schieneFrei(pos, p)) continue;
        const alt = this.setze(pos, p, 1);
        wahl[i] = j;
        if (this.noetigSumme <= zusatz) verteile(i + 1);
        this.nimmZurueck(pos, p, alt);
        if (abbruch || genug) return;
      }
      if (optionen.darfOffen && !vorgegeben.has(pos.lg.lerngruppe_id)) {
        this.offen.push(pos);
        this.offenW += pos.gewicht;
        wahl[i] = kandidaten.length;
        verteile(i + 1);
        this.offenW -= pos.gewicht;
        this.offen.pop();
      }
    };

    verteile(0);
    return !abbruch;
  }
}

const loesungsSchluessel = (m: Modell, l: Loesung) =>
  l.zuege
    .map((z) => `${z.pos.lg.lerngruppe_id}>${m.personen[z.nach]!.person_id}`)
    .sort()
    .join("|");

/** Zahl der Besetzungen, in denen sich zwei Möglichkeiten unterscheiden. */
function abstand(a: Loesung, b: Loesung): number {
  const map = new Map(a.zuege.map((z) => [z.pos.nr, z.nach]));
  let gleich = 0;
  for (const z of b.zuege) if (map.get(z.pos.nr) === z.nach) gleich++;
  return Math.max(a.zuege.length, b.zuege.length) - gleich;
}

function sucheGesamt(
  suche: Suche,
  posten: Posten[],
): { loesungen: Loesung[]; vollstaendigBis: number; abgebrochen: boolean } {
  const m = suche.m;
  const loesungen: Loesung[] = [];
  if (posten.length === 0) return { loesungen, vollstaendigBis: AUSFALL_MAX_ZUSATZWECHSEL, abgebrochen: false };
  const unvermeidbar = posten
    .filter((p) => suche.kandidatenFuer(p).length === 0)
    .reduce((a, p) => a + p.gewicht, 0);

  const beste = (zusatz: number, vorige: Loesung | null, bisher: Loesung[], grenze: number) => {
    // Ist alles abgedeckt, was abgedeckt werden kann, zählen als Alternative nur gleich gute Abdeckungen.
    const hoechstensOffen = bisher[0] && bisher[0].offenW <= unvermeidbar ? bisher[0].offenW : Infinity;
    let best: Loesung | null = null;
    const mindestAbstand = Math.min(2, posten.length);
    const vollstaendig = suche.laufe(
      posten,
      zusatz,
      grenze,
      { darfOffen: true, gleichwertigeZusammenfassen: true },
      (o, f, a) => {
        // Mehr Wechsel müssen sich in offenen oder fachfremden Stunden auszahlen.
        if (o > hoechstensOffen) return false;
        if (vorige && (o > vorige.offenW || (o === vorige.offenW && f >= vorige.fremdW))) return false;
        if (!best) return true;
        if (o !== best.offenW) return o < best.offenW;
        if (f !== best.fremdW) return f < best.fremdW;
        return a < best.abwW;
      },
      (l) => {
        if (l.zuege.length === 0) return;
        if (bisher.some((b) => abstand(b, l) < mindestAbstand)) return;
        best = l;
      },
    );
    return { best: best as Loesung | null, vollstaendig };
  };

  // 1. Durchgang: je Zahl zusätzlicher Wechsel die Möglichkeit mit den wenigsten offenen Stunden.
  const stufen: Array<{ zusatz: number; vorige: Loesung | null; liste: Loesung[] }> = [];
  let vorige: Loesung | null = null;
  let vollstaendigBis = -1;
  let luecke = false;
  let abgebrochen = false;
  for (let k = 0; k <= AUSFALL_MAX_ZUSATZWECHSEL; k++) {
    const anteil = Math.floor((suche.budget * 0.75 - suche.schritte) / 2);
    if (anteil <= 1000) {
      luecke = true;
      abgebrochen = true;
      break;
    }
    const { best, vollstaendig } = beste(k, vorige, [], anteil);
    if (best) {
      stufen.push({ zusatz: k, vorige, liste: [best] });
      vorige = best;
    }
    if (!vollstaendig) abgebrochen = true;
    if (vorige && vorige.offenW <= unvermeidbar && vorige.fremdW === 0) {
      // Alle Stufen < k waren vollständig, und weniger offene/fachfremde Stunden sind nicht möglich:
      // geringste offene Stunden und Mindestzahl zusätzlicher Wechsel sind nachgewiesen.
      if (!luecke) vollstaendigBis = AUSFALL_MAX_ZUSATZWECHSEL;
      break;
    }
    if (vollstaendig && !luecke) vollstaendigBis = k;
    if (!vollstaendig) luecke = true;
  }

  // 2. Durchgang: Alternativen, die sich in mindestens zwei Besetzungen unterscheiden.
  for (let runde = 1; runde < MAX_MOEGLICHKEITEN_JE_STUFE; runde++) {
    for (const st of stufen) {
      const anteil = Math.floor((suche.budget - suche.schritte) / 4);
      if (anteil <= 1000 || st.liste.length < runde) continue;
      const { best } = beste(st.zusatz, st.vorige, st.liste, anteil);
      if (best) st.liste.push(best);
    }
  }
  const gesehen = new Set<string>();
  for (const l of stufen.flatMap((s) => s.liste)) {
    const key = loesungsSchluessel(m, l);
    if (gesehen.has(key)) continue;
    gesehen.add(key);
    loesungen.push(l);
  }
  return { loesungen, vollstaendigBis, abgebrochen };
}

// ---------------------------------------------------------------------------
// Ausgabe
// ---------------------------------------------------------------------------

function saldoReihe(m: Modell, person: number, plus: number[] = []): number[] {
  const S = m.tage.length;
  return m.tage.map((_, s) => m.ist[person * S + s]! + (plus[s] ?? 0) - m.soll[person * S + s]!);
}

function zuMoeglichkeit(m: Modell, l: Loesung): AusfallMoeglichkeit {
  const S = m.tage.length;
  const fachById = new Map(m.abzug.faecher.map((f) => [f.fach_id, f]));
  const deltaJe = new Map<number, number[]>();
  const plus = (p: number, last: number[], v: number) => {
    const d = deltaJe.get(p) ?? new Array<number>(S).fill(0);
    last.forEach((x, s) => (d[s]! += v * x));
    deltaJe.set(p, d);
  };
  for (const z of l.zuege) {
    plus(z.nach, z.pos.last, 1);
    if (z.pos.halter !== m.ausfallNr) plus(z.pos.halter, z.pos.last, -1);
  }
  const wechsel = l.zuege.map((z): AusfallWechsel => ({
    lerngruppe_id: z.pos.lg.lerngruppe_id,
    fach_kuerzel: (z.pos.fach_id && fachById.get(z.pos.fach_id)?.kuerzel) || "?",
    bezeichnung: z.pos.lg.bezeichnung,
    klasse: klasseVon(z.pos.lg),
    stunden_ch: Math.max(...z.pos.last),
    von_person_id: m.personen[z.pos.halter]!.person_id,
    von_kuerzel: m.personen[z.pos.halter]!.kuerzel,
    nach_person_id: m.personen[z.nach]!.person_id,
    nach_kuerzel: m.personen[z.nach]!.kuerzel,
    rang: m.rang(z.nach, z.pos),
    stufe: z.stufe,
  }));
  return {
    schluessel: loesungsSchluessel(m, l),
    // Folgetäusche direkt hinter die Übernahme stellen, die sie auslöst.
    wechsel: ordneKetten(wechsel),
    offene_lerngruppen: l.offen.map((p) => p.lg.lerngruppe_id),
    offen_ch: Math.round(l.offenW / m.gesamtTage),
    fachfremd_ch: Math.round(l.fremdW / m.gesamtTage),
    zusatzwechsel: l.zusatz,
    saldo_abweichung_ch: Math.round(l.abwW / m.gesamtTage),
    beteiligte: [...deltaJe.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([p, d]) => ({
        person_id: m.personen[p]!.person_id,
        kuerzel: m.personen[p]!.kuerzel,
        saldo_vorher_ch: saldoReihe(m, p),
        saldo_nachher_ch: saldoReihe(m, p, d),
      })),
  };
}

function ordneKetten(wechsel: AusfallWechsel[]): AusfallWechsel[] {
  const out: AusfallWechsel[] = [];
  const offen = new Set(wechsel);
  const folge = (person: string, stufe: number) => {
    for (const w of wechsel) {
      if (offen.has(w) && w.stufe === stufe && w.von_person_id === person) {
        offen.delete(w);
        out.push(w);
        folge(w.nach_person_id, stufe + 1);
      }
    }
  };
  // Eine Person kann mehrere Lerngruppen übernehmen: ihre Abgaben folgen nach der letzten davon.
  const erste = wechsel
    .filter((w) => w.stufe === 1)
    .sort((a, b) => a.nach_kuerzel.localeCompare(b.nach_kuerzel, "de"));
  erste.forEach((w, i) => {
    offen.delete(w);
    out.push(w);
    if (erste[i + 1]?.nach_person_id !== w.nach_person_id) folge(w.nach_person_id, 2);
  });
  return [...out, ...offen];
}

/** Sortiert nach offengelegten sachlichen Kriterien; bei Gleichstand nach Kürzeln der Beteiligten. */
export function sortiereAusfallMoeglichkeiten(
  liste: AusfallMoeglichkeit[],
  nach: AusfallSortierung,
): AusfallMoeglichkeit[] {
  const kuerzel = (l: AusfallMoeglichkeit) => l.wechsel.map((w) => w.nach_kuerzel).join(" ");
  const kriterien: Record<AusfallSortierung, (l: AusfallMoeglichkeit) => number[]> = {
    offen: (l) => [l.offen_ch, l.fachfremd_ch, l.zusatzwechsel, l.saldo_abweichung_ch],
    wechsel: (l) => [l.zusatzwechsel, l.offen_ch, l.fachfremd_ch, l.saldo_abweichung_ch],
    saldo: (l) => [l.saldo_abweichung_ch, l.offen_ch, l.fachfremd_ch, l.zusatzwechsel],
  };
  const k = kriterien[nach];
  return [...liste].sort((a, b) => {
    const x = k(a);
    const y = k(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i]! - y[i]!;
    return kuerzel(a).localeCompare(kuerzel(b), "de") || a.schluessel.localeCompare(b.schluessel);
  });
}

function einbezogen(m: Modell, pos: Posten): boolean {
  return !m.gesperrt.has(pos.lg.lerngruppe_id) && !(m.params.abgewaehlt ?? []).includes(pos.lg.lerngruppe_id);
}

export function berechneAusfall(abzug: PlanAbzug, params: AusfallParams): AusfallErgebnis {
  const m = baueModell(abzug, params);
  const S = m.tage.length;
  const budget = Math.min(params.max_schritte ?? AUSFALL_MAX_SCHRITTE, AUSFALL_MAX_SCHRITTE);
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const kuerzelVon = (id: string) => m.personen[m.personNr.get(id) ?? -1]?.kuerzel ?? id;

  const rechnen = m.betroffen.filter((p) => einbezogen(m, p));
  const suche = new Suche(m, budget);
  const gesamt = sucheGesamt(suche, rechnen);

  // Je Lerngruppe einzeln: direkte Übernahme und Ketten. Vorgaben gelten nur für die Gesamtheit.
  const einzelParams: AusfallParams = { ...params, vorgaben: [] };
  const einzel = new Suche({ ...m, params: einzelParams }, budget);
  const lerngruppen = m.betroffen.map((pos): AusfallLerngruppe => {
    const lgId = pos.lg.lerngruppe_id;
    const fach = pos.fach_id ? fachById.get(pos.fach_id) : undefined;
    const direkt: AusfallKandidat[] = [];
    const ausgeschlossen: AusfallAusschluss[] = [];
    const istEinbezogen = einbezogen(m, pos);
    if (!m.gesperrt.has(lgId)) {
      for (let p = 0; p < m.personen.length; p++) {
        const rang = m.rang(p, pos);
        if (p === m.ausfallNr || (!istQualifiziert(rang) && !params.fachfremd)) continue;
        const wer = { person_id: m.personen[p]!.person_id, kuerzel: m.personen[p]!.kuerzel };
        const grund = ausschlussGrund(m, p, pos);
        if (grund) {
          if (istQualifiziert(rang)) ausgeschlossen.push({ ...wer, grund });
          continue;
        }
        let ueber = 0;
        for (let s = 0; s < S; s++) {
          if (pos.last[s]! === 0) continue;
          ueber = Math.max(ueber, m.ist[p * S + s]! + pos.last[s]! - m.max[p * S + s]!);
        }
        if (ueber > 0) {
          if (istQualifiziert(rang)) {
            ausgeschlossen.push({ ...wer, grund: `ohne Abgabe ${std(ueber)} Std. über der Obergrenze` });
          }
          continue;
        }
        direkt.push({
          ...wer,
          name: m.personen[p]!.name,
          rang,
          kennt_klasse: m.klassenJePerson[p]!.has(klasseVon(pos.lg)),
          saldo_vorher_ch: saldoReihe(m, p),
          saldo_nachher_ch: saldoReihe(m, p, pos.last),
        });
      }
    }
    // Ketten: erst mit einem, und nur wenn es keine gibt, mit zwei zusätzlichen Wechseln.
    const ketten: AusfallMoeglichkeit[] = [];
    let kettenVollstaendig = true;
    if (!m.gesperrt.has(lgId)) {
      const gesehen = new Set<string>();
      for (const k of [1, 2]) {
        if (ketten.length > 0) break;
        const fertig = einzel.laufe([pos], k, 60_000, { darfOffen: false, gleichwertigeZusammenfassen: false }, () => true, (l) => {
          if (l.zusatz !== k) return;
          const key = loesungsSchluessel(m, l);
          if (gesehen.has(key)) return;
          gesehen.add(key);
          ketten.push(zuMoeglichkeit(m, l));
          return ketten.length >= MAX_KETTEN_JE_LERNGRUPPE;
        });
        kettenVollstaendig = fertig && ketten.length < MAX_KETTEN_JE_LERNGRUPPE;
      }
    }
    const vorschlag = abzug.zuteilungen.find(
      (z) =>
        z.lerngruppe_id === lgId &&
        z.ebene === EBENE_VORSCHLAG &&
        !z.doppelbesetzung &&
        z.person_id !== params.person_id &&
        z.gilt_ab <= pos.gilt_bis &&
        z.gilt_bis >= pos.gilt_ab,
    );
    return {
      lerngruppe_id: lgId,
      fach_kuerzel: fach?.kuerzel ?? "?",
      fach_bezeichnung: fach?.bezeichnung ?? "",
      bezeichnung: pos.lg.bezeichnung,
      klasse: klasseVon(pos.lg),
      stunden_ch: Math.max(...pos.last),
      gilt_ab: pos.gilt_ab,
      gilt_bis: pos.gilt_bis,
      vorbelegt: abzug.zuteilungen.some(
        (z) =>
          z.lerngruppe_id === lgId &&
          z.ebene === EBENE_VORBELEGUNG &&
          !z.doppelbesetzung &&
          z.person_id === params.person_id &&
          pos.teile.some((t) => z.gilt_ab <= t.gilt_bis && z.gilt_bis >= t.gilt_ab),
      ),
      vorschlag_kuerzel: vorschlag ? kuerzelVon(vorschlag.person_id) : null,
      gesperrt_grund: m.gesperrt.get(lgId) ?? null,
      einbezogen: istEinbezogen,
      vorgabe_person_id: istEinbezogen
        ? ((params.vorgaben ?? []).find((v) => v.lerngruppe_id === lgId)?.person_id ?? null)
        : null,
      direkt,
      ketten: sortiereAusfallMoeglichkeiten(ketten, "saldo"),
      ketten_vollstaendig: kettenVollstaendig,
      ausgeschlossen,
    };
  });

  // Aufgaben außerhalb des Unterrichts direkt aus den Einsätzen im Überschneidungszeitraum (ohne Wünsche).
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const planById = new Map(m.plaene.map((p) => [p.plan_id, p]));
  const relevantePlanIds = new Set(m.abschnitte.map((a) => a.plan_id));
  const schnitt = (a1: string, b1: string, a2: string, b2: string): [string, string] | null => {
    const ab = a1 > a2 ? a1 : a2;
    const bis = b1 < b2 ? b1 : b2;
    return ab <= bis ? [ab, bis] : null;
  };
  const aufgaben = new Map<
    string,
    {
      bezeichnung: string;
      detail: string;
      rollen: Set<string>;
      anrechnungJePlan: Map<string, number>;
      weitere: Set<string>;
    }
  >();
  for (const e of abzug.einsaetze) {
    if (e.person_id !== params.person_id || !relevantePlanIds.has(e.plan_id)) continue;
    const aufg = aufgabeById.get(e.aufgabe_id);
    if (aufg?.aktiv === false || aufg?.art === "Unterricht") continue;
    const plan = planById.get(e.plan_id)!;
    const planAusfall = schnitt(plan.gilt_ab, plan.gilt_bis, params.gilt_ab, params.gilt_bis);
    if (!planAusfall) continue;
    const ueberlappung = schnitt(
      e.beginnt_am || plan.gilt_ab,
      e.endet_am || plan.gilt_bis,
      planAusfall[0],
      planAusfall[1],
    );
    if (!ueberlappung) continue;

    const detail = (e.detail ?? "").trim();
    const key = `${e.aufgabe_id}|${detail}`;
    const eintrag = aufgaben.get(key) ?? {
      bezeichnung: aufg?.bezeichnung ?? e.aufgabe_id,
      detail,
      rollen: new Set<string>(),
      anrechnungJePlan: new Map<string, number>(),
      weitere: new Set<string>(),
    };
    eintrag.rollen.add(e.rolle);
    eintrag.anrechnungJePlan.set(
      e.plan_id,
      (eintrag.anrechnungJePlan.get(e.plan_id) ?? 0) + e.anrechnungsstunden_ch,
    );
    for (const x of abzug.einsaetze) {
      if (
        x.plan_id !== e.plan_id ||
        x.aufgabe_id !== e.aufgabe_id ||
        x.person_id === params.person_id ||
        (x.detail ?? "").trim() !== detail
      ) {
        continue;
      }
      if (schnitt(x.beginnt_am || plan.gilt_ab, x.endet_am || plan.gilt_bis, ueberlappung[0], ueberlappung[1])) {
        eintrag.weitere.add(kuerzelVon(x.person_id));
      }
    }
    aufgaben.set(key, eintrag);
  }

  const hinweise: string[] = [];
  const nichtBesetzt = m.plaene.map((p) => {
    if (p.art !== "Planung") return 0;
    const besetzt = new Set(
      ermittleWirksameZuteilungen(abzug, p.plan_id)
        .filter((w) => !w.zuteilung.doppelbesetzung)
        .map((w) => w.lerngruppe.lerngruppe_id),
    );
    return abzug.lerngruppen.filter(
      (l) =>
        m.plaene.some((x) => x.plan_id === l.plan_id) &&
        giltLerngruppeImPlan(l, p) &&
        l.wochenstunden_ch > 0 &&
        l.kooperation !== "Kurs an Partnerschule" &&
        !besetzt.has(l.lerngruppe_id),
    ).length;
  });
  const unbesetzt = Math.max(...nichtBesetzt);
  if (unbesetzt > 0) {
    hinweise.push(
      `In dieser Planung sind noch ${unbesetzt} Lerngruppen unbesetzt. Freie Stunden erscheinen deshalb größer, als sie am Ende sein werden.`,
    );
  }
  for (const d of m.doppelbesetzungen) {
    if (m.gesperrt.has(d.lg.lerngruppe_id)) {
      hinweise.push(
        `Doppelbesetzung in ${klasseVon(d.lg)} (${d.lg.bezeichnung}) bleibt unverändert, weil das Fach als „entschieden“ festgeschrieben ist.`,
      );
    } else {
      hinweise.push(`Doppelbesetzung in ${klasseVon(d.lg)} (${d.lg.bezeichnung}) entfällt und wird nicht ersetzt.`);
    }
  }
  if (
    m.abschnitte.some((a) => {
      const p = planById.get(a.plan_id)!;
      return a.gilt_ab !== p.gilt_ab || a.gilt_bis !== p.gilt_bis;
    })
  ) {
    hinweise.push(
      "Der Zeitraum beginnt, endet oder wechselt mitten im Halbjahr. UV und Varianten werten zum Halbjahresbeginn (oder zur frühesten verbleibenden Zuteilung im Halbjahr) aus; unterjährige Wechsel und zeitweise offene Lerngruppen sind dort nur über ihre Zeiträume zu sehen.",
    );
  }

  const moeglichkeiten = gesamt.loesungen.map((l) => zuMoeglichkeit(m, l));
  const reihe = (nach: AusfallSortierung) =>
    sortiereAusfallMoeglichkeiten(moeglichkeiten, nach).map((l) => l.schluessel);
  const partner = m.plan.partner_plan_id
    ? abzug.planstaende.find((p) => p.plan_id === m.plan.partner_plan_id)
    : undefined;
  return {
    plan_id: m.plan.plan_id,
    halbjahr: m.plan.halbjahr,
    plan_art: m.plan.art,
    plan_version: m.plan.version ?? 1,
    variante_moeglich: m.plan.art === "Planung" && (!partner || partner.art === "Planung"),
    person: {
      person_id: params.person_id,
      kuerzel: m.personen[m.ausfallNr]!.kuerzel,
      name: m.personen[m.ausfallNr]!.name,
      vorname: m.personen[m.ausfallNr]!.vorname,
    },
    gilt_ab: params.gilt_ab,
    gilt_bis: params.gilt_bis,
    abschnitte: m.abschnitte,
    obergrenze: params.obergrenze ?? "toleranz",
    obergrenze_ch: m.grenze,
    toleranz_ch: m.toleranz,
    lerngruppen,
    aufgaben: [...aufgaben.values()]
      .map(
        (a): AusfallAufgabeHinweis => ({
          bezeichnung: a.bezeichnung,
          detail: a.detail,
          rolle: [...a.rollen].join(", "),
          anrechnung_ch: Math.max(0, ...a.anrechnungJePlan.values()),
          weitere_traeger: [...a.weitere].sort((x, y) => x.localeCompare(y, "de")),
        }),
      )
      .sort(
        (a, b) =>
          a.bezeichnung.localeCompare(b.bezeichnung, "de") ||
          a.detail.localeCompare(b.detail, "de", { numeric: true }) ||
          a.rolle.localeCompare(b.rolle, "de"),
      ),
    hinweise,
    betroffen_ch: Math.round(rechnen.reduce((a, p) => a + p.gewicht, 0) / m.gesamtTage),
    moeglichkeiten: sortiereAusfallMoeglichkeiten(moeglichkeiten, "offen"),
    reihenfolge: { offen: reihe("offen"), wechsel: reihe("wechsel"), saldo: reihe("saldo") },
    suche: {
      schritte: suche.schritte + einzel.schritte,
      vollstaendig_bis: gesamt.vollstaendigBis,
      max_zusatzwechsel: AUSFALL_MAX_ZUSATZWECHSEL,
      abgebrochen: gesamt.abgebrochen,
    },
  };
}

// ---------------------------------------------------------------------------
// Folgen einer ausgewählten Möglichkeit
// ---------------------------------------------------------------------------

/** Eine Änderung für `erstelleDeltaVarianteMitAenderungen`. */
export interface AusfallAenderung {
  aktion: "set" | "delete";
  lerngruppe_id: string;
  person_id: string;
  ersetzt_person_id: string;
  gilt_ab: string;
  gilt_bis: string;
  wochenstunden_ch: Centihours;
  deputat_stunden_ch: Centihours;
  doppelbesetzung?: boolean;
  begruendung: string;
}

export interface AusfallFolgenPerson {
  person_id: string;
  kuerzel: string;
  name: string;
  faellt_aus: boolean;
  /** Je Zeitabschnitt aus `abschnitte`. */
  saldo_vorher_ch: Centihours[];
  saldo_nachher_ch: Centihours[];
}

export interface AusfallFolgenHalbjahr {
  plan_id: string;
  halbjahr: string;
  /** Saldo je beteiligter Person: UV-Stand zum Halbjahresbeginn und tagesgewichteter Halbjahresdurchschnitt. */
  uv_salden: Array<{
    person_id: string;
    kuerzel: string;
    vorher_ch: Centihours;
    nachher_ch: Centihours;
    /** Tagesgewichteter Durchschnitt über alle Tage des Halbjahrs (vorher / nachher). */
    durchschnitt_vorher_ch: Centihours;
    durchschnitt_ch: Centihours;
  }>;
  /** Der Ausfall umfasst das ganze Halbjahr, UV-Saldo und Saldo im Zeitraum sind also dasselbe. */
  ganzes_halbjahr: boolean;
  neue_konflikte: UvKonfliktErweitert[];
  geloeste_konflikte: UvKonfliktErweitert[];
}

export interface AusfallEntfallendeDoppelbesetzung {
  lerngruppe_id: string;
  fach_kuerzel: string;
  klasse: string;
  bezeichnung: string;
  stunden_ch: Centihours;
  gilt_ab: string;
  gilt_bis: string;
}

export interface AusfallFolgen {
  moeglichkeit: AusfallMoeglichkeit;
  abschnitte: Array<{ gilt_ab: string; gilt_bis: string; halbjahr: string }>;
  personen: AusfallFolgenPerson[];
  klassen: string[];
  offene: Array<{ lerngruppe_id: string; fach_kuerzel: string; klasse: string; bezeichnung: string; stunden_ch: Centihours }>;
  entfallende_doppelbesetzungen: AusfallEntfallendeDoppelbesetzung[];
  halbjahre: AusfallFolgenHalbjahr[];
  aenderungen: AusfallAenderung[];
}

/**
 * Tagesgewichteter Halbjahresdurchschnitt des Saldos über alle Kapazitäts- und Zuteilungs-Zeitscheiben
 * des gesamten Halbjahrs (`plan.gilt_ab..plan.gilt_bis`), vor und nach den Ausfall-Änderungen.
 */
function berechneHalbjahresDurchschnitte(
  abzug: PlanAbzug,
  plan: PlanstandRec,
  nachher: ZuteilungRec[],
  personIds: string[],
): Map<string, { vorher_ch: Centihours; nachher_ch: Centihours }> {
  const ergebnis = new Map<string, { vorher_ch: Centihours; nachher_ch: Centihours }>();
  if (personIds.length === 0) return ergebnis;

  const personSet = new Set(personIds);
  const partner = plan.partner_plan_id
    ? (abzug.planstaende.find((p) => p.plan_id === plan.partner_plan_id) ?? null)
    : null;
  const koppelMitPartner = partner !== null && plan.art === "Planung" && partner.art === "Planung";
  const relevanteLgIds = new Set(
    abzug.lerngruppen
      .filter(
        (l) =>
          (l.plan_id === plan.plan_id || (koppelMitPartner && l.plan_id === partner!.plan_id)) &&
          giltLerngruppeImPlan(l, plan),
      )
      .map((l) => l.lerngruppe_id),
  );

  const imHalbjahr = (t: { gilt_ab: string; gilt_bis: string }) =>
    t.gilt_ab <= plan.gilt_bis && t.gilt_bis >= plan.gilt_ab;
  const alleZ = [...abzug.zuteilungen, ...nachher].filter(
    (z) => relevanteLgIds.has(z.lerngruppe_id) && imHalbjahr(z),
  );
  const beruehrteLgs = new Set(alleZ.filter((z) => personSet.has(z.person_id)).map((z) => z.lerngruppe_id));

  const schnitte = new Set<string>([plan.gilt_ab]);
  const merkeSchnitt = (t: { gilt_ab: string; gilt_bis: string }) => {
    if (t.gilt_ab > plan.gilt_ab && t.gilt_ab <= plan.gilt_bis) schnitte.add(t.gilt_ab);
    if (t.gilt_bis >= plan.gilt_ab && t.gilt_bis < plan.gilt_bis) schnitte.add(addDaysIso(t.gilt_bis, 1));
  };
  for (const k of abzug.kapazitaeten) {
    if (k.plan_id === plan.plan_id && personSet.has(k.person_id)) merkeSchnitt(k);
  }
  for (const z of alleZ) {
    if (beruehrteLgs.has(z.lerngruppe_id)) merkeSchnitt(z);
  }

  const punkte = [...schnitte].sort();
  const halbjahrTage = tageInklusiv(plan.gilt_ab, plan.gilt_bis);
  const sumVorher = new Map<string, number>(personIds.map((id) => [id, 0]));
  const sumNachher = new Map<string, number>(personIds.map((id) => [id, 0]));

  // Nur die von den Beteiligten berührten Lerngruppen/Kapazitäten/Einsätze auswerten (ergebnisgleich, aber ohne Volllauf).
  const lerngruppenKlein = abzug.lerngruppen.filter((l) => beruehrteLgs.has(l.lerngruppe_id));
  const zVorherKlein = abzug.zuteilungen.filter((z) => beruehrteLgs.has(z.lerngruppe_id) && imHalbjahr(z));
  const zNachherKlein = nachher.filter((z) => beruehrteLgs.has(z.lerngruppe_id) && imHalbjahr(z));
  const kapKlein = abzug.kapazitaeten.filter((k) => k.plan_id === plan.plan_id && personSet.has(k.person_id));
  const einsaetzeKlein = abzug.einsaetze.filter((e) => e.plan_id === plan.plan_id && personSet.has(e.person_id));
  const abzugKlein: PlanAbzug = {
    ...abzug,
    lerngruppen: lerngruppenKlein,
    zuteilungen: zVorherKlein,
    einsaetze: einsaetzeKlein,
  };

  for (let i = 0; i < punkte.length; i++) {
    const start = punkte[i]!;
    const ende = i + 1 < punkte.length ? addDaysIso(punkte[i + 1]!, -1) : plan.gilt_bis;
    const tage = tageInklusiv(start, ende);

    const kapImAbschnitt = kapKlein.filter((k) => k.gilt_ab <= start && k.gilt_bis >= start);
    const sollMap = berechneUnterrichtssollMap({ ...abzugKlein, kapazitaeten: kapImAbschnitt }, plan.plan_id);
    const abzugImAbschnitt: PlanAbzug = {
      ...abzugKlein,
      planstaende: abzug.planstaende.map((p) =>
        p.plan_id === plan.plan_id ? { ...p, gilt_ab: start, gilt_bis: ende } : p,
      ),
    };

    const istVorher = new Map<string, number>();
    for (const w of ermittleWirksameZuteilungen(abzugImAbschnitt, plan.plan_id)) {
      if (personSet.has(w.zuteilung.person_id)) {
        istVorher.set(
          w.zuteilung.person_id,
          (istVorher.get(w.zuteilung.person_id) ?? 0) + w.zuteilung.deputat_stunden_ch,
        );
      }
    }
    const istNachher = new Map<string, number>();
    for (const w of ermittleWirksameZuteilungen(abzugImAbschnitt, plan.plan_id, zNachherKlein)) {
      if (personSet.has(w.zuteilung.person_id)) {
        istNachher.set(
          w.zuteilung.person_id,
          (istNachher.get(w.zuteilung.person_id) ?? 0) + w.zuteilung.deputat_stunden_ch,
        );
      }
    }

    for (const pid of personIds) {
      const soll = sollMap.get(pid)?.soll_ch ?? 0;
      sumVorher.set(pid, sumVorher.get(pid)! + ((istVorher.get(pid) ?? 0) - soll) * tage);
      sumNachher.set(pid, sumNachher.get(pid)! + ((istNachher.get(pid) ?? 0) - soll) * tage);
    }
  }

  for (const pid of personIds) {
    ergebnis.set(pid, {
      vorher_ch: Math.round(sumVorher.get(pid)! / halbjahrTage) || 0,
      nachher_ch: Math.round(sumNachher.get(pid)! / halbjahrTage) || 0,
    });
  }
  return ergebnis;
}

/**
 * Prüft eine Auswahl vollständig gegen den aktuellen Bestand (gleiche Regeln wie die Suche) und liefert die
 * Folgen. Die Zahlen „nachher“ entstehen über `wendeDeltaVarianteAn`, also auf demselben Weg wie
 * Variantenvergleich und Übernahme.
 */
export function berechneAusfallFolgen(
  abzug: PlanAbzug,
  params: AusfallParams,
  auswahl: AusfallWechselEingabe[],
): AusfallFolgen {
  const m = baueModell(abzug, { ...params, abgewaehlt: params.abgewaehlt ?? [], vorgaben: [] });
  const S = m.tage.length;
  const nichtMoeglich = (text: string) => new Fachfehler(`${text} Bitte neu rechnen.`, 409, "AUSFALL_NICHT_MOEGLICH");
  if (auswahl.length === 0) throw new Fachfehler("Es ist kein Wechsel ausgewählt.", 400);

  const postenJeLg = new Map<string, Posten>();
  for (const liste of m.abgebbar) for (const p of liste) postenJeLg.set(p.lg.lerngruppe_id, p);
  const rechnen = m.betroffen.filter((p) => einbezogen(m, p));
  for (const p of rechnen) postenJeLg.set(p.lg.lerngruppe_id, p);

  const roh = auswahl.map((a) => {
    const pos = postenJeLg.get(a.lerngruppe_id);
    const nach = m.personNr.get(a.person_id);
    if (!pos) throw nichtMoeglich("Eine Lerngruppe steht für den Tausch nicht (mehr) zur Verfügung.");
    if (nach === undefined) throw nichtMoeglich("Eine Person wurde nicht gefunden.");
    const grund = ausschlussGrund(m, nach, pos);
    if (grund) throw nichtMoeglich(`${m.personen[nach]!.kuerzel} kann ${pos.lg.bezeichnung} nicht übernehmen: ${grund}.`);
    if (!qualifikationReicht(m, nach, pos)) {
      throw nichtMoeglich(`${m.personen[nach]!.kuerzel} ist für ${pos.lg.bezeichnung} nicht qualifiziert.`);
    }
    return { pos, nach };
  });
  if (new Set(roh.map((r) => r.pos.nr)).size !== roh.length) throw new Fachfehler("Lerngruppe doppelt ausgewählt.", 400);

  // Stufe der Kette: 1 bei der ausfallenden Person, sonst eine mehr als bei der abgebenden Person.
  const stufeJePerson = new Map<number, number>([[m.ausfallNr, 0]]);
  for (let runde = 1; runde <= AUSFALL_MAX_STUFE; runde++) {
    for (const r of roh) {
      if (stufeJePerson.get(r.pos.halter) === runde - 1 && !stufeJePerson.has(r.nach)) stufeJePerson.set(r.nach, runde);
    }
  }
  const zuege = roh.map((r): Zug => {
    const vorige = stufeJePerson.get(r.pos.halter);
    if (vorige === undefined) throw nichtMoeglich("Ein Folgetausch gehört zu keiner Übernahme.");
    if (vorige >= AUSFALL_MAX_STUFE) throw nichtMoeglich(`Eine Kette hat höchstens ${AUSFALL_MAX_STUFE} Schritte.`);
    return { ...r, stufe: vorige + 1 };
  });
  const zusatz = zuege.filter((z) => z.pos.halter !== m.ausfallNr).length;
  if (zusatz > AUSFALL_MAX_ZUSATZWECHSEL) {
    throw nichtMoeglich(`Es sind höchstens ${AUSFALL_MAX_ZUSATZWECHSEL} zusätzliche Wechsel möglich.`);
  }

  zuege.forEach((z, i) => {
    if (zuege.some((x, j) => j < i && x.nach === z.nach && gleichzeitig(x.pos, z.pos))) {
      throw nichtMoeglich(`${m.personen[z.nach]!.kuerzel} hätte zwei Lerngruppen gleichzeitig in Schiene ${z.pos.schiene}.`);
    }
  });

  const last = [...m.ist];
  for (const z of zuege) {
    for (let s = 0; s < S; s++) {
      last[z.nach * S + s]! += z.pos.last[s]!;
      last[z.pos.halter * S + s]! -= z.pos.last[s]!;
    }
  }
  for (const z of zuege) {
    for (let s = 0; s < S; s++) {
      const i = z.nach * S + s;
      if (last[i]! > effektiveMax(m, i)) {
        throw nichtMoeglich(`${m.personen[z.nach]!.kuerzel} läge über der Obergrenze.`);
      }
    }
    const abgabe = abgabeFehler(m, last, z.pos);
    const von = m.personen[z.pos.halter]!.kuerzel;
    if (abgabe === "unter") throw nichtMoeglich(`${von} läge unter der Toleranz.`);
    if (abgabe === "unnoetig") throw nichtMoeglich(`Die Abgabe von ${z.pos.lg.bezeichnung} durch ${von} ist nicht nötig.`);
  }
  if (hatUnnoetigeFolgeTeilmenge(m, zuege, last) || !istKausalAusfuehrbar(m, zuege)) {
    throw nichtMoeglich("Ein oder mehrere Folgetausche sind nicht nötig.");
  }

  const vergeben = new Set(zuege.map((z) => z.pos.nr));
  const offen = rechnen.filter((p) => !vergeben.has(p.nr));
  let abwW = 0;
  for (const p of new Set(zuege.flatMap((z) => [z.nach, z.pos.halter]))) {
    if (p === m.ausfallNr) continue;
    for (let s = 0; s < S; s++) {
      const i = p * S + s;
      abwW += m.tage[s]! * (Math.abs(last[i]! - m.soll[i]!) - Math.abs(m.ist[i]! - m.soll[i]!));
    }
  }
  const moeglichkeit = zuMoeglichkeit(m, {
    zuege,
    offen,
    offenW: offen.reduce((a, p) => a + p.gewicht, 0),
    fremdW: zuege.reduce((a, z) => a + (istQualifiziert(m.rang(z.nach, z.pos)) ? 0 : z.pos.gewicht), 0),
    abwW,
    zusatz,
  });

  const ausfall = m.personen[m.ausfallNr]!;
  const aenderungen: AusfallAenderung[] = [];
  const fuege = (
    teile: Teilstueck[],
    lgId: string,
    aktion: "set" | "delete",
    person: string,
    ersetzt: string,
    doppelbesetzung: boolean,
    text: string,
  ) => {
    for (const t of teile) {
      aenderungen.push({
        aktion,
        lerngruppe_id: lgId,
        person_id: person,
        ersetzt_person_id: ersetzt,
        ...t,
        doppelbesetzung,
        begruendung: text,
      });
    }
  };
  const entferneVerdeckte = (
    lgId: string,
    aktivJeAbschnitt: boolean[],
    doppelbesetzung: boolean,
    wirksamJeAbschnitt: Array<Set<number>> | undefined,
  ) => {
    // Nur die im jeweiligen Abschnitt tatsächlich wirksame Besetzung derselben Art bleibt ausgenommen.
    const teileJePerson = new Map<string, Teilstueck[]>();
    m.abschnitte.forEach((a, s) => {
      if (!aktivJeAbschnitt[s]) return;
      const wirksam = wirksamJeAbschnitt?.[s];
      const gesehen = new Set<string>();
      for (const z of abzug.zuteilungen) {
        if (
          z.lerngruppe_id !== lgId ||
          z.doppelbesetzung !== doppelbesetzung ||
          z.gilt_ab > a.gilt_bis ||
          z.gilt_bis < a.gilt_ab ||
          gesehen.has(z.person_id)
        ) {
          continue;
        }
        const nr = m.personNr.get(z.person_id) ?? -1;
        if (wirksam?.has(nr)) continue;
        gesehen.add(z.person_id);
        const liste = teileJePerson.get(z.person_id) ?? [];
        const vor = liste[liste.length - 1];
        if (
          vor &&
          addDaysIso(vor.gilt_bis, 1) === a.gilt_ab &&
          vor.wochenstunden_ch === z.wochenstunden_ch &&
          vor.deputat_stunden_ch === z.deputat_stunden_ch
        ) {
          vor.gilt_bis = a.gilt_bis;
        } else {
          liste.push({
            gilt_ab: a.gilt_ab,
            gilt_bis: a.gilt_bis,
            wochenstunden_ch: z.wochenstunden_ch,
            deputat_stunden_ch: z.deputat_stunden_ch,
          });
        }
        teileJePerson.set(z.person_id, liste);
      }
    });
    for (const pid of [...teileJePerson.keys()].sort()) {
      fuege(
        teileJePerson.get(pid)!,
        lgId,
        "delete",
        pid,
        pid,
        doppelbesetzung,
        "Vorschlag rückt nicht ungeprüft nach",
      );
    }
  };
  for (const z of zuege) {
    fuege(
      z.pos.teile,
      z.pos.lg.lerngruppe_id,
      "set",
      m.personen[z.nach]!.person_id,
      m.personen[z.pos.halter]!.person_id,
      false,
      z.stufe === 1 ? `Ausfall ${ausfall.kuerzel}` : `Folgetausch zum Ausfall ${ausfall.kuerzel}`,
    );
  }
  for (const pos of offen) {
    fuege(
      pos.teile,
      pos.lg.lerngruppe_id,
      "delete",
      ausfall.person_id,
      ausfall.person_id,
      false,
      `Ausfall ${ausfall.kuerzel}: bleibt offen`,
    );
    // Überlagerte Vorschläge anderer Personen würden sonst nachrücken, ohne dass sie geprüft wurden.
    entferneVerdeckte(
      pos.lg.lerngruppe_id,
      pos.last.map((l) => l > 0),
      false,
      m.hauptInLerngruppe.get(pos.lg.lerngruppe_id),
    );
  }
  const entfallendeDoppel = m.doppelbesetzungen.filter((d) => !m.gesperrt.has(d.lg.lerngruppe_id));
  for (const d of entfallendeDoppel) {
    fuege(
      d.teile,
      d.lg.lerngruppe_id,
      "delete",
      ausfall.person_id,
      ausfall.person_id,
      true,
      `Ausfall ${ausfall.kuerzel}: Doppelbesetzung entfällt`,
    );
    entferneVerdeckte(
      d.lg.lerngruppe_id,
      m.abschnitte.map((a) => d.teile.some((t) => t.gilt_ab <= a.gilt_ab && t.gilt_bis >= a.gilt_bis)),
      true,
      m.doppelInLerngruppe.get(d.lg.lerngruppe_id),
    );
  }

  const nachher = wendeAusfallAenderungenAn(abzug, aenderungen);
  const abschnittJePlan = new Map<string, AusfallAbschnitt[]>();
  for (const a of m.abschnitte) abschnittJePlan.set(a.plan_id, [...(abschnittJePlan.get(a.plan_id) ?? []), a]);
  const beteiligt = [m.ausfallNr, ...moeglichkeit.beteiligte.map((b) => m.personNr.get(b.person_id)!)];
  // Offene Lerngruppen und entfallende Doppelbesetzungen verlassen die ausfallende Person ebenfalls.
  for (const pos of offen) pos.last.forEach((l, s) => (last[m.ausfallNr * S + s]! -= l));
  for (const d of entfallendeDoppel) d.last.forEach((l, s) => (last[m.ausfallNr * S + s]! -= l));

  const sig = (k: UvKonfliktErweitert) => `${k.stufe}|${k.konflikt_key}|${k.text}`;
  const beteiligteIds = beteiligt.map((p) => m.personen[p]!.person_id);
  const halbjahre = [...abschnittJePlan.entries()].map(([planId, teile]): AusfallFolgenHalbjahr => {
    const plan = m.plaene.find((p) => p.plan_id === planId)!;
    const v = berechneErweiterteUvKonflikte(abzug, planId);
    const n = berechneErweiterteUvKonflikte(abzug, planId, { zuteilungenOverride: nachher });
    const vSet = new Set(v.konflikte.map(sig));
    const nSet = new Set(n.konflikte.map(sig));
    const durchschnitte = berechneHalbjahresDurchschnitte(abzug, plan, nachher, beteiligteIds);
    return {
      plan_id: planId,
      halbjahr: plan.halbjahr,
      ganzes_halbjahr:
        teile[0]!.gilt_ab === plan.gilt_ab && teile[teile.length - 1]!.gilt_bis === plan.gilt_bis,
      uv_salden: beteiligt.map((p) => {
        const id = m.personen[p]!.person_id;
        const d = durchschnitte.get(id)!;
        return {
          person_id: id,
          kuerzel: m.personen[p]!.kuerzel,
          vorher_ch: v.saldenAktiv.get(id)?.saldo_ch ?? 0,
          nachher_ch: n.saldenAktiv.get(id)?.saldo_ch ?? 0,
          durchschnitt_vorher_ch: d.vorher_ch,
          durchschnitt_ch: d.nachher_ch,
        };
      }),
      neue_konflikte: n.konflikte.filter((k) => !vSet.has(sig(k))),
      geloeste_konflikte: v.konflikte.filter((k) => !nSet.has(sig(k))),
    };
  });

  // Aneinandergrenzende Zeitabschnitte zusammenfassen, solange sich für die Beteiligten nichts ändert.
  const spalten: Array<{ s: number; gilt_ab: string; gilt_bis: string; halbjahr: string }> = [];
  const gleich = (a: number, b: number) =>
    beteiligt.every(
      (p) =>
        m.ist[p * S + a] === m.ist[p * S + b] &&
        last[p * S + a] === last[p * S + b] &&
        m.soll[p * S + a] === m.soll[p * S + b],
    );
  m.abschnitte.forEach((a, s) => {
    const vor = spalten[spalten.length - 1];
    if (vor && vor.halbjahr === a.halbjahr && gleich(vor.s, s)) vor.gilt_bis = a.gilt_bis;
    else spalten.push({ s, gilt_ab: a.gilt_ab, gilt_bis: a.gilt_bis, halbjahr: a.halbjahr });
  });

  return {
    moeglichkeit,
    abschnitte: spalten.map(({ s: _s, ...rest }) => rest),
    personen: beteiligt.map((p) => ({
      person_id: m.personen[p]!.person_id,
      kuerzel: m.personen[p]!.kuerzel,
      name: `${m.personen[p]!.name}${m.personen[p]!.vorname ? `, ${m.personen[p]!.vorname}` : ""}`,
      faellt_aus: p === m.ausfallNr,
      saldo_vorher_ch: spalten.map(({ s }) => m.ist[p * S + s]! - m.soll[p * S + s]!),
      saldo_nachher_ch: spalten.map(({ s }) => last[p * S + s]! - m.soll[p * S + s]!),
    })),
    klassen: [
      ...new Set(
        [...zuege.map((z) => z.pos.lg), ...offen.map((p) => p.lg), ...entfallendeDoppel.map((d) => d.lg)].map(klasseVon),
      ),
    ].sort((a, b) => a.localeCompare(b, "de", { numeric: true })),
    offene: offen.map((p) => ({
      lerngruppe_id: p.lg.lerngruppe_id,
      fach_kuerzel: abzug.faecher.find((f) => f.fach_id === p.fach_id)?.kuerzel ?? "?",
      klasse: klasseVon(p.lg),
      bezeichnung: p.lg.bezeichnung,
      stunden_ch: Math.max(...p.last),
    })),
    entfallende_doppelbesetzungen: entfallendeDoppel.flatMap((d) =>
      d.teile.map((t) => ({
        lerngruppe_id: d.lg.lerngruppe_id,
        fach_kuerzel: abzug.faecher.find((f) => f.fach_id === d.fach_id)?.kuerzel ?? "?",
        klasse: klasseVon(d.lg),
        bezeichnung: d.lg.bezeichnung,
        stunden_ch: t.deputat_stunden_ch,
        gilt_ab: t.gilt_ab,
        gilt_bis: t.gilt_bis,
      })),
    ),
    halbjahre,
    aenderungen,
  };
}

/** Wendet Änderungen rechnerisch an, ohne eine Variante zu speichern (dieselbe Funktion wie Vergleich und Übernahme). */
export function wendeAusfallAenderungenAn(abzug: PlanAbzug, aenderungen: AusfallAenderung[]): ZuteilungRec[] {
  const probe = "__ausfall__";
  return wendeDeltaVarianteAn(
    {
      ...abzug,
      variante_aenderungen: aenderungen.map((a, i) => ({
        aenderung_id: String(i).padStart(6, "0"),
        variante_plan_id: probe,
        ziel_tabelle: "zuteilung",
        ziel_id: a.lerngruppe_id,
        aktion: a.aktion,
        payload_json: JSON.stringify(
          a.aktion === "set"
            ? { ...a, ebene: EBENE_ENTSCHEIDUNG, doppelbesetzung: Boolean(a.doppelbesetzung) }
            : { ...a, doppelbesetzung: Boolean(a.doppelbesetzung) },
        ),
      })),
    },
    probe,
  );
}
