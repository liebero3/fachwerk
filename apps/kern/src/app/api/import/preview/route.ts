import { NextResponse } from "next/server";
import { hasSqliteMagicBytes, ImportPaketV1Schema } from "@fachwerk/schema";
import { erstelleImportPruefliste } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { assertSameOrigin, readLimitedBody, verifyImportPaketSha256 } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authRes = await requireSchulleitungApi();
  if (!authRes.ok) return authRes.response;

  const bodyRes = await readLimitedBody(req);
  if (!bodyRes.ok) return bodyRes.response;

  if (hasSqliteMagicBytes(bodyRes.bytes)) {
    return NextResponse.json(
      {
        error:
          "Rohe SVWS-SQLite-Dateien werden vom Fachwerk-Kern abgewiesen. Bitte erzeugen Sie zuerst ein schmales Importpaket mit dem eigenständigen Extraktor.",
      },
      { status: 400 },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return NextResponse.json({ error: "Ungültige JSON-Datei." }, { status: 400 });
  }

  if (!parsedJson || typeof parsedJson !== "object" || Array.isArray(parsedJson)) {
    return NextResponse.json({ error: "Importpaket muss ein JSON-Objekt sein." }, { status: 400 });
  }

  const parsed = ImportPaketV1Schema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültiges Importpaket (erwartet fachwerk-import.v1).", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  if (!verifyImportPaketSha256(parsedJson as Record<string, unknown>)) {
    return NextResponse.json(
      { error: "Prüfsumme (paket_sha256) stimmt nicht mit dem Paketinhalt überein." },
      { status: 400 },
    );
  }

  const conn = getKernConnection();
  const pruefliste = erstelleImportPruefliste(conn.db, parsed.data);
  return NextResponse.json({ pruefliste });
}
