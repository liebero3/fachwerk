"use client";

import { useState } from "react";
import { formatiereDatumDe, Meldung, sendeJson, useAktion } from "../portal-bausteine";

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
  const { busy, msg, starte } = useAktion();

  const portalKeysJson = JSON.stringify(portalPublicKeys, null, 2);

  const sendeMitToken = <T,>(url: string, body: unknown, fallback: string) =>
    sendeJson<T>(url, body, {
      fallback,
      headers: syncToken.trim() ? { Authorization: `Bearer ${syncToken.trim()}` } : {},
    });

  /** Liest eine JSON-Eingabe; der Text des Lesefehlers wird wie eine Servermeldung angezeigt. */
  async function liesJson(quelle: () => string | Promise<string>, fallback: string) {
    try {
      return { wert: JSON.parse(await quelle()) as unknown, fehler: null };
    } catch (err) {
      return { fehler: { type: "err" as const, text: err instanceof Error ? err.message : fallback } };
    }
  }

  async function handleSaveKernKeys() {
    await starte(async () => {
      const eingabe = await liesJson(() => kernKeysText, "Ungültiges JSON.");
      if (eingabe.fehler) return eingabe.fehler;
      const { fehler } = await sendeMitToken("/api/admin/keys", eingabe.wert, "Speichern fehlgeschlagen.");
      if (fehler) return fehler;
      setHatKernKeys(true);
      return { type: "ok", text: "Öffentliche Kern-Schlüssel gespeichert." };
    });
  }

  async function handleUploadHin(file: File | null) {
    if (!file) return;
    await starte(async () => {
      const eingabe = await liesJson(() => file.text(), "Datei konnte nicht gelesen werden.");
      if (eingabe.fehler) return eingabe.fehler;
      const { data, fehler } = await sendeMitToken<{ paket_nr: number; personen_anzahl: number }>(
        "/api/sync/hin",
        { umschlag: eingabe.wert },
        "Hin-Paket abgelehnt.",
      );
      if (fehler) return fehler;
      return {
        type: "ok",
        text: `Hin-Paket Nr. ${data.paket_nr} verifiziert und übernommen (${data.personen_anzahl} Personen).`,
      };
    });
  }

  async function handleDownloadRueck() {
    await starte(async () => {
      const { data, fehler } = await sendeMitToken<{
        leer: boolean;
        paket_nr?: number;
        offene_mutationen: number;
        quarantaene_anzahl: number;
        weitere_offen: boolean;
        verbleibende_mutationen: number;
        umschlag?: unknown;
      }>("/api/sync/rueck", {}, "Rück-Paket konnte nicht erzeugt werden.");
      if (fehler) return fehler;
      const quarantaene = data.quarantaene_anzahl;
      setQuarantaeneAnzahl(quarantaene);
      if (data.leer) {
        return {
          type: "ok",
          text:
            quarantaene > 0
              ? `Keine übertragbaren Änderungen vorhanden (${quarantaene} defekte Einträge in Quarantäne).`
              : "Keine neuen Änderungen zum Export vorhanden.",
        };
      }
      const blob = new Blob([JSON.stringify(data.umschlag, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `fachwerk-rueck-paket-nr${data.paket_nr}.json`;
      a.click();
      URL.revokeObjectURL(url);
      const hinweise = [
        `Verschlüsseltes Rück-Paket Nr. ${data.paket_nr} (${data.offene_mutationen} Änderungen) heruntergeladen`,
      ];
      if (data.weitere_offen) {
        hinweise.push(`weitere ${data.verbleibende_mutationen} Änderungen folgen nach Quittung im nächsten Paket`);
      }
      if (quarantaene > 0) hinweise.push(`${quarantaene} defekte Einträge in Quarantäne`);
      return { type: "ok", text: `${hinweise.join(" · ")}.` };
    });
  }

  return (
    <div className="space-y-5 text-xs">
      <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap justify-between gap-2">
        <div>
          Kern-Schlüssel: <strong>{hatKernKeys ? "Hinterlegt" : "Fehlen"}</strong> · Stand:{" "}
          <strong className="font-mono">{formatiereDatumDe(stand)}</strong>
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

      <Meldung msg={msg} />

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
        <label htmlFor="portal-sync-token" className="block font-semibold text-slate-900">
          Sync-Token (Bearer)
        </label>
        <input
          id="portal-sync-token"
          type="password"
          value={syncToken}
          onChange={(e) => setSyncToken(e.target.value)}
          placeholder="FACHWERK_PORTAL_SYNC_TOKEN eingeben"
          className="w-full min-w-0 rounded border border-slate-300 px-2.5 py-1.5 font-mono"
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
          aria-label="Öffentliche Schlüssel dieses Portals im JSON-Format"
          rows={8}
          value={portalKeysJson}
          className="w-full min-w-0 rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px]"
        />
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Öffentliche Schlüssel des Kerns hinterlegen</h2>
        {kernFingerabdruecke ? (
          <div className="break-words rounded border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-1 text-[11px] text-emerald-950">
            <div className="font-semibold">
              Gepinnte Kern-Schlüssel aktiv (ein Überschreiben über die API ist gesperrt; Schlüsselrotation erfolgt
              ausschließlich über <code className="break-all">FACHWERK_PORTAL_KERN_*_PUB_JWK</code> + Neustart):
            </div>
            <div className="font-mono">
              Signatur: <strong>{kernFingerabdruecke.sign_kurz}</strong> · Verschlüsselung:{" "}
              <strong>{kernFingerabdruecke.enc_kurz}</strong>
            </div>
          </div>
        ) : (
          <>
            <textarea
              aria-label="Öffentliche Schlüssel des Kerns im JSON-Format"
              rows={6}
              value={kernKeysText}
              onChange={(e) => setKernKeysText(e.target.value)}
              placeholder='{"sign_pub_jwk": {...}, "enc_pub_jwk": {...}}'
              className="w-full min-w-0 rounded border border-slate-300 p-2 font-mono text-[11px]"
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
        <label
          aria-disabled={busy || !hatKernKeys}
          className={`rounded bg-blue-800 px-3.5 py-2 font-semibold text-white focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-800 ${
            busy || !hatKernKeys ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-blue-900"
          }`}
        >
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
