"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { KollegiumZeile } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";
import { Tabelle } from "@/components/ui";
import { FARBE, FilterChips, ZeilenKnopf } from "@/components/ui-formular";
import { ersetzeIsoDatenDe, formatiereDatumDe, kopfrechnungText, mitKomma, nameVorname } from "@/lib/anzeige";

type Filter = "alle" | "lehrkraefte" | "saldo" | "abgang" | "wechsel" | "platzhalter";

const hatAbgang = (z: KollegiumZeile) =>
  Boolean(z.befristet_bis) || z.abgang_sicherheit === "angekündigt" || z.abgang_sicherheit === "feststehend";

const FILTER_PRUEFUNG: Record<Filter, (z: KollegiumZeile) => boolean> = {
  alle: () => true,
  lehrkraefte: (z) => z.personalgruppe === "Lehrkraft",
  saldo: (z) => Math.abs(z.saldo_ch) > 100,
  abgang: hatAbgang,
  wechsel: (z) => z.wechsel_im_halbjahr,
  platzhalter: (z) => z.ist_platzhalter,
};

function saldoKlassen(z: KollegiumZeile) {
  if (z.einheit !== "Unterrichtsstunden") return "text-slate-400";
  const betrag = Math.abs(z.saldo_ch);
  if (betrag > 300) return `${FARBE.rot} font-semibold`;
  return betrag > 100 ? `${FARBE.gelb} font-medium` : "bg-emerald-50 text-emerald-900";
}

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
  const [filter, setFilter] = useState<Filter>("alle");
  const [selectedPersonId, setSelectedPersonId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return zeilen.filter((z) => {
      if (!FILTER_PRUEFUNG[filter](z)) return false;
      return !q || [z.kuerzel, z.name, z.vorname, ...z.faecher].some((t) => t.toLowerCase().includes(q));
    });
  }, [zeilen, query, filter]);

  const lehrkraefte = filtered.filter((z) => z.einheit === "Unterrichtsstunden");
  const gesamtSoll = lehrkraefte.reduce((a, z) => a + z.unterrichtssoll_ch, 0);
  const gesamtIst = lehrkraefte.reduce((a, z) => a + z.unterricht_ist_ch + z.doppelbesetzung_ch, 0);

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
          <FilterChips<Filter>
            mass="px-2.5 py-1 text-xs font-medium"
            aktiv={filter}
            onWahl={setFilter}
            eintraege={[
              ["alle", "Alle"],
              ["lehrkraefte", "Nur Lehrkräfte"],
              ["saldo", "Saldo > ±1,0"],
              ["abgang", "Abgang / Befristung"],
              ["wechsel", `Wechsel im HJ (${wechselCount})`],
              ...(platzhalterCount > 0 ? ([["platzhalter", `Platzhalter (${platzhalterCount})`]] as const) : []),
            ]}
          />
        </div>
        <div className="text-xs text-slate-600">
          Angezeigt: <strong>{filtered.length}</strong> · Unterrichtssoll:{" "}
          <strong>{formatHours(gesamtSoll)} Std.</strong> · Ist:{" "}
          <strong>{formatHours(gesamtIst)} Std.</strong>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <Tabelle
          kopf={[
            "Kürzel", "Name", "Fächer / Gruppe", "Kopfrechnung Soll", ["Soll", "text-right"],
            ["Ist", "text-right"], ["Saldo", "text-right"], "Frist / Wechsel / Abgang",
            ["Blatt", "text-right"],
          ]}
          zelle="px-3 py-2.5"
          className="min-w-full divide-y divide-slate-200 text-left text-sm"
          kopfClassName="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"
        >
          {filtered.map((z) => {
            const zeigtAbgang = z.abgang_voraussichtlich && z.abgang_sicherheit !== "rechnerisch";
            const isLk = z.einheit === "Unterrichtsstunden";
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
                  <ZeilenKnopf>{nameVorname(z)}</ZeilenKnopf>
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
                      {kopfrechnungText(z)}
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
                  <span className={`inline-block rounded px-2 py-0.5 font-mono text-xs ${saldoKlassen(z)}`}>
                    {isLk ? formatHours(z.saldo_ch, true) : "–"}
                  </span>
                </td>
                <td className="px-3 py-2 text-xs text-slate-600 space-y-0.5">
                  {z.wechsel_im_halbjahr && z.wechsel_hinweis && (
                    <div className="inline-block rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-900">
                      {ersetzeIsoDatenDe(mitKomma(z.wechsel_hinweis))}
                    </div>
                  )}
                  {z.befristet_bis && <div>befristet bis {formatiereDatumDe(z.befristet_bis)}</div>}
                  {zeigtAbgang && (
                    <div>
                      Abgang {formatiereDatumDe(z.abgang_voraussichtlich)} ({z.abgang_sicherheit})
                    </div>
                  )}
                  {!z.wechsel_im_halbjahr && !z.befristet_bis && !zeigtAbgang && <span>–</span>}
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
        </Tabelle>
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
