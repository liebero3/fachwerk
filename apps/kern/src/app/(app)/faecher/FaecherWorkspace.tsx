"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { FachbilanzZeile, FachDetailDaten } from "@fachwerk/fach";
import { PersonenSchublade } from "@/components/PersonenSchublade";

interface FachListeItem {
  fach_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  soll_ch: number;
  ist_ch: number;
  fachfremd_ch: number;
  unbesetzt_ch: number;
  ampel: "kritisch" | "hinweis" | "ok";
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
  activeTab: "bilanz" | "vorschau" | "ausschreibung";
  extraTabContent?: React.ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [ampelFilter, setAmpelFilter] = useState<"alle" | "kritisch" | "hinweis">("alle");
  const [query, setQuery] = useState("");
  const [drawerPersonId, setDrawerPersonId] = useState<string | null>(null);
  const [drawerShowAbgang, setDrawerShowAbgang] = useState(false);

  // Fächer über Sek I + Sek II für die linke Fachliste verdichten (Ausnahmen zuerst)
  const fachListe = useMemo<FachListeItem[]>(() => {
    const map = new Map<string, FachListeItem>();
    const prio = { kritisch: 0, hinweis: 1, ok: 2 };
    for (const z of bilanzZeilen) {
      const prev = map.get(z.fach_id);
      if (!prev) {
        map.set(z.fach_id, {
          fach_id: z.fach_id,
          fach_kuerzel: z.fach_kuerzel,
          fach_bezeichnung: z.fach_bezeichnung,
          soll_ch: z.soll_ch,
          ist_ch: z.ist_ch,
          fachfremd_ch: z.fachfremd_ch,
          unbesetzt_ch: z.unbesetzt_ch,
          ampel: z.ampel,
        });
      } else {
        prev.soll_ch += z.soll_ch;
        prev.ist_ch += z.ist_ch;
        prev.fachfremd_ch += z.fachfremd_ch;
        prev.unbesetzt_ch += z.unbesetzt_ch;
        if (prio[z.ampel] < prio[prev.ampel]) prev.ampel = z.ampel;
      }
    }
    const q = query.trim().toLowerCase();
    return [...map.values()]
      .filter((f) => (ampelFilter === "alle" ? true : f.ampel === ampelFilter))
      .filter((f) =>
        !q
          ? true
          : f.fach_kuerzel.toLowerCase().includes(q) || f.fach_bezeichnung.toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          prio[a.ampel] - prio[b.ampel] ||
          b.unbesetzt_ch - a.unbesetzt_ch ||
          b.fachfremd_ch - a.fachfremd_ch ||
          a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de"),
      );
  }, [bilanzZeilen, ampelFilter, query]);

