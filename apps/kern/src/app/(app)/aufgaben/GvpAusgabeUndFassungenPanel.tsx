"use client";

import { useState } from "react";
import Link from "next/link";
import type { AufgabenGvpWorkspaceDaten } from "@fachwerk/fach";

export function GvpAusgabeUndFassungenPanel({
  ws,
  readOnly,
  onSelectAufgabe,
  onReload,
}: {
  ws: AufgabenGvpWorkspaceDaten;
  readOnly: boolean;
  onSelectAufgabe: (aufgabeId: string) => void;
  onReload: () => Promise<void>;
}) {
  const [versionsnummer, setVersionsnummer] = useState(
    `${ws.plan.halbjahr}-v${ws.fassungen.length + 1}`,
  );
  const [bemerkung, setBemerkung] = useState("");
  const [selectedFassungId, setSelectedFassungId] = useState<string>("");
  const [anrKollegiumOverride, setAnrKollegiumOverride] = useState<boolean>(ws.gvp_anrechnung_kollegium);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Nachweis-Editor für bestehende Fassung (BASS 21-02 Nr. 5/7)
  const [editFassungId, setEditFassungId] = useState<string | null>(null);
  const [geprueftAm, setGeprueftAm] = useState("");
  const [benehmenAm, setBenehmenAm] = useState("");
  const [genehmigungAm, setGenehmigungAm] = useState("");
  const [aktenzeichen, setAktenzeichen] = useState("");
  const [fassungBem, setFassungBem] = useState("");

  async function handleFassungErstellen(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/aufgaben", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "erstelle_gvp_fassung",
          plan_id: ws.plan.plan_id,
          versionsnummer,
          bemerkung: bemerkung || null,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        versionsnummer?: string;
        backupName?: string | null;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setErr(json.error || "GVP-Fassung konnte nicht gespeichert werden.");
        return;
      }
      setMsg(
        `GVP-Fassung „${json.versionsnummer}“ unveränderlich festgehalten${
          json.backupName ? ` (Vorab-Backup: ${json.backupName})` : ""
        }.`,
      );
      setBemerkung("");
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  function startEditNachweise(f: AufgabenGvpWorkspaceDaten["fassungen"][number]) {
    setEditFassungId(f.fassung_id);
    setGeprueftAm(f.geprueft_am ?? "");
    setBenehmenAm(f.benehmen_am ?? "");
    setGenehmigungAm(f.genehmigung_am ?? "");
    setAktenzeichen(f.aktenzeichen ?? "");
    setFassungBem(f.bemerkung ?? "");
  }

  async function handleSaveNachweise(e: React.FormEvent) {
    e.preventDefault();
    if (!editFassungId) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fetch("/api/aufgaben", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "aktualisiere_gvp_fassung",
          fassung_id: editFassungId,
          geprueft_am: geprueftAm || null,
          benehmen_am: benehmenAm || null,
          genehmigung_am: genehmigungAm || null,
          aktenzeichen: aktenzeichen || null,
          bemerkung: fassungBem || null,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Nachweisdaten konnten nicht gespeichert werden.");
        return;
      }
      setEditFassungId(null);
      setMsg("Nachweisdaten (Prüfung / Benehmen / Genehmigung) gespeichert.");
      await onReload();
    } finally {
      setBusy(false);
    }
  }

  function buildDruckHref(profil: "struktur" | "kollegium" | "vollfassung") {
    const qs = new URLSearchParams({ profil, plan: ws.plan.plan_id });
    if (selectedFassungId) qs.set("fassung", selectedFassungId);
    if (profil === "kollegium") {
      qs.set("anrechnung", ws.gvp_anrechnung_kollegium && anrKollegiumOverride ? "1" : "0");
    }
    return `/aufgaben/gvp-druck?${qs.toString()}`;
  }

  function buildCsvHref(profil: "struktur" | "kollegium" | "vollfassung") {
    const qs = new URLSearchParams({ profil, plan: ws.plan.plan_id, format: "csv" });
    if (selectedFassungId) qs.set("fassung", selectedFassungId);
    if (profil === "kollegium") {
      qs.set("anrechnung", ws.gvp_anrechnung_kollegium && anrKollegiumOverride ? "1" : "0");
    }
    return `/api/aufgaben/gvp?${qs.toString()}`;
  }

  return (
    <div className="space-y-6">
      {msg && (
        <div role="status" className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
          {msg}
        </div>
      )}
      {err && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-950">
          {err}
        </div>
      )}

      {/* 1. Vorab-Prüfliste (Hinweis, keine Sperre) */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          1. Vorab-Prüfung vor der GVP-Ausgabe ({ws.vorab_pruefung.length} Hinweise – keine Sperre)
        </h2>
        {ws.vorab_pruefung.length === 0 ? (
          <p className="mt-2 text-xs text-emerald-800">
            Keine offenen GVP-Hinweise: Alle Aufgaben haben einen Bereich, Funktionsstellen eine Beschreibung,
            Pflichtfunktionen sind besetzt und kein Anrechnungstopf ist überschritten.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-xs">
            {ws.vorab_pruefung.map((h, i) => (
              <li key={`${h.code}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <span
                    className={`mr-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      h.schwere === "warnung" ? "bg-amber-100 text-amber-950" : "bg-blue-100 text-blue-900"
                    }`}
                  >
                    {h.schwere === "warnung" ? "Prüfen" : "Hinweis"}
                  </span>
                  <strong className="text-slate-900">{h.titel}</strong>
                  <div className="mt-0.5 text-slate-600">{h.detail}</div>
                </div>
                {h.aufgabe_id && (
                  <button
                    type="button"
                    onClick={() => onSelectAufgabe(h.aufgabe_id!)}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Zur Aufgabe →
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 2. Drei synchrone GVP-Ausgaben mit Verwechslungsschutz */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Drei synchrone GVP-Ausgaben (mit Verwechslungsschutz)
            </h2>
            <p className="text-xs text-slate-600">
              Alle drei Ausgaben entstehen aus demselben Datenbestand. Jede Seite trägt Ausgabe-Name, Fassung und Stand in der Fußzeile.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="gvp-quelle" className="font-medium text-slate-700">
              Stand für Ausgabe:
            </label>
            <select
              id="gvp-quelle"
              value={selectedFassungId}
              onChange={(e) => setSelectedFassungId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            >
              <option value="">Aktueller Arbeitsstand ({ws.plan.halbjahr})</option>
              {ws.fassungen.map((f) => (
                <option key={f.fassung_id} value={f.fassung_id}>
                  Fassung {f.versionsnummer} ({f.stand})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {/* Ausgabe 1: Aufgabenstruktur ohne Namen */}
          <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-4">
            <div>
              <span className="rounded bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-800">
                Ausgabe 1 · Öffentlich / Struktur
              </span>
              <h3 className="mt-2 text-sm font-semibold text-slate-900">Aufgabenstruktur (ohne Namen)</h3>
              <p className="mt-1 text-xs text-slate-600">
                Funktionsbezogene Gliederung nach BASS 21-02 Nr. 7 (1.1–1.5, 2 + Gremien) ohne Personenzuordnungen,
                Abgangsdaten und Freitext-Nachweise; erkannte Personennamen und Kürzel im Freitext werden automatisch geschwärzt.
                Die Schwärzung ist eine Hilfe, keine Garantie; Hinweise der Vorab-Prüfung beachten.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <Link
                href={buildDruckHref("struktur")}
                className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
              >
                Druckansicht öffnen
              </Link>
              <a
                href={buildCsvHref("struktur")}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                CSV
              </a>
            </div>
          </div>

          {/* Ausgabe 2: Zuständigkeiten (Kollegium) */}
          <div className="flex flex-col justify-between rounded-lg border border-blue-200 bg-blue-50/40 p-4">
            <div>
              <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-900">
                Ausgabe 2 · Intern Kollegium
              </span>
              <h3 className="mt-2 text-sm font-semibold text-slate-900">Zuständigkeiten (Kollegium)</h3>
              <p className="mt-1 text-xs text-slate-600">
                Zuständige (Leitung/Stellvertretung) ohne Abgangsdaten, Befristungen oder Wünsche.
              </p>
              {ws.gvp_anrechnung_kollegium ? (
                <label className="mt-3 flex items-center gap-2 text-xs text-slate-800">
                  <input
                    type="checkbox"
                    checked={anrKollegiumOverride}
                    onChange={(e) => setAnrKollegiumOverride(e.target.checked)}
                  />
                  <span>Anrechnungsstunden in dieser Ausgabe anzeigen</span>
                </label>
              ) : (
                <p className="mt-3 rounded border border-blue-200 bg-white/80 px-2 py-1 text-[11px] text-slate-600">
                  Anrechnungsstunden sind durch die Schuleinstellung verbindlich ausgeblendet (Änderung unter{" "}
                  <Link href="/system" className="text-blue-700 underline">
                    System → Schuleinstellungen
                  </Link>
                  ).
                </p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <Link
                href={buildDruckHref("kollegium")}
                className="rounded bg-blue-800 px-3 py-1.5 font-medium text-white hover:bg-blue-900"
              >
                Druckansicht öffnen
              </Link>
              <a
                href={buildCsvHref("kollegium")}
                className="rounded border border-blue-300 bg-white px-3 py-1.5 font-medium text-blue-950 hover:bg-blue-50"
              >
                CSV
              </a>
            </div>
          </div>

          {/* Ausgabe 3: Vollfassung (SL & Schulaufsicht) */}
          <div className="flex flex-col justify-between rounded-lg border border-red-200 bg-red-50/40 p-4">
            <div>
              <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900">
                Ausgabe 3 · Nicht zur Veröffentlichung
              </span>
              <h3 className="mt-2 text-sm font-semibold text-slate-900">
                Vollfassung (Schulleitung & Schulaufsicht)
              </h3>
              <p className="mt-1 text-xs text-slate-600">
                Vollständig inkl. Anrechnungstöpfen, Befristungen, Fundstellen und NN-Ausschreibungsdaten. Trägt
                auf jeder Seite die Fußzeile „VERTRAULICH – NICHT ZUR VERÖFFENTLICHUNG“.
              </p>
            </div>
            <div className="mt-4 flex flex-wrap gap-2 text-xs">
              <Link
                href={buildDruckHref("vollfassung")}
                className="rounded bg-red-800 px-3 py-1.5 font-medium text-white hover:bg-red-900"
              >
                Druckansicht öffnen
              </Link>
              <a
                href={buildCsvHref("vollfassung")}
                className="rounded border border-red-300 bg-white px-3 py-1.5 font-medium text-red-950 hover:bg-red-50"
              >
                CSV
              </a>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Unveränderliche GVP-Fassungen & Änderungsliste */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">
          3. GVP-Fassungen festhalten, Änderungsliste & Nachweise (BASS 21-02 Nr. 5/7)
        </h2>

        {!readOnly && (
          <form onSubmit={handleFassungErstellen} className="flex flex-wrap items-end gap-3 rounded bg-slate-50 p-3">
            <div>
              <label htmlFor="gvp-ver" className="block text-xs font-medium text-slate-700">
                Versionsnummer
              </label>
              <input
                id="gvp-ver"
                required
                value={versionsnummer}
                onChange={(e) => setVersionsnummer(e.target.value)}
                className="mt-1 w-44 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex-1 min-w-52">
              <label htmlFor="gvp-bem" className="block text-xs font-medium text-slate-700">
                Bemerkung (optional)
              </label>
              <input
                id="gvp-bem"
                value={bemerkung}
                onChange={(e) => setBemerkung(e.target.value)}
                placeholder="z. B. Stand vor Lehrerkonferenz / Vorlage Bezirksregierung"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? "Speichert…" : "Fassung festhalten (inkl. Backup)"}
            </button>
          </form>
        )}

        {ws.fassungen.length === 0 ? (
          <p className="text-xs text-slate-500">
            Für diesen Planstand wurde noch keine unveränderliche GVP-Fassung festgehalten.
          </p>
        ) : (
          <div className="space-y-3">
            {ws.fassungen.map((f) => (
              <div key={f.fassung_id} className="rounded border border-slate-200 p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong className="text-sm text-slate-900">Fassung {f.versionsnummer}</strong>
                    <span className="ml-2 text-slate-500">Stand {f.stand}</span>
                    {f.bemerkung && <span className="ml-2 text-slate-600">· {f.bemerkung}</span>}
                  </div>
                  {!readOnly && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEditNachweise(f)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Prüfung / Benehmen / Genehmigung pflegen
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                  <span>Jährl. Prüfung (Nr. 7): <strong>{f.geprueft_am ?? "offen"}</strong></span>
                  <span>Benehmen (Nr. 5): <strong>{f.benehmen_am ?? "offen"}</strong></span>
                  <span>Genehmigung obere Schulaufsicht: <strong>{f.genehmigung_am ?? "offen"}</strong></span>
                  {f.aktenzeichen && <span>Az.: <strong>{f.aktenzeichen}</strong></span>}
                </div>

                {editFassungId === f.fassung_id && (
                  <form onSubmit={handleSaveNachweise} className="mt-2 grid gap-2 rounded bg-slate-50 p-3 sm:grid-cols-3">
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-700">Geprüft am</span>
                      <input type="date" value={geprueftAm} onChange={(e) => setGeprueftAm(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-700">Benehmen am</span>
                      <input type="date" value={benehmenAm} onChange={(e) => setBenehmenAm(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-700">Genehmigt am</span>
                      <input type="date" value={genehmigungAm} onChange={(e) => setGenehmigungAm(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                    </label>
                    <label className="block">
                      <span className="text-[11px] font-medium text-slate-700">Aktenzeichen</span>
                      <input value={aktenzeichen} onChange={(e) => setAktenzeichen(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                    </label>
                    <label className="block sm:col-span-2">
                      <span className="text-[11px] font-medium text-slate-700">Bemerkung</span>
                      <input value={fassungBem} onChange={(e) => setFassungBem(e.target.value)} className="mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs" />
                    </label>
                    <div className="sm:col-span-3 flex gap-2">
                      <button type="submit" disabled={busy} className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white">
                        Nachweise speichern
                      </button>
                      <button type="button" onClick={() => setEditFassungId(null)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs">
                        Abbrechen
                      </button>
                    </div>
                  </form>
                )}

                {f.diff_zur_vorfassung.length > 0 && (
                  <details className="border-t border-slate-100 pt-2">
                    <summary className="cursor-pointer font-medium text-slate-700">
                      Änderungsliste gegenüber Vorfassung ({f.diff_zur_vorfassung.length} Änderungen)
                    </summary>
                    <ul className="mt-2 space-y-1 pl-3">
                      {f.diff_zur_vorfassung.map((d) => (
                        <li key={d.aufgabe_id}>
                          <span className="font-semibold">
                            [{d.art === "neu" ? "NEU" : d.art === "entfallen" ? "ENTFALLEN" : "GEÄNDERT"}]{" "}
                            {d.bezeichnung}:
                          </span>{" "}
                          {d.details.join(" · ")}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
