/**
 * Roadmap-Extra Stufe 2b (Weg 2): Untis-Export im 46-Spalten-Format `GPU002.txt`
 * gemäß `svws-import-export.md` Abschnitt 6 und `UntisGPU002.java` (svws-core).
 *
 * Wichtige fachliche Abgrenzung:
 * - Ausschließlich zur Übergabe der Unterrichtsverteilung an Untis für die Stundenplanung.
 * - Ersetzt niemals Weg 1 (Übergabeliste + Rückkontroll-Import) für SVWS-Verwaltungsdaten.
 * - Datenschutz streng Klasse 1: keine Geburtsdaten, keine Abgangsdaten, keine Wünsche (Kl. 2),
 *   keine Vereinbarungen (Kl. 3) und keine internen Freitext-Bemerkungen.
 */
import { formatHours, type Centihours } from "@fachwerk/schema";
import {
  berechneEffektiveZeitscheiben,
  ermittleJahrespaar,
  giltLerngruppeImPlan,
  holeJahrespaarLerngruppen,
  istKlassenverbandKursart,
  istSek2Jahrgang,
  sortJahrgang,
  standardZeitraumFuerLerngruppe,
} from "./stufe2-uv.ts";
import { anhaengen } from "./uv-helfer.ts";
import { addDaysIso, Fachfehler, kanonischerJahrgang } from "./validierung.ts";
import type { FachExternRec, LerngruppeRec, PlanAbzug, ZuteilungRec } from "./types.ts";

/** Exakte 46 Spalten aus `UntisGPU002.java` (`CsvSchema` ohne Kopfzeile, Semikolon-getrennt). */
export const UNTIS_GPU002_SPALTEN = [
  "idUnterricht",
  "wochenstunden",
  "wochenstundenKlasse",
  "wochenstundenLehrer",
  "klasseKuerzel",
  "lehrerKuerzel",
  "fachKuerzel",
  "raumKuerzel",
  "statistik1Unt",
  "studentenZahl",
  "wochenwert",
  "wochenTyp",
  "zeilenText1",
  "zeilenWert",
  "datumVon",
  "datumBis",
  "jahreswert",
  "text",
  "teilungsnummer",
  "stammraumKuerzel",
  "beschreibung",
  "farbeVordergrund",
  "farbeHintergrund",
  "kennzeichen",
  "fachfolgeKlassen",
  "fachfolgeLehrer",
  "klassenKollKennz",
  "doppelStdMin",
  "doppelStdMax",
  "blockgroesse",
  "stundenImRaum",
  "prioritaet",
  "statistik1Lehrer",
  "studentenMaennlich",
  "studentenWeiblich",
  "wert",
  "block2",
  "block3",
  "zeilenText2",
  "eigenwert",
  "eigenwertHunderttausendstel",
  "schuelergruppe",
  "wochenstundenJahresperioden",
  "jahresstunden",
  "zeilenUnterrichtsgruppe",
  "dummy",
] as const;

export type UntisGpu002WarnungTyp =
  | "gebrochene_stunden"
  | "unbesetzt"
  | "platzhalter"
  | "fach_kuerzel_fallback"
  | "kurs_kurzbez_fallback";

export interface UntisGpu002Warnung {
  typ: UntisGpu002WarnungTyp;
  lerngruppe_id: string;
  bezeichnung: string;
  hinweis: string;
}

export interface UntisGpu002Optionen {
  /**
   * Unbesetzte Lerngruppen bzw. unbesetzte Zeitabschnitte auslassen.
   * Standard: `false` (unbesetzte Zeilen erscheinen mit leerem `lehrerKuerzel` und Warnung `unbesetzt`).
   */
  nurBesetzte?: boolean;
  /**
   * Zeilen mit Platzhalter-Lehrkräften (`person.ist_platzhalter === true`) auslassen.
   * Standard: `false` (Platzhalter erscheinen mit ihrem Kürzel und Warnung `platzhalter`).
   */
  ohnePlatzhalter?: boolean;
  /** Optionale Zuteilungs-Überlagerung (z. B. aus einer Delta-Variante). */
  zuteilungenOverride?: ZuteilungRec[];
}

export interface UntisGpu002Zeile {
  idUnterricht: number;
  wochenstunden: number;
  wochenstundenKlasse: number;
  wochenstundenLehrer: number;
  klasseKuerzel: string;
  lehrerKuerzel: string;
  fachKuerzel: string;
  studentenZahl: number | null;
  datumVon: string;
  datumBis: string;
  text: string;
  beschreibung: string;
  lerngruppe_id: string;
  doppelbesetzung: boolean;
}

