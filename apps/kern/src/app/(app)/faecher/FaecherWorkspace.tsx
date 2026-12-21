"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { FachbilanzZeile, FachDetailDaten } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";
import { Tabelle } from "@/components/ui";
import { AMPEL, AMPEL_RANG, nachDringlichkeit } from "./ampel";

type Reiter = "bilanz" | "vorschau" | "ausschreibung";

const PERSONEN_ZELLE = "px-2.5 py-2 text-slate-600";
const STUNDEN_ZELLE = "px-3 py-2 text-right font-mono";

/** Gemeinsamer Teil einer Lehrkraftzeile in „eingesetzt“ und „zusätzlich qualifiziert“. */
interface Lehrkraft {
  person_id: string;
  kuerzel: string;
  name: string;
  rang_sek1: string | null;
  rang_sek2: string | null;
  andere_faecher: Array<{ kuerzel: string; stunden_ch: number }>;
}

function qualifikation(p: Lehrkraft): string {
  return [p.rang_sek2 && `Sek II: ${p.rang_sek2}`, p.rang_sek1 && `Sek I: ${p.rang_sek1}`]
    .filter(Boolean)
    .join(" · ");
}

function andereFaecher(p: Lehrkraft): string {
  return p.andere_faecher.map((a) => `${a.kuerzel} ${formatHours(a.stunden_ch)}`).join(" · ");
}

function Lehrkraftname({ p }: { p: Lehrkraft }) {
  return (
    <>
      <span className="font-mono font-semibold text-slate-900">{p.kuerzel}</span>{" "}
      <span className="text-slate-700">{p.name}</span>
    </>
  );
}

/** Stunden, die ab 0 auffallen sollen (fachfremd, unbesetzt). */
function Auffaellig({ ch, farbe }: { ch: number; farbe: string }) {
  return <span className={ch > 0 ? `font-semibold ${farbe}` : "text-slate-400"}>{formatHours(ch)}</span>;
}

