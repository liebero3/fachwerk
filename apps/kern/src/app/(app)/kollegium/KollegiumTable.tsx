"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { KollegiumZeile } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";

export function KollegiumTable({
  zeilen,
  planId,
  varianteId,
}: {
  zeilen: KollegiumZeile[];
  planId: string;
  varianteId?: string | null;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<
    "alle" | "lehrkraefte" | "saldo" | "abgang" | "wechsel" | "platzhalter"
  >("alle");
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return zeilen.filter((z) => {
      if (filter === "lehrkraefte" && z.personalgruppe !== "Lehrkraft") return false;
      if (filter === "saldo" && Math.abs(z.saldo_ch) <= 100) return false;
      if (
        filter === "abgang" &&
        !z.befristet_bis &&
        z.abgang_sicherheit !== "angekündigt" &&
        z.abgang_sicherheit !== "feststehend"
      ) {
        return false;
      }
      if (filter === "wechsel" && !z.wechsel_im_halbjahr) return false;
      if (filter === "platzhalter" && !z.ist_platzhalter) return false;
      if (!q) return true;
      return (
        z.kuerzel.toLowerCase().includes(q) ||
        z.name.toLowerCase().includes(q) ||
        z.vorname.toLowerCase().includes(q) ||
        z.faecher.some((f) => f.toLowerCase().includes(q))
      );
    });
  }, [zeilen, query, filter]);

  const gesamtSoll = filtered
    .filter((z) => z.einheit === "Unterrichtsstunden")
    .reduce((a, z) => a + z.unterrichtssoll_ch, 0);
  const gesamtIst = filtered
    .filter((z) => z.einheit === "Unterrichtsstunden")
    .reduce((a, z) => a + z.unterricht_ist_ch + z.doppelbesetzung_ch, 0);

  const wechselCount = zeilen.filter((z) => z.wechsel_im_halbjahr).length;
  const platzhalterCount = zeilen.filter((z) => z.ist_platzhalter).length;

  function personHref(personId: string) {
    const qs = new URLSearchParams({ plan: planId });
    if (varianteId) qs.set("variante", varianteId);
    return `/kollegium/${encodeURIComponent(personId)}?${qs.toString()}`;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Suche nach Kürzel, Name oder Fach…"
            aria-label="Kollegium filtern"
            className="w-60 rounded border border-slate-300 px-3 py-1.5 text-sm"
          />
          {(
            [
              ["alle", "Alle"],
              ["lehrkraefte", "Nur Lehrkräfte"],
              ["saldo", "Saldo > ±1,0"],
              ["abgang", "Abgang / Befristung"],
              ["wechsel", `Wechsel im HJ (${wechselCount})`],
              ...(platzhalterCount > 0 ? ([["platzhalter", `Platzhalter (${platzhalterCount})`]] as const) : []),
            ] as ReadonlyArray<readonly [typeof filter, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded px-2.5 py-1 text-xs font-medium ${
                filter === id
                  ? "bg-slate-900 text-white"
                  : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="text-xs text-slate-600">
          Angezeigt: <strong>{filtered.length}</strong> · Unterrichtssoll:{" "}
          <strong>{formatHours(gesamtSoll)} Std.</strong> · Ist:{" "}
          <strong>{formatHours(gesamtIst)} Std.</strong>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <tr>
              <th className="px-3 py-2.5">Kürzel</th>
              <th className="px-3 py-2.5">Name</th>
              <th className="px-3 py-2.5">Fächer / Gruppe</th>
              <th className="px-3 py-2.5">Kopfrechnung Soll</th>
              <th className="px-3 py-2.5 text-right">Soll</th>
              <th className="px-3 py-2.5 text-right">Ist</th>
              <th className="px-3 py-2.5 text-right">Saldo</th>
              <th className="px-3 py-2.5">Frist / Wechsel / Abgang</th>
              <th className="px-3 py-2.5 text-right">Blatt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((z) => {
              const isLk = z.einheit === "Unterrichtsstunden";
              const saldoBadge =
                !isLk
                  ? "text-slate-400"
                  : Math.abs(z.saldo_ch) > 300
                    ? "bg-red-100 text-red-900 font-semibold"
                    : Math.abs(z.saldo_ch) > 100
                      ? "bg-amber-100 text-amber-950 font-medium"
                      : "bg-emerald-50 text-emerald-900";
              return (
                <tr
                  key={z.person_id}
                  onClick={() => setSelectedPersonId(z.person_id)}
                  className="cursor-pointer hover:bg-slate-50"
                >
                  <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                    {z.kuerzel}
                    {z.ist_platzhalter && (
                      <span className="ml-1.5 rounded bg-purple-100 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-purple-900">
                        Platzhalter
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-900">
                    <span className="font-medium">
                      {z.name}
                      {z.vorname ? `, ${z.vorname}` : ""}
                    </span>
                    {z.status && <span className="ml-2 text-xs text-slate-500">({z.status})</span>}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-700">
                    {isLk ? (
                      <div>
                        <span className="font-medium">{z.faecher.join(", ") || "–"}</span>
                        {z.einsatz_je_fach.length > 0 && (
                          <div className="text-slate-500">
                            {z.einsatz_je_fach
                              .map((e) => `${e.kuerzel} ${formatHours(e.stunden_ch)}`)
                              .join(" · ")}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span>{z.personalgruppe} (Zeitstunden)</span>
                    )}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-600">
                    {isLk ? (
                      <>
                        {formatHours(z.umfang_ch)}
                        {z.ermaessigung_ch > 0 && ` − ${formatHours(z.ermaessigung_ch)} Erm.`}
                        {z.abwesenheit_ch > 0 && ` − ${formatHours(z.abwesenheit_ch)} Abw.`}
                        {z.andere_schule_ch > 0 && ` − ${formatHours(z.andere_schule_ch)} Abord.`}
                        {z.mehrleistung_ch > 0 && ` + ${formatHours(z.mehrleistung_ch)} Mehrl.`}
                        {z.anrechnung_ch > 0 && ` − ${formatHours(z.anrechnung_ch)} Anr.`}
                      </>
                    ) : (
                      `${formatHours(z.umfang_ch)} Zeitstd.`
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {isLk ? formatHours(z.unterrichtssoll_ch) : "–"}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {isLk ? formatHours(z.unterricht_ist_ch + z.doppelbesetzung_ch) : "–"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <span className={`inline-block rounded px-2 py-0.5 font-mono text-xs ${saldoBadge}`}>
                      {isLk ? formatHours(z.saldo_ch, true) : "–"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600 space-y-0.5">
                    {z.wechsel_im_halbjahr && z.wechsel_hinweis && (
                      <div className="inline-block rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-900">
                        {z.wechsel_hinweis}
                      </div>
                    )}
                    {z.befristet_bis && <div>befristet bis {z.befristet_bis}</div>}
                    {z.abgang_voraussichtlich && z.abgang_sicherheit !== "rechnerisch" && (
                      <div>
                        Abgang {z.abgang_voraussichtlich} ({z.abgang_sicherheit})
                      </div>
                    )}
                    {!z.wechsel_im_halbjahr &&
                      !z.befristet_bis &&
                      !(z.abgang_voraussichtlich && z.abgang_sicherheit !== "rechnerisch") && <span>–</span>}
                  </td>
                  <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                    <Link
                      href={personHref(z.person_id)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Öffnen
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <PersonenSchublade
        personId={selectedPersonId}
        planId={planId}
        varianteId={varianteId}
        onClose={() => setSelectedPersonId(null)}
      />
    </div>
  );
}
