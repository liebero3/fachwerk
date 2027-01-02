import { z } from "zod";
import { VEREINBARUNG_STATUS_WERTE } from "@fachwerk/schema";
import {
  listeVereinbarungenFuerPerson,
  loescheVereinbarung,
  speichereVereinbarung,
} from "@fachwerk/fach";
import { leseRoute, schreibRoute } from "@/lib/api-route";
import { fehlerAntwort } from "@/lib/http";

export const dynamic = "force-dynamic";

// Schutzklasse 3: Schulleitung kann lk_bestaetigt_am / von_beiden_bestaetigt NICHT setzen (.strict()!).
const saveSchema = z
  .object({
    vereinbarung_id: z.string().min(1).max(120).optional(),
    person_id: z.string().min(1).max(120),
    aufgabe_id: z.string().min(1).max(120),
    ziel: z.string().min(1).max(1000),
    unterstuetzung: z.string().min(1).max(120),
    termin: z.string().max(10).nullable(),
    status: z.enum(VEREINBARUNG_STATUS_WERTE).default("offen"),
    gespraech_am: z.string().min(10).max(10),
    ruecksprache_bis: z.string().max(10).nullable(),
    expected_version: z.number().int().min(1).optional(),
  })
  .strict();

const deleteSchema = z.object({
  vereinbarung_id: z.string().min(1).max(120),
});

export const GET = leseRoute({}, ({ conn, query }) => {
  const personId = query.get("personId")?.trim() ?? "";
  if (!personId) return fehlerAntwort("Parameter personId fehlt.");
  return { vereinbarungen: listeVereinbarungenFuerPerson(conn, personId) };
});

export const POST = schreibRoute(
  {
    maxBytes: 64 * 1024,
    schema: saveSchema,
    schemaFehler: "Ungültige Vereinbarungsdaten (unzulässige oder fehlende Felder).",
    fehler: "Vereinbarung konnte nicht gespeichert werden.",
  },
  ({ conn, data, benutzer }) => ({
    ...speichereVereinbarung(conn, { ...data, benutzer_kennung: benutzer }),
    vereinbarungen: listeVereinbarungenFuerPerson(conn, data.person_id),
  }),
);

export const DELETE = schreibRoute(
  {
    maxBytes: 16 * 1024,
    schema: deleteSchema,
    schemaFehler: "vereinbarung_id fehlt.",
    fehler: "Vereinbarung konnte nicht gelöscht werden.",
  },
  ({ conn, data, benutzer }) => {
    loescheVereinbarung(conn, { ...data, benutzer_kennung: benutzer });
  },
);
