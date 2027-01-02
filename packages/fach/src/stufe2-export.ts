import path from "node:path";
import { eq } from "drizzle-orm";
import {
  newId,
  planstand,
  uv_fassung,
  uv_konflikt_status,
  withImmediateTransaction,
  type Centihours,
  type FachwerkConnection,
  type FachwerkDb,
  type ImportPaketV1,
} from "@fachwerk/schema";
import { ermittleWirksameZuteilungen } from "./abfragen.ts";
import { ladePlanAbzugAusDb, uebernehmeImportPaketInTransaktion } from "./import-service.ts";
import { protokolliere } from "./protokoll.ts";
import {
  berechneUvWorkspace,
  ermittleJahrespaar,
  giltLerngruppeImPlan,
  holeJahrespaarLerngruppen,
  istKlassenverbandKursart,
} from "./stufe2-uv.ts";
import { lokalesDatumAusZeitstempelDe, lokalesDatumDe } from "./stufe3-helfer.ts";
import { anhaengen, felder, legeVorabBackupAn, personName } from "./uv-helfer.ts";
import { Fachfehler, kanonischerJahrgang } from "./validierung.ts";
import type { EinsatzRec, LerngruppeRec, PlanAbzug, QualifikationsRang, ZuteilungRec } from "./types.ts";

// ---------------------------------------------------------------------------
// 1. UV-Fassungen & Änderungsliste seit letzter Fassung (Schritt 6)
// ---------------------------------------------------------------------------

export interface UvFassungSnapshotZeile {
  lerngruppe_id: string;
  fach_id: string;
  fach_kuerzel: string;
  jahrgang: string;
  bezeichnung: string;
  kursart: string;
  ist_klassenverband: boolean;
  klassen_kuerzel: string | null;
  svws_kurzbez: string | null;
  wochenstunden_ch: Centihours;
  gilt_in: string;
  schiene: string | null;
  person_id: string | null;
  person_kuerzel: string | null;
  ebene: string | null;
  doppel_kuerzel: string[];
  bemerkung: string | null;
}

export interface UvFassungSnapshot {
  format: "fachwerk-uv-fassung.v1";
  schuljahr: string;
  plan_id: string;
  partner_plan_id: string | null;
  erstellt_am: string;
  bezeichnung: string;
  lerngruppen: UvFassungSnapshotZeile[];
  zuteilungen: Array<{ lerngruppe_id: string; person_kuerzel: string; gilt_ab: string; gilt_bis: string; deputat_ch: Centihours; doppelbesetzung: boolean }>;
  klassenleitungen: Array<{ klasse: string; person_kuerzel: string; rolle: string }>;
}

export interface UvFassungAenderung {
  typ: "neu" | "geaendert" | "entfernt";
  bereich?: "Kurs" | "Klassenverband" | "Klassenleitung";
  lerngruppe_id: string;
  fach_kuerzel: string;
  jahrgang: string;
  bezeichnung: string;
  kursart: string;
  wochenstunden_ch: Centihours;
  alt_person_kuerzel: string | null;
  neu_person_kuerzel: string | null;
  detail: string;
}

/** Klassenleitungen und Stellvertretungen eines Planstands. */
function klassenleitungsEinsaetze(abzug: PlanAbzug, planId: string): EinsatzRec[] {
  const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
  return abzug.einsaetze.filter((e) => e.plan_id === planId && klAufgabeIds.has(e.aufgabe_id));
}

const nachKlasseUndRolle = (a: { klasse: string; rolle: string }, b: { klasse: string; rolle: string }): number =>
  a.klasse.localeCompare(b.klasse, "de", { numeric: true }) || a.rolle.localeCompare(b.rolle, "de");
export function erstelleUvSnapshot(
  abzug: PlanAbzug,
  planId: string,
  bezeichnung: string,
  erstelltAm: string,
  zuteilungenOverride?: ZuteilungRec[],
): UvFassungSnapshot {
  const erstelltDatum = lokalesDatumAusZeitstempelDe(erstelltAm);
  const ws = berechneUvWorkspace(abzug, planId, erstelltDatum, { zuteilungenOverride });
  if (!ws) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const klassenleitungen = klassenleitungsEinsaetze(abzug, ws.plan.plan_id)
    .map((e) => ({
      klasse: e.detail,
      person_kuerzel: personById.get(e.person_id)?.kuerzel ?? e.person_id,
      rolle: e.rolle,
    }))
    .sort(nachKlasseUndRolle);

  // P1-19: Temporäre Freitext-Bemerkungen werden nicht dauerhaft in unveränderliche UV-Fassungen aufgenommen.
  const lerngruppen: UvFassungSnapshotZeile[] = ws.lerngruppen.map((l) => ({
    ...felder(l, "lerngruppe_id", "fach_id", "fach_kuerzel", "jahrgang", "bezeichnung", "kursart"),
    ...felder(l, "ist_klassenverband", "klassen_kuerzel", "svws_kurzbez", "wochenstunden_ch", "gilt_in"),
    schiene: l.schiene,
    person_id: l.wirksam?.person_id ?? null,
    person_kuerzel: l.wirksam?.person_kuerzel ?? null,
    ebene: l.wirksam_ebene,
    doppel_kuerzel: l.doppelbesetzungen.map((d) => d.person_kuerzel).sort(),
    bemerkung: null,
  }));

  const zuteilungen = ws.lerngruppen.flatMap((l) =>
    [...l.zeitscheiben, ...l.doppelbesetzungen].map((z) => ({
      lerngruppe_id: l.lerngruppe_id,
      person_kuerzel: z.person_kuerzel,
      gilt_ab: z.gilt_ab,
      gilt_bis: z.gilt_bis,
      deputat_ch: z.deputat_stunden_ch,
      doppelbesetzung: z.doppelbesetzung,
    })),
  );

  return {
    format: "fachwerk-uv-fassung.v1",
    schuljahr: ws.schuljahr,
    plan_id: ws.plan.plan_id,
    partner_plan_id: ws.partner?.plan_id ?? null,
    erstellt_am: erstelltAm,
    bezeichnung,
    lerngruppen,
    zuteilungen,
    klassenleitungen,
  };
}

/** Speichert eine UV-Fassung samt Protokolleintrag (innerhalb der laufenden Transaktion). */
function speichereFassung(
  conn: FachwerkConnection,
  fassungId: string,
  snapshot: UvFassungSnapshot,
  backupDatei: string | null,
  benutzerKennung: string,
): void {
  const { plan_id, bezeichnung, erstellt_am } = snapshot;
  conn.db
    .insert(uv_fassung)
    .values({ fassung_id: fassungId, plan_id, bezeichnung, erstellt_am, abzug_json: JSON.stringify(snapshot) })
    .run();
  protokolliere(conn, {
    zeitpunkt: erstellt_am,
    benutzer_kennung: benutzerKennung,
    tabelle: "uv_fassung",
    datensatz_id: fassungId,
    aktion: "uv_fassung_erstellt",
    neu: { plan_id, bezeichnung, backup_datei: backupDatei },
  });
}
/** Hält eine benannte UV-Fassung fest (legt vorher automatisch ein VACUUM-INTO-Backup an!). */
export function erstelleUvFassung(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    bezeichnung: string;
    backup_dir: string;
    benutzer_kennung: string;
  },
): { fassung_id: string; backup_datei: string | null; lerngruppen_anzahl: number } {
  const bez = params.bezeichnung.trim();
  if (bez.length < 2 || bez.length > 120) {
    throw new Fachfehler("Bezeichnung der UV-Fassung muss zwischen 2 und 120 Zeichen lang sein.", 400);
  }
  const abzug = ladePlanAbzugAusDb(conn.db);
  const paar = ermittleJahrespaar(abzug, params.plan_id);
  if (!paar) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
  if (!paar.ist_planung) {
    throw new Fachfehler("UV-Fassungen werden nur für Planstände im Status „Planung“ erzeugt.", 400);
  }

  const backupPath = legeVorabBackupAn(conn, params.backup_dir, "vor-uv-fassung", 30);
  const backupDatei = backupPath ? path.basename(backupPath) : null;
  const snapshot = erstelleUvSnapshot(abzug, paar.plan.plan_id, bez, new Date().toISOString());
  const fassungId = newId("UVF");
  withImmediateTransaction(conn.sqlite, () =>
    speichereFassung(conn, fassungId, snapshot, backupDatei, params.benutzer_kennung),
  );

  return {
    fassung_id: fassungId,
    backup_datei: backupDatei,
    lerngruppen_anzahl: snapshot.lerngruppen.length,
  };
}

function holeDb(connOderDb: FachwerkConnection | FachwerkDb): FachwerkDb {
  return "db" in connOderDb ? connOderDb.db : connOderDb;
}

/** Lädt das vollständige `abzug_json` einer einzelnen UV-Fassung gezielt aus SQLite (ohne den Planabzug-Cache zu belasten). */
export function ladeUvFassungAbzug(
  connOderDb: FachwerkConnection | FachwerkDb,
  fassungId: string,
): UvFassungSnapshot | null {
  const row = holeDb(connOderDb)
    .select({ abzug_json: uv_fassung.abzug_json })
    .from(uv_fassung)
    .where(eq(uv_fassung.fassung_id, fassungId))
    .all()[0];
  if (!row) return null;
  return JSON.parse(row.abzug_json) as UvFassungSnapshot;
}

