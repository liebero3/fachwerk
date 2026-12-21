"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { PersonenblattDaten, VereinbarungDetailRec } from "@fachwerk/fach";
import { PersonenblattStufe4Panel } from "./PersonenblattStufe4Panel";

interface AbgangsvorschauData {
  unterricht: Array<{ aufgabe_id: string; bezeichnung: string; stunden_ch: number }>;
  aufgaben: Array<{
    aufgabe_id: string;
    bezeichnung: string;
    rolle: string;
    anrechnung_ch: number;
    weitere_traeger_labels: string[];
    qualifizierte_reserve_labels: string[];
    interessierte_labels: string[];
    einzelabhaengig_ohne_reserve: boolean;
  }>;
}

export function PersonenblattClient({
  blatt,
  abgangsvorschau,
  initialVereinbarungen = [],
  aufgabenOptionen = [],
  schuleName,
  uebungsdatenAktiv,
  varianteBezeichnung,
  druckDatum,
  schreibgeschuetzt,
}: {
  blatt: PersonenblattDaten;
  abgangsvorschau: AbgangsvorschauData;
  initialVereinbarungen?: VereinbarungDetailRec[];
  aufgabenOptionen?: Array<{ aufgabe_id: string; bezeichnung: string; art: string }>;
  schuleName: string;
  uebungsdatenAktiv: boolean;
  varianteBezeichnung: string | null;
  druckDatum: string;
  schreibgeschuetzt: boolean;
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [showAbgangSim, setShowAbgangSim] = useState(false);

  const [befristetBis, setBefristetBis] = useState(blatt.person.befristet_bis ?? "");
  const [abgangDatum, setAbgangDatum] = useState(blatt.person.abgang_voraussichtlich ?? "");
  const [abgangArt, setAbgangArt] = useState(blatt.person.abgang_art ?? "");
  const [abgangSicherheit, setAbgangSicherheit] = useState<string>(blatt.person.abgang_sicherheit ?? "");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  async function handleSavePlanung(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSaving(true);
    try {
      const res = await fetch(`/api/personen/${encodeURIComponent(blatt.person.person_id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          befristet_bis: befristetBis.trim() || null,
          abgang_voraussichtlich: abgangDatum.trim() || null,
          abgang_art: abgangDatum.trim() ? abgangArt.trim() || null : null,
          abgang_sicherheit: abgangDatum.trim() ? abgangSicherheit || null : null,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Speichern fehlgeschlagen." });
        return;
      }
      setMsg({ type: "ok", text: "Planungsdaten (Befristung / Abgang) gespeichert." });
      setEditOpen(false);
      router.refresh();
    } catch {
      setMsg({ type: "err", text: "Netzwerkfehler beim Speichern." });
    } finally {
      setSaving(false);
    }
  }

  const kr = blatt.kopfrechnung;

  return (
    <div className="space-y-6">
      {/* Druckkopf (nur im Ausdruck sichtbar, P2-3: inkl. Entwurf-/Varianten- & Übungsdaten-Hinweis) */}
      <div className="hidden print-only border-b-2 border-slate-900 pb-3 mb-4">
        {uebungsdatenAktiv && (
          <div className="mb-2 border border-slate-900 px-2 py-1 text-center text-xs font-bold uppercase tracking-wider">
            ÜBUNGS- / TESTDATEN ({schuleName}) – KEIN PRODUKTIVBESTAND
          </div>
        )}
        {(blatt.planstand.art === "Planung" || varianteBezeichnung) && (
          <div className="mb-2 border border-dashed border-slate-700 px-2 py-1 text-center text-xs font-bold uppercase tracking-wider">
            {varianteBezeichnung
              ? `ENTWURF – ARBEITSVARIANTE „${varianteBezeichnung}“ (ZÄHLT NOCH NICHT)`
              : "ENTWURF – PLANUNGSSTAND (NOCH NICHT GÜLTIG)"}
          </div>
        )}
        <div className="flex items-baseline justify-between">
          <div className="text-lg font-bold">
            Personenblatt (Schutzklasse 1 – Tatsachenteil zur stillen Kontrolle)
          </div>
          <div className="text-xs font-mono">
            {schuleName} · Stand {druckDatum}
          </div>
        </div>
        <div className="mt-1 text-sm">
          Planstand: <strong>{blatt.planstand.halbjahr}</strong> ({blatt.planstand.art},{" "}
          {blatt.planstand.gilt_ab} bis {blatt.planstand.gilt_bis})
        </div>
      </div>

      {/* Aktionsleiste (nicht im Druck) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="text-xs text-slate-600">
          Schutzklasse 1 (Verwaltungs- und Einsatzdaten · ohne Gründe für Ermäßigungen/Abwesenheiten)
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAbgangSim((prev) => !prev)}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              showAbgangSim
                ? "bg-amber-800 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {showAbgangSim ? "Abgangsvorschau ausblenden" : "Abgangsvorschau simulieren"}
          </button>
          {blatt.person.personalgruppe === "Lehrkraft" && (
            <Link
              href={`/varianten/ausfall?plan=${encodeURIComponent(blatt.planstand.plan_id)}&person=${encodeURIComponent(blatt.person.person_id)}`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Ausfall durchrechnen
            </Link>
          )}
          {!schreibgeschuetzt && (
            <button
              type="button"
              onClick={() => setEditOpen((prev) => !prev)}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {editOpen ? "Bearbeitung schließen" : "Befristung / Abgang bearbeiten"}
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Personenblatt drucken (stille Kontrolle)
          </button>
        </div>
      </div>

      {msg && (
        <div
          role={msg.type === "err" ? "alert" : "status"}
          className={`no-print rounded-lg border px-4 py-3 text-sm ${
            msg.type === "err"
              ? "border-red-300 bg-red-50 text-red-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Bearbeitungsformular Befristung / Abgang (nicht im Druck) */}
      {editOpen && !schreibgeschuetzt && (
        <form
          onSubmit={handleSavePlanung}
          className="no-print rounded-lg border border-blue-200 bg-blue-50/50 p-4 space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Befristung & voraussichtlichen Abgang pflegen (Schutzklasse 1)
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Befristet bis</span>
              <input
                type="date"
                value={befristetBis}
                onChange={(e) => setBefristetBis(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Voraussichtlicher Abgang</span>
              <input
                type="date"
                value={abgangDatum}
                onChange={(e) => setAbgangDatum(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Abgangssicherheit</span>
              <select
                value={abgangSicherheit}
                onChange={(e) => setAbgangSicherheit(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="">– keine –</option>
                <option value="feststehend">feststehend</option>
                <option value="angekündigt">angekündigt</option>
                <option value="rechnerisch">rechnerisch</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Abgangsart (sachlich)</span>
              <select
                value={abgangArt}
                onChange={(e) => setAbgangArt(e.target.value)}
                className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
              >
                <option value="">– keine Angabe –</option>
                <option value="Ruhestand">Ruhestand</option>
                <option value="Versetzung">Versetzung</option>
                <option value="Befristungsende">Befristungsende</option>
                <option value="Vorbereitungsdienst-Ende">Vorbereitungsdienst-Ende</option>
                <option value="Abordnung-Ende">Abordnung-Ende</option>
                <option value="Sonstiges">Sonstiges</option>
              </select>
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? "Speichere…" : "Änderungen speichern"}
            </button>
            <button
              type="button"
              onClick={() => setEditOpen(false)}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}

      {/* Abgangsvorschau-Simulation (nicht im Druck) */}
      {showAbgangSim && (
        <div className="no-print rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-amber-950">
            Simulation: Abgangsvorschau für {blatt.person.kuerzel} ({blatt.person.name})
          </h2>
          <div className="grid gap-4 md:grid-cols-2 text-xs">
            <div>
              <h3 className="font-semibold uppercase tracking-wide text-amber-900">
                Wegfallender Unterricht
              </h3>
              {abgangsvorschau.unterricht.length === 0 ? (
                <p className="mt-1 text-slate-600">Kein Unterricht im Planstand.</p>
              ) : (
                <ul className="mt-1.5 divide-y divide-amber-200 rounded border border-amber-200 bg-white">
                  {abgangsvorschau.unterricht.map((u) => (
                    <li key={u.aufgabe_id} className="flex justify-between px-3 py-2">
                      <span className="font-medium text-slate-900">{u.bezeichnung}</span>
                      <span className="font-mono font-semibold text-red-800">
                        −{formatHours(u.stunden_ch)} Std.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="font-semibold uppercase tracking-wide text-amber-900">
                Betroffene Sonderaufgaben ({abgangsvorschau.aufgaben.length})
              </h3>
              {abgangsvorschau.aufgaben.length === 0 ? (
                <p className="mt-1 text-slate-600">Keine Sonderaufgaben im Planstand.</p>
              ) : (
                <ul className="mt-1.5 space-y-2">
                  {abgangsvorschau.aufgaben.map((a) => (
                    <li
                      key={a.aufgabe_id}
                      className={`rounded border p-2.5 ${
                        a.einzelabhaengig_ohne_reserve
                          ? "border-red-300 bg-red-50"
                          : "border-amber-200 bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{a.bezeichnung}</span>
                        {a.einzelabhaengig_ohne_reserve ? (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-900">
                            ▲ Einzelabhängig ohne Reserve
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                            Reserve / weitere Träger
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-slate-700">
                        Weitere Träger:{" "}
                        <strong>{a.weitere_traeger_labels.join(", ") || "keine"}</strong> · Reserve:{" "}
                        <strong>{a.qualifizierte_reserve_labels.join(", ") || "keine"}</strong>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Zone 1: Kopf & Kopfrechnung */}
      <div className="print-break-inside-avoid rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-sm font-bold text-slate-900">
                {blatt.person.kuerzel}
              </span>
              <h2 className="text-xl font-semibold text-slate-900">
                {blatt.person.name}
                {blatt.person.vorname ? `, ${blatt.person.vorname}` : ""}
              </h2>
              {blatt.person.ist_platzhalter && (
                <span className="rounded bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-900">
                  Platzhalter-Stelle
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {blatt.person.personalgruppe} · Dienstherr: {blatt.person.dienstherr}
              {blatt.person.status ? ` · Status: ${blatt.person.status}` : ""}
              {blatt.person.amt ? ` · Amt: ${blatt.person.amt}` : ""}
            </p>
          </div>
          <div className="text-right text-xs text-slate-600">
            {blatt.person.befristet_bis && (
              <div>
                Befristet bis: <strong className="font-mono">{blatt.person.befristet_bis}</strong>
              </div>
            )}
            {blatt.person.abgang_voraussichtlich && blatt.person.abgang_sicherheit !== "rechnerisch" && (
              <div className="no-print">
                Abgang ({blatt.person.abgang_sicherheit}):{" "}
                <strong className="font-mono">{blatt.person.abgang_voraussichtlich}</strong>
                {blatt.person.abgang_art ? ` (${blatt.person.abgang_art})` : ""}
              </div>
            )}
          </div>
        </div>

        {kr && (
          <div className="rounded border border-slate-200 bg-slate-50 p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Sichtbare Kopfrechnung ({kr.einheit}, Stand {blatt.planstand.halbjahr})
            </div>
            {kr.einheit === "Unterrichtsstunden" ? (
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
                <div className="font-mono text-sm text-slate-900">
                  {formatHours(kr.umfang_ch)} Pflicht
                  {kr.ermaessigung_ch > 0 && ` − ${formatHours(kr.ermaessigung_ch)} Ermäßigung`}
                  {kr.abwesenheit_ch > 0 && ` − ${formatHours(kr.abwesenheit_ch)} Abwesenheit`}
                  {kr.andere_schule_ch > 0 && ` − ${formatHours(kr.andere_schule_ch)} andere Schule`}
                  {kr.mehrleistung_ch > 0 && ` + ${formatHours(kr.mehrleistung_ch)} Mehrleistung`}
                  {kr.anrechnung_ch > 0 && ` − ${formatHours(kr.anrechnung_ch)} Anrechnung`} ={" "}
                  <strong>{formatHours(kr.unterrichtssoll_ch)} Std. Unterrichtssoll</strong>
                </div>
                <div className="font-mono text-sm">
                  Ist: <strong>{formatHours(kr.unterricht_ist_ch + kr.doppelbesetzung_ch)} Std.</strong> ·
                  Saldo:{" "}
                  <strong
                    className={
                      Math.abs(kr.saldo_ch) > 300
                        ? "text-red-800"
                        : Math.abs(kr.saldo_ch) > 100
                          ? "text-amber-900"
                          : "text-emerald-800"
                    }
                  >
                    {formatHours(kr.saldo_ch, true)} Std.
                  </strong>
                </div>
              </div>
            ) : (
              <div className="mt-1 font-mono text-sm text-slate-900">
                Beschäftigungsumfang: <strong>{formatHours(kr.umfang_ch)} Zeitstunden</strong>
              </div>
            )}

            {blatt.kapazitaeten.length > 1 && (
              <div className="mt-3 border-t border-slate-200 pt-2 text-xs text-slate-700">
                <strong>Zeitscheiben im Halbjahr (Wechsel):</strong>
                <ul className="mt-1 space-y-0.5 font-mono">
                  {blatt.kapazitaeten.map((k) => (
                    <li key={`${k.plan_id}-${k.gilt_ab}`}>
                      {k.gilt_ab} bis {k.gilt_bis}: Umfang {formatHours(k.umfang_ch)} Std., Erm.{" "}
                      {formatHours(k.ermaessigung_ch)}, Abw. {formatHours(k.abwesenheit_ch)}, Status:{" "}
                      {k.einsatzstatus}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Zone 2: Aktueller Unterricht & Aufgaben */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="print-break-inside-avoid rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Unterrichtseinsatz ({blatt.unterricht.length} Lerngruppen)
          </h3>
          {blatt.unterricht.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">Kein Unterrichtseinsatz im gewählten Planstand.</p>
          ) : (
            <table className="mt-3 min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-1.5">Fach / Gruppe</th>
                  <th className="px-2 py-1.5">Stufe</th>
                  <th className="px-2 py-1.5">Zeitraum / Status</th>
                  <th className="px-2 py-1.5">Qualifikation</th>
                  <th className="px-2 py-1.5 text-right">Deputat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {blatt.unterricht.map((u) => {
                  const istSpaetererWechsel = !u.wirksam_zum_beginn && u.gilt_ab > blatt.planstand.gilt_ab;
                  const istVerdraengt = !u.wirksam_zum_beginn && !istSpaetererWechsel;
                  return (
                    <tr
                      key={`${u.lerngruppe_id}-${u.ebene}-${u.gilt_ab}`}
                      className={
                        istVerdraengt
                          ? "no-print bg-slate-50/80 text-slate-500"
                          : istSpaetererWechsel
                            ? "bg-blue-50/40"
                            : ""
                      }
                    >
                      <td className="px-2 py-1.5 font-medium text-slate-900">
                        {u.fach_kuerzel} · {u.bezeichnung}
                        {u.doppelbesetzung && <span className="ml-1 text-slate-500">(Doppelbes.)</span>}
                        {istSpaetererWechsel && (
                          <span className="ml-1.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-900">
                            ab {u.gilt_ab}
                          </span>
                        )}
                        {istVerdraengt && (
                          <span className="ml-1.5 rounded bg-slate-200 px-1 py-0.5 text-[10px] font-medium text-slate-700">
                            verdrängt ({u.ebene})
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-slate-600">{u.stufe}</td>
                      <td className="px-2 py-1.5 font-mono text-slate-600">
                        {u.gilt_ab}–{u.gilt_bis}
                        <div className="no-print font-sans text-[10px] text-slate-400">{u.ebene}</div>
                      </td>
                      <td className="px-2 py-1.5">
                        <span
                          className={
                            u.rang === "fachfremd"
                              ? "font-semibold text-amber-900"
                              : "text-slate-600"
                          }
                        >
                          {u.rang}
                        </span>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-semibold text-slate-900">
                        {formatHours(u.deputat_stunden_ch)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="print-break-inside-avoid rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Aufgaben & Funktionen ({blatt.aufgaben.length})
          </h3>
          {blatt.aufgaben.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">Keine weiteren Aufgaben im gewählten Planstand.</p>
          ) : (
            <table className="mt-3 min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-1.5">Aufgabe</th>
                  <th className="px-2 py-1.5">Rolle / Detail</th>
                  <th className="px-2 py-1.5 text-right">Anrechnung</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {blatt.aufgaben.map((a) => (
                  <tr key={a.einsatz_id}>
                    <td className="px-2 py-1.5 font-medium text-slate-900">
                      {a.bezeichnung}
                      {a.gvp_bereich && (
                        <div className="text-[11px] font-normal text-slate-500">{a.gvp_bereich}</div>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-slate-600">
                      {a.rolle}
                      {a.detail ? ` (${a.detail})` : ""}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono text-slate-900">
                      {a.anrechnungsstunden_ch > 0
                        ? `${formatHours(a.anrechnungsstunden_ch)} (${a.anrechnung_aus ?? "Topf"})`
                        : "–"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Zone 3: Formale Qualifikationen & Nachweise (Klasse 1) */}
      <div className="print-break-inside-avoid rounded-lg border border-slate-200 bg-white p-4">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
          Formale Qualifikationen & Pflichtnachweise ({blatt.qualifikationen.length})
        </h3>
        {blatt.qualifikationen.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">Keine formalen Qualifikationen eingetragen.</p>
        ) : (
          <table className="mt-3 min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-1.5">Bezeichnung</th>
                <th className="px-2 py-1.5">Art</th>
                <th className="px-2 py-1.5">Stufe</th>
                <th className="px-2 py-1.5">Nachweis</th>
                <th className="px-2 py-1.5">Gültig bis</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {blatt.qualifikationen.map((q, i) => (
                <tr key={`${q.qualifikation_id}-${i}`}>
                  <td className="px-2 py-1.5 font-medium text-slate-900">{q.bezeichnung}</td>
                  <td className="px-2 py-1.5 text-slate-600">{q.art}</td>
                  <td className="px-2 py-1.5 text-slate-600">{q.stufe ?? "–"}</td>
                  <td className="px-2 py-1.5 text-slate-600">{q.nachweis}</td>
                  <td className="px-2 py-1.5 font-mono">
                    {q.gueltig_bis ? (
                      <span
                        className={
                          q.status === "abgelaufen"
                            ? "font-semibold text-red-800"
                            : q.status === "bald_ablaufend"
                              ? "font-semibold text-amber-900"
                              : "text-slate-700"
                        }
                      >
                        {q.gueltig_bis}
                      </span>
                    ) : (
                      "unbefristet"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Einsatzgeschichte (einklappbar, im Druck ausgeblendet) */}
      {blatt.geschichte.length > 1 && (
        <details className="no-print rounded-lg border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">
            Einsatzgeschichte über alle Planstände ({blatt.geschichte.length} Halbjahre)
          </summary>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {blatt.geschichte.map((g) => (
              <div key={g.plan_id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <div>
                  <strong className="font-mono text-slate-900">{g.halbjahr}</strong>{" "}
                  <span className="text-slate-500">({g.art})</span>
                  {g.einsatz_je_fach.length > 0 && (
                    <span className="ml-2 text-slate-700">
                      Unterricht:{" "}
                      {g.einsatz_je_fach.map((e) => `${e.kuerzel} ${formatHours(e.stunden_ch)}`).join(" · ")}
                    </span>
                  )}
                  {g.aufgaben.length > 0 && (
                    <span className="ml-2 text-slate-600">
                      · Aufgaben: {g.aufgaben.map((a) => a.bezeichnung).join(", ")}
                    </span>
                  )}
                </div>
                <span className="font-mono font-semibold text-slate-900">
                  {formatHours(g.unterricht_ist_ch)} Std.
                </span>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Zone 4: Rückmeldungen, Selbstauskunft (Kl. 2, nur lesend) & Vereinbarungen (Kl. 3) – nie im Klasse-1-Druck */}
      <PersonenblattStufe4Panel
        personId={blatt.person.person_id}
        planId={blatt.planstand.plan_id}
        selbstauskunftAktiv={Boolean(blatt.selbstauskunft_aktiv)}
        wuensche={blatt.wuensche ?? []}
        selbstQualifikationen={blatt.selbst_qualifikationen ?? []}
        rueckmeldungen={blatt.rueckmeldungen ?? []}
        initialVereinbarungen={initialVereinbarungen}
        aufgabenOptionen={aufgabenOptionen}
        schreibgeschuetzt={schreibgeschuetzt}
        heute={druckDatum}
      />

      {/* Rückmeldezeile nur im Ausdruck für die stille Kontrolle */}
      <div className="hidden print-only mt-6 border-t border-slate-400 pt-3 text-xs text-slate-700">
        <p>
          <strong>Hinweis zur stillen Kontrolle:</strong> Bitte prüfen Sie Ihre Unterrichtsstunden, Aufgaben
          und Qualifikationen. Bei Unstimmigkeiten geben Sie der Schulleitung bitte eine kurze sachliche
          Rückmeldung – bitte tragen Sie keine Gründe für Ermäßigungen oder Abwesenheiten ein.
        </p>
      </div>
    </div>
  );
}
