import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createVerifiedBackup, FACHSCHAFTSSTATUS_WERTE, UV_KONFLIKT_STATUS_WERTE } from "@fachwerk/schema";
import {
  berechneUmbesetzungsVorschau,
  berechneUvFassungsDiff,
  berechneUvWorkspace,
  entferneFachrahmen,
  erstellePlanungsJahrespaar,
  erstellePlatzhalterPerson,
  erstelleUvFassung,
  hatRueckgaengigeUvAktion,
  istGueltigesIsoDatum,
  istGueltigesSchuljahr,
  ladePlanAbzugAusDb,
  loeschePlatzhalterPerson,
  macheLetzteUvAktionRueckgaengig,
  sammelVorbelegungAusVorgaenger,
  setzeFachschaftsstatus,
  setzeVorbelegung,
  speichereFachrahmen,
  speichereKonfliktStatus,
  speichereUvEntscheidung,
  tauscheLerngruppenZuteilung,
  uebernehmeFachschaftsVorschlaege,
} from "@fachwerk/fach";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin, fachErrorResponse, readLimitedBody } from "@/lib/http";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

type SetzbarerFachschaftsstatus = Exclude<(typeof FACHSCHAFTSSTATUS_WERTE)[number], "vorschlag_eingereicht">;
const SETZBARE_FACHSCHAFTSSTATUS = FACHSCHAFTSSTATUS_WERTE.filter(
  (s): s is SetzbarerFachschaftsstatus => s !== "vorschlag_eingereicht",
) as [SetzbarerFachschaftsstatus, ...SetzbarerFachschaftsstatus[]];

const isoDate = z
  .string()
  .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100).");

const uvActionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("planungsjahr_anlegen"),
    quell_plan_id: z.string().min(1).max(60),
    ziel_schuljahr: z
      .string()
      .refine(istGueltigesSchuljahr, "Ungültiges Schuljahr (erwartet z. B. 2027/28)."),
  }),
  z.object({
    aktion: z.literal("platzhalter_anlegen"),
    plan_id: z.string().min(1).max(60),
    kuerzel: z.string().trim().min(2).max(12),
    bezeichnung: z.string().trim().min(2).max(80),
    umfang_hj1_ch: z.number().int().min(0).max(4000),
    umfang_hj2_ch: z.number().int().min(0).max(4000),
    fach_ids: z.array(z.string().min(1).max(60)).max(10),
  }),
  z.object({
    aktion: z.literal("platzhalter_loeschen"),
    plan_id: z.string().min(1).max(60),
    person_id: z.string().min(1).max(60),
  }),
  z.object({
    aktion: z.literal("vorbelegung_setzen"),
    plan_id: z.string().min(1).max(60),
    lerngruppe_id: z.string().min(1).max(80),
    person_id: z.string().min(1).max(60).nullable(),
    bemerkung: z.string().trim().max(240).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("vorbelegung_sammel"),
    plan_id: z.string().min(1).max(60),
    lerngruppe_ids: z.array(z.string().min(1).max(80)).min(1).max(500),
  }),
  z.object({
    aktion: z.literal("fachrahmen_speichern"),
    plan_id: z.string().min(1).max(60),
    person_id: z.string().min(1).max(60),
    fach_id: z.string().min(1).max(60),
    stufe: z.enum(["alle", "Sek I", "Sek II"]),
    stunden_soll_ch: z.number().int().min(0).max(3500),
    toleranz_ch: z.number().int().min(0).max(1000),
  }),
  z.object({
    aktion: z.literal("fachrahmen_entfernen"),
    plan_id: z.string().min(1).max(60),
    person_id: z.string().min(1).max(60),
    fach_id: z.string().min(1).max(60),
    stufe: z.string().min(1).max(20),
  }),
  z.object({
    aktion: z.literal("fachschaftsstatus_setzen"),
    plan_id: z.string().min(1).max(60),
    fach_id: z.string().min(1).max(60),
    status: z.enum(SETZBARE_FACHSCHAFTSSTATUS),
    quelle_formular: z.string().trim().max(120).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("vorschlaege_uebernehmen"),
    plan_id: z.string().min(1).max(60),
    fach_id: z.string().min(1).max(60),
    quelle_formular: z.string().trim().min(1).max(120),
    eintraege: z
      .array(
        z.object({
          lerngruppe_id: z.string().min(1).max(80),
          person_id: z.string().min(1).max(60).nullable(),
          bemerkung: z.string().trim().max(240).nullable().optional(),
        }),
      )
      .max(600),
  }),
  z.object({
    aktion: z.literal("entscheidung_speichern"),
    plan_id: z.string().min(1).max(60),
    lerngruppe_id: z.string().min(1).max(80),
    unteraktion: z.enum([
      "setzen",
      "zurueck_auf_vorschlag",
      "doppelbesetzung_setzen",
      "doppelbesetzung_entfernen",
    ]),
    person_id: z.string().min(1).max(60).nullable().optional(),
    gilt_ab: isoDate.optional(),
    gilt_bis: isoDate.optional(),
    deputat_stunden_ch: z.number().int().min(1).max(3000).optional(),
    bemerkung: z.string().trim().max(240).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("tausch_1zu1"),
    plan_id: z.string().min(1).max(60),
    lerngruppe_a_id: z.string().min(1).max(80),
    lerngruppe_b_id: z.string().min(1).max(80),
    bemerkung: z.string().trim().max(240).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("rueckgaengig"),
    plan_id: z.string().min(1).max(60),
  }),
  z.object({
    aktion: z.literal("konflikt_status"),
    plan_id: z.string().min(1).max(60),
    konflikt_key: z.string().min(1).max(180),
    lerngruppe_id: z.string().min(1).max(80).nullable().optional(),
    status: z.enum(UV_KONFLIKT_STATUS_WERTE),
    notiz: z.string().trim().max(240).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("sicherungspunkt"),
    plan_id: z.string().min(1).max(60),
    bezeichnung: z.string().trim().min(2).max(80),
  }),
  z.object({
    aktion: z.literal("fassung_erstellen"),
    plan_id: z.string().min(1).max(60),
    bezeichnung: z.string().trim().min(2).max(120),
  }),
  z.object({
    aktion: z.literal("fassung_diff"),
    plan_id: z.string().min(1).max(60),
    fassung_id: z.string().min(1).max(80),
    variante_id: z.string().min(1).max(80).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("umbesetzung_vorschau"),
    plan_id: z.string().min(1).max(60),
    variante_id: z.string().min(1).max(80).nullable().optional(),
    lerngruppe_id: z.string().min(1).max(80),
    neue_person_id: z.string().min(1).max(60).nullable(),
    gilt_ab: isoDate,
    gilt_bis: isoDate,
    deputat_stunden_ch: z.number().int().min(1).max(3000).optional(),
    doppelbesetzung: z.boolean().optional(),
  }),
]);