/** Berechnet automatisch die Änderungsliste zwischen einer gespeicherten UV-Fassung und dem aktuellen Stand. */
export function berechneUvFassungsDiff(
  abzug: PlanAbzug,
  planId: string,
  fassungId: string,
  zuteilungenOverride?: ZuteilungRec[],
  optionen?: {
    conn?: FachwerkConnection | FachwerkDb;
  },
): {
  fassung_id: string;
  fassung_bezeichnung: string;
  fassung_erstellt_am: string;
  aenderungen: UvFassungAenderung[];
  alt_snapshot: UvFassungSnapshot;
} {
  const fRow = (abzug.uv_fassungen ?? []).find((f) => f.fassung_id === fassungId);
  if (!fRow) throw new Fachfehler(`UV-Fassung nicht gefunden: ${fassungId}`, 404);
  // P2-21: Prüfen, dass die gewählte UV-Fassung tatsächlich zu diesem Planstand gehört
  if (fRow.plan_id !== planId) {
    throw new Fachfehler(
      `Die UV-Fassung gehört zum Planstand ${fRow.plan_id} und nicht zu ${planId}.`,
      400,
      "FASSUNG_FALSCHER_PLAN",
    );
  }

  let altSnap: UvFassungSnapshot | null = null;
  if (typeof fRow.abzug_json === "string" && fRow.abzug_json.length > 0) {
    altSnap = JSON.parse(fRow.abzug_json) as UvFassungSnapshot;
  }
  if (!altSnap && optionen?.conn) {
    altSnap = ladeUvFassungAbzug(optionen.conn, fassungId);
  }
  if (!altSnap) {
    throw new Fachfehler(
      `Abzugsdaten der UV-Fassung ${fassungId} sind nicht geladen (bitte Datenbankverbindung übergeben).`,
      500,
      "UV_FASSUNG_ABZUG_FEHLT",
    );
  }
  const neuSnap = erstelleUvSnapshot(abzug, planId, "Aktueller Stand", new Date().toISOString(), zuteilungenOverride);

  /** Vergleichszeichenkette aller Zeitscheiben (Haupt- und Doppelbesetzung) je Lerngruppe. */
  const zSigByLg = (list: UvFassungSnapshot["zuteilungen"] | undefined): Map<string, string> => {
    const grouped = new Map<string, string[]>();
    for (const z of list ?? []) {
      anhaengen(
        grouped,
        z.lerngruppe_id,
        `${z.doppelbesetzung ? "D" : "H"}|${z.person_kuerzel}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_ch}`,
      );
    }
    return new Map([...grouped].map(([lgId, arr]) => [lgId, arr.sort().join(";;")]));
  };
  const altZSig = zSigByLg(altSnap.zuteilungen);
  const neuZSig = zSigByLg(neuSnap.zuteilungen);

  const altById = new Map(altSnap.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const neuById = new Map(neuSnap.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const aenderungen: UvFassungAenderung[] = [];
  const melde = (
    typ: UvFassungAenderung["typ"],
    lg: UvFassungSnapshotZeile,
    altKrz: string | null,
    neuKrz: string | null,
    detail: string,
  ) =>
    aenderungen.push({
      typ,
      bereich: lg.ist_klassenverband ? "Klassenverband" : "Kurs",
      ...felder(lg, "lerngruppe_id", "fach_kuerzel", "jahrgang", "bezeichnung", "kursart"),
      wochenstunden_ch: lg.wochenstunden_ch,
      alt_person_kuerzel: altKrz,
      neu_person_kuerzel: neuKrz,
      detail,
    });

  for (const neu of neuSnap.lerngruppen) {
    const alt = altById.get(neu.lerngruppe_id);
    if (!alt) {
      melde("neu", neu, null, neu.person_kuerzel, "Neue Lerngruppe seit Fassung");
      continue;
    }
    const gr: string[] = [];
    if (alt.person_kuerzel !== neu.person_kuerzel) {
      gr.push(`Lehrkraft ${alt.person_kuerzel ?? "unbesetzt"} → ${neu.person_kuerzel ?? "unbesetzt"}`);
    }
    if (alt.wochenstunden_ch !== neu.wochenstunden_ch) {
      gr.push(`Stunden ${(alt.wochenstunden_ch / 100).toFixed(1)} → ${(neu.wochenstunden_ch / 100).toFixed(1)}`);
    }
    if (alt.gilt_in !== neu.gilt_in) {
      gr.push(`Halbjahre ${alt.gilt_in} → ${neu.gilt_in}`);
    }
    if (alt.kursart !== neu.kursart) {
      gr.push(`Kursart ${alt.kursart} → ${neu.kursart}`);
    }
    if ((alt.svws_kurzbez ?? "") !== (neu.svws_kurzbez ?? "")) {
      gr.push(`KurzBez ${alt.svws_kurzbez ?? "–"} → ${neu.svws_kurzbez ?? "–"}`);
    }
    if ((alt.schiene ?? "") !== (neu.schiene ?? "")) {
      gr.push(`Schiene ${alt.schiene ?? "–"} → ${neu.schiene ?? "–"}`);
    }
    if (alt.doppel_kuerzel.join(",") !== neu.doppel_kuerzel.join(",")) {
      gr.push(`Doppelbesetzung ${alt.doppel_kuerzel.join("/") || "–"} → ${neu.doppel_kuerzel.join("/") || "–"}`);
    }
    // P1-14 & R7 & N9 & Z5: Unterjährige Zeitscheiben (Haupt- & Doppelbesetzung) und Deputatsabweichungen vollständig vergleichen
    if ((altZSig.get(neu.lerngruppe_id) ?? "") !== (neuZSig.get(neu.lerngruppe_id) ?? "")) {
      const neuScheiben = (neuSnap.zuteilungen ?? [])
        .filter((z) => z.lerngruppe_id === neu.lerngruppe_id)
        .map(
          (z) =>
            `${z.doppelbesetzung ? "Doppel " : ""}${z.person_kuerzel} (${z.gilt_ab}–${z.gilt_bis}, ${(z.deputat_ch / 100).toFixed(1)} Std.)`,
        )
        .join("; ");
      gr.push(`Zeitscheiben/Deputat geändert: ${neuScheiben || "unbesetzt"}`);
    }
    if (gr.length > 0) melde("geaendert", neu, alt.person_kuerzel, neu.person_kuerzel, gr.join(" · "));
  }

  for (const alt of altSnap.lerngruppen) {
    if (!neuById.has(alt.lerngruppe_id)) {
      melde("entfernt", alt, alt.person_kuerzel, null, "Lerngruppe entfallen seit Fassung");
    }
  }

  // P1-14: Klassenleitungen zwischen Fassung und aktuellem Stand ebenfalls vergleichen
  const klMap = (list: UvFassungSnapshot["klassenleitungen"] | undefined) => {
    const m = new Map<string, string[]>();
    for (const k of list ?? []) anhaengen(m, `${k.klasse}|${k.rolle}`, k.person_kuerzel);
    for (const kuerzel of m.values()) kuerzel.sort();
    return m;
  };
  const altKl = klMap(altSnap.klassenleitungen);
  const neuKl = klMap(neuSnap.klassenleitungen);
  const alleKlKeys = new Set([...altKl.keys(), ...neuKl.keys()]);
  for (const kKey of alleKlKeys) {
    const [klasse = "", rolle = "Leitung"] = kKey.split("|");
    const aStr = (altKl.get(kKey) ?? []).join("/");
    const nStr = (neuKl.get(kKey) ?? []).join("/");
    if (aStr === nStr) continue;
    aenderungen.push({
      typ: !aStr ? "neu" : !nStr ? "entfernt" : "geaendert",
      bereich: "Klassenleitung",
      lerngruppe_id: `KL:${klasse}:${rolle}`,
      fach_kuerzel: "KL",
      jahrgang: klasse.replace(/[A-Za-z]+$/, ""),
      bezeichnung: `${klasse} (${rolle})`,
      kursart: rolle,
      wochenstunden_ch: 0,
      alt_person_kuerzel: aStr || null,
      neu_person_kuerzel: nStr || null,
      detail: `Klassenleitung ${klasse} (${rolle}): ${aStr || "–"} → ${nStr || "–"}`,
    });
  }

  aenderungen.sort(
    (a, b) => a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"),
  );

  return {
    fassung_id: fRow.fassung_id,
    fassung_bezeichnung: fRow.bezeichnung,
    fassung_erstellt_am: fRow.erstellt_am,
    aenderungen,
    alt_snapshot: altSnap,
  };
}

// ---------------------------------------------------------------------------
// 2. Druckdaten: Fachschaftsvorlage, Einsatzmitteilung, Klassenübersicht, Rückmeldeblatt
// ---------------------------------------------------------------------------

/**
 * Druckblatt-Daten für eine Fachschaftsvorlage (Schritt 3).
 * Enthält bewusst KEINE Stunden einer Lehrkraft in anderen Fächern!
 */
export function berechneFachschaftsVorlageDaten(
  abzug: PlanAbzug,
  planId: string,
  fachId: string,
): {
  schulname: string;
  schuljahr: string;
  plan_halbjahr: string;
  fach: { fach_id: string; kuerzel: string; bezeichnung: string };
  lerngruppen: Array<{
    lerngruppe_id: string;
    jahrgang: string;
    bezeichnung: string;
    kursart: string;
    wochenstunden_ch: Centihours;
    gilt_in: string;
    schuelerzahl: number | null;
    kooperation: string;
    vorgaenger_kuerzel: string | null;
    vorbelegung_kuerzel: string | null;
    vorschlag_kuerzel: string | null;
    vorschlag_bemerkung: string | null;
    entscheidung_kuerzel: string | null;
  }>;
  qualifizierte_lehrkraefte: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    vorname: string;
    ist_platzhalter: boolean;
    rang_sek1: QualifikationsRang | null;
    rang_sek2: QualifikationsRang | null;
    abgang_hinweis: string | null;
  }>;
} {
  const ws = berechneUvWorkspace(abzug, planId, lokalesDatumDe());
  if (!ws) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);
  const f = abzug.faecher.find((x) => x.fach_id === fachId);
  if (!f) throw new Fachfehler(`Fach nicht gefunden: ${fachId}`, 404);

  const lgs = ws.lerngruppen
    .filter((l) => l.fach_id === fachId)
    .map((l) => ({
      ...felder(l, "lerngruppe_id", "jahrgang", "bezeichnung", "kursart", "wochenstunden_ch", "gilt_in"),
      ...felder(l, "schuelerzahl", "kooperation", "vorgaenger_kuerzel"),
      vorbelegung_kuerzel: l.vorbelegung?.person_kuerzel ?? null,
      vorschlag_kuerzel: l.vorschlag?.person_kuerzel ?? null,
      vorschlag_bemerkung: l.vorschlag?.bemerkung ?? null,
      entscheidung_kuerzel: l.entscheidung?.person_kuerzel ?? null,
    }));

  // Qualifizierte Lehrkräfte dieses Fachs – BEWUSST OHNE Stunden in anderen Fächern!
  const qualLehrkraefte = ws.lehrkraefte
    .filter((lk) => {
      const q = lk.qualifikationen_je_fach[fachId];
      return Boolean(q && (q.sek1 || q.sek2));
    })
    .map((lk) => {
      const q = lk.qualifikationen_je_fach[fachId]!;
      return {
        ...felder(lk, "person_id", "kuerzel", "name", "vorname", "ist_platzhalter"),
        rang_sek1: q.sek1,
        rang_sek2: q.sek2,
        // P1-18: Keine Abgangsdaten (weder rechnerisch noch angekündigte Versetzungen) an Fachschaften herausgeben
        abgang_hinweis: null,
      };
    })
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  return {
    schulname: abzug.schule_einstellung?.schulname ?? "Fachwerk",
    schuljahr: ws.schuljahr,
    plan_halbjahr: ws.plan.halbjahr,
    fach: { fach_id: f.fach_id, kuerzel: f.kuerzel, bezeichnung: f.bezeichnung },
    lerngruppen: lgs,
    qualifizierte_lehrkraefte: qualLehrkraefte,
  };
}

