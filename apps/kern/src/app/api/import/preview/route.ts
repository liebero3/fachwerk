import { NextResponse } from "next/server";
import { hasSqliteMagicBytes, ImportPaketV1Schema } from "@fachwerk/schema";
import { erstelleImportPruefliste } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  }

  const rawBuf = new Uint8Array(await req.arrayBuffer());
  // Serverseitige Zweitprüfung (Defense-in-Depth): rohe SQLite-Dateien strikt abweisen!
  if (hasSqliteMagicBytes(rawBuf)) {
    return NextResponse.json(
      {
        error:
          "Rohe SVWS-SQLite-Dateien werden vom Fachwerk-Kern abgewiesen. Bitte erzeugen Sie zuerst ein schmales Importpaket mit dem lokalen Extraktor (CLI oder lokal im Browser).",
      },
      { status: 400 },
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(new TextDecoder().decode(rawBuf));
  } catch {
    return NextResponse.json({ error: "Ungültige JSON-Datei." }, { status: 400 });
  }

  const parsed = ImportPaketV1Schema.safeParse(parsedJson);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültiges Importpaket (erwartet fachwerk-import.v1).", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const conn = getKernConnection();
  const pruefliste = erstelleImportPruefliste(conn.db, parsed.data);
  return NextResponse.json({ pruefliste });
}
