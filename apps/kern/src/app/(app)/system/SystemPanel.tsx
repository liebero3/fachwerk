"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

interface BackupItem {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

export function SystemPanel({
  initialBackups,
  twoFactorEnabled: initialTwoFactor,
  backupsDisabled = false,
}: {
  initialBackups: BackupItem[];
  twoFactorEnabled: boolean;
  backupsDisabled?: boolean;
}) {
  const [backups, setBackups] = useState<BackupItem[]>(initialBackups);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [twoFactorEnabled, setTwoFactorEnabled] = useState(initialTwoFactor);
  const [password, setPassword] = useState("");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [verifyCode, setVerifyCode] = useState("");
  const [totpMsg, setTotpMsg] = useState<string | null>(null);

  async function handleCreateBackup() {
    setBusy(true);
    setBackupMsg(null);
    try {
      const res = await fetch("/api/backup", { method: "POST" });
      const json = (await res.json()) as {
        ok?: boolean;
        name?: string;
        sizeBytes?: number;
        integrityOk?: boolean;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setBackupMsg(json.error || "Sicherung fehlgeschlagen.");
        return;
      }
      setBackupMsg(
        `Sicherungspunkt „${json.name}“ erstellt (${Math.round((json.sizeBytes ?? 0) / 1024)} KiB, Integritäts- & FK-Prüfung bestanden).`,
      );
      const listRes = await fetch("/api/backup");
      const listJson = (await listRes.json()) as { backups?: BackupItem[] };
      if (listJson.backups) setBackups(listJson.backups);
    } finally {
      setBusy(false);
    }
  }

  async function handleStartTotp(e: React.FormEvent) {
    e.preventDefault();
    setTotpMsg(null);
    const res = await authClient.twoFactor.enable({ password });
    if (res.error) {
      setTotpMsg(res.error.message || "2FA konnte nicht gestartet werden.");
      return;
    }
    if (res.data && "totpURI" in res.data) {
      setTotpUri(res.data.totpURI ?? null);
      setBackupCodes(res.data.backupCodes ?? []);
    }
    setPassword("");
  }

  async function handleVerifyTotp(e: React.FormEvent) {
    e.preventDefault();
    setTotpMsg(null);
    const res = await authClient.twoFactor.verifyTotp({ code: verifyCode.trim() });
    if (res.error) {
      setTotpMsg(res.error.message || "Code ungültig.");
      return;
    }
    setTwoFactorEnabled(true);
    setTotpUri(null);
    setVerifyCode("");
    setTotpMsg("Zwei-Faktor-Anmeldung (TOTP) ist jetzt aktiv.");
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900">SQLite-Sicherungspunkte (VACUUM INTO)</h2>
          <button
            type="button"
            disabled={busy || (backupsDisabled && !twoFactorEnabled)}
            onClick={handleCreateBackup}
            className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? "Sichert…" : "Jetzt sichern"}
          </button>
        </div>
        {backupMsg && (
          <p role="status" className="mt-3 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
            {backupMsg}
          </p>
        )}
        <ul className="mt-4 divide-y divide-slate-100 text-xs">
          {backups.map((b) => (
            <li key={b.name} className="flex items-center justify-between py-2">
              <span className="font-mono text-slate-800">{b.name}</span>
              <span className="text-slate-500">
                {Math.round(b.sizeBytes / 1024)} KiB · {b.modifiedAt.slice(0, 19).replace("T", " ")}
              </span>
            </li>
          ))}
          {backups.length === 0 && <li className="py-2 text-slate-400">Noch keine Sicherungspunkte angelegt.</li>}
        </ul>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Zwei-Faktor-Anmeldung (TOTP)</h2>
        <p className="mt-1 text-xs text-slate-600">
          Status:{" "}
          <strong className={twoFactorEnabled ? "text-emerald-800" : "text-amber-800"}>
            {twoFactorEnabled ? "Aktiv" : "Noch nicht aktiviert"}
          </strong>
        </p>

        {!twoFactorEnabled && !totpUri && (
          <form onSubmit={handleStartTotp} className="mt-4 space-y-3">
            <div>
              <label htmlFor="pw-2fa" className="block text-xs font-medium text-slate-700">
                Aktuelles Passwort bestätigen
              </label>
              <input
                id="pw-2fa"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <button
              type="submit"
              className="rounded bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
            >
              TOTP einrichten
            </button>
          </form>
        )}

        {totpUri && (
          <div className="mt-4 space-y-3 text-xs">
            <p className="text-slate-700">
              Tragen Sie diesen geheimen TOTP-Schlüssel (offline, ohne externen QR-Dienst) in Ihre
              Authenticator-App ein:
            </p>
            <pre className="overflow-x-auto rounded bg-slate-100 p-2 font-mono text-[11px]">{totpUri}</pre>
            {backupCodes.length > 0 && (
              <div>
                <p className="font-semibold text-slate-700">Notfall-Codes sicher ablegen:</p>
                <p className="mt-1 font-mono text-[11px] text-slate-600">{backupCodes.join(" · ")}</p>
              </div>
            )}
            <form onSubmit={handleVerifyTotp} className="flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                required
                placeholder="6-stelliger Code"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                className="w-40 rounded border border-slate-300 px-2.5 py-1.5 font-mono text-sm"
              />
              <button
                type="submit"
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Aktivierung abschließen
              </button>
            </form>
          </div>
        )}

        {totpMsg && (
          <p role="status" className="mt-3 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800">
            {totpMsg}
          </p>
        )}
      </div>
    </div>
  );
}
