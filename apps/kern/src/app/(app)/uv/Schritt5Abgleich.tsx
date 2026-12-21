"use client";

import { useMemo, useRef, useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type {
  KonfliktBearbeitungsStatus,
  UvKonfliktErweitert,
  UvLerngruppeZeile,
  UvWorkspaceDaten,
} from "@fachwerk/fach";

import { Fehlermeldung, Tabelle } from "@/components/ui";
import { Auswahl, lehrkraefteNachKuerzel, Umschalter, useUvAktion } from "./uv-bausteine";

type StatusFilter = "offen_und_klaerung" | "alle" | KonfliktBearbeitungsStatus;

const STUFEN_MARKE = {
  blocker: { cls: "bg-red-100 text-red-900", label: "🔴 Blocker" },
  entscheiden: { cls: "bg-amber-100 text-amber-950", label: "🟠 Entscheiden" },
  hinweis: { cls: "bg-yellow-100 text-yellow-900", label: "🟡 Hinweis" },
};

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
  const { busyKey, err, setErr, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);

  // Sicht 1 Filter & inline Notiz-Editor
  const [kStufeFilter, setKStufeFilter] = useState<"alle" | "blocker" | "entscheiden" | "hinweis">("alle");
  const [kStatusFilter, setKStatusFilter] = useState<StatusFilter>("offen_und_klaerung");
  const [editKonflikt, setEditKonflikt] = useState<{ key: string; status: KonfliktBearbeitungsStatus; notiz: string } | null>(null);

  // Sichten 2 und 3: noch nicht gespeicherte Kürzel je Lerngruppe (`null` = Eingabe verworfen)
  const [entwuerfe, setEntwuerfe] = useState<Record<string, string | null>>({});
  const setzeEntwurf = (lgId: string, krz: string | null) => setEntwuerfe((alt) => ({ ...alt, [lgId]: krz }));
  const tafelRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Sicht 3 Kursliste Filter
  const [kursJg, setKursJg] = useState("");
  const [kursFach, setKursFach] = useState("");
  const [kursStatus, setKursStatus] = useState<"alle" | "unbesetzt" | "konflikt" | "besetzt">("alle");
  const [kursSchiene, setKursSchiene] = useState("");

  // Sicht 4 Lehrkräfte Suche & Sortierung
  const [lkSuche, setLkSuche] = useState("");
  const [lkFachFilter, setLkFachFilter] = useState("");
  const [lkSort, setLkSort] = useState<"frei_zuerst" | "ueberlast_zuerst" | "alphabetisch">("frei_zuerst");

  const personByKrz = useMemo(() => lehrkraefteNachKuerzel(ws), [ws]);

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
    const richtung = { frei_zuerst: 1, ueberlast_zuerst: -1, alphabetisch: 0 }[lkSort];
    return list.sort(
      (a, b) => richtung * (a.saldo_aktiv_ch - b.saldo_aktiv_ch) || a.kuerzel.localeCompare(b.kuerzel, "de"),
    );
  }, [ws.lehrkraefte, lkSuche, lkFachFilter, lkSort]);

  async function saveQuickKuerzel(lgId: string, rawKrz: string) {
    const krz = rawKrz.trim().toUpperCase();
    if (!krz) return;
    const p = personByKrz.get(krz);
    if (!p) {
      setErr(`Kürzel „${krz}“ nicht im Kollegium gefunden.`);
      return;
    }
    const ok = await sendeUv(
      "entscheidung_speichern",
      { lerngruppe_id: lgId, unteraktion: "setzen", person_id: p.person_id },
      {
        key: lgId,
        fehler: "Direkteingabe fehlgeschlagen.",
        erfolg: `Zuteilung auf ${p.kuerzel} gespeichert (Strg+Z macht rückgängig).`,
      },
    );
    if (ok) setzeEntwurf(lgId, null);
  }

  function handleTafelKeyNav(
    rIdx: number,
    cIdx: number,
    lgId: string,
    val: string,
    e: React.KeyboardEvent<HTMLInputElement>,
  ) {
    const { selectionStart, value } = e.currentTarget;
    let [r, c] = [rIdx, cIdx];
    if (e.key === "Enter" || e.key === "ArrowDown") r = Math.min(ws.tafel.klassen.length - 1, rIdx + 1);
    else if (e.key === "ArrowUp") r = Math.max(0, rIdx - 1);
    else if (e.key === "ArrowRight" && selectionStart === value.length) {
      c = Math.min(ws.tafel.faecher.length - 1, cIdx + 1);
    } else if (e.key === "ArrowLeft" && selectionStart === 0) c = Math.max(0, cIdx - 1);
    else return;
    e.preventDefault();
    if (e.key === "Enter") void saveQuickKuerzel(lgId, val);
    tafelRefs.current[`${r}:${c}`]?.focus();
  }

  async function saveKonfliktStatusNow(
    k: UvKonfliktErweitert,
    status: KonfliktBearbeitungsStatus,
    notiz: string | null,
  ) {
    const ok = await sendeUv(
      "konflikt_status",
      { konflikt_key: k.konflikt_key, lerngruppe_id: k.lerngruppe_id ?? null, status, notiz },
      { key: k.konflikt_key, fehler: "Status konnte nicht gespeichert werden.", erfolg: "Punkt-Status gespeichert." },
    );
    if (ok) setEditKonflikt(null);
  }

  const kuerzelWert = (lg: UvLerngruppeZeile) =>
    entwuerfe[lg.lerngruppe_id] ?? lg.wirksam?.person_kuerzel ?? "";
  const darfSchreibenHaupt = kannSchreiben && !ws.ist_variante;

  return (
    <div className="space-y-4">
      {/* 4 Sichten Tabs (ersetzen die leere 80×20-Kreuztabelle) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2">
        <div role="tablist" aria-label="Abgleich-Sichten" className="flex flex-wrap gap-1 text-xs">
          {(
            [
              [
                "konflikte",
                `1. Offene Punkte (🔴 ${ws.konflikt_zaehler.blocker_offen} · 🟠 ${ws.konflikt_zaehler.entscheiden_offen})`,
              ],
              ["tafel", `2. Tafel Klassen × Fächer (${ws.tafel.klassen.length} × ${ws.tafel.faecher.length})`],
              ["kurse", `3. Kursliste (${ws.kurse.length})`],
              ["lehrkraefte", `4. Lehrkräfte mit Saldo (${ws.lehrkraefte.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeSicht === id}
              onClick={() => onChangeSicht(id)}
              className={`rounded px-3 py-1.5 font-medium ${
                activeSicht === id
                  ? "bg-slate-900 text-white"
                  : "text-slate-700 hover:bg-slate-100"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="px-2 text-[11px] text-slate-500">
          Klick auf jede Lerngruppe oder Person öffnet die Schublade
        </span>
      </div>

      <Fehlermeldung text={err} />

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

            <Auswahl
              label="Statusfilter offene Punkte"
              wert={kStatusFilter}
              onWert={setKStatusFilter}
              optionen={[
                ["offen_und_klaerung", "Offen & in Klärung"],
                ["offen", "Nur offen"],
                ["in_klaerung", `In Klärung (${ws.konflikt_zaehler.in_klaerung})`],
                ["geklaert_bleibt_so", `Geklärt, bleibt so (${ws.konflikt_zaehler.geklaert})`],
                ["alle", "Alle Status"],
              ]}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            />
          </div>

          {gefilterteKonflikte.length === 0 ? (
            <p className="py-6 text-center text-xs text-emerald-800">
              Keine Einträge für diesen Filter.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {gefilterteKonflikte.map((k) => {
                const badge = STUFEN_MARKE[k.stufe];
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
                        <Auswahl
                          wert={editKonflikt.status}
                          onWert={(status) => setEditKonflikt({ ...editKonflikt, status })}
                          optionen={[
                            ["offen", "Offen"],
                            ["in_klaerung", "In Klärung"],
                            ["geklaert_bleibt_so", "Geklärt, bleibt so"],
                          ]}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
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
                        const displayVal = kuerzelWert(lg);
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
                                  onChange={(e) => setzeEntwurf(lg.lerngruppe_id, e.target.value.toUpperCase())}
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
            <Auswahl
              label="Jahrgang filtern"
              wert={kursJg}
              onWert={setKursJg}
              optionen={[["", "Alle Jahrgänge"], ...kursJahrgaenge.map((jg) => [jg, `Jg. ${jg}`] as const)]}
            />
            <Auswahl
              label="Fach filtern"
              wert={kursFach}
              onWert={setKursFach}
              optionen={[
                ["", "Alle Fächer"],
                ...ws.faecher.map((f) => [f.fach_id, `${f.kuerzel} – ${f.bezeichnung}`] as const),
              ]}
            />
            <Auswahl
              label="Status filtern"
              wert={kursStatus}
              onWert={setKursStatus}
              optionen={[
                ["alle", `Alle Status (${ws.kurse.length})`],
                ["unbesetzt", "Unbesetzt"],
                ["konflikt", "Mit offenem Punkt"],
                ["besetzt", "Besetzt"],
              ]}
            />
            {kursSchienen.length > 0 && (
              <Auswahl
                label="Schiene filtern"
                wert={kursSchiene}
                onWert={setKursSchiene}
                optionen={[["", "Alle Schienen"], ...kursSchienen.map((s) => [s, `Schiene ${s}`] as const)]}
              />
            )}
            <span className="ml-auto text-slate-500">{gefilterteKurse.length} Kurse angezeigt</span>
          </div>

          <div className="overflow-x-auto">
            <Tabelle
              zelle="px-2.5 py-2"
              kopf={[
                "Jg.",
                "Fach",
                "Kurs",
                "Kursart",
                ["Std.", "text-right"],
                "Schiene",
                "Vorjahr",
                "Lehrkraft (Tastatur)",
                "Ebene / Status",
              ]}
            >
                {gefilterteKurse.map((k) => {
                  const val = kuerzelWert(k);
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
                            onChange={(e) => setzeEntwurf(k.lerngruppe_id, e.target.value.toUpperCase())}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void saveQuickKuerzel(k.lerngruppe_id, val);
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
            </Tabelle>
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
            <Auswahl
              label="Nach Fach filtern"
              wert={lkFachFilter}
              onWert={setLkFachFilter}
              optionen={[
                ["", "Alle Fächer"],
                ...ws.faecher.map(
                  (f) => [f.fach_id, `Qualifiziert / eingesetzt in ${f.kuerzel} (${f.bezeichnung})`] as const,
                ),
              ]}
            />
            <Umschalter
              wert={lkSort}
              onWert={setLkSort}
              optionen={[
                ["frei_zuerst", "Freie Stunden zuerst"],
                ["ueberlast_zuerst", "Überlast zuerst"],
                ["alphabetisch", "A–Z"],
              ]}
              className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5"
              knopf="px-2 py-0.5"
            />
            <span className="ml-auto text-slate-500">{gefilterteLehrkraefte.length} Personen</span>
          </div>

          <div className="overflow-x-auto">
            <Tabelle
              zelle="px-2.5 py-2"
              kopf={[
                "Lehrkraft",
                "Fächeraufteilung",
                ["Soll", "text-right"],
                ["Ist 1. HJ", "text-right"],
                ["Ist 2. HJ", "text-right"],
                ["Saldo (aktiv)", "text-right"],
                ["Ø Jahr", "text-right"],
                "Eckdaten",
              ]}
            >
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
            </Tabelle>
          </div>
        </div>
      )}
    </div>
  );
}
