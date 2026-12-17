"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type {
  KonfliktBearbeitungsStatus,
  UvKonfliktErweitert,
  UvWorkspaceDaten,
} from "@fachwerk/fach";

export type AbgleichSicht = "konflikte" | "tafel" | "kurse" | "lehrkraefte";

export function Schritt5Abgleich({
  ws,
  activeSicht,
  onChangeSicht,
  kannSchreiben,
  onOpenLerngruppe,
  onOpenPerson,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  activeSicht: AbgleichSicht;
  onChangeSicht: (s: AbgleichSicht) => void;
  kannSchreiben: boolean;
  onOpenLerngruppe: (lgId: string) => void;
  onOpenPerson: (personId: string) => void;
  onMutateDone: (msg: string) => void;
}) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Sicht 1 Filter & inline Notiz-Editor
  const [kStufeFilter, setKStufeFilter] = useState<"alle" | "blocker" | "entscheiden" | "hinweis">("alle");
  const [kStatusFilter, setKStatusFilter] = useState<"offen_und_klaerung" | "offen" | "in_klaerung" | "geklaert_bleibt_so" | "alle">("offen_und_klaerung");
  const [editKonflikt, setEditKonflikt] = useState<{ key: string; lgId: string | null; status: KonfliktBearbeitungsStatus; notiz: string } | null>(null);

  // Sicht 2 Tafel Tastatureingabe
  const [tafelDrafts, setTafelDrafts] = useState<Record<string, string>>({});
  const tafelRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Sicht 3 Kursliste Filter & Tastatureingabe
  const [kursJg, setKursJg] = useState("");
  const [kursFach, setKursFach] = useState("");
  const [kursStatus, setKursStatus] = useState<"alle" | "unbesetzt" | "konflikt" | "besetzt">("alle");
  const [kursSchiene, setKursSchiene] = useState("");
  const [kursDrafts, setKursDrafts] = useState<Record<string, string>>({});

  // Sicht 4 Lehrkräfte Suche & Sortierung
  const [lkSuche, setLkSuche] = useState("");
  const [lkFachFilter, setLkFachFilter] = useState("");
  const [lkSort, setLkSort] = useState<"frei_zuerst" | "ueberlast_zuerst" | "alphabetisch">("frei_zuerst");

  const personByKrz = useMemo(() => {
    const m = new Map<string, (typeof ws.lehrkraefte)[number]>();
    for (const lk of ws.lehrkraefte) m.set(lk.kuerzel.toUpperCase(), lk);
    return m;
  }, [ws.lehrkraefte]);

  const gefilterteKonflikte = useMemo(() => {
    return ws.konflikte.filter((k) => {
      if (kStufeFilter !== "alle" && k.stufe !== kStufeFilter) return false;
      if (kStatusFilter === "offen_und_klaerung") return k.status !== "geklaert_bleibt_so";
      if (kStatusFilter !== "alle") return k.status === kStatusFilter;
      return true;
    });
  }, [ws.konflikte, kStufeFilter, kStatusFilter]);

  const kursJahrgaenge = useMemo(
    () => [...new Set(ws.kurse.map((k) => k.jahrgang))].sort((a, b) => a.localeCompare(b, "de", { numeric: true })),
    [ws.kurse],
  );
  const kursSchienen = useMemo(
    () => [...new Set(ws.kurse.map((k) => k.schiene).filter((s): s is string => Boolean(s)))].sort(),
    [ws.kurse],
  );
  const gefilterteKurse = useMemo(() => {
    return ws.kurse.filter((k) => {
      if (kursJg && k.jahrgang !== kursJg) return false;
      if (kursFach && k.fach_id !== kursFach) return false;
      if (kursSchiene && k.schiene !== kursSchiene) return false;
      if (kursStatus === "unbesetzt") return !k.wirksam;
      if (kursStatus === "konflikt") return k.konflikte_anzahl > 0;
      if (kursStatus === "besetzt") return Boolean(k.wirksam);
      return true;
    });
  }, [ws.kurse, kursJg, kursFach, kursSchiene, kursStatus]);

  const gefilterteLehrkraefte = useMemo(() => {
    const q = lkSuche.trim().toLowerCase();
    const list = ws.lehrkraefte.filter((lk) => {
      if (q && !`${lk.kuerzel} ${lk.name} ${lk.vorname}`.toLowerCase().includes(q)) return false;
      if (lkFachFilter) {
        const qual = lk.qualifikationen_je_fach[lkFachFilter];
        const imFach = lk.einsatz_je_fach.some((e) => e.fach_id === lkFachFilter);
        if (!qual && !imFach) return false;
      }
      return true;
    });
    if (lkSort === "frei_zuerst") {
      return [...list].sort((a, b) => a.saldo_aktiv_ch - b.saldo_aktiv_ch || a.kuerzel.localeCompare(b.kuerzel, "de"));
    }
    if (lkSort === "ueberlast_zuerst") {
      return [...list].sort((a, b) => b.saldo_aktiv_ch - a.saldo_aktiv_ch || a.kuerzel.localeCompare(b.kuerzel, "de"));
    }
    return [...list].sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));
  }, [ws.lehrkraefte, lkSuche, lkFachFilter, lkSort]);

  async function saveQuickKuerzel(lgId: string, rawKrz: string, clearDraft: () => void) {
    const krz = rawKrz.trim().toUpperCase();
    if (!krz) return;
    const p = personByKrz.get(krz);
    if (!p) {
      setErr(`Kürzel „${krz}“ nicht im Kollegium gefunden.`);
      return;
    }
    setErr(null);
    setBusyKey(lgId);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "entscheidung_speichern",
          plan_id: ws.plan.plan_id,
          lerngruppe_id: lgId,
          unteraktion: "setzen",
          person_id: p.person_id,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Direkteingabe fehlgeschlagen.");
        return;
      }
      clearDraft();
      onMutateDone(`Zuteilung auf ${p.kuerzel} gespeichert (Strg+Z macht rückgängig).`);
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  function handleTafelKeyNav(rIdx: number, cIdx: number, lgId: string, val: string, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      if (val.trim()) {
        void saveQuickKuerzel(lgId, val, () =>
          setTafelDrafts((prev) => {
            const next = { ...prev };
            delete next[lgId];
            return next;
          }),
        );
      }
      const nextR = Math.min(ws.tafel.klassen.length - 1, rIdx + 1);
      tafelRefs.current[`${nextR}:${cIdx}`]?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      tafelRefs.current[`${Math.min(ws.tafel.klassen.length - 1, rIdx + 1)}:${cIdx}`]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      tafelRefs.current[`${Math.max(0, rIdx - 1)}:${cIdx}`]?.focus();
    } else if (e.key === "ArrowRight" && e.currentTarget.selectionStart === e.currentTarget.value.length) {
      e.preventDefault();
      tafelRefs.current[`${rIdx}:${Math.min(ws.tafel.faecher.length - 1, cIdx + 1)}`]?.focus();
    } else if (e.key === "ArrowLeft" && e.currentTarget.selectionStart === 0) {
      e.preventDefault();
      tafelRefs.current[`${rIdx}:${Math.max(0, cIdx - 1)}`]?.focus();
    }
  }

  async function saveKonfliktStatusNow(
    k: UvKonfliktErweitert,
    status: KonfliktBearbeitungsStatus,
    notiz: string | null,
  ) {
    setErr(null);
    setBusyKey(k.konflikt_key);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "konflikt_status",
          plan_id: ws.plan.plan_id,
          konflikt_key: k.konflikt_key,
          lerngruppe_id: k.lerngruppe_id ?? null,
          status,
          notiz,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Status konnte nicht gespeichert werden.");
        return;
      }
      setEditKonflikt(null);
      onMutateDone("Punkt-Status gespeichert.");
      router.refresh();
    } finally {
      setBusyKey(null);
    }
  }

  const darfSchreibenHaupt = kannSchreiben && !ws.ist_variante;

  return (
    <div className="space-y-4">
      {/* 4 Sichten Tabs (ersetzen die leere 80×20-Kreuztabelle) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2">
        <div role="tablist" aria-label="Abgleich-Sichten" className="flex flex-wrap gap-1 text-xs">
          {(
            [
              {
                id: "konflikte" as const,
                label: `1. Offene Punkte (🔴 ${ws.konflikt_zaehler.blocker_offen} · 🟠 ${ws.konflikt_zaehler.entscheiden_offen})`,
              },
              {
                id: "tafel" as const,
                label: `2. Tafel Klassen × Fächer (${ws.tafel.klassen.length} × ${ws.tafel.faecher.length})`,
              },
              { id: "kurse" as const, label: `3. Kursliste (${ws.kurse.length})` },
              { id: "lehrkraefte" as const, label: `4. Lehrkräfte mit Saldo (${ws.lehrkraefte.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeSicht === tab.id}
              onClick={() => onChangeSicht(tab.id)}
              className={`rounded px-3 py-1.5 font-medium ${
                activeSicht === tab.id
                  ? "bg-slate-900 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="px-2 text-[11px] text-slate-500">
          Klick auf jede Lerngruppe oder Person öffnet die Schublade
        </span>
      </div>

      {err && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
          {err}
        </div>
      )}

      {/* SICHT 1: Offene Punkte in 3 Dringlichkeitsstufen mit Status */}
      {activeSicht === "konflikte" && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ["alle", `Alle (${ws.konflikte.length})`],
                  ["blocker", `🔴 Blocker (${ws.konflikte.filter((k) => k.stufe === "blocker").length})`],
                  ["entscheiden", `🟠 Zu entscheiden (${ws.konflikte.filter((k) => k.stufe === "entscheiden").length})`],
                  ["hinweis", `🟡 Hinweise (${ws.konflikte.filter((k) => k.stufe === "hinweis").length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setKStufeFilter(id)}
                  className={`rounded border px-2.5 py-1 font-medium ${
                    kStufeFilter === id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <select
              aria-label="Statusfilter offene Punkte"
              value={kStatusFilter}
              onChange={(e) => setKStatusFilter(e.target.value as typeof kStatusFilter)}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="offen_und_klaerung">Offen & in Klärung</option>
              <option value="offen">Nur offen</option>
              <option value="in_klaerung">In Klärung ({ws.konflikt_zaehler.in_klaerung})</option>
              <option value="geklaert_bleibt_so">Geklärt, bleibt so ({ws.konflikt_zaehler.geklaert})</option>
              <option value="alle">Alle Status</option>
            </select>
          </div>

          {gefilterteKonflikte.length === 0 ? (
            <p className="py-6 text-center text-xs text-emerald-800">
              Keine Einträge für diesen Filter.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {gefilterteKonflikte.map((k) => {
                const badge =
                  k.stufe === "blocker"
                    ? { cls: "bg-red-100 text-red-900", label: "🔴 Blocker" }
                    : k.stufe === "entscheiden"
                      ? { cls: "bg-amber-100 text-amber-950", label: "🟠 Entscheiden" }
                      : { cls: "bg-yellow-100 text-yellow-900", label: "🟡 Hinweis" };
                const isEditing = editKonflikt?.key === k.konflikt_key;

                return (
                  <li key={k.konflikt_key} className="py-2.5 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          {k.status === "in_klaerung" && (
                            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900">
                              In Klärung
                            </span>
                          )}
                          {k.status === "geklaert_bleibt_so" && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                              ✓ Geklärt, bleibt so
                            </span>
                          )}
                          <span className="text-slate-900">{k.text}</span>
                        </div>
                        {k.notiz && (
                          <div className="text-[11px] text-slate-600 pl-1">
                            Notiz: <em>„{k.notiz}“</em>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {k.lerngruppe_id && (
                          <button
                            type="button"
                            onClick={() => onOpenLerngruppe(k.lerngruppe_id!)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
                          >
                            Lerngruppe öffnen
                          </button>
                        )}
                        {k.person_id && (
                          <button
                            type="button"
                            onClick={() => onOpenPerson(k.person_id!)}
                            className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
                          >
                            {k.person_kuerzel ?? "Person"} öffnen
                          </button>
                        )}
                        {darfSchreibenHaupt && (
                          <button
                            type="button"
                            onClick={() =>
                              setEditKonflikt(
                                isEditing
                                  ? null
                                  : {
                                      key: k.konflikt_key,
                                      lgId: k.lerngruppe_id ?? null,
                                      status: k.status === "offen" ? "geklaert_bleibt_so" : k.status,
                                      notiz: k.notiz ?? "",
                                    },
                              )
                            }
                            className="rounded border border-blue-200 bg-blue-50 px-2 py-1 font-medium text-blue-900 hover:bg-blue-100"
                          >
                            Status / Notiz
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditing && editKonflikt && (
                      <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2">
                        <select
                          value={editKonflikt.status}
                          onChange={(e) =>
                            setEditKonflikt({
                              ...editKonflikt,
                              status: e.target.value as KonfliktBearbeitungsStatus,
                            })
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="offen">Offen</option>
                          <option value="in_klaerung">In Klärung</option>
                          <option value="geklaert_bleibt_so">Geklärt, bleibt so</option>
                        </select>
                        <input
                          type="text"
                          value={editKonflikt.notiz}
                          onChange={(e) => setEditKonflikt({ ...editKonflikt, notiz: e.target.value })}
                          placeholder="Sachliche Kurzbegründung (z. B. Ausgleich im 2. HJ; wird nach Planjahr gelöscht)"
                          className="flex-1 min-w-52 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busyKey === k.konflikt_key}
                          onClick={() => saveKonfliktStatusNow(k, editKonflikt.status, editKonflikt.notiz)}
                          className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800"
                        >
                          Speichern
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* SICHT 2: Tafel Klassen × Fächer (Sek I) mit Tastatureingabe */}
      {activeSicht === "tafel" && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              <strong>Tastaturbedienung:</strong> Kürzel direkt in eine Zelle tippen und mit{" "}
              <kbd className="rounded bg-slate-100 px-1 font-mono">Enter</kbd> speichern; mit Pfeiltasten
              navigieren. Klick auf das Symbol <code>⋯</code> öffnet die Lerngruppen-Schublade.
            </span>
            <span className="font-mono text-[11px]">
              Legende: 🔴 Blocker · 🟠 Entscheiden · 📌 Vorbelegt
            </span>
          </div>

          {ws.tafel.klassen.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              Keine Sek-I-Klassenverbandsgruppen im aktiven Halbjahr vorhanden.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 text-slate-700">
                    <th className="sticky left-0 z-10 border border-slate-200 bg-slate-100 px-2.5 py-2 text-left font-semibold">
                      Klasse
                    </th>
                    {ws.tafel.faecher.map((f) => (
                      <th
                        key={f.fach_id}
                        title={f.bezeichnung}
                        className="border border-slate-200 px-2 py-2 text-center font-mono font-semibold"
                      >
                        {f.kuerzel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ws.tafel.klassen.map((kl, rIdx) => (
                    <tr key={kl} className="hover:bg-slate-50/50">
                      <td className="sticky left-0 z-10 border border-slate-200 bg-white px-2.5 py-1.5 font-mono font-semibold text-slate-900">
                        {kl}
                      </td>
                      {ws.tafel.faecher.map((f, cIdx) => {
                        const lgs = ws.tafel.zellen[`${kl}::${f.fach_id}`] ?? [];
                        if (lgs.length === 0) {
                          return (
                            <td
                              key={f.fach_id}
                              className="border border-slate-200 bg-slate-50/60 px-1.5 py-1 text-center text-slate-300"
                            >
                              ·
                            </td>
                          );
                        }
                        const lg = lgs[0]!;
                        const draft = tafelDrafts[lg.lerngruppe_id];
                        const displayVal = draft !== undefined ? draft : (lg.wirksam?.person_kuerzel ?? "");
                        const cellBg =
                          lg.konflikt_stufe === "blocker"
                            ? "bg-red-50"
                            : lg.konflikt_stufe === "entscheiden"
                              ? "bg-amber-50"
                              : lg.wirksam_ebene === "Vorbelegung der Schulleitung"
                                ? "bg-amber-50/40"
                                : "bg-white";
                        return (
                          <td
                            key={f.fach_id}
                            className={`border border-slate-200 px-1 py-1 ${cellBg}`}
                          >
                            <div className="flex items-center gap-0.5">
                              {darfSchreibenHaupt && !lg.fach_gesperrt ? (
                                <input
                                  ref={(el) => {
                                    tafelRefs.current[`${rIdx}:${cIdx}`] = el;
                                  }}
                                  type="text"
                                  value={displayVal}
                                  disabled={busyKey === lg.lerngruppe_id}
                                  aria-label={`${kl} ${f.kuerzel} (${formatHours(lg.wochenstunden_ch)} Std.)`}
                                  onChange={(e) =>
                                    setTafelDrafts((prev) => ({
                                      ...prev,
                                      [lg.lerngruppe_id]: e.target.value.toUpperCase(),
                                    }))
                                  }
                                  onKeyDown={(e) => handleTafelKeyNav(rIdx, cIdx, lg.lerngruppe_id, displayVal, e)}
                                  className="w-12 rounded border border-transparent bg-transparent px-1 py-0.5 text-center font-mono text-xs font-semibold uppercase focus:border-blue-500 focus:bg-white focus:outline-none"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onOpenLerngruppe(lg.lerngruppe_id)}
                                  className="w-12 text-center font-mono font-semibold text-slate-900 hover:underline"
                                >
                                  {lg.wirksam?.person_kuerzel ?? "—"}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => onOpenLerngruppe(lg.lerngruppe_id)}
                                title={`${kl} ${f.bezeichnung} (${formatHours(lg.wochenstunden_ch)} Std.) – Schublade öffnen`}
                                className="rounded px-1 text-[10px] text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                              >
                                {lg.konflikt_stufe === "blocker"
                                  ? "🔴"
                                  : lg.konflikt_stufe === "entscheiden"
                                    ? "🟠"
                                    : lg.vorbelegung && !lg.entscheidung
                                      ? "📌"
                                      : "⋯"}
                              </button>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SICHT 3: Kursliste (Sek II, WP, Religion, 2. FS, Kooperationen) */}
      {activeSicht === "kurse" && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Jahrgang filtern"
              value={kursJg}
              onChange={(e) => setKursJg(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            >
              <option value="">Alle Jahrgänge</option>
              {kursJahrgaenge.map((jg) => (
                <option key={jg} value={jg}>
                  Jg. {jg}
                </option>
              ))}
            </select>
            <select
              aria-label="Fach filtern"
              value={kursFach}
              onChange={(e) => setKursFach(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            >
              <option value="">Alle Fächer</option>
              {ws.faecher.map((f) => (
                <option key={f.fach_id} value={f.fach_id}>
                  {f.kuerzel} – {f.bezeichnung}
                </option>
              ))}
            </select>
            <select
              aria-label="Status filtern"
              value={kursStatus}
              onChange={(e) => setKursStatus(e.target.value as typeof kursStatus)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            >
              <option value="alle">Alle Status ({ws.kurse.length})</option>
              <option value="unbesetzt">Unbesetzt</option>
              <option value="konflikt">Mit offenem Punkt</option>
              <option value="besetzt">Besetzt</option>
            </select>
            {kursSchienen.length > 0 && (
              <select
                aria-label="Schiene filtern"
                value={kursSchiene}
                onChange={(e) => setKursSchiene(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1"
              >
                <option value="">Alle Schienen</option>
                {kursSchienen.map((s) => (
                  <option key={s} value={s}>
                    Schiene {s}
                  </option>
                ))}
              </select>
            )}
            <span className="ml-auto text-slate-500">{gefilterteKurse.length} Kurse angezeigt</span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-2">Jg.</th>
                  <th className="px-2.5 py-2">Fach</th>
                  <th className="px-2.5 py-2">Kurs</th>
                  <th className="px-2.5 py-2">Kursart</th>
                  <th className="px-2.5 py-2 text-right">Std.</th>
                  <th className="px-2.5 py-2">Schiene</th>
                  <th className="px-2.5 py-2">Vorjahr</th>
                  <th className="px-2.5 py-2">Lehrkraft (Tastatur)</th>
                  <th className="px-2.5 py-2">Ebene / Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gefilterteKurse.map((k) => {
                  const draft = kursDrafts[k.lerngruppe_id];
                  const val = draft !== undefined ? draft : (k.wirksam?.person_kuerzel ?? "");
                  return (
                    <tr
                      key={k.lerngruppe_id}
                      className={
                        k.konflikt_stufe === "blocker"
                          ? "bg-red-50/50"
                          : k.konflikt_stufe === "entscheiden"
                            ? "bg-amber-50/40"
                            : "hover:bg-slate-50/60"
                      }
                    >
                      <td className="px-2.5 py-1.5 font-mono">{k.jahrgang}</td>
                      <td className="px-2.5 py-1.5 font-mono font-semibold">{k.fach_kuerzel}</td>
                      <td className="px-2.5 py-1.5 font-medium text-slate-900">
                        <button
                          type="button"
                          onClick={() => onOpenLerngruppe(k.lerngruppe_id)}
                          className="hover:underline text-left"
                        >
                          {k.bezeichnung}
                        </button>
                      </td>
                      <td className="px-2.5 py-1.5 text-slate-600">{k.kursart}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(k.wochenstunden_ch)}</td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-600">{k.schiene ?? "–"}</td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-500">{k.vorgaenger_kuerzel ?? "–"}</td>
                      <td className="px-2.5 py-1.5">
                        {darfSchreibenHaupt && !k.fach_gesperrt ? (
                          <input
                            type="text"
                            value={val}
                            disabled={busyKey === k.lerngruppe_id}
                            aria-label={`Lehrkraft für Kurs ${k.bezeichnung}`}
                            onChange={(e) =>
                              setKursDrafts((prev) => ({
                                ...prev,
                                [k.lerngruppe_id]: e.target.value.toUpperCase(),
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveQuickKuerzel(k.lerngruppe_id, val, () =>
                                  setKursDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[k.lerngruppe_id];
                                    return next;
                                  }),
                                );
                              }
                            }}
                            placeholder="Kürzel + ↵"
                            className="w-24 rounded border border-slate-300 bg-white px-2 py-0.5 font-mono uppercase"
                          />
                        ) : (
                          <span className="font-mono font-semibold">{k.wirksam?.person_kuerzel ?? "unbesetzt"}</span>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenLerngruppe(k.lerngruppe_id)}
                          className="text-blue-700 hover:underline"
                        >
                          {k.konflikt_stufe === "blocker"
                            ? "🔴 Blocker"
                            : k.konflikt_stufe === "entscheiden"
                              ? "🟠 Prüfen"
                              : k.wirksam_ebene === "Entscheidung der Schulleitung"
                                ? "SL"
                                : k.wirksam_ebene === "Vorbelegung der Schulleitung"
                                  ? "📌 Vorbel."
                                  : k.wirksam_ebene
                                    ? "FS"
                                    : "Offen"}{" "}
                          →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SICHT 4: Lehrkräfte mit Saldo (sortierbar nach freien Stunden!) */}
      {activeSicht === "lehrkraefte" && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="search"
              value={lkSuche}
              onChange={(e) => setLkSuche(e.target.value)}
              placeholder="Kürzel oder Name suchen…"
              className="rounded border border-slate-300 px-2.5 py-1 text-xs"
            />
            <select
              aria-label="Nach Fach filtern"
              value={lkFachFilter}
              onChange={(e) => setLkFachFilter(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            >
              <option value="">Alle Fächer</option>
              {ws.faecher.map((f) => (
                <option key={f.fach_id} value={f.fach_id}>
                  Qualifiziert / eingesetzt in {f.kuerzel} ({f.bezeichnung})
                </option>
              ))}
            </select>
            <div className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5">
              {(
                [
                  ["frei_zuerst", "Freie Stunden zuerst"],
                  ["ueberlast_zuerst", "Überlast zuerst"],
                  ["alphabetisch", "A–Z"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLkSort(id)}
                  className={`rounded px-2 py-0.5 font-medium ${
                    lkSort === id ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="ml-auto text-slate-500">{gefilterteLehrkraefte.length} Personen</span>
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-2">Lehrkraft</th>
                  <th className="px-2.5 py-2">Fächeraufteilung</th>
                  <th className="px-2.5 py-2 text-right">Soll</th>
                  <th className="px-2.5 py-2 text-right">Ist 1. HJ</th>
                  <th className="px-2.5 py-2 text-right">Ist 2. HJ</th>
                  <th className="px-2.5 py-2 text-right">Saldo (aktiv)</th>
                  <th className="px-2.5 py-2 text-right">Ø Jahr</th>
                  <th className="px-2.5 py-2">Eckdaten</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gefilterteLehrkraefte.map((lk) => {
                  const saldoCls =
                    Math.abs(lk.saldo_aktiv_ch) > ws.saldo_blocker_ch
                      ? "font-bold text-red-800"
                      : lk.saldo_aktiv_ch < -ws.saldo_toleranz_ch
                        ? "font-semibold text-blue-800"
                        : lk.saldo_aktiv_ch > ws.saldo_toleranz_ch
                          ? "font-semibold text-amber-900"
                          : "text-emerald-800";
                  return (
                    <tr key={lk.person_id} className="hover:bg-slate-50/70">
                      <td className="px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => onOpenPerson(lk.person_id)}
                          className="text-left hover:underline"
                        >
                          <span className="font-mono font-semibold text-slate-900">{lk.kuerzel}</span>{" "}
                          <span className="text-slate-700">{lk.name}</span>
                          {lk.ist_platzhalter && (
                            <span className="ml-1 rounded bg-purple-100 px-1 text-[10px] text-purple-900">
                              N.N.
                            </span>
                          )}
                        </button>
                      </td>
                      <td className="px-2.5 py-2 font-mono text-slate-700">
                        {lk.einsatz_je_fach.length > 0
                          ? lk.einsatz_je_fach
                              .map((e) => `${e.kuerzel} ${(e.stunden_ch / 100).toFixed(e.stunden_ch % 100 === 0 ? 0 : 1)}`)
                              .join(" · ")
                          : "–"}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono">{formatHours(lk.soll_ch)}</td>
                      <td className="px-2.5 py-2 text-right font-mono">{formatHours(lk.ist_hj1_ch)}</td>
                      <td className="px-2.5 py-2 text-right font-mono">{formatHours(lk.ist_hj2_ch)}</td>
                      <td className={`px-2.5 py-2 text-right font-mono ${saldoCls}`}>
                        {formatHours(lk.saldo_aktiv_ch, true)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono text-slate-600">
                        {formatHours(lk.saldo_jahresdurchschnitt_ch, true)}
                      </td>
                      <td className="px-2.5 py-2">
                        <div className="flex flex-wrap gap-1 text-[10px]">
                          {lk.teilzeit && (
                            <span className="rounded bg-blue-100 px-1.5 py-0.5 text-blue-900">TZ</span>
                          )}
                          {lk.korrekturgruppen > 0 && (
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">
                              {lk.korrekturgruppen} Korr.
                            </span>
                          )}
                          {lk.ruecksprache_hinweis && (
                            <span className="rounded bg-slate-200 px-1.5 py-0.5 font-medium text-slate-800">
                              Rücksprache
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
