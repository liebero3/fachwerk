import { z } from "zod";
import { RUECKMELDUNG_STATUS_WERTE } from "@fachwerk/schema";
import { beantworteRueckmeldung, listeRueckmeldungen } from "@fachwerk/fach";
import { leseRoute, schreibRoute } from "@/lib/api-route";

export const dynamic = "force-dynamic";

type AntwortRueckmeldungStatus = Exclude<(typeof RUECKMELDUNG_STATUS_WERTE)[number], "offen">;
const ANTWORT_RUECKMELDUNG_STATUS = RUECKMELDUNG_STATUS_WERTE.filter(
  (s): s is AntwortRueckmeldungStatus => s !== "offen",
) as [AntwortRueckmeldungStatus, ...AntwortRueckmeldungStatus[]];

const answerSchema = z.object({
  rueckmeldung_id: z.string().min(1).max(120),
  status: z.enum(ANTWORT_RUECKMELDUNG_STATUS),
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
