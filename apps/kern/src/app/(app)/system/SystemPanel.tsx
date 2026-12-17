"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

interface BackupItem {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

interface BenutzerKontoItem {
  id: string;
  name: string;
  email: string;
  role: string;
  twoFactorEnabled: boolean;
  createdAt: string;
}

export function SystemPanel({
  initialBackups,
  twoFactorEnabled: initialTwoFactor,
  backupsDisabled = false,
  showSchulleitungCards = true,
  initialGvpAnrechnungKollegium = false,
  initialSelbstauskunftAktiv = false,
  initialProbezeitHinweis = false,
  initialKonten = [],
  currentUserId = "",
}: {
  initialBackups: BackupItem[];
  twoFactorEnabled: boolean;
  backupsDisabled?: boolean;
  showSchulleitungCards?: boolean;
  initialGvpAnrechnungKollegium?: boolean;
  initialSelbstauskunftAktiv?: boolean;
  initialProbezeitHinweis?: boolean;
  initialKonten?: BenutzerKontoItem[];
  currentUserId?: string;
}) {
  const [backups, setBackups] = useState<BackupItem[]>(initialBackups);
  const [backupMsg, setBackupMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [gvpAnrKollegium, setGvpAnrKollegium] = useState(initialGvpAnrechnungKollegium);
  const [selbstauskunftAktiv, setSelbstauskunftAktiv] = useState(initialSelbstauskunftAktiv);
  const [probezeitHinweis, setProbezeitHinweis] = useState(initialProbezeitHinweis);
  const [einstMsg, setEinstMsg] = useState<string | null>(null);

  const [konten, setKonten] = useState<BenutzerKontoItem[]>(initialKonten);
  const [neuName, setNeuName] = useState("");
  const [neuEmail, setNeuEmail] = useState("");
  const [neuPassword, setNeuPassword] = useState("");
  const [neuRole, setNeuRole] = useState<"sekretariat" | "schulleitung">("sekretariat");
  const [kontoMsg, setKontoMsg] = useState<string | null>(null);
  const [kontoErr, setKontoErr] = useState<string | null>(null);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");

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

  async function handleToggleEinstellung(
    feld: "gvp_anrechnung_kollegium" | "selbstauskunft_aktiv" | "probezeit_hinweis",
    next: boolean,
  ) {
    setBusy(true);
    setEinstMsg(null);
    try {
      const res = await fetch("/api/einstellungen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ [feld]: next }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setEinstMsg(json.error || "Einstellung konnte nicht gespeichert werden.");
        return;
      }
      if (feld === "gvp_anrechnung_kollegium") {
        setGvpAnrKollegium(next);
        setEinstMsg(
          next
            ? "Kollegiums-GVP: Anrechnungsstunden freigegeben (optional einblendbar)."
            : "Kollegiums-GVP: Anrechnungsstunden verbindlich ausgeblendet (Standard).",
        );
      } else if (feld === "selbstauskunft_aktiv") {
        setSelbstauskunftAktiv(next);
        setEinstMsg(
          next
            ? "Freiwillige Selbstauskunft (Klasse 2) aktiviert – wird beim nächsten Portal-Abgleich freigeschaltet."
            : "Freiwillige Selbstauskunft (Klasse 2) ausgeschaltet – Wünsche bleiben in Kern und Portal ausgeblendet.",
        );
      } else {
        setProbezeitHinweis(next);
        setEinstMsg(
          next ? "Planungshinweis Probezeit aktiviert." : "Planungshinweis Probezeit ausgeschaltet (Standard).",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateKonto(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setKontoMsg(null);
    setKontoErr(null);
    try {
      const res = await fetch("/api/benutzer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: neuName,
          email: neuEmail,
          password: neuPassword,
          role: neuRole,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; konto?: BenutzerKontoItem; error?: string };
      if (!res.ok || !json.ok || !json.konto) {
        setKontoErr(json.error || "Konto konnte nicht angelegt werden.");
        return;
      }
      setKonten((prev) => [...prev, json.konto!]);
      setKontoMsg(
        `Benutzerkonto „${json.konto.email}“ (${json.konto.role === "sekretariat" ? "Sekretariat" : "Schulleitung"}) angelegt.`,
      );
      setNeuName("");
      setNeuEmail("");
      setNeuPassword("");
      setNeuRole("sekretariat");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPasswort(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUserId) return;
    setBusy(true);
    setKontoMsg(null);
    setKontoErr(null);
    try {
      const res = await fetch("/api/benutzer", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: resetUserId, newPassword: resetPassword }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setKontoErr(json.error || "Passwort konnte nicht zurückgesetzt werden.");
        return;
      }
      setKontoMsg("Passwort zurückgesetzt und laufende Sitzungen des Kontos abgemeldet.");
      setResetUserId(null);
      setResetPassword("");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteKonto(konto: BenutzerKontoItem) {
    setBusy(true);
    setKontoMsg(null);
    setKontoErr(null);
    try {
      const res = await fetch("/api/benutzer", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: konto.id }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setKontoErr(json.error || "Benutzerkonto konnte nicht entfernt werden.");
        return;
      }
      setKonten((prev) => prev.filter((x) => x.id !== konto.id));
      setKontoMsg(`Benutzerkonto „${konto.email}“ entfernt.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      {showSchulleitungCards && (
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
      )}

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

      {showSchulleitungCards && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 md:col-span-2">
          <h2 className="text-base font-semibold text-slate-900">Schuleinstellungen (Datenschutz- & GVP-Schalter)</h2>
          <p className="mt-1 text-xs text-slate-600">
            Datenschutzrelevante Schalter bleiben bis zur Klärung (D1/D2) standardmäßig ausgeschaltet.
          </p>
          <div className="mt-3 space-y-2.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-slate-50 p-3">
              <div>
                <div className="font-semibold text-slate-900">
                  Anrechnungsstunden im Kollegiums-GVP standardmäßig anzeigen
                </div>
                <div className="text-slate-600">
                  Steuert die Voreinstellung der Ausgabe „Zuständigkeiten (Kollegium)“ (Standard: aus; vor Aktivierung
                  mit Lehrerrat / D1 abstimmen).
                </div>
              </div>
              <label className="inline-flex items-center gap-2 font-medium text-slate-900">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={gvpAnrKollegium}
                  onChange={(e) => handleToggleEinstellung("gvp_anrechnung_kollegium", e.target.checked)}
                />
                <span>{gvpAnrKollegium ? "An" : "Aus (Standard)"}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-slate-50 p-3">
              <div>
                <div className="font-semibold text-slate-900">
                  Freiwillige Selbstauskunft &amp; Wünsche (Schutzklasse 2 / Lehrkräfte-Portal)
                </div>
                <div className="text-slate-600">
                  Schaltet Wünsche und selbst gemeldete Kenntnisse im Lehrkräfte-Portal sowie die lesende Anzeige im
                  Kern frei (Standard: aus; im Echtbetrieb erst nach Mitbestimmung / D2 aktivieren).
                </div>
              </div>
              <label className="inline-flex items-center gap-2 font-medium text-slate-900">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selbstauskunftAktiv}
                  onChange={(e) => handleToggleEinstellung("selbstauskunft_aktiv", e.target.checked)}
                />
                <span>{selbstauskunftAktiv ? "An" : "Aus (Standard)"}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-slate-50 p-3">
              <div>
                <div className="font-semibold text-slate-900">Planungshinweis Probezeit</div>
                <div className="text-slate-600">
                  Zeigt sachliche Hinweise bei Aufgabenplanung in der Probezeit (Standard: aus; erst nach D1/D2).
                </div>
              </div>
              <label className="inline-flex items-center gap-2 font-medium text-slate-900">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={probezeitHinweis}
                  onChange={(e) => handleToggleEinstellung("probezeit_hinweis", e.target.checked)}
                />
                <span>{probezeitHinweis ? "An" : "Aus (Standard)"}</span>
              </label>
            </div>
          </div>
          {einstMsg && (
            <p role="status" className="mt-2 rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              {einstMsg}
            </p>
          )}
        </div>
      )}

      {showSchulleitungCards && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 md:col-span-2 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Benutzerkonten (Schulleitung & Sekretariat)</h2>
            <p className="mt-1 text-xs text-slate-600">
              Die öffentliche Selbstregistrierung ist gesperrt. Weitere Konten für Sekretariat (nur Schutzklasse 1:
              Nachweise & SVWS-Berichtigungsliste) oder Schulleitung werden ausschließlich hier angelegt.
            </p>
          </div>

          <ul className="divide-y divide-slate-100 rounded border border-slate-200 text-xs">
            {konten.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div>
                  <strong className="text-slate-900">{k.name}</strong>{" "}
                  <span className="font-mono text-slate-600">({k.email})</span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      k.role === "sekretariat"
                        ? "bg-blue-100 text-blue-900"
                        : "bg-slate-200 text-slate-800"
                    }`}
                  >
                    {k.role === "sekretariat" ? "Sekretariat" : "Schulleitung"}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    2FA: {k.twoFactorEnabled ? "aktiv" : "offen"}
                  </span>
                  {k.id !== currentUserId && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setResetUserId(resetUserId === k.id ? null : k.id);
                          setResetPassword("");
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Passwort zurücksetzen
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDeleteKonto(k)}
                        className="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-800 hover:bg-red-50"
                      >
                        Entfernen
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {resetUserId && (
            <form onSubmit={handleResetPasswort} className="flex flex-wrap items-end gap-2 rounded border border-blue-200 bg-blue-50/50 p-3 text-xs">
              <label className="flex-1 min-w-52">
                <span className="font-medium text-slate-700">Neues Passwort (ab 10 Zeichen, Buchstabe + Zahl/Zeichen)</span>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
              </label>
              <button type="submit" disabled={busy} className="rounded bg-blue-800 px-3 py-1.5 font-semibold text-white">
                Speichern
              </button>
              <button type="button" onClick={() => setResetUserId(null)} className="rounded border border-slate-300 bg-white px-3 py-1.5">
                Abbrechen
              </button>
            </form>
          )}

          <form onSubmit={handleCreateKonto} className="grid gap-2.5 rounded border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4">
            <label className="block">
              <span className="font-medium text-slate-700">Name *</span>
              <input
                required
                value={neuName}
                onChange={(e) => setNeuName(e.target.value)}
                placeholder="z. B. Sekretariat Muster-Schule"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">E-Mail *</span>
              <input
                type="email"
                required
                value={neuEmail}
                onChange={(e) => setNeuEmail(e.target.value)}
                placeholder="sekretariat@schule.nrw.de"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Startpasswort (ab 10 Zeichen) *</span>
              <input
                type="password"
                required
                minLength={10}
                value={neuPassword}
                onChange={(e) => setNeuPassword(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              />
            </label>
            <label className="block">
              <span className="font-medium text-slate-700">Rolle *</span>
              <select
                value={neuRole}
                onChange={(e) => setNeuRole(e.target.value as "sekretariat" | "schulleitung")}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
              >
                <option value="sekretariat">Sekretariat (nur Kl. 1)</option>
                <option value="schulleitung">Schulleitung</option>
              </select>
            </label>
            <div className="sm:col-span-4 flex items-center gap-3">
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {busy ? "Legt an…" : "Benutzerkonto anlegen"}
              </button>
              {kontoMsg && <span role="status" className="text-emerald-800">{kontoMsg}</span>}
              {kontoErr && <span role="alert" className="text-red-800">{kontoErr}</span>}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
