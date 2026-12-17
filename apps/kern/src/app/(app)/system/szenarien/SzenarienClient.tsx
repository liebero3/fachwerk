"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type {
  EingangsprognoseRec,
  PrognoseszenarioRec,
  UebergangsannahmeRec,
} from "@fachwerk/fach";

interface SzenarioBundle {
  szenario: PrognoseszenarioRec;
  eingangsprognosen: EingangsprognoseRec[];
  uebergangsannahmen: UebergangsannahmeRec[];
}

const DEFAULT_UEBERGAENGE: Array<{ ziel_jahrgang: string; verbleib_faktor: number; zuzug_extern: number; grundlage: string }> = [
  { ziel_jahrgang: "6", verbleib_faktor: 1.0, zuzug_extern: 0, grundlage: "Mittelwert" },
  { ziel_jahrgang: "7", verbleib_faktor: 1.0, zuzug_extern: 0, grundlage: "Mittelwert" },
  { ziel_jahrgang: "8", verbleib_faktor: 1.0, zuzug_extern: 0, grundlage: "Mittelwert" },
  { ziel_jahrgang: "9", verbleib_faktor: 1.0, zuzug_extern: 0, grundlage: "Mittelwert" },
  { ziel_jahrgang: "10", verbleib_faktor: 1.0, zuzug_extern: 0, grundlage: "Mittelwert" },
  { ziel_jahrgang: "EF", verbleib_faktor: 0.95, zuzug_extern: 20, grundlage: "Mittelwert" },
  { ziel_jahrgang: "Q1", verbleib_faktor: 0.98, zuzug_extern: 0, grundlage: "Mittelwert" },
  { ziel_jahrgang: "Q2", verbleib_faktor: 0.98, zuzug_extern: 0, grundlage: "Mittelwert" },
];

const DEFAULT_EINGANG = [
  { schuljahr: "2027/28", zuege: 4, schuelerzahl: 108, grundlage: "Annahme" },
  { schuljahr: "2028/29", zuege: 4, schuelerzahl: 108, grundlage: "Annahme" },
  { schuljahr: "2029/30", zuege: 4, schuelerzahl: 108, grundlage: "Annahme" },
  { schuljahr: "2030/31", zuege: 4, schuelerzahl: 108, grundlage: "Annahme" },
  { schuljahr: "2031/32", zuege: 4, schuelerzahl: 108, grundlage: "Annahme" },
  { schuljahr: "2032/33", zuege: 4, schuelerzahl: 108, grundlage: "Annahme" },
];

