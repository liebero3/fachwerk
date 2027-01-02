import { z } from "zod";
import { STUNDENTAFEL_HALBJAHRE } from "@fachwerk/schema";
import { istGueltigesIsoDatum, speichereStundentafelUndBedarf } from "@fachwerk/fach";
import { ersteMeldung, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

const stundentafelSchema = z.object({
  plan_id: z.string().min(1).max(64),
  gueltig_ab: z
    .string()
    .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100)."),
  bedarf_aktualisieren: z.boolean().default(false),
  eintraege: z
    .array(
      z.object({
        aufgabe_id: z.string().min(1).max(80),
        jahrgang: z.string().min(1).max(16),
        wochenstunden_ch: z.number().int().min(0).max(2000),
        halbjahre: z.enum(STUNDENTAFEL_HALBJAHRE),
      }),
    )
    .min(1)
    .max(500),
});

export const POST = schreibRoute(
  {
    maxBytes: 1024 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: stundentafelSchema,
    schemaFehler: ersteMeldung("Eingaben ungültig."),
    fehler: "Speichern der Stundentafel fehlgeschlagen.",
  },
  ({ conn, data, benutzer }) => speichereStundentafelUndBedarf(conn, { ...data, benutzer_kennung: benutzer }),
);
