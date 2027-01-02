import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createVerifiedBackup } from "@fachwerk/schema";
import {
  bereinigeAbgelaufeneSicherungen,
  bewerteSicherungsAufbewahrung,
  loescheSicherungSicher,
  MAX_AUFBEWAHRUNG_TAGE,
  MIN_AUFBEWAHRUNG_TAGE,
  parseAufbewahrungTageQuery,
  STANDARD_AUFBEWAHRUNG_TAGE,
} from "@fachwerk/fach";
import { ersteMeldung, leseRoute, pruefeSchreibzugriff, schreibRoute } from "@/lib/api-route";
import { getBackupDir, getKernConnection, listeSicherungen } from "@/lib/db";
import { fachErrorResponse } from "@/lib/http";

export const dynamic = "force-dynamic";

const NICHT_SPEICHERN = { headers: { "Cache-Control": "no-store" } };
const MAX_DELETE_BODY_BYTES = 16 * 1024;

const deleteBackupSchema = z.discriminatedUnion("modus", [
  z
    .object({
      modus: z.literal("einzeln"),
      name: z.string().min(1, "Dateiname erforderlich.").max(255, "Dateiname zu lang."),
    })
    .strict(),
  z
    .object({
      modus: z.literal("abgelaufene"),
      aufbewahrungTage: z
        .number()
        .int("Aufbewahrungsfrist muss eine ganze Zahl sein.")
        .min(MIN_AUFBEWAHRUNG_TAGE, `Aufbewahrungsfrist muss mindestens ${MIN_AUFBEWAHRUNG_TAGE} Tage betragen.`)
        .max(MAX_AUFBEWAHRUNG_TAGE, `Aufbewahrungsfrist darf höchstens ${MAX_AUFBEWAHRUNG_TAGE} Tage betragen.`)
        .optional(),
    })
    .strict(),
]);

export const GET = leseRoute(
  { fehler: "Sicherungen konnten nicht geladen werden.", antwort: NICHT_SPEICHERN },
  ({ query }) => {
    const aufbewahrungTage = parseAufbewahrungTageQuery(query);
    const backups = listeSicherungen();
    const aufbewahrung = bewerteSicherungsAufbewahrung(backups, { aufbewahrungTage });
    return { backups, aufbewahrung };
  },
);

export async function POST(req: Request) {
  const zugriff = await pruefeSchreibzugriff(req);
  if (!zugriff.ok) return zugriff.response;

  try {
    const conn = getKernConnection();
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(getBackupDir(), `sicherung-${ts}.sqlite`);
    const res = createVerifiedBackup(conn.sqlite, target);
    return NextResponse.json(
      {
        ok: true,
        name: path.basename(res.backupPath),
        sizeBytes: res.sizeBytes,
        integrityOk: res.integrityOk,
        foreignKeyErrors: res.foreignKeyErrors,
      },
      NICHT_SPEICHERN,
    );
  } catch (err) {
    const res = fachErrorResponse(err, "Sicherungspunkt konnte nicht angelegt werden.");
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
}

export const DELETE = schreibRoute(
  {
    maxBytes: MAX_DELETE_BODY_BYTES,
    nurObjekt: true,
    schema: deleteBackupSchema,
    schemaFehler: ersteMeldung("Ungültige Löschanfrage für Sicherungspunkte."),
    fehler: "Sicherung konnte nicht entfernt werden.",
    antwort: NICHT_SPEICHERN,
  },
  ({ conn, data, benutzer }) => {
    const backupDir = getBackupDir();
    if (data.modus === "einzeln") {
      return loescheSicherungSicher(backupDir, data.name, {
        conn,
        benutzer_kennung: benutzer,
      });
    }
    return bereinigeAbgelaufeneSicherungen(backupDir, {
      aufbewahrungTage: data.aufbewahrungTage ?? STANDARD_AUFBEWAHRUNG_TAGE,
      conn,
      benutzer_kennung: benutzer,
    });
  },
);
