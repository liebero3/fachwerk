import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { getBackupDir } from "@/lib/db";
import { isTwoFactorRequired, requireSchulleitung } from "@/lib/session";
import { SystemPanel } from "./SystemPanel";

export const dynamic = "force-dynamic";

export default async function SystemPage({
  searchParams,
}: {
  searchParams: Promise<{ setup2fa?: string }>;
}) {
  const session = await requireSchulleitung({ allowWithoutTwoFactor: true });
  const sp = await searchParams;
  const twoFactorEnabled = Boolean((session.user as { twoFactorEnabled?: boolean }).twoFactorEnabled);
  const twoFactorRequired = isTwoFactorRequired();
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
          Fremdschlüsselprüfung, Dateirecht <code>0600</code>; externe Ablage verschlüsselt z. B. per{" "}
          <code>age</code>/<code>restic</code>) sowie{" "}
          {twoFactorRequired ? "verpflichtende" : "optionale (Testmodus)"} Zwei-Faktor-Anmeldung (TOTP) im
          Verwaltungsnetz.
        </p>
      </div>

      {twoFactorRequired && !twoFactorEnabled && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <strong>Zwei-Faktor-Anmeldung erforderlich{sp.setup2fa === "1" ? ":" : ""}</strong> Solange TOTP für
          dieses Leitungskonto nicht aktiviert ist, sind Kollegiumsliste, Fachbilanz, SVWS-Import und
          Sicherungs-API gesperrt. Bitte schließen Sie die TOTP-Aktivierung unten ab.
        </div>
      )}

      {!twoFactorRequired || twoFactorEnabled ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Link
            href="/system/stundentafel"
            className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 hover:bg-slate-50"
          >
            <div className="text-sm font-semibold text-slate-900">Stundentafel aus dem Ist ableiten →</div>
            <p className="mt-1 text-xs text-slate-600">
              Erststart-Assistent: schlägt Sek-I-Wochenstunden je Fach und Jahrgang aus dem Klassenverband vor
              und berechnet die Sollbedarfe.
            </p>
          </Link>
          <Link
            href="/system/szenarien"
            className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 hover:bg-slate-50"
          >
            <div className="text-sm font-semibold text-slate-900">Prognoseszenarien & Übergänge →</div>
            <p className="mt-1 text-xs text-slate-600">
              Eingangsprognosen, Zügigkeitswechsel, Oberstufen-Übergänge und Kurs-Richtgrößen für die
              Mehrjahresvorschau pflegen.
            </p>
          </Link>
        </div>
      ) : null}

      <SystemPanel
        initialBackups={backups}
        twoFactorEnabled={twoFactorEnabled}
        backupsDisabled={twoFactorRequired && !twoFactorEnabled}
      />
    </section>
  );
}
