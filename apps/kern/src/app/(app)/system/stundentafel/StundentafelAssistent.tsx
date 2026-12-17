"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours, toCentihours } from "@fachwerk/schema/client";
import type {
  StundentafelBedarfsVorschauZeile,
  StundentafelVorschlagZeile,
} from "@fachwerk/fach";

interface EditableRow extends StundentafelVorschlagZeile {
  stundenText: string;
  uebernehmen: boolean;
}

export function StundentafelAssistent({
  planId,
  planArt,
  gueltigAbDefault,
  vorschlaege,
  bedarfsVorschau,
}: {
  planId: string;
  planArt: string;
  gueltigAbDefault: string;
  vorschlaege: StundentafelVorschlagZeile[];
  bedarfsVorschau: StundentafelBedarfsVorschauZeile[];
}) {
  const router = useRouter();
  const istPlanung = planArt === "Planung";
  const [gueltigAb, setGueltigAb] = useState(gueltigAbDefault);
  // P0-2: Bedarfs-Aktualisierung standardmäßig AUS; auf gültig/abgeschlossen gesperrt!
  const [bedarfAktualisieren, setBedarfAktualisieren] = useState(false);
  const [nurUneinheitlich, setNurUneinheitlich] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [rows, setRows] = useState<EditableRow[]>(() =>
    vorschlaege.map((v) => ({
      ...v,
      stundenText: String(v.vorgeschlagen_ch / 100).replace(".", ","),
      uebernehmen: true,
    })),
  );

  const visibleRows = nurUneinheitlich ? rows.filter((r) => r.uneinheitlich) : rows;
  const uneinheitlichCount = rows.filter((r) => r.uneinheitlich).length;

  function updateRow(aufgabeId: string, jahrgang: string, patch: Partial<EditableRow>) {
    setRows((prev) =>
      prev.map((r) => (r.aufgabe_id === aufgabeId && r.jahrgang === jahrgang ? { ...r, ...patch } : r)),
    );
  }

  async function handleSave() {
    setError(null);
    setSuccess(null);
    const ausgewaehlt = rows.filter((r) => r.uebernehmen);
    if (ausgewaehlt.length === 0) {
      setError("Bitte wählen Sie mindestens eine Zeile aus.");
      return;
    }

    const eintraege: Array<{
      aufgabe_id: string;
      jahrgang: string;
      wochenstunden_ch: number;
      halbjahre: "beide" | "nur das erste" | "nur das zweite";
    }> = [];

    for (const r of ausgewaehlt) {
      const num = Number.parseFloat(r.stundenText.replace(",", "."));
      if (!Number.isFinite(num) || num < 0 || num > 20) {
        setError(`Ungültige Stundenzahl bei ${r.fach_bezeichnung} Jg. ${r.jahrgang}: „${r.stundenText}“`);
        return;
      }
      eintraege.push({
        aufgabe_id: r.aufgabe_id,
        jahrgang: r.jahrgang,
        wochenstunden_ch: toCentihours(num),
        halbjahre: r.halbjahre,
      });
    }

    setSaving(true);
    try {
      const res = await fetch("/api/stundentafel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          plan_id: planId,
          gueltig_ab: gueltigAb,
          bedarf_aktualisieren: istPlanung && bedarfAktualisieren,
          eintraege,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        gespeichert?: number;
        bedarfe_aktualisiert?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Speichern fehlgeschlagen.");
        return;
      }
      setSuccess(
        `${data.gespeichert} Stundentafel-Einträge gespeichert` +
          (data.bedarfe_aktualisiert
            ? ` und ${data.bedarfe_aktualisiert} veränderte Sek-I-Fachbedarfe (inkl. Partner-HJ) neu berechnet.`
            : " (bestehende Sollbedarfe blieben unverändert)."),
      );
      router.refresh();
    } catch {
      setError("Netzwerkfehler beim Speichern.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-600">Gültig ab:</span>
            <input
              type="date"
              value={gueltigAb}
              onChange={(e) => setGueltigAb(e.target.value)}
              className="rounded border border-slate-300 px-2 py-1 text-xs font-mono"
            />
          </label>

          {istPlanung ? (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={bedarfAktualisieren}
                onChange={(e) => setBedarfAktualisieren(e.target.checked)}
                className="rounded border-slate-300"
              />
              Veränderte Sek-I-Sollbedarfe im Jahrespaar {planId} nachrechnen (inkl. WP/Förder-Anteil)
            </label>
          ) : (
            <span className="text-xs text-slate-500">
              Planstand ist „{planArt}“: Nur die Stundentafel wird gespeichert, bestehende Sollbedarfe bleiben
              geschützt.
            </span>
          )}

          {uneinheitlichCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-amber-900">
              <input
                type="checkbox"
                checked={nurUneinheitlich}
                onChange={(e) => setNurUneinheitlich(e.target.checked)}
                className="rounded border-amber-400"
              />
              Nur uneinheitliche Jahrgänge ({uneinheitlichCount})
            </label>
          )}
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleSave}
          className="rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {saving ? "Speichere…" : `Stundentafel übernehmen (${rows.filter((r) => r.uebernehmen).length})`}
        </button>
      </div>

      {/* Vorher/Nachher-Vorschau bei aktiver Bedarfs-Aktualisierung im Planungsstand (P0-2) */}
      {istPlanung && bedarfAktualisieren && bedarfsVorschau.length > 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-blue-900">
            Vorschau Bedarfs-Neuberechnung (Basis- & Partner-Halbjahr, unveränderte Zeilen bleiben unangetastet)
          </h2>
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-blue-200 text-left text-xs bg-white rounded border border-blue-200">
              <thead className="bg-blue-50 text-blue-950">
                <tr>
                  <th className="px-2.5 py-1.5">Halbjahr</th>
                  <th className="px-2.5 py-1.5">Fach</th>
                  <th className="px-2.5 py-1.5 text-right">Soll vorher</th>
                  <th className="px-2.5 py-1.5 text-right">Stundentafel</th>
                  <th className="px-2.5 py-1.5 text-right">WP / Förder</th>
                  <th className="px-2.5 py-1.5 text-right">Soll nachher</th>
                  <th className="px-2.5 py-1.5 text-right">Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {bedarfsVorschau.map((b) => (
                  <tr key={`${b.plan_id}-${b.aufgabe_id}`} className={b.delta_ch !== 0 ? "bg-amber-50/50" : ""}>
                    <td className="px-2.5 py-1.5 font-mono">{b.halbjahr}</td>
                    <td className="px-2.5 py-1.5 font-medium text-slate-900">
                      {b.fach_kuerzel} {b.fach_bezeichnung}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(b.soll_vorher_ch)}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(b.stundentafel_anteil_ch)}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(b.rest_anteil_ch)}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono font-semibold">{formatHours(b.soll_nachher_ch)}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">
                      <span className={b.delta_ch !== 0 ? "font-semibold text-amber-900" : "text-slate-400"}>
                        {formatHours(b.delta_ch, true)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          {error}
        </div>
      )}
      {success && (
        <div role="status" className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          {success}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Übernehmen</th>
              <th className="px-3 py-2.5">Fach</th>
              <th className="px-3 py-2.5">Jg.</th>
              <th className="px-3 py-2.5">Wochenstunden</th>
              <th className="px-3 py-2.5">Halbjahre</th>
              <th className="px-3 py-2.5">Ist-Stichprobe</th>
              <th className="px-3 py-2.5">Bisher in Stundentafel</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibleRows.map((r) => (
              <tr
                key={`${r.aufgabe_id}-${r.jahrgang}`}
                className={r.uneinheitlich ? "bg-amber-50/40 hover:bg-amber-50" : "hover:bg-slate-50"}
              >
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`${r.fach_bezeichnung} Jahrgang ${r.jahrgang} übernehmen`}
                    checked={r.uebernehmen}
                    onChange={(e) => updateRow(r.aufgabe_id, r.jahrgang, { uebernehmen: e.target.checked })}
                  />
                </td>
                <td className="px-3 py-2 font-medium text-slate-900">
                  <span className="mr-2 font-mono text-xs text-slate-500">{r.fach_kuerzel}</span>
                  {r.fach_bezeichnung}
                </td>
                <td className="px-3 py-2 font-mono text-xs font-semibold text-slate-800">{r.jahrgang}</td>
                <td className="px-3 py-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    value={r.stundenText}
                    onChange={(e) => updateRow(r.aufgabe_id, r.jahrgang, { stundenText: e.target.value })}
                    className="w-20 rounded border border-slate-300 px-2 py-1 font-mono text-xs text-slate-900"
                  />
                </td>
                <td className="px-3 py-2">
                  <select
                    value={r.halbjahre}
                    onChange={(e) =>
                      updateRow(r.aufgabe_id, r.jahrgang, {
                        halbjahre: e.target.value as EditableRow["halbjahre"],
                      })
                    }
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                  >
                    <option value="beide">beide</option>
                    <option value="nur das erste">nur das erste</option>
                    <option value="nur das zweite">nur das zweite</option>
                  </select>
                </td>
                <td className="px-3 py-2 text-xs text-slate-600">
                  {r.stichprobe_klassen} Klassen
                  {r.uneinheitlich && (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-950">
                      abweichend: {r.beobachtete_werte_ch.map((v) => formatHours(v)).join(" / ")} Std.
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 font-mono text-xs text-slate-600">
                  {r.bestehend_ch !== null
                    ? `${formatHours(r.bestehend_ch)} Std. (${r.bestehend_halbjahre})`
                    : "noch leer"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
