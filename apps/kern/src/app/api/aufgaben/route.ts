import { NextResponse } from "next/server";
import { z } from "zod";
import { BESETZUNGSVORGANG_STATUS_WERTE } from "@fachwerk/schema";
import {
  aktualisiereGvpFassungNachweise,
  aktualisierePlanAnrechnungstoepfe,
  berechneAufgabenGvpWorkspace,
  entferneAufgabeEinsatz,
  erstelleAufgabeAusPruefliste,
  erstelleGvpFassung,
  importiereGvpTabelle,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
  parseGvpTabellenText,
  setzeAufgabeAktiv,
  speichereAufgabe,
  speichereAufgabeEinsatz,
  speichereBesetzungsvorgang,
  speichereSchulprogrammziel,
  verschiebeAufgabeSortierung,
  wechselAufgabeEinsatzAbDatum,
} from "@fachwerk/fach";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1024 * 1024;

const optionalLeerZuNull = (max: number) =>
  z
    .string()
    .max(max)
    .transform((v) => v.trim() || null)
    .nullable()
    .default(null);

const actionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("speichere_aufgabe"),
    aufgabe_id: z.string().max(80).nullable().optional(),
    plan_id: z.string().min(1).max(60),
    erwartete_version: z.number().int().min(1).optional(),
    bezeichnung: z.string().min(1).max(200),
    art: z.string().min(1).max(80),
    funktionsart: optionalLeerZuNull(100),
    gvp_bereich: optionalLeerZuNull(100),
    gvp_sortierung: z.number().int().min(0).max(99999).nullable().default(null),
    aufgabenbeschreibung: optionalLeerZuNull(2000),
    uebergeordnete_aufgabe_id: optionalLeerZuNull(80),
    ziel_id: optionalLeerZuNull(80),
    fundstelle: optionalLeerZuNull(250),
    besetzung_durch: z
      .string()
      .max(80)
      .transform((v) => v.trim() || null)
      .nullable()
      .default("Schulleitung"),
    aktiv: z.boolean().default(true),
    herkunft: z.string().min(1).max(60),
    soll_personen: z.number().int().min(0).max(200).nullable().default(1),
    soll_vertretung: z.number().int().min(0).max(50).nullable().default(0),
    anrechnung_vorgesehen_std: z.number().min(0).max(40).default(0),
    anrechnung_aus: optionalLeerZuNull(80),
    voraussetzung_ids: z.array(z.string().max(80)).max(20).optional(),
  }),
  z.object({
    aktion: z.literal("setze_aufgabe_aktiv"),
    aufgabe_id: z.string().min(1).max(80),
    plan_id: z.string().min(1).max(60),
    aktiv: z.boolean(),
    erwartete_version: z.number().int().min(1),
  }),
  z.object({
    aktion: z.literal("verschiebe_sortierung"),
    aufgabe_id: z.string().min(1).max(80),
    plan_id: z.string().min(1).max(60),
    richtung: z.enum(["hoch", "runter"]),
  }),
  z.object({
    aktion: z.literal("speichere_einsatz"),
    einsatz_id: z.string().max(80).nullable().optional(),
    plan_id: z.string().min(1).max(60),
    aufgabe_id: z.string().min(1).max(80),
    person_id: z.string().min(1).max(80),
    rolle: z.string().min(1).max(80),
    detail: z.string().max(80).optional(),
    anrechnungsstunden_std: z.number().min(0).max(40).default(0),
    anrechnung_aus: optionalLeerZuNull(80),
    beginnt_am: optionalLeerZuNull(20),
    endet_am: optionalLeerZuNull(20),
  }),
  z.object({
    aktion: z.literal("entferne_einsatz"),
    einsatz_id: z.string().min(1).max(80),
  }),
  z.object({
    aktion: z.literal("wechsel_ab_datum"),
    einsatz_id: z.string().min(1).max(80),
    nachfolge_person_id: z.string().min(1).max(80),
    ab_datum: z.string().min(10).max(10),
  }),
  z.object({
    aktion: z.literal("speichere_besetzungsvorgang"),
    aufgabe_id: z.string().min(1).max(80),
    plan_id: z.string().min(1).max(60),
    status: z.enum([...BESETZUNGSVORGANG_STATUS_WERTE, "entfernen"]),
    ausschreibung_am: optionalLeerZuNull(20),
    besetzt_ab: optionalLeerZuNull(20),
    uebergabe_bis: optionalLeerZuNull(20),
    notiz: optionalLeerZuNull(400),
  }),
  z.object({
    aktion: z.literal("speichere_schulprogrammziel"),
    ziel_id: z.string().max(80).nullable().optional(),
    bezeichnung: z.string().min(1).max(200),
    beschlossen_am: optionalLeerZuNull(20),
    gueltig_bis: optionalLeerZuNull(20),
  }),
  z.object({
    aktion: z.literal("aktualisiere_toepfe"),
    plan_id: z.string().min(1).max(60),
    anrechnungskontingent_std: z.number().min(0).max(500),
    leitungszeit_std: z.number().min(0).max(500),
  }),
  z.object({
    aktion: z.literal("aus_pruefliste"),
    plan_id: z.string().min(1).max(60),
    schluessel: z.string().min(1).max(60),
  }),
  z.object({
    aktion: z.literal("tabellen_vorschau"),
    text: z.string().max(150_000),
  }),
  z.object({
    aktion: z.literal("tabellen_import"),
    plan_id: z.string().min(1).max(60),
    text: z.string().min(1).max(150_000),
  }),
  z.object({
    aktion: z.literal("erstelle_gvp_fassung"),
    plan_id: z.string().min(1).max(60),
    versionsnummer: z.string().min(1).max(60),
    bemerkung: z.string().max(500).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("aktualisiere_gvp_fassung"),
    fassung_id: z.string().min(1).max(80),
    geprueft_am: optionalLeerZuNull(20),
    benehmen_am: optionalLeerZuNull(20),
    genehmigung_am: optionalLeerZuNull(20),
    aktenzeichen: optionalLeerZuNull(120),
    bemerkung: optionalLeerZuNull(500),
  }),
]);

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  try {
    const url = new URL(req.url);
    const conn = getKernConnection();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const planId =
      url.searchParams.get("plan") ||
      abzug.planstaende.find((p) => p.art === "gültig")?.plan_id ||
      abzug.planstaende[0]?.plan_id;
    if (!planId) {
      return NextResponse.json({ ok: true, workspace: null });
    }
    const heute = lokalesDatumDe();
    const workspace = berechneAufgabenGvpWorkspace(abzug, planId, heute, { conn });
    if (!workspace) {
      return NextResponse.json({ error: `Planstand nicht gefunden: ${planId}` }, { status: 404 });
    }
    return NextResponse.json({ ok: true, workspace });
  } catch (err) {
    return fachErrorResponse(err, "Aufgaben- und GVP-Daten konnten nicht geladen werden.");
  }
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, MAX_BODY_BYTES);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return NextResponse.json({ error: "JSON-Objekt erwartet." }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Eingaben ungültig.", details: parsed.error.issues.slice(0, 5) },
      { status: 400 },
    );
  }

  const benutzer = authCheck.session.user.email;
  const conn = getKernConnection();
  const data = parsed.data;

  try {
    switch (data.aktion) {
      case "speichere_aufgabe": {
        const res = speichereAufgabe(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "setze_aufgabe_aktiv": {
        const res = setzeAufgabeAktiv(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "verschiebe_sortierung": {
        const res = verschiebeAufgabeSortierung(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
      case "speichere_einsatz": {
        const res = speichereAufgabeEinsatz(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "entferne_einsatz": {
        const res = entferneAufgabeEinsatz(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
      case "wechsel_ab_datum": {
        const res = wechselAufgabeEinsatzAbDatum(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "speichere_besetzungsvorgang": {
        const res = speichereBesetzungsvorgang(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
      case "speichere_schulprogrammziel": {
        const res = speichereSchulprogrammziel(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "aktualisiere_toepfe": {
        const res = aktualisierePlanAnrechnungstoepfe(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
      case "aus_pruefliste": {
        const res = erstelleAufgabeAusPruefliste(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "tabellen_vorschau": {
        const zeilen = parseGvpTabellenText(data.text);
        return NextResponse.json({ ok: true, zeilen });
      }
      case "tabellen_import": {
        const res = importiereGvpTabelle(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json({ ok: true, ...res });
      }
      case "erstelle_gvp_fassung": {
        const abzug = ladePlanAbzugAusDb(conn.db);
        const res = erstelleGvpFassung(conn, abzug, {
          ...data,
          benutzer_kennung: benutzer,
          backupDir: getBackupDir(),
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "aktualisiere_gvp_fassung": {
        const res = aktualisiereGvpFassungNachweise(conn, { ...data, benutzer_kennung: benutzer });
        return NextResponse.json(res);
      }
    }
  } catch (err) {
    return fachErrorResponse(err, "Aktion im Aufgaben- & GVP-Arbeitsraum fehlgeschlagen.");
  }
}
