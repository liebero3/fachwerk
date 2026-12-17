"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours, hasSqliteMagicBytes, type ImportPaketV1 } from "@fachwerk/schema/client";
import type { PrueflisteErgebnis, RueckkontrolleBericht } from "@fachwerk/fach";

type ImportModus = "aktualisieren" | "planung_zu_gueltig" | "rueckkontrolle";

export function ImportWizard({ uebungsmodusAktiv }: { uebungsmodusAktiv: boolean }) {
  const router = useRouter();
  const [paket, setPaket] = useState<ImportPaketV1 | null>(null);
  const [pruefliste, setPruefliste] = useState<PrueflisteErgebnis | null>(null);
  const [rueckkontrolle, setRueckkontrolle] = useState<RueckkontrolleBericht | null>(null);
  const [planungsPlaene, setPlanungsPlaene] = useState<
    Array<{ plan_id: string; halbjahr: string; bezeichnung: string }>
  >([]);
  const [modus, setModus] = useState<ImportModus>("aktualisieren");
  const [uvPlanId, setUvPlanId] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmMuster, setConfirmMuster] = useState(false);
  const [bestaetigteAbweichungen, setBestaetigteAbweichungen] = useState<Set<string>>(new Set());

  async function runPreview(candidate: ImportPaketV1, targetUvPlanId?: string) {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paket: candidate,
          ...(targetUvPlanId ? { uv_plan_id: targetUvPlanId } : {}),
        }),
      });
      const json = (await res.json()) as {
        pruefliste?: PrueflisteErgebnis;
        rueckkontrolle?: RueckkontrolleBericht | null;
        planungsPlaene?: Array<{ plan_id: string; halbjahr: string; bezeichnung: string }>;
        error?: string;
      };
      if (!res.ok || !json.pruefliste) {
        setError(json.error || "Prüfliste konnte nicht erstellt werden.");
        return;
      }
      setPaket(candidate);
      setPruefliste(json.pruefliste);
      setRueckkontrolle(json.rueckkontrolle ?? null);
      setBestaetigteAbweichungen(new Set());
      const plaene = json.planungsPlaene ?? [];
      setPlanungsPlaene(plaene);
      if (targetUvPlanId) {
        setUvPlanId(targetUvPlanId);
      } else if (json.rueckkontrolle) {
        setUvPlanId(json.rueckkontrolle.uv_plan_id);
        setModus("rueckkontrolle");
      } else if (plaene.length > 0 && !uvPlanId) {
        setUvPlanId(plaene[0]!.plan_id);
      }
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

    // Clientseitige Magic-Bytes-Prüfung VOR jedem Upload
    const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (hasSqliteMagicBytes(head)) {
      setError(
        "Abgewiesen im Browser: Dies ist eine rohe SQLite-Datei (SQLite format 3). Erzeugen Sie zuerst mit dem eigenständigen Extraktor (CLI oder lokale Offline-HTML-Datei) ein schmales Importpaket.",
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

  async function handleCommit() {
    if (!paket) return;
    if (modus === "rueckkontrolle") {
      await runPreview(paket, uvPlanId || undefined);
      setInfo("Rein lesender Rückkontroll-Abgleich aktualisiert – die Datenbank wurde nicht verändert.");
      return;
    }
    if (modus === "planung_zu_gueltig" && abweichungenRk.length > 0) {
      const fehlend = abweichungenRk.filter((e) => !bestaetigteAbweichungen.has(e.schluessel));
      if (fehlend.length > 0) {
        setError(
          `Bitte prüfen und bestätigen Sie zuerst alle ${abweichungenRk.length} offenen Abweichungen im Rückkontroll-Abgleich.`,
        );
        return;
      }
    }
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paket,
          modus,
          uv_plan_id: uvPlanId || paket.abschnitt.halbjahr,
          uebungsdaten: false,
          ...(modus === "planung_zu_gueltig"
            ? { bestaetige_abweichungen: [...bestaetigteAbweichungen] }
            : {}),
        }),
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
    if (!confirmMuster) {
      setError("Bitte bestätigen Sie zunächst, dass bestehende Fachdaten ersetzt werden dürfen.");
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await fetch("/api/import/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "musterschule", confirm: "BESTAND_ERSETZEN" }),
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

  const abweichungenRk = rueckkontrolle
    ? rueckkontrolle.eintraege.filter((e) => e.status !== "ok")
    : [];

  return (
    <div className="space-y-6">
      <div className={`grid gap-4 ${uebungsmodusAktiv ? "md:grid-cols-3" : "md:grid-cols-2"}`}>
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <h2 className="text-base font-semibold text-slate-900">1. Importpaket hochladen</h2>
          <p className="mt-1 text-xs text-slate-600">
            Für prüfsummengesicherte Pakete (<code className="font-mono">fachwerk-import.v1.json</code>) –
            sowohl für den regulären Import als auch für den <strong>Weg-1-Rückkontroll-Abgleich</strong> nach der
            Pflege in SchILD/SVWS. Rohe <code>.sqlite</code>-Dateien werden schon im Browser abgewiesen.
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
          <h2 className="text-base font-semibold text-slate-900">2. Paket lokal erzeugen (getrennt vom Kern)</h2>
          <p className="mt-1 text-xs text-slate-600">
            Der Fachwerk-Kern verarbeitet niemals rohe SVWS-SQLite-Dateien. Erzeugen Sie das Importpaket auf
            dem Verwaltungsrechner mit dem eigenständigen Extraktor:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-slate-700">
            <li>
              <strong>CLI:</strong>{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">fachwerk-extraktor extract &lt;sicherung&gt;</code>
            </li>
            <li>
              <strong>Offline im Browser (ohne Installation):</strong> Eigenständiges lokales Paket{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">apps/extraktor/web/index.html</code> (ohne
              Netzverbindung, <code>connect-src &apos;none&apos;</code>) öffnen und das erzeugte JSON oben
              hochladen.
            </li>
          </ul>
        </div>

        {uebungsmodusAktiv && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/40 p-5">
            <h2 className="text-base font-semibold text-slate-900">3. Musterschule (Übungsmodus)</h2>
            <p className="mt-1 text-xs text-slate-600">
              Ersetzt alle aktuellen Fachdaten durch den synthetischen Testdatensatz („Muster-Gymnasium
              Weststadt“). Vor dem Ersetzen wird automatisch eine verifizierte Sicherung angelegt.
            </p>
            <label className="mt-3 flex items-start gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={confirmMuster}
                onChange={(e) => setConfirmMuster(e.target.checked)}
                className="mt-0.5"
              />
              <span>Bestehende Fachdaten nach Vorab-Sicherung vollständig ersetzen</span>
            </label>
            <button
              type="button"
              disabled={busy || !confirmMuster}
              onClick={handleLoadMusterschule}
              className="mt-3 w-full rounded border border-amber-400 bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-200 disabled:opacity-50"
            >
              {busy ? "Lädt…" : "Vorab sichern & Musterschule laden"}
            </button>
          </div>
        )}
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
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                Prüfliste & Rückkontrolle: {pruefliste.zusammenfassung.schule} ({pruefliste.zusammenfassung.halbjahr})
              </h2>
              <p className="text-xs text-slate-600">
                {pruefliste.zusammenfassung.personen_neu} neue / {pruefliste.zusammenfassung.personen_bestehend}{" "}
                bestehende Personen · {pruefliste.zusammenfassung.faecher} Fächer ·{" "}
                {pruefliste.zusammenfassung.lerngruppen} Lerngruppen · SHA-256{" "}
                <code>{paket.paket_sha256.slice(0, 12)}…</code> (serverseitig geprüft)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={
                  busy ||
                  (modus !== "rueckkontrolle" && !pruefliste.summenprobe.ok) ||
                  (modus === "planung_zu_gueltig" &&
                    abweichungenRk.some((e) => !bestaetigteAbweichungen.has(e.schluessel)))
                }
                onClick={handleCommit}
                className={`rounded px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                  modus === "rueckkontrolle"
                    ? "bg-blue-800 hover:bg-blue-900"
                    : "bg-emerald-700 hover:bg-emerald-800"
                }`}
              >
                {modus === "rueckkontrolle"
                  ? "Rückkontrolle neu prüfen (nur lesend)"
                  : modus === "planung_zu_gueltig"
                    ? "UV-Fassung sichern & Übergang Planung → gültig"
                    : "Vorab-Backup & übernehmen"}
              </button>
            </div>
          </div>

          {/* 3 explizite Modi (UI/UX-Konzept 4.6) */}
          <fieldset className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <legend className="px-1 text-xs font-semibold text-slate-700">Import-Modus wählen</legend>
            <div className="grid gap-3 md:grid-cols-3 text-xs">
              <label className="flex items-start gap-2 rounded border border-slate-200 bg-white p-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="import-modus"
                  checked={modus === "aktualisieren"}
                  onChange={() => setModus("aktualisieren")}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-slate-900">(a) Laufenden Stand aktualisieren</strong>
                  Übernimmt den SVWS-Stand für {paket.abschnitt.halbjahr} nach Vorab-Backup.
                </span>
              </label>
              <label className="flex items-start gap-2 rounded border border-slate-200 bg-white p-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="import-modus"
                  checked={modus === "planung_zu_gueltig"}
                  onChange={() => setModus("planung_zu_gueltig")}
                  disabled={planungsPlaene.length === 0}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-slate-900">(b) Übergang Planung → gültig</strong>
                  Sichert UV-Fassung, löscht temporäre Klärungsnotizen und übernimmt das SVWS-Ist.
                </span>
              </label>
              <label className="flex items-start gap-2 rounded border border-slate-200 bg-white p-2.5 cursor-pointer">
                <input
                  type="radio"
                  name="import-modus"
                  checked={modus === "rueckkontrolle"}
                  onChange={() => setModus("rueckkontrolle")}
                  disabled={planungsPlaene.length === 0}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block text-slate-900">(c) Rein lesende Rückkontrolle</strong>
                  Prüft das SVWS-Paket Zeile für Zeile gegen den UV-Plan (keine Änderung in der DB).
                </span>
              </label>
            </div>
            {planungsPlaene.length > 0 && (modus === "rueckkontrolle" || modus === "planung_zu_gueltig") && (
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                <label htmlFor="uv-plan-select" className="font-medium text-slate-700">
                  Vergleichs-Planstand (UV):
                </label>
                <select
                  id="uv-plan-select"
                  value={uvPlanId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setUvPlanId(nextId);
                    if (paket && nextId) void runPreview(paket, nextId);
                  }}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                >
                  {planungsPlaene.map((p) => (
                    <option key={p.plan_id} value={p.plan_id}>
                      {p.halbjahr} – {p.bezeichnung}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </fieldset>

          {/* Einheitlicher Rückkontroll-Abgleich (Weg 1) */}
          {rueckkontrolle && (
            <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Weg-1-Rückkontroll-Abgleich: UV ({rueckkontrolle.uv_halbjahr}) vs. SVWS-Paket ({rueckkontrolle.paket_halbjahr})
                  </h3>
                  <p className="text-xs text-slate-600">
                    {rueckkontrolle.zaehler.ok} von {rueckkontrolle.zaehler.gesamt} Zeilen übereinstimmend ·{" "}
                    <strong className="text-red-800">
                      {rueckkontrolle.zaehler.abweichende_lehrkraft} abweichende Lehrkraft
                    </strong>{" "}
                    · {rueckkontrolle.zaehler.abweichende_stunden} abweichende Stunden ·{" "}
                    {rueckkontrolle.zaehler.fehlt_im_svws} fehlt im SVWS · {rueckkontrolle.zaehler.neu_im_svws} neu im
                    SVWS
                  </p>
                </div>
                <span
                  className={`rounded px-2.5 py-1 text-xs font-semibold ${
                    rueckkontrolle.vollstaendig_abgestimmt
                      ? "bg-emerald-100 text-emerald-900"
                      : "bg-amber-100 text-amber-950"
                  }`}
                >
                  {rueckkontrolle.vollstaendig_abgestimmt
                    ? "✓ 100 % übereinstimmend"
                    : `${abweichungenRk.length} Abweichung(en) gefunden`}
                </span>
              </div>

              {abweichungenRk.length > 0 && (
                <div className="space-y-2">
                  {modus === "planung_zu_gueltig" && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                      <span>
                        <strong>Zu entscheiden ({abweichungenRk.length}):</strong> Für den Übergang{" "}
                        <em>Planung → gültig</em> müssen offene Abweichungen geprüft und bestätigt werden (
                        {abweichungenRk.filter((e) => bestaetigteAbweichungen.has(e.schluessel)).length}/
                        {abweichungenRk.length} bestätigt).
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const alleBestaetigt = abweichungenRk.every((e) =>
                            bestaetigteAbweichungen.has(e.schluessel),
                          );
                          setBestaetigteAbweichungen(
                            alleBestaetigt ? new Set() : new Set(abweichungenRk.map((e) => e.schluessel)),
                          );
                        }}
                        className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        {abweichungenRk.every((e) => bestaetigteAbweichungen.has(e.schluessel))
                          ? "Auswahl aufheben"
                          : "Alle Abweichungen geprüft & bestätigen"}
                      </button>
                    </div>
                  )}
                  <div className="max-h-72 overflow-y-auto rounded border border-slate-200 bg-white">
                    <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          {modus === "planung_zu_gueltig" && <th className="px-2.5 py-1.5">OK</th>}
                          <th className="px-2.5 py-1.5">Status</th>
                          <th className="px-2.5 py-1.5">Bereich</th>
                          <th className="px-2.5 py-1.5">Klasse / Kurs</th>
                          <th className="px-2.5 py-1.5">Fach</th>
                          <th className="px-2.5 py-1.5">UV-Plan</th>
                          <th className="px-2.5 py-1.5">SVWS-Ist</th>
                          <th className="px-2.5 py-1.5">Hinweis</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {abweichungenRk.slice(0, 80).map((e, i) => (
                          <tr key={`${e.schluessel}-${i}`} className="bg-amber-50/40">
                            {modus === "planung_zu_gueltig" && (
                              <td className="px-2.5 py-1.5">
                                <input
                                  type="checkbox"
                                  aria-label={`Abweichung ${e.bezeichnung} bestätigen`}
                                  checked={bestaetigteAbweichungen.has(e.schluessel)}
                                  onChange={(ev) => {
                                    setBestaetigteAbweichungen((prev) => {
                                      const next = new Set(prev);
                                      if (ev.target.checked) next.add(e.schluessel);
                                      else next.delete(e.schluessel);
                                      return next;
                                    });
                                  }}
                                />
                              </td>
                            )}
                            <td className="px-2.5 py-1.5 font-semibold text-red-900">
                              {e.status === "abweichende_lehrkraft"
                                ? "Lehrkraft ≠"
                                : e.status === "abweichende_stunden"
                                  ? "Stunden ≠"
                                  : e.status === "fehlt_im_svws"
                                    ? "Fehlt im SVWS"
                                    : "Neu im SVWS"}
                            </td>
                            <td className="px-2.5 py-1.5 text-slate-600">{e.bereich}</td>
                            <td className="px-2.5 py-1.5 font-medium text-slate-900">{e.bezeichnung}</td>
                            <td className="px-2.5 py-1.5 font-mono">{e.fach_kuerzel}</td>
                            <td className="px-2.5 py-1.5 font-mono">{e.uv_lehrkraft ?? "–"}</td>
                            <td className="px-2.5 py-1.5 font-mono font-semibold">{e.svws_lehrkraft ?? "–"}</td>
                            <td className="px-2.5 py-1.5 text-slate-700">{e.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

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
