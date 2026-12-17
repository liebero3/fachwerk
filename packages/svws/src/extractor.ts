import {
  DiagnoseBerichtSchema,
  IMPORT_PAKET_FORMAT,
  ImportPaketV1Schema,
  toCentihours,
  type DiagnoseBericht,
  type ImportAnrechnungSchema,
  type ImportFachSchema,
  type ImportFunktionSchema,
  type ImportJahrgangSchema,
  type ImportKapazitaetSchema,
  type ImportKlassenleitungSchema,
  type ImportLerngruppeSchema,
  type ImportPaketV1,
  type ImportPersonSchema,
  type ImportQualifikationSchema,
  type ImportWarnung,
} from "@fachwerk/schema/client";
import type { z } from "zod";
import type { SqliteReadonlyAdapter } from "./adapter.ts";
import {
  lookupLehrbefaehigung,
  mapAnerkennung,
  mapAnrechnungTopf,
  mapEinsatzstatus,
  mapMehrMinderleistung,
  stufenAusLehramt,
} from "./asd.ts";

export const EXTRAKTOR_VERSION = "0.1.0";

export type Sha256Fn = (text: string) => Promise<string>;

const PFLICHT_TABELLEN = [
  "EigeneSchule",
  "Schuljahresabschnitte",
  "EigeneSchule_Faecher",
  "EigeneSchule_Jahrgaenge",
  "K_Lehrer",
  "LehrerAbschnittsdaten",
  "Klassen",
  "Schueler",
  "SchuelerLernabschnittsdaten",
  "SchuelerLeistungsdaten",
] as const;

function asStr(v: unknown, fallback = ""): string {
  return v === null || v === undefined ? fallback : String(v);
}

