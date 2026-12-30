"use client";

import { useState } from "react";
import type { Statusmeldung } from "@/components/ui";
import { AuswahlFeld, FARBE, KleineMeldung, Knopf, TextFeld } from "@/components/ui-formular";
import { formatiereZeitpunktDe } from "@/lib/anzeige";
import { KEINE_VERBINDUNG, sendeJson } from "@/lib/api-client";
import { anmeldeFehler, authClient } from "@/lib/auth-client";
import { useAktion, useFormular } from "@/lib/formular";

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

/** Schalter der Schuleinstellungen mit Erläuterung und Meldung nach dem Umschalten. */
const EINSTELLUNGEN = [
  {
    feld: "gvp_anrechnung_kollegium",
    titel: "Anrechnungsstunden im Kollegiums-GVP standardmäßig anzeigen",
    text:
      "Steuert die Voreinstellung der Ausgabe „Zuständigkeiten (Kollegium)“ (Standard: aus; vor dem " +
      "Einschalten mit dem Lehrerrat abstimmen).",
    an: "Kollegiums-GVP: Anrechnungsstunden freigegeben (optional einblendbar).",
    aus: "Kollegiums-GVP: Anrechnungsstunden verbindlich ausgeblendet (Standard).",
  },
  {
    feld: "selbstauskunft_aktiv",
    titel: "Freiwillige Selbstauskunft & Wünsche im Lehrkräfte-Portal",
    text:
      "Schaltet Wünsche und selbst gemeldete Kenntnisse im Lehrkräfte-Portal sowie die lesende Anzeige im " +
      "Kern frei (Standard: aus; im Echtbetrieb erst nach der Mitbestimmung einschalten).",
    an: "Freiwillige Selbstauskunft aktiviert – wird beim nächsten Portal-Abgleich freigeschaltet.",
    aus: "Freiwillige Selbstauskunft ausgeschaltet – Wünsche bleiben in Kern und Portal ausgeblendet.",
  },
  {
    feld: "probezeit_hinweis",
    titel: "Planungshinweis Probezeit",
    text: "Zeigt sachliche Hinweise bei Aufgabenplanung in der Probezeit (Standard: aus; erst nach Klärung von Datenschutz und Mitbestimmung).",
    an: "Planungshinweis Probezeit aktiviert.",
    aus: "Planungshinweis Probezeit ausgeschaltet (Standard).",
  },
] as const;

type Einstellungen = Record<(typeof EINSTELLUNGEN)[number]["feld"], boolean>;

const NEUES_KONTO = { name: "", email: "", password: "", role: "sekretariat" };
const KONTO_FELD = "mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5";
const rollenName = (role: string) => (role === "sekretariat" ? "Sekretariat" : "Schulleitung");

const MELDUNG = "mt-3 rounded border px-3 py-2 text-xs";

