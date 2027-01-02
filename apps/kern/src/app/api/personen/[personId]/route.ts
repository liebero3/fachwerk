import { z } from "zod";
import { ABGANG_SICHERHEITEN } from "@fachwerk/schema";
import {
  aktualisierePersonPlanungsdaten,
  berechneAbgangsvorschau,
  berechnePersonenblatt,
  istGueltigesIsoDatum,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
} from "@fachwerk/fach";
import { abgangsLabels } from "@/lib/abgangsvorschau";
import { ersteMeldung, leseRoute, schreibRoute, type SchreibKontext } from "@/lib/api-route";
import { fehlerAntwort } from "@/lib/http";
import { loesePlanKontext } from "@/lib/plan-context";

type Params = { personId: string };

export const dynamic = "force-dynamic";

const isoDateOrNull = z
  .string()
  .refine(istGueltigesIsoDatum, "Ungültiges Kalenderdatum (erwartet JJJJ-MM-TT, 1990–2100).")
  .nullable();

const personPatchSchema = z.object({
  befristet_bis: isoDateOrNull,
  abgang_voraussichtlich: isoDateOrNull,
  abgang_art: z.string().trim().max(80).nullable(),
  abgang_sicherheit: z.enum(ABGANG_SICHERHEITEN).nullable(),
});

export const GET = leseRoute<Params>({}, ({ conn, query, params: { personId } }) => {
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, query.get("plan") ?? undefined, query.get("variante") ?? undefined);
  if (!ctx.planId) return fehlerAntwort("Kein Planstand vorhanden.", 404);

  const heute = lokalesDatumDe();
  const blatt = berechnePersonenblatt(abzug, ctx.planId, personId, heute, ctx.zuteilungenOverride);
  if (!blatt) return fehlerAntwort("Person nicht gefunden.", 404);

  if (query.get("abgangsvorschau") !== "1") return { blatt, abgangsvorschau: null };
  const vorschau = berechneAbgangsvorschau(abzug, ctx.planId, personId, {
    heuteIso: heute,
    nurWennSelbstauskunftAktiv: true,
  });
  const labels = abgangsLabels(abzug);
  const aufgaben = vorschau.aufgaben.map((a) => ({ ...a, ...labels(a) }));
  return { blatt, abgangsvorschau: { ...vorschau, aufgaben } };
});

export const PATCH = schreibRoute(
  {
    maxBytes: 64 * 1024,
    jsonFehler: "Ungültiges JSON.",
    schema: personPatchSchema,
    schemaFehler: ersteMeldung("Ungültige Eingaben."),
    fehler: "Aktualisierung fehlgeschlagen.",
  },
  ({ conn, data, benutzer, params }: SchreibKontext<z.infer<typeof personPatchSchema>, Params>) => {
    if (data.abgang_voraussichtlich && !data.abgang_sicherheit) {
      return fehlerAntwort("Bei eingetragenem Abgangsdatum muss eine Abgangssicherheit gewählt werden.");
    }
    return aktualisierePersonPlanungsdaten(conn, {
      ...data,
      person_id: params.personId,
      benutzer_kennung: benutzer,
      abgang_art: data.abgang_art || null,
    });
  },
);
