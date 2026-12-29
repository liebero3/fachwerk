import path from "node:path";
import { eq } from "drizzle-orm";
import {
  aenderungsprotokoll,
  createVerifiedBackup,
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
import { ermittleWirksameZuteilungen, pruefeUnterrichtsQualifikation } from "./abfragen.ts";
import { ladePlanAbzugAusDb, uebernehmeImportPaketInTransaktion } from "./import-service.ts";
import {
  berechneUvWorkspace,
  EBENE_ENTSCHEIDUNG,
  EBENE_VORBELEGUNG,
  EBENE_VORSCHLAG,
  ermittleJahrespaar,
  giltLerngruppeImPlan,
  holeJahrespaarLerngruppen,
  istKlassenverbandKursart,
} from "./stufe2-uv.ts";
import { Fachfehler, kanonischerJahrgang } from "./validierung.ts";
import type { PlanAbzug, QualifikationsRang, ZuteilungRec } from "./types.ts";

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

export function erstelleUvSnapshot(
  abzug: PlanAbzug,
  planId: string,
  bezeichnung: string,
  erstelltAm: string,
  zuteilungenOverride?: ZuteilungRec[],
): UvFassungSnapshot {
  const ws = berechneUvWorkspace(abzug, planId, erstelltAm.slice(0, 10), { zuteilungenOverride });
  if (!ws) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
  const klassenleitungen = abzug.einsaetze
    .filter((e) => e.plan_id === ws.plan.plan_id && klAufgabeIds.has(e.aufgabe_id))
    .map((e) => ({
      klasse: e.detail,
      person_kuerzel: personById.get(e.person_id)?.kuerzel ?? e.person_id,
      rolle: e.rolle,
    }))
    .sort((a, b) => a.klasse.localeCompare(b.klasse, "de", { numeric: true }) || a.rolle.localeCompare(b.rolle, "de"));

  // P1-19: Temporäre Freitext-Bemerkungen werden nicht dauerhaft in unveränderliche UV-Fassungen aufgenommen.
  const lerngruppen: UvFassungSnapshotZeile[] = ws.lerngruppen.map((l) => ({
    lerngruppe_id: l.lerngruppe_id,
    fach_id: l.fach_id,
    fach_kuerzel: l.fach_kuerzel,
    jahrgang: l.jahrgang,
    bezeichnung: l.bezeichnung,
    kursart: l.kursart,
    ist_klassenverband: l.ist_klassenverband,
    klassen_kuerzel: l.klassen_kuerzel,
    svws_kurzbez: l.svws_kurzbez,
    wochenstunden_ch: l.wochenstunden_ch,
    gilt_in: l.gilt_in,
    schiene: l.schiene,
    person_id: l.wirksam?.person_id ?? null,
    person_kuerzel: l.wirksam?.person_kuerzel ?? null,
    ebene: l.wirksam_ebene,
    doppel_kuerzel: l.doppelbesetzungen.map((d) => d.person_kuerzel).sort(),
    bemerkung: null,
  }));

  const zuteilungen: UvFassungSnapshot["zuteilungen"] = [];
  for (const l of ws.lerngruppen) {
    for (const z of l.zeitscheiben) {
      zuteilungen.push({
        lerngruppe_id: l.lerngruppe_id,
        person_kuerzel: z.person_kuerzel,
        gilt_ab: z.gilt_ab,
        gilt_bis: z.gilt_bis,
        deputat_ch: z.deputat_stunden_ch,
        doppelbesetzung: false,
      });
    }
    for (const d of l.doppelbesetzungen) {
      zuteilungen.push({
        lerngruppe_id: l.lerngruppe_id,
        person_kuerzel: d.person_kuerzel,
        gilt_ab: d.gilt_ab,
        gilt_bis: d.gilt_bis,
        deputat_ch: d.deputat_stunden_ch,
        doppelbesetzung: true,
      });
    }
  }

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

  let backupDatei: string | null = null;
  if (conn.dbPath !== ":memory:" && params.backup_dir) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(params.backup_dir, `vor-uv-fassung-${ts}.sqlite`);
    const res = createVerifiedBackup(conn.sqlite, target, {
      maxBackups: 30,
      prefix: "vor-uv-fassung-",
    });
    backupDatei = path.basename(res.backupPath);
  }

  const jetzt = new Date().toISOString();
  const snapshot = erstelleUvSnapshot(abzug, paar.plan.plan_id, bez, jetzt);
  const fassungId = newId("UVF");

  withImmediateTransaction(conn.sqlite, () => {
    conn.db
      .insert(uv_fassung)
      .values({
        fassung_id: fassungId,
        plan_id: paar.plan.plan_id,
        bezeichnung: bez,
        erstellt_am: jetzt,
        abzug_json: JSON.stringify(snapshot),
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "uv_fassung",
        datensatz_id: fassungId,
        aktion: "uv_fassung_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ plan_id: paar.plan.plan_id, bezeichnung: bez, backup_datei: backupDatei }),
      })
      .run();
  });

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
    altSnapshot?: UvFassungSnapshot;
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

  let altSnap: UvFassungSnapshot | null = optionen?.altSnapshot ?? null;
  if (!altSnap && typeof fRow.abzug_json === "string" && fRow.abzug_json.length > 0) {
    altSnap = JSON.parse(fRow.abzug_json) as UvFassungSnapshot;
  }
  if (!altSnap && optionen?.conn) {
    altSnap = ladeUvFassungAbzug(optionen.conn, fassungId);
  }
  if (!altSnap) {
    throw new Fachfehler(
      `Abzugsdaten der UV-Fassung ${fassungId} sind nicht geladen (bitte Datenbankverbindung oder Snapshot übergeben).`,
      500,
      "UV_FASSUNG_ABZUG_FEHLT",
    );
  }
  const neuSnap = erstelleUvSnapshot(abzug, planId, "Aktueller Stand", new Date().toISOString(), zuteilungenOverride);

  const zSigByLg = (list: UvFassungSnapshot["zuteilungen"] | undefined): Map<string, string> => {
    const grouped = new Map<string, string[]>();
    for (const z of list ?? []) {
      const arr = grouped.get(z.lerngruppe_id) ?? [];
      arr.push(`${z.doppelbesetzung ? "D" : "H"}|${z.person_kuerzel}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_ch}`);
      grouped.set(z.lerngruppe_id, arr);
    }
    const out = new Map<string, string>();
    for (const [lgId, arr] of grouped.entries()) {
      out.set(lgId, arr.sort().join(";;"));
    }
    return out;
  };
  const altZSig = zSigByLg(altSnap.zuteilungen);
  const neuZSig = zSigByLg(neuSnap.zuteilungen);

  const altById = new Map(altSnap.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const neuById = new Map(neuSnap.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const aenderungen: UvFassungAenderung[] = [];

  for (const neu of neuSnap.lerngruppen) {
    const bereich = neu.ist_klassenverband ? "Klassenverband" : "Kurs";
    const alt = altById.get(neu.lerngruppe_id);
    if (!alt) {
      aenderungen.push({
        typ: "neu",
        bereich,
        lerngruppe_id: neu.lerngruppe_id,
        fach_kuerzel: neu.fach_kuerzel,
        jahrgang: neu.jahrgang,
        bezeichnung: neu.bezeichnung,
        kursart: neu.kursart,
        wochenstunden_ch: neu.wochenstunden_ch,
        alt_person_kuerzel: null,
        neu_person_kuerzel: neu.person_kuerzel,
        detail: "Neue Lerngruppe seit Fassung",
      });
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
      const neuZList = (neuSnap.zuteilungen ?? []).filter((z) => z.lerngruppe_id === neu.lerngruppe_id);
      const neuScheiben = neuZList
        .map(
          (z) =>
            `${z.doppelbesetzung ? "Doppel " : ""}${z.person_kuerzel} (${z.gilt_ab}–${z.gilt_bis}, ${(z.deputat_ch / 100).toFixed(1)} Std.)`,
        )
        .join("; ");
      const altHauptSig = (altSnap.zuteilungen ?? [])
        .filter((z) => z.lerngruppe_id === neu.lerngruppe_id && !z.doppelbesetzung)
        .map((z) => `${z.person_kuerzel}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_ch}`)
        .sort()
        .join(";");
      const neuHauptSig = neuZList
        .filter((z) => !z.doppelbesetzung)
        .map((z) => `${z.person_kuerzel}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_ch}`)
        .sort()
        .join(";");
      const altDoppelSig = (altSnap.zuteilungen ?? [])
        .filter((z) => z.lerngruppe_id === neu.lerngruppe_id && z.doppelbesetzung)
        .map((z) => `${z.person_kuerzel}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_ch}`)
        .sort()
        .join(";");
      const neuDoppelSig = neuZList
        .filter((z) => z.doppelbesetzung)
        .map((z) => `${z.person_kuerzel}|${z.gilt_ab}|${z.gilt_bis}|${z.deputat_ch}`)
        .sort()
        .join(";");
      const hauptGeaendert = altHauptSig !== neuHauptSig;
      const doppelGeaendert = altDoppelSig !== neuDoppelSig;
      if (hauptGeaendert || doppelGeaendert || !gr.some((g) => g.startsWith("Lehrkraft") || g.startsWith("Doppelbesetzung"))) {
        gr.push(`Zeitscheiben/Deputat geändert: ${neuScheiben || "unbesetzt"}`);
      }
    }
    if (gr.length > 0) {
      aenderungen.push({
        typ: "geaendert",
        bereich,
        lerngruppe_id: neu.lerngruppe_id,
        fach_kuerzel: neu.fach_kuerzel,
        jahrgang: neu.jahrgang,
        bezeichnung: neu.bezeichnung,
        kursart: neu.kursart,
        wochenstunden_ch: neu.wochenstunden_ch,
        alt_person_kuerzel: alt.person_kuerzel,
        neu_person_kuerzel: neu.person_kuerzel,
        detail: gr.join(" · "),
      });
    }
  }

  for (const alt of altSnap.lerngruppen) {
    if (!neuById.has(alt.lerngruppe_id)) {
      aenderungen.push({
        typ: "entfernt",
        bereich: alt.ist_klassenverband ? "Klassenverband" : "Kurs",
        lerngruppe_id: alt.lerngruppe_id,
        fach_kuerzel: alt.fach_kuerzel,
        jahrgang: alt.jahrgang,
        bezeichnung: alt.bezeichnung,
        kursart: alt.kursart,
        wochenstunden_ch: alt.wochenstunden_ch,
        alt_person_kuerzel: alt.person_kuerzel,
        neu_person_kuerzel: null,
        detail: "Lerngruppe entfallen seit Fassung",
      });
    }
  }

  // P1-14: Klassenleitungen zwischen Fassung und aktuellem Stand ebenfalls vergleichen
  const klMap = (list: UvFassungSnapshot["klassenleitungen"] | undefined) => {
    const m = new Map<string, string[]>();
    for (const k of list ?? []) {
      const key = `${k.klasse}|${k.rolle}`;
      const arr = m.get(key) ?? [];
      arr.push(k.person_kuerzel);
      m.set(key, arr.sort());
    }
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
  const ws = berechneUvWorkspace(abzug, planId, new Date().toISOString().slice(0, 10));
  if (!ws) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);
  const f = abzug.faecher.find((x) => x.fach_id === fachId);
  if (!f) throw new Fachfehler(`Fach nicht gefunden: ${fachId}`, 404);

  const lgs = ws.lerngruppen
    .filter((l) => l.fach_id === fachId)
    .map((l) => ({
      lerngruppe_id: l.lerngruppe_id,
      jahrgang: l.jahrgang,
      bezeichnung: l.bezeichnung,
      kursart: l.kursart,
      wochenstunden_ch: l.wochenstunden_ch,
      gilt_in: l.gilt_in,
      schuelerzahl: l.schuelerzahl,
      kooperation: l.kooperation,
      vorgaenger_kuerzel: l.vorgaenger_kuerzel,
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
        person_id: lk.person_id,
        kuerzel: lk.kuerzel,
        name: lk.name,
        vorname: lk.vorname,
        ist_platzhalter: lk.ist_platzhalter,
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
    seitFassungSnapshot?: UvFassungSnapshot;
  },
): UebergabelisteDaten {
  const jetzt = new Date().toISOString();
  const ws = berechneUvWorkspace(abzug, planId, jetzt.slice(0, 10), {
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
      altSnapshot: optionen.seitFassungSnapshot,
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
  const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
  const klassenleitungen = [
    ...abzug.einsaetze
      .filter((e) => e.plan_id === ws.plan.plan_id && klAufgabeIds.has(e.aufgabe_id))
      .filter((e) => !deltaKlKeys || deltaKlKeys.has(`${e.detail}|${e.rolle}`))
      .map((e) => {
        const p = personById.get(e.person_id);
        return {
          klasse: e.detail,
          person_kuerzel: p?.kuerzel ?? e.person_id,
          person_name: p ? `${p.name}${p.vorname ? `, ${p.vorname}` : ""}` : e.person_id,
          rolle: e.rolle,
        };
      }),
    ...entfernteKlEintraege,
  ].sort((a, b) => a.klasse.localeCompare(b.klasse, "de", { numeric: true }) || a.rolle.localeCompare(b.rolle, "de"));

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

  // 2. Kurse & Kurslehrkräfte (inkl. entfallener Kurse im Delta-Modus, P1-14, R7, N9)
  const kurse = [
    ...zielLgs
      .filter((l) => !l.ist_klassenverband || l.stufe === "Sek II")
      .map((l) => ({
        lerngruppe_id: l.lerngruppe_id,
        kurzbez: l.svws_kurzbez || l.bezeichnung,
        jahrgang: l.jahrgang,
        fach_kuerzel: l.fach_kuerzel,
        kursart: l.kursart,
        wochenstunden_ch: l.wochenstunden_ch,
        gilt_in: l.gilt_in,
        schiene: l.schiene ?? "",
        lehrkraft_kuerzel: l.wirksam?.person_kuerzel ?? "UNBESETZT",
        lehrkraft_name: l.wirksam?.person_name ?? "",
        doppelbesetzung: formatDoppelUebergabe(l),
        hinweis: formatHinweisUebergabe(l, true),
      })),
    ...entfernteLgEintraege
      .filter((l) => !l.ist_klassenverband || /^(EF|Q1|Q2)$/i.test(l.jahrgang))
      .map((l) => ({
        lerngruppe_id: l.lerngruppe_id,
        kurzbez: l.svws_kurzbez || l.bezeichnung,
        jahrgang: l.jahrgang,
        fach_kuerzel: l.fach_kuerzel,
        kursart: l.kursart,
        wochenstunden_ch: l.wochenstunden_ch,
        gilt_in: l.gilt_in,
        schiene: l.schiene ?? "",
        lehrkraft_kuerzel: "ENTFALLEN",
        lehrkraft_name: `war ${l.person_kuerzel ?? "unbesetzt"}`,
        doppelbesetzung: "",
        hinweis: "ENTFALLEN seit Fassung – im SVWS entfernen",
      })),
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
      .map((l) => ({
        lerngruppe_id: l.lerngruppe_id,
        klasse: l.klassen_kuerzel || l.bezeichnung,
        jahrgang: l.jahrgang,
        fach_kuerzel: l.fach_kuerzel,
        wochenstunden_ch: l.wochenstunden_ch,
        gilt_in: l.gilt_in,
        lehrkraft_kuerzel: l.wirksam?.person_kuerzel ?? "UNBESETZT",
        lehrkraft_name: l.wirksam?.person_name ?? "",
        doppelbesetzung: formatDoppelUebergabe(l),
        hinweis: formatHinweisUebergabe(l, false),
      })),
    ...entfernteLgEintraege
      .filter((l) => l.ist_klassenverband && !/^(EF|Q1|Q2)$/i.test(l.jahrgang))
      .map((l) => ({
        lerngruppe_id: l.lerngruppe_id,
        klasse: l.klassen_kuerzel || l.bezeichnung,
        jahrgang: l.jahrgang,
        fach_kuerzel: l.fach_kuerzel,
        wochenstunden_ch: l.wochenstunden_ch,
        gilt_in: l.gilt_in,
        lehrkraft_kuerzel: "ENTFALLEN",
        lehrkraft_name: `war ${l.person_kuerzel ?? "unbesetzt"}`,
        doppelbesetzung: "",
        hinweis: "ENTFALLEN seit Fassung – im SVWS entfernen",
      })),
  ].sort(
    (a, b) =>
      a.klasse.localeCompare(b.klasse, "de", { numeric: true }) ||
      a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de"),
  );

  // 4. Abweichungen gegenüber Fachschaftsvorschlag und Vorjahr (P2-23: ohne interne SL-Freitextbegründung ans Sekretariat)
  const aenderungenGegenueberVorschlag = ws.lerngruppen
    .filter(
      (l) =>
        (l.vorschlag && l.wirksam && l.vorschlag.person_id !== l.wirksam.person_id) ||
        (l.vorgaenger_kuerzel && l.wirksam && l.vorgaenger_kuerzel !== l.wirksam.person_kuerzel),
    )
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
    });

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
  lines.push(["Bereich", "Klasse/KurzBez", "Jahrgang", "Fach", "Kursart/Rolle", "Std", "Halbjahre", "Schiene", "Lehrkraft", "Name", "Doppelbesetzung", "Hinweis"].map(csvCell).join(";"));

  for (const kl of daten.klassenleitungen) {
    lines.push(
      ["1_Klassenleitung", kl.klasse, "", "", kl.rolle, "", "beide", "", kl.person_kuerzel, kl.person_name, "", ""].map(csvCell).join(";"),
    );
  }
  for (const k of daten.kurse) {
    lines.push(
      [
        "2_Kurs",
        k.kurzbez,
        k.jahrgang,
        k.fach_kuerzel,
        k.kursart,
        (k.wochenstunden_ch / 100).toFixed(2).replace(".", ","),
        k.gilt_in,
        k.schiene,
        k.lehrkraft_kuerzel,
        k.lehrkraft_name,
        k.doppelbesetzung,
        k.hinweis,
      ]
        .map(csvCell)
        .join(";"),
    );
  }
  for (const kv of daten.klassenverband) {
    lines.push(
      [
        "3_Klassenverband",
        kv.klasse,
        kv.jahrgang,
        kv.fach_kuerzel,
        "Klassenverband",
        (kv.wochenstunden_ch / 100).toFixed(2).replace(".", ","),
        kv.gilt_in,
        "",
        kv.lehrkraft_kuerzel,
        kv.lehrkraft_name,
        kv.doppelbesetzung,
        kv.hinweis,
      ]
        .map(csvCell)
        .join(";"),
    );
  }
  // N9: Abschnitt 4 (Änderungsliste) analog zum Excel-Blatt 4 auch in der CSV-Ausgabe mitführen
  if (daten.delta_seit_fassung) {
    for (const a of daten.aenderungen_seit_fassung) {
      lines.push(
        [
          "4_Aenderungsliste",
          a.bezeichnung,
          a.jahrgang,
          a.fach_kuerzel,
          a.typ,
          (a.wochenstunden_ch / 100).toFixed(2).replace(".", ","),
          "",
          "",
          a.neu_person_kuerzel ?? "–",
          `Vorher: ${a.alt_person_kuerzel ?? "–"}`,
          "",
          a.detail,
        ]
          .map(csvCell)
          .join(";"),
      );
    }
  } else {
    for (const a of daten.aenderungen_gegenueber_vorschlag) {
      lines.push(
        [
          "4_Aenderungsliste",
          a.bezeichnung,
          a.jahrgang,
          a.fach_kuerzel,
          "Abweichung",
          "",
          "",
          "",
          a.entscheidung_kuerzel,
          `Vorjahr: ${a.vorjahr_kuerzel} / FS: ${a.vorschlag_kuerzel}`,
          "",
          a.begruendung,
        ]
          .map(csvCell)
          .join(";"),
      );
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

  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const svwsLehrerKrz = new Map(paket.personen.map((p) => [p.svws_id, p.kuerzel.trim().toUpperCase()]));

  // UV-Bestand im Ziel-Halbjahr aufbauen (P1-15: alle Teilgruppen + Doppelbesetzungen + Deputat vergleichen!)
  const uvLgs = holeJahrespaarLerngruppen(abzug, paar).filter(
    (l) => giltLerngruppeImPlan(l, paar.plan) && l.wochenstunden_ch > 0 && l.kooperation !== "Kurs an Partnerschule",
  );
  const wirksamUv = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id);
  const uvHauptByLg = new Map<string, Array<{ kuerzel: string; depCh: Centihours }>>();
  const uvDoppelByLg = new Map<string, Array<{ kuerzel: string; depCh: Centihours }>>();
  for (const w of wirksamUv) {
    const krz = personById.get(w.zuteilung.person_id)?.kuerzel.trim().toUpperCase() ?? w.zuteilung.person_id;
    const targetMap = w.zuteilung.doppelbesetzung ? uvDoppelByLg : uvHauptByLg;
    const arr = targetMap.get(w.lerngruppe.lerngruppe_id) ?? [];
    arr.push({ kuerzel: krz, depCh: w.zuteilung.deputat_stunden_ch });
    targetMap.set(w.lerngruppe.lerngruppe_id, arr);
  }

  type NormLg = {
    bereich: "Kurs" | "Klassenverband";
    schluessel: string;
    bezeichnung: string;
    fachKrz: string;
    jahrgang: string;
    lehrkraft: string | null;
    stundenCh: Centihours;
    deputatCh: Centihours;
    doppel: string[];
    signatur: string;
  };

  const buildNormLg = (input: Omit<NormLg, "signatur">): NormLg => {
    const doppelSort = [...input.doppel].sort();
    return {
      ...input,
      doppel: doppelSort,
      signatur: `${input.lehrkraft ?? "UNBESETZT"}|${input.stundenCh}|${input.deputatCh}|${doppelSort.join(",")}`,
    };
  };

  const uvBuckets = new Map<string, NormLg[]>();
  for (const lg of uvLgs) {
    const aufg = aufgabeById.get(lg.aufgabe_id);
    const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const fKrz = (f?.kuerzel ?? "?").toUpperCase();
    const istKv = istKlassenverbandKursart(lg.kursart) && aufg?.stufe !== "Sek II";
    const key = istKv
      ? `KV|${normKey(lg.klassen_kuerzel || lg.bezeichnung)}|${normKey(fKrz)}`
      : `K|${normKey(lg.svws_kurzbez || lg.bezeichnung)}|${normKey(fKrz)}|${normKey(kanonischerJahrgang(lg.jahrgang))}`;
    const hauptList = (uvHauptByLg.get(lg.lerngruppe_id) ?? []).sort((a, b) => a.kuerzel.localeCompare(b.kuerzel));
    const hauptKrz = hauptList.length > 0 ? hauptList.map((h) => h.kuerzel).join("+") : null;
    const hauptDep = hauptList.length > 0 ? hauptList.reduce((acc, h) => acc + h.depCh, 0) : lg.wochenstunden_ch;
    const doppel = (uvDoppelByLg.get(lg.lerngruppe_id) ?? []).map((d) => `${d.kuerzel}:${d.depCh}`);
    const list = uvBuckets.get(key) ?? [];
    list.push(
      buildNormLg({
        bereich: istKv ? "Klassenverband" : "Kurs",
        schluessel: key,
        bezeichnung: istKv ? (lg.klassen_kuerzel || lg.bezeichnung) : (lg.svws_kurzbez || lg.bezeichnung),
        fachKrz: fKrz,
        jahrgang: kanonischerJahrgang(lg.jahrgang),
        lehrkraft: hauptKrz,
        stundenCh: lg.wochenstunden_ch,
        deputatCh: hauptDep,
        doppel,
      }),
    );
    uvBuckets.set(key, list);
  }

  const svwsBuckets = new Map<string, NormLg[]>();
  for (const slg of paket.lerngruppen) {
    if (slg.scheingruppe_ohne_bedarf || slg.wochenstunden_ch <= 0) continue;
    const fKrz = (slg.fach_statistik_krz || slg.fach_krz).trim().toUpperCase();
    const istKv = istKlassenverbandKursart(slg.kursart) && slg.stufe !== "Sek II";
    const key = istKv
      ? `KV|${normKey(slg.klassen_kuerzel || slg.bezeichnung)}|${normKey(fKrz)}`
      : `K|${normKey(slg.svws_kurzbez || slg.bezeichnung)}|${normKey(fKrz)}|${normKey(kanonischerJahrgang(slg.jahrgang))}`;
    const hauptList = slg.zuteilungen
      .filter((z) => !z.doppelbesetzung)
      .map((z) => ({
        kuerzel: svwsLehrerKrz.get(z.svws_lehrer_id) ?? `#${z.svws_lehrer_id}`,
        depCh: z.deputat_stunden_ch,
      }))
      .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel));
    const hauptKrz = hauptList.length > 0 ? hauptList.map((h) => h.kuerzel).join("+") : null;
    const hauptDep = hauptList.length > 0 ? hauptList.reduce((acc, h) => acc + h.depCh, 0) : slg.wochenstunden_ch;
    const doppel = slg.zuteilungen
      .filter((z) => z.doppelbesetzung)
      .map((z) => `${svwsLehrerKrz.get(z.svws_lehrer_id) ?? `#${z.svws_lehrer_id}`}:${z.deputat_stunden_ch}`);
    const list = svwsBuckets.get(key) ?? [];
    list.push(
      buildNormLg({
        bereich: istKv ? "Klassenverband" : "Kurs",
        schluessel: key,
        bezeichnung: istKv ? (slg.klassen_kuerzel || slg.bezeichnung) : (slg.svws_kurzbez || slg.bezeichnung),
        fachKrz: fKrz,
        jahrgang: kanonischerJahrgang(slg.jahrgang),
        lehrkraft: hauptKrz,
        stundenCh: slg.wochenstunden_ch,
        deputatCh: hauptDep,
        doppel,
      }),
    );
    svwsBuckets.set(key, list);
  }

  const eintraege: RueckkontrolleEintrag[] = [];
  const formatLkMitDoppel = (n: NormLg): string | null => {
    if (!n.lehrkraft && n.doppel.length === 0) return null;
    const dStr = n.doppel.map((d) => d.split(":")[0]).join(",");
    return dStr ? `${n.lehrkraft ?? "unbesetzt"} (+${dStr})` : n.lehrkraft;
  };

  const alleKeys = new Set([...uvBuckets.keys(), ...svwsBuckets.keys()]);
  for (const key of alleKeys) {
    const uvList = [...(uvBuckets.get(key) ?? [])];
    const svList = [...(svwsBuckets.get(key) ?? [])];
    const mehrteilig = uvList.length > 1 || svList.length > 1;
    let teilIdx = 0;
    const nextSchluessel = () => {
      teilIdx += 1;
      return mehrteilig ? `${key}#${teilIdx}` : key;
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
        const sv = svList.splice(exactIdx, 1)[0]!;
        eintraege.push({
          status: "ok",
          bereich: uv.bereich,
          schluessel: nextSchluessel(),
          bezeichnung: uv.bezeichnung,
          fach_kuerzel: uv.fachKrz,
          jahrgang: uv.jahrgang,
          uv_lehrkraft: formatLkMitDoppel(uv),
          svws_lehrkraft: formatLkMitDoppel(sv),
          uv_stunden_ch: uv.stundenCh,
          svws_stunden_ch: sv.stundenCh,
          detail: "Übereinstimmend",
        });
      } else {
        restUv.push(uv);
      }
    }

    // 2. Verbleibende paarweise gegeneinander abgleichen (Abweichungen bei Lehrkraft, Doppelbesetzung oder Stunden)
    const paarAnzahl = Math.min(restUv.length, svList.length);
    for (let i = 0; i < paarAnzahl; i++) {
      const uv = restUv[i]!;
      const sv = svList[i]!;
      const uvLabel = formatLkMitDoppel(uv);
      const svLabel = formatLkMitDoppel(sv);
      if (uv.lehrkraft !== sv.lehrkraft || uv.doppel.join(",") !== sv.doppel.join(",")) {
        eintraege.push({
          status: "abweichende_lehrkraft",
          bereich: uv.bereich,
          schluessel: nextSchluessel(),
          bezeichnung: uv.bezeichnung,
          fach_kuerzel: uv.fachKrz,
          jahrgang: uv.jahrgang,
          uv_lehrkraft: uvLabel,
          svws_lehrkraft: svLabel,
          uv_stunden_ch: uv.stundenCh,
          svws_stunden_ch: sv.stundenCh,
          detail: `Besetzung weicht ab: UV = ${uvLabel ?? "unbesetzt"} vs. SVWS = ${svLabel ?? "unbesetzt"}.`,
        });
      } else {
        eintraege.push({
          status: "abweichende_stunden",
          bereich: uv.bereich,
          schluessel: nextSchluessel(),
          bezeichnung: uv.bezeichnung,
          fach_kuerzel: uv.fachKrz,
          jahrgang: uv.jahrgang,
          uv_lehrkraft: uvLabel,
          svws_lehrkraft: svLabel,
          uv_stunden_ch: uv.stundenCh,
          svws_stunden_ch: sv.stundenCh,
          detail: `Stunden/Deputat weichen ab: UV = ${(uv.stundenCh / 100).toFixed(1)}/${(uv.deputatCh / 100).toFixed(1)} Std. vs. SVWS = ${(sv.stundenCh / 100).toFixed(1)}/${(sv.deputatCh / 100).toFixed(1)} Std.`,
        });
      }
    }

    // 3. Überschüssige UV-Gruppen → fehlt_im_svws
    for (let i = paarAnzahl; i < restUv.length; i++) {
      const uv = restUv[i]!;
      const uvLabel = formatLkMitDoppel(uv);
      eintraege.push({
        status: "fehlt_im_svws",
        bereich: uv.bereich,
        schluessel: nextSchluessel(),
        bezeichnung: uv.bezeichnung,
        fach_kuerzel: uv.fachKrz,
        jahrgang: uv.jahrgang,
        uv_lehrkraft: uvLabel,
        svws_lehrkraft: null,
        uv_stunden_ch: uv.stundenCh,
        svws_stunden_ch: null,
        detail: `In UV geplant (${uvLabel ?? "unbesetzt"}, ${(uv.stundenCh / 100).toFixed(1)} Std.), im SVWS-Paket nicht gefunden.`,
      });
    }

    // 4. Überschüssige SVWS-Gruppen (z. B. zusätzliche Teilgruppe) → neu_im_svws
    for (let i = paarAnzahl; i < svList.length; i++) {
      const sv = svList[i]!;
      const svLabel = formatLkMitDoppel(sv);
      eintraege.push({
        status: "neu_im_svws",
        bereich: sv.bereich,
        schluessel: nextSchluessel(),
        bezeichnung: sv.bezeichnung,
        fach_kuerzel: sv.fachKrz,
        jahrgang: sv.jahrgang,
        uv_lehrkraft: null,
        svws_lehrkraft: svLabel,
        uv_stunden_ch: null,
        svws_stunden_ch: sv.stundenCh,
        detail: `Im SVWS vorhanden (${svLabel ?? "unbesetzt"}, ${(sv.stundenCh / 100).toFixed(1)} Std.), in UV nicht geplant.`,
      });
    }
  }

  // Klassenleitungen (Leitung UND Stellvertretung, P1-15) ebenfalls gegenprüfen
  const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
  const uvKlMap = new Map<string, string[]>();
  for (const e of abzug.einsaetze) {
    if (e.plan_id === paar.plan.plan_id && klAufgabeIds.has(e.aufgabe_id)) {
      const krz = personById.get(e.person_id)?.kuerzel.trim().toUpperCase() ?? e.person_id;
      const k = `${normKey(e.detail)}|${e.rolle}`;
      const arr = uvKlMap.get(k) ?? [];
      arr.push(krz);
      uvKlMap.set(k, arr.sort());
    }
  }
  const svKlMap = new Map<string, string[]>();
  for (const kl of paket.klassenleitungen) {
    const krz = svwsLehrerKrz.get(kl.svws_lehrer_id) ?? `#${kl.svws_lehrer_id}`;
    const k = `${normKey(kl.klassen_kuerzel)}|${kl.rolle}`;
    const arr = svKlMap.get(k) ?? [];
    arr.push(krz);
    svKlMap.set(k, arr.sort());
  }
  const alleKl = new Set([...uvKlMap.keys(), ...svKlMap.keys()]);
  for (const klComposite of alleKl) {
    const [klKey = "", rolle = "Leitung"] = klComposite.split("|");
    const uvK = (uvKlMap.get(klComposite) ?? []).join("/") || null;
    const svK = (svKlMap.get(klComposite) ?? []).join("/") || null;
    const schluessel = rolle === "Leitung" ? `KL|${klKey}` : `KL|${klKey}|${rolle}`;
    const bez = rolle === "Leitung" ? klKey : `${klKey} (${rolle})`;
    if (uvK === svK) {
      eintraege.push({
        status: "ok",
        bereich: "Klassenleitung",
        schluessel,
        bezeichnung: bez,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: uvK,
        svws_lehrkraft: svK,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung (${rolle}) übereinstimmend`,
      });
    } else if (!svK) {
      eintraege.push({
        status: "fehlt_im_svws",
        bereich: "Klassenleitung",
        schluessel,
        bezeichnung: bez,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: uvK,
        svws_lehrkraft: null,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung ${bez} (${uvK}) fehlt im SVWS.`,
      });
    } else if (!uvK) {
      eintraege.push({
        status: "neu_im_svws",
        bereich: "Klassenleitung",
        schluessel,
        bezeichnung: bez,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: null,
        svws_lehrkraft: svK,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung ${bez} (${svK}) neu im SVWS.`,
      });
    } else {
      eintraege.push({
        status: "abweichende_lehrkraft",
        bereich: "Klassenleitung",
        schluessel,
        bezeichnung: bez,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: uvK,
        svws_lehrkraft: svK,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung ${bez} weicht ab: UV = ${uvK} vs. SVWS = ${svK}.`,
      });
    }
  }

  const prio = (s: RueckkontrolleEintrag["status"]) =>
    s === "abweichende_lehrkraft"
      ? 0
      : s === "fehlt_im_svws"
        ? 1
        : s === "abweichende_stunden"
          ? 2
          : s === "neu_im_svws"
            ? 3
            : 4;
  eintraege.sort((a, b) => prio(a.status) - prio(b.status) || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const zaehler = {
    gesamt: eintraege.length,
    ok: eintraege.filter((e) => e.status === "ok").length,
    abweichende_lehrkraft: eintraege.filter((e) => e.status === "abweichende_lehrkraft").length,
    abweichende_stunden: eintraege.filter((e) => e.status === "abweichende_stunden").length,
    fehlt_im_svws: eintraege.filter((e) => e.status === "fehlt_im_svws").length,
    neu_im_svws: eintraege.filter((e) => e.status === "neu_im_svws").length,
  };

  return {
    uv_plan_id: paar.plan.plan_id,
    uv_halbjahr: paar.plan.halbjahr,
    paket_halbjahr: paket.abschnitt.halbjahr,
    paket_schule: paket.schule.bezeichnung,
    vollstaendig_abgestimmt:
      zaehler.abweichende_lehrkraft === 0 &&
      zaehler.abweichende_stunden === 0 &&
      zaehler.fehlt_im_svws === 0 &&
      zaehler.neu_im_svws === 0,
    zaehler,
    eintraege,
  };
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
  let backupPath: string | null = null;
  if (conn.dbPath !== ":memory:" && params.backup_dir) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(params.backup_dir, `vor-uebergang-planung-${ts}.sqlite`);
    const res = createVerifiedBackup(conn.sqlite, target, {
      maxBackups: 30,
      prefix: "vor-uebergang-planung-",
    });
    backupPath = res.backupPath;
  }

  // Zuordnungstabelle geplante LG -> eindeutige künftige importierte LG (für Vorgänger-/Wunsch-Erhalt)
  const aufgabeById = new Map(abzugVor.aufgaben.map((a) => [a.aufgabe_id, a]));
  const fachById = new Map(abzugVor.faecher.map((f) => [f.fach_id, f]));
  const svwsKeyZuImportLgId = new Map<string, string[]>();
  for (const slg of paket.lerngruppen) {
    if (slg.scheingruppe_ohne_bedarf || slg.wochenstunden_ch <= 0) continue;
    const fKrz = (slg.fach_statistik_krz || slg.fach_krz).trim().toUpperCase();
    const istKv = istKlassenverbandKursart(slg.kursart) && slg.stufe !== "Sek II";
    const key = istKv
      ? `KV|${normKey(slg.klassen_kuerzel || slg.bezeichnung)}|${normKey(fKrz)}`
      : `K|${normKey(slg.svws_kurzbez || slg.bezeichnung)}|${normKey(fKrz)}|${normKey(kanonischerJahrgang(slg.jahrgang))}`;
    const arr = svwsKeyZuImportLgId.get(key) ?? [];
    arr.push(`LG_${paar.plan.plan_id}_${slg.svws_key}`);
    svwsKeyZuImportLgId.set(key, arr);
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
    const partner = paar.partner;
    const partnerNochPlanung = partner !== null && partner.art === "Planung";

    // 1. Unveränderliche UV-Fassung sichern (ohne temporäre Freitext-Bemerkungen, P1-19)
    conn.db
      .insert(uv_fassung)
      .values({
        fassung_id: fassungId,
        plan_id: planId,
        bezeichnung: fassungBez,
        erstellt_am: jetzt,
        abzug_json: JSON.stringify(snapshot),
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "uv_fassung",
        datensatz_id: fassungId,
        aktion: "uv_fassung_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({
          plan_id: planId,
          bezeichnung: fassungBez,
          backup_datei: backupPath ? path.basename(backupPath) : null,
        }),
      })
      .run();

    // 2. P0-1: Geplante Lerngruppen dieses Halbjahrs ablösen (Partner-Planung ggf. sauber bewahren!)
    const geplanteLgsImPlan = conn.sqlite
      .prepare(
        `SELECT lerngruppe_id, aufgabe_id, jahrgang, bezeichnung, kursart, gilt_in, klassen_kuerzel, svws_kurzbez
         FROM lerngruppe WHERE plan_id = ? AND zeilenart = 'geplant'`,
      )
      .all(planId) as Array<{
      lerngruppe_id: string;
      aufgabe_id: string;
      jahrgang: string;
      bezeichnung: string;
      kursart: string;
      gilt_in: string;
      klassen_kuerzel: string | null;
      svws_kurzbez: string | null;
    }>;

    let umgehaengtePartnerLerngruppen = 0;
    const zuLoeschendeLgIds: string[] = [];
    const altZuNeuLgMap = new Map<string, string>();

    const partnerGiltIn = partner?.halbjahr.endsWith("-2") ? "nur 2. HJ" : "nur 1. HJ";

    for (const lg of geplanteLgsImPlan) {
      if (partnerNochPlanung && partner && (lg.gilt_in === "beide" || lg.gilt_in === partnerGiltIn)) {
        // Für das noch in Planung befindliche Partner-Halbjahr auf dessen plan_id umhängen
        conn.sqlite
          .prepare(`UPDATE lerngruppe SET plan_id = ?, gilt_in = ? WHERE lerngruppe_id = ?`)
          .run(partner.plan_id, partnerGiltIn, lg.lerngruppe_id);

        // Zuteilungen dieser Lerngruppe sauber auf den Zeitraum des Partner-Halbjahrs zuschneiden
        const zRows = conn.sqlite
          .prepare(
            `SELECT person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, bemerkung, erfasst_quelle, stand
             FROM zuteilung WHERE lerngruppe_id = ?`,
          )
          .all(lg.lerngruppe_id) as Array<{
          person_id: string;
          ebene: string;
          gilt_ab: string;
          gilt_bis: string;
          wochenstunden_ch: number;
          deputat_stunden_ch: number;
          doppelbesetzung: number;
          zeilenart: string;
          bemerkung: string | null;
          erfasst_quelle: string;
          stand: string;
        }>;
        conn.sqlite.prepare(`DELETE FROM zuteilung WHERE lerngruppe_id = ?`).run(lg.lerngruppe_id);
        const insZut = conn.sqlite.prepare(
          `INSERT OR REPLACE INTO zuteilung
           (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, bemerkung, erfasst_quelle, stand)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const z of zRows) {
          if (z.gilt_bis < partner.gilt_ab || z.gilt_ab > partner.gilt_bis) continue;
          const neuAb = z.gilt_ab < partner.gilt_ab ? partner.gilt_ab : z.gilt_ab;
          const neuBis = z.gilt_bis > partner.gilt_bis ? partner.gilt_bis : z.gilt_bis;
          if (neuAb > neuBis) continue;
          insZut.run(
            lg.lerngruppe_id,
            z.person_id,
            z.ebene,
            neuAb,
            neuBis,
            z.wochenstunden_ch,
            z.deputat_stunden_ch,
            z.doppelbesetzung,
            z.zeilenart,
            z.bemerkung,
            z.erfasst_quelle,
            z.stand,
          );
        }
        umgehaengtePartnerLerngruppen += 1;
      } else {
        zuLoeschendeLgIds.push(lg.lerngruppe_id);
        const aufg = aufgabeById.get(lg.aufgabe_id);
        const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
        const fKrz = (f?.kuerzel ?? "?").toUpperCase();
        const istKv = istKlassenverbandKursart(lg.kursart) && aufg?.stufe !== "Sek II";
        const key = istKv
          ? `KV|${normKey(lg.klassen_kuerzel || lg.bezeichnung)}|${normKey(fKrz)}`
          : `K|${normKey(lg.svws_kurzbez || lg.bezeichnung)}|${normKey(fKrz)}|${normKey(kanonischerJahrgang(lg.jahrgang))}`;
        const matches = svwsKeyZuImportLgId.get(key);
        if (matches && matches.length === 1) {
          altZuNeuLgMap.set(lg.lerngruppe_id, matches[0]!);
        }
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
    conn.sqlite.prepare(`DELETE FROM bedarf WHERE plan_id = ? AND zeilenart = 'geplant'`).run(planId);
    conn.sqlite.prepare(`DELETE FROM kapazitaet WHERE plan_id = ? AND zeilenart = 'geplant'`).run(planId);
    conn.sqlite.prepare(`DELETE FROM jahrgangsgeruest WHERE plan_id = ? AND zeilenart = 'geplant'`).run(planId);
    conn.sqlite
      .prepare(
        `DELETE FROM einsatz
         WHERE plan_id = ? AND zeilenart = 'geplant'
           AND aufgabe_id IN (SELECT aufgabe_id FROM aufgabe WHERE art = 'Klassenleitung')`,
      )
      .run(planId);

    // P2-18 & R9: Offene Delta-Varianten, die auf diesem nun gültigen Planstand aufbauen, sauber entfernen
    const alteVarianten = conn.sqlite
      .prepare(`SELECT plan_id FROM planstand WHERE art = 'Variante' AND basis_plan_id = ?`)
      .all(planId) as Array<{ plan_id: string }>;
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

    // 3. Planstand auf 'gültig' umstellen, Partner-Version ggf. erhöhen (N11) & temporäre Klärungsnotizen bereinigen (P1-19)
    conn.db
      .update(planstand)
      .set({ art: "gültig", stand: paket.erzeugt_am.slice(0, 10) })
      .where(eq(planstand.plan_id, planId))
      .run();
    if (partnerNochPlanung && partner && umgehaengtePartnerLerngruppen > 0) {
      conn.sqlite
        .prepare(`UPDATE planstand SET version = version + 1, stand = ? WHERE plan_id = ?`)
        .run(paket.erzeugt_am.slice(0, 10), partner.plan_id);
    }
    conn.db.delete(uv_konflikt_status).where(eq(uv_konflikt_status.plan_id, planId)).run();

    // Wenn kein Partner-Halbjahr mehr in Planung ist (Planjahr vollständig abgeschlossen):
    // restliche Notizen, Bemerkungen, UV-Fassungen UND Freitexte in Undo-Snapshots des Änderungsprotokolls löschen (P1-19 & R9)
    if (!partnerNochPlanung) {
      const paarIds = partner ? [planId, partner.plan_id] : [planId];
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
          try {
            const parsed = JSON.parse(f.abzug_json) as UvFassungSnapshot;
            let changed = false;
            for (const row of parsed.lerngruppen ?? []) {
              if (row.bemerkung !== null) {
                row.bemerkung = null;
                changed = true;
              }
            }
            if (changed) {
              conn.sqlite
                .prepare(`UPDATE uv_fassung SET abzug_json = ? WHERE fassung_id = ?`)
                .run(JSON.stringify(parsed), f.fassung_id);
            }
          } catch {
            // Ungültiges JSON nicht anfassen
          }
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
          let newAlt = pr.alt_wert_json;
          let altChanged = false;
          if (pr.alt_wert_json) {
            try {
              const snap = JSON.parse(pr.alt_wert_json) as Record<string, Array<{ bemerkung?: string | null }>>;
              for (const arr of Object.values(snap)) {
                if (!Array.isArray(arr)) continue;
                for (const z of arr) {
                  if (z && typeof z === "object" && z.bemerkung) {
                    z.bemerkung = null;
                    altChanged = true;
                  }
                }
              }
              if (altChanged) newAlt = JSON.stringify(snap);
            } catch {
              // Unstrukturiertes JSON nicht anfassen
            }
          }
          let newNeu = pr.neu_wert_json;
          let neuChanged = false;
          if (pr.neu_wert_json) {
            try {
              const meta = JSON.parse(pr.neu_wert_json) as Record<string, unknown>;
              if ("nachher_signatur" in meta) {
                delete meta.nachher_signatur;
                neuChanged = true;
              }
              if ("bemerkung" in meta) {
                delete meta.bemerkung;
                neuChanged = true;
              }
              if (neuChanged) newNeu = JSON.stringify(meta);
            } catch {
              // Unstrukturiertes JSON nicht anfassen
            }
          }
          if (altChanged || neuChanged) {
            conn.sqlite
              .prepare(`UPDATE aenderungsprotokoll SET alt_wert_json = ?, neu_wert_json = ? WHERE log_id = ?`)
              .run(newAlt, newNeu, pr.log_id);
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

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "planstand",
        datensatz_id: planId,
        aktion: "planung_zu_gueltig",
        alt_wert_json: JSON.stringify({ art: "Planung", offene_abweichungen: offeneSchluessel.length }),
        neu_wert_json: JSON.stringify({
          art: "gültig",
          fassung_id: fassungId,
          abgeloeste_geplante_lgs: zuLoeschendeLgIds.length,
          umgehaengte_partner_lgs: umgehaengtePartnerLerngruppen,
          import_lerngruppen: imp.lerngruppen,
          import_zuteilungen: imp.zuteilungen,
        }),
      })
      .run();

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