  function selectFach(fachId: string) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("plan", planId);
    if (varianteId) params.set("variante", varianteId);
    params.set("fach", fachId);
    router.push(`/faecher?${params.toString()}`);
  }

  function selectTab(tab: "bilanz" | "vorschau" | "ausschreibung") {
    const params = new URLSearchParams(searchParams.toString());
    params.set("plan", planId);
    if (varianteId) params.set("variante", varianteId);
    if (selectedFachId) params.set("fach", selectedFachId);
    params.set("tab", tab);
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
              const badge =
                f.ampel === "kritisch"
                  ? { cls: "bg-red-100 text-red-900", sym: "▲" }
                  : f.ampel === "hinweis"
                    ? { cls: "bg-amber-100 text-amber-950", sym: "●" }
                    : { cls: "bg-emerald-100 text-emerald-900", sym: "✓" };
              return (
                <li key={f.fach_id}>
                  <button
                    type="button"
                    onClick={() => selectFach(f.fach_id)}
                    className={`w-full px-3 py-2.5 text-left transition ${
                      active ? "bg-slate-900 text-white" : "hover:bg-slate-50 text-slate-900"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded text-[11px] font-bold ${
                            active ? "bg-white/20 text-white" : badge.cls
                          }`}
                        >
                          {badge.sym}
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
                    onClick={() => selectTab(id)}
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
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50 font-semibold uppercase tracking-wide text-slate-600">
                      <tr>
                        <th className="px-3 py-2.5">Stufe</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Soll</th>
                        <th className="px-3 py-2.5 text-right">Ist</th>
                        <th className="px-3 py-2.5 text-right">Lehrbef.</th>
                        <th className="px-3 py-2.5 text-right">Erlaubnis</th>
                        <th className="px-3 py-2.5 text-right">Praxis</th>
                        <th className="px-3 py-2.5 text-right">Fachfremd</th>
                        <th className="px-3 py-2.5 text-right">Unbesetzt</th>
                        <th className="px-3 py-2.5 text-right">Potenzial*</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {fachDetail.stufen.map((s) => {
                        const badge =
                          s.ampel === "kritisch"
                            ? { cls: "bg-red-100 text-red-900", label: "▲ Kritisch" }
                            : s.ampel === "hinweis"
                              ? { cls: "bg-amber-100 text-amber-950", label: "● Hinweis" }
                              : { cls: "bg-emerald-100 text-emerald-900", label: "✓ Versorgt" };
                        return (
                          <tr key={s.aufgabe_id}>
                            <td className="px-3 py-2 font-semibold text-slate-900">{s.stufe || "Gesamt"}</td>
                            <td className="px-3 py-2">
                              <span className={`rounded px-1.5 py-0.5 font-semibold ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatHours(s.soll_ch)}</td>
                            <td className="px-3 py-2 text-right font-mono font-semibold">
                              {formatHours(s.ist_ch)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">{formatHours(s.lehrbefaehigung_ch)}</td>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatHours(s.unterrichtserlaubnis_ch)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              {formatHours(s.unterrichtspraxis_ch)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              <span className={s.fachfremd_ch > 0 ? "font-semibold text-amber-900" : "text-slate-400"}>
                                {formatHours(s.fachfremd_ch)}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono">
                              <span className={s.unbesetzt_ch > 0 ? "font-semibold text-red-800" : "text-slate-400"}>
                                {formatHours(s.unbesetzt_ch)}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono text-slate-700">
                              {formatHours(s.fachpotenzial_ch)} ({s.qualifizierte_personen} Pers.)
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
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
                      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2">Lehrkraft</th>
                            <th className="px-2.5 py-2">Qualifikation</th>
                            <th className="px-2.5 py-2 text-right">Im Fach</th>
                            <th className="px-2.5 py-2">Lerngruppen</th>
                            <th className="px-2.5 py-2">Zweitfach-Bindung</th>
                            <th className="px-2.5 py-2 text-right">Saldo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {fachDetail.eingesetzt.map((p) => (
                            <tr
                              key={p.person_id}
                              onClick={() => {
                                setDrawerShowAbgang(false);
                                setDrawerPersonId(p.person_id);
                              }}
                              className="cursor-pointer hover:bg-slate-50"
                            >
                              <td className="px-2.5 py-2">
                                <span className="font-mono font-semibold text-slate-900">{p.kuerzel}</span>{" "}
                                <span className="text-slate-700">{p.name}</span>
                                {p.abgang_voraussichtlich && p.abgang_sicherheit !== "rechnerisch" && (
                                  <div className="text-[11px] font-medium text-amber-900">
                                    Abgang {p.abgang_voraussichtlich} ({p.abgang_sicherheit})
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600">
                                {p.rang_sek2 ? `Sek II: ${p.rang_sek2}` : ""}
                                {p.rang_sek2 && p.rang_sek1 ? " · " : ""}
                                {p.rang_sek1 ? `Sek I: ${p.rang_sek1}` : ""}
                                {!p.rang_sek1 && !p.rang_sek2 && (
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
                              <td className="px-2.5 py-2 text-slate-600">
                                {p.lerngruppen
                                  .map((l) => `${l.bezeichnung} (${formatHours(l.stunden_ch)})`)
                                  .join(", ")}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600">
                                {p.andere_faecher.length > 0
                                  ? p.andere_faecher
                                      .map((a) => `${a.kuerzel} ${formatHours(a.stunden_ch)}`)
                                      .join(" · ")
                                  : "nur dieses Fach"}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono">
                                {formatHours(p.saldo_ch, true)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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
                      <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-2.5 py-2">Lehrkraft</th>
                            <th className="px-2.5 py-2">Qualifikation</th>
                            <th className="px-2.5 py-2">Gebunden in anderen Fächern</th>
                            <th className="px-2.5 py-2 text-right">Soll / Ist</th>
                            <th className="px-2.5 py-2 text-right">Saldo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {fachDetail.zusaetzlich_qualifiziert.map((p) => (
                            <tr
                              key={p.person_id}
                              onClick={() => {
                                setDrawerShowAbgang(false);
                                setDrawerPersonId(p.person_id);
                              }}
                              className="cursor-pointer hover:bg-slate-50"
                            >
                              <td className="px-2.5 py-2">
                                <span className="font-mono font-semibold text-slate-900">{p.kuerzel}</span>{" "}
                                <span className="text-slate-700">{p.name}</span>
                              </td>
                              <td className="px-2.5 py-2 text-slate-600">
                                {p.rang_sek2 ? `Sek II: ${p.rang_sek2}` : ""}
                                {p.rang_sek2 && p.rang_sek1 ? " · " : ""}
                                {p.rang_sek1 ? `Sek I: ${p.rang_sek1}` : ""}
                              </td>
                              <td className="px-2.5 py-2 text-slate-600">
                                {p.andere_faecher.length > 0
                                  ? p.andere_faecher
                                      .map((a) => `${a.kuerzel} ${formatHours(a.stunden_ch)}`)
                                      .join(" · ")
                                  : "kein Unterricht eingeteilt"}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono">
                                {formatHours(p.unterrichtssoll_ch)} / {formatHours(p.unterricht_ist_gesamt_ch)}
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono">
                                {formatHours(p.saldo_ch, true)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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
        initialShowAbgang={drawerShowAbgang}
        onClose={() => setDrawerPersonId(null)}
      />
    </div>
  );
}
