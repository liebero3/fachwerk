"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Meldung, sendeJson, useAktion } from "../portal-bausteine";

export function KoppelnClient({ anzeigename }: { anzeigename: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const { busy, msg, starte } = useAktion();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await starte(async () => {
      const { fehler } = await sendeJson("/api/koppeln", { code }, {
        fallback: "Kopplung fehlgeschlagen.",
        netzfehler: "Netzwerkfehler bei der Kopplung.",
      });
      if (fehler) return fehler;
      router.push("/");
      router.refresh();
      return { type: "ok", text: "Konto erfolgreich verknüpft – Weiterleitung zum Personenblatt…" };
    });
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wide text-blue-800">Erstkopplung</div>
        <h1 className="mt-1 text-xl font-semibold text-slate-900">Einmal-Kopplungscode eingeben</h1>
        <p className="mt-1 break-words text-xs text-slate-600">
          Sie sind als <strong>{anzeigename}</strong> angemeldet. Um Ihr Schul-Konto einmalig und sicher mit Ihrem
          Personenblatt zu verknüpfen, geben Sie bitte den Einmal-Code der Schulleitung ein (z. B.{" "}
          <code className="break-all">FW-XXXX-XXXX-XXXX</code>).
        </p>
      </div>
      <Meldung msg={msg} />
      <form onSubmit={handleSubmit} className="space-y-3">
        <label htmlFor="kopplungscode" className="block space-y-1 text-xs">
          <span className="font-medium text-slate-700">Einmal-Kopplungscode</span>
          <input
            id="kopplungscode"
            type="text"
            required
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && code) {
                e.preventDefault();
                setCode("");
              }
            }}
            placeholder="FW-XXXX-XXXX-XXXX"
            className="w-full min-w-0 rounded border border-slate-300 px-3 py-2 font-mono text-base uppercase tracking-wider"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {busy ? "Prüfe…" : "Konto jetzt verknüpfen"}
        </button>
      </form>
    </div>
  );
}