export async function GET(req: Request) {
  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const url = new URL(req.url);
  const reqPlan = url.searchParams.get("plan") ?? undefined;
  const reqVariante = url.searchParams.get("variante") ?? undefined;

  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, reqPlan, reqVariante);
  if (!ctx.planId) {
    return NextResponse.json({ workspace: null, kontextHinweis: ctx.kontextHinweis });
  }
  const heute = new Date().toISOString().slice(0, 10);
  const workspace = berechneUvWorkspace(abzug, ctx.planId, heute, {
    zuteilungenOverride: ctx.zuteilungenOverride,
    varianteBezeichnung: ctx.variante?.bezeichnung ?? null,
    hatRueckgaengig: !ctx.variante && hatRueckgaengigeUvAktion(conn, ctx.planId),
  });
  return NextResponse.json({ workspace, kontextHinweis: ctx.kontextHinweis });
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authCheck = await requireSchulleitungApi();
  if (!authCheck.ok) return authCheck.response;

  const bodyRes = await readLimitedBody(req, 512 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 });
  }

  const parsed = uvActionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Ungültige Eingaben." },
      { status: 400 },
    );
  }

  const conn = getKernConnection();
  const userKennung = authCheck.session.user.email || authCheck.session.user.name;

  try {
    const d = parsed.data;
    switch (d.aktion) {
      case "planungsjahr_anlegen": {
        const res = erstellePlanungsJahrespaar(conn, {
          quell_plan_id: d.quell_plan_id,
          ziel_schuljahr: d.ziel_schuljahr,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "platzhalter_anlegen": {
        const res = erstellePlatzhalterPerson(conn, {
          plan_id: d.plan_id,
          kuerzel: d.kuerzel,
          bezeichnung: d.bezeichnung,
          umfang_hj1_ch: d.umfang_hj1_ch,
          umfang_hj2_ch: d.umfang_hj2_ch,
          fach_ids: d.fach_ids,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "platzhalter_loeschen": {
        loeschePlatzhalterPerson(conn, {
          plan_id: d.plan_id,
          person_id: d.person_id,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true });
      }
      case "vorbelegung_setzen": {
        setzeVorbelegung(conn, {
          plan_id: d.plan_id,
          lerngruppe_id: d.lerngruppe_id,
          person_id: d.person_id,
          bemerkung: d.bemerkung ?? null,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true });
      }
      case "vorbelegung_sammel": {
        const res = sammelVorbelegungAusVorgaenger(conn, {
          plan_id: d.plan_id,
          lerngruppe_ids: d.lerngruppe_ids,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "fachrahmen_speichern": {
        speichereFachrahmen(conn, {
          plan_id: d.plan_id,
          person_id: d.person_id,
          fach_id: d.fach_id,
          stufe: d.stufe,
          stunden_soll_ch: d.stunden_soll_ch,
          toleranz_ch: d.toleranz_ch,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true });
      }
      case "fachrahmen_entfernen": {
        entferneFachrahmen(conn, {
          plan_id: d.plan_id,
          person_id: d.person_id,
          fach_id: d.fach_id,
          stufe: d.stufe,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true });
      }
      case "fachschaftsstatus_setzen": {
        setzeFachschaftsstatus(conn, {
          plan_id: d.plan_id,
          fach_id: d.fach_id,
          status: d.status,
          quelle_formular: d.quelle_formular,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true });
      }
      case "vorschlaege_uebernehmen": {
        const res = uebernehmeFachschaftsVorschlaege(conn, {
          plan_id: d.plan_id,
          fach_id: d.fach_id,
          quelle_formular: d.quelle_formular,
          eintraege: d.eintraege,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "entscheidung_speichern": {
        const res = speichereUvEntscheidung(conn, {
          plan_id: d.plan_id,
          lerngruppe_id: d.lerngruppe_id,
          aktion: d.unteraktion,
          person_id: d.person_id,
          gilt_ab: d.gilt_ab,
          gilt_bis: d.gilt_bis,
          deputat_stunden_ch: d.deputat_stunden_ch,
          bemerkung: d.bemerkung,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json(res);
      }
      case "tausch_1zu1": {
        const res = tauscheLerngruppenZuteilung(conn, {
          plan_id: d.plan_id,
          lerngruppe_a_id: d.lerngruppe_a_id,
          lerngruppe_b_id: d.lerngruppe_b_id,
          bemerkung: d.bemerkung,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json(res);
      }
      case "rueckgaengig": {
        const res = macheLetzteUvAktionRueckgaengig(conn, {
          plan_id: d.plan_id,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "konflikt_status": {
        speichereKonfliktStatus(conn, {
          plan_id: d.plan_id,
          konflikt_key: d.konflikt_key,
          lerngruppe_id: d.lerngruppe_id ?? null,
          status: d.status,
          notiz: d.notiz ?? null,
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true });
      }
      case "sicherungspunkt": {
        const slug =
          d.bezeichnung
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 40) || "uv";
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        const target = path.join(getBackupDir(), `sicherungspunkt-${slug}-${ts}.sqlite`);
        const res = createVerifiedBackup(conn.sqlite, target, {
          maxBackups: 30,
          prefix: "sicherungspunkt-",
        });
        return NextResponse.json({
          ok: true,
          backup_datei: path.basename(res.backupPath),
          sizeBytes: res.sizeBytes,
        });
      }
      case "fassung_erstellen": {
        const res = erstelleUvFassung(conn, {
          plan_id: d.plan_id,
          bezeichnung: d.bezeichnung,
          backup_dir: getBackupDir(),
          benutzer_kennung: userKennung,
        });
        return NextResponse.json({ ok: true, ...res });
      }
      case "fassung_diff": {
        const abzug = ladePlanAbzugAusDb(conn.db);
        const ctx = loesePlanKontext(abzug, d.plan_id, d.variante_id ?? undefined);
        const diff = berechneUvFassungsDiff(
          abzug,
          ctx.planId ?? d.plan_id,
          d.fassung_id,
          ctx.zuteilungenOverride,
          { conn },
        );
        return NextResponse.json({ ok: true, diff });
      }
      case "umbesetzung_vorschau": {
        const abzug = ladePlanAbzugAusDb(conn.db);
        const ctx = loesePlanKontext(abzug, d.plan_id, d.variante_id ?? undefined);
        const vorschau = berechneUmbesetzungsVorschau(abzug, ctx.planId ?? d.plan_id, {
          lerngruppe_id: d.lerngruppe_id,
          neue_person_id: d.neue_person_id,
          gilt_ab: d.gilt_ab,
          gilt_bis: d.gilt_bis,
          deputat_stunden_ch: d.deputat_stunden_ch,
          doppelbesetzung: d.doppelbesetzung,
          zuteilungenOverride: ctx.zuteilungenOverride,
        });
        return NextResponse.json({ ok: true, vorschau });
      }
    }
  } catch (err) {
    return fachErrorResponse(err, "UV-Aktion fehlgeschlagen.");
  }
}
