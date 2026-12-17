import { NextResponse } from "next/server";
import { z } from "zod";
import { isoDateSchema, WunschSichtbarkeitSchema } from "@fachwerk/portal-paket";
import { getActivePortalSession } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import { assertSameOrigin, portalErrorResponse, readLimitedBody } from "@/lib/http";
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

export async function GET() {
  const session = await getActivePortalSession();
  if (!session) {
    return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  }
  if (!session.person_id) {
    return NextResponse.json({ error: "Konto noch nicht gekoppelt.", code: "KOPPLUNG_OFFEN" }, { status: 403 });
  }
  const db = getPortalDb();
  const blatt = ladeMeinPersonenblatt(db, session.person_id);
  if (!blatt) {
    return NextResponse.json({ error: "Personenblatt im aktuellen Stand nicht gefunden." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, blatt });
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const session = await getActivePortalSession();
  if (!session) {
    return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  }
  if (!session.person_id) {
    return NextResponse.json({ error: "Konto noch nicht gekoppelt.", code: "KOPPLUNG_OFFEN" }, { status: 403 });
  }

  const bodyRes = await readLimitedBody(req, 64 * 1024);
  if (!bodyRes.ok) return bodyRes.response;

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 });
  }
  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  }

  const db = getPortalDb();
  const personId = session.person_id;

  try {
    const a = parsed.data;
    if (a.aktion === "wunsch_speichern") {
      speichereWunschImPortal(db, personId, a.daten, a.wunsch_id);
    } else if (a.aktion === "wunsch_loeschen") {
      loescheWunschImPortal(db, personId, a.wunsch_id);
    } else if (a.aktion === "qual_speichern") {
      speichereSelbstQualImPortal(db, personId, {
        qualifikation_id: a.qualifikation_id,
        sichtbar_fuer: a.sichtbar_fuer,
        erworben_am: a.erworben_am ?? null,
        gueltig_bis: a.gueltig_bis ?? null,
      });
    } else if (a.aktion === "qual_loeschen") {
      loescheSelbstQualImPortal(db, personId, a.id);
    } else if (a.aktion === "rueckmeldung_senden") {
      meldeUnstimmigkeitImPortal(db, personId, {
        bezug_typ: a.bezug_typ,
        bezug_id: a.bezug_id,
        text_inhalt: a.text_inhalt,
      });
    } else if (a.aktion === "vereinbarung_bestaetigen") {
      bestaetigeVereinbarungImPortal(db, personId, a.vereinbarung_id);
    }

    const blatt = ladeMeinPersonenblatt(db, personId);
    return NextResponse.json({ ok: true, blatt });
  } catch (err) {
    return portalErrorResponse(err, "Speichern fehlgeschlagen.");
  }
}
