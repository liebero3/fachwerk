"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type {
  KonfliktBearbeitungsStatus,
  UvKonfliktErweitert,
  UvLerngruppeZeile,
} from "@fachwerk/fach";

import { Tabelle } from "@/components/ui";
import { Auswahl, Knopf, Marke } from "@/components/ui-formular";
import { ersetzeIsoDatenDe, mitKomma } from "@/lib/anzeige";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";
import { lehrkraefteNachKuerzel, rechts, Umschalter, useUv, useUvAktion } from "./uv-bausteine";
import { GRUPPE_SEITENGROESSE, gruppiereUvKonflikte } from "./uv-gruppierung";

/** Bearbeitungsstand eines offenen Punktes, solange die Eingabezeile geöffnet ist. */
type Klaerung = { key: string; status: KonfliktBearbeitungsStatus; notiz: string };
type KursStatus = "alle" | "unbesetzt" | "konflikt" | "besetzt";
type StatusFilter = "offen_und_klaerung" | "alle" | KonfliktBearbeitungsStatus;

const STUFEN_MARKE = {
  blocker: { cls: "bg-red-100 text-red-900", label: "🔴 Blocker" },
  entscheiden: { cls: "bg-amber-100 text-amber-950", label: "🟠 Entscheiden" },
  hinweis: { cls: "bg-yellow-100 text-yellow-900", label: "🟡 Hinweis" },
};

const EBENE_KURZ: Record<string, string> = {
  "Entscheidung der Schulleitung": "SL",
  "Vorbelegung der Schulleitung": "📌 Vorbel.",
};

/** Wert nach dem dringendsten offenen Punkt einer Lerngruppe. */
const jeStufe = (lg: UvLerngruppeZeile, blocker: string, entscheiden: string, sonst: string) =>
  lg.konflikt_stufe === "blocker" ? blocker : lg.konflikt_stufe === "entscheiden" ? entscheiden : sonst;

export const ABGLEICH_SICHTEN = ["konflikte", "tafel", "kurse", "lehrkraefte"] as const;
export type AbgleichSicht = (typeof ABGLEICH_SICHTEN)[number];

