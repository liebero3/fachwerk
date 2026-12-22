"use client";

import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({
  plugins: [twoFactorClient()],
});

const FEHLERTEXT: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "E-Mail oder Passwort ist falsch.",
  INVALID_PASSWORD: "Das Passwort ist falsch.",
  INVALID_CODE: "Der Code ist falsch oder abgelaufen.",
  INVALID_TWO_FACTOR_COOKIE: "Die Anmeldung ist abgelaufen. Bitte neu anmelden.",
  PASSWORD_TOO_SHORT: "Das Passwort ist zu kurz.",
  USER_ALREADY_EXISTS: "Zu dieser E-Mail gibt es schon ein Konto.",
};

/** Deutscher Text zu einem Fehler der Anmeldebibliothek; `sonst` gilt für unbekannte Ursachen. */
export function anmeldeFehler(fehler: { code?: string; status?: number; message?: string }, sonst: string) {
  const bekannt = FEHLERTEXT[fehler.code ?? ""];
  if (bekannt) return bekannt;
  if (fehler.status === 429) return "Zu viele Versuche. Bitte einen Moment warten.";
  // Eigene Ablehnungen des Servers (403) sind schon deutsch
  return (fehler.status === 403 && fehler.message) || sonst;
}
