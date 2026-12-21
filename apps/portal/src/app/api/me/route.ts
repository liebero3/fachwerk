import { NextResponse } from "next/server";
import { z } from "zod";
import { isoDateSchema, WunschSichtbarkeitSchema } from "@fachwerk/portal-paket";
import { getActivePortalSession } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import { assertSameOrigin, leseJson, portalErrorResponse } from "@/lib/http";
import {
  bestaetigeVereinbarungImPortal,
  ladeMeinPersonenblatt,
  loescheSelbstQualImPortal,
  loescheWunschImPortal,
  meldeUnstimmigkeitImPortal,
  speichereSelbstQualImPortal,
  speichereWunschImPortal,
} from "@/lib/portal-store";

export const dynamic = "force-dynamic";

// WICHTIG: Kein einziges Feld erlaubt die Angabe einer `person_id` durch den Client!
// Alle Zugriffe sind strikt an `session.person_id` aus der serverseitigen Sitzung gebunden.
const actionSchema = z.discriminatedUnion("aktion", [
  z.object({
    aktion: z.literal("wunsch_speichern"),
    wunsch_id: z.string().min(1).max(120).optional(),
    daten: z.unknown(),
  }),
  z.object({
    aktion: z.literal("wunsch_loeschen"),
    wunsch_id: z.string().min(1).max(120),
  }),
  z.object({
    aktion: z.literal("qual_speichern"),
    qualifikation_id: z.string().min(1).max(120),
    sichtbar_fuer: WunschSichtbarkeitSchema.optional(),
    erworben_am: isoDateSchema.nullable().optional(),
    gueltig_bis: isoDateSchema.nullable().optional(),
  }),
  z.object({
    aktion: z.literal("qual_loeschen"),
    id: z.string().min(1).max(120),
  }),
  z.object({
    aktion: z.literal("rueckmeldung_senden"),
    bezug_typ: z.string().min(1).max(40),
    bezug_id: z.string().max(120),
    text_inhalt: z.string().min(3).max(800),
  }),
  z.object({
    aktion: z.literal("vereinbarung_bestaetigen"),
    vereinbarung_id: z.string().min(1).max(120),
  }),
]);

/** Die `person_id` stammt ausschließlich aus der serverseitigen Sitzung. */
async function eigenePersonId(): Promise<{ ok: true; personId: string } | { ok: false; response: NextResponse }> {
  const session = await getActivePortalSession();
  if (!session) {
    return { ok: false, response: NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 }) };
  }
  if (!session.person_id) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Konto noch nicht gekoppelt.", code: "KOPPLUNG_OFFEN" },
        { status: 403 },
      ),
    };
  }
  return { ok: true, personId: session.person_id };
}

export async function GET() {
  const eigene = await eigenePersonId();
  if (!eigene.ok) return eigene.response;
  const blatt = ladeMeinPersonenblatt(getPortalDb(), eigene.personId);
  if (!blatt) {
    return NextResponse.json({ error: "Personenblatt im aktuellen Stand nicht gefunden." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, blatt });
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const eigene = await eigenePersonId();
  if (!eigene.ok) return eigene.response;

  const body = await leseJson(req, 64 * 1024, actionSchema, "Ungültige Eingabe.");
  if (!body.ok) return body.response;

  const db = getPortalDb();
  const { personId } = eigene;

  try {
    const a = body.data;
    if (a.aktion === "wunsch_speichern") {
      speichereWunschImPortal(db, personId, a.daten, a.wunsch_id);
    } else if (a.aktion === "wunsch_loeschen") {
      loescheWunschImPortal(db, personId, a.wunsch_id);
    } else if (a.aktion === "qual_speichern") {
      speichereSelbstQualImPortal(db, personId, a);
    } else if (a.aktion === "qual_loeschen") {
      loescheSelbstQualImPortal(db, personId, a.id);
    } else if (a.aktion === "rueckmeldung_senden") {
      meldeUnstimmigkeitImPortal(db, personId, a);
    } else if (a.aktion === "vereinbarung_bestaetigen") {
      bestaetigeVereinbarungImPortal(db, personId, a.vereinbarung_id);
    }

    return NextResponse.json({ ok: true, blatt: ladeMeinPersonenblatt(db, personId) });
  } catch (err) {
    return portalErrorResponse(err, "Speichern fehlgeschlagen.");
  }
}
