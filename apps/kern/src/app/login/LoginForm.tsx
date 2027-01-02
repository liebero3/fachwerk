"use client";

import { useState, type InputHTMLAttributes } from "react";
import { useRouter } from "next/navigation";
import { Fehlermeldung } from "@/components/ui";
import { Knopf } from "@/components/ui-formular";
import { KEINE_VERBINDUNG } from "@/lib/api-client";
import { anmeldeFehler, authClient } from "@/lib/auth-client";
import { useFormular } from "@/lib/formular";

const EINGABE = "mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm";

function LoginFeld({ label, className = EINGABE, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <div>
      <label htmlFor={rest.id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input {...rest} className={className} />
    </div>
  );
}

export function LoginForm({ erststart }: { erststart: boolean }) {
  const router = useRouter();
  const { werte, feld } = useFormular({ name: "Schulleitung", email: "", password: "", totp: "" });
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Führt den anstehenden Anmeldeschritt aus und liefert die Zielseite; bei offenem 2FA-Code `null`. */
  async function anmeldeschritt(): Promise<string | null> {
    if (needsTotp) {
      const res = await authClient.twoFactor.verifyTotp({ code: werte.totp.trim() });
      if (res.error) throw new Error(anmeldeFehler(res.error, "Der Code konnte nicht geprüft werden."));
      return "/";
    }
    const email = werte.email.trim();
    if (erststart) {
      const res = await authClient.signUp.email({ name: werte.name.trim(), email, password: werte.password });
      if (res.error) throw new Error(anmeldeFehler(res.error, "Konto konnte nicht angelegt werden."));
      return "/system?setup2fa=1";
    }
    const res = await authClient.signIn.email({ email, password: werte.password });
    if (res.error) throw new Error(anmeldeFehler(res.error, "Anmeldung fehlgeschlagen."));
    return (res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect ? null : "/";
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const ziel = await anmeldeschritt();
      if (!ziel) {
        setNeedsTotp(true);
        return;
      }
      router.push(ziel);
      router.refresh();
    } catch (err) {
      // Ohne Verbindung wirft `fetch` einen TypeError mit englischem Text
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : KEINE_VERBINDUNG);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-5 space-y-4">
      {!needsTotp ? (
        <>
          {erststart && <LoginFeld label="Anzeigename" id="name" type="text" required {...feld("name")} />}
          <LoginFeld
            label="E-Mail / Kennung"
            id="email"
            type="email"
            required
            autoComplete="username"
            {...feld("email")}
            placeholder="leitung@schule.local"
          />
          <LoginFeld
            label="Passwort (mind. 10 Zeichen)"
            id="password"
            type="password"
            required
            minLength={10}
            autoComplete={erststart ? "new-password" : "current-password"}
            {...feld("password")}
          />
        </>
      ) : (
        <LoginFeld
          label="Zweiter Faktor (6-stelliger Code aus der Authenticator-App)"
          id="totp"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          required
          {...feld("totp")}
          placeholder="123456"
          className={`${EINGABE} font-mono tracking-widest`}
        />
      )}

      <Fehlermeldung text={error} className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" />

      <Knopf
        type="submit"
        disabled={busy}
        className="w-full rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {busy ? "Bitte warten…" : needsTotp ? "Code prüfen" : erststart ? "Konto anlegen" : "Anmelden"}
      </Knopf>
    </form>
  );
}
