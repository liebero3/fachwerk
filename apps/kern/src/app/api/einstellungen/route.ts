import { z } from "zod";
import { schule_einstellung, type FachwerkConnection } from "@fachwerk/schema";
import { aktualisiereSchuleEinstellungen } from "@fachwerk/fach";
import { leseRoute, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

const updateSchema = z.object({
  gvp_anrechnung_kollegium: z.boolean().optional(),
  selbstauskunft_aktiv: z.boolean().optional(),
  probezeit_hinweis: z.boolean().optional(),
  geburtsdatum_abgang: z.boolean().optional(),
  schulname: z.string().min(1).max(160).optional(),
});

const ladeEinstellung = ({ db }: FachwerkConnection) => db.select().from(schule_einstellung).limit(1).all()[0] ?? null;

export const GET = leseRoute({}, ({ conn }) => ({ einstellung: ladeEinstellung(conn) }));

export const POST = schreibRoute(
  {
    maxBytes: 64 * 1024,
    schema: updateSchema,
    schemaFehler: "Ungültige Einstellungen.",
    fehler: "Einstellungen konnten nicht gespeichert werden.",
  },
  ({ conn, data, benutzer }) => {
    aktualisiereSchuleEinstellungen(conn, { ...data, benutzer_kennung: benutzer });
    return { einstellung: ladeEinstellung(conn) };
  },
);
