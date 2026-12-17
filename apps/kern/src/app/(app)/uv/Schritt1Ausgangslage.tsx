"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { UvWorkspaceDaten } from "@fachwerk/fach";

export function Schritt1Ausgangslage({
  ws,
  alleFaecher,
  kannSchreiben,
  onOpenPerson,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  alleFaecher: Array<{ fach_id: string; kuerzel: string; bezeichnung: string }>;
  kannSchreiben: boolean;
  onOpenPerson: (personId: string) => void;
  onMutateDone: (msg: string) => void;
}) {
  const router = useRouter();
  const [krz, setKrz] = useState("");
  const [bez, setBez] = useState("");
  const [stdHj1, setStdHj1] = useState("25.5");
  const [stdHj2, setStdHj2] = useState("25.5");
  const [fachIds, setFachIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const a = ws.ausgangslage;

  function toggleFach(fid: string) {
    setFachIds((prev) => (prev.includes(fid) ? prev.filter((x) => x !== fid) : [...prev, fid]));
  }

  async function handleCreatePlatzhalter(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const ch1 = Math.round(Number(stdHj1.replace(",", ".")) * 100);
    const ch2 = Math.round(Number(stdHj2.replace(",", ".")) * 100);
    if (!Number.isFinite(ch1) || !Number.isFinite(ch2) || ch1 < 0 || ch2 < 0) {
      setErr("Bitte gültige Stundenzahlen eingeben.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "platzhalter_anlegen",
          plan_id: ws.plan.plan_id,
          kuerzel: krz.trim(),
          bezeichnung: bez.trim(),
          umfang_hj1_ch: ch1,
          umfang_hj2_ch: ch2,
          fach_ids: fachIds,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Platzhalter konnte nicht angelegt werden.");
        return;
      }
      setKrz("");
      setBez("");
      setFachIds([]);
      onMutateDone("Platzhalter-Lehrkraft für das Planjahr angelegt.");
      router.refresh();
    } catch {
      setErr("Netzwerkfehler.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePlatzhalter(personId: string, kuerzel: string) {
    if (!window.confirm(`Platzhalter „${kuerzel}“ wirklich entfernen?`)) return;
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "platzhalter_loeschen",
          plan_id: ws.plan.plan_id,
          person_id: personId,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Entfernen fehlgeschlagen.");
        return;
      }
      onMutateDone(`Platzhalter „${kuerzel}“ entfernt.`);
      router.refresh();
    } catch {
      setErr("Netzwerkfehler.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Gesamtbilanz 1. HJ & 2. HJ */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Gesamtbilanz 1. Halbjahr ({a.hj1_halbjahr ?? ws.plan.halbjahr})
            </h2>
            <span
              className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${
                a.differenz_hj1_ch >= 0 ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"
              }`}
            >
              {formatHours(a.differenz_hj1_ch, true)} Std.
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded bg-slate-50 p-2.5">
              <dt className="text-slate-500">Verfügbares Unterrichtssoll</dt>
              <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                {formatHours(a.kapazitaet_hj1_ch)} Std.
              </dd>
            </div>
            <div className="rounded bg-slate-50 p-2.5">
              <dt className="text-slate-500">Geschätzter Gesamtbedarf</dt>
              <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                {formatHours(a.bedarf_hj1_ch)} Std.
              </dd>
            </div>
          </dl>
          {a.platzhalter_kapazitaet_ch > 0 && (
            <p className="mt-2 text-xs text-purple-900">
              Darin enthalten: <strong>{formatHours(a.platzhalter_kapazitaet_ch)} Std.</strong> über
              Platzhalter-Lehrkräfte (N. N.).
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Gesamtbilanz 2. Halbjahr ({a.hj2_halbjahr ?? "nicht gekoppelt"})
            </h2>
            {a.hj2_halbjahr && (
              <span
                className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${
                  a.differenz_hj2_ch >= 0 ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"
                }`}
              >
                {formatHours(a.differenz_hj2_ch, true)} Std.
              </span>
            )}
          </div>
          {a.hj2_halbjahr ? (
            <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded bg-slate-50 p-2.5">
                <dt className="text-slate-500">Verfügbares Unterrichtssoll</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                  {formatHours(a.kapazitaet_hj2_ch)} Std.
                </dd>
              </div>
              <div className="rounded bg-slate-50 p-2.5">
                <dt className="text-slate-500">Geschätzter Gesamtbedarf</dt>
                <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">
                  {formatHours(a.bedarf_hj2_ch)} Std.
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-3 text-xs text-slate-500">
              Kein gekoppeltes Partner-Halbjahr vorhanden.
            </p>
          )}
        </div>
      </div>

      {/* Veränderungen im Planjahr */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Abgänge & Befristungen im Planjahr ({a.abgaenge.length + a.befristungen.length})
          </h3>
          {a.abgaenge.length === 0 && a.befristungen.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Keine Abgänge oder Befristungen im Planungszeitraum.</p>
          ) : (
            <ul className="mt-2.5 divide-y divide-slate-100 text-xs">
              {a.abgaenge.map((x) => (
                <li key={`abg-${x.person_id}`} className="flex items-center justify-between py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenPerson(x.person_id)}
                    className="text-left hover:underline"
                  >
                    <span className="font-mono font-semibold text-slate-900">{x.kuerzel}</span> {x.name}
                    <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-medium text-red-900">
                      Abgang ({x.sicherheit ?? "geplant"})
                    </span>
                  </button>
                  <span className="font-mono text-slate-600">{x.datum}</span>
                </li>
              ))}
              {a.befristungen.map((x) => (
                <li key={`bef-${x.person_id}`} className="flex items-center justify-between py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenPerson(x.person_id)}
                    className="text-left hover:underline"
                  >
                    <span className="font-mono font-semibold text-slate-900">{x.kuerzel}</span> {x.name}
                    <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-950">
                      Befristet
                    </span>
                  </button>
                  <span className="font-mono text-slate-600">{x.befristet_bis}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Abordnungen & Wechsel im Halbjahr ({a.abordnungen.length + a.halbjahreswechsel.length})
          </h3>
          {a.abordnungen.length === 0 && a.halbjahreswechsel.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Keine Abordnungen oder Halbjahreswechsel vermerkt.</p>
          ) : (
            <ul className="mt-2.5 divide-y divide-slate-100 text-xs">
              {a.abordnungen.map((x) => (
                <li key={`abo-${x.person_id}`} className="flex items-center justify-between py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenPerson(x.person_id)}
                    className="text-left hover:underline"
                  >
                    <span className="font-mono font-semibold text-slate-900">{x.kuerzel}</span> {x.name}
                  </button>
                  <span className="text-slate-600">
                    {x.einsatzstatus}
                    {x.andere_schule_ch > 0 ? ` (${formatHours(x.andere_schule_ch)} Std. ext.)` : ""}
                  </span>
                </li>
              ))}
              {a.halbjahreswechsel.map((x) => (
                <li key={`hj-${x.person_id}`} className="flex items-center justify-between py-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenPerson(x.person_id)}
                    className="text-left hover:underline"
                  >
                    <span className="font-mono font-semibold text-slate-900">{x.kuerzel}</span> {x.name}
                  </button>
                  <span className="text-blue-900">{x.hinweis}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Platzhalter-Lehrkräfte (N. N.) */}
      <div className="rounded-lg border border-purple-200 bg-white p-4 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Platzhalter-Lehrkräfte (geplante Einstellungen / N. N., {a.platzhalter.length})
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Platzhalter sind über <code>ist_platzhalter = ja</code> klar von realen Lehrkräften getrennt und
            können in der gesamten Unterrichtsverteilung verplant werden, bis die Stelle besetzt ist.
          </p>
        </div>

        {err && (
          <div role="alert" className="rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900">
            {err}
          </div>
        )}

        {a.platzhalter.length > 0 && (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-2.5 py-2">Kürzel</th>
                  <th className="px-2.5 py-2">Bezeichnung</th>
                  <th className="px-2.5 py-2">Fächer</th>
                  <th className="px-2.5 py-2 text-right">Soll 1. HJ</th>
                  <th className="px-2.5 py-2 text-right">Soll 2. HJ</th>
                  <th className="px-2.5 py-2 text-right">Zuteilungen</th>
                  {kannSchreiben && <th className="px-2.5 py-2 text-right">Aktion</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {a.platzhalter.map((pl) => (
                  <tr key={pl.person_id}>
                    <td className="px-2.5 py-2 font-mono font-semibold text-purple-900">
                      <button type="button" onClick={() => onOpenPerson(pl.person_id)} className="hover:underline">
                        {pl.kuerzel}
                      </button>
                    </td>
                    <td className="px-2.5 py-2 text-slate-900">{pl.name}</td>
                    <td className="px-2.5 py-2 font-mono text-slate-600">{pl.faecher.join(", ") || "–"}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{formatHours(pl.soll_hj1_ch)}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{formatHours(pl.soll_hj2_ch)}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{pl.zuteilungen_anzahl}</td>
                    {kannSchreiben && (
                      <td className="px-2.5 py-2 text-right">
                        <button
                          type="button"
                          disabled={busy || pl.zuteilungen_anzahl > 0}
                          onClick={() => handleDeletePlatzhalter(pl.person_id, pl.kuerzel)}
                          title={
                            pl.zuteilungen_anzahl > 0
                              ? "Zuerst die zugewiesenen Lerngruppen umbesetzen"
                              : "Platzhalter entfernen"
                          }
                          className="text-red-700 hover:underline disabled:text-slate-300"
                        >
                          Entfernen
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {kannSchreiben && (
          <form onSubmit={handleCreatePlatzhalter} className="border-t border-slate-100 pt-3 space-y-3 text-xs">
            <div className="font-semibold text-slate-700">Neue Platzhalter-Lehrkraft anlegen:</div>
            <div className="grid gap-2 sm:grid-cols-4">
              <input
                type="text"
                required
                minLength={2}
                maxLength={12}
                value={krz}
                onChange={(e) => setKrz(e.target.value)}
                placeholder="Kürzel (z. B. NN-CH)"
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono uppercase"
              />
              <input
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={bez}
                onChange={(e) => setBez(e.target.value)}
                placeholder="Bezeichnung (z. B. N. N. Chemie/Mathe)"
                className="rounded border border-slate-300 px-2.5 py-1.5 sm:col-span-1"
              />
              <input
                type="text"
                value={stdHj1}
                onChange={(e) => setStdHj1(e.target.value)}
                placeholder="Std. 1. HJ (z. B. 25.5)"
                aria-label="Stunden 1. Halbjahr"
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
              <input
                type="text"
                value={stdHj2}
                onChange={(e) => setStdHj2(e.target.value)}
                placeholder="Std. 2. HJ (z. B. 25.5)"
                aria-label="Stunden 2. Halbjahr"
                className="rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 mr-1">Fächer (Lehrbefähigung):</span>
              {alleFaecher.map((f) => {
                const active = fachIds.includes(f.fach_id);
                return (
                  <button
                    key={f.fach_id}
                    type="button"
                    onClick={() => toggleFach(f.fach_id)}
                    className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                      active
                        ? "border-purple-700 bg-purple-700 text-white"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {f.kuerzel}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="rounded bg-purple-800 px-3.5 py-1.5 font-medium text-white hover:bg-purple-900 disabled:opacity-50"
            >
              Platzhalter anlegen
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
