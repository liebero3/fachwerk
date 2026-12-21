"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours, hasSqliteMagicBytes, type ImportPaketV1 } from "@fachwerk/schema/client";
import type { PrueflisteErgebnis, RueckkontrolleBericht } from "@fachwerk/fach";
import { Fehlermeldung, Tabelle } from "@/components/ui";
import { sendeJson } from "@/lib/api-client";

type ImportModus = "aktualisieren" | "planung_zu_gueltig" | "rueckkontrolle";

/** Antwort der Vorprüfung; `paket` ist das zugehörige hochgeladene Importpaket. */
interface Vorschau {
  paket: ImportPaketV1;
  pruefliste: PrueflisteErgebnis;
  rueckkontrolle: RueckkontrolleBericht | null;
  planungsPlaene: Array<{ plan_id: string; halbjahr: string; bezeichnung: string }>;
}

const STATUS_TEXT: Record<string, string> = {
  abweichende_lehrkraft: "Lehrkraft ≠",
  abweichende_stunden: "Stunden ≠",
  fehlt_im_svws: "Fehlt im SVWS",
  neu_im_svws: "Neu im SVWS",
};

function Prueflistenspalte({
  titel,
  hinweis,
  punkte,
  leer = "Keine Einträge.",
  rahmen,
  titelfarbe,
  farbe = titelfarbe,
  flaeche,
}: {
  titel: string;
  hinweis: string;
  punkte: { text: string }[];
  leer?: string;
  rahmen: string;
  titelfarbe: string;
  farbe?: string;
  flaeche: string;
}) {
  return (
    <div className={`rounded border ${rahmen} p-3`}>
      <h3 className={`text-sm font-semibold ${titelfarbe}`}>
        {titel} ({punkte.length})
      </h3>
      <p className="text-xs text-slate-500">{hinweis}</p>
      <ul className={`mt-2 max-h-56 space-y-1 overflow-y-auto text-xs ${farbe}`}>
        {punkte.slice(0, 30).map((w, i) => (
          <li key={i} className={`rounded ${flaeche} px-2 py-1`}>
            {w.text}
          </li>
        ))}
        {punkte.length === 0 && <li className="text-slate-400">{leer}</li>}
      </ul>
    </div>
  );
}