export function SzenarienClient({ bundles }: { bundles: SzenarioBundle[] }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string>(bundles[0]?.szenario.szenario_id ?? "__neu__");
  const current = bundles.find((b) => b.szenario.szenario_id === selectedId);

  const [bezeichnung, setBezeichnung] = useState(current?.szenario.bezeichnung ?? "");
  const [beschreibung, setBeschreibung] = useState(current?.szenario.beschreibung ?? "");
  const [istStandard, setIstStandard] = useState(current?.szenario.ist_standard ?? false);
  const [kursMaxGk, setKursMaxGk] = useState(current?.szenario.kurs_max_gk ?? 28);
  const [kursMaxLk, setKursMaxLk] = useState(current?.szenario.kurs_max_lk ?? 24);
  const [eingaenge, setEingaenge] = useState(
    current && current.eingangsprognosen.length > 0
      ? current.eingangsprognosen.map((e) => ({
          schuljahr: e.schuljahr,
          zuege: e.zuege,
          schuelerzahl: e.schuelerzahl,
          grundlage: e.grundlage,
        }))
      : DEFAULT_EINGANG,
  );
  const [uebergaenge, setUebergaenge] = useState(
    current && current.uebergangsannahmen.length > 0
      ? current.uebergangsannahmen.map((u) => ({
          ziel_jahrgang: u.ziel_jahrgang,
          verbleib_faktor: u.verbleib_faktor,
          zuzug_extern: u.zuzug_extern,
          grundlage: u.grundlage,
        }))
      : DEFAULT_UEBERGAENGE,
  );
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  function loadBundle(id: string) {
    setSelectedId(id);
    setMsg(null);
    const b = bundles.find((x) => x.szenario.szenario_id === id);
    if (!b) {
      setBezeichnung("");
      setBeschreibung("");
      setIstStandard(false);
      setKursMaxGk(28);
      setKursMaxLk(24);
      setEingaenge(DEFAULT_EINGANG);
      setUebergaenge(DEFAULT_UEBERGAENGE);
      return;
    }
    setBezeichnung(b.szenario.bezeichnung);
    setBeschreibung(b.szenario.beschreibung ?? "");
    setIstStandard(b.szenario.ist_standard);
    setKursMaxGk(b.szenario.kurs_max_gk);
    setKursMaxLk(b.szenario.kurs_max_lk);
    setEingaenge(
      b.eingangsprognosen.length > 0
        ? b.eingangsprognosen.map((e) => ({
            schuljahr: e.schuljahr,
            zuege: e.zuege,
            schuelerzahl: e.schuelerzahl,
            grundlage: e.grundlage,
          }))
        : DEFAULT_EINGANG,
    );
    setUebergaenge(
      b.uebergangsannahmen.length > 0
        ? b.uebergangsannahmen.map((u) => ({
            ziel_jahrgang: u.ziel_jahrgang,
            verbleib_faktor: u.verbleib_faktor,
            zuzug_extern: u.zuzug_extern,
            grundlage: u.grundlage,
          }))
        : DEFAULT_UEBERGAENGE,
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setSaving(true);
    try {
      const res = await fetch("/api/szenarien", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          szenario_id: selectedId === "__neu__" ? null : selectedId,
          bezeichnung,
          beschreibung: beschreibung || null,
          ist_standard: istStandard,
          kurs_max_gk: kursMaxGk,
          kurs_max_lk: kursMaxLk,
          eingangsprognosen: eingaenge,
          uebergangsannahmen: uebergaenge,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; szenario_id?: string; error?: string };
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Speichern fehlgeschlagen." });
        return;
      }
      setMsg({ type: "ok", text: "Prognoseszenario gespeichert." });
      if (data.szenario_id) setSelectedId(data.szenario_id);
      router.refresh();
    } catch {
      setMsg({ type: "err", text: "Netzwerkfehler." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (selectedId === "__neu__") return;
    if (!window.confirm(`Prognoseszenario „${bezeichnung}“ unwiderruflich löschen?`)) return;
    setMsg(null);
    setSaving(true);
    try {
      const res = await fetch("/api/szenarien", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ szenario_id: selectedId }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Löschen fehlgeschlagen." });
        return;
      }
      setMsg({ type: "ok", text: "Prognoseszenario gelöscht." });
      loadBundle("__neu__");
      router.refresh();
    } catch {
      setMsg({ type: "err", text: "Netzwerkfehler." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {bundles.map((b) => (
          <button
            key={b.szenario.szenario_id}
            type="button"
            onClick={() => loadBundle(b.szenario.szenario_id)}
            className={`rounded px-3 py-1.5 text-xs font-medium ${
              selectedId === b.szenario.szenario_id
                ? "bg-slate-900 text-white"
                : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {b.szenario.bezeichnung}
            {b.szenario.ist_standard ? " ★" : ""}
          </button>
        ))}
        <button
          type="button"
          onClick={() => loadBundle("__neu__")}
          className={`rounded px-3 py-1.5 text-xs font-medium ${
            selectedId === "__neu__"
              ? "bg-blue-800 text-white"
              : "border border-blue-300 bg-blue-50 text-blue-900 hover:bg-blue-100"
          }`}
        >
          + Neues Vergleichsszenario
        </button>
      </div>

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

      <form onSubmit={handleSave} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          <label className="space-y-1">
            <span className="font-semibold text-slate-700">Bezeichnung</span>
            <input
              type="text"
              required
              value={bezeichnung}
              onChange={(e) => setBezeichnung(e.target.value)}
              placeholder="z. B. Dauerhaft fünfzügig"
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Richtgröße GK (max. SuS)</span>
              <input
                type="number"
                min={10}
                max={40}
                value={kursMaxGk}
                onChange={(e) => setKursMaxGk(Number(e.target.value))}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold text-slate-700">Richtgröße LK (max. SuS)</span>
              <input
                type="number"
                min={8}
                max={35}
                value={kursMaxLk}
                onChange={(e) => setKursMaxLk(Number(e.target.value))}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </label>
          </div>
          <label className="space-y-1 md:col-span-2">
            <span className="font-semibold text-slate-700">Beschreibung / Annahme</span>
            <input
              type="text"
              value={beschreibung}
              onChange={(e) => setBeschreibung(e.target.value)}
              className="w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
          </label>
          <label className="flex items-center gap-2 text-slate-700">
            <input
              type="checkbox"
              checked={istStandard}
              onChange={(e) => setIstStandard(e.target.checked)}
            />
            Als Standardszenario in der Mehrjahresvorschau vorbelegen
          </label>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Eingangsprognose (Jahrgang 5)
            </h3>
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs border border-slate-200">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-1.5">Schuljahr</th>
                  <th className="px-2 py-1.5">Züge</th>
                  <th className="px-2 py-1.5">SuS</th>
                  <th className="px-2 py-1.5">Grundlage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {eingaenge.map((row, idx) => (
                  <tr key={row.schuljahr}>
                    <td className="px-2 py-1 font-mono">{row.schuljahr}</td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        min={1}
                        max={15}
                        value={row.zuege}
                        onChange={(e) => {
                          const z = Number(e.target.value);
                          setEingaenge((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, zuege: z, schuelerzahl: z * 27 } : r)),
                          );
                        }}
                        className="w-16 rounded border border-slate-300 px-1.5 py-0.5 font-mono"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        min={10}
                        max={500}
                        value={row.schuelerzahl}
                        onChange={(e) => {
                          const s = Number(e.target.value);
                          setEingaenge((prev) => prev.map((r, i) => (i === idx ? { ...r, schuelerzahl: s } : r)));
                        }}
                        className="w-20 rounded border border-slate-300 px-1.5 py-0.5 font-mono"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={row.grundlage}
                        onChange={(e) => {
                          const g = e.target.value;
                          setEingaenge((prev) => prev.map((r, i) => (i === idx ? { ...r, grundlage: g } : r)));
                        }}
                        className="w-full rounded border border-slate-300 px-1.5 py-0.5"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">
              Übergangsannahmen (inkl. additivem externen Zuzug)
            </h3>
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs border border-slate-200">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2 py-1.5">Ziel-Jg.</th>
                  <th className="px-2 py-1.5">Verbleib-Faktor</th>
                  <th className="px-2 py-1.5">Zuzug extern (+SuS)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {uebergaenge.map((row, idx) => (
                  <tr key={row.ziel_jahrgang}>
                    <td className="px-2 py-1 font-mono font-semibold">{row.ziel_jahrgang}</td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        step="0.01"
                        min={0.3}
                        max={1.5}
                        value={row.verbleib_faktor}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          setUebergaenge((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, verbleib_faktor: v } : r)),
                          );
                        }}
                        className="w-20 rounded border border-slate-300 px-1.5 py-0.5 font-mono"
                      />
                    </td>
                    <td className="px-2 py-1">
                      <input
                        type="number"
                        min={0}
                        max={200}
                        value={row.zuzug_extern}
                        onChange={(e) => {
                          const z = Number(e.target.value);
                          setUebergaenge((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, zuzug_extern: z } : r)),
                          );
                        }}
                        className="w-20 rounded border border-slate-300 px-1.5 py-0.5 font-mono"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="submit"
            disabled={saving}
            className="rounded bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {saving ? "Speichere…" : "Prognoseszenario speichern"}
          </button>
          {selectedId !== "__neu__" && (
            <button
              type="button"
              disabled={saving}
              onClick={handleDelete}
              className="rounded border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
            >
              Szenario löschen
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