export interface UntisGpu002ExportErgebnis {
  csvText: string;
  zeilenAnzahl: number;
  lerngruppenAnzahl: number;
  warnungen: UntisGpu002Warnung[];
  dateiname: string;
  planId: string;
  halbjahr: string;
  schuljahr: string;
  ausgelassenUnbesetzt: number;
  ausgelassenPlatzhalter: number;
  zeilen: UntisGpu002Zeile[];
}

function datumIsoZuUntis(iso: string): string {
  return iso.replace(/-/g, "");
}

function bereinigeEinzeilig(wert: string): string {
  return wert.replace(/[\r\n\u2028\u2029]+/g, " ");
}

/** Zitiert Kennungsfelder (`klasseKuerzel`, `lehrerKuerzel`, `fachKuerzel`, Datum) ohne Kürzel-Verstümmelung. */
function zitiereCsvKennung(wert: string): string {
  const sauber = bereinigeEinzeilig(wert).replace(/\t+/g, " ").trim();
  if (!sauber) return "";
  return `"${sauber.replace(/"/g, '""')}"`;
}

/**
 * Zitiert freie Beschreibungsfelder (`text`, `beschreibung`) mit Schutz gegen CSV-/Excel-Formelinjektion
 * (auch nach führenden Leerzeichen, NBSP, BOM oder Fullwidth-Zeichen).
 */
function zitiereCsvFreitext(wert: string): string {
  const einzeilig = bereinigeEinzeilig(wert);
  if (!einzeilig.trim()) return "";
  const trimmedStart = einzeilig.replace(/^[\s\u00A0\uFEFF]+/, "");
  let sauber = einzeilig.trim();
  if (/^[=+\-@\t\uFF1D\uFF0B\uFF0D\uFF20]/.test(trimmedStart) || /^\t/.test(einzeilig)) {
    sauber = `'${sauber}`;
  }
  return `"${sauber.replace(/"/g, '""')}"`;
}

function formatiereGpu002Zeile(z: UntisGpu002Zeile): string {
  const spalten = new Array<string>(UNTIS_GPU002_SPALTEN.length).fill("");
  spalten[0] = String(z.idUnterricht);
  spalten[1] = String(z.wochenstunden);
  spalten[2] = String(z.wochenstundenKlasse);
  spalten[3] = String(z.wochenstundenLehrer);
  spalten[4] = zitiereCsvKennung(z.klasseKuerzel);
  spalten[5] = zitiereCsvKennung(z.lehrerKuerzel);
  spalten[6] = zitiereCsvKennung(z.fachKuerzel);
  // 8 (raumKuerzel), 9 (statistik1Unt) bleiben leer
  spalten[9] = z.studentenZahl !== null ? String(z.studentenZahl) : "";
  // 11..14 (wochenwert, wochenTyp, zeilenText1, zeilenWert) bleiben leer
  spalten[14] = zitiereCsvKennung(z.datumVon);
  spalten[15] = zitiereCsvKennung(z.datumBis);
  // 17 (jahreswert) bleibt leer
  spalten[17] = zitiereCsvFreitext(z.text);
  // 19..20 (teilungsnummer, stammraumKuerzel) bleiben leer
  spalten[20] = zitiereCsvFreitext(z.beschreibung);
  // 22..46 (inkl. dummy als Spalte 46) bleiben leer
  return spalten.join(";");
}

/** Ermittelt unbesetzte Teilzeiträume innerhalb von `[zeitAb, zeitBis]`, die keine Hauptbesetzung abdeckt. */
function ermittleUnbesetzteLuecken(
  scheiben: ReadonlyArray<Pick<ZuteilungRec, "gilt_ab" | "gilt_bis">>,
  zeitAb: string,
  zeitBis: string,
): Array<{ gilt_ab: string; gilt_bis: string }> {
  if (zeitAb > zeitBis) return [];
  const sortiert = scheiben
    .filter((s) => s.gilt_ab <= zeitBis && s.gilt_bis >= zeitAb)
    .map((s) => ({
      gilt_ab: s.gilt_ab < zeitAb ? zeitAb : s.gilt_ab,
      gilt_bis: s.gilt_bis > zeitBis ? zeitBis : s.gilt_bis,
    }))
    .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab) || a.gilt_bis.localeCompare(b.gilt_bis));

  const luecken: Array<{ gilt_ab: string; gilt_bis: string }> = [];
  let cursor = zeitAb;
  for (const s of sortiert) {
    if (s.gilt_ab > cursor) {
      luecken.push({ gilt_ab: cursor, gilt_bis: addDaysIso(s.gilt_ab, -1) });
    }
    const naechster = addDaysIso(s.gilt_bis, 1);
    if (naechster > cursor) cursor = naechster;
    if (cursor > zeitBis) break;
  }
  if (cursor <= zeitBis) {
    luecken.push({ gilt_ab: cursor, gilt_bis: zeitBis });
  }
  return luecken;
}

