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
  lokalesDatumDe,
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
import { ersteMeldung, leseRoute, schreibRoute } from "@/lib/api-route";
import { getBackupDir } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";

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
    erwartete_version: z.number().int().min(1).optional(),
  }),
  z.object({
    aktion: z.literal("fachrahmen_entfernen"),
    plan_id: z.string().min(1).max(60),
    person_id: z.string().min(1).max(60),
    fach_id: z.string().min(1).max(60),
    stufe: z.string().min(1).max(20),
    erwartete_version: z.number().int().min(1).optional(),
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

export const GET = leseRoute({}, ({ conn, query }) => {
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, query.get("plan") ?? undefined, query.get("variante") ?? undefined);
  if (!ctx.planId) {
    return NextResponse.json({ workspace: null, kontextHinweis: ctx.kontextHinweis });
  }
  const heute = lokalesDatumDe();
  const workspace = berechneUvWorkspace(abzug, ctx.planId, heute, {
    zuteilungenOverride: ctx.zuteilungenOverride,
    varianteBezeichnung: ctx.variante?.bezeichnung ?? null,
    hatRueckgaengig: !ctx.variante && hatRueckgaengigeUvAktion(conn, ctx.planId),
  });
  return NextResponse.json({ workspace, kontextHinweis: ctx.kontextHinweis });
});

export const POST = schreibRoute(
  {
    maxBytes: 512 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: uvActionSchema,
    schemaFehler: ersteMeldung("Ungültige Eingaben."),
    fehler: "UV-Aktion fehlgeschlagen.",
  },
  ({ conn, data, benutzer }) => {
    const p = { ...data, benutzer_kennung: benutzer };
    switch (p.aktion) {
      case "planungsjahr_anlegen":
        return erstellePlanungsJahrespaar(conn, p);
      case "platzhalter_anlegen":
        return erstellePlatzhalterPerson(conn, p);
      case "platzhalter_loeschen":
        return loeschePlatzhalterPerson(conn, p);
      case "vorbelegung_setzen":
        return setzeVorbelegung(conn, p);
      case "vorbelegung_sammel":
        return sammelVorbelegungAusVorgaenger(conn, p);
      case "fachrahmen_speichern": {
        // Der Fachrahmen wird mit allen Feldern protokolliert, deshalb ohne den Namen der Aktion.
        const { aktion: _, ...felder } = p;
        return speichereFachrahmen(conn, felder);
      }
      case "fachrahmen_entfernen": {
        const { aktion: _, ...felder } = p;
        return entferneFachrahmen(conn, felder);
      }
      case "fachschaftsstatus_setzen":
        return setzeFachschaftsstatus(conn, p);
      case "vorschlaege_uebernehmen":
        return uebernehmeFachschaftsVorschlaege(conn, p);
      case "entscheidung_speichern":
        return speichereUvEntscheidung(conn, { ...p, aktion: p.unteraktion });
      case "tausch_1zu1":
        return tauscheLerngruppenZuteilung(conn, p);
      case "rueckgaengig":
        return macheLetzteUvAktionRueckgaengig(conn, p);
      case "konflikt_status":
        return speichereKonfliktStatus(conn, p);
      case "sicherungspunkt": {
        const slug =
          p.bezeichnung
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 40) || "uv";
        const ts = new Date().toISOString().replace(/[:.]/g, "-");
        const target = path.join(getBackupDir(), `sicherungspunkt-${slug}-${ts}.sqlite`);
        const res = createVerifiedBackup(conn.sqlite, target, { maxBackups: 30, prefix: "sicherungspunkt-" });
        return { backup_datei: path.basename(res.backupPath), sizeBytes: res.sizeBytes };
      }
      case "fassung_erstellen":
        return erstelleUvFassung(conn, { ...p, backup_dir: getBackupDir() });
      case "fassung_diff": {
        const abzug = ladePlanAbzugAusDb(conn.db);
        const ctx = loesePlanKontext(abzug, p.plan_id, p.variante_id ?? undefined);
        const planId = ctx.planId ?? p.plan_id;
        return {
          diff: berechneUvFassungsDiff(abzug, planId, p.fassung_id, ctx.zuteilungenOverride, { conn }),
        };
      }
      case "umbesetzung_vorschau": {
        const abzug = ladePlanAbzugAusDb(conn.db);
        const ctx = loesePlanKontext(abzug, p.plan_id, p.variante_id ?? undefined);
        const vorschau = berechneUmbesetzungsVorschau(abzug, ctx.planId ?? p.plan_id, {
          lerngruppe_id: p.lerngruppe_id,
          neue_person_id: p.neue_person_id,
          gilt_ab: p.gilt_ab,
          gilt_bis: p.gilt_bis,
          deputat_stunden_ch: p.deputat_stunden_ch,
          doppelbesetzung: p.doppelbesetzung,
          zuteilungenOverride: ctx.zuteilungenOverride,
        });
        return { vorschau };
      }
    }
  },
);