/** Schritt 6: Strukturierte Weg-1-Übergabeliste genau nach SVWS-Pflegereihenfolge (optional als Delta seit Fassung). */
export interface UebergabelisteDaten {
  schulname: string;
  schuljahr: string;
  plan_halbjahr: string;
  erstellt_am: string;
  uebungsdaten_aktiv: boolean;
  delta_seit_fassung: { fassung_id: string; bezeichnung: string; erstellt_am: string } | null;
  klassenleitungen: Array<{
    klasse: string;
    person_kuerzel: string;
    person_name: string;
    rolle: string;
  }>;
  kurse: Array<{
    lerngruppe_id: string;
    kurzbez: string;
    jahrgang: string;
    fach_kuerzel: string;
    kursart: string;
    wochenstunden_ch: Centihours;
    gilt_in: string;
    schiene: string;
    lehrkraft_kuerzel: string;
    lehrkraft_name: string;
    doppelbesetzung: string;
    hinweis: string;
  }>;
  klassenverband: Array<{
    lerngruppe_id: string;
    klasse: string;
    jahrgang: string;
    fach_kuerzel: string;
    wochenstunden_ch: Centihours;
    gilt_in: string;
    lehrkraft_kuerzel: string;
    lehrkraft_name: string;
    doppelbesetzung: string;
    hinweis: string;
  }>;
  aenderungen_gegenueber_vorschlag: Array<{
    fach_kuerzel: string;
    bezeichnung: string;
    jahrgang: string;
    vorjahr_kuerzel: string;
    vorschlag_kuerzel: string;
    entscheidung_kuerzel: string;
    begruendung: string;
  }>;
  aenderungen_seit_fassung: UvFassungAenderung[];
}