function asNullableStr(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function asNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function mapPersonTyp(raw: unknown): "LEHRKRAFT" | "SEKRETARIAT" | "PERSONAL" | "EXTERN" | "SONSTIGE" {
  const s = asStr(raw, "LEHRKRAFT").trim().toUpperCase();
  if (s === "SEKRETARIAT" || s === "PERSONAL" || s === "EXTERN" || s === "SONSTIGE") return s;
  return "LEHRKRAFT";
}

function mapRechtsverhaeltnisStatus(raw: string | null): string | null {
  if (!raw) return null;
  const r = raw.trim().toUpperCase();
  if (r === "L") return "Lebenszeit";
  if (r === "P") return "Probezeit";
  if (r === "W") return "Vorbereitungsdienst";
  if (r === "N") return "Tarif unbefristet";
  if (r === "B") return "Tarif befristet";
  return raw;
}

function sekStufeAusJahrgang(jg: string, rawSek: string | null): "Sek I" | "Sek II" {
  const s = (rawSek ?? "").toUpperCase();
  if (s.includes("II") || s === "SII") return "Sek II";
  const j = jg.trim().toUpperCase();
  if (j === "EF" || j === "Q1" || j === "Q2" || j === "11" || j === "12" || j === "13") return "Sek II";
  return "Sek I";
}

function halbjahrGrenzen(jahr: number, abschnitt: number): {
  schuljahr: string;
  halbjahr: string;
  gilt_ab: string;
  gilt_bis: string;
} {
  const nextShort = String((jahr + 1) % 100).padStart(2, "0");
  const schuljahr = `${jahr}/${nextShort}`;
  const halbjahr = `${schuljahr}-${abschnitt}`;
  if (abschnitt === 1) {
    return { schuljahr, halbjahr, gilt_ab: `${jahr}-08-01`, gilt_bis: `${jahr + 1}-01-31` };
  }
  return { schuljahr, halbjahr, gilt_ab: `${jahr + 1}-02-01`, gilt_bis: `${jahr + 1}-07-31` };
}

function hashSchuelerMenge(ids: Set<number>): string {
  const sorted = [...ids].sort((a, b) => a - b).join(",");
  let h = 0x811c9dc5;
  for (let i = 0; i < sorted.length; i++) {
    h ^= sorted.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function berechneModus(values: number[]): { modus: number; uneinheitlich: boolean } {
  const valid = values.filter((v) => v > 0);
  if (valid.length === 0) return { modus: 0, uneinheitlich: values.length > 0 };
  const counts = new Map<number, number>();
  for (const v of valid) counts.set(v, (counts.get(v) ?? 0) + 1);
  let bestVal = valid[0]!;
  let bestCnt = 0;
  for (const [val, cnt] of counts.entries()) {
    if (cnt > bestCnt || (cnt === bestCnt && val > bestVal)) {
      bestVal = val;
      bestCnt = cnt;
    }
  }
  return { modus: bestVal, uneinheitlich: counts.size > 1 };
}

function pruefePflichtTabellen(adapter: SqliteReadonlyAdapter): Set<string> {
  const tables = adapter.listTables();
  const fehlend = PFLICHT_TABELLEN.filter((t) => !tables.has(t));
  if (fehlend.length > 0) {
    throw new Error(`Ungültige oder unvollständige SVWS-SQLite-Datei: Tabellen fehlen (${fehlend.join(", ")}).`);
  }
  // Spaltenprüfung (Fähigkeitsprüfung statt starrer Revisions-Sperre)
  const pflichtSpalten: Array<[string, string[]]> = [
    ["K_Lehrer", ["ID", "Kuerzel", "Nachname"]],
    ["LehrerAbschnittsdaten", ["ID", "Lehrer_ID", "Schuljahresabschnitts_ID", "PflichtstdSoll"]],
    ["SchuelerLeistungsdaten", ["Abschnitt_ID", "Fach_ID", "Fachlehrer_ID", "Kurs_ID", "Wochenstunden"]],
  ];
  for (const [tbl, cols] of pflichtSpalten) {
    const present = adapter.getTableColumns(tbl);
    const missingCols = cols.filter((c) => !present.has(c));
    if (missingCols.length > 0) {
      throw new Error(`Pflichtspalten fehlen in ${tbl}: ${missingCols.join(", ")}`);
    }
  }
  return tables;
}

function waehleAbschnitt(
  adapter: SqliteReadonlyAdapter,
  abschnittIdOverride?: number,
): { id: number; jahr: number; abschnitt: number; istAktuellerAbschnitt: boolean } {
  const schule = adapter.query<{ Schuljahresabschnitts_ID: number | null }>(
    `SELECT Schuljahresabschnitts_ID FROM EigeneSchule LIMIT 1`,
  )[0];
  const aktuellerId = schule?.Schuljahresabschnitts_ID ?? null;

  if (abschnittIdOverride !== undefined) {
    const row = adapter.query<{ ID: number; Jahr: number; Abschnitt: number }>(
      `SELECT ID, Jahr, Abschnitt FROM Schuljahresabschnitte WHERE ID = ?`,
      [abschnittIdOverride],
    )[0];
    if (!row) throw new Error(`Schuljahresabschnitt ID ${abschnittIdOverride} nicht gefunden.`);
    return {
      id: row.ID,
      jahr: row.Jahr,
      abschnitt: row.Abschnitt,
      istAktuellerAbschnitt: aktuellerId === row.ID,
    };
  }

  // Vorbelegung: neuester Abschnitt mit LehrerAbschnittsdaten
  const mitLehrern = adapter.query<{ ID: number; Jahr: number; Abschnitt: number }>(
    `SELECT s.ID, s.Jahr, s.Abschnitt
     FROM Schuljahresabschnitte s
     WHERE EXISTS (SELECT 1 FROM LehrerAbschnittsdaten la WHERE la.Schuljahresabschnitts_ID = s.ID)
     ORDER BY s.Jahr DESC, s.Abschnitt DESC
     LIMIT 1`,
  )[0];
  if (mitLehrern) {
    return {
      id: mitLehrern.ID,
      jahr: mitLehrern.Jahr,
      abschnitt: mitLehrern.Abschnitt,
      istAktuellerAbschnitt: aktuellerId === mitLehrern.ID,
    };
  }
  const fallback = adapter.query<{ ID: number; Jahr: number; Abschnitt: number }>(
    `SELECT ID, Jahr, Abschnitt FROM Schuljahresabschnitte ORDER BY Jahr DESC, Abschnitt DESC LIMIT 1`,
  )[0];
  if (!fallback) throw new Error("Keine Schuljahresabschnitte in der SVWS-Datenbank gefunden.");
  return {
    id: fallback.ID,
    jahr: fallback.Jahr,
    abschnitt: fallback.Abschnitt,
    istAktuellerAbschnitt: aktuellerId === fallback.ID,
  };
}

/**
 * Extrahiert ein minimales, prüfsummengesichertes fachwerk-import.v1.json aus einer
 * SVWS-SQLite-Sicherung (read-only). Liest Credentials/Benutzer NIE und überträgt
 * weder Schüler-Einzeldaten noch amtliche Ermäßigungs-/Abwesenheitsgründe.
 */
export async function extrahiereImportPaket(
  adapter: SqliteReadonlyAdapter,
  sha256: Sha256Fn,
  optionen?: { abschnittId?: number; erzeugtAm?: string },
): Promise<ImportPaketV1> {
  const tables = pruefePflichtTabellen(adapter);
  const warnungen: ImportWarnung[] = [];
  const erzeugtAm = optionen?.erzeugtAm ?? new Date().toISOString();

  // Schritt 0: Schema_Status & Schule
  let svwsRevision: number | null = null;
  let isTainted = false;
  if (tables.has("Schema_Status")) {
    const st = adapter.query<{ Revision: number | null; IsTainted: number | null }>(
      `SELECT Revision, IsTainted FROM Schema_Status LIMIT 1`,
    )[0];
    if (st) {
      svwsRevision = st.Revision ?? null;
      isTainted = Boolean(st.IsTainted);
    }
  }
  if (svwsRevision !== null && svwsRevision < 45) {
    warnungen.push({
      kategorie: "zur_kenntnis",
      code: "ALTE_SVWS_REVISION",
      text: `SVWS-Schema-Revision ${svwsRevision} liegt unter 45 – bitte Lehrbefähigungen prüfen.`,
    });
  }

  const schuleRow = adapter.query<{
    SchulNr: string | null;
    SchulformKrz: string | null;
    Bezeichnung1: string | null;
  }>(`SELECT SchulNr, SchulformKrz, Bezeichnung1 FROM EigeneSchule LIMIT 1`)[0];

  const abschnitt = waehleAbschnitt(adapter, optionen?.abschnittId);
  const grenzen = halbjahrGrenzen(abschnitt.jahr, abschnitt.abschnitt);

  // Prüfe optionales UV-Profil
  let uvGefuellt = false;
  if (tables.has("UV_Lerngruppen")) {
    const uvCnt = adapter.query<{ c: number }>(`SELECT COUNT(*) AS c FROM UV_Lerngruppen`)[0]?.c ?? 0;
    uvGefuellt = uvCnt > 0;
  }

  // Schritt 1: Fächer & Jahrgänge
  const fachCols = adapter.getTableColumns("EigeneSchule_Faecher");
  const hasAufgabenfeld = fachCols.has("Aufgabenfeld");
  const fachRows = adapter.query<Record<string, unknown>>(
    `SELECT ID, FachKrz, Bezeichnung, StatistikKrz, Sichtbar${hasAufgabenfeld ? ", Aufgabenfeld" : ""}
     FROM EigeneSchule_Faecher`,
  );
  const faecher: Array<z.infer<typeof ImportFachSchema>> = [];
  const fachById = new Map<number, { fachKrz: string; statKrz: string; bez: string }>();
  for (const r of fachRows) {
    const id = asNum(r.ID);
    const fachKrz = asStr(r.FachKrz).trim();
    const statKrz = (asStr(r.StatistikKrz).trim() || fachKrz).toUpperCase();
    const bez = asStr(r.Bezeichnung, fachKrz).trim();
    fachById.set(id, { fachKrz, statKrz, bez });
    faecher.push({
      svws_id: id,
      fach_krz: fachKrz,
      statistik_krz: statKrz,
      bezeichnung: bez,
      faechergruppe: hasAufgabenfeld ? asStr(r.Aufgabenfeld) : "",
      sichtbar: asStr(r.Sichtbar, "+") !== "-",
    });
  }

  const jgRows = adapter.query<{ ID: number; InternKrz: string | null; ASDJahrgang: string | null; SekStufe: string | null }>(
    `SELECT ID, InternKrz, ASDJahrgang, SekStufe FROM EigeneSchule_Jahrgaenge`,
  );
  const jgById = new Map<number, { kuerzel: string; sekStufe: "Sek I" | "Sek II" }>();
  for (const r of jgRows) {
    const krz = (asNullableStr(r.InternKrz) ?? asNullableStr(r.ASDJahrgang) ?? String(r.ID)).trim();
    jgById.set(r.ID, { kuerzel: krz, sekStufe: sekStufeAusJahrgang(krz, r.SekStufe) });
  }

  // Schritt 2: Personen (K_Lehrer – bewusst OHNE Geburtsdatum im Basis-Extrakt!)
  const lehrerCols = adapter.getTableColumns("K_Lehrer");
  const hasGuId = lehrerCols.has("GU_ID");
  const hasPersonTyp = lehrerCols.has("PersonTyp");
  const lehrerRows = adapter.query<Record<string, unknown>>(
    `SELECT ID, Kuerzel, Nachname, Vorname, Amtsbezeichnung, DatumZugang, DatumAbgang, GrundAbgang, Sichtbar
            ${hasGuId ? ", GU_ID" : ""}${hasPersonTyp ? ", PersonTyp" : ""}
     FROM K_Lehrer`,
  );

  // Schritt 3: Kapazitäten + Mehr-/Minderleistungen (Gründe & Einzelstunden bleiben strikt im Extraktor!)
  const absRows = adapter.query<Record<string, unknown>>(
    `SELECT ID, Lehrer_ID, Rechtsverhaeltnis, Beschaeftigungsart, Einsatzstatus, StammschulNr, PflichtstdSoll
     FROM LehrerAbschnittsdaten
     WHERE Schuljahresabschnitts_ID = ?`,
    [abschnitt.id],
  );
  const absByLehrerId = new Map<number, Record<string, unknown>>();
  for (const r of absRows) {
    absByLehrerId.set(asNum(r.Lehrer_ID), r);
  }

  // E2: Relevante Lehrkräfte im gewählten Abschnitt bestimmen (keine Ausgeschiedenen ohne Abschnittsbezug)
  const relevanteLehrerIds = new Set<number>(absByLehrerId.keys());
  const addRefLehrer = (rows: Array<{ lid: number | null }>) => {
    for (const r of rows) {
      if (r.lid != null) relevanteLehrerIds.add(asNum(r.lid));
    }
  };
  if (tables.has("Kurse")) {
    addRefLehrer(
      adapter.query<{ lid: number | null }>(
        `SELECT DISTINCT Lehrer_ID AS lid FROM Kurse WHERE Schuljahresabschnitts_ID = ? AND Lehrer_ID IS NOT NULL`,
        [abschnitt.id],
      ),
    );
    if (tables.has("KursLehrer")) {
      addRefLehrer(
        adapter.query<{ lid: number | null }>(
          `SELECT DISTINCT kl.Lehrer_ID AS lid
           FROM KursLehrer kl JOIN Kurse k ON k.ID = kl.Kurs_ID
           WHERE k.Schuljahresabschnitts_ID = ? AND kl.Lehrer_ID IS NOT NULL`,
          [abschnitt.id],
        ),
      );
    }
  }
  if (tables.has("KlassenLehrer")) {
    addRefLehrer(
      adapter.query<{ lid: number | null }>(
        `SELECT DISTINCT kl.Lehrer_ID AS lid
         FROM KlassenLehrer kl JOIN Klassen k ON k.ID = kl.Klassen_ID
         WHERE k.Schuljahresabschnitts_ID = ? AND kl.Lehrer_ID IS NOT NULL`,
        [abschnitt.id],
      ),
    );
  }
  const ldColsPre = adapter.getTableColumns("SchuelerLeistungsdaten");
  addRefLehrer(
    adapter.query<{ lid: number | null }>(
      `SELECT DISTINCT ld.Fachlehrer_ID AS lid
       FROM SchuelerLeistungsdaten ld
       JOIN SchuelerLernabschnittsdaten sla ON sla.ID = ld.Abschnitt_ID
       WHERE sla.Schuljahresabschnitts_ID = ? AND ld.Kurs_ID IS NULL AND ld.Fachlehrer_ID IS NOT NULL`,
      [abschnitt.id],
    ),
  );
  if (ldColsPre.has("Zusatzkraft_ID")) {
    addRefLehrer(
      adapter.query<{ lid: number | null }>(
        `SELECT DISTINCT ld.Zusatzkraft_ID AS lid
         FROM SchuelerLeistungsdaten ld
         JOIN SchuelerLernabschnittsdaten sla ON sla.ID = ld.Abschnitt_ID
         WHERE sla.Schuljahresabschnitts_ID = ? AND ld.Kurs_ID IS NULL AND ld.Zusatzkraft_ID IS NOT NULL`,
        [abschnitt.id],
      ),
    );
  }

  // Mehr- und Minderleistungen je LehrerAbschnittsdaten.ID summieren (E1: keine Einzelgründe/-stunden im Paket!)
  const deltaByAbsId = new Map<
    number,
    { umfangAdd: number; umfangSub: number; erm: number; abw: number; mehr: number }
  >();
  const ensureDelta = (aid: number) => {
    let cur = deltaByAbsId.get(aid);
    if (!cur) {
      cur = { umfangAdd: 0, umfangSub: 0, erm: 0, abw: 0, mehr: 0 };
      deltaByAbsId.set(aid, cur);
    }
    return cur;
  };

  let minderPruefAnzahl = 0;
  if (tables.has("LehrerEntlastung")) {
    const entRows = adapter.query<{ Abschnitt_ID: number; EntlastungsgrundKrz: string | null; EntlastungStd: number | null }>(
      `SELECT e.Abschnitt_ID, e.EntlastungsgrundKrz, e.EntlastungStd
       FROM LehrerEntlastung e
       JOIN LehrerAbschnittsdaten la ON la.ID = e.Abschnitt_ID
       WHERE la.Schuljahresabschnitts_ID = ?`,
      [abschnitt.id],
    );
    for (const r of entRows) {
      const std = toCentihours(asNum(r.EntlastungStd));
      const mapped = mapMehrMinderleistung("minderleistung", r.EntlastungsgrundKrz);
      const d = ensureDelta(r.Abschnitt_ID);
      if (mapped.ziel === "ermaessigung") d.erm += std;
      else if (mapped.ziel === "abwesenheit") d.abw += std;
      else if (mapped.ziel === "umfang_sub") d.umfangSub += std;
      if (mapped.prueflisteHinweis) {
        minderPruefAnzahl += 1;
      }
    }
  }
  if (minderPruefAnzahl > 0) {
    warnungen.push({
      kategorie: "zu_entscheiden",
      code: "MINDERLEISTUNG_PRUEFEN",
      text: `${minderPruefAnzahl} Minderleistungs-Einträge erfordern im Folgehalbjahr eine Prüfung (Einzelgründe und Einzelstunden sind aus Datenschutzgründen nicht im Paket enthalten).`,
    });
  }

  let mehrPruefAnzahl = 0;
  if (tables.has("LehrerMehrleistung")) {
    const mehrRows = adapter.query<{ Abschnitt_ID: number; MehrleistungsgrundKrz: string | null; MehrleistungStd: number | null }>(
      `SELECT m.Abschnitt_ID, m.MehrleistungsgrundKrz, m.MehrleistungStd
       FROM LehrerMehrleistung m
       JOIN LehrerAbschnittsdaten la ON la.ID = m.Abschnitt_ID
       WHERE la.Schuljahresabschnitts_ID = ?`,
      [abschnitt.id],
    );
    for (const r of mehrRows) {
      const std = toCentihours(asNum(r.MehrleistungStd));
      const mapped = mapMehrMinderleistung("mehrleistung", r.MehrleistungsgrundKrz);
      const d = ensureDelta(r.Abschnitt_ID);
      if (mapped.ziel === "mehrleistung") d.mehr += std;
      else if (mapped.ziel === "umfang_add") d.umfangAdd += std;
      if (mapped.prueflisteHinweis) {
        mehrPruefAnzahl += 1;
      }
    }
  }
  if (mehrPruefAnzahl > 0) {
    warnungen.push({
      kategorie: "zu_entscheiden",
      code: "MEHRLEISTUNG_PRUEFEN",
      text: `${mehrPruefAnzahl} Mehrleistungs-Einträge erfordern eine manuelle Prüfung (kein Doppelausgleich bei Epochen; Einzelgründe und Einzelstunden nicht im Paket).`,
    });
  }

  const personen: Array<z.infer<typeof ImportPersonSchema>> = [];
  const kapazitaeten: Array<z.infer<typeof ImportKapazitaetSchema>> = [];
  const kuerzelSeen = new Set<string>();
  const activeLehrerIds = new Set<number>();

  for (const r of lehrerRows) {
    const id = asNum(r.ID);
    if (!relevanteLehrerIds.has(id)) continue;
    const krz = asStr(r.Kuerzel).trim();
    if (!krz) continue;
    if (kuerzelSeen.has(krz)) {
      warnungen.push({
        kategorie: "im_svws_berichtigen",
        code: "DOPPELTES_KUERZEL",
        text: `Doppeltes Lehrkraft-Kürzel im SVWS: ${krz}.`,
        bezug: krz,
      });
    }
    kuerzelSeen.add(krz);
    const abs = absByLehrerId.get(id);
    const personTyp = mapPersonTyp(hasPersonTyp ? r.PersonTyp : "LEHRKRAFT");
    const status = mapRechtsverhaeltnisStatus(abs ? asNullableStr(abs.Rechtsverhaeltnis) : null);
    activeLehrerIds.add(id);

    personen.push({
      svws_id: id,
      gu_id: hasGuId ? asNullableStr(r.GU_ID) : null,
      kuerzel: krz,
      name: asStr(r.Nachname).trim(),
      vorname: asStr(r.Vorname).trim(),
      person_typ: personTyp,
      amt: asNullableStr(r.Amtsbezeichnung),
      status,
      eintritt_schule: asNullableStr(r.DatumZugang),
      abgang_vollzogen: asNullableStr(r.DatumAbgang),
      abgang_grund: asNullableStr(r.GrundAbgang),
      sichtbar: asStr(r.Sichtbar, "+") !== "-",
    });

    if (abs) {
      const aid = asNum(abs.ID);
      const d = deltaByAbsId.get(aid) ?? { umfangAdd: 0, umfangSub: 0, erm: 0, abw: 0, mehr: 0 };
      const pflicht = toCentihours(asNum(abs.PflichtstdSoll));
      kapazitaeten.push({
        svws_lehrer_id: id,
        einheit: personTyp === "LEHRKRAFT" ? "Unterrichtsstunden" : "Zeitstunden",
        umfang_ch: Math.max(0, pflicht + d.umfangAdd - d.umfangSub),
        ermaessigung_ch: d.erm,
        abwesenheit_ch: d.abw,
        mehrleistung_ch: d.mehr,
        einsatzstatus: mapEinsatzstatus(asNullableStr(abs.Einsatzstatus)),
        stammschul_nr: asNullableStr(abs.StammschulNr),
        rechtsverhaeltnis: asNullableStr(abs.Rechtsverhaeltnis),
        beschaeftigungsart: asNullableStr(abs.Beschaeftigungsart),
        svws_pflicht_soll_ch: pflicht,
      });
    } else {
      warnungen.push({
        kategorie: "zu_entscheiden",
        code: "LEHRKRAFT_OHNE_ABSCHNITTSDATEN",
        text: `Lehrkraft ${krz} ist im Abschnitt eingesetzt, hat aber keine LehrerAbschnittsdaten im SVWS.`,
        bezug: krz,
      });
    }
  }

  // Schritt 4: Formale Lehrbefähigungen (E6: explizite Stufen aus Lehramt ohne Überberechtigung)
  const qualifikationen: Array<z.infer<typeof ImportQualifikationSchema>> = [];
  if (tables.has("LehrerPersonaldatenLehramt") && tables.has("LehrerPersonaldatenLehramtLehrbefaehigung")) {
    const qualRows = adapter.query<{
      Lehrer_ID: number;
      Lehramt_Katalog_ID: number | null;
      Lehrbefaehigung_Katalog_ID: number | null;
      LehrbefaehigungAnerkennung_Katalog_ID: number | null;
    }>(
      `SELECT la.Lehrer_ID, la.Lehramt_Katalog_ID, lb.Lehrbefaehigung_Katalog_ID, lb.LehrbefaehigungAnerkennung_Katalog_ID
       FROM LehrerPersonaldatenLehramt la
       JOIN LehrerPersonaldatenLehramtLehrbefaehigung lb ON lb.Lehreramt_ID = la.ID
       WHERE lb.Lehrbefaehigung_Katalog_ID IS NOT NULL`,
    );
    const seenQ = new Set<string>();
    const lehramtHinweisSeen = new Set<string>();
    const krzById = new Map<number, string>(personen.map((p) => [p.svws_id, p.kuerzel]));
    for (const q of qualRows) {
      if (!activeLehrerIds.has(q.Lehrer_ID) || q.Lehrbefaehigung_Katalog_ID === null) continue;
      const entry = lookupLehrbefaehigung(q.Lehrbefaehigung_Katalog_ID);
      if (!entry) continue;
      const { art } = mapAnerkennung(q.LehrbefaehigungAnerkennung_Katalog_ID);
      const laInfo = stufenAusLehramt(q.Lehramt_Katalog_ID);
      if (laInfo.hinweis) {
        const hKey = `${q.Lehrer_ID}:${q.Lehramt_Katalog_ID ?? "NULL"}`;
        if (!lehramtHinweisSeen.has(hKey)) {
          lehramtHinweisSeen.add(hKey);
          const krz = krzById.get(q.Lehrer_ID) ?? `#${q.Lehrer_ID}`;
          warnungen.push({
            kategorie: "zu_entscheiden",
            code: "LEHRAMT_STUFEN_PRUEFEN",
            text: `Lehramt von ${krz} (${laInfo.bezeichnung ?? "ohne Angabe"}) lässt keine eindeutige Sek-I/Sek-II-Stufenzuordnung zu – Qualifikationen bitte prüfen.`,
            bezug: krz,
          });
        }
      }
      for (const stufe of laInfo.stufen) {
        const key = `${q.Lehrer_ID}:${entry.kuerzel}:${stufe}:${art}`;
        if (seenQ.has(key)) continue;
        seenQ.add(key);
        qualifikationen.push({
          svws_lehrer_id: q.Lehrer_ID,
          katalog_id: q.Lehrbefaehigung_Katalog_ID,
          fach_krz: entry.kuerzel.toUpperCase(),
          bezeichnung: entry.text,
          art,
          stufe,
        });
      }
    }
  }

  // Schritt 5: Jahrgangsgerüst (ohne Schüler-Einzeldaten!)
  const statusFilter = abschnitt.istAktuellerAbschnitt ? `AND s.Status IN (2, 3, 6)` : ``;
  const klassenRows = adapter.query<{
    ID: number;
    Klasse: string | null;
    Jahrgang_ID: number | null;
    VKlasse: string | null;
  }>(
    `SELECT ID, Klasse, Jahrgang_ID, VKlasse
     FROM Klassen
     WHERE Schuljahresabschnitts_ID = ?`,
    [abschnitt.id],
  );
  const klasseById = new Map<number, { kuerzel: string; jahrgangId: number | null; vklasse: string | null }>();
  for (const k of klassenRows) {
    klasseById.set(k.ID, {
      kuerzel: asStr(k.Klasse, String(k.ID)).trim(),
      jahrgangId: k.Jahrgang_ID,
      vklasse: asNullableStr(k.VKlasse),
    });
  }

  const susPerKlasse = adapter.query<{ Klassen_ID: number; cnt: number }>(
    `SELECT sla.Klassen_ID, COUNT(DISTINCT sla.Schueler_ID) AS cnt
     FROM SchuelerLernabschnittsdaten sla
     JOIN Schueler s ON s.ID = sla.Schueler_ID
     WHERE sla.Schuljahresabschnitts_ID = ?
       AND COALESCE(sla.WechselNr, 0) = 0
       AND COALESCE(s.Geloescht, '-') <> '+'
       AND sla.Klassen_ID IS NOT NULL
       ${statusFilter}
     GROUP BY sla.Klassen_ID`,
    [abschnitt.id],
  );
  const susKlasseMap = new Map<number, number>(susPerKlasse.map((r) => [r.Klassen_ID, r.cnt]));

  const jgAgg = new Map<
    string,
    {
      sekStufe: "Sek I" | "Sek II";
      sus: number;
      klassen: Array<{ svws_klasse_id: number; klassen_kuerzel: string; vklasse_kuerzel: string | null }>;
    }
  >();
  for (const [klId, info] of klasseById.entries()) {
    const sus = susKlasseMap.get(klId) ?? 0;
    if (sus === 0) continue;
    const jgInfo = info.jahrgangId !== null ? jgById.get(info.jahrgangId) : undefined;
    const jgKrz = jgInfo?.kuerzel ?? info.kuerzel.replace(/[a-zA-Z]+$/, "");
    const sek = jgInfo?.sekStufe ?? sekStufeAusJahrgang(jgKrz, null);
    const cur = jgAgg.get(jgKrz) ?? { sekStufe: sek, sus: 0, klassen: [] };
    cur.sus += sus;
    cur.klassen.push({
      svws_klasse_id: klId,
      klassen_kuerzel: info.kuerzel,
      vklasse_kuerzel: info.vklasse,
    });
    jgAgg.set(jgKrz, cur);
  }
  const jahrgaenge: Array<z.infer<typeof ImportJahrgangSchema>> = [...jgAgg.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "de", { numeric: true }))
    .map(([jg, d]) => ({
      jahrgang: jg,
      sek_stufe: d.sekStufe,
      schuelerzahl: d.sus,
      zuege: d.sekStufe === "Sek I" ? d.klassen.length : null,
      klassen: d.klassen,
    }));

  // Schritt 6: Klassenleitungen
  const klassenleitungen: Array<z.infer<typeof ImportKlassenleitungSchema>> = [];
  if (tables.has("KlassenLehrer")) {
    const klRows = adapter.query<{ Klassen_ID: number; Lehrer_ID: number; Reihenfolge: number | null }>(
      `SELECT kl.Klassen_ID, kl.Lehrer_ID, kl.Reihenfolge
       FROM KlassenLehrer kl
       JOIN Klassen k ON k.ID = kl.Klassen_ID
       WHERE k.Schuljahresabschnitts_ID = ?`,
      [abschnitt.id],
    );
    const byKl = new Map<number, Array<{ lehrerId: number; reihenfolge: number }>>();
    for (const r of klRows) {
      if (!activeLehrerIds.has(r.Lehrer_ID)) continue;
      const list = byKl.get(r.Klassen_ID) ?? [];
      list.push({ lehrerId: r.Lehrer_ID, reihenfolge: r.Reihenfolge ?? 99 });
      byKl.set(r.Klassen_ID, list);
    }
    for (const [klId, list] of byKl.entries()) {
      const klInfo = klasseById.get(klId);
      if (!klInfo) continue;
      list.sort((a, b) => a.reihenfolge - b.reihenfolge);
      const minRf = list[0]?.reihenfolge ?? 1;
      for (const item of list) {
        klassenleitungen.push({
          klassen_kuerzel: klInfo.kuerzel,
          svws_lehrer_id: item.lehrerId,
          rolle: item.reihenfolge === minRf ? "Leitung" : "Stellvertretung",
        });
      }
    }
  }

  // Schritt 7: Unterricht (Kurse + lokal deduplizierte SchuelerLeistungsdaten)
  const lerngruppen: Array<z.infer<typeof ImportLerngruppeSchema>> = [];
  const jeLehrerUnterricht = new Map<string, number>();
  let gesamtUnterrichtCh = 0;

  const addLehrerSum = (lehrerId: number, ch: number) => {
    gesamtUnterrichtCh += ch;
    const k = String(lehrerId);
    jeLehrerUnterricht.set(k, (jeLehrerUnterricht.get(k) ?? 0) + ch);
  };

  // 7a. Kurse
  if (tables.has("Kurse")) {
    const kursCols = adapter.getTableColumns("Kurse");
    const hasWstdKL = kursCols.has("WochenstdKL");
    const hasSchienen = kursCols.has("Schienen");
    const hasEpochU = kursCols.has("EpochU");
    const hasSchulNr = kursCols.has("SchulNr");

    const kurseRows = adapter.query<Record<string, unknown>>(
      `SELECT ID, KurzBez, Jahrgang_ID, ASDJahrgang, Fach_ID, KursartAllg, WochenStd, Lehrer_ID
              ${hasWstdKL ? ", WochenstdKL" : ""}${hasSchienen ? ", Schienen" : ""}
              ${hasEpochU ? ", EpochU" : ""}${hasSchulNr ? ", SchulNr" : ""}
       FROM Kurse
       WHERE Schuljahresabschnitts_ID = ?`,
      [abschnitt.id],
    );

    const kursSusMap = new Map<number, number>();
    if (tables.has("Kurs_Schueler")) {
      const ksRows = adapter.query<{ Kurs_ID: number; cnt: number }>(
        `SELECT ks.Kurs_ID, COUNT(DISTINCT ks.Schueler_ID) AS cnt
         FROM Kurs_Schueler ks
         JOIN Kurse k ON k.ID = ks.Kurs_ID
         WHERE k.Schuljahresabschnitts_ID = ? AND COALESCE(ks.LernabschnittWechselNr, 0) = 0
         GROUP BY ks.Kurs_ID`,
        [abschnitt.id],
      );
      for (const r of ksRows) kursSusMap.set(r.Kurs_ID, r.cnt);
    }

    const zusatzByKurs = new Map<number, Array<{ lehrerId: number; anteil: number }>>();
    if (tables.has("KursLehrer")) {
      const klRows = adapter.query<{ Kurs_ID: number; Lehrer_ID: number; Anteil: number | null }>(
        `SELECT kl.Kurs_ID, kl.Lehrer_ID, kl.Anteil
         FROM KursLehrer kl
         JOIN Kurse k ON k.ID = kl.Kurs_ID
         WHERE k.Schuljahresabschnitts_ID = ?`,
        [abschnitt.id],
      );
      for (const r of klRows) {
        const list = zusatzByKurs.get(r.Kurs_ID) ?? [];
        list.push({ lehrerId: r.Lehrer_ID, anteil: asNum(r.Anteil) });
        zusatzByKurs.set(r.Kurs_ID, list);
      }
    }

    for (const r of kurseRows) {
      const kursId = asNum(r.ID);
      const fachInfo = fachById.get(asNum(r.Fach_ID));
      if (!fachInfo) continue;
      const jgInfo = r.Jahrgang_ID != null ? jgById.get(asNum(r.Jahrgang_ID)) : undefined;
      const jgKrz = jgInfo?.kuerzel ?? asStr(r.ASDJahrgang, "?").trim();
      const stufe = jgInfo?.sekStufe ?? sekStufeAusJahrgang(jgKrz, null);
      const wstdCh = toCentihours(asNum(r.WochenStd));
      const wstdKlCh = hasWstdKL && r.WochenstdKL != null ? toCentihours(asNum(r.WochenstdKL)) : wstdCh;
      const epoch = hasEpochU && asStr(r.EpochU) === "+";
      const giltIn = epoch ? (abschnitt.abschnitt === 1 ? "nur 1. HJ" : "nur 2. HJ") : "beide";
      if (epoch) {
        warnungen.push({
          kategorie: "zu_entscheiden",
          code: "EPOCHE_HALBJAHR",
          text: `Epochen-Kurs ${asStr(r.KurzBez)} (${fachInfo.statKrz}) vorbelegt auf „${giltIn}“.`,
          bezug: asStr(r.KurzBez),
        });
      }
      const fremdeSchule = hasSchulNr && asNullableStr(r.SchulNr) !== null && asNullableStr(r.SchulNr) !== asNullableStr(schuleRow?.SchulNr);
      if (fremdeSchule) {
        warnungen.push({
          kategorie: "zu_entscheiden",
          code: "KOOPERATION_PRUEFEN",
          text: `Kurs ${asStr(r.KurzBez)} trägt fremde SchulNr (${asStr(r.SchulNr)}) – Kooperation prüfen.`,
          bezug: asStr(r.KurzBez),
        });
      }

      const zuteilungen: Array<{
        svws_lehrer_id: number;
        wochenstunden_ch: number;
        deputat_stunden_ch: number;
        doppelbesetzung: boolean;
      }> = [];
      if (r.Lehrer_ID != null && activeLehrerIds.has(asNum(r.Lehrer_ID))) {
        const lid = asNum(r.Lehrer_ID);
        zuteilungen.push({
          svws_lehrer_id: lid,
          wochenstunden_ch: wstdCh,
          deputat_stunden_ch: wstdKlCh,
          doppelbesetzung: false,
        });
        addLehrerSum(lid, wstdKlCh);
      } else {
        warnungen.push({
          kategorie: "im_svws_berichtigen",
          code: "KURS_OHNE_LEHRKRAFT",
          text: `Kurs ${asStr(r.KurzBez)} (${fachInfo.statKrz}, Jg. ${jgKrz}) hat keine Kurslehrkraft im SVWS.`,
          bezug: asStr(r.KurzBez),
        });
      }

      for (const z of zusatzByKurs.get(kursId) ?? []) {
        if (!activeLehrerIds.has(z.lehrerId)) continue;
        const depCh = toCentihours(z.anteil);
        zuteilungen.push({
          svws_lehrer_id: z.lehrerId,
          wochenstunden_ch: depCh,
          deputat_stunden_ch: depCh,
          doppelbesetzung: true,
        });
        addLehrerSum(z.lehrerId, depCh);
      }

      lerngruppen.push({
        svws_key: `K_${kursId}`,
        fach_statistik_krz: fachInfo.statKrz,
        fach_krz: fachInfo.fachKrz,
        stufe,
        jahrgang: jgKrz,
        bezeichnung: asStr(r.KurzBez, `${jgKrz} ${fachInfo.fachKrz}`).trim(),
        kursart: asStr(r.KursartAllg, "Kurs").trim(),
        wochenstunden_ch: wstdCh,
        schuelerzahl: kursSusMap.get(kursId) ?? 0,
        gilt_in: giltIn,
        kooperation: "nein",
        schiene: hasSchienen ? asNullableStr(r.Schienen) : null,
        svws_kurzbez: asNullableStr(r.KurzBez),
        klassen_kuerzel: null,
        zuteilungen,
      });
    }
  }

  // 7b. Klassenverband (lokale Deduplizierung von SchuelerLeistungsdaten – NULL Schülerzeilen im Output!)
  const ldCols = adapter.getTableColumns("SchuelerLeistungsdaten");
  const extraFilters = [
    ldCols.has("AbschlussJahrgang") ? `AND (ld.AbschlussJahrgang IS NULL OR ld.AbschlussJahrgang = '')` : "",
    ldCols.has("VorherAbgeschl") ? `AND COALESCE(ld.VorherAbgeschl, '-') <> '+'` : "",
    ldCols.has("SchulNr") ? `AND ld.SchulNr IS NULL` : "",
  ].join(" ");
  const hasZusatz = ldCols.has("Zusatzkraft_ID") && ldCols.has("WochenstdZusatzkraft");

  const ldRows = adapter.query<Record<string, unknown>>(
    `SELECT sla.Klassen_ID, sla.Schueler_ID, ld.Fach_ID, COALESCE(ld.KursartAllg, 'PUK') AS KursartAllg,
            ld.Fachlehrer_ID, ld.Wochenstunden
            ${hasZusatz ? ", ld.Zusatzkraft_ID, ld.WochenstdZusatzkraft" : ""}
     FROM SchuelerLeistungsdaten ld
     JOIN SchuelerLernabschnittsdaten sla ON sla.ID = ld.Abschnitt_ID
     JOIN Schueler s ON s.ID = sla.Schueler_ID
     WHERE sla.Schuljahresabschnitts_ID = ?
       AND COALESCE(sla.WechselNr, 0) = 0
       AND COALESCE(s.Geloescht, '-') <> '+'
       AND ld.Kurs_ID IS NULL
       AND sla.Klassen_ID IS NOT NULL
       ${statusFilter}
       ${extraFilters}`,
    [abschnitt.id],
  );

  interface KvGruppe {
    klassenId: number;
    fachId: number;
    kursart: string;
    fachlehrerId: number | null;
    schuelerIds: Set<number>;
    wochenstunden: number[];
    zusatz: Map<number, number[]>;
  }
  const kvMap = new Map<string, KvGruppe>();
  for (const r of ldRows) {
    const klId = asNum(r.Klassen_ID);
    const fId = asNum(r.Fach_ID);
    const kart = asStr(r.KursartAllg, "PUK").trim();
    const flId = r.Fachlehrer_ID != null ? asNum(r.Fachlehrer_ID) : null;
    const key = `${klId}:${fId}:${kart}:${flId ?? "NULL"}`;
    let grp = kvMap.get(key);
    if (!grp) {
      grp = {
        klassenId: klId,
        fachId: fId,
        kursart: kart,
        fachlehrerId: flId,
        schuelerIds: new Set(),
        wochenstunden: [],
        zusatz: new Map(),
      };
      kvMap.set(key, grp);
    }
    grp.schuelerIds.add(asNum(r.Schueler_ID));
    grp.wochenstunden.push(asNum(r.Wochenstunden));
    if (hasZusatz && r.Zusatzkraft_ID != null) {
      const zid = asNum(r.Zusatzkraft_ID);
      const list = grp.zusatz.get(zid) ?? [];
      list.push(asNum(r.WochenstdZusatzkraft));
      grp.zusatz.set(zid, list);
    }
  }

  // E7 & E8: Deterministische Schlüssel ohne Laufindex, Scheinbedarf-Erkennung, Überlappungs- & Kopplungshinweis
  const kvByKlFachKart = new Map<string, KvGruppe[]>();
  for (const grp of kvMap.values()) {
    const gKey = `${grp.klassenId}:${grp.fachId}:${grp.kursart}`;
    const list = kvByKlFachKart.get(gKey) ?? [];
    list.push(grp);
    kvByKlFachKart.set(gKey, list);
  }

  // Überlappende Schülergruppen pro (Klasse, Fach, Kursart) prüfen
  for (const list of kvByKlFachKart.values()) {
    const mitLehrer = list.filter((g) => g.fachlehrerId !== null);
    for (let i = 0; i < mitLehrer.length; i++) {
      for (let j = i + 1; j < mitLehrer.length; j++) {
        const a = mitLehrer[i]!;
        const b = mitLehrer[j]!;
        let overlap = 0;
        for (const sid of a.schuelerIds) {
          if (b.schuelerIds.has(sid)) overlap += 1;
        }
        if (overlap > 0) {
          const klInfo = klasseById.get(a.klassenId);
          const fachInfo = fachById.get(a.fachId);
          warnungen.push({
            kategorie: "im_svws_berichtigen",
            code: "UEBERLAPPENDE_SCHUELERGRUPPEN",
            text: `Überlappende Schülergruppen (${overlap} gemeinsame Einträge) in ${klInfo?.kuerzel ?? a.klassenId} / ${fachInfo?.fachKrz ?? a.fachId}.`,
            bezug: `${klInfo?.kuerzel ?? a.klassenId}-${fachInfo?.fachKrz ?? a.fachId}`,
          });
        }
      }
    }
  }

  // Kopplungsverdacht: dieselbe Lehrkraft im selben Jahrgang+Fach über >= 2 Klassen mit Teilgruppen
  const kopplungMap = new Map<string, { klassen: string[]; susSumme: number; fachKrz: string; jg: string }>();
  const sortedKvEntries = [...kvMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const usedSvwsKeys = new Set<string>(lerngruppen.map((l) => l.svws_key));

  const medianSchuelerId = (ids: Set<number>): number => {
    if (ids.size === 0) return Number.MAX_SAFE_INTEGER;
    const sorted = [...ids].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  };
  // R8/Z3: Deterministischer, pseudonymer 128-Bit-Bloom-Filter (pure JS, node:sqlite + WASM-identisch, ohne Klartext-Schüler-IDs)
  const bloomFilterSchuelerMenge = (klassenId: number, fachId: number, ids: Set<number>): string => {
    const bytes = new Uint8Array(16);
    const fnvBit = (seed: number, str: string): number => {
      let h = seed >>> 0;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return h & 127;
    };
    const seeds = [0x811c9dc5, 0x9e3779b1, 0x85ebca77];
    for (const sid of ids) {
      const token = `${klassenId}:${fachId}:${sid}`;
      for (const seed of seeds) {
        const bit = fnvBit(seed, token);
        bytes[bit >> 3]! |= 1 << (bit & 7);
      }
    }
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  };
  const minSchuelerId = (ids: Set<number>): number => {
    let min = Number.MAX_SAFE_INTEGER;
    for (const id of ids) if (id < min) min = id;
    return min;
  };
  const sortTeilgruppen = <T extends { schuelerIds: Set<number>; fachlehrerId: number | null }>(list: T[]): T[] =>
    [...list].sort((a, b) => {
      const medDiff = medianSchuelerId(a.schuelerIds) - medianSchuelerId(b.schuelerIds);
      if (medDiff !== 0) return medDiff;
      const minDiff = minSchuelerId(a.schuelerIds) - minSchuelerId(b.schuelerIds);
      if (minDiff !== 0) return minDiff;
      const hDiff = hashSchuelerMenge(a.schuelerIds).localeCompare(hashSchuelerMenge(b.schuelerIds));
      if (hDiff !== 0) return hDiff;
      return (a.fachlehrerId ?? -1) - (b.fachlehrerId ?? -1);
    });

  for (const [, grp] of sortedKvEntries) {
    const klInfo = klasseById.get(grp.klassenId);
    const fachInfo = fachById.get(grp.fachId);
    if (!klInfo || !fachInfo) continue;
    const jgInfo = klInfo.jahrgangId !== null ? jgById.get(klInfo.jahrgangId) : undefined;
    const jgKrz = jgInfo?.kuerzel ?? klInfo.kuerzel.replace(/[a-zA-Z]+$/, "");
    const stufe = jgInfo?.sekStufe ?? sekStufeAusJahrgang(jgKrz, null);
    const { modus, uneinheitlich } = berechneModus(grp.wochenstunden);
    const wstdCh = toCentihours(modus);

    const siblings = kvByKlFachKart.get(`${grp.klassenId}:${grp.fachId}:${grp.kursart}`) ?? [];
    const hatUnterrichteteSchwester = siblings.some(
      (s) => s.fachlehrerId !== null && activeLehrerIds.has(s.fachlehrerId),
    );
    const istScheingruppeOhneBedarf = grp.fachlehrerId === null && hatUnterrichteteSchwester;

    if (uneinheitlich && !istScheingruppeOhneBedarf) {
      warnungen.push({
        kategorie: "im_svws_berichtigen",
        code: "UNEINHEITLICHE_WOCHENSTUNDEN",
        text: `Uneinheitliche Wochenstunden in ${klInfo.kuerzel} / ${fachInfo.fachKrz} (Modus ${modus} Std. angesetzt).`,
        bezug: `${klInfo.kuerzel}-${fachInfo.fachKrz}`,
      });
    }
    if (modus === 0 && !istScheingruppeOhneBedarf) {
      warnungen.push({
        kategorie: "im_svws_berichtigen",
        code: "FEHLENDE_WOCHENSTUNDEN",
        text: `Fehlende Wochenstunden (0/NULL) in ${klInfo.kuerzel} / ${fachInfo.fachKrz}.`,
        bezug: `${klInfo.kuerzel}-${fachInfo.fachKrz}`,
      });
    }

    const zuteilungen: Array<{
      svws_lehrer_id: number;
      wochenstunden_ch: number;
      deputat_stunden_ch: number;
      doppelbesetzung: boolean;
    }> = [];
    if (grp.fachlehrerId !== null && activeLehrerIds.has(grp.fachlehrerId)) {
      zuteilungen.push({
        svws_lehrer_id: grp.fachlehrerId,
        wochenstunden_ch: wstdCh,
        deputat_stunden_ch: wstdCh,
        doppelbesetzung: false,
      });
      addLehrerSum(grp.fachlehrerId, wstdCh);

      const klGesamtSus = susKlasseMap.get(grp.klassenId) ?? 0;
      if (klGesamtSus > 0 && grp.schuelerIds.size < klGesamtSus * 0.7) {
        const kKey = `${jgKrz}:${grp.fachId}:${grp.fachlehrerId}`;
        const cur = kopplungMap.get(kKey) ?? {
          klassen: [],
          susSumme: 0,
          fachKrz: fachInfo.fachKrz,
          jg: jgKrz,
        };
        cur.klassen.push(klInfo.kuerzel);
        cur.susSumme += grp.schuelerIds.size;
        kopplungMap.set(kKey, cur);
      }
    } else if (istScheingruppeOhneBedarf) {
      warnungen.push({
        kategorie: "im_svws_berichtigen",
        code: "TEILGRUPPE_OHNE_LEHRKRAFT",
        text: `Teilgruppe ohne Fachlehrkraft in ${klInfo.kuerzel} / ${fachInfo.fachKrz} (${grp.schuelerIds.size} Sch.) neben bestehendem Unterricht – kein zusätzlicher Bedarf angesetzt.`,
        bezug: `${klInfo.kuerzel}-${fachInfo.fachKrz}`,
      });
    } else {
      warnungen.push({
        kategorie: "im_svws_berichtigen",
        code: "KLASSENVERBAND_OHNE_LEHRKRAFT",
        text: `Unterricht ${klInfo.kuerzel} / ${fachInfo.fachKrz} hat keine Fachlehrkraft im SVWS.`,
        bezug: `${klInfo.kuerzel}-${fachInfo.fachKrz}`,
      });
    }

    for (const [zid, stdList] of grp.zusatz.entries()) {
      if (!activeLehrerIds.has(zid)) continue;
      const zMod = berechneModus(stdList).modus;
      const zCh = toCentihours(zMod);
      zuteilungen.push({
        svws_lehrer_id: zid,
        wochenstunden_ch: zCh,
        deputat_stunden_ch: zCh,
        doppelbesetzung: true,
      });
      addLehrerSum(zid, zCh);
    }

    // N5 / P1-17 / P2-15: Stabile KV-Lerngruppen-Identität ohne Lehrkraft im Schlüssel.
    // Bei Teilgruppen sichert die Median-Sortierung nach Schüler-ID stabile Slots (_TG_1, _TG_2, …),
    // die sowohl Lehrkraftwechsel als auch einzelne Schülerzu-/-abgänge überleben und Duplikate verhindern.
    const echteGeschwister = sortTeilgruppen(
      siblings.filter((s) => !(s.fachlehrerId === null && hatUnterrichteteSchwester)),
    );
    const scheinGeschwister = sortTeilgruppen(
      siblings.filter((s) => s.fachlehrerId === null && hatUnterrichteteSchwester),
    );
    const kvBasisKey = `KV_${grp.klassenId}_${grp.fachId}_${grp.kursart}`;
    let svwsKey: string;
    if (istScheingruppeOhneBedarf) {
      const idx = Math.max(0, scheinGeschwister.indexOf(grp)) + 1;
      svwsKey = `${kvBasisKey}_SCHEIN_${idx}`;
    } else if (echteGeschwister.length === 1) {
      svwsKey = kvBasisKey;
    } else {
      const idx = Math.max(0, echteGeschwister.indexOf(grp)) + 1;
      svwsKey = `${kvBasisKey}_TG_${idx}`;
    }
    if (usedSvwsKeys.has(svwsKey)) {
      let suffix = 2;
      while (usedSvwsKeys.has(`${svwsKey}_${suffix}`)) suffix += 1;
      svwsKey = `${svwsKey}_${suffix}`;
    }
    usedSvwsKeys.add(svwsKey);

    const lgItem: z.infer<typeof ImportLerngruppeSchema> = {
      svws_key: svwsKey,
      fach_statistik_krz: fachInfo.statKrz,
      fach_krz: fachInfo.fachKrz,
      stufe,
      jahrgang: jgKrz,
      bezeichnung: klInfo.kuerzel,
      kursart: grp.kursart === "PUK" ? "Klassenverband" : grp.kursart,
      wochenstunden_ch: istScheingruppeOhneBedarf ? 0 : wstdCh,
      schuelerzahl: grp.schuelerIds.size,
      gilt_in: "beide",
      kooperation: "nein",
      schiene: null,
      svws_kurzbez: null,
      klassen_kuerzel: klInfo.kuerzel,
      ...(istScheingruppeOhneBedarf ? { scheingruppe_ohne_bedarf: true } : {}),
      ...(!istScheingruppeOhneBedarf && echteGeschwister.length > 1
        ? { teilgruppen_bf: bloomFilterSchuelerMenge(grp.klassenId, grp.fachId, grp.schuelerIds) }
        : {}),
      zuteilungen,
    };
    lerngruppen.push(lgItem);
  }

  for (const kInfo of kopplungMap.values()) {
    if (kInfo.klassen.length >= 2 && kInfo.susSumme <= 34) {
      warnungen.push({
        kategorie: "zu_entscheiden",
        code: "KOPPLUNGSVERDACHT",
        text: `Möglicher gekoppelter Unterricht in Jg. ${kInfo.jg} / ${kInfo.fachKrz} über Klassen ${kInfo.klassen.join(", ")} (${kInfo.susSumme} Sch.) – im SVWS ggf. als Kurs prüfen.`,
        bezug: `${kInfo.jg}-${kInfo.fachKrz}`,
      });
    }
  }

  // Schritt 8: Anrechnungen & Schulfunktionen
  const anrechnungen: Array<z.infer<typeof ImportAnrechnungSchema>> = [];
  const jeLehrerAnrechnung = new Map<string, number>();
  let anrechnungGesamtOhne945Ch = 0;

  if (tables.has("LehrerAnrechnung")) {
    const anrRows = adapter.query<{
      Lehrer_ID: number;
      AnrechnungsgrundKrz: string | null;
      AnrechnungStd: number | null;
    }>(
      `SELECT la.Lehrer_ID, a.AnrechnungsgrundKrz, a.AnrechnungStd
       FROM LehrerAnrechnung a
       JOIN LehrerAbschnittsdaten la ON la.ID = a.Abschnitt_ID
       WHERE la.Schuljahresabschnitts_ID = ?`,
      [abschnitt.id],
    );
    for (const r of anrRows) {
      if (!activeLehrerIds.has(r.Lehrer_ID)) continue;
      const grund = asStr(r.AnrechnungsgrundKrz, "999").trim();
      const stdCh = toCentihours(asNum(r.AnrechnungStd));
      anrechnungen.push({
        svws_lehrer_id: r.Lehrer_ID,
        anrechnungsgrund_krz: grund,
        stunden_ch: stdCh,
        topf_vorschlag: mapAnrechnungTopf(grund),
      });
      if (grund !== "945") {
        anrechnungGesamtOhne945Ch += stdCh;
        const k = String(r.Lehrer_ID);
        jeLehrerAnrechnung.set(k, (jeLehrerAnrechnung.get(k) ?? 0) + stdCh);
      }
    }
  }

  const funktionen: Array<z.infer<typeof ImportFunktionSchema>> = [];
  if (tables.has("K_Schulfunktionen") && tables.has("LehrerFunktionen")) {
    const fnRows = adapter.query<{ ID: number; Bezeichnung: string | null }>(
      `SELECT ID, Bezeichnung FROM K_Schulfunktionen`,
    );
    const zuordRows = adapter.query<{ Funktion_ID: number; Lehrer_ID: number }>(
      `SELECT lf.Funktion_ID, la.Lehrer_ID
       FROM LehrerFunktionen lf
       JOIN LehrerAbschnittsdaten la ON la.ID = lf.Abschnitt_ID
       WHERE la.Schuljahresabschnitts_ID = ?`,
      [abschnitt.id],
    );
    const zuordMap = new Map<number, number[]>();
    for (const z of zuordRows) {
      const list = zuordMap.get(z.Funktion_ID) ?? [];
      list.push(z.Lehrer_ID);
      zuordMap.set(z.Funktion_ID, list);
    }
    for (const f of fnRows) {
      funktionen.push({
        svws_funktion_id: f.ID,
        bezeichnung: asStr(f.Bezeichnung, `Funktion ${f.ID}`).trim(),
        zuordnungen: zuordMap.get(f.ID) ?? [],
      });
    }
  }

  const payloadOhneHash = {
    format: IMPORT_PAKET_FORMAT,
    erzeugt_am: erzeugtAm,
    extraktor_version: EXTRAKTOR_VERSION,
    schule: {
      schulnummer: asStr(schuleRow?.SchulNr, "000000").trim(),
      schulform: asStr(schuleRow?.SchulformKrz, "GY").trim(),
      bezeichnung: asStr(schuleRow?.Bezeichnung1, "SVWS-Schule").trim(),
      svws_revision: svwsRevision,
      is_tainted: isTainted,
    },
    abschnitt: {
      svws_abschnitt_id: abschnitt.id,
      schuljahr: grenzen.schuljahr,
      halbjahr: grenzen.halbjahr,
      gilt_ab: grenzen.gilt_ab,
      gilt_bis: grenzen.gilt_bis,
    },
    profil: uvGefuellt ? ("klassisch+uv" as const) : ("klassisch" as const),
    faecher,
    personen,
    kapazitaeten,
    qualifikationen,
    jahrgaenge,
    klassenleitungen,
    lerngruppen,
    anrechnungen,
    funktionen,
    summenprobe_quelle: {
      unterricht_deputat_gesamt_ch: gesamtUnterrichtCh,
      anrechnung_gesamt_ohne_945_ch: anrechnungGesamtOhne945Ch,
      je_lehrer_unterricht_ch: Object.fromEntries(jeLehrerUnterricht.entries()),
      je_lehrer_anrechnung_ch: Object.fromEntries(jeLehrerAnrechnung.entries()),
    },
    warnungen,
  };

  const paketSha256 = await sha256(JSON.stringify(payloadOhneHash));
  return ImportPaketV1Schema.parse({
    ...payloadOhneHash,
    paket_sha256: paketSha256,
  });
}

/**
 * Anonymer Diagnosemodus: liefert ausschließlich Zählungen, Revisionen und Summen
 * ohne jegliche Namen, Kürzel oder personenbezogene Zuordnungen.
 */
export async function erstelleDiagnoseBericht(
  adapter: SqliteReadonlyAdapter,
  sha256: Sha256Fn,
  optionen?: { abschnittId?: number; erzeugtAm?: string },
): Promise<DiagnoseBericht> {
  const tables = pruefePflichtTabellen(adapter);
  const paket = await extrahiereImportPaket(adapter, sha256, optionen);

  const abschnitte = adapter
    .query<{ ID: number; Jahr: number; Abschnitt: number }>(
      `SELECT ID, Jahr, Abschnitt FROM Schuljahresabschnitte ORDER BY Jahr DESC, Abschnitt DESC LIMIT 8`,
    )
    .map((a) => ({
      id: a.ID,
      jahr: a.Jahr,
      abschnitt: a.Abschnitt,
      lehrer_abschnittsdaten:
        adapter.query<{ c: number }>(
          `SELECT COUNT(*) AS c FROM LehrerAbschnittsdaten WHERE Schuljahresabschnitts_ID = ?`,
          [a.ID],
        )[0]?.c ?? 0,
      kurse: tables.has("Kurse")
        ? (adapter.query<{ c: number }>(`SELECT COUNT(*) AS c FROM Kurse WHERE Schuljahresabschnitts_ID = ?`, [a.ID])[0]
            ?.c ?? 0)
        : 0,
    }));

  const tabellenVorhanden: Record<string, boolean> = {};
  for (const t of [
    ...PFLICHT_TABELLEN,
    "Kurse",
    "KursLehrer",
    "Kurs_Schueler",
    "KlassenLehrer",
    "LehrerEntlastung",
    "LehrerMehrleistung",
    "LehrerAnrechnung",
    "LehrerPersonaldatenLehramt",
    "LehrerPersonaldatenLehramtLehrbefaehigung",
    "K_Schulfunktionen",
    "LehrerFunktionen",
    "UV_Lerngruppen",
  ]) {
    tabellenVorhanden[t] = tables.has(t);
  }

  return DiagnoseBerichtSchema.parse({
    format: "fachwerk-diagnose.v1",
    erzeugt_am: paket.erzeugt_am,
    svws_revision: paket.schule.svws_revision,
    is_tainted: paket.schule.is_tainted,
    schulform: paket.schule.schulform,
    abschnitte,
    gewaehlter_abschnitt_id: paket.abschnitt.svws_abschnitt_id,
    tabellen_vorhanden: tabellenVorhanden,
    zaehlungen: {
      faecher: paket.faecher.length,
      lehrkraefte_gesamt: paket.personen.length,
      lehrkraefte_im_abschnitt: paket.kapazitaeten.length,
      lehrbefaehigungen: paket.qualifikationen.length,
      klassen_im_abschnitt: paket.jahrgaenge.reduce((a, j) => a + j.klassen.length, 0),
      kurse_im_abschnitt: paket.lerngruppen.filter((l) => l.svws_key.startsWith("K_")).length,
      klassenverband_gruppen: paket.lerngruppen.filter((l) => l.svws_key.startsWith("KV_")).length,
      anrechnungen_im_abschnitt: paket.anrechnungen.length,
      funktionen_im_abschnitt: paket.funktionen.reduce((a, f) => a + f.zuordnungen.length, 0),
      uv_tabellen_gefuellt: paket.profil === "klassisch+uv",
    },
    summen_ch: {
      unterricht_deputat_gesamt_ch: paket.summenprobe_quelle.unterricht_deputat_gesamt_ch,
      anrechnung_ohne_945_ch: paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch,
    },
    warnungen_anzahl: {
      zur_kenntnis: paket.warnungen.filter((w) => w.kategorie === "zur_kenntnis").length,
      zu_entscheiden: paket.warnungen.filter((w) => w.kategorie === "zu_entscheiden").length,
      im_svws_berichtigen: paket.warnungen.filter((w) => w.kategorie === "im_svws_berichtigen").length,
    },
  });
}
