import { z } from "zod";
import {
  entferneVarianteDelta,
  istGueltigesIsoDatum,
  speichereVarianteZuteilungDelta,
  uebernehmeDeltaVariante,
  verwerfeDeltaVariante,
} from "@fachwerk/fach";
import { ersteMeldung, schreibRoute, type SchreibKontext } from "@/lib/api-route";
import { getBackupDir } from "@/lib/db";

export const dynamic = "force-dynamic";

const isoDate = z
  .string()
  .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100).");

const actionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("delta_hinzufuegen"),
    lerngruppe_id: z.string().min(1).max(80),
    person_id: z.string().min(1).max(80),
    ersetzt_person_id: z.string().max(80).nullable().optional(),
    gilt_ab: isoDate,
    gilt_bis: isoDate,
    wochenstunden_ch: z.number().int().min(1).max(3000),
    deputat_stunden_ch: z.number().int().min(1).max(3000),
    begruendung: z.string().trim().max(240).nullable().optional(),
  }),
  z.object({
    aktion: z.literal("delta_entfernen"),
    aenderung_id: z.string().min(1).max(80),
  }),
  z.object({
    aktion: z.literal("uebernehmen"),
    erwartete_basis_version: z.number().int().min(1).optional(),
    bestaetige_basis_aenderung: z.boolean().optional(),
  }),
  z.object({
    aktion: z.literal("verwerfen"),
  }),
]);

export const POST = schreibRoute(
  {
    maxBytes: 128 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: actionSchema,
    schemaFehler: ersteMeldung("Ungültige Eingaben."),
    fehler: "Varianten-Aktion fehlgeschlagen.",
  },
  ({ conn, data, benutzer, params }: SchreibKontext<z.infer<typeof actionSchema>, { varianteId: string }>) => {
    const p = { ...data, variante_plan_id: params.varianteId, benutzer_kennung: benutzer };
    switch (p.aktion) {
      case "delta_hinzufuegen":
        return speichereVarianteZuteilungDelta(conn, { ...p, aktion: "set" });
      case "delta_entfernen":
        return entferneVarianteDelta(conn, p);
      case "uebernehmen":
        return uebernehmeDeltaVariante(conn, { ...p, backup_dir: getBackupDir() });
      case "verwerfen":
        return verwerfeDeltaVariante(conn, p);
    }
  },
);
