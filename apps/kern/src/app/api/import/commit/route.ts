import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { hasSqliteMagicBytes, ImportPaketV1Schema } from "@fachwerk/schema";
import { erstelleImportPruefliste, importiereMusterschuleJson, uebernehmeImportPaket } from "@fachwerk/fach";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { getSession } from "@/lib/session";

export const dynamic = "force-dynamic";

function resolveMusterschulePath(): string {
  const candidates = [
    path.resolve(process.cwd(), "musterschule/musterschule.json"),
    path.resolve(process.cwd(), "../../musterschule/musterschule.json"),
    "/app/musterschule/musterschule.json",
  ];
  const found = candidates.find((p) => fs.existsSync(p));
  if (!found) {
    throw new Error("musterschule.json wurde im Arbeitsverzeichnis nicht gefunden.");
  }
  return found;
}

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  }

  const rawBuf = new Uint8Array(await req.arrayBuffer());
  if (hasSqliteMagicBytes(rawBuf)) {
    return NextResponse.json(
      { error: "Rohe SQLite-Dateien werden vom Kern nicht angenommen." },
      { status: 400 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(new TextDecoder().decode(rawBuf)) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Ungültige JSON-Nutzlast." }, { status: 400 });
  }

  const conn = getKernConnection();

  if (body.mode === "musterschule") {
    const rawMuster = JSON.parse(fs.readFileSync(resolveMusterschulePath(), "utf-8")) as Record<string, unknown>;
    const res = importiereMusterschuleJson(conn, rawMuster);
    return NextResponse.json({ ok: true, mode: "musterschule", planId: "2026/27-1", ...res });
  }

  const parsed = ImportPaketV1Schema.safeParse(body.paket ?? body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ungültiges Importpaket (fachwerk-import.v1).", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const pruef = erstelleImportPruefliste(conn.db, parsed.data);
  if (!pruef.summenprobe.ok) {
    return NextResponse.json(
      { error: "Summenprobe fehlgeschlagen – Übernahme abgebrochen.", summenprobe: pruef.summenprobe },
      { status: 422 },
    );
  }

  const res = uebernehmeImportPaket(conn, parsed.data, {
    backupDir: getBackupDir(),
    uebungsdaten: Boolean(body.uebungsdaten ?? true),
  });
  return NextResponse.json({ ok: true, mode: "svws", ...res });
}
