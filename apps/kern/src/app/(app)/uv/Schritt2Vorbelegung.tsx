"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { UvWorkspaceDaten } from "@fachwerk/fach";

export function Schritt2Vorbelegung({
  ws,
  selectedFachId,
  onSelectFach,
  kannSchreiben,
  onOpenLerngruppe,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  selectedFachId: string;
  onSelectFach: (fid: string) => void;
  kannSchreiben: boolean;
  onOpenLerngruppe: (lgId: string) => void;
  onMutateDone: (msg: string) => void;
}) {
  const router = useRouter();
  const [subTab, setSubTab] = useState<"lerngruppen" | "fachrahmen">("lerngruppen");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // Fachrahmen Formular
  const [frPersonId, setFrPersonId] = useState(ws.lehrkraefte[0]?.person_id ?? "");
  const [frStufe, setFrStufe] = useState<"alle" | "Sek I" | "Sek II">("alle");
  const [frStd, setFrStd] = useState("12");
  const [frTol, setFrTol] = useState("1");

  const fachLgs = useMemo(
    () => ws.lerngruppen.filter((l) => l.fach_id === selectedFachId),
    [ws.lerngruppen, selectedFachId],
  );
  const fachMeta = ws.faecher.find((f) => f.fach_id === selectedFachId);
  const fachGesperrt = fachMeta?.status === "entschieden";

  const qualLehrkraefteFuerFach = useMemo(() => {
    return ws.lehrkraefte.filter((lk) => {
      const q = lk.qualifikationen_je_fach[selectedFachId];
      return Boolean(q && (q.sek1 || q.sek2));
    });
  }, [ws.lehrkraefte, selectedFachId]);

  function toggleId(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function selectAlleMitVorgaenger() {
    setSelectedIds(fachLgs.filter((l) => l.vorgaenger_person_id).map((l) => l.lerngruppe_id));
  }

  function selectQ2MitVorgaenger() {
    setSelectedIds(
      fachLgs.filter((l) => l.jahrgang.toUpperCase() === "Q2" && l.vorgaenger_person_id).map((l) => l.lerngruppe_id),
    );
  }

  async function handleSammelVorbelegung() {
    if (selectedIds.length === 0) return;
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "vorbelegung_sammel",
          plan_id: ws.plan.plan_id,
          lerngruppe_ids: selectedIds,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        vorbelegt?: number;
        uebersprungen?: number;
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Sammel-Vorbelegung fehlgeschlagen.");
        return;
      }
      setSelectedIds([]);
      onMutateDone(
        `📌 ${json.vorbelegt ?? 0} Lerngruppen mit bisheriger Lehrkraft vorbelegt${
          json.uebersprungen ? ` (${json.uebersprungen} übersprungen)` : ""
        }.`,
      );
      router.refresh();
    } catch {
      setErr("Netzwerkfehler.");
    } finally {
      setBusy(false);
    }
  }

  async function handleEinzelVorbelegung(lgId: string, personId: string | null) {
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "vorbelegung_setzen",
          plan_id: ws.plan.plan_id,
          lerngruppe_id: lgId,
          person_id: personId,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Vorbelegung konnte nicht gespeichert werden.");
        return;
      }
      onMutateDone(personId ? "📌 Vorbelegung gespeichert." : "Vorbelegung entfernt.");
      router.refresh();
    } catch {
      setErr("Netzwerkfehler.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveFachrahmen(e: React.FormEvent) {
    e.preventDefault();
    if (!frPersonId || !selectedFachId) return;
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "fachrahmen_speichern",
          plan_id: ws.plan.plan_id,
          person_id: frPersonId,
          fach_id: selectedFachId,
          stufe: frStufe,
          stunden_soll_ch: Math.round(Number(frStd.replace(",", ".")) * 100),
          toleranz_ch: Math.round(Number(frTol.replace(",", ".")) * 100),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Fachrahmen konnte nicht gespeichert werden.");
        return;
      }
      onMutateDone("Optionaler Fachrahmen gespeichert.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteFachrahmen(personId: string, stufe: string) {
    setBusy(true);
    try {
      await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "fachrahmen_entfernen",
          plan_id: ws.plan.plan_id,
          person_id: personId,
          fach_id: selectedFachId,
          stufe,
        }),
      });
      onMutateDone("Fachrahmen-Eintrag entfernt.");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const fachRahmenGefiltert = ws.fachrahmen.filter((fr) => fr.fach_id === selectedFachId);

  return (
    <div className="space-y-4">
      {/* Fach-Auswahl + Sub-Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label htmlFor="schritt2-fach" className="font-semibold text-slate-700">
            Fach:
          </label>
          <select
            id="schritt2-fach"
            value={selectedFachId}
            onChange={(e) => {
              onSelectFach(e.target.value);
              setSelectedIds([]);
            }}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
          >
            {ws.faecher.map((f) => (
              <option key={f.fach_id} value={f.fach_id}>
                {f.kuerzel} – {f.bezeichnung} ({f.lerngruppen_anzahl} Gruppen · 📌 {f.vorbelegungen_anzahl})
              </option>
            ))}
          </select>
          {fachGesperrt && (
            <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
              🔒 Fach abgeschlossen
            </span>
          )}
        </div>

        <div className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setSubTab("lerngruppen")}
            className={`rounded px-2.5 py-1 font-medium ${
              subTab === "lerngruppen" ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-white"
            }`}
          >
            Lerngruppen & 📌-Vorbelegungen ({fachLgs.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("fachrahmen")}
            className={`rounded px-2.5 py-1 font-medium ${
              subTab === "fachrahmen" ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-white"
            }`}
          >
            Fachrahmen (optional, {fachRahmenGefiltert.length})
          </button>
        </div>
      </div>

      {err && (
        <div role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
          {err}
        </div>
      )}

      {subTab === "lerngruppen" ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              <strong>📌-Regel:</strong> Eine Vorbelegung wird von der Schulleitung gesetzt (z. B. Kontinuität in
              Jg. 6/7 oder Q2). Die Fachschaft kann in der Bemerkung widersprechen, die Zelle aber nicht still
              überschreiben.
            </p>
            {kannSchreiben && !fachGesperrt && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={selectAlleMitVorgaenger}
                  className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                >
                  Alle mit Vorjahr wählen
                </button>
                <button
                  type="button"
                  onClick={selectQ2MitVorgaenger}
                  className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                >
                  Nur Q2 wählen
                </button>
                <button
                  type="button"
                  disabled={busy || selectedIds.length === 0}
                  onClick={handleSammelVorbelegung}
                  className="rounded bg-amber-700 px-3 py-1 font-semibold text-white hover:bg-amber-800 disabled:opacity-40"
                >
                  📌 Gewählte ({selectedIds.length}) mit bisheriger Lehrkraft vorbelegen
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {kannSchreiben && !fachGesperrt && <th className="w-8 px-2 py-2">Wahl</th>}
                  <th className="px-2.5 py-2">Jg.</th>
                  <th className="px-2.5 py-2">Klasse / Kurs</th>
                  <th className="px-2.5 py-2">Kursart</th>
                  <th className="px-2.5 py-2 text-right">Std.</th>
                  <th className="px-2.5 py-2">Halbjahre</th>
                  <th className="px-2.5 py-2">Vorjahr</th>
                  <th className="px-2.5 py-2">📌 Vorbelegung (SL)</th>
                  <th className="px-2.5 py-2">Aktuell wirksam</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fachLgs.map((lg) => (
                  <tr key={lg.lerngruppe_id} className="hover:bg-slate-50/70">
                    {kannSchreiben && !fachGesperrt && (
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(lg.lerngruppe_id)}
                          onChange={() => toggleId(lg.lerngruppe_id)}
                          aria-label={`${lg.bezeichnung} auswählen`}
                        />
                      </td>
                    )}
                    <td className="px-2.5 py-2 font-mono">{lg.jahrgang}</td>
                    <td className="px-2.5 py-2 font-medium text-slate-900">
                      <button
                        type="button"
                        onClick={() => onOpenLerngruppe(lg.lerngruppe_id)}
                        className="hover:underline text-left"
                      >
                        {lg.bezeichnung}
                      </button>
                      {lg.kooperation !== "nein" && (
                        <span className="ml-1.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] text-blue-900">
                          {lg.kooperation}
                        </span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-slate-600">{lg.kursart}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{formatHours(lg.wochenstunden_ch)}</td>
                    <td className="px-2.5 py-2 text-slate-600">{lg.gilt_in}</td>
                    <td className="px-2.5 py-2 font-mono text-slate-600">{lg.vorgaenger_kuerzel ?? "–"}</td>
                    <td className="px-2.5 py-2">
                      {kannSchreiben && !fachGesperrt ? (
                        <select
                          aria-label={`Vorbelegung für ${lg.bezeichnung}`}
                          value={lg.vorbelegung?.person_id ?? ""}
                          disabled={busy}
                          onChange={(e) => handleEinzelVorbelegung(lg.lerngruppe_id, e.target.value || null)}
                          className={`rounded border px-2 py-1 font-mono text-xs ${
                            lg.vorbelegung
                              ? "border-amber-400 bg-amber-50 font-semibold text-amber-950"
                              : "border-slate-300 bg-white text-slate-700"
                          }`}
                        >
                          <option value="">— keine —</option>
                          {qualLehrkraefteFuerFach.length > 0 && (
                            <optgroup label={`Qualifiziert in ${fachMeta?.kuerzel ?? "Fach"} (alphabetisch)`}>
                              {qualLehrkraefteFuerFach.map((lk) => (
                                <option key={lk.person_id} value={lk.person_id}>
                                  {lk.kuerzel} – {lk.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Alle Lehrkräfte (alphabetisch)">
                            {ws.lehrkraefte.map((lk) => (
                              <option key={lk.person_id} value={lk.person_id}>
                                {lk.kuerzel} – {lk.name}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      ) : lg.vorbelegung ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono font-semibold text-amber-950">
                          📌 {lg.vorbelegung.person_kuerzel}
                        </span>
                      ) : (
                        <span className="text-slate-400">–</span>
                      )}
                    </td>
                    <td className="px-2.5 py-2 font-mono">
                      {lg.wirksam ? (
                        <span>
                          <strong>{lg.wirksam.person_kuerzel}</strong>{" "}
                          <span className="text-[10px] text-slate-500">
                            (
                            {lg.wirksam_ebene === "Entscheidung der Schulleitung"
                              ? "SL"
                              : lg.wirksam_ebene === "Vorbelegung der Schulleitung"
                                ? "📌"
                                : "FS"}
                            )
                          </span>
                        </span>
                      ) : (
                        <span className="text-red-700">unbesetzt</span>
                      )}
                    </td>
                  </tr>
                ))}
                {fachLgs.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-slate-500">
                      Keine Lerngruppen für dieses Fach im Planjahr vorhanden.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4 text-xs">
          <p className="text-slate-600">
            Im Standardbetrieb bleibt der <strong>Fachrahmen leer</strong> (die Fachschaft teilt frei auf).
            Bei Bedarf können hier optionale Stunden-Zielkorridore je Person und Fach hinterlegt werden.
          </p>
          {fachRahmenGefiltert.length > 0 && (
            <table className="min-w-full divide-y divide-slate-200 text-left">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-1.5">Person</th>
                  <th className="px-2.5 py-1.5">Stufe</th>
                  <th className="px-2.5 py-1.5 text-right">Soll</th>
                  <th className="px-2.5 py-1.5 text-right">Toleranz ±</th>
                  {kannSchreiben && <th className="px-2.5 py-1.5 text-right">Aktion</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fachRahmenGefiltert.map((fr) => (
                  <tr key={`${fr.person_id}-${fr.stufe}`}>
                    <td className="px-2.5 py-1.5 font-medium">
                      <span className="font-mono font-semibold">{fr.person_kuerzel}</span> {fr.person_name}
                    </td>
                    <td className="px-2.5 py-1.5">{fr.stufe}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(fr.stunden_soll_ch)} Std.</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">±{formatHours(fr.toleranz_ch)} Std.</td>
                    {kannSchreiben && (
                      <td className="px-2.5 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteFachrahmen(fr.person_id, fr.stufe)}
                          className="text-red-700 hover:underline"
                        >
                          Entfernen
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {kannSchreiben && (
            <form onSubmit={handleSaveFachrahmen} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <div>
                <label className="block text-slate-600">Lehrkraft</label>
                <select
                  value={frPersonId}
                  onChange={(e) => setFrPersonId(e.target.value)}
                  className="mt-1 rounded border border-slate-300 bg-white px-2 py-1"
                >
                  {ws.lehrkraefte.map((lk) => (
                    <option key={lk.person_id} value={lk.person_id}>
                      {lk.kuerzel} – {lk.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-600">Stufe</label>
                <select
                  value={frStufe}
                  onChange={(e) => setFrStufe(e.target.value as typeof frStufe)}
                  className="mt-1 rounded border border-slate-300 bg-white px-2 py-1"
                >
                  <option value="alle">alle</option>
                  <option value="Sek I">Sek I</option>
                  <option value="Sek II">Sek II</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-600">Ziel-Std.</label>
                <input
                  type="text"
                  value={frStd}
                  onChange={(e) => setFrStd(e.target.value)}
                  className="mt-1 w-20 rounded border border-slate-300 px-2 py-1 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-600">Toleranz ±</label>
                <input
                  type="text"
                  value={frTol}
                  onChange={(e) => setFrTol(e.target.value)}
                  className="mt-1 w-20 rounded border border-slate-300 px-2 py-1 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
              >
                Speichern
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