export function FaecherWorkspace({
  planId,
  varianteId,
  bilanzZeilen,
  selectedFachId,
  fachDetail,
  activeTab,
  extraTabContent,
}: {
  planId: string;
  varianteId?: string | null;
  bilanzZeilen: FachbilanzZeile[];
  selectedFachId: string | null;
  fachDetail: FachDetailDaten | null;
  activeTab: Reiter;
  extraTabContent?: React.ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [ampelFilter, setAmpelFilter] = useState<"alle" | "kritisch" | "hinweis">("alle");
  const [query, setQuery] = useState("");
  const [drawerPersonId, setDrawerPersonId] = useState<string | null>(null);

  // Fächer über Sek I + Sek II für die linke Fachliste verdichten (Ausnahmen zuerst)
  const fachListe = useMemo(() => {
    const map = new Map<string, FachbilanzZeile>();
    for (const z of bilanzZeilen) {
      const summe = map.get(z.fach_id);
      if (!summe) {
        map.set(z.fach_id, { ...z });
        continue;
      }
      summe.soll_ch += z.soll_ch;
      summe.ist_ch += z.ist_ch;
      summe.fachfremd_ch += z.fachfremd_ch;
      summe.unbesetzt_ch += z.unbesetzt_ch;
      if (AMPEL_RANG[z.ampel] < AMPEL_RANG[summe.ampel]) summe.ampel = z.ampel;
    }
    const q = query.trim().toLowerCase();
    return [...map.values()]
      .filter((f) => ampelFilter === "alle" || f.ampel === ampelFilter)
      .filter((f) => f.fach_kuerzel.toLowerCase().includes(q) || f.fach_bezeichnung.toLowerCase().includes(q))
      .sort(nachDringlichkeit);
  }, [bilanzZeilen, ampelFilter, query]);

  function oeffne(fachId: string | null, tab?: Reiter) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("plan", planId);
    if (varianteId) params.set("variante", varianteId);
    if (fachId) params.set("fach", fachId);
    if (tab) params.set("tab", tab);
    router.push(`/faecher?${params.toString()}`);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Linke Spalte: Schulweite Fachliste (Ausnahmen zuerst) */}
      <aside className="lg:col-span-4 space-y-3">
        <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Fach suchen (z. B. Chemie, M)…"
            aria-label="Fachliste filtern"
            className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["alle", "Alle"],
                ["kritisch", "Kritisch"],
                ["hinweis", "Hinweis"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setAmpelFilter(id)}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  ampelFilter === id
                    ? "bg-slate-900 text-white"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <ul className="divide-y divide-slate-100 max-h-[70vh] overflow-y-auto">
            {fachListe.map((f) => {
              const active = f.fach_id === selectedFachId;
              return (
                <li key={f.fach_id}>
                  <button
                    type="button"
                    onClick={() => oeffne(f.fach_id)}
                    className={`w-full px-3 py-2.5 text-left transition ${
                      active ? "bg-slate-900 text-white" : "hover:bg-slate-50 text-slate-900"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold ${
                            active ? "bg-white/20 text-white" : AMPEL[f.ampel].farbe
                          }`}
                        >
                          {AMPEL[f.ampel].zeichen}
                        </span>
                        <span className="font-mono text-xs opacity-75">{f.fach_kuerzel}</span>
                        <span className="text-sm font-medium">{f.fach_bezeichnung}</span>
                      </div>
                      <span className="font-mono text-xs">
                        {formatHours(f.ist_ch)}/{formatHours(f.soll_ch)}
                      </span>
                    </div>
                    {(f.unbesetzt_ch > 0 || f.fachfremd_ch > 0) && (
                      <div
                        className={`mt-1 pl-7 text-[11px] ${
                          active ? "text-amber-200" : "text-slate-600"
                        }`}
                      >
                        {f.unbesetzt_ch > 0 && `unbesetzt ${formatHours(f.unbesetzt_ch)} Std.`}
                        {f.unbesetzt_ch > 0 && f.fachfremd_ch > 0 && " · "}
                        {f.fachfremd_ch > 0 && `fachfremd ${formatHours(f.fachfremd_ch)} Std.`}
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </aside>

      {/* Rechte Spalte: Detailfläche mit 3 Reitern */}
      <div className="lg:col-span-8 space-y-4">
        {!fachDetail ? (
          <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
            Wählen Sie links ein Fach aus, um Fachbilanz, Fachpotenzial, Mehrjahresvorschau und
            Ausschreibungsgrundlagen zu prüfen.
          </div>
        ) : (
          <>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <span className="mr-2 rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800">
                    {fachDetail.fach.kuerzel}
                  </span>
                  <h2 className="inline text-xl font-semibold text-slate-900">
                    {fachDetail.fach.bezeichnung}
                  </h2>
                  {fachDetail.fach.faechergruppe && (
                    <span className="ml-2 text-xs text-slate-500">({fachDetail.fach.faechergruppe})</span>
                  )}
                </div>
                <div className="font-mono text-xs text-slate-600">
                  Gesamt Ist <strong>{formatHours(fachDetail.gesamt_ist_ch)}</strong> / Soll{" "}
                  <strong>{formatHours(fachDetail.gesamt_soll_ch)} Std.</strong>
                </div>
              </div>

              {/* 3 Reiter nach UI/UX-Konzept 4.3 */}
              <div className="mt-4 flex flex-wrap gap-1 border-b border-slate-200">
                {(
                  [
                    ["bilanz", "1. Fachbilanz & Fachpotenzial"],
                    ["vorschau", "2. Mehrjahres-Vorschau & Korridor"],
                    ["ausschreibung", "3. Grundlagen der Ausschreibung"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => oeffne(selectedFachId, id)}
                    className={`-mb-px border-b-2 px-3 py-2 text-xs font-semibold ${
                      activeTab === id
                        ? "border-slate-900 text-slate-900"
                        : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {activeTab === "bilanz" ? (
              <div className="space-y-4">
                {/* Stufenbilanz Sek I / Sek II */}
                <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                  <Tabelle
                    zelle="px-3 py-2.5"
                    kopfClassName="bg-slate-50 font-semibold uppercase tracking-wide text-slate-600"
                    kopf={[
                      "Stufe",
                      "Status",
                      ["Soll", "text-right"],
                      ["Ist", "text-right"],
                      ["Lehrbef.", "text-right"],
                      ["Erlaubnis", "text-right"],
                      ["Praxis", "text-right"],
                      ["Fachfremd", "text-right"],
                      ["Unbesetzt", "text-right"],
                      ["Potenzial*", "text-right"],
                    ]}
                  >
                    {fachDetail.stufen.map((s) => (
                      <tr key={s.aufgabe_id}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{s.stufe || "Gesamt"}</td>
                        <td className="px-3 py-2">
                          <span className={`rounded px-1.5 py-0.5 font-semibold ${AMPEL[s.ampel].farbe}`}>
                            {`${AMPEL[s.ampel].zeichen} ${AMPEL[s.ampel].wort}`}
                          </span>
                        </td>
                        <td className={STUNDEN_ZELLE}>{formatHours(s.soll_ch)}</td>
                        <td className={`${STUNDEN_ZELLE} font-semibold`}>{formatHours(s.ist_ch)}</td>
                        <td className={STUNDEN_ZELLE}>{formatHours(s.lehrbefaehigung_ch)}</td>
                        <td className={STUNDEN_ZELLE}>{formatHours(s.unterrichtserlaubnis_ch)}</td>
                        <td className={STUNDEN_ZELLE}>{formatHours(s.unterrichtspraxis_ch)}</td>
                        <td className={STUNDEN_ZELLE}>
                          <Auffaellig ch={s.fachfremd_ch} farbe="text-amber-900" />
                        </td>
                        <td className={STUNDEN_ZELLE}>
                          <Auffaellig ch={s.unbesetzt_ch} farbe="text-red-800" />
                        </td>
                        <td className={`${STUNDEN_ZELLE} text-slate-700`}>
                          {formatHours(s.fachpotenzial_ch)} ({s.qualifizierte_personen} Pers.)
                        </td>
                      </tr>
                    ))}
                  </Tabelle>
                  <div className="border-t border-slate-100 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                    * <strong>Hinweis Fachpotenzial:</strong> Theoretische Obergrenze aller aktiven Lehrkräfte mit
                    Lehrbefähigung/Erlaubnis – dieselben Deputatsstunden sind zugleich durch Zweitfächer und
                    Anrechnungen gebunden.
                  </div>
                </div>

                {/* Eingesetzte Lehrkräfte im Fach */}
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Im Fach eingesetzte Lehrkräfte ({fachDetail.eingesetzt.length})
                  </h3>
                  {fachDetail.eingesetzt.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">Derzeit keine Lehrkräfte im Fach eingeteilt.</p>
                  ) : (
                    <div className="mt-3 overflow-x-auto">
                      <Tabelle
                        zelle="px-2.5 py-2"
                        kopf={[
                          "Lehrkraft",
                          "Qualifikation",
                          ["Im Fach", "text-right"],
                          "Lerngruppen",
                          "Zweitfach-Bindung",
                          ["Saldo", "text-right"],
                        ]}
                      >
                        {fachDetail.eingesetzt.map((p) => (
                          <tr
                            key={p.person_id}
                            onClick={() => setDrawerPersonId(p.person_id)}
                            className="cursor-pointer hover:bg-slate-50"
                          >
                            <td className="px-2.5 py-2">
                              <Lehrkraftname p={p} />
                              {p.abgang_voraussichtlich && p.abgang_sicherheit !== "rechnerisch" && (
                                <div className="text-[11px] font-medium text-amber-900">
                                  Abgang {p.abgang_voraussichtlich} ({p.abgang_sicherheit})
                                </div>
                              )}
                            </td>
                            <td className={PERSONEN_ZELLE}>
                              {qualifikation(p) || (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-950">
                                  fachfremd
                                </span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900">
                              {formatHours(p.stunden_fach_ch)}
                              <div className="text-[10px] font-normal text-slate-500">
                                Sek I {formatHours(p.stunden_sek1_ch)} · Sek II {formatHours(p.stunden_sek2_ch)}
                              </div>
                            </td>
                            <td className={PERSONEN_ZELLE}>
                              {p.lerngruppen.map((l) => `${l.bezeichnung} (${formatHours(l.stunden_ch)})`).join(", ")}
                            </td>
                            <td className={PERSONEN_ZELLE}>{andereFaecher(p) || "nur dieses Fach"}</td>
                            <td className="px-2.5 py-2 text-right font-mono">{formatHours(p.saldo_ch, true)}</td>
                          </tr>
                        ))}
                      </Tabelle>
                    </div>
                  )}
                </div>

                {/* Zusätzlich qualifizierte Lehrkräfte im Haus */}
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Zusätzlich im Haus qualifiziert, aktuell nicht im Fach eingesetzt (
                    {fachDetail.zusaetzlich_qualifiziert.length})
                  </h3>
                  <p className="mt-1 text-xs text-slate-600">
                    Diese Personen zählen in das Fachpotenzial ein; rechts ist sichtbar, in welchen
                    Zweitfächern ihre Stunden derzeit gebunden sind.
                  </p>
                  {fachDetail.zusaetzlich_qualifiziert.length === 0 ? (
                    <p className="mt-2 text-xs text-slate-500">
                      Alle qualifizierten Lehrkräfte sind bereits in diesem Fach eingesetzt.
                    </p>
                  ) : (
                    <div className="mt-3 overflow-x-auto">
                      <Tabelle
                        zelle="px-2.5 py-2"
                        kopf={[
                          "Lehrkraft",
                          "Qualifikation",
                          "Gebunden in anderen Fächern",
                          ["Soll / Ist", "text-right"],
                          ["Saldo", "text-right"],
                        ]}
                      >
                        {fachDetail.zusaetzlich_qualifiziert.map((p) => (
                          <tr
                            key={p.person_id}
                            onClick={() => setDrawerPersonId(p.person_id)}
                            className="cursor-pointer hover:bg-slate-50"
                          >
                            <td className="px-2.5 py-2">
                              <Lehrkraftname p={p} />
                            </td>
                            <td className={PERSONEN_ZELLE}>{qualifikation(p)}</td>
                            <td className={PERSONEN_ZELLE}>{andereFaecher(p) || "kein Unterricht eingeteilt"}</td>
                            <td className="px-2.5 py-2 text-right font-mono">
                              {formatHours(p.unterrichtssoll_ch)} / {formatHours(p.unterricht_ist_gesamt_ch)}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono">{formatHours(p.saldo_ch, true)}</td>
                          </tr>
                        ))}
                      </Tabelle>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              extraTabContent ?? (
                <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
                  Dieser Reiter wird im nächsten Schritt (Stufe 1b) freigeschaltet.{" "}
                  <Link href={`/faecher?plan=${encodeURIComponent(planId)}&fach=${encodeURIComponent(fachDetail.fach.fach_id)}&tab=bilanz`} className="underline">
                    Zurück zur Fachbilanz
                  </Link>
                </div>
              )
            )}
          </>
        )}
      </div>

      <PersonenSchublade
        personId={drawerPersonId}
        planId={planId}
        varianteId={varianteId}
        onClose={() => setDrawerPersonId(null)}
      />
    </div>
  );
}
