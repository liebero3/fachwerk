"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export function LoginForm({ erststart }: { erststart: boolean }) {
  const router = useRouter();
  const [name, setName] = useState("Schulleitung");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (needsTotp) {
        const res = await authClient.twoFactor.verifyTotp({ code: totpCode.trim() });
        if (res.error) {
          setError(res.error.message || "Ungültiger 2FA-Code.");
          return;
        }
        router.push("/");
        router.refresh();
        return;
      }

      if (erststart) {
        const res = await authClient.signUp.email({ name: name.trim(), email: email.trim(), password });
        if (res.error) {
          setError(res.error.message || "Konto konnte nicht angelegt werden.");
          return;
        }
        router.push("/system?setup2fa=1");
        router.refresh();
        return;
      }

      const res = await authClient.signIn.email({ email: email.trim(), password });
      if (res.error) {
        setError(res.error.message || "Anmeldung fehlgeschlagen.");
        return;
      }
      if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
        setNeedsTotp(true);
        return;
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unbekannter Fehler.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="mt-5 space-y-4">
      {!needsTotp ? (
        <>
          {erststart && (
            <div>
              <label htmlFor="name" className="block text-sm font-medium text-slate-700">
                Anzeigename
              </label>
              <input
                id="name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          )}
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-700">
              E-Mail / Kennung
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="leitung@schule.local"
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-700">
              Passwort (mind. 10 Zeichen)
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={10}
              autoComplete={erststart ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </>
      ) : (
        <div>
          <label htmlFor="totp" className="block text-sm font-medium text-slate-700">
            Zweiter Faktor (6-stelliger TOTP-Code)
          </label>
          <input
            id="totp"
            type="text"
            inputMode="numeric"
            required
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
            placeholder="123456"
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2 text-sm font-mono tracking-widest"
          />
        </div>
      )}

      {error && (
        <div role="alert" className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="w-full rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {busy ? "Bitte warten…" : needsTotp ? "Code prüfen" : erststart ? "Konto anlegen" : "Anmelden"}
      </button>
    </form>
  );
}