export function berechneWeg1Uebergabeliste(
  abzug: PlanAbzug,
  planId: string,
  optionen?: {
    seitFassungId?: string | null;
    zuteilungenOverride?: ZuteilungRec[];
    conn?: FachwerkConnection | FachwerkDb;
  },
): UebergabelisteDaten {
  const now = new Date();
  const jetzt = now.toISOString();
  const ws = berechneUvWorkspace(abzug, planId, lokalesDatumDe(now), {
    zuteilungenOverride: optionen?.zuteilungenOverride,
  });
  if (!ws) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  let deltaMeta: UebergabelisteDaten["delta_seit_fassung"] = null;
  let fassungsDiff: UvFassungAenderung[] = [];
  let filterIds: Set<string> | null = null;
  let deltaKlKeys: Set<string> | null = null;
  let entfernteKlEintraege: UebergabelisteDaten["klassenleitungen"] = [];
  let entfernteLgEintraege: UvFassungSnapshotZeile[] = [];

  if (optionen?.seitFassungId) {
    const diff = berechneUvFassungsDiff(abzug, planId, optionen.seitFassungId, optionen.zuteilungenOverride, {
      conn: optionen.conn,
    });
    deltaMeta = {
      fassung_id: diff.fassung_id,
      bezeichnung: diff.fassung_bezeichnung,
      erstellt_am: diff.fassung_erstellt_am,
    };
    fassungsDiff = diff.aenderungen;
    filterIds = new Set(
      diff.aenderungen.filter((a) => a.bereich !== "Klassenleitung").map((a) => a.lerngruppe_id),
    );
    deltaKlKeys = new Set(
      diff.aenderungen
        .filter((a) => a.bereich === "Klassenleitung")
        .map((a) => a.lerngruppe_id.replace(/^KL:/, "").replace(":", "|")),
    );
    entfernteKlEintraege = diff.aenderungen
      .filter((a) => a.bereich === "Klassenleitung" && a.typ === "entfernt")
      .map((a) => {
        const [, klasse = a.bezeichnung, rolle = a.kursart] = a.lerngruppe_id.split(":");
        return {
          klasse,
          person_kuerzel: "ENTFALLEN",
          person_name: `war ${a.alt_person_kuerzel ?? "–"}`,
          rolle,
        };
      });
    const entfernteIds = new Set(
      diff.aenderungen.filter((a) => a.bereich !== "Klassenleitung" && a.typ === "entfernt").map((a) => a.lerngruppe_id),
    );
    entfernteLgEintraege = diff.alt_snapshot.lerngruppen.filter((l) => entfernteIds.has(l.lerngruppe_id));
  }

  // 1. Klassenleitungen (im Delta-Modus auf geänderte/neue/entfallene Klassen gefiltert, P1-14)
  const klassenleitungen = [
    ...klassenleitungsEinsaetze(abzug, ws.plan.plan_id)
      .filter((e) => !deltaKlKeys || deltaKlKeys.has(`${e.detail}|${e.rolle}`))
      .map((e) => {
        const p = personById.get(e.person_id);
        return {
          klasse: e.detail,
          person_kuerzel: p?.kuerzel ?? e.person_id,
          person_name: p ? personName(p) : e.person_id,
          rolle: e.rolle,
        };
      }),
    ...entfernteKlEintraege,
  ].sort(nachKlasseUndRolle);

  const zielLgs = filterIds
    ? ws.lerngruppen.filter((l) => filterIds!.has(l.lerngruppe_id))
    : ws.lerngruppen;

  const formatDoppelUebergabe = (l: (typeof ws.lerngruppen)[number]) =>
    l.doppelbesetzungen
      .map((d) => {
        const zeit = d.gilt_ab > ws.paar_ab || d.gilt_bis < ws.paar_bis ? `, ${d.gilt_ab}–${d.gilt_bis}` : "";
        return `${d.person_kuerzel} (${(d.deputat_stunden_ch / 100).toFixed(1)}${zeit})`;
      })
      .join(", ");

  const formatHinweisUebergabe = (l: (typeof ws.lerngruppen)[number], inklKoop: boolean) => {
    const teile: string[] = [];
    if (l.hat_zeitwechsel) {
      teile.push(
        l.zeitscheiben
          .map((z) => `${z.person_kuerzel} ${z.gilt_ab}–${z.gilt_bis} (${(z.deputat_stunden_ch / 100).toFixed(1)} Std.)`)
          .join("; "),
      );
    } else if (l.wirksam && l.wirksam.deputat_stunden_ch !== l.wochenstunden_ch) {
      teile.push(`Deputat ${(l.wirksam.deputat_stunden_ch / 100).toFixed(1)} Std.`);
    }
    if (inklKoop && l.kooperation !== "nein") teile.push(l.kooperation);
    return teile.join(" · ");
  };

  const besetzung = (l: (typeof ws.lerngruppen)[number], inklKoop: boolean) => ({
    lehrkraft_kuerzel: l.wirksam?.person_kuerzel ?? "UNBESETZT",
    lehrkraft_name: l.wirksam?.person_name ?? "",
    doppelbesetzung: formatDoppelUebergabe(l),
    hinweis: formatHinweisUebergabe(l, inklKoop),
  });
  const entfalleneBesetzung = (l: UvFassungSnapshotZeile) => ({
    lehrkraft_kuerzel: "ENTFALLEN",
    lehrkraft_name: `war ${l.person_kuerzel ?? "unbesetzt"}`,
    doppelbesetzung: "",
    hinweis: "ENTFALLEN seit Fassung – im SVWS entfernen",
  });
  const istOberstufe = (l: UvFassungSnapshotZeile) => /^(EF|Q1|Q2)$/i.test(l.jahrgang);
  type UebergabeLg = Omit<
    UvFassungSnapshotZeile,
    "person_id" | "person_kuerzel" | "ebene" | "doppel_kuerzel" | "bemerkung"
  >;
  const kursZeile = (l: UebergabeLg) => ({
    lerngruppe_id: l.lerngruppe_id,
    kurzbez: l.svws_kurzbez || l.bezeichnung,
    ...felder(l, "jahrgang", "fach_kuerzel", "kursart", "wochenstunden_ch", "gilt_in"),
    schiene: l.schiene ?? "",
  });
  const klassenZeile = (l: UebergabeLg) => ({
    lerngruppe_id: l.lerngruppe_id,
    klasse: l.klassen_kuerzel || l.bezeichnung,
    jahrgang: l.jahrgang,
    fach_kuerzel: l.fach_kuerzel,
    wochenstunden_ch: l.wochenstunden_ch,
    gilt_in: l.gilt_in,
  });
  // 2. Kurse & Kurslehrkräfte (inkl. entfallener Kurse im Delta-Modus, P1-14, R7, N9)
  const kurse = [
    ...zielLgs
      .filter((l) => !l.ist_klassenverband || l.stufe === "Sek II")
      .map((l) => ({ ...kursZeile(l), ...besetzung(l, true) })),
    ...entfernteLgEintraege
      .filter((l) => !l.ist_klassenverband || istOberstufe(l))
      .map((l) => ({ ...kursZeile(l), ...entfalleneBesetzung(l) })),
  ].sort(
    (a, b) =>
      a.jahrgang.localeCompare(b.jahrgang, "de", { numeric: true }) ||
      a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") ||
      a.kurzbez.localeCompare(b.kurzbez, "de"),
  );

  // 3. Fachlehrkräfte im Klassenverband (inkl. entfallener Lerngruppen im Delta-Modus, P1-14)
  const klassenverband = [
    ...zielLgs
      .filter((l) => l.ist_klassenverband && l.stufe !== "Sek II")
      .map((l) => ({ ...klassenZeile(l), ...besetzung(l, false) })),
    ...entfernteLgEintraege
      .filter((l) => l.ist_klassenverband && !istOberstufe(l))
      .map((l) => ({ ...klassenZeile(l), ...entfalleneBesetzung(l) })),
  ].sort(
    (a, b) =>
      a.klasse.localeCompare(b.klasse, "de", { numeric: true }) ||
      a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de"),
  );

  // 4. Abweichungen gegenüber Fachschaftsvorschlag und Vorjahr (P2-23: ohne interne SL-Freitextbegründung ans Sekretariat)
  const aenderungenGegenueberVorschlag = ws.lerngruppen
    .map((l) => {
      const gruende: string[] = [];
      if (l.vorschlag && l.wirksam && l.vorschlag.person_id !== l.wirksam.person_id) {
        gruende.push("Abweichung vom Fachschaftsvorschlag");
      }
      if (l.vorgaenger_kuerzel && l.wirksam && l.vorgaenger_kuerzel !== l.wirksam.person_kuerzel) {
        gruende.push("Lehrkraftwechsel gegenüber Vorjahr");
      }
      return {
        fach_kuerzel: l.fach_kuerzel,
        bezeichnung: l.bezeichnung,
        jahrgang: l.jahrgang,
        vorjahr_kuerzel: l.vorgaenger_kuerzel ?? "–",
        vorschlag_kuerzel: l.vorschlag?.person_kuerzel ?? "–",
        entscheidung_kuerzel: l.wirksam?.person_kuerzel ?? "–",
        begruendung: gruende.join(" · "),
      };
    })
    .filter((zeile) => zeile.begruendung !== "");

  return {
    schulname: abzug.schule_einstellung?.schulname ?? "Fachwerk",
    schuljahr: ws.schuljahr,
    plan_halbjahr: ws.plan.halbjahr,
    erstellt_am: jetzt,
    uebungsdaten_aktiv: abzug.schule_einstellung?.uebungsdaten_aktiv ?? false,
    delta_seit_fassung: deltaMeta,
    klassenleitungen,
    kurse,
    klassenverband,
    aenderungen_gegenueber_vorschlag: aenderungenGegenueberVorschlag,
    aenderungen_seit_fassung: fassungsDiff,
  };
}

