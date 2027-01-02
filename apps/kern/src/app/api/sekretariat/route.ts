import { z } from "zod";
import { BERICHTIGUNG_STATUS_WERTE } from "@fachwerk/schema";
import {
  aktualisiereExternenVertrag,
  berechneSekretariatWorkspace,
  erstelleSvwsBerichtigung,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
  setzeSvwsBerichtigungStatus,
  trageNeuenNachweisEin,
} from "@fachwerk/fach";
import { leseRoute, mitDetails, schreibRoute } from "@/lib/api-route";
import { requireSekretariatOderSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

const actionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("neuer_nachweis"),
    person_id: z.string().min(1).max(80),
    qualifikation_id: z.string().min(1).max(80),
    nachweis: z.string().min(1).max(200),
    erworben_am: z.string().min(10).max(10),
    gueltig_bis: z.string().max(10).nullable().default(null),
  }),
  z.object({
    aktion: z.literal("externer_vertrag"),
    person_id: z.string().min(1).max(80),
    dienstherr: z.string().min(1).max(80),
    befristet_bis: z.string().max(10).nullable().default(null),
  }),
  z.object({
    aktion: z.literal("berichtigung_neu"),
    plan_id: z.string().max(60).nullable().default(null),
    text_inhalt: z.string().min(1).max(300),
    bezug: z.string().max(80).nullable().optional(),
    code: z.string().max(40).optional(),
  }),
  z.object({
    aktion: z.literal("berichtigung_status"),
    berichtigung_id: z.string().min(1).max(80),
    status: z.enum(BERICHTIGUNG_STATUS_WERTE),
    notiz: z.string().max(300).nullable().optional(),
  }),
]);

export const GET = leseRoute(
  { fehler: "Sekretariatsdaten konnten nicht geladen werden.", waechter: requireSekretariatOderSchulleitungApi },
  ({ conn, query, session }) => {
    const abzug = ladePlanAbzugAusDb(conn.db);
    const planId =
      query.get("plan") ||
      abzug.planstaende.find((p) => p.art === "gültig")?.plan_id ||
      abzug.planstaende.find((p) => p.art !== "Variante")?.plan_id ||
      null;
    const role = (session.user as { role?: string }).role ?? "schulleitung";
    return {
      workspace: berechneSekretariatWorkspace(abzug, planId, lokalesDatumDe(), {
        nurGueltigeAufgaben: role === "sekretariat",
      }),
    };
  },
);

export const POST = schreibRoute(
  {
    maxBytes: 256 * 1024,
    nurObjekt: true,
    schema: actionSchema,
    schemaFehler: mitDetails("Eingaben ungültig."),
    fehler: "Sekretariatsaktion fehlgeschlagen.",
    waechter: requireSekretariatOderSchulleitungApi,
  },
  ({ conn, data, benutzer }) => {
    const p = { ...data, benutzer_kennung: benutzer };
    switch (p.aktion) {
      case "neuer_nachweis":
        return trageNeuenNachweisEin(conn, p);
      case "externer_vertrag":
        return aktualisiereExternenVertrag(conn, p);
      case "berichtigung_neu":
        return erstelleSvwsBerichtigung(conn, p);
      case "berichtigung_status":
        return setzeSvwsBerichtigungStatus(conn, p);
    }
  },
);
