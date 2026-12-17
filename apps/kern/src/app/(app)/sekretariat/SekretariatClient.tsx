"use client";

import { useState } from "react";
import type { SekretariatWorkspaceDaten } from "@fachwerk/fach";

export function SekretariatClient({
  initialWorkspace,
  initialTab,
}: {
  initialWorkspace: SekretariatWorkspaceDaten;
  initialTab: "nachweise" | "svws";
}) {
  const [ws, setWs] = useState<SekretariatWorkspaceDaten>(initialWorkspace);
  const [tab, setTab] = useState<"nachweise" | "svws">(initialTab);
  const [berFilter, setBerFilter] = useState<"offen" | "erledigt" | "alle">("offen");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // „Neuen Nachweis eintragen“-Formular (UI/UX §2: neuer Eintrag, erhält Historie!)
  const [nwPersonId, setNwPersonId] = useState("");
  const [nwQualId, setNwQualId] = useState("");
  const [nwNachweis, setNwNachweis] = useState("");
  const [nwErworben, setNwErworben] = useState(new Date().toISOString().slice(0, 10));
  const [nwGueltigBis, setNwGueltigBis] = useState("");

  // Manueller SVWS-Hinweis
  const [berText, setBerText] = useState("");
  const [berBezug, setBerBezug] = useState("");

  // Externer Vertrag bearbeiten
  const [extEditId, setExtEditId] = useState<string | null>(null);
  const [extDienstherr, setExtDienstherr] = useState("");
  const [extBefristetBis, setExtBefristetBis] = useState("");

  async function reload() {
    const qs = ws.plan_id ? `?plan=${encodeURIComponent(ws.plan_id)}` : "";
    const res = await fetch(`/api/sekretariat${qs}`);
    const json = (await res.json()) as { ok?: boolean; workspace?: SekretariatWorkspaceDaten };
    if (res.ok && json.ok && json.workspace) setWs(json.workspace);
  }

  async function postAktion(body: Record<string, unknown>, successMsg: string) {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/sekretariat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Aktion fehlgeschlagen.");
        return false;
      }
      setMsg(successMsg);
      await reload();
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function handleNeuerNachweis(e: React.FormEvent) {
    e.preventDefault();
    const ok = await postAktion(
      {
        aktion: "neuer_nachweis",
        person_id: nwPersonId,
        qualifikation_id: nwQualId,
        nachweis: nwNachweis,
        erworben_am: nwErworben,
        gueltig_bis: nwGueltigBis || null,
      },
      "Neuer Nachweis eingetragen (frühere Nachweise bleiben in der Historie erhalten).",
    );
    if (ok) {
      setNwNachweis("");
      setNwGueltigBis("");
    }
  }

  async function handleNeueBerichtigung(e: React.FormEvent) {
    e.preventDefault();
    const ok = await postAktion(
      {
        aktion: "berichtigung_neu",
        plan_id: ws.plan_id,
        text_inhalt: berText,
        bezug: berBezug || null,
      },
      "Hinweis für die SVWS-Berichtigungsliste aufgenommen.",
    );
    if (ok) {
      setBerText("");
      setBerBezug("");
    }
  }

  const gefilterteBerichtigungen = ws.berichtigungen.filter((b) =>
    berFilter === "alle" ? true : b.status === berFilter,
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Sekretariat</h1>
          <p className="mt-1 text-sm text-slate-600">
            Zwei fokussierte Arbeitslisten (Schutzklasse 1): <strong>Nachweise & Fristen</strong> sowie{" "}
            <strong>Im SVWS zu berichtigen</strong>
            {ws.halbjahr ? ` · Planstand ${ws.halbjahr}` : ""}.
          </p>
        </div>
        <div className="no-print flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Arbeitsliste drucken
          </button>
        </div>
      </div>

      {msg && (
        <div role="status" className="no-print rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs text-emerald-950">
          {msg}
        </div>
      )}
      {err && (
        <div role="alert" className="no-print rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs text-red-950">
          {err}
        </div>
      )}

      {/* Genau 2 Reiter nach UI/UX-Konzept §2 */}
      <div className="no-print flex gap-2 border-b border-slate-200 pb-2 text-sm" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "nachweise"}
          onClick={() => setTab("nachweise")}
          className={`rounded px-3 py-1.5 font-medium ${
            tab === "nachweise" ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          1. Nachweise & Fristen ({ws.zaehler.nachweise_abgelaufen_oder_fehlt + ws.zaehler.nachweise_bald_ablaufend}{" "}
          handlungsbedürftig)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "svws"}
          onClick={() => setTab("svws")}
          className={`rounded px-3 py-1.5 font-medium ${
            tab === "svws" ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          2. Im SVWS zu berichtigen ({ws.zaehler.berichtigungen_offen} offen)
        </button>
      </div>

      {/* REITER 1: Nachweise & Fristen (+ Externe Vertragsdaten) */}
      {tab === "nachweise" && (
        <div className="space-y-6">
          {/* Handlung „Neuen Nachweis eintragen“ */}
          <form
            onSubmit={handleNeuerNachweis}
            className="no-print rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Neuen Nachweis eintragen</h2>
              <p className="text-slate-600">
                Jeder neue Pflichtnachweis (z. B. Erste Hilfe, Rettungsfähigkeit, Strahlenschutz) wird als eigener
                Datensatz mit Ausstellungs- und Ablaufdatum gespeichert; ältere Nachweise bleiben nachvollziehbar.
              </p>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-5">
              <select
                required
                value={nwPersonId}
                onChange={(e) => setNwPersonId(e.target.value)}
                aria-label="Person wählen"
                className="rounded border border-slate-300 bg-white px-2 py-1.5"
              >
                <option value="">Person wählen…</option>
                {ws.personen_optionen.map((p) => (
                  <option key={p.person_id} value={p.person_id}>
                    {p.kuerzel} – {p.name}
                  </option>
                ))}
              </select>
              <select
                required
                value={nwQualId}
                onChange={(e) => setNwQualId(e.target.value)}
                aria-label="Qualifikation wählen"
                className="rounded border border-slate-300 bg-white px-2 py-1.5"
              >
                <option value="">Nachweisart wählen…</option>
                {ws.qualifikationen_optionen.map((q) => (
                  <option key={q.qualifikation_id} value={q.qualifikation_id}>
                    {q.bezeichnung}
                  </option>
                ))}
              </select>
              <input
                required
                value={nwNachweis}
                onChange={(e) => setNwNachweis(e.target.value)}
                placeholder="Bescheinigung / Kurs (z. B. DRK-Kurs)"
                className="rounded border border-slate-300 px-2.5 py-1.5"
              />
              <input
                type="date"
                required
                value={nwErworben}
                onChange={(e) => setNwErworben(e.target.value)}
                title="Ausgestellt / erworben am"
                className="rounded border border-slate-300 px-2 py-1.5"
              />
              <input
                type="date"
                value={nwGueltigBis}
                onChange={(e) => setNwGueltigBis(e.target.value)}
                title="Gültig bis (optional bei unbefristet)"
                className="rounded border border-slate-300 px-2 py-1.5"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Neuen Nachweis eintragen
            </button>
          </form>

          {/* Nachweis-Tabelle */}
          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Person</th>
                  <th className="px-3 py-2">Pflichtnachweis / Qualifikation</th>
                  <th className="px-3 py-2">Aktuelle Bescheinigung</th>
                  <th className="px-3 py-2">Gültig bis</th>
                  <th className="px-3 py-2">Betroffene Aufgaben</th>
                  <th className="no-print px-3 py-2 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ws.nachweise.map((n) => {
                  const badge =
                    n.status === "fehlt_bei_traeger"
                      ? { cls: "bg-red-100 text-red-900", label: "▲ Nachweis fehlt" }
                      : n.status === "abgelaufen"
                        ? { cls: "bg-red-100 text-red-900", label: "▲ Abgelaufen" }
                        : n.status === "bald_ablaufend"
                          ? { cls: "bg-amber-100 text-amber-950", label: "● Läuft bald ab" }
                          : n.status === "demnaechst"
                            ? { cls: "bg-blue-100 text-blue-900", label: "○ In < 12 Mon." }
                            : { cls: "bg-emerald-100 text-emerald-900", label: "✓ Gültig" };

                  return (
                    <tr key={n.key}>
                      <td className="px-3 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-mono font-semibold text-slate-900">{n.kuerzel}</span>{" "}
                        <span className="text-slate-700">{n.name}{n.vorname ? `, ${n.vorname}` : ""}</span>
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{n.qualifikation_bezeichnung}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {n.aktueller_nachweis ?? "–"}
                        {n.historie_anzahl > 1 && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-600">
                            {n.historie_anzahl} Einträge
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-700">{n.gueltig_bis ?? "unbefristet"}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {n.betroffene_aufgaben.length > 0 ? n.betroffene_aufgaben.join(", ") : "–"}
                      </td>
                      <td className="no-print px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setNwPersonId(n.person_id);
                            setNwQualId(n.qualifikation_id);
                            window.scrollTo({ top: 0, behavior: "smooth" });
                          }}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Neuen Nachweis eintragen
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {ws.nachweise.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-4 text-center text-slate-500">
                      Noch keine zeitlich befristeten Pflichtnachweise hinterlegt.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Optionale Vertragsdaten externer / nichtlehrender Beschäftigter */}
          {ws.externe_vertraege.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
              <h2 className="text-sm font-semibold text-slate-900">
                Vertragsdaten externer / nichtlehrender Beschäftigter ({ws.externe_vertraege.length})
              </h2>
              <table className="min-w-full divide-y divide-slate-200 text-left">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2">Person</th>
                    <th className="px-2.5 py-2">Gruppe</th>
                    <th className="px-2.5 py-2">Träger / Dienstherr</th>
                    <th className="px-2.5 py-2">Befristet bis</th>
                    <th className="no-print px-2.5 py-2 text-right">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ws.externe_vertraege.map((e) => (
                    <tr key={e.person_id}>
                      <td className="px-2.5 py-2">
                        <span className="font-mono font-semibold">{e.kuerzel}</span> – {e.name}
                        {e.vorname ? `, ${e.vorname}` : ""}
                      </td>
                      <td className="px-2.5 py-2 text-slate-600">{e.personalgruppe}</td>
                      <td className="px-2.5 py-2 text-slate-700">
                        {extEditId === e.person_id ? (
                          <input
                            value={extDienstherr}
                            onChange={(ev) => setExtDienstherr(ev.target.value)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                          />
                        ) : (
                          e.dienstherr
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono">
                        {extEditId === e.person_id ? (
                          <input
                            type="date"
                            value={extBefristetBis}
                            onChange={(ev) => setExtBefristetBis(ev.target.value)}
                            className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                          />
                        ) : (
                          e.befristet_bis ?? "unbefristet"
                        )}
                      </td>
                      <td className="no-print px-2.5 py-2 text-right">
                        {extEditId === e.person_id ? (
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                postAktion(
                                  {
                                    aktion: "externer_vertrag",
                                    person_id: e.person_id,
                                    dienstherr: extDienstherr,
                                    befristet_bis: extBefristetBis || null,
                                  },
                                  "Vertragsdaten aktualisiert.",
                                ).then((ok) => {
                                  if (ok) setExtEditId(null);
                                })
                              }
                              className="rounded bg-slate-900 px-2 py-0.5 text-white"
                            >
                              Speichern
                            </button>
                            <button
                              type="button"
                              onClick={() => setExtEditId(null)}
                              className="rounded border border-slate-300 px-2 py-0.5"
                            >
                              Abbrechen
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setExtEditId(e.person_id);
                              setExtDienstherr(e.dienstherr);
                              setExtBefristetBis(e.befristet_bis ?? "");
                            }}
                            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-slate-700 hover:bg-slate-50"
                          >
                            Bearbeiten
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* REITER 2: Im SVWS zu berichtigen */}
      {tab === "svws" && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
            <div className="flex gap-1.5">
              {(
                [
                  ["offen", `Offen (${ws.zaehler.berichtigungen_offen})`],
                  ["erledigt", `Erledigt (${ws.zaehler.berichtigungen_erledigt})`],
                  ["alle", `Alle (${ws.berichtigungen.length})`],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setBerFilter(id)}
                  className={`rounded px-2.5 py-1 font-medium ${
                    berFilter === id
                      ? "bg-slate-900 text-white"
                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-slate-500">
              Punkte aus SVWS-Importen haken sich beim Folgeimport automatisch ab, sobald der Fehler im SVWS behoben ist.
            </span>
          </div>

          <form
            onSubmit={handleNeueBerichtigung}
            className="no-print flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs"
          >
            <label className="flex-1 min-w-60">
              <span className="font-medium text-slate-700">Neuen SVWS-Berichtigungshinweis erfassen</span>
              <input
                required
                value={berText}
                onChange={(e) => setBerText(e.target.value)}
                placeholder="z. B. Kurs CH-GK1 fehlt Lehrkraft in SchILD / doppeltes Kürzel prüfen"
                className="mt-1 w-full rounded border border-slate-300 px-2.5 py-1.5"
              />
            </label>
            <label>
              <span className="font-medium text-slate-700">Bezug (optional)</span>
              <input
                value={berBezug}
                onChange={(e) => setBerBezug(e.target.value)}
                placeholder="Kürzel / Klasse"
                className="mt-1 w-32 rounded border border-slate-300 px-2.5 py-1.5"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white"
            >
              Aufnehmen
            </button>
          </form>

          <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Bezug / Quelle</th>
                  <th className="px-3 py-2">Im SVWS zu berichtigen</th>
                  <th className="px-3 py-2">Stand</th>
                  <th className="no-print px-3 py-2 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gefilterteBerichtigungen.map((b) => (
                  <tr key={b.berichtigung_id}>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                          b.status === "offen"
                            ? "bg-amber-100 text-amber-950"
                            : "bg-emerald-100 text-emerald-900"
                        }`}
                      >
                        {b.status === "offen" ? "Offen" : "Erledigt"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-mono font-semibold text-slate-800">{b.bezug ?? b.code}</div>
                      <div className="text-[11px] text-slate-500">{b.quelle}</div>
                    </td>
                    <td className="px-3 py-2 text-slate-900">
                      <div>{b.text_inhalt}</div>
                      {b.erledigt_von && (
                        <div className="text-[11px] text-slate-500">
                          Erledigt von {b.erledigt_von} ({b.erledigt_am?.slice(0, 10)})
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-500">{b.erstellt_am.slice(0, 10)}</td>
                    <td className="no-print px-3 py-2 text-right">
                      {!b.ist_rueckmeldung && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            postAktion(
                              {
                                aktion: "berichtigung_status",
                                berichtigung_id: b.berichtigung_id,
                                status: b.status === "offen" ? "erledigt" : "offen",
                              },
                              b.status === "offen"
                                ? "Als im SVWS berichtigt abgehakt."
                                : "Hinweis wieder geöffnet.",
                            )
                          }
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {b.status === "offen" ? "✓ Abhaken" : "Wieder öffnen"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {gefilterteBerichtigungen.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-4 text-center text-slate-500">
                      Keine Einträge in dieser Ansicht.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
