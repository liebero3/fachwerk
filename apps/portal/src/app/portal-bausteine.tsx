"use client";

import { useState } from "react";
import type { DemoPerson } from "@/lib/portal-store";

export interface Statusmeldung {
  type: "ok" | "err";
  text: string;
}

export function Meldung({ msg }: { msg: Statusmeldung | null }) {
  if (!msg) return null;
  const farbe =
    msg.type === "err"
      ? "border-red-300 bg-red-50 text-red-900"
      : "border-emerald-300 bg-emerald-50 text-emerald-900";
  return (
    <div
      role={msg.type === "err" ? "alert" : "status"}
      className={`break-words rounded-lg border px-4 py-3 text-sm ${farbe}`}
    >
      {msg.text}
    </div>
  );
}

/** Busy- und Meldungszustand einer Seite; `starte` zeigt an, was die Aktion als Meldung zurückgibt. */
export function useAktion() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Statusmeldung | null>(null);
  async function starte(aktion: () => Promise<Statusmeldung | null>) {
    setBusy(true);
    setMsg(null);
    try {
      const ergebnis = await aktion();
      if (ergebnis) setMsg(ergebnis);
      return ergebnis?.type !== "err";
    } finally {
      setBusy(false);
    }
  }
  return { busy, msg, starte };
}

/** Sendet JSON an eine Portal-API; `data` liegt nur bei Erfolg vor, sonst steht der Fehlertext in `fehler`. */
export async function sendeJson<T>(
  url: string,
  body: unknown,
  opts: { fallback: string; netzfehler?: string; headers?: Record<string, string> },
): Promise<{ data: T; fehler: null } | { data: null; fehler: Statusmeldung }> {
  let text = opts.netzfehler ?? "Netzwerkfehler.";
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...opts.headers },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as T & { ok?: boolean; error?: string; message?: string };
    if (res.ok && data.ok !== false) return { data, fehler: null };
    text = data.error || data.message || opts.fallback;
  } catch {
    // Netzfehler oder keine JSON-Antwort
  }
  return { data: null, fehler: { type: "err", text } };
}

export { formatiereDatumDe } from "@fachwerk/portal-paket/client";

export const vollerName = (p: { name: string; vorname: string }) => (p.vorname ? `${p.name}, ${p.vorname}` : p.name);

export function PersonenOptionen({ personen }: { personen: DemoPerson[] }) {
  return personen.map((p) => (
    <option key={p.person_id} value={p.person_id}>
      {p.kuerzel} – {vollerName(p)}
    </option>
  ));
}