interface ZeitAbschnitt<T> {
  gilt_ab: string;
  gilt_bis: string;
  eintraege: T[];
}

/**
 * Zerlegt potenziell teilüberlappende Zeitscheiben an allen gemeinsamen Kalender-Grenzen
 * (`gilt_ab` und `addDaysIso(gilt_bis, 1)`) in paarweise disjunkte, chronologisch sortierte Teilintervalle.
 * So existiert für jeden Kalendertag höchstens ein Abschnitt (keine Doppelzählung von `wochenstundenKlasse`
 * oder Mehrfachzuordnung von Doppelbesetzungen).
 */
function zerlegeInDisjunkteAbschnitte<T extends { gilt_ab: string; gilt_bis: string }>(
  scheiben: readonly T[],
): Array<ZeitAbschnitt<T>> {
  const gueltig = scheiben.filter((s) => s.gilt_ab <= s.gilt_bis);
  if (gueltig.length === 0) return [];

  const punkteSet = new Set<string>();
  for (const s of gueltig) {
    punkteSet.add(s.gilt_ab);
    punkteSet.add(addDaysIso(s.gilt_bis, 1));
  }
  const punkte = [...punkteSet].sort();

  const abschnitte: Array<ZeitAbschnitt<T>> = [];
  for (let i = 0; i < punkte.length - 1; i++) {
    const ab = punkte[i]!;
    const bis = addDaysIso(punkte[i + 1]!, -1);
    if (ab > bis) continue;
    const aktiv = gueltig.filter((s) => s.gilt_ab <= ab && s.gilt_bis >= bis);
    if (aktiv.length > 0) {
      abschnitte.push({ gilt_ab: ab, gilt_bis: bis, eintraege: aktiv });
    }
  }
  return abschnitte;
}

/** Löst je `fach_id` die zugeordneten SVWS-Fachkürzel aus `fach_extern` (bevorzugt Quelle „SVWS“) auf. */
function baueFachExternMap(eintraege: readonly FachExternRec[] | undefined): Map<string, string[]> {
  const svwsByFach = new Map<string, Set<string>>();
  const sonstigeByFach = new Map<string, Set<string>>();
  for (const e of eintraege ?? []) {
    const krz = e.svws_fach_krz.trim();
    if (!krz) continue;
    const ziel = e.quelle.trim().toUpperCase() === "SVWS" ? svwsByFach : sonstigeByFach;
    const menge = ziel.get(e.fach_id) ?? new Set<string>();
    menge.add(krz);
    ziel.set(e.fach_id, menge);
  }
  const res = new Map<string, string[]>();
  const alleIds = new Set([...svwsByFach.keys(), ...sonstigeByFach.keys()]);
  for (const fid of alleIds) {
    const menge = svwsByFach.get(fid) ?? sonstigeByFach.get(fid)!;
    res.set(
      fid,
      [...menge].sort((a, b) => a.localeCompare(b, "de")),
    );
  }
  return res;
}

