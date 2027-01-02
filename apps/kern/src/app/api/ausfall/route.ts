import { NextResponse } from "next/server";
import { z } from "zod";
import {
  berechneAusfall,
  berechneAusfallFolgen,
  erstelleDeltaVarianteMitAenderungen,
  istGueltigesIsoDatum,
  ladePlanAbzugAusDb,
} from "@fachwerk/fach";
import { ersteMeldung, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

const id = z.string().min(1).max(80);
const isoDate = z
  .string()
  .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100).");
const wechselListe = z.array(z.object({ lerngruppe_id: id, person_id: id })).max(60);

const grundlage = {
  plan_id: z.string().min(1).max(64),
  person_id: id,
  gilt_ab: isoDate,
  gilt_bis: isoDate,
  abgewaehlt: z.array(id).max(60).default([]),
  ausgenommen: z.array(id).max(200).default([]),
  obergrenze: z.enum(["toleranz", "blocker"]).default("toleranz"),
  fachfremd: z.boolean().default(false),
};

const schema = z.discriminatedUnion("aktion", [
  z.object({ aktion: z.literal("berechnen"), ...grundlage, vorgaben: wechselListe.default([]) }),
  z.object({ aktion: z.literal("folgen"), ...grundlage, auswahl: wechselListe.min(1) }),
  z.object({
    aktion: z.literal("variante_anlegen"),
    ...grundlage,
    auswahl: wechselListe.min(1),
    bezeichnung: z.string().trim().min(2, "Bitte eine Bezeichnung angeben.").max(120),
    plan_version: z.number().int().min(1),
  }),
]);

/** Ausfall durchrechnen (nur lesend) und eine ausgewählte Möglichkeit als Variante anlegen. */
export const POST = schreibRoute(
  {
    maxBytes: 64 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema,
    schemaFehler: ersteMeldung("Ungültige Eingaben."),
    fehler: "Der Ausfall konnte nicht durchgerechnet werden.",
  },
  ({ conn, data, benutzer }) => {
    if (data.aktion === "berechnen") {
      return { ergebnis: berechneAusfall(ladePlanAbzugAusDb(conn.db), data) };
    }
    if (data.aktion === "folgen") {
      return { folgen: berechneAusfallFolgen(ladePlanAbzugAusDb(conn.db), data, data.auswahl) };
    }
    const res = erstelleDeltaVarianteMitAenderungen(conn, {
      basis_plan_id: data.plan_id,
      bezeichnung: data.bezeichnung,
      benutzer_kennung: benutzer,
      erwartete_basis_version: data.plan_version,
      // Die Auswahl aus dem Browser wird hier noch einmal vollständig gegen den Bestand geprüft.
      ermittleAenderungen: (abzug) => berechneAusfallFolgen(abzug, data, data.auswahl).aenderungen,
    });
    return NextResponse.json({ ok: true, ...res }, { status: 201 });
  },
);
