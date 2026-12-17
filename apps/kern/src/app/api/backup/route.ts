import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { createVerifiedBackup } from "@fachwerk/schema";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { assertSameOrigin } from "@/lib/http";
import { requireSchulleitungApi } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const authRes = await requireSchulleitungApi();
  if (!authRes.ok) return authRes.response;

  const dir = getBackupDir();
  if (!fs.existsSync(dir)) {
    return NextResponse.json({ backups: [] });
  }
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".sqlite"))
    .map((name) => {
      const stat = fs.statSync(path.join(dir, name));
      return { name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return NextResponse.json({ backups: files });
}

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const authRes = await requireSchulleitungApi();
  if (!authRes.ok) return authRes.response;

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
