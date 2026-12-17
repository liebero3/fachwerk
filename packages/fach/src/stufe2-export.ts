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
  type ImportPaketV1,
} from "@fachwerk/schema";
import { ermittleWirksameZuteilungen, pruefeUnterrichtsQualifikation } from "./abfragen.ts";
import { ladePlanAbzugAusDb, uebernehmeImportPaket } from "./import-service.ts";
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
    bemerkung: l.entscheidung?.bemerkung ?? l.vorschlag?.bemerkung ?? null,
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

/** Berechnet automatisch die Änderungsliste zwischen einer gespeicherten UV-Fassung und dem aktuellen Stand. */
export function berechneUvFassungsDiff(
  abzug: PlanAbzug,
  planId: string,
  fassungId: string,
  zuteilungenOverride?: ZuteilungRec[],
): {
  fassung_id: string;
  fassung_bezeichnung: string;
  fassung_erstellt_am: string;
  aenderungen: UvFassungAenderung[];
} {
  const fRow = (abzug.uv_fassungen ?? []).find((f) => f.fassung_id === fassungId);
  if (!fRow) throw new Fachfehler(`UV-Fassung nicht gefunden: ${fassungId}`, 404);

  const altSnap = JSON.parse(fRow.abzug_json) as UvFassungSnapshot;
  const neuSnap = erstelleUvSnapshot(abzug, planId, "Aktueller Stand", new Date().toISOString(), zuteilungenOverride);

  const altById = new Map(altSnap.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const neuById = new Map(neuSnap.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const aenderungen: UvFassungAenderung[] = [];

  for (const neu of neuSnap.lerngruppen) {
    const alt = altById.get(neu.lerngruppe_id);
    if (!alt) {
      aenderungen.push({
        typ: "neu",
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
    if (alt.doppel_kuerzel.join(",") !== neu.doppel_kuerzel.join(",")) {
      gr.push(`Doppelbesetzung ${alt.doppel_kuerzel.join("/") || "–"} → ${neu.doppel_kuerzel.join("/") || "–"}`);
    }
    if (gr.length > 0) {
      aenderungen.push({
        typ: "geaendert",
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

  aenderungen.sort(
    (a, b) => a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"),
  );

  return {
    fassung_id: fRow.fassung_id,
    fassung_bezeichnung: fRow.bezeichnung,
    fassung_erstellt_am: fRow.erstellt_am,
    aenderungen,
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
        abgang_hinweis:
          lk.abgang_voraussichtlich && lk.abgang_voraussichtlich <= ws.paar_bis
            ? `Abgang ${lk.abgang_voraussichtlich}`
            : null,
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
  optionen?: { seitFassungId?: string | null; zuteilungenOverride?: ZuteilungRec[] },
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

  if (optionen?.seitFassungId) {
    const diff = berechneUvFassungsDiff(abzug, planId, optionen.seitFassungId, optionen.zuteilungenOverride);
    deltaMeta = {
      fassung_id: diff.fassung_id,
      bezeichnung: diff.fassung_bezeichnung,
      erstellt_am: diff.fassung_erstellt_am,
    };
    fassungsDiff = diff.aenderungen;
    filterIds = new Set(diff.aenderungen.map((a) => a.lerngruppe_id));
  }

  // 1. Klassenleitungen
  const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
  const klassenleitungen = abzug.einsaetze
    .filter((e) => e.plan_id === ws.plan.plan_id && klAufgabeIds.has(e.aufgabe_id))
    .map((e) => {
      const p = personById.get(e.person_id);
      return {
        klasse: e.detail,
        person_kuerzel: p?.kuerzel ?? e.person_id,
        person_name: p ? `${p.name}${p.vorname ? `, ${p.vorname}` : ""}` : e.person_id,
        rolle: e.rolle,
      };
    })
    .sort((a, b) => a.klasse.localeCompare(b.klasse, "de", { numeric: true }) || a.rolle.localeCompare(b.rolle, "de"));

  const zielLgs = filterIds
    ? ws.lerngruppen.filter((l) => filterIds!.has(l.lerngruppe_id))
    : ws.lerngruppen;

  // 2. Kurse & Kurslehrkräfte
  const kurse = zielLgs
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
      doppelbesetzung: l.doppelbesetzungen
        .map((d) => `${d.person_kuerzel} (${(d.deputat_stunden_ch / 100).toFixed(1)})`)
        .join(", "),
      hinweis: l.hat_zeitwechsel
        ? l.zeitscheiben.map((z) => `${z.person_kuerzel} ${z.gilt_ab}–${z.gilt_bis}`).join("; ")
        : l.kooperation !== "nein"
          ? l.kooperation
          : "",
    }))
    .sort(
      (a, b) =>
        a.jahrgang.localeCompare(b.jahrgang, "de", { numeric: true }) ||
        a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") ||
        a.kurzbez.localeCompare(b.kurzbez, "de"),
    );

  // 3. Fachlehrkräfte im Klassenverband (gruppiert nach Klasse & Fach für Gruppenprozess in SchILD/SVWS)
  const klassenverband = zielLgs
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
      doppelbesetzung: l.doppelbesetzungen
        .map((d) => `${d.person_kuerzel} (${(d.deputat_stunden_ch / 100).toFixed(1)})`)
        .join(", "),
      hinweis: l.hat_zeitwechsel
        ? l.zeitscheiben.map((z) => `${z.person_kuerzel} ${z.gilt_ab}–${z.gilt_bis}`).join("; ")
        : "",
    }))
    .sort(
      (a, b) =>
        a.klasse.localeCompare(b.klasse, "de", { numeric: true }) ||
        a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de"),
    );

  // 4. Abweichungen gegenüber Fachschaftsvorschlag / Vorjahr (auch für Rückmeldeblätter)
  const aenderungenGegenueberVorschlag = ws.lerngruppen
    .filter(
      (l) =>
        (l.vorschlag && l.wirksam && l.vorschlag.person_id !== l.wirksam.person_id) ||
        (l.entscheidung?.bemerkung && l.entscheidung.bemerkung.trim().length > 0),
    )
    .map((l) => ({
      fach_kuerzel: l.fach_kuerzel,
      bezeichnung: l.bezeichnung,
      jahrgang: l.jahrgang,
      vorjahr_kuerzel: l.vorgaenger_kuerzel ?? "–",
      vorschlag_kuerzel: l.vorschlag?.person_kuerzel ?? "–",
      entscheidung_kuerzel: l.wirksam?.person_kuerzel ?? "–",
      begruendung: l.entscheidung?.bemerkung ?? "",
    }));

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
  // Schutz gegen CSV-/Excel-Formel-Injection
  if (/^[=+\-@\t\r]/.test(s)) {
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

  // UV-Bestand im Ziel-Halbjahr aufbauen
  const uvLgs = holeJahrespaarLerngruppen(abzug, paar).filter(
    (l) => giltLerngruppeImPlan(l, paar.plan) && l.wochenstunden_ch > 0 && l.kooperation !== "Kurs an Partnerschule",
  );
  const wirksamUv = ermittleWirksameZuteilungen(abzug, paar.plan.plan_id);
  const uvHauptByLg = new Map<string, { kuerzel: string; stdCh: Centihours }>();
  for (const w of wirksamUv) {
    if (!w.zuteilung.doppelbesetzung && !uvHauptByLg.has(w.lerngruppe.lerngruppe_id)) {
      const krz = personById.get(w.zuteilung.person_id)?.kuerzel.trim().toUpperCase() ?? w.zuteilung.person_id;
      uvHauptByLg.set(w.lerngruppe.lerngruppe_id, { kuerzel: krz, stdCh: w.zuteilung.deputat_stunden_ch });
    }
  }

  type NormLg = {
    bereich: "Kurs" | "Klassenverband";
    schluessel: string;
    bezeichnung: string;
    fachKrz: string;
    jahrgang: string;
    lehrkraft: string | null;
    stundenCh: Centihours;
  };

  const uvMap = new Map<string, NormLg>();
  for (const lg of uvLgs) {
    const aufg = aufgabeById.get(lg.aufgabe_id);
    const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const fKrz = (f?.kuerzel ?? "?").toUpperCase();
    const istKv = istKlassenverbandKursart(lg.kursart) && aufg?.stufe !== "Sek II";
    const key = istKv
      ? `KV|${normKey(lg.klassen_kuerzel || lg.bezeichnung)}|${normKey(fKrz)}`
      : `K|${normKey(lg.svws_kurzbez || lg.bezeichnung)}|${normKey(fKrz)}|${normKey(kanonischerJahrgang(lg.jahrgang))}`;
    const haupt = uvHauptByLg.get(lg.lerngruppe_id);
    uvMap.set(key, {
      bereich: istKv ? "Klassenverband" : "Kurs",
      schluessel: key,
      bezeichnung: istKv ? (lg.klassen_kuerzel || lg.bezeichnung) : (lg.svws_kurzbez || lg.bezeichnung),
      fachKrz: fKrz,
      jahrgang: kanonischerJahrgang(lg.jahrgang),
      lehrkraft: haupt?.kuerzel ?? null,
      stundenCh: lg.wochenstunden_ch,
    });
  }

  const svwsMap = new Map<string, NormLg>();
  for (const slg of paket.lerngruppen) {
    if (slg.scheingruppe_ohne_bedarf || slg.wochenstunden_ch <= 0) continue;
    const fKrz = (slg.fach_statistik_krz || slg.fach_krz).trim().toUpperCase();
    const istKv = istKlassenverbandKursart(slg.kursart) && slg.stufe !== "Sek II";
    const key = istKv
      ? `KV|${normKey(slg.klassen_kuerzel || slg.bezeichnung)}|${normKey(fKrz)}`
      : `K|${normKey(slg.svws_kurzbez || slg.bezeichnung)}|${normKey(fKrz)}|${normKey(kanonischerJahrgang(slg.jahrgang))}`;
    const hauptZ = slg.zuteilungen.find((z) => !z.doppelbesetzung);
    const krz = hauptZ ? (svwsLehrerKrz.get(hauptZ.svws_lehrer_id) ?? `#${hauptZ.svws_lehrer_id}`) : null;
    svwsMap.set(key, {
      bereich: istKv ? "Klassenverband" : "Kurs",
      schluessel: key,
      bezeichnung: istKv ? (slg.klassen_kuerzel || slg.bezeichnung) : (slg.svws_kurzbez || slg.bezeichnung),
      fachKrz: fKrz,
      jahrgang: kanonischerJahrgang(slg.jahrgang),
      lehrkraft: krz,
      stundenCh: slg.wochenstunden_ch,
    });
  }

  const eintraege: RueckkontrolleEintrag[] = [];

  for (const [key, uv] of uvMap.entries()) {
    const sv = svwsMap.get(key);
    if (!sv) {
      eintraege.push({
        status: "fehlt_im_svws",
        bereich: uv.bereich,
        schluessel: key,
        bezeichnung: uv.bezeichnung,
        fach_kuerzel: uv.fachKrz,
        jahrgang: uv.jahrgang,
        uv_lehrkraft: uv.lehrkraft,
        svws_lehrkraft: null,
        uv_stunden_ch: uv.stundenCh,
        svws_stunden_ch: null,
        detail: `In UV geplant (${uv.lehrkraft ?? "unbesetzt"}, ${(uv.stundenCh / 100).toFixed(1)} Std.), im SVWS-Paket nicht gefunden.`,
      });
      continue;
    }
    if (uv.lehrkraft !== sv.lehrkraft) {
      eintraege.push({
        status: "abweichende_lehrkraft",
        bereich: uv.bereich,
        schluessel: key,
        bezeichnung: uv.bezeichnung,
        fach_kuerzel: uv.fachKrz,
        jahrgang: uv.jahrgang,
        uv_lehrkraft: uv.lehrkraft,
        svws_lehrkraft: sv.lehrkraft,
        uv_stunden_ch: uv.stundenCh,
        svws_stunden_ch: sv.stundenCh,
        detail: `Lehrkraft weicht ab: UV = ${uv.lehrkraft ?? "unbesetzt"} vs. SVWS = ${sv.lehrkraft ?? "unbesetzt"}.`,
      });
    } else if (Math.abs(uv.stundenCh - sv.stundenCh) > 1) {
      eintraege.push({
        status: "abweichende_stunden",
        bereich: uv.bereich,
        schluessel: key,
        bezeichnung: uv.bezeichnung,
        fach_kuerzel: uv.fachKrz,
        jahrgang: uv.jahrgang,
        uv_lehrkraft: uv.lehrkraft,
        svws_lehrkraft: sv.lehrkraft,
        uv_stunden_ch: uv.stundenCh,
        svws_stunden_ch: sv.stundenCh,
        detail: `Stunden weichen ab: UV = ${(uv.stundenCh / 100).toFixed(1)} Std. vs. SVWS = ${(sv.stundenCh / 100).toFixed(1)} Std.`,
      });
    } else {
      eintraege.push({
        status: "ok",
        bereich: uv.bereich,
        schluessel: key,
        bezeichnung: uv.bezeichnung,
        fach_kuerzel: uv.fachKrz,
        jahrgang: uv.jahrgang,
        uv_lehrkraft: uv.lehrkraft,
        svws_lehrkraft: sv.lehrkraft,
        uv_stunden_ch: uv.stundenCh,
        svws_stunden_ch: sv.stundenCh,
        detail: "Übereinstimmend",
      });
    }
  }

  for (const [key, sv] of svwsMap.entries()) {
    if (!uvMap.has(key)) {
      eintraege.push({
        status: "neu_im_svws",
        bereich: sv.bereich,
        schluessel: key,
        bezeichnung: sv.bezeichnung,
        fach_kuerzel: sv.fachKrz,
        jahrgang: sv.jahrgang,
        uv_lehrkraft: null,
        svws_lehrkraft: sv.lehrkraft,
        uv_stunden_ch: null,
        svws_stunden_ch: sv.stundenCh,
        detail: `Im SVWS vorhanden (${sv.lehrkraft ?? "unbesetzt"}, ${(sv.stundenCh / 100).toFixed(1)} Std.), in UV nicht geplant.`,
      });
    }
  }

  // Klassenleitungen ebenfalls gegenprüfen
  const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
  const uvKlMap = new Map<string, string>();
  for (const e of abzug.einsaetze) {
    if (e.plan_id === paar.plan.plan_id && klAufgabeIds.has(e.aufgabe_id) && e.rolle === "Leitung") {
      const krz = personById.get(e.person_id)?.kuerzel.trim().toUpperCase() ?? e.person_id;
      uvKlMap.set(normKey(e.detail), krz);
    }
  }
  const svKlMap = new Map<string, string>();
  for (const kl of paket.klassenleitungen) {
    if (kl.rolle === "Leitung") {
      const krz = svwsLehrerKrz.get(kl.svws_lehrer_id) ?? `#${kl.svws_lehrer_id}`;
      svKlMap.set(normKey(kl.klassen_kuerzel), krz);
    }
  }
  const alleKl = new Set([...uvKlMap.keys(), ...svKlMap.keys()]);
  for (const klKey of alleKl) {
    const uvK = uvKlMap.get(klKey) ?? null;
    const svK = svKlMap.get(klKey) ?? null;
    if (uvK === svK) {
      eintraege.push({
        status: "ok",
        bereich: "Klassenleitung",
        schluessel: `KL|${klKey}`,
        bezeichnung: klKey,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: uvK,
        svws_lehrkraft: svK,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: "Klassenleitung übereinstimmend",
      });
    } else if (!svK) {
      eintraege.push({
        status: "fehlt_im_svws",
        bereich: "Klassenleitung",
        schluessel: `KL|${klKey}`,
        bezeichnung: klKey,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: uvK,
        svws_lehrkraft: null,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung ${klKey} (${uvK}) fehlt im SVWS.`,
      });
    } else if (!uvK) {
      eintraege.push({
        status: "neu_im_svws",
        bereich: "Klassenleitung",
        schluessel: `KL|${klKey}`,
        bezeichnung: klKey,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: null,
        svws_lehrkraft: svK,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung ${klKey} (${svK}) neu im SVWS.`,
      });
    } else {
      eintraege.push({
        status: "abweichende_lehrkraft",
        bereich: "Klassenleitung",
        schluessel: `KL|${klKey}`,
        bezeichnung: klKey,
        fach_kuerzel: "KL",
        jahrgang: klKey.replace(/[A-Z]+$/i, ""),
        uv_lehrkraft: uvK,
        svws_lehrkraft: svK,
        uv_stunden_ch: null,
        svws_stunden_ch: null,
        detail: `Klassenleitung ${klKey} weicht ab: UV = ${uvK} vs. SVWS = ${svK}.`,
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
 * Modus „Übergang Planung → gültig inkl. Rückkontrolle“ (UI/UX-Konzept 4.6):
 * 1. Erzeugt automatisch eine unveränderliche UV-Fassung des geplanten Stands („Vor Übergang Planung → gültig“)
 * 2. Bereinigt temporäre UV-Klärungsnotizen (Datenschutz: werden mit Abschluss des Planjahrs gelöscht)
 * 3. Stellt den Planstand auf `gültig` um und übernimmt das geprüfte SVWS-Importpaket atomar.
 */
export function uebernehmePlanungZuGueltig(
  conn: FachwerkConnection,
  paket: ImportPaketV1,
  params: {
    uv_plan_id: string;
    backup_dir: string;
    benutzer_kennung: string;
    uebungsdaten?: boolean;
  },
): {
  planId: string;
  fassung_id: string;
  backupPath: string | null;
  rueckkontrolle: RueckkontrolleBericht;
  personen: number;
  lerngruppen: number;
  zuteilungen: number;
} {
  const abzugVor = ladePlanAbzugAusDb(conn.db);
  const paar = ermittleJahrespaar(abzugVor, params.uv_plan_id);
  if (!paar) throw new Fachfehler(`UV-Planstand nicht gefunden: ${params.uv_plan_id}`, 404);
  if (paar.plan.halbjahr !== paket.abschnitt.halbjahr) {
    throw new Fachfehler(
      `Halbjahr im Paket (${paket.abschnitt.halbjahr}) passt nicht zum gewählten Planungs-Planstand (${paar.plan.halbjahr}).`,
      400,
    );
  }
  const rueckkontrolle = vergleicheImportPaketMitUvPlan(abzugVor, paar.plan.plan_id, paket);

  // 1. Festgeschriebene UV-Entscheidung als unveränderliche Fassung sichern (inkl. Vorab-Backup)
  const fassung = erstelleUvFassung(conn, {
    plan_id: paar.plan.plan_id,
    bezeichnung: `Stand vor Übergang Planung → gültig (${paket.abschnitt.halbjahr})`,
    backup_dir: params.backup_dir,
    benutzer_kennung: params.benutzer_kennung,
  });

  // 2. Planstand auf 'gültig' umstellen & temporäre UV-Klärungsnotizen dieses Halbjahrs löschen
  withImmediateTransaction(conn.sqlite, () => {
    conn.db
      .update(planstand)
      .set({ art: "gültig", stand: paket.erzeugt_am.slice(0, 10) })
      .where(eq(planstand.plan_id, paar.plan.plan_id))
      .run();
    conn.db
      .delete(uv_konflikt_status)
      .where(eq(uv_konflikt_status.plan_id, paar.plan.plan_id))
      .run();
  });

  // 3. SVWS-Ist importieren (übernimmt SVWS-Zeilen in den jetzt gültigen Planstand)
  const imp = uebernehmeImportPaket(conn, paket, {
    backupDir: params.backup_dir,
    uebungsdaten: params.uebungsdaten ?? false,
  });

  return {
    planId: imp.planId,
    fassung_id: fassung.fassung_id,
    backupPath: imp.backupPath,
    rueckkontrolle,
    personen: imp.personen,
    lerngruppen: imp.lerngruppen,
    zuteilungen: imp.zuteilungen,
  };
}