function csvCell(val: string | number | null | undefined): string {
  let s = val === null || val === undefined ? "" : String(val);
  // P2-5: Schutz gegen CSV-/Excel-Formel-Injection (auch nach führenden Leerzeichen / NBSP / Fullwidth-Zeichen)
  const trimmedStart = s.replace(/^[\s\u00A0\uFEFF]+/, "");
  if (/^[=+\-@\t\r\uFF1D\uFF0B\uFF0D\uFF20]/.test(trimmedStart) || /^[\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[;"\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Erzeugt Weg 1 Übergabeliste als sauberes Semikolon-CSV (UTF-8 mit BOM für deutsches Excel/LibreOffice). */
export function erzeugeWeg1UebergabelisteCsv(daten: UebergabelisteDaten): string {
  const lines: string[] = [];
  const zeile = (...zellen: Array<string | null>) => lines.push(zellen.map(csvCell).join(";"));
  const std = (ch: Centihours) => (ch / 100).toFixed(2).replace(".", ",");
  const kopf = ["Bereich", "Klasse/KurzBez", "Jahrgang", "Fach", "Kursart/Rolle", "Std", "Halbjahre", "Schiene"];
  zeile(...kopf, "Lehrkraft", "Name", "Doppelbesetzung", "Hinweis");

  for (const kl of daten.klassenleitungen) {
    zeile("1_Klassenleitung", kl.klasse, "", "", kl.rolle, "", "beide", "", kl.person_kuerzel, kl.person_name, "", "");
  }
  const besetzung = (l: UebergabelisteDaten["kurse"][number] | UebergabelisteDaten["klassenverband"][number]) =>
    [l.lehrkraft_kuerzel, l.lehrkraft_name, l.doppelbesetzung, l.hinweis] as const;
  for (const k of daten.kurse) {
    const kurs = [k.kurzbez, k.jahrgang, k.fach_kuerzel, k.kursart, std(k.wochenstunden_ch), k.gilt_in, k.schiene];
    zeile("2_Kurs", ...kurs, ...besetzung(k));
  }
  for (const kv of daten.klassenverband) {
    const klasse = [kv.klasse, kv.jahrgang, kv.fach_kuerzel, "Klassenverband", std(kv.wochenstunden_ch), kv.gilt_in, ""];
    zeile("3_Klassenverband", ...klasse, ...besetzung(kv));
  }
  // N9: Abschnitt 4 (Änderungsliste) analog zum Excel-Blatt 4 auch in der CSV-Ausgabe mitführen
  const aenderung = (
    a: { bezeichnung: string; jahrgang: string; fach_kuerzel: string },
    [art, stunden, lehrkraft, vorher, grund]: [string, string, string, string, string],
  ) => {
    const lg = [a.bezeichnung, a.jahrgang, a.fach_kuerzel];
    zeile("4_Aenderungsliste", ...lg, art, stunden, "", "", lehrkraft, vorher, "", grund);
  };
  if (daten.delta_seit_fassung) {
    for (const a of daten.aenderungen_seit_fassung) {
      const vorher = `Vorher: ${a.alt_person_kuerzel ?? "–"}`;
      aenderung(a, [a.typ, std(a.wochenstunden_ch), a.neu_person_kuerzel ?? "–", vorher, a.detail]);
    }
  } else {
    for (const a of daten.aenderungen_gegenueber_vorschlag) {
      const vorher = `Vorjahr: ${a.vorjahr_kuerzel} / FS: ${a.vorschlag_kuerzel}`;
      aenderung(a, ["Abweichung", "", a.entscheidung_kuerzel, vorher, a.begruendung]);
    }
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------
// 3. Einheitlicher Rückkontroll-Abgleich & Übergang Planung -> gültig (Weg 1)
// ---------------------------------------------------------------------------

export interface RueckkontrolleEintrag {
  status: "ok" | "abweichende_lehrkraft" | "abweichende_stunden" | "fehlt_im_svws" | "neu_im_svws";
  bereich: "Kurs" | "Klassenverband" | "Klassenleitung";
  schluessel: string;
  bezeichnung: string;
  fach_kuerzel: string;
  jahrgang: string;
  uv_lehrkraft: string | null;
  svws_lehrkraft: string | null;
  uv_stunden_ch: Centihours | null;
  svws_stunden_ch: Centihours | null;
  detail: string;
}

export interface RueckkontrolleBericht {
  uv_plan_id: string;
  uv_halbjahr: string;
  paket_halbjahr: string;
  paket_schule: string;
  vollstaendig_abgestimmt: boolean;
  zaehler: {
    gesamt: number;
    ok: number;
    abweichende_lehrkraft: number;
    abweichende_stunden: number;
    fehlt_im_svws: number;
    neu_im_svws: number;
  };
  eintraege: RueckkontrolleEintrag[];
}

function normKey(s: string | null | undefined): string {
  return (s ?? "").trim().toUpperCase().replace(/\s+/g, "");
}

/** Bereich, Anzeigename und Abgleichsschlüssel einer Lerngruppe (UV wie SVWS nach denselben Regeln). */
function abgleichsZuordnung(
  lg: Pick<LerngruppeRec, "kursart" | "bezeichnung" | "jahrgang" | "klassen_kuerzel" | "svws_kurzbez">,
  stufe: string | null | undefined,
  fachKrz: string,
): { bereich: "Kurs" | "Klassenverband"; bezeichnung: string; schluessel: string } {
  if (istKlassenverbandKursart(lg.kursart) && stufe !== "Sek II") {
    const bezeichnung = lg.klassen_kuerzel || lg.bezeichnung;
    return { bereich: "Klassenverband", bezeichnung, schluessel: `KV|${normKey(bezeichnung)}|${normKey(fachKrz)}` };
  }
  const bezeichnung = lg.svws_kurzbez || lg.bezeichnung;
  const jahrgang = normKey(kanonischerJahrgang(lg.jahrgang));
  return { bereich: "Kurs", bezeichnung, schluessel: `K|${normKey(bezeichnung)}|${normKey(fachKrz)}|${jahrgang}` };
}

function planFachKuerzel(abzug: PlanAbzug, aufgabeId: string): { fachKrz: string; stufe: string | null | undefined } {
  const aufg = abzug.aufgaben.find((a) => a.aufgabe_id === aufgabeId);
  const f = aufg?.fach_id ? abzug.faecher.find((x) => x.fach_id === aufg.fach_id) : undefined;
  return { fachKrz: (f?.kuerzel ?? "?").toUpperCase(), stufe: aufg?.stufe };
}

/** Lerngruppen des Pakets mit echtem Bedarf samt Fachkürzel für den Abgleich. */
function abzugleichendePaketLerngruppen(paket: ImportPaketV1) {
  return paket.lerngruppen
    .filter((slg) => !slg.scheingruppe_ohne_bedarf && slg.wochenstunden_ch > 0)
    .map((slg) => ({ slg, fachKrz: (slg.fach_statistik_krz || slg.fach_krz).trim().toUpperCase() }));
}
/**
 * Vergleicht ein SVWS-Importpaket Zeile für Zeile gegen einen geplanten/entschiedenen UV-Plan
 * (Weg 1 Rückkontroll-Abgleich, rein lesend – verändert die Datenbank nicht!).
 */
export function vergleicheImportPaketMitUvPlan(
  abzug: PlanAbzug,
  uvPlanId: string,
  paket: ImportPaketV1,
): RueckkontrolleBericht {
  const paar = ermittleJahrespaar(abzug, uvPlanId);
  if (!paar) throw new Fachfehler(`UV-Planstand nicht gefunden: ${uvPlanId}`, 404);

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const uvKuerzel = (pid: string) => personById.get(pid)?.kuerzel.trim().toUpperCase() ?? pid;
  const svwsLehrerKrz = new Map(paket.personen.map((p) => [p.svws_id, p.kuerzel.trim().toUpperCase()]));
  const svwsKuerzel = (id: number) => svwsLehrerKrz.get(id) ?? `#${id}`;

  // UV-Bestand im Ziel-Halbjahr aufbauen (P1-15: alle Teilgruppen + Doppelbesetzungen + Deputat vergleichen!)
  const uvLgs = holeJahrespaarLerngruppen(abzug, paar).filter(
    (l) => giltLerngruppeImPlan(l, paar.plan) && l.wochenstunden_ch > 0 && l.kooperation !== "Kurs an Partnerschule",
  );
  const wirksamUv = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id);
  type Besetzung = { kuerzel: string; depCh: Centihours; doppel: boolean };
  const uvBesetzungByLg = new Map<string, Besetzung[]>();
  for (const { lerngruppe: lg, zuteilung: z } of wirksamUv) {
    const eintrag = { kuerzel: uvKuerzel(z.person_id), depCh: z.deputat_stunden_ch, doppel: z.doppelbesetzung };
    anhaengen(uvBesetzungByLg, lg.lerngruppe_id, eintrag);
  }

  type NormLg = ReturnType<typeof abgleichsZuordnung> & {
    fachKrz: string;
    jahrgang: string;
    lehrkraft: string | null;
    stundenCh: Centihours;
    deputatCh: Centihours;
    doppel: string[];
  };
  const buildNormLg = (
    lg: Parameters<typeof abgleichsZuordnung>[0] & { wochenstunden_ch: Centihours },
    stufe: string | null | undefined,
    fachKrz: string,
    besetzung: Besetzung[],
  ): NormLg => {
    const haupt = besetzung.filter((b) => !b.doppel).sort((a, b) => a.kuerzel.localeCompare(b.kuerzel));
    return {
      ...abgleichsZuordnung(lg, stufe, fachKrz),
      fachKrz,
      jahrgang: kanonischerJahrgang(lg.jahrgang),
      lehrkraft: haupt.length > 0 ? haupt.map((h) => h.kuerzel).join("+") : null,
      stundenCh: lg.wochenstunden_ch,
      deputatCh: haupt.length > 0 ? haupt.reduce((acc, h) => acc + h.depCh, 0) : lg.wochenstunden_ch,
      doppel: besetzung
        .filter((b) => b.doppel)
        .map((d) => `${d.kuerzel}:${d.depCh}`)
        .sort(),
    };
  };

  const uvBuckets = new Map<string, NormLg[]>();
  for (const lg of uvLgs) {
    const { fachKrz, stufe } = planFachKuerzel(abzug, lg.aufgabe_id);
    const norm = buildNormLg(lg, stufe, fachKrz, uvBesetzungByLg.get(lg.lerngruppe_id) ?? []);
    anhaengen(uvBuckets, norm.schluessel, norm);
  }

  const svwsBuckets = new Map<string, NormLg[]>();
  for (const { slg, fachKrz } of abzugleichendePaketLerngruppen(paket)) {
    const besetzung = slg.zuteilungen.map((z) => ({
      kuerzel: svwsKuerzel(z.svws_lehrer_id),
      depCh: z.deputat_stunden_ch,
      doppel: Boolean(z.doppelbesetzung),
    }));
    const norm = buildNormLg(slg, slg.stufe, fachKrz, besetzung);
    anhaengen(svwsBuckets, norm.schluessel, norm);
  }

  const eintraege: RueckkontrolleEintrag[] = [];
  const formatLkMitDoppel = (n: NormLg): string | null => {
    if (!n.lehrkraft && n.doppel.length === 0) return null;
    const dStr = n.doppel.map((d) => d.split(":")[0]).join(",");
    return dStr ? `${n.lehrkraft ?? "unbesetzt"} (+${dStr})` : n.lehrkraft;
  };

  const std = (ch: Centihours) => (ch / 100).toFixed(1);
  const alleKeys = new Set([...uvBuckets.keys(), ...svwsBuckets.keys()]);
  for (const key of alleKeys) {
    const uvList = [...(uvBuckets.get(key) ?? [])];
    const svList = [...(svwsBuckets.get(key) ?? [])];
    const mehrteilig = uvList.length > 1 || svList.length > 1;
    let teilIdx = 0;
    const melde = (
      status: RueckkontrolleEintrag["status"],
      uv: NormLg | null,
      sv: NormLg | null,
      detail: (uvLabel: string | null, svLabel: string | null) => string,
    ) => {
      teilIdx += 1;
      const lg = (uv ?? sv)!;
      const uvLabel = uv ? formatLkMitDoppel(uv) : null;
      const svLabel = sv ? formatLkMitDoppel(sv) : null;
      eintraege.push({
        status,
        bereich: lg.bereich,
        schluessel: mehrteilig ? `${key}#${teilIdx}` : key,
        bezeichnung: lg.bezeichnung,
        fach_kuerzel: lg.fachKrz,
        jahrgang: lg.jahrgang,
        uv_lehrkraft: uvLabel,
        svws_lehrkraft: svLabel,
        uv_stunden_ch: uv?.stundenCh ?? null,
        svws_stunden_ch: sv?.stundenCh ?? null,
        detail: detail(uvLabel, svLabel),
      });
    };

    // 1. Exakte Treffer (Multimenge) abgleichen
    const restUv: NormLg[] = [];
    for (const uv of uvList) {
      const exactIdx = svList.findIndex(
        (sv) =>
          sv.lehrkraft === uv.lehrkraft &&
          Math.abs(sv.stundenCh - uv.stundenCh) <= 1 &&
          Math.abs(sv.deputatCh - uv.deputatCh) <= 1 &&
          sv.doppel.join(",") === uv.doppel.join(","),
      );
      if (exactIdx >= 0) {
        melde("ok", uv, svList.splice(exactIdx, 1)[0]!, () => "Übereinstimmend");
      } else {
        restUv.push(uv);
      }
    }

    // 2. Verbleibende paarweise gegeneinander abgleichen (Abweichungen bei Lehrkraft, Doppelbesetzung oder Stunden)
    const paarAnzahl = Math.min(restUv.length, svList.length);
    for (let i = 0; i < paarAnzahl; i++) {
      const uv = restUv[i]!;
      const sv = svList[i]!;
      if (uv.lehrkraft !== sv.lehrkraft || uv.doppel.join(",") !== sv.doppel.join(",")) {
        melde(
          "abweichende_lehrkraft",
          uv,
          sv,
          (u, s) => `Besetzung weicht ab: UV = ${u ?? "unbesetzt"} vs. SVWS = ${s ?? "unbesetzt"}.`,
        );
      } else {
        const beide = (n: NormLg) => `${std(n.stundenCh)}/${std(n.deputatCh)} Std.`;
        melde(
          "abweichende_stunden",
          uv,
          sv,
          () => `Stunden/Deputat weichen ab: UV = ${beide(uv)} vs. SVWS = ${beide(sv)}`,
        );
      }
    }

    // 3. Überschüssige UV-Gruppen → fehlt_im_svws
    for (const uv of restUv.slice(paarAnzahl)) {
      melde(
        "fehlt_im_svws",
        uv,
        null,
        (u) => `In UV geplant (${u ?? "unbesetzt"}, ${std(uv.stundenCh)} Std.), im SVWS-Paket nicht gefunden.`,
      );
    }

    // 4. Überschüssige SVWS-Gruppen (z. B. zusätzliche Teilgruppe) → neu_im_svws
    for (const sv of svList.slice(paarAnzahl)) {
      melde(
        "neu_im_svws",
        null,
        sv,
        (_, s) => `Im SVWS vorhanden (${s ?? "unbesetzt"}, ${std(sv.stundenCh)} Std.), in UV nicht geplant.`,
      );
    }
  }

  // Klassenleitungen (Leitung UND Stellvertretung, P1-15) ebenfalls gegenprüfen
  const uvKlMap = new Map<string, string[]>();
  for (const e of klassenleitungsEinsaetze(abzug, paar.plan.plan_id)) {
    anhaengen(uvKlMap, `${normKey(e.detail)}|${e.rolle}`, uvKuerzel(e.person_id));
  }
  const svKlMap = new Map<string, string[]>();
  for (const kl of paket.klassenleitungen) {
    anhaengen(svKlMap, `${normKey(kl.klassen_kuerzel)}|${kl.rolle}`, svwsKuerzel(kl.svws_lehrer_id));
  }
  const alleKl = new Set([...uvKlMap.keys(), ...svKlMap.keys()]);
  for (const klComposite of alleKl) {
    const [klKey = "", rolle = "Leitung"] = klComposite.split("|");
    const uvK = (uvKlMap.get(klComposite) ?? []).sort().join("/") || null;
    const svK = (svKlMap.get(klComposite) ?? []).sort().join("/") || null;
    const schluessel = rolle === "Leitung" ? `KL|${klKey}` : `KL|${klKey}|${rolle}`;
    const bez = rolle === "Leitung" ? klKey : `${klKey} (${rolle})`;
    const [status, detail]: [RueckkontrolleEintrag["status"], string] =
      uvK === svK
        ? ["ok", `Klassenleitung (${rolle}) übereinstimmend`]
        : !svK
          ? ["fehlt_im_svws", `Klassenleitung ${bez} (${uvK}) fehlt im SVWS.`]
          : !uvK
            ? ["neu_im_svws", `Klassenleitung ${bez} (${svK}) neu im SVWS.`]
            : ["abweichende_lehrkraft", `Klassenleitung ${bez} weicht ab: UV = ${uvK} vs. SVWS = ${svK}.`];
    eintraege.push({
      status,
      bereich: "Klassenleitung",
      schluessel,
      bezeichnung: bez,
      fach_kuerzel: "KL",
      jahrgang: klKey.replace(/[A-Z]+$/i, ""),
      uv_lehrkraft: uvK,
      svws_lehrkraft: svK,
      uv_stunden_ch: null,
      svws_stunden_ch: null,
      detail,
    });
  }

  const reihenfolge = [
    "abweichende_lehrkraft",
    "fehlt_im_svws",
    "abweichende_stunden",
    "neu_im_svws",
    "ok",
  ] satisfies Array<RueckkontrolleEintrag["status"]>;
  const prio = (e: RueckkontrolleEintrag) => reihenfolge.indexOf(e.status);
  eintraege.sort((a, b) => prio(a) - prio(b) || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const anzahl = (status: RueckkontrolleEintrag["status"]) => eintraege.filter((e) => e.status === status).length;
  const zaehler = {
    gesamt: eintraege.length,
    ok: anzahl("ok"),
    abweichende_lehrkraft: anzahl("abweichende_lehrkraft"),
    abweichende_stunden: anzahl("abweichende_stunden"),
    fehlt_im_svws: anzahl("fehlt_im_svws"),
    neu_im_svws: anzahl("neu_im_svws"),
  };

  return {
    uv_plan_id: paar.plan.plan_id,
    uv_halbjahr: paar.plan.halbjahr,
    paket_halbjahr: paket.abschnitt.halbjahr,
    paket_schule: paket.schule.bezeichnung,
    vollstaendig_abgestimmt: zaehler.ok === zaehler.gesamt,
    zaehler,
    eintraege,
  };
}

/** Bereinigt ein gespeichertes JSON; null, wenn nichts zu ändern oder das JSON unlesbar ist (dann nicht anfassen). */
function bereinigeJson<T>(json: string | null, bereinige: (wert: T) => boolean): string | null {
  if (!json) return null;
  try {
    const wert = JSON.parse(json) as T;
    return bereinige(wert) ? JSON.stringify(wert) : null;
  } catch {
    return null;
  }
}

/** Setzt vorhandene Freitext-Bemerkungen der Zeilen auf null; liefert, ob sich etwas geändert hat. */
function leereBemerkungen(zeilen: Array<{ bemerkung?: string | null } | null>): boolean {
  let geaendert = false;
  for (const z of zeilen) {
    if (z && typeof z === "object" && z.bemerkung) {
      z.bemerkung = null;
      geaendert = true;
    }
  }
  return geaendert;
}

/**
 * Modus „Übergang Planung → gültig inkl. Rückkontrolle“ (UI/UX-Konzept 4.6, P0-1, P0-2, P1-16, P1-19, P2-18):
 * 1. Prüft offene Abweichungen (409 UEBERGANG_ABWEICHUNGEN_OFFEN ohne explizite Bestätigung aller offenen Schlüssel).
 * 2. Erzeugt genau ein VACUUM-INTO-Vorab-Backup.
 * 3. Führt atomar in EINER BEGIN-IMMEDIATE-Transaktion aus:
 *    - UV-Fassung (ohne temporäre Freitext-Bemerkungen) sichern
 *    - Geplante `beide`-Lerngruppen auf ein noch geplantes Partner-Halbjahr umhängen; abgelöste geplante Zeilen dieses
 *      Halbjahrs entfernen (nach Zuordnung/Sicherung von Vorgänger-/Wunsch-Verweisen), damit keine Verdopplung entsteht
 *    - Offene Delta-Varianten dieses Planstands aufräumen
 *    - Planstand auf `gültig` umstellen und Klärungsnotizen/Bemerkungen bereinigen
 *    - SVWS-Importpaket übernehmen (scheitert der Import, rollt ALLES zurück!)
 */
export function uebernehmePlanungZuGueltig(
  conn: FachwerkConnection,
  paket: ImportPaketV1,
  params: {
    uv_plan_id: string;
    backup_dir: string;
    benutzer_kennung: string;
    uebungsdaten?: boolean;
    bestaetige_abweichungen?: string[];
  },
): {
  planId: string;
  fassung_id: string;
  backupPath: string | null;
  rueckkontrolle: RueckkontrolleBericht;
  personen: number;
  lerngruppen: number;
  zuteilungen: number;
  abgeloesteGeplanteLerngruppen: number;
  umgehaengtePartnerLerngruppen: number;
} {
  const abzugVor = ladePlanAbzugAusDb(conn.db);
  const paar = ermittleJahrespaar(abzugVor, params.uv_plan_id);
  if (!paar) throw new Fachfehler(`UV-Planstand nicht gefunden: ${params.uv_plan_id}`, 404);
  if (!paar.ist_planung) {
    throw new Fachfehler("Übergang „Planung → gültig“ ist nur für Planstände im Status „Planung“ zulässig.", 400);
  }
  if (paar.plan.halbjahr !== paket.abschnitt.halbjahr) {
    throw new Fachfehler(
      `Halbjahr im Paket (${paket.abschnitt.halbjahr}) passt nicht zum gewählten Planungs-Planstand (${paar.plan.halbjahr}).`,
      400,
    );
  }

  const rueckkontrolle = vergleicheImportPaketMitUvPlan(abzugVor, paar.plan.plan_id, paket);
  const offeneSchluessel = rueckkontrolle.eintraege
    .filter((e) => e.status !== "ok")
    .map((e) => e.schluessel);

  // P1-16: Bei offenen Abweichungen muss jede Abweichung ausdrücklich bestätigt sein
  if (offeneSchluessel.length > 0) {
    const bestaetigt = new Set(params.bestaetige_abweichungen ?? []);
    const unbestaetigt = offeneSchluessel.filter((k) => !bestaetigt.has(k));
    if (unbestaetigt.length > 0) {
      throw new Fachfehler(
        `${unbestaetigt.length} offene Abweichung(en) zwischen UV-Planung und SVWS-Paket müssen vor dem Übergang ausdrücklich bestätigt werden.`,
        409,
        "UEBERGANG_ABWEICHUNGEN_OFFEN",
        {
          offene_schluessel: unbestaetigt,
          anzahl_offen: offeneSchluessel.length,
        },
      );
    }
  }

  // Genau ein verifiziertes Vorab-Backup vor der atomaren Transaktion anlegen
  const backupPath = legeVorabBackupAn(conn, params.backup_dir, "vor-uebergang-planung", 30);

  // Zuordnungstabelle geplante LG -> eindeutige künftige importierte LG (für Vorgänger-/Wunsch-Erhalt)
  const svwsKeyZuImportLgId = new Map<string, string[]>();
  for (const { slg, fachKrz } of abzugleichendePaketLerngruppen(paket)) {
    const { schluessel } = abgleichsZuordnung(slg, slg.stufe, fachKrz);
    anhaengen(svwsKeyZuImportLgId, schluessel, `LG_${paar.plan.plan_id}_${slg.svws_key}`);
  }

  const jetzt = new Date().toISOString();
  const fassungId = newId("UVF");
  const fassungBez = `Stand vor Übergang Planung → gültig (${paket.abschnitt.halbjahr})`;
  const snapshot = erstelleUvSnapshot(abzugVor, paar.plan.plan_id, fassungBez, jetzt);

  // P0-2 & N11: Gesamter Übergang atomar in EINER BEGIN-IMMEDIATE-Transaktion (inkl. Live-Statusprüfung gegen Doppelklick!)
  return withImmediateTransaction(conn.sqlite, () => {
    const planId = paar.plan.plan_id;
    const livePlan = conn.sqlite
      .prepare(`SELECT art FROM planstand WHERE plan_id = ?`)
      .get(planId) as { art: string } | undefined;
    if (!livePlan || livePlan.art !== "Planung") {
      throw new Fachfehler(
        `Planstand ${planId} ist bereits im Status „${livePlan?.art ?? "unbekannt"}“ – Übergang abgebrochen.`,
        409,
        "PLANSTAND_BEREITS_GUELTIG",
      );
    }
    const partner = paar.partner?.art === "Planung" ? paar.partner : null;

    // 1. Unveränderliche UV-Fassung sichern (ohne temporäre Freitext-Bemerkungen, P1-19)
    const backupDatei = backupPath ? path.basename(backupPath) : null;
    speichereFassung(conn, fassungId, snapshot, backupDatei, params.benutzer_kennung);

    // 2. P0-1: Geplante Lerngruppen dieses Halbjahrs ablösen (Partner-Planung ggf. sauber bewahren!)
    const geplanteLgsImPlan = conn.sqlite
      .prepare(
        `SELECT lerngruppe_id, aufgabe_id, jahrgang, bezeichnung, kursart, gilt_in, klassen_kuerzel, svws_kurzbez
         FROM lerngruppe WHERE plan_id = ? AND zeilenart = 'geplant'`,
      )
      .all(planId) as Array<
      Pick<
        LerngruppeRec,
        | "lerngruppe_id"
        | "aufgabe_id"
        | "jahrgang"
        | "bezeichnung"
        | "kursart"
        | "gilt_in"
        | "klassen_kuerzel"
        | "svws_kurzbez"
      >
    >;

    let umgehaengtePartnerLerngruppen = 0;
    const zuLoeschendeLgIds: string[] = [];
    const altZuNeuLgMap = new Map<string, string>();

    const partnerGiltIn = partner?.halbjahr.endsWith("-2") ? "nur 2. HJ" : "nur 1. HJ";

    for (const lg of geplanteLgsImPlan) {
      if (partner && (lg.gilt_in === "beide" || lg.gilt_in === partnerGiltIn)) {
        // Für das noch in Planung befindliche Partner-Halbjahr auf dessen plan_id umhängen
        conn.sqlite
          .prepare(`UPDATE lerngruppe SET plan_id = ?, gilt_in = ? WHERE lerngruppe_id = ?`)
          .run(partner.plan_id, partnerGiltIn, lg.lerngruppe_id);

        // Zuteilungen dieser Lerngruppe sauber auf den Zeitraum des Partner-Halbjahrs zuschneiden
        const zRows = conn.sqlite
          .prepare(`SELECT * FROM zuteilung WHERE lerngruppe_id = ?`)
          .all(lg.lerngruppe_id) as Array<{ gilt_ab: string; gilt_bis: string }>;
        conn.sqlite.prepare(`DELETE FROM zuteilung WHERE lerngruppe_id = ?`).run(lg.lerngruppe_id);
        const insZut = conn.sqlite.prepare(
          `INSERT OR REPLACE INTO zuteilung
           (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, bemerkung, erfasst_quelle, stand)
           VALUES (@lerngruppe_id, @person_id, @ebene, @gilt_ab, @gilt_bis, @wochenstunden_ch, @deputat_stunden_ch,
                   @doppelbesetzung, @zeilenart, @bemerkung, @erfasst_quelle, @stand)`,
        );
        for (const z of zRows) {
          if (z.gilt_bis < partner.gilt_ab || z.gilt_ab > partner.gilt_bis) continue;
          const neuAb = z.gilt_ab < partner.gilt_ab ? partner.gilt_ab : z.gilt_ab;
          const neuBis = z.gilt_bis > partner.gilt_bis ? partner.gilt_bis : z.gilt_bis;
          if (neuAb > neuBis) continue;
          insZut.run({ ...z, gilt_ab: neuAb, gilt_bis: neuBis });
        }
        umgehaengtePartnerLerngruppen += 1;
      } else {
        zuLoeschendeLgIds.push(lg.lerngruppe_id);
        const { fachKrz, stufe } = planFachKuerzel(abzugVor, lg.aufgabe_id);
        const matches = svwsKeyZuImportLgId.get(abgleichsZuordnung(lg, stufe, fachKrz).schluessel);
        if (matches?.length === 1) altZuNeuLgMap.set(lg.lerngruppe_id, matches[0]!);
      }
    }

    // Vorgänger- und Wunsch-Verweise aus anderen Plänen merken, vor dem Löschen lösen und nach Import umbiegen
    const vorgaengerUmhaengen: Array<{ kindLgId: string; zielImportLgId: string }> = [];
    const wunschUmhaengen: Array<{ wunschId: string; zielImportLgId: string }> = [];
    const selKinder = conn.sqlite.prepare(`SELECT lerngruppe_id FROM lerngruppe WHERE vorgaenger_id = ?`);
    const selWuensche = conn.sqlite.prepare(`SELECT wunsch_id FROM wunsch WHERE lerngruppe_id = ?`);
    const clrVorg = conn.sqlite.prepare(`UPDATE lerngruppe SET vorgaenger_id = NULL WHERE vorgaenger_id = ?`);
    const clrWunsch = conn.sqlite.prepare(`UPDATE wunsch SET lerngruppe_id = NULL WHERE lerngruppe_id = ?`);
    const delLg = conn.sqlite.prepare(`DELETE FROM lerngruppe WHERE lerngruppe_id = ?`);

    for (const lgId of zuLoeschendeLgIds) {
      const ziel = altZuNeuLgMap.get(lgId);
      if (ziel) {
        for (const row of selKinder.all(lgId) as Array<{ lerngruppe_id: string }>) {
          if (!zuLoeschendeLgIds.includes(row.lerngruppe_id)) {
            vorgaengerUmhaengen.push({ kindLgId: row.lerngruppe_id, zielImportLgId: ziel });
          }
        }
        for (const row of selWuensche.all(lgId) as Array<{ wunsch_id: string }>) {
          wunschUmhaengen.push({ wunschId: row.wunsch_id, zielImportLgId: ziel });
        }
      }
      clrVorg.run(lgId);
      clrWunsch.run(lgId);
      delLg.run(lgId);
    }

    // Geplante Planungs-Hilfszeilen (Bedarf, Kapazität, Jahrgangsgerüst, SVWS-Klassenleitung) dieses Halbjahrs
    // ablösen, damit der SVWS-Ist-Import die verbindlichen Werte des gültigen Halbjahrs trägt (manuelle GVP-Aufgaben bleiben!).
    for (const tabelle of ["bedarf", "kapazitaet", "jahrgangsgeruest"]) {
      conn.sqlite.prepare(`DELETE FROM ${tabelle} WHERE plan_id = ? AND zeilenart = 'geplant'`).run(planId);
    }
    conn.sqlite
      .prepare(
        `DELETE FROM einsatz
         WHERE plan_id = ? AND zeilenart = 'geplant'
           AND aufgabe_id IN (SELECT aufgabe_id FROM aufgabe WHERE art = 'Klassenleitung')`,
      )
      .run(planId);

    // P2-18 & R9: Offene Delta-Varianten dieses Planstands UND seines gekoppelten Partner-Halbjahrs sauber entfernen
    // (Varianten erfordern ein vollständig offenes Planungs-Jahrespaar, sodass keine verwaisten Partner-Varianten bleiben).
    const variantenBasisIds = paar.partner ? [planId, paar.partner.plan_id] : [planId];
    const alteVarianten = variantenBasisIds.flatMap(
      (bid) =>
        conn.sqlite
          .prepare(`SELECT plan_id FROM planstand WHERE art = 'Variante' AND basis_plan_id = ?`)
          .all(bid) as Array<{ plan_id: string }>,
    );
    for (const v of alteVarianten) {
      const vaIds = conn.sqlite
        .prepare(`SELECT aenderung_id FROM variante_aenderung WHERE variante_plan_id = ?`)
        .all(v.plan_id) as Array<{ aenderung_id: string }>;
      for (const va of vaIds) {
        conn.sqlite
          .prepare(
            `UPDATE aenderungsprotokoll
             SET neu_wert_json = json_remove(neu_wert_json, '$.begruendung')
             WHERE aktion = 'variante_delta_hinzugefuegt' AND datensatz_id = ?`,
          )
          .run(va.aenderung_id);
      }
      conn.sqlite.prepare(`DELETE FROM variante_aenderung WHERE variante_plan_id = ?`).run(v.plan_id);
      conn.sqlite.prepare(`DELETE FROM planstand WHERE plan_id = ?`).run(v.plan_id);
    }

    // Bestands-Fachrahmen vom übergehenden Plan auf den verbleibenden Planungs-Partner mitnehmen,
    // falls Altbestände nur im 1. HJ hinterlegt waren (INSERT OR IGNORE bewahrt Partner-Werte).
    let uebernommenePartnerFachrahmen = 0;
    if (partner) {
      const frRes = conn.sqlite
        .prepare(
          `INSERT OR IGNORE INTO fachrahmen
           (person_id, plan_id, fach_id, stufe, stunden_soll_ch, toleranz_ch, erfasst_quelle, stand)
           SELECT person_id, ?, fach_id, stufe, stunden_soll_ch, toleranz_ch, erfasst_quelle, stand
           FROM fachrahmen
           WHERE plan_id = ?`,
        )
        .run(partner.plan_id, planId);
      uebernommenePartnerFachrahmen = frRes.changes;
    }

    // 3. Planstand auf 'gültig' umstellen, Partner-Version ggf. erhöhen (N11) & temporäre Klärungsnotizen bereinigen (P1-19)
    const paketStand = lokalesDatumAusZeitstempelDe(paket.erzeugt_am);
    conn.db
      .update(planstand)
      .set({ art: "gültig", stand: paketStand })
      .where(eq(planstand.plan_id, planId))
      .run();
    if (partner && (umgehaengtePartnerLerngruppen > 0 || uebernommenePartnerFachrahmen > 0)) {
      conn.sqlite
        .prepare(`UPDATE planstand SET version = version + 1, stand = ? WHERE plan_id = ?`)
        .run(paketStand, partner.plan_id);
    }
    conn.db.delete(uv_konflikt_status).where(eq(uv_konflikt_status.plan_id, planId)).run();

    // Wenn kein Partner-Halbjahr mehr in Planung ist (Planjahr vollständig abgeschlossen):
    // restliche Notizen, Bemerkungen, UV-Fassungen UND Freitexte in Undo-Snapshots des Änderungsprotokolls löschen (P1-19 & R9)
    if (!partner) {
      const paarIds = paar.partner ? [planId, paar.partner.plan_id] : [planId];
      for (const pid of paarIds) {
        conn.db.delete(uv_konflikt_status).where(eq(uv_konflikt_status.plan_id, pid)).run();
        conn.sqlite
          .prepare(
            `UPDATE zuteilung SET bemerkung = NULL
             WHERE lerngruppe_id IN (SELECT lerngruppe_id FROM lerngruppe WHERE plan_id = ?)`,
          )
          .run(pid);
        const fassungen = conn.sqlite
          .prepare(`SELECT fassung_id, abzug_json FROM uv_fassung WHERE plan_id = ?`)
          .all(pid) as Array<{ fassung_id: string; abzug_json: string }>;
        for (const f of fassungen) {
          const bereinigt = bereinigeJson<UvFassungSnapshot>(f.abzug_json, (s) => leereBemerkungen(s.lerngruppen ?? []));
          if (bereinigt === null) continue;
          conn.sqlite.prepare(`UPDATE uv_fassung SET abzug_json = ? WHERE fassung_id = ?`).run(bereinigt, f.fassung_id);
        }
        // R9: Freitext-Bemerkungen aus alt_wert_json UND neu_wert_json im aenderungsprotokoll dieses Planjahrs bereinigen
        const protRows = conn.sqlite
          .prepare(
            `SELECT log_id, alt_wert_json, neu_wert_json FROM aenderungsprotokoll
             WHERE aktion IN ('uv_entscheidung', 'uv_tausch', 'uv_vorbelegung', 'uv_zurueck_auf_vorschlag')
               AND json_extract(neu_wert_json, '$.plan_id') = ?`,
          )
          .all(pid) as Array<{ log_id: string; alt_wert_json: string | null; neu_wert_json: string | null }>;
        for (const pr of protRows) {
          const newAlt = bereinigeJson<Record<string, unknown>>(pr.alt_wert_json, (snap) =>
            leereBemerkungen(Object.values(snap).flatMap((arr) => (Array.isArray(arr) ? arr : []))),
          );
          const newNeu = bereinigeJson<Record<string, unknown>>(pr.neu_wert_json, (meta) => {
            const treffer = ["nachher_signatur", "bemerkung"].filter((k) => k in meta);
            for (const k of treffer) delete meta[k];
            return treffer.length > 0;
          });
          if (newAlt !== null || newNeu !== null) {
            conn.sqlite
              .prepare(`UPDATE aenderungsprotokoll SET alt_wert_json = ?, neu_wert_json = ? WHERE log_id = ?`)
              .run(newAlt ?? pr.alt_wert_json, newNeu ?? pr.neu_wert_json, pr.log_id);
          }
        }
        // R9: Auch eventuelle Begründungen aus früheren Varianten-Deltas dieses Planstands aus dem Protokoll entfernen
        conn.sqlite
          .prepare(
            `UPDATE aenderungsprotokoll
             SET neu_wert_json = json_remove(neu_wert_json, '$.begruendung')
             WHERE aktion = 'variante_delta_hinzugefuegt'
               AND json_extract(neu_wert_json, '$.begruendung') IS NOT NULL
               AND (
                 json_extract(neu_wert_json, '$.basis_plan_id') = ?
                 OR json_extract(neu_wert_json, '$.lerngruppe_id') IN (
                   SELECT lerngruppe_id FROM lerngruppe WHERE plan_id = ?
                 )
               )`,
          )
          .run(pid, pid);
      }
    }

    // 4. SVWS-Ist innerhalb derselben Transaktion importieren (scheitert er, rollt ALLES zurück!)
    const imp = uebernehmeImportPaketInTransaktion(conn, paket, {
      uebungsdaten: params.uebungsdaten ?? false,
    });

    // 5. Vorgänger- und Wunsch-Verweise auf die eindeutigen neuen importierten Lerngruppen umbiegen
    const setVorg = conn.sqlite.prepare(`UPDATE lerngruppe SET vorgaenger_id = ? WHERE lerngruppe_id = ?`);
    const setWunsch = conn.sqlite.prepare(`UPDATE wunsch SET lerngruppe_id = ? WHERE wunsch_id = ?`);
    const lgExists = conn.sqlite.prepare(`SELECT 1 FROM lerngruppe WHERE lerngruppe_id = ?`);
    for (const item of vorgaengerUmhaengen) {
      if (lgExists.get(item.zielImportLgId)) {
        setVorg.run(item.zielImportLgId, item.kindLgId);
      }
    }
    for (const item of wunschUmhaengen) {
      if (lgExists.get(item.zielImportLgId)) {
        setWunsch.run(item.zielImportLgId, item.wunschId);
      }
    }

    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "planstand",
      datensatz_id: planId,
      aktion: "planung_zu_gueltig",
      alt: { art: "Planung", offene_abweichungen: offeneSchluessel.length },
      neu: {
        art: "gültig",
        fassung_id: fassungId,
        abgeloeste_geplante_lgs: zuLoeschendeLgIds.length,
        umgehaengte_partner_lgs: umgehaengtePartnerLerngruppen,
        import_lerngruppen: imp.lerngruppen,
        import_zuteilungen: imp.zuteilungen,
      },
    });

    return {
      planId: imp.planId,
      fassung_id: fassungId,
      backupPath,
      rueckkontrolle,
      personen: imp.personen,
      lerngruppen: imp.lerngruppen,
      zuteilungen: imp.zuteilungen,
      abgeloesteGeplanteLerngruppen: zuLoeschendeLgIds.length,
      umgehaengtePartnerLerngruppen,
    };
  });
}
