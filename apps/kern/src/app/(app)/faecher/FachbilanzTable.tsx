"use client";

import { useMemo, useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type { FachbilanzZeile } from "@fachwerk/fach";

export function FachbilanzTable({ zeilen }: { zeilen: FachbilanzZeile[] }) {
  const [ampelFilter, setAmpelFilter] = useState<"alle" | "kritisch" | "hinweis">("alle");
  const [stufeFilter, setStufeFilter] = useState<"alle" | "Sek I" | "Sek II">("alle");

  const sorted = useMemo(() => {
    const prio = { kritisch: 0, hinweis: 1, ok: 2 };
    return zeilen
      .filter((z) => (ampelFilter === "alle" ? true : z.ampel === ampelFilter))
      .filter((z) => (stufeFilter === "alle" ? true : z.stufe === stufeFilter))
      .sort(
        (a, b) =>
          prio[a.ampel] - prio[b.ampel] ||
          a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de") ||
          a.stufe.localeCompare(b.stufe),
      );
  }, [zeilen, ampelFilter, stufeFilter]);

  const gesamtSoll = sorted.reduce((a, z) => a + z.soll_ch, 0);
  const gesamtIst = sorted.reduce((a, z) => a + z.ist_ch, 0);
  const gesamtFf = sorted.reduce((a, z) => a + z.fachfremd_ch, 0);
  const gesamtUnbesetzt = sorted.reduce((a, z) => a + z.unbesetzt_ch, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["alle", "Alle Zustände"],
              ["kritisch", "Nur Kritisch"],
              ["hinweis", "Nur Hinweis (fachfremd)"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setAmpelFilter(id)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                ampelFilter === id
                  ? "bg-slate-900 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
          <span className="mx-1 text-slate-300">|</span>
          {(["alle", "Sek I", "Sek II"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStufeFilter(st)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                stufeFilter === st
                  ? "bg-blue-700 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {st === "alle" ? "Alle Stufen" : st}
            </button>
          ))}
        </div>
        <div className="text-xs text-slate-600">
          Soll: <strong>{formatHours(gesamtSoll)}</strong> · Ist: <strong>{formatHours(gesamtIst)}</strong> ·
          Fachfremd: <strong>{formatHours(gesamtFf)}</strong> · Unbesetzt:{" "}
          <strong>{formatHours(gesamtUnbesetzt)}</strong>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Fach</th>
              <th className="px-3 py-2.5">Stufe</th>
              <th className="px-3 py-2.5 text-right">Soll</th>
              <th className="px-3 py-2.5 text-right">Ist</th>
              <th className="px-3 py-2.5 text-right">Lehrbef.</th>
              <th className="px-3 py-2.5 text-right">Erlaubnis</th>
              <th className="px-3 py-2.5 text-right">Fachfremd</th>
              <th className="px-3 py-2.5 text-right">Unbesetzt</th>
              <th className="px-3 py-2.5 text-right">Fachpotenzial (Obergrenze)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map((z) => {
              const badge =
                z.ampel === "kritisch"
                  ? { cls: "bg-red-100 text-red-900", label: "▲ Kritisch" }
                  : z.ampel === "hinweis"
                    ? { cls: "bg-amber-100 text-amber-950", label: "● Hinweis" }
                    : { cls: "bg-emerald-100 text-emerald-900", label: "✓ Versorgt" };
              return (
                <tr key={z.aufgabe_id} className="hover:bg-slate-50">
                  <td className="px-3 py-2">
                    <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    <span className="mr-2 font-mono text-xs text-slate-500">{z.fach_kuerzel}</span>
                    {z.fach_bezeichnung}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-700">{z.stufe}</td>
                  <td className="px-3 py-2 text-right font-mono">{formatHours(z.soll_ch)}</td>
                  <td className="px-3 py-2 text-right font-mono">{formatHours(z.ist_ch)}</td>
                  <td className="px-3 py-2 text-right font-mono text-slate-700">
                    {formatHours(z.lehrbefaehigung_ch)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-600">
                    {formatHours(z.unterrichtserlaubnis_ch)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    <span className={z.fachfremd_ch > 0 ? "font-semibold text-amber-900" : "text-slate-400"}>
                      {formatHours(z.fachfremd_ch)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    <span className={z.unbesetzt_ch > 0 ? "font-semibold text-red-800" : "text-slate-400"}>
                      {formatHours(z.unbesetzt_ch)}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs text-slate-700">
                    {formatHours(z.fachpotenzial_ch)} Std. ({z.qualifizierte_personen} Pers.)
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