function enthaeltFachKuerzelAlsToken(bezeichnung: string, fachKuerzel: string): boolean {
  const krz = fachKuerzel.trim();
  if (!krz) return true;
  const escaped = krz.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}(?=$|[^\\p{L}\\p{N}])`, "iu").test(bezeichnung);
}

function loeseKursFallbackKuerzel(bezeichnung: string, fachKuerzel: string): string {
  const bez = bezeichnung.trim();
  const krz = fachKuerzel.trim();
  if (!bez) return krz;
  if (!krz || enthaeltFachKuerzelAlsToken(bez, krz)) return bez;
  return `${krz}-${bez}`;
}

function warnungBezeichnung(lg: Pick<LerngruppeRec, "bezeichnung">, fachKuerzel: string): string {
  const bez = lg.bezeichnung.trim();
  const krz = fachKuerzel.trim();
  if (!bez) return krz;
  if (!krz) return bez;
  return `${bez} · ${krz}`;
}

function loeseKlassenverbandFachKuerzel(
  fachId: string,
  fachKuerzelFallback: string,
  fachExternByFachId: Map<string, string[]>,
  lg: Pick<LerngruppeRec, "lerngruppe_id" | "bezeichnung">,
): { kuerzel: string; warnung: UntisGpu002Warnung | null } {
  const warnBez = warnungBezeichnung(lg, fachKuerzelFallback);
  const extListe = fachExternByFachId.get(fachId) ?? [];
  if (extListe.length === 1) {
    return { kuerzel: extListe[0]!, warnung: null };
  }
  if (extListe.length > 1) {
    const exakt = extListe.find((k) => k.toUpperCase() === fachKuerzelFallback.trim().toUpperCase());
    if (exakt) return { kuerzel: exakt, warnung: null };
    const gewaehlt = extListe[0]!;
    return {
      kuerzel: gewaehlt,
      warnung: {
        typ: "fach_kuerzel_fallback",
        lerngruppe_id: lg.lerngruppe_id,
        bezeichnung: warnBez,
        hinweis: `Mehrere SVWS-Fachkürzel (${extListe.join(", ")}) für „${fachKuerzelFallback}“ hinterlegt – verwendet wird „${gewaehlt}“.`,
      },
    };
  }
  const fallback = fachKuerzelFallback.trim();
  return {
    kuerzel: fallback,
    warnung: {
      typ: "fach_kuerzel_fallback",
      lerngruppe_id: lg.lerngruppe_id,
      bezeichnung: warnBez,
      hinweis: `Kein SVWS-Fachkürzel in fach_extern hinterlegt – verwendet wird Fachwerk-Kürzel „${fallback}“.`,
    },
  };
}

/**
 * Erzeugt den Untis-Export `GPU002.txt` (Weg 2, nur Stundenplanung) für einen Planstand.
 *
 * Zuordnung von `idUnterricht`:
 * - Jede Lerngruppe erhält je wirksamem Zeitraum eine eigene, deterministisch vergebene positive Ganzzahl ab 1
 *   (wie in `DataUntis.getGPU002ForBlockung` aus `svws-db-utils`; Kursschienen stehen zur Orientierung in `beschreibung`).
 * - Doppelbesetzungen (und zeitgleiche Mehrfachbesetzungen) derselben Lerngruppe im selben Zeitraum teilen
 *   dieselbe `idUnterricht`, wobei die Hauptbesetzung `wochenstundenKlasse = wochenstunden` und jede Zusatzkraft
 *   `wochenstundenKlasse = 0` erhält (wie in `GPU002.txt` aus `svws-core`).
 * - Verbleiben bei aktiven Filtern (`nurBesetzte` / `ohnePlatzhalter`) Teilzeiträume einer Doppelbesetzung ohne
 *   abdeckenden Hauptbesetzungs-Anker (teilüberlappend oder vollständig alleinstehend), erhalten diese konsistent
 *   eigene Unterrichts-Zeilen (eigene `idUnterricht`, `wochenstundenKlasse = wochenstunden` auf der ersten Zeile des
 *   Zeitraums, `0` auf zeitgleichen Folgezeilen).
 */
export function erzeugeUntisGpu002Export(
  abzug: PlanAbzug,
  planId: string,
  optionen?: UntisGpu002Optionen,
): UntisGpu002ExportErgebnis {
  const paar = ermittleJahrespaar(abzug, planId);
  if (!paar) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);

  const nurBesetzte = optionen?.nurBesetzte ?? false;
  const ohnePlatzhalter = optionen?.ohnePlatzhalter ?? false;
  const alleZuteilungen = optionen?.zuteilungenOverride ?? abzug.zuteilungen;

  const koppelMitPartner =
    paar.partner !== null && paar.plan.art === "Planung" && paar.partner.art === "Planung";
  const exportAb = koppelMitPartner ? paar.paar_ab : paar.plan.gilt_ab;
  const exportBis = koppelMitPartner ? paar.paar_bis : paar.plan.gilt_bis;

  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const fachExternByFachId = baueFachExternMap(abzug.fach_extern);

  const zutsByLg = new Map<string, ZuteilungRec[]>();
  for (const z of alleZuteilungen) {
    if (z.gilt_ab <= exportBis && z.gilt_bis >= exportAb) {
      anhaengen(zutsByLg, z.lerngruppe_id, z);
    }
  }

  interface AufbereiteteLerngruppe {
    lg: LerngruppeRec;
    istKlassenverband: boolean;
    klasseKuerzel: string;
    fachKuerzel: string;
    warnBezeichnung: string;
    fachWarnung: UntisGpu002Warnung | null;
    schuelerzahl: number | null;
    text: string;
    beschreibung: string;
  }

  const kandidaten: AufbereiteteLerngruppe[] = [];
  for (const lg of holeJahrespaarLerngruppen(abzug, paar)) {
    if (lg.wochenstunden_ch <= 0 || lg.kooperation === "Kurs an Partnerschule") continue;
    if (!koppelMitPartner && !giltLerngruppeImPlan(lg, paar.plan)) continue;

    const aufgabe = aufgabeById.get(lg.aufgabe_id);
    if (!aufgabe || !aufgabe.fach_id) continue;
    const fach = fachById.get(aufgabe.fach_id);
    if (!fach) continue;

    const istKlassenverband =
      istKlassenverbandKursart(lg.kursart) &&
      aufgabe.stufe !== "Sek II" &&
      !istSek2Jahrgang(kanonischerJahrgang(lg.jahrgang));

    const klasseKuerzel = istKlassenverband
      ? (lg.klassen_kuerzel?.trim() || lg.bezeichnung.trim() || lg.jahrgang.trim())
      : lg.jahrgang.trim();
    const warnBez = warnungBezeichnung(lg, fach.kuerzel);

    let fachKuerzel: string;
    let fachWarnung: UntisGpu002Warnung | null = null;
    if (istKlassenverband) {
      const geloest = loeseKlassenverbandFachKuerzel(fach.fach_id, fach.kuerzel, fachExternByFachId, lg);
      fachKuerzel = geloest.kuerzel;
      fachWarnung = geloest.warnung;
    } else if (lg.svws_kurzbez && lg.svws_kurzbez.trim().length > 0) {
      fachKuerzel = lg.svws_kurzbez.trim();
    } else {
      fachKuerzel = loeseKursFallbackKuerzel(lg.bezeichnung, fach.kuerzel);
      fachWarnung = {
        typ: "kurs_kurzbez_fallback",
        lerngruppe_id: lg.lerngruppe_id,
        bezeichnung: warnBez,
        hinweis: `Keine SVWS-Kurs-Kurzbezeichnung (svws_kurzbez) hinterlegt – verwendet wird „${fachKuerzel}“.`,
      };
    }

    const schuelerzahl =
      typeof lg.schuelerzahl === "number" && Number.isFinite(lg.schuelerzahl) && lg.schuelerzahl >= 0
        ? Math.round(lg.schuelerzahl)
        : null;

    kandidaten.push({
      lg,
      istKlassenverband,
      klasseKuerzel,
      fachKuerzel,
      warnBezeichnung: warnBez,
      fachWarnung,
      schuelerzahl,
      text: lg.kursart.trim(),
      beschreibung: (lg.schiene ?? "").trim(),
    });
  }

  // Deterministische Sortierung für reproduzierbare `idUnterricht`-Vergabe ab 1
  kandidaten.sort(
    (a, b) =>
      sortJahrgang(a.lg.jahrgang, b.lg.jahrgang) ||
      (a.istKlassenverband === b.istKlassenverband ? 0 : a.istKlassenverband ? -1 : 1) ||
      a.klasseKuerzel.localeCompare(b.klasseKuerzel, "de", { numeric: true }) ||
      a.fachKuerzel.localeCompare(b.fachKuerzel, "de", { numeric: true }) ||
      a.lg.bezeichnung.localeCompare(b.lg.bezeichnung, "de", { numeric: true }) ||
      a.lg.lerngruppe_id.localeCompare(b.lg.lerngruppe_id, "de"),
  );

  const zeilen: UntisGpu002Zeile[] = [];
  const warnungen: UntisGpu002Warnung[] = [];
  const exportierteLgIds = new Set<string>();
  let nextIdUnterricht = 1;
  let ausgelassenUnbesetzt = 0;
  let ausgelassenPlatzhalter = 0;

  const pruefeGebrocheneStunden = (
    lg: LerngruppeRec,
    warnBez: string,
    wsCh: Centihours,
    depCh: Centihours | null,
    kontext: string,
  ) => {
    const teile: string[] = [];
    if (wsCh % 100 !== 0) {
      teile.push(`Wochenstunden ${formatHours(wsCh)} Std. → gerundet auf ${Math.round(wsCh / 100)} Std.`);
    }
    if (depCh !== null && depCh % 100 !== 0) {
      teile.push(`Deputat ${formatHours(depCh)} Std. → gerundet auf ${Math.round(depCh / 100)} Std.`);
    }
    if (teile.length > 0) {
      warnungen.push({
        typ: "gebrochene_stunden",
        lerngruppe_id: lg.lerngruppe_id,
        bezeichnung: warnBez,
        hinweis: `${kontext}: ${teile.join("; ")}. Untis GPU002.txt unterstützt nur ganzzahlige Stunden – exakte Werte über Weg 1 (SVWS-Übergabeliste) übernehmen.`,
      });
    }
  };

  interface AnkerGruppe {
    idUnterricht: number;
    gilt_ab: string;
    gilt_bis: string;
    zeilen: UntisGpu002Zeile[];
  }

  for (const item of kandidaten) {
    const { lg } = item;
    const lgZr = koppelMitPartner
      ? standardZeitraumFuerLerngruppe(lg, paar)
      : { gilt_ab: paar.plan.gilt_ab, gilt_bis: paar.plan.gilt_bis };
    const allZ = zutsByLg.get(lg.lerngruppe_id) ?? [];

    const hauptScheiben = berechneEffektiveZeitscheiben(allZ, lgZr.gilt_ab, lgZr.gilt_bis, false);
    const doppelScheiben = berechneEffektiveZeitscheiben(allZ, lgZr.gilt_ab, lgZr.gilt_bis, true);
    // Unbesetzte Lücken vor dem Platzhalter-Filter ermitteln, damit ausgeblendete Platzhalter nicht als „unbesetzt“ erscheinen
    const luecken = ermittleUnbesetzteLuecken(hauptScheiben, lgZr.gilt_ab, lgZr.gilt_bis);

    const aktiveHauptScheiben: ZuteilungRec[] = [];
    for (const z of hauptScheiben) {
      if (ohnePlatzhalter && personById.get(z.person_id)?.ist_platzhalter) {
        ausgelassenPlatzhalter += 1;
        continue;
      }
      aktiveHauptScheiben.push(z);
    }

    // Hauptbesetzungen an gemeinsamen Kalender-Grenzen in paarweise disjunkte Abschnitte zerlegen
    const hauptAbschnitte = zerlegeInDisjunkteAbschnitte(aktiveHauptScheiben);

    // Chronologische, paarweise disjunkte Ereignisse (besetzte Hauptabschnitte + unbesetzte Lücken)
    type BasisAbschnitt =
      | { art: "haupt"; gilt_ab: string; gilt_bis: string; zuteilungen: ZuteilungRec[] }
      | { art: "unbesetzt"; gilt_ab: string; gilt_bis: string };

    const basisAbschnitte: BasisAbschnitt[] = [
      ...hauptAbschnitte.map((g) => ({
        art: "haupt" as const,
        gilt_ab: g.gilt_ab,
        gilt_bis: g.gilt_bis,
        zuteilungen: g.eintraege,
      })),
      ...luecken.map((l) => ({ art: "unbesetzt" as const, ...l })),
    ].sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab) || a.gilt_bis.localeCompare(b.gilt_bis));

    const ankerGruppen: AnkerGruppe[] = [];

    for (const abschnitt of basisAbschnitte) {
      if (abschnitt.art === "unbesetzt") {
        if (nurBesetzte) {
          ausgelassenUnbesetzt += 1;
          continue;
        }
        const wsCh = lg.wochenstunden_ch;
        const wsGanz = Math.round(wsCh / 100);
        const idUnterricht = nextIdUnterricht++;
        const zeile: UntisGpu002Zeile = {
          idUnterricht,
          wochenstunden: wsGanz,
          wochenstundenKlasse: wsGanz,
          wochenstundenLehrer: wsGanz,
          klasseKuerzel: item.klasseKuerzel,
          lehrerKuerzel: "",
          fachKuerzel: item.fachKuerzel,
          studentenZahl: item.schuelerzahl,
          datumVon: datumIsoZuUntis(abschnitt.gilt_ab),
          datumBis: datumIsoZuUntis(abschnitt.gilt_bis),
          text: item.text,
          beschreibung: item.beschreibung,
          lerngruppe_id: lg.lerngruppe_id,
          doppelbesetzung: false,
        };
        ankerGruppen.push({ idUnterricht, gilt_ab: abschnitt.gilt_ab, gilt_bis: abschnitt.gilt_bis, zeilen: [zeile] });
        warnungen.push({
          typ: "unbesetzt",
          lerngruppe_id: lg.lerngruppe_id,
          bezeichnung: item.warnBezeichnung,
          hinweis: `Unbesetzt im Zeitraum ${abschnitt.gilt_ab} bis ${abschnitt.gilt_bis} (lehrerKuerzel bleibt leer).`,
        });
        pruefeGebrocheneStunden(lg, item.warnBezeichnung, wsCh, null, "Unbesetzte Lerngruppe");
        continue;
      }

      const aktiveZ = [...abschnitt.zuteilungen].sort((a, b) => {
        const ka = personById.get(a.person_id)?.kuerzel ?? a.person_id;
        const kb = personById.get(b.person_id)?.kuerzel ?? b.person_id;
        return ka.localeCompare(kb, "de") || a.person_id.localeCompare(b.person_id, "de");
      });

      const idUnterricht = nextIdUnterricht++;
      const gruppenZeilen: UntisGpu002Zeile[] = [];
      aktiveZ.forEach((z, idx) => {
        const pers = personById.get(z.person_id);
        const lehrerKuerzel = pers?.kuerzel.trim() || z.person_id;
        const wsCh = z.wochenstunden_ch > 0 ? z.wochenstunden_ch : lg.wochenstunden_ch;
        const depCh = z.deputat_stunden_ch;
        const wsGanz = Math.round(wsCh / 100);
        const depGanz = Math.round(depCh / 100);
        const istFolgeZeile = idx > 0;

        gruppenZeilen.push({
          idUnterricht,
          wochenstunden: wsGanz,
          wochenstundenKlasse: istFolgeZeile ? 0 : wsGanz,
          wochenstundenLehrer: depGanz,
          klasseKuerzel: item.klasseKuerzel,
          lehrerKuerzel,
          fachKuerzel: item.fachKuerzel,
          studentenZahl: istFolgeZeile ? null : item.schuelerzahl,
          datumVon: datumIsoZuUntis(abschnitt.gilt_ab),
          datumBis: datumIsoZuUntis(abschnitt.gilt_bis),
          text: item.text,
          beschreibung: item.beschreibung,
          lerngruppe_id: lg.lerngruppe_id,
          doppelbesetzung: false,
        });

        if (pers?.ist_platzhalter) {
          warnungen.push({
            typ: "platzhalter",
            lerngruppe_id: lg.lerngruppe_id,
            bezeichnung: item.warnBezeichnung,
            hinweis: `Platzhalter-Lehrkraft „${lehrerKuerzel}“ im Zeitraum ${abschnitt.gilt_ab} bis ${abschnitt.gilt_bis} zugeteilt.`,
          });
        }
        pruefeGebrocheneStunden(lg, item.warnBezeichnung, wsCh, depCh, `Besetzung ${lehrerKuerzel}`);
      });

      ankerGruppen.push({
        idUnterricht,
        gilt_ab: abschnitt.gilt_ab,
        gilt_bis: abschnitt.gilt_bis,
        zeilen: gruppenZeilen,
      });
    }

    // Doppelbesetzungen an die paarweise disjunkten Haupt-Anker (gleiche idUnterricht, wochenstundenKlasse = 0) hängen;
    // nicht von einem Anker abgedeckte Restzeiträume (z. B. unter nurBesetzte / ohnePlatzhalter) ebenfalls in
    // paarweise disjunkte Abschnitte zerlegen und konsistent als eigene Zeilen führen.
    const sortierteDoppel = [...doppelScheiben].sort((a, b) => {
      const ka = personById.get(a.person_id)?.kuerzel ?? a.person_id;
      const kb = personById.get(b.person_id)?.kuerzel ?? b.person_id;
      return (
        a.gilt_ab.localeCompare(b.gilt_ab) ||
        a.gilt_bis.localeCompare(b.gilt_bis) ||
        ka.localeCompare(kb, "de") ||
        a.person_id.localeCompare(b.person_id, "de")
      );
    });

    interface SoloDoppelEintrag {
      gilt_ab: string;
      gilt_bis: string;
      personId: string;
      lehrerKuerzel: string;
      wsGanz: number;
      depGanz: number;
    }

    const baueDoppelZeile = (
      idUnterricht: number,
      ab: string,
      bis: string,
      lehrerKuerzel: string,
      wsGanz: number,
      depGanz: number,
      alsPrimaerZeile: boolean,
    ): UntisGpu002Zeile => ({
      idUnterricht,
      wochenstunden: wsGanz,
      wochenstundenKlasse: alsPrimaerZeile ? wsGanz : 0,
      wochenstundenLehrer: depGanz,
      klasseKuerzel: item.klasseKuerzel,
      lehrerKuerzel,
      fachKuerzel: item.fachKuerzel,
      studentenZahl: alsPrimaerZeile ? item.schuelerzahl : null,
      datumVon: datumIsoZuUntis(ab),
      datumBis: datumIsoZuUntis(bis),
      text: item.text,
      beschreibung: item.beschreibung,
      lerngruppe_id: lg.lerngruppe_id,
      doppelbesetzung: true,
    });

    const soloDoppelEintraege: SoloDoppelEintrag[] = [];

    for (const d of sortierteDoppel) {
      const pers = personById.get(d.person_id);
      if (pers?.ist_platzhalter && ohnePlatzhalter) {
        ausgelassenPlatzhalter += 1;
        continue;
      }
      const lehrerKuerzel = pers?.kuerzel.trim() || d.person_id;
      const wsCh = d.wochenstunden_ch > 0 ? d.wochenstunden_ch : d.deputat_stunden_ch;
      const depCh = d.deputat_stunden_ch;
      const wsGanz = Math.round(wsCh / 100);
      const depGanz = Math.round(depCh / 100);

      // Da alle ankerGruppen paarweise disjunkt sind, trifft jeder Kalendertag von d höchstens einen Anker
      const ueberlappend = ankerGruppen.filter((a) => a.gilt_ab <= d.gilt_bis && a.gilt_bis >= d.gilt_ab);
      for (const anker of ueberlappend) {
        const ab = d.gilt_ab > anker.gilt_ab ? d.gilt_ab : anker.gilt_ab;
        const bis = d.gilt_bis < anker.gilt_bis ? d.gilt_bis : anker.gilt_bis;
        if (ab <= bis) {
          anker.zeilen.push(baueDoppelZeile(anker.idUnterricht, ab, bis, lehrerKuerzel, wsGanz, depGanz, false));
        }
      }
      const restLuecken = ermittleUnbesetzteLuecken(ueberlappend, d.gilt_ab, d.gilt_bis);
      for (const rest of restLuecken) {
        soloDoppelEintraege.push({
          gilt_ab: rest.gilt_ab,
          gilt_bis: rest.gilt_bis,
          personId: d.person_id,
          lehrerKuerzel,
          wsGanz,
          depGanz,
        });
      }

      if (pers?.ist_platzhalter) {
        warnungen.push({
          typ: "platzhalter",
          lerngruppe_id: lg.lerngruppe_id,
          bezeichnung: item.warnBezeichnung,
          hinweis: `Platzhalter-Lehrkraft „${lehrerKuerzel}“ als Doppelbesetzung (${d.gilt_ab} bis ${d.gilt_bis}) zugeteilt.`,
        });
      }
      pruefeGebrocheneStunden(lg, item.warnBezeichnung, wsCh, depCh, `Doppelbesetzung ${lehrerKuerzel}`);
    }

    const soloDoppelZeilen: UntisGpu002Zeile[] = [];
    for (const abschnitt of zerlegeInDisjunkteAbschnitte(soloDoppelEintraege)) {
      const sortierteSolo = [...abschnitt.eintraege].sort(
        (a, b) => a.lehrerKuerzel.localeCompare(b.lehrerKuerzel, "de") || a.personId.localeCompare(b.personId, "de"),
      );
      const idUnterricht = nextIdUnterricht++;
      sortierteSolo.forEach((e, idx) => {
        soloDoppelZeilen.push(
          baueDoppelZeile(
            idUnterricht,
            abschnitt.gilt_ab,
            abschnitt.gilt_bis,
            e.lehrerKuerzel,
            e.wsGanz,
            e.depGanz,
            idx === 0,
          ),
        );
      });
    }

    const lgZeilen = [...ankerGruppen.flatMap((g) => g.zeilen), ...soloDoppelZeilen];
    if (lgZeilen.length > 0) {
      exportierteLgIds.add(lg.lerngruppe_id);
      if (item.fachWarnung) warnungen.push(item.fachWarnung);
      zeilen.push(...lgZeilen);
    }
  }

  const csvText = zeilen.length > 0 ? zeilen.map(formatiereGpu002Zeile).join("\r\n") + "\r\n" : "";
  const safeHalbjahr = paar.plan.halbjahr.replace(/[^0-9A-Za-z_-]/g, "-");
  const dateiname = `GPU002-${safeHalbjahr}.txt`;

  return {
    csvText,
    zeilenAnzahl: zeilen.length,
    lerngruppenAnzahl: exportierteLgIds.size,
    warnungen,
    dateiname,
    planId: paar.plan.plan_id,
    halbjahr: paar.plan.halbjahr,
    schuljahr: paar.schuljahr,
    ausgelassenUnbesetzt,
    ausgelassenPlatzhalter,
    zeilen,
  };
}
