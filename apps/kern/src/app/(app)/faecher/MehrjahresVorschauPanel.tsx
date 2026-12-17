"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { MehrjahresVorschauDaten } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";

export function MehrjahresVorschauPanel({
  daten,
  planId,
  varianteId,
}: {
  daten: MehrjahresVorschauDaten;
  planId: string;
  varianteId?: string | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [inklRechnerisch, setInklRechnerisch] = useState(false);
  const [konservativLk, setKonservativLk] = useState(false);
  const [drawerPersonId, setDrawerPersonId] = useState<string | null>(null);

  function handleSzenarioChange(nextSz: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("plan", planId);
    if (varianteId) params.set("variante", varianteId);
    params.set("fach", daten.fach_id);
    params.set("tab", "vorschau");
    params.set("szenario", nextSz);
    router.push(`/faecher?${params.toString()}`);
  }

  // Offline-SVG-Skalierung (keine externen Chart-Bibliotheken)
  const maxVal = Math.max(
    100,
    ...daten.jahre.map((j) =>
      Math.max(
        konservativLk ? j.gesamt_max_konservativ_ch : j.gesamt_max_standard_ch,
        j.kap_bleibend_ch + j.wegfall_feststehend_ch + j.wegfall_angekuendigt_ch + j.wegfall_rechnerisch_ch,
      ),
    ),
  );
  const svgW = 680;
  const svgH = 230;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;
  const xStep = daten.jahre.length > 1 ? plotW / (daten.jahre.length - 1) : plotW;
  const xAt = (idx: number) => padL + idx * xStep;
  const yAt = (ch: number) => padT + plotH - (ch / maxVal) * plotH;

  const korridorUpper = daten.jahre.map((j, i) => {
    const hi = konservativLk ? j.gesamt_max_konservativ_ch : j.gesamt_max_standard_ch;
    return `${xAt(i)},${yAt(hi)}`;
  });
  const korridorLower = [...daten.jahre]
    .reverse()
    .map((j, revI) => {
      const i = daten.jahre.length - 1 - revI;
      return `${xAt(i)},${yAt(j.gesamt_min_ch)}`;
    });
  const korridorPolygon = [...korridorUpper, ...korridorLower].join(" ");
  const propLine = daten.jahre.map((j, i) => `${xAt(i)},${yAt(j.gesamt_proportional_ch)}`).join(" ");
  const kapSicherLine = daten.jahre
    .map((j, i) => `${xAt(i)},${yAt(j.kap_ohne_sichere_abgaenge_ch)}`)
    .join(" ");
  const kapAlleLine = daten.jahre
    .map((j, i) => `${xAt(i)},${yAt(j.kap_ohne_alle_abgaenge_ch)}`)
    .join(" ");

  return (
    <div className="space-y-4">
      {/* Szenario- & Optionen-Leiste */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <span className="font-semibold text-slate-700">Prognoseszenario:</span>
            <select
              value={daten.szenario.szenario_id}
              onChange={(e) => handleSzenarioChange(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-900"
            >
              {daten.verfuegbare_szenarien.length > 0 ? (
                daten.verfuegbare_szenarien.map((s) => (
                  <option key={s.szenario_id} value={s.szenario_id}>
                    {s.bezeichnung}
                    {s.ist_standard ? " (Standard)" : ""}
                  </option>
                ))
              ) : (
                <option value={daten.szenario.szenario_id}>{daten.szenario.bezeichnung}</option>
              )}
            </select>
          </label>
          <Link
            href={`/system/szenarien?plan=${encodeURIComponent(planId)}`}
            className="text-blue-700 hover:underline"
          >
            Szenarien bearbeiten →
          </Link>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={inklRechnerisch}
              onChange={(e) => setInklRechnerisch(e.target.checked)}
            />
            Rechnerische Abgänge abziehen
          </label>
          <label className="flex items-center gap-1.5 text-slate-700">
            <input
              type="checkbox"
              checked={konservativLk}
              onChange={(e) => setKonservativLk(e.target.checked)}
            />
            Konservativer LK-Korridor (LK nach Ø-Größe teilen)
          </label>
        </div>
      </div>

      <div className="space-y-1.5 px-1 text-xs text-slate-600">
        <div>
          <strong>Bezugsgröße:</strong> Halbjahres-Sicht <strong>{daten.bezugs_halbjahr}</strong> (Basis{" "}
          {daten.basis_plan_id}
          {daten.berechnet_fuer_variante ? ` · Variante „${daten.berechnet_fuer_variante}“` : ""}) ·{" "}
          {daten.szenario.beschreibung ? `${daten.szenario.beschreibung} · ` : ""}Richtgrößen: GK max.{" "}
          {daten.szenario.kurs_max_gk}, LK max. {daten.szenario.kurs_max_lk} SuS.
          {(daten.jahre[0]?.kap_platzhalter_ch ?? 0) > 0 && (
            <span className="ml-2 rounded bg-purple-100 px-1.5 py-0.5 font-medium text-purple-900">
              Platzhalter-Stellen ({formatHours(daten.jahre[0]!.kap_platzhalter_ch)} Std.) getrennt ausgewiesen
            </span>
          )}
        </div>
        {daten.annahmen_hinweise.length > 0 && (
          <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
            <strong>Annahmen & Rückfälle in dieser Berechnung:</strong>{" "}
            {daten.annahmen_hinweise.join(" · ")}
          </div>
        )}
      </div>

      {/* Offline-SVG-Verlaufsdiagramm */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Bedarfskorridor (Sek I + Sek II) vs. verbleibende Kapazität ({daten.basis_schuljahr} bis{" "}
            {daten.jahre[daten.jahre.length - 1]?.schuljahr})
          </h3>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-3 rounded bg-blue-200 border border-blue-500" />
              Ganzkurs-Korridor
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-0.5 w-3 bg-blue-700" />
              Proportional
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-0.5 w-3 bg-emerald-700" />
              Kapazität (ohne festst./angek.)
            </span>
            {inklRechnerisch && (
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-amber-700" />
                Kapazität (inkl. rechn. Abgänge)
              </span>
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          role="img"
          aria-label={`Mehrjahresvorschau ${daten.fach_bezeichnung}`}
          className="w-full h-auto"
        >
          {/* Horizontale Hilfslinien */}
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const val = Math.round((maxVal * frac) / 100) * 100;
            const y = yAt(val);
            return (
              <g key={frac}>
                <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                <text x={padL - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#64748b">
                  {Math.round(val / 100)}
                </text>
              </g>
            );
          })}

          {/* Ganzkurs-Korridor Band */}
          <polygon points={korridorPolygon} fill="#bfdbfe" fillOpacity="0.55" stroke="#3b82f6" strokeWidth="1" />

          {/* Proportionale Bedarfslinie */}
          <polyline points={propLine} fill="none" stroke="#1d4ed8" strokeWidth="2" strokeDasharray="3 3" />

          {/* Kapazität ohne feststehende & angekündigte Abgänge */}
          <polyline points={kapSicherLine} fill="none" stroke="#047857" strokeWidth="2.5" />

          {/* Optional: Kapazität auch ohne rechnerische Abgänge */}
          {inklRechnerisch && (
            <polyline points={kapAlleLine} fill="none" stroke="#b45309" strokeWidth="2" strokeDasharray="5 3" />
          )}

          {/* X-Achsen-Labels + Punkte */}
          {daten.jahre.map((j, i) => (
            <g key={j.schuljahr}>
              <circle cx={xAt(i)} cy={yAt(j.kap_ohne_sichere_abgaenge_ch)} r="3" fill="#047857" />
              <text x={xAt(i)} y={svgH - 12} textAnchor="middle" fontSize="10" fill="#334155">
                {j.schuljahr}
              </text>
            </g>
          ))}
        </svg>
      </div>

      {/* Detaillierte Jahrestabelle */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
          <thead className="bg-slate-50 font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Schuljahr</th>
              <th className="px-3 py-2.5 text-right">Sek I exakt</th>
              <th className="px-3 py-2.5 text-right">Sek II Korridor (prop.)</th>
              <th className="px-3 py-2.5 text-right">Bedarf gesamt</th>
              <th className="px-3 py-2.5 text-right">Kapazität</th>
              <th className="px-3 py-2.5 text-right">Wegfall (f / a / r)</th>
              <th className="px-3 py-2.5 text-right">Lücke (Korridor)</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {daten.jahre.map((j) => {
              const sek2Hi = konservativLk ? j.sek2_max_konservativ_ch : j.sek2_max_standard_ch;
              const gesamtHi = konservativLk ? j.gesamt_max_konservativ_ch : j.gesamt_max_standard_ch;
              const kap = inklRechnerisch ? j.kap_ohne_alle_abgaenge_ch : j.kap_ohne_sichere_abgaenge_ch;
              const lueckeMin = Math.max(0, j.gesamt_min_ch - kap);
              const lueckeMax = Math.max(0, gesamtHi - kap);
              return (
                <tr key={j.schuljahr} className={lueckeMin > 0 ? "bg-red-50/40" : "hover:bg-slate-50"}>
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                    {j.schuljahr}
                    {j.jahr_offset === 0 && <span className="ml-1 font-sans text-[10px] text-slate-500">(Basis)</span>}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{formatHours(j.sek1_bedarf_ch)}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    {formatHours(j.sek2_min_ch)}–{formatHours(sek2Hi)}{" "}
                    <span className="text-slate-500">({formatHours(j.sek2_proportional_ch)})</span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900">
                    {formatHours(j.gesamt_min_ch)}–{formatHours(gesamtHi)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-emerald-900 font-semibold">
                    {formatHours(kap)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-slate-600">
                    <div>
                      {formatHours(j.wegfall_feststehend_ch)} / {formatHours(j.wegfall_angekuendigt_ch)} /{" "}
                      {formatHours(j.wegfall_rechnerisch_ch)}
                    </div>
                    {(j.unterjaehriger_wegfall_hj2_ch ?? 0) > 0 && (
                      <div
                        className="mt-0.5 text-[10px] font-semibold text-amber-900"
                        title={(j.unterjaehrige_abgaenge_hj2 ?? [])
                          .map((u) => `${u.kuerzel} (${u.datum}, ${u.sicherheit}): −${formatHours(u.stunden_ch)} Std.`)
                          .join(" | ")}
                      >
                        ab 2. HJ: −{formatHours(j.unterjaehriger_wegfall_hj2_ch ?? 0)} Std. (
                        {(j.unterjaehrige_abgaenge_hj2 ?? []).map((u) => u.kuerzel).join(", ")})
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {lueckeMax > 0 ? (
                      <span className={lueckeMin > 0 ? "font-bold text-red-800" : "font-semibold text-amber-900"}>
                        {formatHours(lueckeMin)}–{formatHours(lueckeMax)} Std.
                      </span>
                    ) : (
                      <span className="text-emerald-800">0,0</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* P2-33: Unterjährige Abgänge zum Halbjahreswechsel (z. B. 31.01.) sichtbar ausweisen */}
      {daten.jahre.some((j) => (j.unterjaehriger_wegfall_hj2_ch ?? 0) > 0) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950 space-y-1.5">
          <div className="font-semibold">
            Unterjährige Abgänge ab 2. Halbjahr (z. B. zum 31.01.)
          </div>
          <ul className="space-y-0.5 font-mono text-[11px]">
            {daten.jahre
              .filter((j) => (j.unterjaehriger_wegfall_hj2_ch ?? 0) > 0)
              .map((j) => (
                <li key={`hj2-${j.schuljahr}`}>
                  <strong>{j.schuljahr} (ab 2. HJ):</strong> −{formatHours(j.unterjaehriger_wegfall_hj2_ch ?? 0)} Std.
                  {" – "}
                  {(j.unterjaehrige_abgaenge_hj2 ?? [])
                    .map((u) => `${u.kuerzel} (${u.datum}, ${u.sicherheit}: −${formatHours(u.stunden_ch)} Std.)`)
                    .join(" · ")}
                </li>
              ))}
          </ul>
        </div>
      )}

      {/* Abgängige Lehrkräfte im Fach (Klick -> Abgangsvorschau in Schublade) */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-slate-900">
          Voraussichtliche Abgänge im Fach {daten.fach_bezeichnung} ({daten.abgaenge.length})
        </h3>
        <p className="mt-1 text-xs text-slate-600">
          Klick auf eine Person öffnet direkt ihre Abgangsvorschau (Unterricht + betroffene Sonderaufgaben &
          Reserve) in der rechten Schublade.
        </p>
        {daten.abgaenge.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            Im 7-Jahres-Horizont sind keine Abgänge für Lehrkräfte dieses Fachs hinterlegt.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-xs">
            {daten.abgaenge.map((a) => (
              <li
                key={a.person_id}
                onClick={() => setDrawerPersonId(a.person_id)}
                className="flex flex-wrap items-center justify-between gap-2 py-2 cursor-pointer rounded px-2 -mx-2 hover:bg-slate-50"
              >
                <div>
                  <span className="font-mono font-semibold text-slate-900">{a.kuerzel}</span>{" "}
                  <span className="font-medium text-slate-800">
                    {a.name}
                    {a.vorname ? `, ${a.vorname}` : ""}
                  </span>
                  <span
                    className={`ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      a.abgang_sicherheit === "feststehend"
                        ? "bg-red-100 text-red-900"
                        : a.abgang_sicherheit === "angekündigt"
                          ? "bg-amber-100 text-amber-950"
                          : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {a.abgang_sicherheit}
                  </span>
                  {a.abgang_art && <span className="ml-1.5 text-slate-500">({a.abgang_art})</span>}
                </div>
                <div className="flex items-center gap-3 font-mono">
                  <span className="text-slate-600">{a.abgang_voraussichtlich}</span>
                  <span className="font-semibold text-red-800">
                    −{formatHours(a.stunden_im_fach_ch)} Std.
                  </span>
                  <span className="font-sans text-blue-700 underline">Abgangsvorschau</span>
                </div>
              </li>
            ))}
          </ul>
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
