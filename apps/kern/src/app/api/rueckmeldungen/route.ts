import { z } from "zod";
import { beantworteRueckmeldung, listeRueckmeldungen } from "@fachwerk/fach";
import { leseRoute, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

const answerSchema = z.object({
  rueckmeldung_id: z.string().min(1).max(120),
  status: z.enum(["im_svws_berichtigen", "im_werkzeug_berichtigt", "bestaetigt"]),
  antwort_text: z.string().min(1).max(600),
  plan_id: z.string().min(1).max(80).nullable().optional(),
});

export const GET = leseRoute({}, ({ conn, query }) => ({
  rueckmeldungen: listeRueckmeldungen(conn, {
    person_id: query.get("personId")?.trim() || undefined,
    nur_offen: query.get("nurOffen") === "1",
  }),
}));

export const POST = schreibRoute(
  {
    maxBytes: 32 * 1024,
    schema: answerSchema,
    schemaFehler: "Ungültige Antwort auf Rückmeldung.",
    fehler: "Rückmeldung konnte nicht beantwortet werden.",
  },
  ({ conn, data, benutzer }) => beantworteRueckmeldung(conn, { ...data, benutzer_kennung: benutzer }),
);
