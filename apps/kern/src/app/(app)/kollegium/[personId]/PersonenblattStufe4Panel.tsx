"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { PersonenblattDaten, VereinbarungDetailRec } from "@fachwerk/fach";

const UNTERSTUETZUNG_OPTIONEN = [
  "Einarbeitung im Tandem",
  "Fortbildung",
  "Entlastung",
  "erweiterte Verantwortung",
  "Klärung",
] as const;

export function PersonenblattStufe4Panel({
  personId,
  planId,
  selbstauskunftAktiv,
  wuensche,
  selbstQualifikationen = [],
  rueckmeldungen,
  initialVereinbarungen,
  aufgabenOptionen,
  schreibgeschuetzt,
  heute,
}: {
  personId: string;
  planId: string;
  selbstauskunftAktiv: boolean;
  wuensche: NonNullable<PersonenblattDaten["wuensche"]>;
  selbstQualifikationen?: NonNullable<PersonenblattDaten["selbst_qualifikationen"]>;
  rueckmeldungen: NonNullable<PersonenblattDaten["rueckmeldungen"]>;
  initialVereinbarungen: VereinbarungDetailRec[];
  aufgabenOptionen: Array<{ aufgabe_id: string; bezeichnung: string; art: string }>;
  schreibgeschuetzt: boolean;
  heute: string;
}) {
  const router = useRouter();
  const [vereinbarungen, setVereinbarungen] = useState<VereinbarungDetailRec[]>(initialVereinbarungen);
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editVersion, setEditVersion] = useState<number | undefined>(undefined);
  const [aufgabeId, setAufgabeId] = useState(aufgabenOptionen[0]?.aufgabe_id ?? "");
  const [ziel, setZiel] = useState("");
  const [unterstuetzung, setUnterstuetzung] = useState<string>(UNTERSTUETZUNG_OPTIONEN[0]);
  const [termin, setTermin] = useState("");
  const [status, setStatus] = useState<"offen" | "erreicht" | "beendet">("offen");
  const [gespraechAm, setGespraechAm] = useState(heute);
  const [rueckspracheBis, setRueckspracheBis] = useState("");

  const [antwortId, setAntwortId] = useState<string | null>(null);
  const [antwortStatus, setAntwortStatus] = useState<"im_svws_berichtigen" | "im_werkzeug_berichtigt" | "bestaetigt">(
    "im_svws_berichtigen",
  );
  const [antwortText, setAntwortText] = useState("");

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  function startNewVereinbarung() {
    setEditId(null);
    setEditVersion(undefined);
    setAufgabeId(aufgabenOptionen[0]?.aufgabe_id ?? "");
    setZiel("");
    setUnterstuetzung(UNTERSTUETZUNG_OPTIONEN[0]);
    setTermin("");
    setStatus("offen");
    setGespraechAm(heute);
    setRueckspracheBis("");
    setFormOpen(true);
  }

  function startEditVereinbarung(v: VereinbarungDetailRec) {
    setEditId(v.vereinbarung_id);
    setEditVersion(v.version);
    setAufgabeId(v.aufgabe_id);
    setZiel(v.ziel);
    setUnterstuetzung(v.unterstuetzung);
    setTermin(v.termin ?? "");
    setStatus((["offen", "erreicht", "beendet"].includes(v.status) ? v.status : "offen") as "offen" | "erreicht" | "beendet");
    setGespraechAm(v.gespraech_am);
    setRueckspracheBis(v.ruecksprache_bis ?? "");
    setFormOpen(true);
  }

  async function handleSaveVereinbarung(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/vereinbarungen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(editId ? { vereinbarung_id: editId, expected_version: editVersion } : {}),
          person_id: personId,
          aufgabe_id: aufgabeId,
          ziel,
          unterstuetzung,
          termin: termin.trim() || null,
          status,
          gespraech_am: gespraechAm,
          ruecksprache_bis: rueckspracheBis.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        bestaetigung_zurueckgesetzt?: boolean;
        vereinbarungen?: VereinbarungDetailRec[];
      };
      if (!res.ok || !json.ok) {
        setMsg({ type: "err", text: json.error || "Speichern fehlgeschlagen." });
        return;
      }
      if (json.vereinbarungen) setVereinbarungen(json.vereinbarungen);
      setFormOpen(false);
      setMsg({
        type: "ok",
        text: json.bestaetigung_zurueckgesetzt
          ? "Vereinbarung geändert. Die Bestätigung der Lehrkraft wurde automatisch zurückgesetzt und muss im Portal neu bestätigt werden."
          : "Vereinbarung gespeichert (wartet nach Portal-Abgleich auf Bestätigung der Lehrkraft).",
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteVereinbarung(vid: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/vereinbarungen", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ vereinbarung_id: vid }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setMsg({ type: "err", text: json.error || "Löschen fehlgeschlagen." });
        return;
      }
      setVereinbarungen((prev) => prev.filter((v) => v.vereinbarung_id !== vid));
      setMsg({ type: "ok", text: "Vereinbarung gelöscht." });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleAnswerRueckmeldung(e: React.FormEvent) {
    e.preventDefault();
    if (!antwortId) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/rueckmeldungen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rueckmeldung_id: antwortId,
          status: antwortStatus,
          antwort_text: antwortText,
          plan_id: planId,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; svws_berichtigung_id?: string | null; error?: string };
      if (!res.ok || !json.ok) {
        setMsg({ type: "err", text: json.error || "Antwort konnte nicht gespeichert werden." });
        return;
      }
      setAntwortId(null);
      setAntwortText("");
      setMsg({
        type: "ok",
        text: json.svws_berichtigung_id
          ? "Rückmeldung beantwortet und automatisch in die Sekretariatsliste „Im SVWS zu berichtigen“ aufgenommen."
          : "Rückmeldung beantwortet (Status wird beim nächsten Portal-Abgleich sichtbar).",
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="no-print space-y-6">
      {msg && (
        <div
          role={msg.type === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-3 text-sm ${
            msg.type === "err"
              ? "border-red-300 bg-red-50 text-red-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Rückmeldungen (4-Stationen-Ablauf, Schutzklasse 1) */}
      <div id="rueckmeldungen" className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Rückmeldungen aus dem Lehrkräfte-Portal ({rueckmeldungen.length})
          </h3>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
            Schutzklasse 1 · 4-Stationen-Ablauf
          </span>
        </div>
        {rueckmeldungen.length === 0 ? (
          <p className="text-xs text-slate-500">Keine gemeldeten Unstimmigkeiten für diese Person.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {rueckmeldungen.map((r) => {
              const statusBadge =
                r.status === "offen"
                  ? { cls: "bg-amber-100 text-amber-950", label: "Offen" }
                  : r.status === "im_svws_berichtigen"
                    ? { cls: "bg-blue-100 text-blue-900", label: "Wird im SVWS berichtigt" }
                    : r.status === "im_werkzeug_berichtigt"
                      ? { cls: "bg-emerald-100 text-emerald-900", label: "Im Werkzeug berichtigt" }
                      : { cls: "bg-slate-200 text-slate-800", label: "Angabe stimmt" };
              return (
                <li key={r.rueckmeldung_id} className="py-2.5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${statusBadge.cls}`}>
                        {statusBadge.label}
                      </span>{" "}
                      <strong className="text-slate-900">{r.bezug_typ}</strong> ({r.bezug_id}) ·{" "}
                      <span className="font-mono text-slate-500">{r.erstellt_am.slice(0, 10)}</span>
                      <p className="mt-1 text-slate-800">{r.text_inhalt}</p>
                      {r.antwort_text && (
                        <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-slate-700">
                          <strong>Antwort Schulleitung:</strong> {r.antwort_text}
                        </p>
                      )}
                    </div>
                    {!schreibgeschuetzt && (
                      <button
                        type="button"
                        onClick={() => {
                          setAntwortId(antwortId === r.rueckmeldung_id ? null : r.rueckmeldung_id);
                          setAntwortText(r.antwort_text ?? "");
                        }}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                      >
                        {antwortId === r.rueckmeldung_id ? "Schließen" : "Beantworten"}
                      </button>
                    )}
                  </div>

                  {antwortId === r.rueckmeldung_id && (
                    <form onSubmit={handleAnswerRueckmeldung} className="rounded border border-blue-200 bg-blue-50/50 p-3 space-y-2">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className="space-y-1">
                          <span className="block font-medium text-slate-700">Entscheidung</span>
                          <select
                            value={antwortStatus}
                            onChange={(e) =>
                              setAntwortStatus(
                                e.target.value as "im_svws_berichtigen" | "im_werkzeug_berichtigt" | "bestaetigt",
                              )
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                          >
                            <option value="im_svws_berichtigen">Wird im SVWS berichtigt (→ Sekretariat)</option>
                            <option value="im_werkzeug_berichtigt">Im Werkzeug berichtigt</option>
                            <option value="bestaetigt">Angabe stimmt</option>
                          </select>
                        </label>
                        <label className="space-y-1 sm:col-span-2">
                          <span className="block font-medium text-slate-700">Kurze Antwort an die Lehrkraft</span>
                          <input
                            type="text"
                            required
                            maxLength={600}
                            value={antwortText}
                            onChange={(e) => setAntwortText(e.target.value)}
                            placeholder="z. B. Übernehmen wir mit dem nächsten SVWS-Abgleich."
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1"
                          />
                        </label>
                      </div>
                      {antwortStatus === "im_svws_berichtigen" && (
                        <p className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
                          <strong>Hinweis (Schutzklasse 1):</strong> Dieser Antworttext erscheint auf der
                          Sekretariatsliste „Im SVWS zu berichtigen“ – bitte nur sachliche Angaben, keine sensiblen
                          Gründe eintragen.
                        </p>
                      )}
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded bg-blue-800 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
                      >
                        Antwort speichern
                      </button>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Wünsche (Schutzklasse 2 – strikt NUR wenn selbstauskunft_aktiv === true, streng schreibgeschützt für SL!) */}
      {selbstauskunftAktiv && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-indigo-950">
              Selbstauskunft / Wünsche ({wuensche.length})
            </h3>
            <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-950">
              Schutzklasse 2 · Nur lesend (ausschließlich im Portal durch die Lehrkraft bearbeitbar)
            </span>
          </div>
          {wuensche.length === 0 ? (
            <p className="text-xs text-slate-600">Keine aktiven Wünsche hinterlegt.</p>
          ) : (
            <ul className="divide-y divide-indigo-100 rounded border border-indigo-200 bg-white text-xs">
              {wuensche.map((w) => (
                <li key={w.wunsch_id} className="px-3 py-2.5 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {w.richtung}: {w.ziel_label}
                      {w.stufe ? ` (${w.stufe}${w.jahrgang ? ` · Jg. ${w.jahrgang}` : ""})` : ""}
                    </div>
                    {w.text_inhalt && <p className="mt-0.5 text-slate-700">{w.text_inhalt}</p>}
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {w.stunden_von_ch != null || w.stunden_bis_ch != null
                        ? `Umfang: ${w.stunden_von_ch != null ? formatHours(w.stunden_von_ch) : "?"}–${
                            w.stunden_bis_ch != null ? formatHours(w.stunden_bis_ch) : "?"
                          } Std. · `
                        : ""}
                      {w.ab_halbjahr ? `ab ${w.ab_halbjahr} · ` : ""}
                      Verfällt am {w.verfaellt_am ?? "–"}
                    </div>
                  </div>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    Sichtbar: {w.sichtbar_fuer}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* P0-1 & P2-32: Selbst gemeldete Kenntnisse getrennt von formalen Pflichtnachweisen (Zone 3) */}
          <div className="border-t border-indigo-200/70 pt-3 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-indigo-950">
              Selbst gemeldete Kenntnisse &amp; Erfahrungen ({selbstQualifikationen.length})
            </h4>
            {selbstQualifikationen.length === 0 ? (
              <p className="text-xs text-slate-600">Keine freiwillig gemeldeten Kenntnisse hinterlegt.</p>
            ) : (
              <ul className="flex flex-wrap gap-2 text-xs">
                {selbstQualifikationen.map((q) => (
                  <li
                    key={q.id}
                    className="rounded border border-indigo-200 bg-white px-2.5 py-1 text-slate-800"
                  >
                    <strong>{q.bezeichnung}</strong>{" "}
                    <span className="text-slate-500">
                      ({q.art} · Sichtbar: {q.sichtbar_fuer})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Vereinbarungen (Schutzklasse 3 – Zwei-Seiten-Bestätigung) */}
      <div id="vereinbarungen" className="rounded-lg border border-amber-200 bg-amber-50/30 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold uppercase tracking-wide text-amber-950">
              Vereinbarungen ({vereinbarungen.length})
            </h3>
            <p className="text-[11px] text-slate-600">
              Schutzklasse 3 · Nur für Schulleitung &amp; betroffene Lehrkraft sichtbar · Zwei-Seiten-Bestätigung (jede
              inhaltliche Änderung setzt die Lehrkraft-Bestätigung automatisch zurück).
            </p>
          </div>
          {!schreibgeschuetzt && (
            <button
              type="button"
              onClick={startNewVereinbarung}
              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              + Vereinbarung anlegen
            </button>
          )}
        </div>

        {formOpen && !schreibgeschuetzt && (
          <form onSubmit={handleSaveVereinbarung} className="rounded border border-amber-300 bg-white p-4 space-y-3 text-xs">
            <div className="font-semibold text-slate-900">
              {editId ? "Vereinbarung bearbeiten (Bestätigung wird bei Inhaltsänderung zurückgesetzt)" : "Neue Vereinbarung"}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Aufgabe / Bezug</span>
                <select
                  required
                  value={aufgabeId}
                  onChange={(e) => setAufgabeId(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                >
                  {aufgabenOptionen.map((a) => (
                    <option key={a.aufgabe_id} value={a.aufgabe_id}>
                      {a.bezeichnung} ({a.art})
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Unterstützung</span>
                <select
                  value={unterstuetzung}
                  onChange={(e) => setUnterstuetzung(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                >
                  {UNTERSTUETZUNG_OPTIONEN.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Status</span>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "offen" | "erreicht" | "beendet")}
                  className="w-full rounded border border-slate-300 px-2 py-1.5"
                >
                  <option value="offen">offen</option>
                  <option value="erreicht">erreicht</option>
                  <option value="beendet">beendet</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Gesprächsdatum</span>
                <input
                  type="date"
                  required
                  value={gespraechAm}
                  onChange={(e) => setGespraechAm(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Termin (optional)</span>
                <input
                  type="date"
                  value={termin}
                  onChange={(e) => setTermin(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="block font-medium text-slate-700">Neutraler Hinweis „Rücksprache bis“</span>
                <input
                  type="date"
                  value={rueckspracheBis}
                  onChange={(e) => setRueckspracheBis(e.target.value)}
                  className="w-full rounded border border-slate-300 px-2 py-1.5 font-mono"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="block font-medium text-slate-700">Ziel (sachliche Beschreibung)</span>
              <textarea
                required
                rows={2}
                maxLength={1000}
                value={ziel}
                onChange={(e) => setZiel(e.target.value)}
                className="w-full rounded border border-slate-300 p-2"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Speichern
              </button>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Abbrechen
              </button>
            </div>
          </form>
        )}

        {vereinbarungen.length === 0 ? (
          <p className="text-xs text-slate-600">Keine Vereinbarungen hinterlegt.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {vereinbarungen.map((v) => (
              <li key={v.vereinbarung_id} className="rounded border border-amber-200 bg-white p-3 space-y-1.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900">{v.aufgabe_bezeichnung}</span>{" "}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                      {v.unterstuetzung}
                    </span>{" "}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{v.status}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {v.von_beiden_bestaetigt ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                        ✓ Von beiden bestätigt
                      </span>
                    ) : (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
                        Wartet auf Bestätigung im Portal
                      </span>
                    )}
                    {!schreibgeschuetzt && (
                      <>
                        <button
                          type="button"
                          onClick={() => startEditVereinbarung(v)}
                          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                        >
                          Bearbeiten
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteVereinbarung(v.vereinbarung_id)}
                          className="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50"
                        >
                          Löschen
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <p className="text-slate-800">{v.ziel}</p>
                <div className="text-[11px] text-slate-500">
                  Gespräch: {v.gespraech_am}
                  {v.termin ? ` · Termin: ${v.termin}` : ""}
                  {v.ruecksprache_bis ? ` · Rücksprache-Hinweis aktiv bis ${v.ruecksprache_bis}` : ""}
                  {v.von_beiden_bestaetigt && (
                    <span>
                      {" · "}
                      {v.herkunft_paket_nr != null
                        ? `Bestätigt über Rück-Paket #${v.herkunft_paket_nr}${
                            v.herkunft_sign_fingerabdruck ? ` (${v.herkunft_sign_fingerabdruck.slice(0, 8)}…)` : ""
                          }`
                        : "Historisch übernommen (vor Portal-Nachweis)"}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
