import path from "node:path";
import { NextResponse } from "next/server";
import { createVerifiedBackup } from "@fachwerk/schema";
import { leseRoute, pruefeSchreibzugriff } from "@/lib/api-route";
import { getBackupDir, getKernConnection, listeSicherungen } from "@/lib/db";

export const dynamic = "force-dynamic";

export const GET = leseRoute({}, () => NextResponse.json({ backups: listeSicherungen() }));

export async function POST(req: Request) {
  const zugriff = await pruefeSchreibzugriff(req);
  if (!zugriff.ok) return zugriff.response;

  const conn = getKernConnection();
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const target = path.join(getBackupDir(), `sicherung-${ts}.sqlite`);
  const res = createVerifiedBackup(conn.sqlite, target);
  return NextResponse.json({
    ok: true,
    name: path.basename(res.backupPath),
    sizeBytes: res.sizeBytes,
    integrityOk: res.integrityOk,
    foreignKeyErrors: res.foreignKeyErrors,
  });
}
