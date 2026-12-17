"use client";

import { useState } from "react";

interface FingerabdruckPaar {
  sign: string;
  sign_kurz: string;
  enc: string;
  enc_kurz: string;
}

export function AdminExchangeClient({
  portalPublicKeys,
  portalFingerabdruecke,
  kernFingerabdruecke,
  hatKernKeys: initialHatKernKeys,
  letzteHinNr,
  letzteRueckNr,
  quarantaeneAnzahl: initialQuarantaene,
  stand,
}: {
  portalPublicKeys: { sign_pub_jwk: Record<string, unknown>; enc_pub_jwk: Record<string, unknown> };
  portalFingerabdruecke: FingerabdruckPaar;
  kernFingerabdruecke: FingerabdruckPaar | null;
  hatKernKeys: boolean;
  letzteHinNr: number;
  letzteRueckNr: number;
  quarantaeneAnzahl: number;
  stand: string | null;
}) {
  const [syncToken, setSyncToken] = useState("");
  const [kernKeysText, setKernKeysText] = useState("");
  const [hatKernKeys, setHatKernKeys] = useState(initialHatKernKeys);
  const [quarantaeneAnzahl, setQuarantaeneAnzahl] = useState(initialQuarantaene);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const portalKeysJson = JSON.stringify(portalPublicKeys, null, 2);

  function authHeaders(): Record<string, string> {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (syncToken.trim()) h.Authorization = `Bearer ${syncToken.trim()}`;
    return h;
  }

  async function handleSaveKernKeys() {
    setBusy(true);
    setMsg(null);
    try {
      const parsed = JSON.parse(kernKeysText) as unknown;
      const res = await fetch("/api/admin/keys", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(parsed),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setMsg({ type: "err", text: json.error || "Speichern fehlgeschlagen." });
        return;
      }
      setHatKernKeys(true);
      setMsg({ type: "ok", text: "Öffentliche Kern-Schlüssel gespeichert." });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Ungültiges JSON." });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadHin(file: File | null) {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const res = await fetch("/api/sync/hin", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ umschlag: parsed }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        paket_nr?: number;
        personen_anzahl?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setMsg({ type: "err", text: json.error || "Hin-Paket abgelehnt." });
        return;
      }
      setMsg({
        type: "ok",
        text: `Hin-Paket Nr. ${json.paket_nr} verifiziert und übernommen (${json.personen_anzahl} Personen).`,
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Datei konnte nicht gelesen werden." });
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadRueck() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/sync/rueck", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        leer?: boolean;
        paket_nr?: number;
        offene_mutationen?: number;
        quarantaene_anzahl?: number;
        weitere_offen?: boolean;
        verbleibende_mutationen?: number;
        umschlag?: unknown;
        error?: string;
      };
      if (typeof json.quarantaene_anzahl === "number") {
        setQuarantaeneAnzahl(json.quarantaene_anzahl);
      }
      if (!res.ok || !json.ok) {
        setMsg({ type: "err", text: json.error || "Rück-Paket konnte nicht erzeugt werden." });
        return;
      }
      if (json.leer) {
        setMsg({
          type: "ok",
          text:
            (json.quarantaene_anzahl ?? 0) > 0
              ? `Keine übertragbaren Änderungen vorhanden (${json.quarantaene_anzahl} defekte Einträge in Quarantäne).`
              : "Keine neuen Änderungen zum Export vorhanden.",
        });
        return;
      }
      const blob = new Blob([JSON.stringify(json.umschlag, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `fachwerk-rueck-paket-nr${json.paket_nr}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const extraHinweise: string[] = [];
      if (json.weitere_offen) {
        extraHinweise.push(`weitere ${json.verbleibende_mutationen ?? "?"} Änderungen folgen nach Quittung im nächsten Paket`);
      }
      if ((json.quarantaene_anzahl ?? 0) > 0) {
        extraHinweise.push(`${json.quarantaene_anzahl} defekte Einträge in Quarantäne`);
      }
      setMsg({
        type: "ok",
        text: `Verschlüsseltes Rück-Paket Nr. ${json.paket_nr} (${json.offene_mutationen} Änderungen) heruntergeladen${
          extraHinweise.length > 0 ? ` · ${extraHinweise.join(" · ")}` : ""
        }.`,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap justify-between gap-2">
        <div>
          Kern-Schlüssel: <strong>{hatKernKeys ? "Hinterlegt" : "Fehlen"}</strong> · Stand:{" "}
          <strong className="font-mono">{stand ?? "–"}</strong>
        </div>
        <div className="font-mono">
          Hin #{letzteHinNr} · Rück #{letzteRueckNr}
          {quarantaeneAnzahl > 0 && (
            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-amber-950 font-semibold">
              Quarantäne: {quarantaeneAnzahl}
            </span>
          )}
        </div>
      </div>

      {msg && (
        <div
          role={msg.type === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-3 text-sm ${
            msg.type === "err"
              ? "border-red-300 bg-red-50 text-red-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
        <label className="block font-semibold text-slate-900">Sync-Token (Bearer)</label>
        <input
          type="password"
          value={syncToken}
          onChange={(e) => setSyncToken(e.target.value)}
          placeholder="FACHWERK_PORTAL_SYNC_TOKEN eingeben"
          className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
        />
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Öffentliche Schlüssel dieses Portals (für den Kern)</h2>
        <div className="rounded border border-blue-200 bg-blue-50/50 p-2.5 space-y-1 text-[11px]">
          <div className="font-semibold text-blue-950">SHA-256 Fingerabdrücke zum Abgleich im Kern (Out-of-Band):</div>
          <div className="font-mono">
            Signatur (Ed25519): <strong>{portalFingerabdruecke.sign_kurz}</strong>
            <div className="break-all text-[10px] text-slate-600">{portalFingerabdruecke.sign}</div>
          </div>
          <div className="font-mono">
            Verschlüsselung (P-256): <strong>{portalFingerabdruecke.enc_kurz}</strong>
            <div className="break-all text-[10px] text-slate-600">{portalFingerabdruecke.enc}</div>
          </div>
        </div>
        <textarea
          readOnly
          rows={8}
          value={portalKeysJson}
          className="w-full rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px]"
        />
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Öffentliche Schlüssel des Kerns hinterlegen</h2>
        {kernFingerabdruecke ? (
          <div className="rounded border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-1 text-[11px] text-emerald-950">
            <div className="font-semibold">
              Gepinnte Kern-Schlüssel aktiv (ein Überschreiben über die API ist gesperrt; Schlüsselrotation erfolgt
              ausschließlich über <code>FACHWERK_PORTAL_KERN_*_PUB_JWK</code> + Neustart):
            </div>
            <div className="font-mono">
              Signatur: <strong>{kernFingerabdruecke.sign_kurz}</strong> · Verschlüsselung:{" "}
              <strong>{kernFingerabdruecke.enc_kurz}</strong>
            </div>
          </div>
        ) : (
          <>
            <textarea
              rows={6}
              value={kernKeysText}
              onChange={(e) => setKernKeysText(e.target.value)}
              placeholder='{"sign_pub_jwk": {...}, "enc_pub_jwk": {...}}'
              className="w-full rounded border border-slate-300 p-2 font-mono text-[11px]"
            />
            <button
              type="button"
              disabled={busy || !kernKeysText.trim()}
              onClick={handleSaveKernKeys}
              className="rounded bg-slate-900 px-3.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Kern-Schlüssel speichern (Erstkopplung)
            </button>
          </>
        )}
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center gap-3">
        <label className="cursor-pointer rounded bg-blue-800 px-3.5 py-2 font-semibold text-white hover:bg-blue-900">
          Hin-Paket (.json) einspielen…
          <input
            type="file"
            accept=".json,application/json"
            disabled={busy || !hatKernKeys}
            onChange={(e) => {
              void handleUploadHin(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
            className="sr-only"
          />
        </label>
        <button
          type="button"
          disabled={busy || !hatKernKeys}
          onClick={handleDownloadRueck}
          className="rounded border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          Rück-Paket (.json) herunterladen
        </button>
      </div>
    </div>
  );
}
