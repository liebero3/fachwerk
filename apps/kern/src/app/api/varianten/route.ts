import { z } from "zod";
import { erstelleDeltaVariante } from "@fachwerk/fach";
import { ersteMeldung, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  basis_plan_id: z.string().min(1).max(64),
  bezeichnung: z.string().trim().min(2, "Bitte eine Bezeichnung angeben.").max(120),
});

export const POST = schreibRoute(
  {
    maxBytes: 64 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: createSchema,
    schemaFehler: ersteMeldung("Ungültige Eingaben."),
    fehler: "Variante konnte nicht erstellt werden.",
    antwort: { status: 201 },
  },
  ({ conn, data, benutzer }) => erstelleDeltaVariante(conn, { ...data, benutzer_kennung: benutzer }),
);