export function Schritt5Abgleich({
  activeSicht,
  onChangeSicht,
  onNotizOffen,
}: {
  activeSicht: AbgleichSicht;
  onChangeSicht: (s: AbgleichSicht) => void;
  onNotizOffen?: (offen: boolean) => void;
}) {
  const { ws, kannSchreiben, oeffneLerngruppe, oeffnePerson, entwuerfe, setzeEntwuerfe } = useUv();
  const { istBusy, istBusyJetzt, meldeFehler, sendeUv } = useUvAktion();

  // Sicht 1 Filter, Gruppierung & inline Notiz-Editor
  const [kStufeFilter, setKStufeFilter] = useState<"alle" | "blocker" | "entscheiden" | "hinweis">("alle");
  const [kStatusFilter, setKStatusFilter] = useState<StatusFilter>("offen_und_klaerung");
  const [kAnsicht, setKAnsicht] = useState<"gruppiert" | "einzeln">("gruppiert");
  const [offeneGruppen, setOffeneGruppen] = useState<Record<string, boolean>>({});
  const [gruppenLimit, setGruppenLimit] = useState<Record<string, number>>({});
  const [editKonflikt, setEditKonflikt] = useState<Klaerung | null>(null);
  const passtKonfliktFilter = useCallback(
    (k: UvKonfliktErweitert, stufe: typeof kStufeFilter, status: StatusFilter) => {
      if (stufe !== "alle" && k.stufe !== stufe) return false;
      if (status === "offen_und_klaerung") return k.status !== "geklaert_bleibt_so";
      return status === "alle" || k.status === status;
    },
    [],
  );
  const gefilterteKonflikte = useMemo(
    () => ws.konflikte.filter((k) => passtKonfliktFilter(k, kStufeFilter, kStatusFilter)),
    [ws.konflikte, kStufeFilter, kStatusFilter, passtKonfliktFilter],
  );
  const konfliktGruppen = useMemo(() => gruppiereUvKonflikte(gefilterteKonflikte), [gefilterteKonflikte]);
  const aktiverKonflikt = editKonflikt
    ? gefilterteKonflikte.find((k) => k.konflikt_key === editKonflikt.key) ?? null
    : null;
  const konfliktNotizOffen = Boolean(
    kannSchreiben &&
      activeSicht === "konflikte" &&
      aktiverKonflikt &&
      editKonflikt &&
      editKonflikt.notiz.trim() !== (aktiverKonflikt.notiz ?? "").trim(),
  );
  useEffect(() => {
    if (editKonflikt && !aktiverKonflikt) setEditKonflikt(null);
  }, [editKonflikt, aktiverKonflikt]);
  const editKonfliktKey = editKonflikt?.key ?? null;
  useEffect(() => {
    if (activeSicht !== "konflikte" || !editKonfliktKey || kAnsicht !== "gruppiert") return;
    const gruppe = konfliktGruppen.find((gr) =>
      gr.eintraege.some((e) => e.konflikt_key === editKonfliktKey),
    );
    if (!gruppe) return;
    const idx = gruppe.eintraege.findIndex((e) => e.konflikt_key === editKonfliktKey);
    setOffeneGruppen((alt) => (alt[gruppe.schluessel] ? alt : { ...alt, [gruppe.schluessel]: true }));
    setGruppenLimit((alt) => {
      const aktuell = alt[gruppe.schluessel] ?? GRUPPE_SEITENGROESSE;
      return idx >= aktuell ? { ...alt, [gruppe.schluessel]: idx + 1 } : alt;
    });
  }, [activeSicht, editKonfliktKey, kAnsicht, konfliktGruppen]);
  useUngespeichert(konfliktNotizOffen);
  useEffect(() => {
    onNotizOffen?.(konfliktNotizOffen);
    return () => onNotizOffen?.(false);
  }, [konfliktNotizOffen, onNotizOffen]);
  const aendereKonfliktFilter = useCallback(
    (neueStufe: typeof kStufeFilter, neuerStatus: StatusFilter) => {
      if (aktiverKonflikt && !passtKonfliktFilter(aktiverKonflikt, neueStufe, neuerStatus)) {
        if (konfliktNotizOffen && !darfVerwerfen(true)) return;
        setEditKonflikt(null);
      }
      setKStufeFilter(neueStufe);
      setKStatusFilter(neuerStatus);
    },
    [aktiverKonflikt, konfliktNotizOffen, passtKonfliktFilter],
  );
  const wechsleSicht = useCallback(
    (neu: AbgleichSicht) => {
      if (neu === activeSicht) return;
      if (!darfVerwerfen(konfliktNotizOffen)) return;
      setEditKonflikt(null);
      onChangeSicht(neu);
    },
    [activeSicht, konfliktNotizOffen, onChangeSicht],
  );

  // Sichten 2 und 3: noch nicht gespeicherte Kürzel je Lerngruppe
  const setzeEntwurf = (lg: UvLerngruppeZeile, krz: string | null) =>
    setzeEntwuerfe("kuerzel", {
      [lg.lerngruppe_id]:
        krz === null || krz.trim().toUpperCase() === (lg.wirksam?.person_kuerzel ?? "").trim().toUpperCase()
          ? null
          : krz,
    });
  const offeneKuerzel = Object.keys(entwuerfe.kuerzel);
  const tafelRefs = useRef<Record<string, HTMLInputElement | null>>({});

  // Sicht 3 Kursliste Filter
  const [kursFilter, setKursFilter] = useState({ jahrgang: "", fach: "", schiene: "", status: "alle" as KursStatus });
  const setzeKursFilter = (teil: Partial<typeof kursFilter>) => setKursFilter((alt) => ({ ...alt, ...teil }));

  // Sicht 4 Lehrkräfte Suche & Sortierung
  const [lkSuche, setLkSuche] = useState("");
  const [lkFachFilter, setLkFachFilter] = useState("");
  const [lkSort, setLkSort] = useState<"frei_zuerst" | "ueberlast_zuerst" | "alphabetisch">("frei_zuerst");

  const personByKrz = useMemo(() => lehrkraefteNachKuerzel(ws), [ws]);

  const anzahlStufe = (stufe: keyof typeof STUFEN_MARKE) => ws.konflikte.filter((k) => k.stufe === stufe).length;

  const kursJahrgaenge = useMemo(
    () => [...new Set(ws.kurse.map((k) => k.jahrgang))].sort((a, b) => a.localeCompare(b, "de", { numeric: true })),
    [ws.kurse],
  );
  const kursSchienen = useMemo(
    () => [...new Set(ws.kurse.map((k) => k.schiene).filter((s): s is string => Boolean(s)))].sort(),
    [ws.kurse],
  );
  const gefilterteKurse = ws.kurse.filter(
    (k) =>
      (!kursFilter.jahrgang || k.jahrgang === kursFilter.jahrgang) &&
      (!kursFilter.fach || k.fach_id === kursFilter.fach) &&
      (!kursFilter.schiene || k.schiene === kursFilter.schiene) &&
      {
        alle: true,
        unbesetzt: !k.wirksam,
        konflikt: k.konflikte_anzahl > 0,
        besetzt: Boolean(k.wirksam),
      }[kursFilter.status],
  );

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

  async function saveQuickKuerzel(lg: UvLerngruppeZeile) {
    if (istBusyJetzt(lg.lerngruppe_id)) return;
    const krz = kuerzelWert(lg).trim().toUpperCase();
    if (!krz) {
      if (lg.wirksam) {
        meldeFehler(
          "Ein leeres Feld ändert nichts. Zum Zurücknehmen die Lerngruppe öffnen und „Zurück auf Vorschlag“ wählen.",
        );
      }
      return;
    }
    const p = personByKrz.get(krz);
    if (!p) {
      meldeFehler(`Kürzel „${krz}“ nicht im Kollegium gefunden.`);
      return;
    }
    const ok = await sendeUv(
      "entscheidung_speichern",
      { lerngruppe_id: lg.lerngruppe_id, unteraktion: "setzen", person_id: p.person_id },
      {
        key: lg.lerngruppe_id,
        fehler: "Direkteingabe fehlgeschlagen.",
        erfolg: `${lg.fach_kuerzel} ${lg.bezeichnung}: ${p.kuerzel} gespeichert.`,
        umkehrbar: true,
      },
    );
    if (ok) setzeEntwurf(lg, null);
  }

  function handleTafelKeyNav(
    rIdx: number,
    cIdx: number,
    lg: UvLerngruppeZeile,
    e: React.KeyboardEvent<HTMLInputElement>,
  ) {
    const { selectionStart, value } = e.currentTarget;
    let [r, c] = [rIdx, cIdx];
    if (e.key === "Enter" || e.key === "ArrowDown") r = Math.min(ws.tafel.klassen.length - 1, rIdx + 1);
    else if (e.key === "ArrowUp") r = Math.max(0, rIdx - 1);
    else if (e.key === "Escape") setzeEntwurf(lg, null);
    else if (e.key === "ArrowRight" && selectionStart === value.length) {
      c = Math.min(ws.tafel.faecher.length - 1, cIdx + 1);
    } else if (e.key === "ArrowLeft" && selectionStart === 0) c = Math.max(0, cIdx - 1);
    else return;
    e.preventDefault();
    if (e.key === "Enter") void saveQuickKuerzel(lg);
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
    entwuerfe.kuerzel[lg.lerngruppe_id] ?? lg.wirksam?.person_kuerzel ?? "";

  function renderKonfliktZeile(k: UvKonfliktErweitert, mitStufenMarke = true) {
    const badge = STUFEN_MARKE[k.stufe];
    const isEditing = editKonflikt?.key === k.konflikt_key;
    const textLesbar = ersetzeIsoDatenDe(mitKomma(k.text));

    return (
      <li key={k.konflikt_key} className="py-2.5 space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 grow basis-56 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              {mitStufenMarke && (
                <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                  {badge.label}
                </span>
              )}
              {k.status === "in_klaerung" && (
                <Marke farbe="blau" mass="rounded px-1.5 py-0.5 text-[10px]">
                  In Klärung
                </Marke>
              )}
              {k.status === "geklaert_bleibt_so" && (
                <Marke farbe="gruen" mass="rounded px-1.5 py-0.5 text-[10px]">
                  ✓ Geklärt, bleibt so
                </Marke>
              )}
              <span className="break-words text-slate-900">{textLesbar}</span>
            </div>
            {k.notiz && (
              <div className="break-words pl-1 text-[11px] text-slate-600">
                Notiz: <em>„{k.notiz}“</em>
              </div>
            )}
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
            {k.lerngruppe_id && (
              <Knopf
                onClick={() => oeffneLerngruppe(k.lerngruppe_id!)}
                aria-label={`Lerngruppe öffnen: ${textLesbar}`}
                className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
              >
                Lerngruppe öffnen
              </Knopf>
            )}
            {k.person_id && (
              <Knopf
                onClick={() => oeffnePerson(k.person_id!)}
                className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
              >
                {k.person_kuerzel ?? "Person"} öffnen
              </Knopf>
            )}
            {kannSchreiben && (
              <Knopf
                onClick={() => {
                  if (konfliktNotizOffen && !darfVerwerfen(true)) return;
                  setEditKonflikt(
                    isEditing
                      ? null
                      : {
                          key: k.konflikt_key,
                          status: k.status === "offen" ? "geklaert_bleibt_so" : k.status,
                          notiz: k.notiz ?? "",
                        },
                  );
                }}
                aria-label={`Status / Notiz: ${textLesbar}`}
                className="rounded border border-blue-200 bg-blue-50 px-2 py-1 font-medium text-blue-900 hover:bg-blue-100"
              >
                Status / Notiz
              </Knopf>
            )}
          </div>
        </div>

        {isEditing && editKonflikt && (
          <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 p-2">
            <Auswahl
              aria-label="Status des Punktes"
              value={editKonflikt.status}
              onChange={(e) => setEditKonflikt({ ...editKonflikt, status: e.target.value as KonfliktBearbeitungsStatus })}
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
              aria-label="Notiz zum Punkt"
              className="w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1 text-xs sm:flex-1 sm:min-w-52"
            />
            <Knopf
              disabled={istBusy(k.konflikt_key)}
              onClick={() => saveKonfliktStatusNow(k, editKonflikt.status, editKonflikt.notiz)}
              className="rounded bg-slate-900 px-2.5 py-1 font-medium text-white hover:bg-slate-800"
            >
              Speichern
            </Knopf>
          </div>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-4">
      {/* 4 Sichten Tabs (ersetzen die leere 80×20-Kreuztabelle) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2">
        <Umschalter
          tabs="Abgleich-Sichten"
          wert={activeSicht}
          onWert={wechsleSicht}
          optionen={[
            [
              "konflikte",
              `1. Offene Punkte (🔴 ${ws.konflikt_zaehler.blocker_offen} · 🟠 ${ws.konflikt_zaehler.entscheiden_offen})`,
            ],
            ["tafel", `2. Tafel Klassen × Fächer (${ws.tafel.klassen.length} × ${ws.tafel.faecher.length})`],
            ["kurse", `3. Kursliste (${ws.kurse.length})`],
            ["lehrkraefte", `4. Lehrkräfte mit Saldo (${ws.lehrkraefte.length})`],
          ]}
          className="flex flex-wrap gap-1 text-xs"
          knopf="px-3 py-1.5"
          sonst="text-slate-700 hover:bg-slate-100"
        />
        <span className="px-2 text-[11px] text-slate-500">
          Ein Klick auf Lerngruppe oder Person öffnet die Einzelheiten
        </span>
      </div>

      {offeneKuerzel.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-950">
          <span role="status">
            {offeneKuerzel.length} Kürzel noch nicht gespeichert (orange umrandet). Enter in der Zelle speichert, Esc
            verwirft.
          </span>
          <Knopf
            onClick={() => {
              if (darfVerwerfen(true)) setzeEntwuerfe("kuerzel", null);
            }}
            className="rounded border border-amber-400 bg-white px-2.5 py-1 font-medium hover:bg-amber-100"
          >
            Alle verwerfen
          </Knopf>
        </div>
      )}

      {/* SICHT 1: Offene Punkte in 3 Dringlichkeitsstufen mit Status & Gruppierung */}
      {activeSicht === "konflikte" && (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <Umschalter
              wert={kStufeFilter}
              onWert={(neu) => aendereKonfliktFilter(neu, kStatusFilter)}
              optionen={[
                ["alle", `Alle (${ws.konflikte.length})`],
                ["blocker", `🔴 Blocker (${anzahlStufe("blocker")})`],
                ["entscheiden", `🟠 Zu entscheiden (${anzahlStufe("entscheiden")})`],
                ["hinweis", `🟡 Hinweise (${anzahlStufe("hinweis")})`],
              ]}
              className="flex flex-wrap items-center gap-1.5"
              knopf="border px-2.5 py-1"
              aktiv="border-slate-900 bg-slate-900 text-white"
              sonst="border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            />

            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              <Umschalter
                wert={kAnsicht}
                onWert={setKAnsicht}
                optionen={[
                  ["gruppiert", `Gruppiert (${konfliktGruppen.length})`],
                  ["einzeln", `Einzeln (${gefilterteKonflikte.length})`],
                ]}
                className="inline-flex max-w-full flex-wrap rounded border border-slate-300 bg-slate-50 p-0.5 text-xs"
                knopf="px-2 py-0.5"
              />

              <Auswahl
                aria-label="Statusfilter offene Punkte"
                value={kStatusFilter}
                onChange={(e) => aendereKonfliktFilter(kStufeFilter, e.target.value as StatusFilter)}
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
          </div>

          {gefilterteKonflikte.length === 0 ? (
            <p className="py-6 text-center text-xs text-emerald-800">
              Keine Einträge für diesen Filter.
            </p>
          ) : kAnsicht === "einzeln" ? (
            <ul className="divide-y divide-slate-100 text-xs">
              {gefilterteKonflikte.map((k) => renderKonfliktZeile(k, true))}
            </ul>
          ) : (
            <div className="space-y-2.5 text-xs">
              {konfliktGruppen.map((g) => {
                const badge = STUFEN_MARKE[g.stufe];
                const istOffen = Boolean(offeneGruppen[g.schluessel]);
                const limit = gruppenLimit[g.schluessel] ?? GRUPPE_SEITENGROESSE;
                const sichtbar = istOffen ? g.eintraege.slice(0, limit) : [];
                const verbleibend = g.eintraege.length - sichtbar.length;
                const panelId = `konfliktgruppe-${g.schluessel.replace(/[^a-zA-Z0-9_-]/g, "-")}`;

                return (
                  <div key={g.schluessel} className="overflow-hidden rounded-lg border border-slate-200">
                    <button
                      type="button"
                      aria-expanded={istOffen}
                      aria-controls={istOffen ? panelId : undefined}
                      onClick={() => {
                        if (
                          istOffen &&
                          editKonflikt &&
                          g.eintraege.some((e) => e.konflikt_key === editKonflikt.key)
                        ) {
                          if (konfliktNotizOffen && !darfVerwerfen(true)) return;
                          setEditKonflikt(null);
                        }
                        setOffeneGruppen((alt) => ({ ...alt, [g.schluessel]: !alt[g.schluessel] }));
                      }}
                      className="flex w-full flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2.5 text-left hover:bg-slate-100"
                    >
                      <span className="flex min-w-0 flex-wrap items-center gap-2">
                        <span aria-hidden="true" className="w-3 font-mono text-slate-500">
                          {istOffen ? "▾" : "▸"}
                        </span>
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <strong className="break-words text-slate-900">
                          {g.titel} ({g.zaehler.gesamt})
                        </strong>
                      </span>
                      <span className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="rounded bg-white px-2 py-0.5 font-medium text-slate-700 border border-slate-200">
                          {g.zaehler.offen} offen
                        </span>
                        {g.zaehler.in_klaerung > 0 && (
                          <Marke farbe="blau" mass="rounded px-2 py-0.5" gewicht="font-medium">
                            {g.zaehler.in_klaerung} in Klärung
                          </Marke>
                        )}
                        {g.zaehler.geklaert > 0 && (
                          <Marke farbe="gruen" mass="rounded px-2 py-0.5" gewicht="font-medium">
                            {g.zaehler.geklaert} geklärt
                          </Marke>
                        )}
                      </span>
                    </button>

                    {istOffen && (
                      <div id={panelId} className="border-t border-slate-200 bg-white px-3">
                        <ul className="divide-y divide-slate-100">
                          {sichtbar.map((k) => renderKonfliktZeile(k, false))}
                        </ul>
                        {g.eintraege.length > GRUPPE_SEITENGROESSE && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2 text-[11px] text-slate-600">
                            <span>
                              Angezeigt: <strong>{sichtbar.length}</strong> von <strong>{g.eintraege.length}</strong>
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {verbleibend > 0 ? (
                                <>
                                  <Knopf
                                    onClick={() =>
                                      setGruppenLimit((alt) => ({
                                        ...alt,
                                        [g.schluessel]: limit + GRUPPE_SEITENGROESSE,
                                      }))
                                    }
                                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    {Math.min(GRUPPE_SEITENGROESSE, verbleibend)} weitere anzeigen
                                  </Knopf>
                                  <Knopf
                                    onClick={() =>
                                      setGruppenLimit((alt) => ({
                                        ...alt,
                                        [g.schluessel]: g.eintraege.length,
                                      }))
                                    }
                                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                                  >
                                    Alle {g.eintraege.length} anzeigen
                                  </Knopf>
                                </>
                              ) : (
                                <Knopf
                                  onClick={() => {
                                    if (
                                      editKonflikt &&
                                      g.eintraege
                                        .slice(GRUPPE_SEITENGROESSE)
                                        .some((e) => e.konflikt_key === editKonflikt.key)
                                    ) {
                                      if (konfliktNotizOffen && !darfVerwerfen(true)) return;
                                      setEditKonflikt(null);
                                    }
                                    setGruppenLimit((alt) => ({
                                      ...alt,
                                      [g.schluessel]: GRUPPE_SEITENGROESSE,
                                    }));
                                  }}
                                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50"
                                >
                                  Auf {GRUPPE_SEITENGROESSE} begrenzen
                                </Knopf>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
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
              navigieren. Klick auf das Symbol <code>⋯</code> öffnet die Lerngruppe.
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
                        const vorbelegt = lg.wirksam_ebene === "Vorbelegung der Schulleitung";
                        const ruhig = vorbelegt ? "bg-amber-50/40" : "bg-white";
                        return (
                          <td
                            key={f.fach_id}
                            className={`border border-slate-200 px-1 py-1 ${jeStufe(lg, "bg-red-50", "bg-amber-50", ruhig)}`}
                          >
                            <div className="flex items-center gap-0.5">
                              {kannSchreiben && !lg.fach_gesperrt ? (
                                <input
                                  ref={(el) => {
                                    tafelRefs.current[`${rIdx}:${cIdx}`] = el;
                                  }}
                                  type="text"
                                  value={displayVal}
                                  readOnly={istBusy(lg.lerngruppe_id)}
                                  aria-label={`${kl} ${f.kuerzel} (${formatHours(lg.wochenstunden_ch)} Std.)`}
                                  onChange={(e) => setzeEntwurf(lg, e.target.value.toUpperCase())}
                                  onKeyDown={(e) => handleTafelKeyNav(rIdx, cIdx, lg, e)}
                                  className={`w-12 rounded border px-1 py-0.5 text-center font-mono text-xs font-semibold uppercase focus:border-blue-500 focus:bg-white focus:outline-none ${
                                    lg.lerngruppe_id in entwuerfe.kuerzel
                                      ? "border-amber-600 bg-amber-100"
                                      : "border-transparent bg-transparent"
                                  }`}
                                />
                              ) : (
                                <Knopf
                                  onClick={() => oeffneLerngruppe(lg.lerngruppe_id)}
                                  className="w-12 text-center font-mono font-semibold text-slate-900 hover:underline"
                                >
                                  {lg.wirksam?.person_kuerzel ?? "—"}
                                </Knopf>
                              )}
                              <Knopf
                                onClick={() => oeffneLerngruppe(lg.lerngruppe_id)}
                                title={`${kl} ${f.bezeichnung} (${formatHours(lg.wochenstunden_ch)} Std.) öffnen`}
                                aria-label={`${kl} ${f.bezeichnung} öffnen`}
                                className="rounded px-1 text-[10px] text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                              >
                                {jeStufe(lg, "🔴", "🟠", lg.vorbelegung && !lg.entscheidung ? "📌" : "⋯")}
                              </Knopf>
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
              aria-label="Jahrgang filtern"
              value={kursFilter.jahrgang}
              onChange={(e) => setzeKursFilter({ jahrgang: e.target.value })}
              leer="Alle Jahrgänge"
              optionen={kursJahrgaenge.map((jg) => [jg, `Jg. ${jg}`] as const)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            />
            <Auswahl
              aria-label="Fach filtern"
              value={kursFilter.fach}
              onChange={(e) => setzeKursFilter({ fach: e.target.value })}
              leer="Alle Fächer"
              optionen={ws.faecher.map((f) => [f.fach_id, `${f.kuerzel} – ${f.bezeichnung}`] as const)}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            />
            <Auswahl
              aria-label="Status filtern"
              value={kursFilter.status}
              onChange={(e) => setzeKursFilter({ status: e.target.value as KursStatus })}
              optionen={[
                ["alle", `Alle Status (${ws.kurse.length})`],
                ["unbesetzt", "Unbesetzt"],
                ["konflikt", "Mit offenem Punkt"],
                ["besetzt", "Besetzt"],
              ]}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            />
            {kursSchienen.length > 0 && (
              <Auswahl
                aria-label="Schiene filtern"
                value={kursFilter.schiene}
                onChange={(e) => setzeKursFilter({ schiene: e.target.value })}
                leer="Alle Schienen"
                optionen={kursSchienen.map((s) => [s, `Schiene ${s}`] as const)}
                className="rounded border border-slate-300 bg-white px-2 py-1"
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
                ...rechts("Std."),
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
                    className={jeStufe(k, "bg-red-50/50", "bg-amber-50/40", "hover:bg-slate-50/60")}
                  >
                    <td className="px-2.5 py-1.5 font-mono">{k.jahrgang}</td>
                    <td className="px-2.5 py-1.5 font-mono font-semibold">{k.fach_kuerzel}</td>
                    <td className="px-2.5 py-1.5 font-medium text-slate-900">
                      <Knopf
                        onClick={() => oeffneLerngruppe(k.lerngruppe_id)}
                        className="hover:underline text-left"
                      >
                        {k.bezeichnung}
                      </Knopf>
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-600">{k.kursart}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(k.wochenstunden_ch)}</td>
                    <td className="px-2.5 py-1.5 font-mono text-slate-600">{k.schiene ?? "–"}</td>
                    <td className="px-2.5 py-1.5 font-mono text-slate-500">{k.vorgaenger_kuerzel ?? "–"}</td>
                    <td className="px-2.5 py-1.5">
                      {kannSchreiben && !k.fach_gesperrt ? (
                        <input
                          type="text"
                          value={val}
                          readOnly={istBusy(k.lerngruppe_id)}
                          aria-label={`Lehrkraft für Kurs ${k.bezeichnung}`}
                          onChange={(e) => setzeEntwurf(k, e.target.value.toUpperCase())}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void saveQuickKuerzel(k);
                            } else if (e.key === "Escape") setzeEntwurf(k, null);
                          }}
                          placeholder="Kürzel + ↵"
                          className={`w-24 rounded border px-2 py-0.5 font-mono uppercase ${
                            k.lerngruppe_id in entwuerfe.kuerzel
                              ? "border-amber-600 bg-amber-100"
                              : "border-slate-300 bg-white"
                          }`}
                        />
                      ) : (
                        <span className="font-mono font-semibold">{k.wirksam?.person_kuerzel ?? "unbesetzt"}</span>
                      )}
                    </td>
                    <td className="px-2.5 py-1.5">
                      <Knopf
                        onClick={() => oeffneLerngruppe(k.lerngruppe_id)}
                        className="text-blue-700 hover:underline"
                      >
                        {jeStufe(
                          k,
                          "🔴 Blocker",
                          "🟠 Prüfen",
                          k.wirksam_ebene ? (EBENE_KURZ[k.wirksam_ebene] ?? "FS") : "Offen",
                        )}{" "}
                        →
                      </Knopf>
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
              aria-label="Lehrkräfte suchen"
              className="min-w-0 max-w-full rounded border border-slate-300 px-2.5 py-1 text-xs"
            />
            <Auswahl
              aria-label="Nach Fach filtern"
              value={lkFachFilter}
              onChange={(e) => setLkFachFilter(e.target.value)}
              leer="Alle Fächer"
              optionen={ws.faecher.map(
                (f) => [f.fach_id, `Qualifiziert / eingesetzt in ${f.kuerzel} (${f.bezeichnung})`] as const,
              )}
              className="rounded border border-slate-300 bg-white px-2 py-1"
            />
            <Umschalter
              wert={lkSort}
              onWert={setLkSort}
              optionen={[
                ["frei_zuerst", "Freie Stunden zuerst"],
                ["ueberlast_zuerst", "Überlast zuerst"],
                ["alphabetisch", "A–Z"],
              ]}
              className="inline-flex max-w-full flex-wrap rounded border border-slate-300 bg-slate-50 p-0.5"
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
                ...rechts("Soll", "Ist 1. HJ", "Ist 2. HJ", "Saldo (aktiv)", "Ø Jahr"),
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
                      <Knopf onClick={() => oeffnePerson(lk.person_id)} className="text-left hover:underline">
                        <span className="font-mono font-semibold text-slate-900">{lk.kuerzel}</span>{" "}
                        <span className="text-slate-700">{lk.name}</span>
                        {lk.ist_platzhalter && (
                          <Marke farbe="lila" mass="ml-1 rounded px-1 text-[10px]" gewicht="">N.N.</Marke>
                        )}
                      </Knopf>
                    </td>
                    <td className="px-2.5 py-2 font-mono text-slate-700">
                      {lk.einsatz_je_fach.length > 0
                        ? lk.einsatz_je_fach
                            .map((e) => `${e.kuerzel} ${formatHours(e.stunden_ch)}`)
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
                        {lk.teilzeit && <Marke farbe="blau" mass="rounded px-1.5 py-0.5" gewicht="">TZ</Marke>}
                        {lk.korrekturgruppen > 0 && (
                          <Marke farbe="grau" mass="rounded px-1.5 py-0.5" gewicht="">{lk.korrekturgruppen} Korr.</Marke>
                        )}
                        {lk.ruecksprache_hinweis && (
                          <Marke farbe="dunkelgrau" mass="rounded px-1.5 py-0.5" gewicht="font-medium">Rücksprache</Marke>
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
