"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours, hasSqliteMagicBytes, type ImportPaketV1 } from "@fachwerk/schema/client";
import type { PrueflisteErgebnis } from "@fachwerk/fach";

export function ImportWizard() {
  const router = useRouter();
  const [paket, setPaket] = useState<ImportPaketV1 | null>(null);
  const [pruefliste, setPruefliste] = useState<PrueflisteErgebnis | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function runPreview(candidate: ImportPaketV1) {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(candidate),
      });
      const json = (await res.json()) as { pruefliste?: PrueflisteErgebnis; error?: string };
      if (!res.ok || !json.pruefliste) {
        setError(json.error || "Prüfliste konnte nicht erstellt werden.");
        return;
      }
      setPaket(candidate);
      setPruefliste(json.pruefliste);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler bei der Vorprüfung.");
    } finally {
      setBusy(false);
    }
  }

  async function handleJsonUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setInfo(null);

    // Clientseitige Magic-Bytes-Prüfung VOR jedem Upload!
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (hasSqliteMagicBytes(head)) {
      setError(
        "Abgewiesen im Browser: Dies ist eine rohe SQLite-Datei (SQLite format 3). Bitte wandeln Sie sie zuerst mit dem lokalen Extraktor (CLI oder unten lokal im Browser per SQLite-WASM) in ein schmales Importpaket um.",
      );
      e.target.value = "";
      return;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ImportPaketV1;
      await runPreview(parsed);
    } catch {
      setError("Datei konnte nicht als JSON-Importpaket gelesen werden.");
    } finally {
      e.target.value = "";
    }
  }

  async function handleBrowserWasmExtract(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setInfo("Extrahiere lokal im Browser (SQLite-WASM – die Rohdatei verlässt diesen Rechner nicht)…");
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { extrahiereAusBytesWasm } = await import("@fachwerk/svws/browser");
      const generated = await extrahiereAusBytesWasm(bytes, {
        locateWasmFile: () => "/sql-wasm.wasm",
      });
      setInfo(
        `Lokal im Browser extrahiert: ${generated.schule.bezeichnung} (${generated.abschnitt.halbjahr}, ${generated.personen.length} Personen, ${generated.lerngruppen.length} Lerngruppen).`,
      );
      await runPreview(generated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lokale WASM-Extraktion fehlgeschlagen.");
      setInfo(null);
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function handleCommit() {
    if (!paket) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paket, uebungsdaten: true }),
      });
      const json = (await res.json()) as { ok?: boolean; planId?: string; error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error || "Übernahme fehlgeschlagen.");
        return;
      }
      router.push(`/kollegium?plan=${encodeURIComponent(json.planId || "")}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler bei der Übernahme.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLoadMusterschule() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "musterschule" }),
      });
      const json = (await res.json()) as { ok?: boolean; planId?: string; error?: string };
      if (!res.ok || !json.ok) {
        setError(json.error || "Musterschule konnte nicht geladen werden.");
        return;
      }
      router.push(`/kollegium?plan=${encodeURIComponent(json.planId || "2026/27-1")}`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fehler beim Laden der Musterschule.");
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadPaket() {
    if (!paket) return;
    const blob = new Blob([JSON.stringify(paket, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fachwerk-import-${paket.abschnitt.halbjahr.replace("/", "-")}.v1.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">1. Importpaket hochladen</h2>
          <p className="mt-1 text-xs text-slate-600">
            Für Pakete aus der CLI (<code>fachwerk-extraktor extract</code>). Rohe <code>.sqlite</code>-Dateien
            werden schon im Browser abgewiesen.
          </p>
          <label className="mt-4 block">
            <span className="sr-only">Importpaket JSON wählen</span>
            <input
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={handleJsonUpload}
              className="block w-full text-xs text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-slate-800"
            />
          </label>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">2. Lokal im Browser extrahieren</h2>
          <p className="mt-1 text-xs text-slate-600">
            SQLite-WASM direkt im Browser-Arbeitsspeicher (ohne Installation auf Citrix/Windows). Die
            SVWS-Sicherung (<code>.sqlite</code> / <code>.zip</code>) wird niemals hochgeladen.
          </p>
          <label className="mt-4 block">
            <span className="sr-only">SVWS-Sicherung lokal im Browser extrahieren</span>
            <input
              type="file"
              accept=".sqlite,.sqlite3,.zip"
              disabled={busy}
              onChange={handleBrowserWasmExtract}
              className="block w-full text-xs text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-blue-700 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-blue-600"
            />
          </label>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">3. Musterschule (Übungsdaten)</h2>
          <p className="mt-1 text-xs text-slate-600">
            Lädt den vollständigen synthetischen Testdatensatz („Muster-Gymnasium Weststadt“, 78 Lehrkräfte,
            20 Fächer, 489 Lerngruppen).
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={handleLoadMusterschule}
            className="mt-4 w-full rounded border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 disabled:opacity-50"
          >
            {busy ? "Lädt…" : "Musterschule laden"}
          </button>
        </div>
      </div>

      {info && (
        <div role="status" className="rounded border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          {info}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error}
        </div>
      )}

      {pruefliste && paket && (
        <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Prüfliste vor Übernahme: {pruefliste.zusammenfassung.schule} ({pruefliste.zusammenfassung.halbjahr})
              </h2>
              <p className="text-xs text-slate-600">
                {pruefliste.zusammenfassung.personen_neu} neue / {pruefliste.zusammenfassung.personen_bestehend}{" "}
                bestehende Personen · {pruefliste.zusammenfassung.faecher} Fächer ·{" "}
                {pruefliste.zusammenfassung.lerngruppen} Lerngruppen · SHA-256{" "}
                <code>{paket.paket_sha256.slice(0, 12)}…</code>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadPaket}
                className="rounded border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Importpaket sichern (.json)
              </button>
              <button
                type="button"
                disabled={busy || !pruefliste.summenprobe.ok}
                onClick={handleCommit}
                className="rounded bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Vorab-Backup & übernehmen
              </button>
            </div>
          </div>

          <div
            className={`rounded border px-4 py-3 text-sm ${
              pruefliste.summenprobe.ok
                ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                : "border-red-300 bg-red-50 text-red-950"
            }`}
          >
            <strong>
              Summenprobe vor Übernahme: {pruefliste.summenprobe.ok ? "✓ Bestanden" : "✕ Abweichung gefunden"}
            </strong>{" "}
            – Unterricht: {formatHours(pruefliste.summenprobe.berechnet_unterricht_ch)} Std. (Quelle:{" "}
            {formatHours(pruefliste.summenprobe.paket_unterricht_ch)} Std.) · Anrechnung (ohne 945):{" "}
            {formatHours(pruefliste.summenprobe.berechnet_anrechnung_ch)} Std.
            {pruefliste.summenprobe.abweichungen.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs">
                {pruefliste.summenprobe.abweichungen.map((a, idx) => (
                  <li key={idx}>{a}</li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <div className="rounded border border-slate-200 p-3">
              <h3 className="text-sm font-semibold text-slate-900">
                1. Zur Kenntnis ({pruefliste.zur_kenntnis.length})
              </h3>
              <p className="text-xs text-slate-500">SVWS führt diese Daten.</p>
              <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-xs text-slate-700">
                {pruefliste.zur_kenntnis.slice(0, 30).map((w, i) => (
                  <li key={i} className="rounded bg-slate-50 px-2 py-1">
                    {w.text}
                  </li>
                ))}
                {pruefliste.zur_kenntnis.length === 0 && <li className="text-slate-400">Keine Einträge.</li>}
              </ul>
            </div>

            <div className="rounded border border-amber-200 p-3">
              <h3 className="text-sm font-semibold text-amber-950">
                2. Zu entscheiden ({pruefliste.zu_entscheiden.length})
              </h3>
              <p className="text-xs text-slate-500">Abweichungen, Epochen, Schlüsselhinweise.</p>
              <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-xs text-amber-950">
                {pruefliste.zu_entscheiden.slice(0, 30).map((w, i) => (
                  <li key={i} className="rounded bg-amber-50 px-2 py-1">
                    {w.text}
                  </li>
                ))}
                {pruefliste.zu_entscheiden.length === 0 && <li className="text-slate-400">Keine Einträge.</li>}
              </ul>
            </div>

            <div className="rounded border border-red-200 p-3">
              <h3 className="text-sm font-semibold text-red-950">
                3. Im SVWS zu berichtigen ({pruefliste.im_svws_berichtigen.length})
              </h3>
              <p className="text-xs text-slate-500">Datenqualitäts-Liste für das Sekretariat.</p>
              <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-xs text-red-950">
                {pruefliste.im_svws_berichtigen.slice(0, 30).map((w, i) => (
                  <li key={i} className="rounded bg-red-50 px-2 py-1">
                    {w.text}
                  </li>
                ))}
                {pruefliste.im_svws_berichtigen.length === 0 && <li className="text-slate-400">Keine Mängel.</li>}
              </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
