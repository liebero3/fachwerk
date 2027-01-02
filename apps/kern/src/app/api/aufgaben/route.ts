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
import { leseRoute, mitDetails, schreibRoute } from "@/lib/api-route";
import { getBackupDir } from "@/lib/db";
import { fehlerAntwort } from "@/lib/http";

export const dynamic = "force-dynamic";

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

export const GET = leseRoute(
  { fehler: "Aufgaben- und GVP-Daten konnten nicht geladen werden." },
  ({ conn, query }) => {
    const abzug = ladePlanAbzugAusDb(conn.db);
    const planId =
      query.get("plan") ||
      abzug.planstaende.find((p) => p.art === "gültig")?.plan_id ||
      abzug.planstaende[0]?.plan_id;
    if (!planId) return { workspace: null };
    const workspace = berechneAufgabenGvpWorkspace(abzug, planId, lokalesDatumDe(), { conn });
    return workspace ? { workspace } : fehlerAntwort(`Planstand nicht gefunden: ${planId}`, 404);
  },
);

export const POST = schreibRoute(
  {
    maxBytes: 1024 * 1024,
    nurObjekt: true,
    schema: actionSchema,
    schemaFehler: mitDetails("Eingaben ungültig."),
    fehler: "Aktion im Aufgaben- & GVP-Arbeitsraum fehlgeschlagen.",
  },
  ({ conn, data, benutzer }) => {
    const p = { ...data, benutzer_kennung: benutzer };
    switch (p.aktion) {
      case "speichere_aufgabe":
        return speichereAufgabe(conn, p);
      case "setze_aufgabe_aktiv":
        return setzeAufgabeAktiv(conn, p);
      case "verschiebe_sortierung":
        return verschiebeAufgabeSortierung(conn, p);
      case "speichere_einsatz":
        return speichereAufgabeEinsatz(conn, p);
      case "entferne_einsatz":
        return entferneAufgabeEinsatz(conn, p);
      case "wechsel_ab_datum":
        return wechselAufgabeEinsatzAbDatum(conn, p);
      case "speichere_besetzungsvorgang":
        return speichereBesetzungsvorgang(conn, p);
      case "speichere_schulprogrammziel":
        return speichereSchulprogrammziel(conn, p);
      case "aktualisiere_toepfe":
        return aktualisierePlanAnrechnungstoepfe(conn, p);
      case "aus_pruefliste":
        return erstelleAufgabeAusPruefliste(conn, p);
      case "tabellen_vorschau":
        return { zeilen: parseGvpTabellenText(p.text) };
      case "tabellen_import":
        return importiereGvpTabelle(conn, p);
      case "erstelle_gvp_fassung":
        return erstelleGvpFassung(conn, ladePlanAbzugAusDb(conn.db), { ...p, backupDir: getBackupDir() });
      case "aktualisiere_gvp_fassung":
        return aktualisiereGvpFassungNachweise(conn, p);
    }
  },
);