export function SystemPanel({
  initialBackups,
  twoFactorEnabled: initialTwoFactor,
  backupsDisabled = false,
  showSchulleitungCards = true,
  initialEinstellungen,
  initialKonten = [],
  currentUserId = "",
}: {
  initialBackups: BackupItem[];
  twoFactorEnabled: boolean;
  backupsDisabled?: boolean;
  showSchulleitungCards?: boolean;
  initialEinstellungen: Einstellungen;
  initialKonten?: BenutzerKontoItem[];
  currentUserId?: string;
}) {
  const [backups, setBackups] = useState<BackupItem[]>(initialBackups);
  const [einstellungen, setEinstellungen] = useState(initialEinstellungen);
  const [konten, setKonten] = useState<BenutzerKontoItem[]>(initialKonten);
  const neu = useFormular(NEUES_KONTO);
  const [resetUserId, setResetUserId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const sicherung = useAktion();
  const schalter = useAktion();
  const konto = useAktion();
  const busy = sicherung.busy || schalter.busy || konto.busy;

  const [twoFactorEnabled, setTwoFactorEnabled] = useState(initialTwoFactor);
  const [password, setPassword] = useState("");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [verifyCode, setVerifyCode] = useState("");
  const [totpMsg, setTotpMsg] = useState<Statusmeldung | null>(null);

  function handleCreateBackup() {
    return sicherung.sende<{ name: string; sizeBytes?: number }>("/api/backup", undefined, {
      fallback: "Sicherung fehlgeschlagen.",
      erfolg: ({ name, sizeBytes = 0 }) =>
        `Sicherungspunkt „${name}“ erstellt (${Math.round(sizeBytes / 1024)} KiB, geprüft).`,
      danach: async () => {
        const r = await sendeJson<{ backups?: BackupItem[] }>("/api/backup", undefined, {
          method: "GET",
          fallback: "Sicherungsliste konnte nicht aktualisiert werden.",
        });
        if (!r.ok) throw new Error(r.error);
        if (r.data.backups) setBackups(r.data.backups);
      },
    });
  }

  async function handleStartTotp(e: React.FormEvent) {
    e.preventDefault();
    setTotpMsg(null);
    try {
      const res = await authClient.twoFactor.enable({ password });
      if (res.error) {
        setTotpMsg({ type: "err", text: anmeldeFehler(res.error, "Die Einrichtung konnte nicht gestartet werden.") });
        return;
      }
      if (res.data && "totpURI" in res.data) {
        setTotpUri(res.data.totpURI ?? null);
        setBackupCodes(res.data.backupCodes ?? []);
      }
      setPassword("");
    } catch {
      setTotpMsg({ type: "err", text: KEINE_VERBINDUNG });
    }
  }

  async function handleVerifyTotp(e: React.FormEvent) {
    e.preventDefault();
    setTotpMsg(null);
    try {
      const res = await authClient.twoFactor.verifyTotp({ code: verifyCode.trim() });
      if (res.error) {
        setTotpMsg({ type: "err", text: anmeldeFehler(res.error, "Der Code konnte nicht geprüft werden.") });
        return;
      }
      setTwoFactorEnabled(true);
      setTotpUri(null);
      setVerifyCode("");
      setTotpMsg({ type: "ok", text: "Die Zwei-Faktor-Anmeldung ist jetzt aktiv." });
    } catch {
      setTotpMsg({ type: "err", text: KEINE_VERBINDUNG });
    }
  }

  function handleToggleEinstellung({ feld, an, aus }: (typeof EINSTELLUNGEN)[number], next: boolean) {
    return schalter.sende("/api/einstellungen", { [feld]: next }, {
      fallback: "Einstellung konnte nicht gespeichert werden.",
      erfolg: next ? an : aus,
      danach: () => setEinstellungen((alt) => ({ ...alt, [feld]: next })),
    });
  }

  function handleCreateKonto(e: React.FormEvent) {
    e.preventDefault();
    return konto.sende<{ konto: BenutzerKontoItem }>("/api/benutzer", neu.werte, {
      fallback: "Konto konnte nicht angelegt werden.",
      erfolg: (json) => `Benutzerkonto „${json.konto.email}“ (${rollenName(json.konto.role)}) angelegt.`,
      danach: (json) => {
        setKonten((prev) => [...prev, json.konto]);
        neu.setze(NEUES_KONTO);
      },
    });
  }

  async function handleResetPasswort(e: React.FormEvent) {
    e.preventDefault();
    if (!resetUserId) return;
    await konto.sende("/api/benutzer", { userId: resetUserId, newPassword: resetPassword }, {
      method: "PATCH",
      fallback: "Passwort konnte nicht zurückgesetzt werden.",
      erfolg: "Passwort zurückgesetzt und laufende Sitzungen des Kontos abgemeldet.",
      danach: () => {
        setResetUserId(null);
        setResetPassword("");
      },
    });
  }

  function handleDeleteKonto({ id, email }: BenutzerKontoItem) {
    if (!window.confirm(`Benutzerkonto „${email}“ entfernen?`)) return;
    return konto.sende("/api/benutzer", { userId: id }, {
      method: "DELETE",
      fallback: "Benutzerkonto konnte nicht entfernt werden.",
      erfolg: `Benutzerkonto „${email}“ entfernt.`,
      danach: () => setKonten((prev) => prev.filter((x) => x.id !== id)),
    });
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      {showSchulleitungCards && (
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Sicherungspunkte der Datenbank</h2>
            <Knopf
              art="dunkel"
              zusatz="disabled:opacity-50"
              disabled={busy || (backupsDisabled && !twoFactorEnabled)}
              onClick={handleCreateBackup}
            >
              {busy ? "Sichert…" : "Jetzt sichern"}
            </Knopf>
          </div>
          <KleineMeldung msg={sicherung.msg} mass={MELDUNG} />
          <ul className="mt-4 divide-y divide-slate-100 text-xs">
            {backups.map((b) => (
              <li key={b.name} className="flex items-center justify-between py-2">
                <span className="font-mono text-slate-800">{b.name}</span>
                <span className="text-slate-500">
                  {Math.round(b.sizeBytes / 1024)} KiB · {formatiereZeitpunktDe(b.modifiedAt, true)}
                </span>
              </li>
            ))}
            {backups.length === 0 && <li className="py-2 text-slate-400">Noch keine Sicherungspunkte angelegt.</li>}
          </ul>
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Zwei-Faktor-Anmeldung</h2>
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
            <Knopf
              type="submit"
              className="rounded bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
            >
              Einrichten
            </Knopf>
          </form>
        )}

        {totpUri && (
          <div className="mt-4 space-y-3 text-xs">
            <p className="text-slate-700">
              Tragen Sie diesen geheimen Schlüssel in Ihre Authenticator-App ein. Er wird an keinen fremden Dienst
              übertragen.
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
                aria-label="6-stelliger Code aus der Authenticator-App"
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
                className="w-40 rounded border border-slate-300 px-2.5 py-1.5 font-mono text-sm"
              />
              <Knopf
                type="submit"
                className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                Aktivierung abschließen
              </Knopf>
            </form>
          </div>
        )}

        <KleineMeldung msg={totpMsg} mass={MELDUNG} />
      </div>

      {showSchulleitungCards && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 md:col-span-2">
          <h2 className="text-base font-semibold text-slate-900">Schuleinstellungen</h2>
          <p className="mt-1 text-xs text-slate-600">
            Schalter, die den Datenschutz berühren, sind anfangs aus. Vor dem Einschalten Mitbestimmung und Datenschutz klären.
          </p>
          <div className="mt-3 space-y-2.5 text-xs">
            {EINSTELLUNGEN.map((einst) => (
              <div
                key={einst.feld}
                className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-200 bg-slate-50 p-3"
              >
                <div>
                  <div className="font-semibold text-slate-900">{einst.titel}</div>
                  <div className="text-slate-600">{einst.text}</div>
                </div>
                <label className="inline-flex items-center gap-2 font-medium text-slate-900">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={einstellungen[einst.feld]}
                    onChange={(e) => handleToggleEinstellung(einst, e.target.checked)}
                  />
                  <span>{einstellungen[einst.feld] ? "An" : "Aus (Standard)"}</span>
                </label>
              </div>
            ))}
          </div>
          <KleineMeldung msg={schalter.msg} mass={MELDUNG} />
        </div>
      )}

      {showSchulleitungCards && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 md:col-span-2 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Benutzerkonten (Schulleitung & Sekretariat)</h2>
            <p className="mt-1 text-xs text-slate-600">
              Die öffentliche Selbstregistrierung ist gesperrt. Weitere Konten für Sekretariat (nur Nachweise und
              SVWS-Berichtigungsliste) oder Schulleitung werden ausschließlich hier angelegt.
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
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${FARBE[k.role === "sekretariat" ? "blau" : "dunkelgrau"]}`}
                  >
                    {rollenName(k.role)}
                  </span>
                  <span className="text-[11px] text-slate-500">
                    2FA: {k.twoFactorEnabled ? "aktiv" : "offen"}
                  </span>
                  {k.id !== currentUserId && (
                    <>
                      <Knopf
                        mass="px-2 py-0.5 text-[11px] font-medium"
                        disabled={busy}
                        onClick={() => {
                          setResetUserId(resetUserId === k.id ? null : k.id);
                          setResetPassword("");
                        }}
                      >
                        Passwort zurücksetzen
                      </Knopf>
                      <Knopf
                        art="rot"
                        mass="px-2 py-0.5 text-[11px] font-medium"
                        disabled={busy}
                        onClick={() => handleDeleteKonto(k)}
                      >
                        Entfernen
                      </Knopf>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {resetUserId && (
            <form onSubmit={handleResetPasswort} className="flex flex-wrap items-end gap-2 rounded border border-blue-200 bg-blue-50/50 p-3 text-xs">
              <TextFeld
                label="Neues Passwort (ab 10 Zeichen, Buchstabe + Zahl/Zeichen)"
                rahmen="flex-1 min-w-52"
                type="password"
                required
                minLength={10}
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                className={KONTO_FELD}
              />
              <Knopf
                type="submit"
                disabled={busy}
                className="rounded bg-blue-800 px-3 py-1.5 font-semibold text-white"
              >
                Speichern
              </Knopf>
              <Knopf
                onClick={() => setResetUserId(null)}
                className="rounded border border-slate-300 bg-white px-3 py-1.5"
              >
                Abbrechen
              </Knopf>
            </form>
          )}

          <form onSubmit={handleCreateKonto} className="grid gap-2.5 rounded border border-slate-200 bg-slate-50 p-3 text-xs sm:grid-cols-4">
            <TextFeld
              label="Name *"
              required
              {...neu.feld("name")}
              placeholder="z. B. Sekretariat Muster-Schule"
              className={KONTO_FELD}
            />
            <TextFeld
              label="E-Mail *"
              type="email"
              required
              {...neu.feld("email")}
              placeholder="sekretariat@schule.nrw.de"
              className={KONTO_FELD}
            />
            <TextFeld
              label="Startpasswort (ab 10 Zeichen) *"
              type="password"
              required
              minLength={10}
              {...neu.feld("password")}
              className={KONTO_FELD}
            />
            <AuswahlFeld
              label="Rolle *"
              optionen={[["sekretariat", "Sekretariat"], ["schulleitung", "Schulleitung"]]}
              {...neu.feld("role")}
              className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1.5"
            />
            <div className="sm:col-span-4 flex items-center gap-3">
              <Knopf
                art="dunkel"
                mass="px-3.5 py-1.5 font-semibold"
                zusatz="disabled:opacity-50"
                type="submit"
                disabled={busy}
              >
                {busy ? "Legt an…" : "Benutzerkonto anlegen"}
              </Knopf>
              {konto.msg?.type === "ok" && <span role="status" className="text-emerald-800">{konto.msg.text}</span>}
              {konto.msg?.type === "err" && <span role="alert" className="text-red-800">{konto.msg.text}</span>}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
