"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { KollegiumStufe3Daten, KollegiumZeile } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";
import { KollegiumTable } from "./KollegiumTable";

type KollegiumTab = "liste" | "belastung" | "gespraeche";

export function KollegiumStufe3Workspace({
  zeilen,
  stufe3,
  planId,
  varianteId,
  initialTab,
}: {
  zeilen: KollegiumZeile[];
  stufe3: KollegiumStufe3Daten;
  planId: string;
  varianteId?: string | null;
  initialTab: string;
}) {
  const [tab, setTab] = useState<KollegiumTab>(
    initialTab === "belastung" || initialTab === "gespraeche" ? initialTab : "liste",
  );
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);
  const [qualFilter, setQualFilter] = useState<"alle" | "fach" | "sonderaufgabe" | "bedarf">("alle");

  const gefilterteQuals = useMemo(
    () =>
      stufe3.ungenutzte_qualifikationen.filter((q) => {
        if (qualFilter === "fach" && q.typ !== "fach") return false;
        if (qualFilter === "sonderaufgabe" && q.typ !== "sonderaufgabe") return false;
        if (qualFilter === "bedarf" && !q.bedarf_im_haus) return false;
        return true;
      }),
    [stufe3.ungenutzte_qualifikationen, qualFilter],
  );

  return (
    <div className="space-y-4">
      {/* 3 klare Unteransichten nach UI/UX-Konzept §3 */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2 text-xs" role="tablist">
        {(
          [
            ["liste", `1. Kollegiumsliste, Befristungen & Wechsel (${zeilen.length})`],
            [
              "belastung",
              `2. Belastungsbilanz & ungenutzte Qualifikationen (${stufe3.ungenutzte_qualifikationen.length} ungenutzt)`,
            ],
            [
              "gespraeche",
              `3. Aufgaben-Abgangsvorschau & Gesprächsanlässe (${stufe3.gespraechsanlaesse.length})`,
            ],
          ] as Array<[KollegiumTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded px-3 py-1.5 font-medium ${
              tab === id ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* UNTERANSICHT 1: Bisheriges Personaltableau */}
      {tab === "liste" && (
        <KollegiumTable zeilen={zeilen} planId={planId} varianteId={varianteId} />
      )}

      {/* UNTERANSICHT 2: Belastungsbilanz & ungenutzte Qualifikationen */}
      {tab === "belastung" && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Belastungsbilanz (Aufgaben außerhalb des Unterrichts)</h2>
              <p className="mt-1 text-xs text-slate-600">
                Hinweis (Hauptentwurf Abschnitt 4): Die Belastungsbilanz zählt Aufgaben und keine Arbeit – eine
                Klassenleitung und eine kleine AG sind je ein Eintrag. Sie gibt Anlass zur Nachfrage und ist kein
                Nachweis einer gerechten Verteilung.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Person</th>
                    <th className="px-3 py-2 text-right">Unterricht Ist/Soll</th>
                    <th className="px-3 py-2 text-right">Aufgaben ges.</th>
                    <th className="px-3 py-2 text-right">Ohne Anr.</th>
                    <th className="px-3 py-2 text-right">Anrechnung (Std.)</th>
                    <th className="px-3 py-2">Getragene Aufgaben & Rollen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stufe3.belastungsbilanz.map((b) => (
                    <tr
                      key={b.person_id}
                      onClick={() => setSelectedPersonId(b.person_id)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-3 py-2">
                        <span className="font-mono font-semibold text-slate-900">{b.kuerzel}</span>{" "}
                        <span className="text-slate-700">{b.name}</span>
                        {b.hat_klassenleitung && (
                          <span className="ml-1.5 rounded bg-blue-50 px-1 py-0.5 text-[10px] font-medium text-blue-900">
                            KL
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-700">
                        {formatHours(b.unterricht_ist_ch)} / {formatHours(b.unterrichtssoll_ch)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                        {b.aufgaben_gesamt}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        <span
                          className={
                            b.aufgaben_ohne_anrechnung >= 3
                              ? "rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-950"
                              : "text-slate-700"
                          }
                        >
                          {b.aufgaben_ohne_anrechnung}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-800">
                        {b.anrechnung_gesamt_ch > 0 ? formatHours(b.anrechnung_gesamt_ch) : "–"}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {b.aufgaben.length === 0 ? (
                          <span className="text-slate-400">–</span>
                        ) : (
                          b.aufgaben
                            .map(
                              (a) =>
                                `${a.bezeichnung}${a.detail ? ` (${a.detail})` : ""}${
                                  a.anrechnungsstunden_ch > 0 ? ` [${formatHours(a.anrechnungsstunden_ch)}]` : ""
                                }`,
                            )
                            .join(" · ")
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Ungenutzte Qualifikationen */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Ungenutzte Qualifikationen im Haus ({gefilterteQuals.length})
                </h2>
                <p className="text-xs text-slate-600">
                  Gültige Lehrbefähigungen, Unterrichtserlaubnisse und Sonder-Qualifikationen ohne Einsatz im gewählten Planstand.
                </p>
              </div>
              <div className="flex gap-1.5 text-xs">
                {(
                  [
                    ["alle", "Alle"],
                    ["bedarf", "Mit Bedarf im Haus"],
                    ["fach", "Fächer"],
                    ["sonderaufgabe", "Sonder-Qualifikationen"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setQualFilter(id)}
                    className={`rounded px-2.5 py-1 font-medium ${
                      qualFilter === id
                        ? "bg-slate-900 text-white"
                        : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Person</th>
                    <th className="px-3 py-2">Qualifikation</th>
                    <th className="px-3 py-2">Art / Stufe</th>
                    <th className="px-3 py-2">Hinweis zum Bedarf im Haus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {gefilterteQuals.map((q) => (
                    <tr
                      key={`${q.person_id}-${q.qualifikation_id}`}
                      onClick={() => setSelectedPersonId(q.person_id)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-3 py-2">
                        <span className="font-mono font-semibold">{q.kuerzel}</span> – {q.name}
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{q.qualifikation_bezeichnung}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {q.qualifikation_art}
                        {q.stufe ? ` (${q.stufe})` : ""}
                      </td>
                      <td className="px-3 py-2">
                        {q.bedarf_hinweis ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-950">
                            {q.bedarf_hinweis}
                          </span>
                        ) : (
                          <span className="text-slate-400">–</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {gefilterteQuals.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-3 py-4 text-center text-slate-500">
                        Keine Einträge für diesen Filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* UNTERANSICHT 3: Aufgaben-Abgangsvorschau & Gesprächsanlässe */}
      {tab === "gespraeche" && (
        <div className="space-y-6">
          {/* Aufgaben-Abgangsvorschau gesamt */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Aufgaben-Abgangsvorschau ({stufe3.aufgaben_abgangsvorschau.length} betroffene Personen)
              </h2>
              <p className="text-xs text-slate-600">
                Zeigt alle Personen mit bekanntem, angekündigtem oder rechnerischem Abgang bzw. Vertragsende, die
                Aufgaben außerhalb des Unterrichts tragen – geordnet nach einzelabhängigen Aufgaben ohne Reserve.
              </p>
            </div>
            {stufe3.aufgaben_abgangsvorschau.length === 0 ? (
              <p className="text-xs text-slate-500">
                Derzeit keine Personen mit eingetragenem Abgang und Sonderaufgaben.
              </p>
            ) : (
              <div className="space-y-3">
                {stufe3.aufgaben_abgangsvorschau.map((av) => (
                  <div key={av.person_id} className="rounded border border-slate-200 p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <button
                          type="button"
                          onClick={() => setSelectedPersonId(av.person_id)}
                          className="font-semibold text-blue-800 hover:underline"
                        >
                          {av.kuerzel} – {av.name}{av.vorname ? `, ${av.vorname}` : ""}
                        </button>
                        <span className="ml-2 text-slate-600">
                          {av.grund} zum <strong>{av.datum}</strong> ({av.sicherheit})
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {av.einzelabhaengig_ohne_reserve > 0 && (
                          <span className="rounded bg-red-100 px-2 py-0.5 font-semibold text-red-900">
                            ▲ {av.einzelabhaengig_ohne_reserve} einzelabhängig ohne Reserve
                          </span>
                        )}
                        <span className="font-mono text-slate-600">
                          {av.aufgaben_anzahl} Aufg. · {formatHours(av.anrechnung_gesamt_ch)} Std. Anr.
                        </span>
                      </div>
                    </div>
                    <ul className="divide-y divide-slate-100 border-t border-slate-100 pt-1.5">
                      {av.aufgaben.map((a) => (
                        <li key={`${a.aufgabe_id}-${a.rolle}`} className="flex flex-wrap items-center justify-between gap-2 py-1">
                          <div>
                            <Link
                              href={`/aufgaben?plan=${encodeURIComponent(planId)}&aufgabe=${encodeURIComponent(a.aufgabe_id)}`}
                              className="font-medium text-slate-900 hover:underline"
                            >
                              {a.bezeichnung}
                            </Link>{" "}
                            <span className="text-slate-500">({a.rolle})</span>
                            {a.einzelabhaengig_ohne_reserve && (
                              <span className="ml-1.5 rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-semibold text-red-800">
                                ohne Reserve
                              </span>
                            )}
                            {a.hat_besetzungsvorgang && (
                              <span className="ml-1.5 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-900">
                                Übergabe/Ausschreibung aktiv
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-600">
                            Weitere Träger: {a.weitere_traeger_kuerzel.join(", ") || "keine"} · Reserve:{" "}
                            {a.reserve_kuerzel.join(", ") || "–"}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sachliche Gesprächsanlässe */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Sachliche Gesprächsanlässe ({stufe3.gespraechsanlaesse.length})
              </h2>
              <p className="text-xs text-slate-600">
                Übersicht aus Verwaltungsdaten (Schutzklasse 1): Übergaben, hohe unentlastete Aufgabenbündelung,
                auslaufende Wahlämter, ablaufende Nachweise und neutrale Rücksprache-Hinweise.
              </p>
            </div>
            {stufe3.gespraechsanlaesse.length === 0 ? (
              <p className="text-xs text-slate-500">Keine offenen Gesprächsanlässe im Betrachtungsfenster.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {stufe3.gespraechsanlaesse.map((g) => (
                  <li
                    key={g.id}
                    onClick={() => setSelectedPersonId(g.person_id)}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 cursor-pointer hover:bg-slate-50 px-1 -mx-1 rounded"
                  >
                    <div>
                      <span
                        className={`mr-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          g.dringlichkeit === "hoch"
                            ? "bg-red-100 text-red-900"
                            : g.dringlichkeit === "mittel"
                              ? "bg-amber-100 text-amber-950"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {g.kuerzel}
                      </span>
                      <strong className="text-slate-900">{g.titel}</strong>
                      <span className="ml-2 text-slate-600">({g.name})</span>
                      <div className="mt-0.5 text-slate-500">{g.detail}</div>
                    </div>
                    {g.datum && <span className="font-mono text-slate-500">{g.datum}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Wunsch-Bedarf-Abgleich NUR wenn Selbstauskunft aktiviert (Schutzklasse 2 / Stufe 4) */}
          {stufe3.selbstauskunft_aktiv && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
              <h2 className="text-base font-semibold text-slate-900">
                Wunsch-Bedarf-Abgleich (Schutzklasse 2 · {stufe3.wunsch_bedarf_abgleich.length})
              </h2>
              {stufe3.wunsch_bedarf_abgleich.length === 0 ? (
                <p className="text-slate-500">Keine freigegebenen Aufgabenwünsche vorhanden.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {stufe3.wunsch_bedarf_abgleich.map((w) => (
                    <li key={w.wunsch_id} className="flex justify-between py-1.5">
                      <span>
                        <strong>{w.kuerzel}</strong> ({w.name}) · {w.richtung}: <strong>{w.aufgabe_bezeichnung}</strong>
                      </span>
                      <span className="text-slate-500">
                        {w.aufgabe_status} · [{w.sichtbar_fuer}]
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      <PersonenSchublade
        personId={selectedPersonId}
        planId={planId}
        varianteId={varianteId}
        onClose={() => setSelectedPersonId(null)}
      />
    </div>
  );
}
