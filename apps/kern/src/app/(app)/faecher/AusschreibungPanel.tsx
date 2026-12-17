"use client";

import { useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type { AusschreibungsGrundlagenDaten } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";

export function AusschreibungPanel({
  daten,
  planId,
  varianteId,
}: {
  daten: AusschreibungsGrundlagenDaten;
  planId: string;
  varianteId?: string | null;
}) {
  const [drawerPersonId, setDrawerPersonId] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
        <strong>Grundsatz „Übersicht, keine Entscheidung“:</strong> Diese Seite führt die mehrjährige
        Fachlücke (Szenario <em>{daten.vorschau.szenario.bezeichnung}</em>) und die betroffenen Sonderaufgaben
        der ausscheidenden Lehrkräfte zusammen. Die Entscheidung über Ausschreibungstexte oder interne
        Umbesetzungen liegt allein bei der Schulleitung.
      </div>

      {/* Fachlücke im Zielhorizont */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">
            Lücke im 3-Jahres-Ziel ({daten.ziel_jahr.schuljahr})
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900">
            {formatHours(daten.ziel_jahr.luecke_sicher_min_ch)}–
            {formatHours(daten.ziel_jahr.luecke_sicher_max_ch)} Std.
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">nur feststehende & angekündigte Abgänge</div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Spitzenlücke im 7-Jahres-Horizont</div>
          <div className="mt-1 font-mono text-lg font-bold text-red-800">
            {formatHours(daten.max_luecke_sicher_min_ch)}–{formatHours(daten.max_luecke_sicher_max_ch)} Std.
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            inkl. rechnerischer Abgänge bis {formatHours(daten.max_luecke_rechnerisch_max_ch)} Std.
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Betroffene Sonderaufgaben</div>
          <div className="mt-1 font-mono text-lg font-bold text-slate-900">
            <span className="text-red-800">{daten.aufgaben_kritisch.length} kritisch</span> /{" "}
            <span className="text-emerald-800">{daten.aufgaben_mit_reserve.length} mit Reserve</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            aus {daten.vorschau.abgaenge.length} abgängigen Lehrkräften im Fach
          </div>
        </div>
      </div>

      {/* Kritische Aufgaben (Einzelabhängig ohne Reserve) */}
      <div className="rounded-lg border border-red-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-red-950">
          ▲ Einzelabhängige Sonderaufgaben ohne qualifizierte Reserve im Haus ({daten.aufgaben_kritisch.length})
        </h3>
        <p className="mt-1 text-xs text-slate-600">
          Diese Aufgaben verlieren ihren einzigen Träger und haben aktuell keine weitere qualifizierte Person im
          Haus – frühzeitig nachqualifizieren oder in einer Ausschreibung berücksichtigen.
        </p>
        {daten.aufgaben_kritisch.length === 0 ? (
          <p className="mt-2 text-xs text-emerald-800">
            Keine einzelabhängigen Sonderaufgaben ohne Reserve bei den abgängigen Lehrkräften dieses Fachs.
          </p>
        ) : (
          <ul className="mt-3 space-y-2 text-xs">
            {daten.aufgaben_kritisch.map((a) => (
              <li
                key={`${a.aufgabe_id}-${a.abgehende_person_id}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border border-red-200 bg-red-50/50 p-3"
              >
                <div>
                  <div className="font-semibold text-slate-900">{a.bezeichnung}</div>
                  <div className="mt-0.5 text-slate-600">
                    Bisher:{" "}
                    <button
                      type="button"
                      onClick={() => setDrawerPersonId(a.abgehende_person_id)}
                      className="font-mono font-semibold text-blue-700 underline"
                    >
                      {a.abgehende_person_kuerzel}
                    </button>{" "}
                    (Abgang {a.abgang_voraussichtlich}, {a.abgang_sicherheit}) · Rolle: {a.rolle}
                    {a.anrechnung_ch > 0 && ` · ${formatHours(a.anrechnung_ch)} Std. Anrechnung`}
                  </div>
                </div>
                <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900">
                  Keine Reserve erfasst
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Aufgaben mit weiteren Trägern oder Reserve im Haus */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Intern absicherbare Sonderaufgaben (weitere Träger oder Reserve vorhanden:{" "}
          {daten.aufgaben_mit_reserve.length})
        </h3>
        {daten.aufgaben_mit_reserve.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">Keine weiteren betroffenen Sonderaufgaben.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-2">Aufgabe</th>
                  <th className="px-2.5 py-2">Abgang</th>
                  <th className="px-2.5 py-2">Weitere Träger</th>
                  <th className="px-2.5 py-2">Qualifizierte Reserve</th>
                  <th className="px-2.5 py-2 text-right">Anrechnung</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {daten.aufgaben_mit_reserve.map((a) => (
                  <tr key={`${a.aufgabe_id}-${a.abgehende_person_id}`}>
                    <td className="px-2.5 py-2 font-medium text-slate-900">
                      {a.bezeichnung} <span className="text-slate-500">({a.rolle})</span>
                    </td>
                    <td className="px-2.5 py-2">
                      <button
                        type="button"
                        onClick={() => setDrawerPersonId(a.abgehende_person_id)}
                        className="font-mono font-semibold text-blue-700 underline"
                      >
                        {a.abgehende_person_kuerzel}
                      </button>{" "}
                      <span className="text-slate-500">{a.abgang_voraussichtlich}</span>
                    </td>
                    <td className="px-2.5 py-2 text-slate-700">
                      {a.weitere_traeger.length > 0 ? a.weitere_traeger.join(", ") : "–"}
                    </td>
                    <td className="px-2.5 py-2 text-slate-700">
                      {a.qualifizierte_reserve.length > 0 ? a.qualifizierte_reserve.join(", ") : "keine Pflichtqual."}
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">
                      {a.anrechnung_ch > 0 ? formatHours(a.anrechnung_ch) : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <PersonenSchublade
        personId={drawerPersonId}
        planId={planId}
        varianteId={varianteId}
        initialShowAbgang={true}
        onClose={() => setDrawerPersonId(null)}
      />
    </div>
  );
}
