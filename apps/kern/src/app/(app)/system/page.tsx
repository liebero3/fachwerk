import fs from "node:fs";
import path from "node:path";
import { getBackupDir } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { SystemPanel } from "./SystemPanel";

export const dynamic = "force-dynamic";

export default async function SystemPage() {
  const session = await requireSession();
  const dir = getBackupDir();
  const backups = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.endsWith(".sqlite"))
        .map((name) => {
          const stat = fs.statSync(path.join(dir, name));
          return { name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
    : [];

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">System, Sicherung & 2FA (TOTP)</h1>
        <p className="mt-1 text-sm text-slate-600">
          Konsistente SQLite-Sicherungspunkte via <code>VACUUM INTO</code> (mit Integritäts- und
          Fremdschlüsselprüfung) sowie verpflichtende Zwei-Faktor-Anmeldung (Better Auth TOTP) im
          Verwaltungsnetz.
        </p>
      </div>
      <SystemPanel
        initialBackups={backups}
        twoFactorEnabled={Boolean((session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled)}
      />
    </section>
  );
}
