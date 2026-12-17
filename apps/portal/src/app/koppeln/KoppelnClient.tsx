"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function KoppelnClient({ anzeigename }: { anzeigename: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/koppeln", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Kopplung fehlgeschlagen.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setErr("Netzwerkfehler bei der Kopplung.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-4">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wide text-blue-800">Erstkopplung</div>
        <h1 className="mt-1 text-xl font-semibold text-slate-900">Einmal-Kopplungscode eingeben</h1>
        <p className="mt-1 text-xs text-slate-600">
          Sie sind als <strong>{anzeigename}</strong> angemeldet. Um Ihr Schul-Konto einmalig und sicher mit Ihrem
          Personenblatt zu verknüpfen, geben Sie bitte den Einmal-Code der Schulleitung ein (z. B.{" "}
          <code>FW-XXXX-XXXX-XXXX</code>).
        </p>
      </div>
      {err && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
          {err}
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-3">
        <input
          type="text"
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="FW-XXXX-XXXX-XXXX"
          className="w-full rounded border border-slate-300 px-3 py-2 font-mono text-base uppercase tracking-wider"
        />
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
