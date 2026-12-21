"use client";

import { useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { UvFassungAenderung, UvWorkspaceDaten } from "@fachwerk/fach";
import { Fehlermeldung, Tabelle } from "@/components/ui";
import { useUvAktion } from "./uv-bausteine";

const fassungsVorschlag = (nummer: number) => `Fassung ${nummer} (${new Date().toISOString().slice(0, 10)})`;

export function Schritt6AbschlussExport({
  ws,
  varianteId,
  kannSchreiben,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  varianteId: string | null;
  kannSchreiben: boolean;
  onMutateDone: (msg: string) => void;
}) {
  const [fassungName, setFassungName] = useState(fassungsVorschlag(ws.fassungen.length + 1));
  const [selectedFassungId, setSelectedFassungId] = useState<string>(ws.fassungen[0]?.fassung_id ?? "");
  const [diffResult, setDiffResult] = useState<{
    fassung_bezeichnung: string;
    aenderungen: UvFassungAenderung[];
  } | null>(null);
  const { busy, err, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);

  const darfSchreibenHaupt = kannSchreiben && !ws.ist_variante;
  const planQs = new URLSearchParams({ plan: ws.plan.plan_id });
  if (varianteId) planQs.set("variante", varianteId);

  async function toggleFachAbschluss(fachId: string, aktuellEntschieden: boolean) {
    await sendeUv(
      "fachschaftsstatus_setzen",
      { fach_id: fachId, status: aktuellEntschieden ? "eingelesen" : "entschieden" },
      {
        fehler: "Statusänderung fehlgeschlagen.",
        erfolg: aktuellEntschieden
          ? "Fach wieder zum Bearbeiten geöffnet."
          : "Fach als „entschieden“ festgeschrieben (gesperrt).",
      },
    );
  }

  async function handleCreateFassung(e: React.FormEvent) {
    e.preventDefault();
    const daten = await sendeUv<{ fassung_id?: string; backup_datei?: string | null }>(
      "fassung_erstellen",
      { bezeichnung: fassungName },
      {
        fehler: "UV-Fassung konnte nicht gespeichert werden.",
        erfolg: (d) => `UV-Fassung gespeichert${d.backup_datei ? ` (Vorab-Backup: ${d.backup_datei})` : ""}.`,
      },
    );
    if (!daten) return;
    if (daten.fassung_id) setSelectedFassungId(daten.fassung_id);
    setFassungName(fassungsVorschlag(ws.fassungen.length + 2));
  }

  async function handleLoadDiff(fId: string) {
    setSelectedFassungId(fId);
    if (!fId) {
      setDiffResult(null);
      return;
    }
    const daten = await sendeUv<{ diff: NonNullable<typeof diffResult> }>(
      "fassung_diff",
      { fassung_id: fId, variante_id: varianteId },
      { fehler: "Änderungsliste konnte nicht berechnet werden." },
    );
    if (daten) setDiffResult(daten.diff);
  }

  const deltaQs = new URLSearchParams(planQs);
  if (selectedFassungId) deltaQs.set("seit_fassung", selectedFassungId);

  return (
    <div className="space-y-5">
      <Fehlermeldung text={err} />

      {/* 1. Schrittweise je Fach festschreiben & Rückmeldeblätter */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            1. Schrittweise je Fach festschreiben & Rückmeldeblätter
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Festgeschriebene Fächer sind gegen versehentliche Änderungen gesperrt („wieder öffnen“ bleibt jederzeit
            möglich). Das Rückmeldeblatt listet Vorschlag, Entscheidung und freiwillige Kurzbegründungen.
          </p>
        </div>

        <div className="overflow-x-auto">
          <Tabelle
            zelle="px-2.5 py-2"
            kopf={[
              "Fach",
              ["Ist / Soll", "text-right"],
              ["Unbesetzt", "text-right"],
              ["Konflikte", "text-right"],
              "Status",
              ["Aktionen", "text-right"],
            ]}
          >
              {ws.faecher.map((f) => {
                const entschieden = f.status === "entschieden";
                return (
                  <tr key={f.fach_id}>
                    <td className="px-2.5 py-2 font-medium text-slate-900">
                      <span className="font-mono font-semibold mr-1.5">{f.kuerzel}</span>
                      {f.bezeichnung}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      {formatHours(f.ist_ch)} / {formatHours(f.soll_ch)} Std.
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      <span className={f.unbesetzt_anzahl > 0 ? "font-semibold text-red-800" : "text-slate-500"}>
                        {f.unbesetzt_anzahl}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      <span className={f.konflikte_anzahl > 0 ? "font-semibold text-amber-900" : "text-slate-500"}>
                        {f.konflikte_anzahl}
                      </span>
                    </td>
                    <td className="px-2.5 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                          entschieden
                            ? "bg-emerald-100 text-emerald-900"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {entschieden ? "🔒 Entschieden" : f.status}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={`/uv/druck?typ=rueckmeldung&plan=${encodeURIComponent(ws.plan.plan_id)}&fach=${encodeURIComponent(f.fach_id)}`}
                          target="_blank"
                          className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Rückmeldeblatt
                        </Link>
                        {darfSchreibenHaupt && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => toggleFachAbschluss(f.fach_id, entschieden)}
                            className={`rounded px-2.5 py-1 font-medium ${
                              entschieden
                                ? "border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
                                : "bg-emerald-700 text-white hover:bg-emerald-800"
                            }`}
                          >
                            {entschieden ? "Wieder öffnen" : "Abschließen"}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
          </Tabelle>
        </div>
      </div>

      {/* 2. Benannte UV-Fassungen & Änderungsliste */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Benannte UV-Fassungen & Änderungsliste ({ws.fassungen.length})
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              Eine UV-Fassung hält den aktuellen Stand (inkl. automatischem <code>VACUUM INTO</code>-Vorab-Backup)
              fest. Spätere Nachbesserungen aus Stundenplan-Rückkopplung oder Ausfällen erscheinen automatisch als
              Änderungsliste seit der letzten Fassung.
            </p>
          </div>
          {darfSchreibenHaupt && (
            <form onSubmit={handleCreateFassung} className="flex flex-wrap items-center gap-2 text-xs">
              <input
                type="text"
                required
                minLength={2}
                value={fassungName}
                onChange={(e) => setFassungName(e.target.value)}
                placeholder="z. B. Fassung 1 vom 20.06."
                className="w-56 rounded border border-slate-300 px-2.5 py-1.5"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                UV-Fassung festhalten
              </button>
            </form>
          )}
        </div>

        {ws.fassungen.length > 0 && (
          <div className="space-y-3 border-t border-slate-100 pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <label htmlFor="fassung-diff-select" className="font-medium text-slate-700">
                Vergleiche aktuellen Stand mit Fassung:
              </label>
              <select
                id="fassung-diff-select"
                value={selectedFassungId}
                onChange={(e) => void handleLoadDiff(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1"
              >
                <option value="">— Fassung wählen —</option>
                {ws.fassungen.map((vf) => (
                  <option key={vf.fassung_id} value={vf.fassung_id}>
                    {vf.bezeichnung} ({vf.erstellt_am.slice(0, 16).replace("T", " ")})
                  </option>
                ))}
              </select>
              {selectedFassungId && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLoadDiff(selectedFassungId)}
                  className="rounded border border-slate-300 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Änderungsliste berechnen
                </button>
              )}
            </div>

            {diffResult && (
              <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="font-semibold text-slate-900">
                  Änderungen seit „{diffResult.fassung_bezeichnung}“ ({diffResult.aenderungen.length})
                </div>
                {diffResult.aenderungen.length === 0 ? (
                  <p className="text-emerald-800">Keine Abweichungen gegenüber dieser Fassung.</p>
                ) : (
                  <ul className="divide-y divide-slate-200 bg-white rounded border border-slate-200">
                    {diffResult.aenderungen.map((a, i) => (
                      <li key={`${a.lerngruppe_id}-${i}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                        <div>
                          <span className="font-mono font-semibold text-slate-900">{a.fach_kuerzel}</span>{" "}
                          <strong>{a.bezeichnung}</strong> (Jg. {a.jahrgang}): {a.detail}
                        </div>
                        <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-900">
                          {a.typ}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 3. Druckausgaben & Weg 1 Übergabeliste (SVWS) + Rückkontroll-Import */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">3. Druckausgaben für Schule & Kollegium</h2>
          <p className="text-xs text-slate-600">
            Sofort nutzbar ohne separates Portal (Schutzklasse 1, ohne Geburtsdaten, mit Entwurf-/Übungsdaten-Hinweis).
          </p>
          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                ["einsatzmitteilung", "Einsatzmitteilungen (alle Lehrkräfte)"],
                ["klassenuebersicht", "Übersicht je Klasse"],
              ] as const
            ).map(([typ, text]) => (
              <Link
                key={typ}
                href={`/uv/druck?typ=${typ}&${planQs.toString()}`}
                target="_blank"
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
              >
                {text}
              </Link>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">
            4. Weg 1: Übergabeliste für SVWS / SchILD & Rückkontrolle
          </h2>
          <p className="text-xs text-slate-700">
            Strukturiert in exakter SVWS-Pflegereihenfolge (1. Klassenleitungen · 2. Kurse · 3. Klassenverband für
            Gruppenprozess · 4. Änderungsliste). Danach über den <strong>Rückkontroll-Import</strong> abnehmen.
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <a
              href={`/api/uv/export?${planQs.toString()}&format=xlsx`}
              className="rounded bg-emerald-800 px-3 py-1.5 font-semibold text-white hover:bg-emerald-900"
            >
              Übergabeliste komplett (.xlsx)
            </a>
            <a
              href={`/api/uv/export?${planQs.toString()}&format=csv`}
              className="rounded border border-emerald-400 bg-white px-3 py-1.5 font-medium text-emerald-950 hover:bg-emerald-50"
            >
              Übergabeliste (.csv)
            </a>
            {selectedFassungId && (
              <a
                href={`/api/uv/export?${deltaQs.toString()}&format=xlsx`}
                className="rounded border border-blue-300 bg-blue-50 px-3 py-1.5 font-medium text-blue-950 hover:bg-blue-100"
              >
                Nur Delta seit Fassung (.xlsx)
              </a>
            )}
            <Link
              href="/import"
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
            >
              Zum Rückkontroll-Import →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