export function ImportWizard({ uebungsmodusAktiv }: { uebungsmodusAktiv: boolean }) {
  const router = useRouter();
  const [vorschau, setVorschau] = useState<Vorschau | null>(null);
  const [modus, setModus] = useState<ImportModus>("aktualisieren");
  const [uvPlanId, setUvPlanId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmMuster, setConfirmMuster] = useState(false);
  const [bestaetigteAbweichungen, setBestaetigteAbweichungen] = useState<Set<string>>(new Set());

  const { paket, pruefliste, rueckkontrolle, planungsPlaene = [] } = vorschau ?? {};
  const abweichungenRk = rueckkontrolle?.eintraege.filter((e) => e.status !== "ok") ?? [];
  const unbestaetigt = abweichungenRk.filter((e) => !bestaetigteAbweichungen.has(e.schluessel)).length;

  /** Sendet an die Import-API; liefert die Antwort oder nach einer Fehlermeldung `null`. */
  async function sende<T>(ziel: "preview" | "commit", body: object, fallback: string): Promise<T | null> {
    setError(null);
    setBusy(true);
    const r = await sendeJson<T>(`/api/import/${ziel}`, body, { fallback });
    setBusy(false);
    if (r.ok) return r.data;
    setError(r.error);
    return null;
  }

  async function runPreview(candidate: ImportPaketV1, targetUvPlanId?: string) {
    setInfo(null);
    const daten = await sende<Omit<Vorschau, "paket">>(
      "preview",
      { paket: candidate, ...(targetUvPlanId ? { uv_plan_id: targetUvPlanId } : {}) },
      "Prüfliste konnte nicht erstellt werden.",
    );
    if (!daten) return;
    setVorschau({ ...daten, paket: candidate });
    setBestaetigteAbweichungen(new Set());
    if (targetUvPlanId) {
      setUvPlanId(targetUvPlanId);
    } else if (daten.rueckkontrolle) {
      setUvPlanId(daten.rueckkontrolle.uv_plan_id);
      setModus("rueckkontrolle");
    } else if (!uvPlanId) {
      setUvPlanId(daten.planungsPlaene[0]?.plan_id ?? "");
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
    if (modus === "planung_zu_gueltig" && unbestaetigt > 0) {
      setError(
        `Bitte prüfen und bestätigen Sie zuerst alle ${abweichungenRk.length} offenen Abweichungen im Rückkontroll-Abgleich.`,
      );
      return;
    }
    await uebernehmen(
      {
        paket,
        modus,
        uv_plan_id: uvPlanId || paket.abschnitt.halbjahr,
        uebungsdaten: false,
        ...(modus === "planung_zu_gueltig" ? { bestaetige_abweichungen: [...bestaetigteAbweichungen] } : {}),
      },
      "Übernahme fehlgeschlagen.",
    );
  }

  async function handleLoadMusterschule() {
    if (!confirmMuster) {
      setError("Bitte bestätigen Sie zunächst, dass bestehende Fachdaten ersetzt werden dürfen.");
      return;
    }
    setInfo(null);
    await uebernehmen(
      { mode: "musterschule", confirm: "BESTAND_ERSETZEN" },
      "Musterschule konnte nicht geladen werden.",
    );
  }

  async function uebernehmen(body: object, fallback: string) {
    const daten = await sende<{ planId: string }>("commit", body, fallback);
    if (!daten) return;
    router.push(`/kollegium?plan=${encodeURIComponent(daten.planId)}`);
    router.refresh();
  }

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

      <Fehlermeldung
        text={error}
        className="rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900"
      />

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
                  (modus === "planung_zu_gueltig" && unbestaetigt > 0)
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
              {(
                [
                  [
                    "aktualisieren",
                    "(a) Laufenden Stand aktualisieren",
                    `Übernimmt den SVWS-Stand für ${paket.abschnitt.halbjahr} nach Vorab-Backup.`,
                  ],
                  [
                    "planung_zu_gueltig",
                    "(b) Übergang Planung → gültig",
                    "Sichert UV-Fassung, löscht temporäre Klärungsnotizen und übernimmt das SVWS-Ist.",
                  ],
                  [
                    "rueckkontrolle",
                    "(c) Rein lesende Rückkontrolle",
                    "Prüft das SVWS-Paket Zeile für Zeile gegen den UV-Plan (keine Änderung in der DB).",
                  ],
                ] as const
              ).map(([id, titel, beschreibung]) => (
                <label
                  key={id}
                  className="flex items-start gap-2 rounded border border-slate-200 bg-white p-2.5 cursor-pointer"
                >
                  <input
                    type="radio"
                    name="import-modus"
                    checked={modus === id}
                    onChange={() => setModus(id)}
                    disabled={id !== "aktualisieren" && planungsPlaene.length === 0}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="block text-slate-900">{titel}</strong>
                    {beschreibung}
                  </span>
                </label>
              ))}
            </div>
            {planungsPlaene.length > 0 && modus !== "aktualisieren" && (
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
                    if (nextId) void runPreview(paket, nextId);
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
                        {abweichungenRk.length - unbestaetigt}/{abweichungenRk.length} bestätigt).
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setBestaetigteAbweichungen(
                            new Set(unbestaetigt === 0 ? [] : abweichungenRk.map((e) => e.schluessel)),
                          )
                        }
                        className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        {unbestaetigt === 0
                          ? "Auswahl aufheben"
                          : "Alle Abweichungen geprüft & bestätigen"}
                      </button>
                    </div>
                  )}
                  <div className="max-h-72 overflow-y-auto rounded border border-slate-200 bg-white">
                    <Tabelle
                      zelle="px-2.5 py-1.5"
                      kopf={[
                        ...(modus === "planung_zu_gueltig" ? ["OK"] : []),
                        ...["Status", "Bereich", "Klasse / Kurs", "Fach", "UV-Plan", "SVWS-Ist", "Hinweis"],
                      ]}
                    >
                        {abweichungenRk.map((e, i) => (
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
                              {STATUS_TEXT[e.status]}
                            </td>
                            <td className="px-2.5 py-1.5 text-slate-600">{e.bereich}</td>
                            <td className="px-2.5 py-1.5 font-medium text-slate-900">{e.bezeichnung}</td>
                            <td className="px-2.5 py-1.5 font-mono">{e.fach_kuerzel}</td>
                            <td className="px-2.5 py-1.5 font-mono">{e.uv_lehrkraft ?? "–"}</td>
                            <td className="px-2.5 py-1.5 font-mono font-semibold">{e.svws_lehrkraft ?? "–"}</td>
                            <td className="px-2.5 py-1.5 text-slate-700">{e.detail}</td>
                          </tr>
                        ))}
                    </Tabelle>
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
            <Prueflistenspalte
              titel="1. Zur Kenntnis"
              hinweis="SVWS führt diese Daten."
              punkte={pruefliste.zur_kenntnis}
              rahmen="border-slate-200"
              titelfarbe="text-slate-900"
              farbe="text-slate-700"
              flaeche="bg-slate-50"
            />
            <Prueflistenspalte
              titel="2. Zu entscheiden"
              hinweis="Abweichungen, Epochen, Schlüsselhinweise."
              punkte={pruefliste.zu_entscheiden}
              rahmen="border-amber-200"
              titelfarbe="text-amber-950"
              flaeche="bg-amber-50"
            />
            <Prueflistenspalte
              titel="3. Im SVWS zu berichtigen"
              hinweis="Datenqualitäts-Liste für das Sekretariat."
              punkte={pruefliste.im_svws_berichtigen}
              leer="Keine Mängel."
              rahmen="border-red-200"
              titelfarbe="text-red-950"
              flaeche="bg-red-50"
            />
          </div>
        </div>
      )}
    </div>
  );
}
