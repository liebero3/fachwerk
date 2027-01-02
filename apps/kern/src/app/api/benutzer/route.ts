import { z } from "zod";
import { BENUTZER_ROLLEN } from "@fachwerk/schema";
import { leseRoute, mitDetails, schreibRoute } from "@/lib/api-route";
import {
  createAccountAsSchulleitung,
  entferneBenutzerKontoAsSchulleitung,
  listBenutzerKonten,
  resetBenutzerPasswortAsSchulleitung,
} from "@/lib/auth";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
const NICHT_SPEICHERN = { headers: { "Cache-Control": "no-store" } };

const createUserSchema = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(200),
  password: z.string().min(10).max(128),
  role: z.enum(BENUTZER_ROLLEN),
});

const resetPasswordSchema = z.object({
  userId: z.string().min(1).max(120),
  newPassword: z.string().min(10).max(128),
});

const deleteUserSchema = z.object({
  userId: z.string().min(1).max(120),
});

export const GET = leseRoute(
  { fehler: "Benutzerkonten konnten nicht geladen werden.", antwort: NICHT_SPEICHERN },
  () => ({ konten: listBenutzerKonten() }),
);

export const POST = schreibRoute(
  {
    maxBytes: MAX_BODY_BYTES,
    nurObjekt: true,
    schema: createUserSchema,
    schemaFehler: mitDetails(
      "Eingaben ungültig (gültige E-Mail, Rolle sekretariat/schulleitung und Passwort ab 10 Zeichen erforderlich).",
    ),
    fehler: "Benutzerkonto konnte nicht angelegt werden.",
    antwort: { status: 201, ...NICHT_SPEICHERN },
  },
  async ({ data, benutzer }) => ({
    konto: await createAccountAsSchulleitung({ ...data, benutzer_kennung: benutzer }),
  }),
);

export const PATCH = schreibRoute(
  {
    maxBytes: MAX_BODY_BYTES,
    schema: resetPasswordSchema,
    schemaFehler: "Benutzer-ID und neues Passwort (ab 10 Zeichen) erforderlich.",
    fehler: "Passwort konnte nicht zurückgesetzt werden.",
    antwort: NICHT_SPEICHERN,
  },
  ({ data, session, benutzer }) =>
    resetBenutzerPasswortAsSchulleitung({ ...data, actorUserId: session.user.id, benutzer_kennung: benutzer }),
);

export const DELETE = schreibRoute(
  {
    maxBytes: MAX_BODY_BYTES,
    schema: deleteUserSchema,
    schemaFehler: "Benutzer-ID erforderlich.",
    fehler: "Benutzerkonto konnte nicht entfernt werden.",
    antwort: NICHT_SPEICHERN,
  },
  ({ data, session, benutzer }) =>
    entferneBenutzerKontoAsSchulleitung({ ...data, actorUserId: session.user.id, benutzer_kennung: benutzer }),
);
