import { z } from "zod";
import {
  istGueltigesSchuljahr,
  loeschePrognoseszenario,
  speicherePrognoseszenario,
} from "@fachwerk/fach";
import { ersteMeldung, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

const szenarioSchema = z.object({
  szenario_id: z.string().max(64).nullable().optional(),
  bezeichnung: z.string().trim().min(2).max(120),
  beschreibung: z.string().trim().max(400).nullable().optional(),
  ist_standard: z.boolean().default(false),
  kurs_max_gk: z.number().int().min(10).max(40),
  kurs_max_lk: z.number().int().min(8).max(35),
  eingangsprognosen: z
    .array(
      z.object({
        schuljahr: z
          .string()
          .refine(istGueltigesSchuljahr, "Ungültiges Schuljahr (erwartet z. B. 2027/28)."),
        zuege: z.number().int().min(1).max(15),
        schuelerzahl: z.number().int().min(10).max(500),
        grundlage: z.string().trim().min(1).max(80),
      }),
    )
    .max(20),
  uebergangsannahmen: z
    .array(
      z.object({
        ziel_jahrgang: z.string().trim().min(1).max(8),
        verbleib_faktor: z.number().min(0.3).max(1.5),
        zuzug_extern: z.number().int().min(0).max(200),
        grundlage: z.string().trim().min(1).max(80),
      }),
    )
    .max(20),
});

const deleteSchema = z.object({
  szenario_id: z.string().min(1).max(64),
});

export const POST = schreibRoute(
  {
    maxBytes: 256 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: szenarioSchema,
    schemaFehler: ersteMeldung("Ungültige Szenario-Daten."),
    fehler: "Szenario konnte nicht gespeichert werden.",
  },
  ({ conn, data, benutzer }) => speicherePrognoseszenario(conn, { ...data, benutzer_kennung: benutzer }),
);

export const DELETE = schreibRoute(
  {
    maxBytes: 16 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: deleteSchema,
    schemaFehler: "Ungültige Szenario-ID.",
    fehler: "Szenario konnte nicht gelöscht werden.",
  },
  ({ conn, data, benutzer }) => loeschePrognoseszenario(conn, { ...data, benutzer_kennung: benutzer }),
);
