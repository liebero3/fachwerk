import crypto from "node:crypto";
import type { NextResponse } from "next/server";
import { z } from "zod";
import { hasSqliteMagicBytes, ImportPaketV1Schema, type ImportPaketV1 } from "@fachwerk/schema";
import { istJsonObjekt, leseSchreibanfrage } from "./api-route";
import { fehlerAntwort, MAX_IMPORT_BODY_BYTES } from "./http";

/** Sicherheitskette der Importrouten; rohe SQLite-Dateien werden vor dem Parsen abgewiesen. */
export function leseImportAnfrage(
  req: Request,
  meldungen: { sqliteFehler: string; jsonFehler: string; objektFehler: string },
) {
  return leseSchreibanfrage(req, {
    maxBytes: MAX_IMPORT_BODY_BYTES,
    pruefeBytes: (bytes) => (hasSqliteMagicBytes(bytes) ? meldungen.sqliteFehler : null),
    jsonFehler: meldungen.jsonFehler,
    // Der Inhalt bleibt unverändert, weil die Prüfsumme über das rohe Paket gebildet wird.
    schema: z.custom<Record<string, unknown>>(istJsonObjekt),
    schemaFehler: meldungen.objektFehler,
  });
}

/** Prüft Aufbau und Prüfsumme eines Importpakets. */
export function pruefeImportPaket(
  rawPaket: Record<string, unknown>,
  schemaFehler: string,
): { ok: true; data: ImportPaketV1 } | { ok: false; response: NextResponse } {
  const parsed = ImportPaketV1Schema.safeParse(rawPaket);
  if (!parsed.success) {
    return { ok: false, response: fehlerAntwort(schemaFehler, 400, { details: parsed.error.flatten() }) };
  }
  if (!verifyImportPaketSha256(rawPaket)) {
    return {
      ok: false,
      response: fehlerAntwort("Prüfsumme (paket_sha256) stimmt nicht mit dem Paketinhalt überein."),
    };
  }
  return { ok: true, data: parsed.data };
}

/** Prüft die SHA-256-Prüfsumme eines rohen Importpaket-JSON-Objekts serverseitig nach. */
function verifyImportPaketSha256(rawObj: Record<string, unknown>): boolean {
  const expected = rawObj.paket_sha256;
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected)) {
    return false;
  }
  const { paket_sha256: _, ...rest } = rawObj;
  const computed = crypto.createHash("sha256").update(JSON.stringify(rest), "utf-8").digest("hex");
  return computed === expected;
}
