"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { PersonenblattDaten } from "@fachwerk/fach";

interface AbgangsvorschauApi {
  person_id: string;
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

export function PersonenSchublade({
  personId,
  planId,
  varianteId,
  initialShowAbgang = false,
  onClose,
}: {
  personId: string | null;
  planId: string;
  varianteId?: string | null;
  initialShowAbgang?: boolean;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blatt, setBlatt] = useState<PersonenblattDaten | null>(null);
  const [abgang, setAbgang] = useState<AbgangsvorschauApi | null>(null);
  const [showAbgang, setShowAbgang] = useState(initialShowAbgang);

  useEffect(() => {
    setShowAbgang(initialShowAbgang);
  }, [initialShowAbgang, personId]);

  useEffect(() => {
    if (!personId) {
      setBlatt(null);
      setAbgang(null);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);

    const params = new URLSearchParams({ plan: planId, abgangsvorschau: "1" });
    if (varianteId) params.set("variante", varianteId);

    fetch(`/api/personen/${encodeURIComponent(personId)}?${params.toString()}`, {
      signal: ctrl.signal,
    })
      .then(async (res) => {
        const data = (await res.json()) as {
          ok?: boolean;
          blatt?: PersonenblattDaten;
          abgangsvorschau?: AbgangsvorschauApi;
          error?: string;
        };
        if (!res.ok || !data.blatt) {
          throw new Error(data.error || "Personenblatt konnte nicht geladen werden.");
        }
        setBlatt(data.blatt);
        setAbgang(data.abgangsvorschau ?? null);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Fehler beim Laden.");
      })
      .finally(() => setLoading(false));

    return () => ctrl.abort();
  }, [personId, planId, varianteId]);

  useEffect(() => {
    if (!personId) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [personId, onClose]);

  if (!personId) return null;

  const vollQs = new URLSearchParams({ plan: planId });
  if (varianteId) vollQs.set("variante", varianteId);
  const vollHref = `/kollegium/${encodeURIComponent(personId)}?${vollQs.toString()}`;

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 no-print"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Personenblatt-Schublade"
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            {blatt ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base font-bold text-slate-900">
                    {blatt.person.kuerzel}
                  </span>
                  <span className="text-base font-semibold text-slate-900">
                    {blatt.person.name}
                    {blatt.person.vorname ? `, ${blatt.person.vorname}` : ""}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  {blatt.person.personalgruppe}
                  {blatt.person.status ? ` · ${blatt.person.status}` : ""}
                  {blatt.person.amt ? ` · ${blatt.person.amt}` : ""} · Planstand {blatt.planstand.halbjahr}
                </p>
              </>
            ) : (
              <span className="text-sm font-semibold text-slate-700">Personenblatt</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {blatt?.person.personalgruppe === "Lehrkraft" && (
              <Link
                href={`/varianten/ausfall?plan=${encodeURIComponent(planId)}&person=${encodeURIComponent(personId)}`}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Ausfall durchrechnen
              </Link>
            )}
            <Link
              href={vollHref}
              className="rounded bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              Vollansicht / Druck
            </Link>
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              Schließen
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {loading && <p className="text-sm text-slate-500">Lade Personenblatt…</p>}
          {error && (
            <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              {error}
            </div>
          )}

          {blatt && (
            <>
              {/* Umschalter Personenblatt vs. Abgangsvorschau simulieren */}
              <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
                <button
                  type="button"
                  onClick={() => setShowAbgang(false)}
                  className={`rounded px-3 py-1.5 text-xs font-medium ${
                    !showAbgang
                      ? "bg-slate-900 text-white"
                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Übersicht & Einsätze
                </button>
                <button
                  type="button"
                  onClick={() => setShowAbgang(true)}
                  className={`rounded px-3 py-1.5 text-xs font-medium ${
                    showAbgang
                      ? "bg-amber-800 text-white"
                      : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Abgangsvorschau simulieren
                </button>
              </div>

              {!showAbgang ? (
                <>
                  {/* Kopfrechnung */}
                  {blatt.kopfrechnung && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                      <div className="font-semibold text-slate-700">
                        Kopfrechnung ({blatt.kopfrechnung.einheit})
                      </div>
                      {blatt.kopfrechnung.einheit === "Unterrichtsstunden" ? (
                        <div className="mt-1.5 space-y-1 font-mono text-slate-800">
                          <div>
                            {formatHours(blatt.kopfrechnung.umfang_ch)} Pflicht
                            {blatt.kopfrechnung.ermaessigung_ch > 0 &&
                              ` − ${formatHours(blatt.kopfrechnung.ermaessigung_ch)} Erm.`}
                            {blatt.kopfrechnung.abwesenheit_ch > 0 &&
                              ` − ${formatHours(blatt.kopfrechnung.abwesenheit_ch)} Abw.`}
                            {blatt.kopfrechnung.andere_schule_ch > 0 &&
                              ` − ${formatHours(blatt.kopfrechnung.andere_schule_ch)} Abord.`}
                            {blatt.kopfrechnung.mehrleistung_ch > 0 &&
                              ` + ${formatHours(blatt.kopfrechnung.mehrleistung_ch)} Mehrl.`}
                            {blatt.kopfrechnung.anrechnung_ch > 0 &&
                              ` − ${formatHours(blatt.kopfrechnung.anrechnung_ch)} Anr.`}{" "}
                            = <strong>{formatHours(blatt.kopfrechnung.unterrichtssoll_ch)} Std. Soll</strong>
                          </div>
                          <div>
                            Ist:{" "}
                            <strong>
                              {formatHours(
                                blatt.kopfrechnung.unterricht_ist_ch + blatt.kopfrechnung.doppelbesetzung_ch,
                              )}{" "}
                              Std.
                            </strong>{" "}
                            · Saldo:{" "}
                            <strong
                              className={
                                Math.abs(blatt.kopfrechnung.saldo_ch) > 300
                                  ? "text-red-800"
                                  : Math.abs(blatt.kopfrechnung.saldo_ch) > 100
                                    ? "text-amber-900"
                                    : "text-emerald-800"
                              }
                            >
                              {formatHours(blatt.kopfrechnung.saldo_ch, true)} Std.
                            </strong>
                          </div>
                        </div>
                      ) : (
                        <div className="mt-1 font-mono text-slate-800">
                          {formatHours(blatt.kopfrechnung.umfang_ch)} Zeitstunden
                        </div>
                      )}
                    </div>
                  )}

                  {/* Wechsel / Befristung / Abgang */}
                  {(blatt.wechsel_im_halbjahr ||
                    blatt.person.befristet_bis ||
                    blatt.person.abgang_voraussichtlich) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
                      {blatt.wechsel_im_halbjahr && blatt.wechsel_hinweis && (
                        <div>
                          <strong>Wechsel im Halbjahr:</strong> {blatt.wechsel_hinweis}
                        </div>
                      )}
                      {blatt.person.befristet_bis && (
                        <div>
                          <strong>Befristung:</strong> bis {blatt.person.befristet_bis}
                        </div>
                      )}
                      {blatt.person.abgang_voraussichtlich && (
                        <div>
                          <strong>Abgang:</strong> {blatt.person.abgang_voraussichtlich} (
                          {blatt.person.abgang_sicherheit ?? "ohne Sicherheit"}
                          {blatt.person.abgang_art ? `, ${blatt.person.abgang_art}` : ""})
                        </div>
                      )}
                    </div>
                  )}

                  {/* Unterricht */}
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Unterricht ({blatt.unterricht.length} Lerngruppen)
                    </h3>
                    {blatt.unterricht.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">Keine Unterrichtszuteilungen im Planstand.</p>
                    ) : (
                      <ul className="mt-2 divide-y divide-slate-100 rounded border border-slate-200 text-xs">
                        {blatt.unterricht.map((u) => (
                          <li
                            key={`${u.lerngruppe_id}-${u.ebene}-${u.gilt_ab}`}
                            className="flex items-center justify-between gap-2 px-3 py-2"
                          >
                            <div>
                              <span className="font-semibold text-slate-900">
                                {u.fach_kuerzel} {u.bezeichnung}
                              </span>{" "}
                              <span className="text-slate-500">
                                ({u.kursart}, {u.stufe})
                              </span>
                              {u.rang === "fachfremd" && (
                                <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
                                  fachfremd
                                </span>
                              )}
                              {!u.wirksam_zum_beginn && (
                                <span className="ml-1.5 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-900">
                                  ab {u.gilt_ab}
                                </span>
                              )}
                            </div>
                            <span className="font-mono font-semibold text-slate-900">
                              {formatHours(u.deputat_stunden_ch)} Std.
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* Aufgaben */}
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Aufgaben außerhalb des Unterrichts ({blatt.aufgaben.length})
                    </h3>
                    {blatt.aufgaben.length === 0 ? (
                      <p className="mt-1 text-xs text-slate-500">Keine weiteren Aufgaben eingetragen.</p>
                    ) : (
                      <ul className="mt-2 divide-y divide-slate-100 rounded border border-slate-200 text-xs">
                        {blatt.aufgaben.map((a) => (
                          <li key={a.einsatz_id} className="flex items-center justify-between gap-2 px-3 py-2">
                            <div>
                              <div className="font-medium text-slate-900">{a.bezeichnung}</div>
                              <div className="text-slate-500">
                                {a.rolle}
                                {a.detail ? ` · ${a.detail}` : ""}
                                {a.anrechnung_aus ? ` · Topf: ${a.anrechnung_aus}` : ""}
                              </div>
                            </div>
                            <span className="font-mono text-slate-800">
                              {a.anrechnungsstunden_ch > 0
                                ? `${formatHours(a.anrechnungsstunden_ch)} Anr.`
                                : "0,0"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              ) : (
                /* Abgangsvorschau simulieren */
                <div className="space-y-4">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
                    <strong>Simulation Abgangsvorschau (Abfrage 3):</strong> Zeigt, welche Unterrichtsstunden
                    und Sonderaufgaben beim Ausscheiden von <strong>{blatt.person.kuerzel}</strong> frei
                    werden – inklusive vorhandener Reserve im Haus.
                  </div>

                  {abgang && (
                    <>
                      <div>
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Wegfallender Unterricht ({abgang.unterricht.length} Fach-Stufen)
                        </h3>
                        {abgang.unterricht.length === 0 ? (
                          <p className="mt-1 text-xs text-slate-500">Kein Unterricht im Planstand.</p>
                        ) : (
                          <ul className="mt-2 divide-y divide-slate-100 rounded border border-slate-200 text-xs">
                            {abgang.unterricht.map((u) => (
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
                        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                          Betroffene Sonderaufgaben ({abgang.aufgaben.length})
                        </h3>
                        {abgang.aufgaben.length === 0 ? (
                          <p className="mt-1 text-xs text-slate-500">Keine Sonderaufgaben im Planstand.</p>
                        ) : (
                          <ul className="mt-2 space-y-2 text-xs">
                            {abgang.aufgaben.map((a) => (
                              <li
                                key={a.aufgabe_id}
                                className={`rounded border p-3 ${
                                  a.einzelabhaengig_ohne_reserve
                                    ? "border-red-300 bg-red-50/70"
                                    : "border-slate-200 bg-white"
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
                                      Abgesichert / Reserve vorhanden
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 text-slate-600">
                                  Rolle: {a.rolle}
                                  {a.anrechnung_ch > 0 && ` · ${formatHours(a.anrechnung_ch)} Std. Anrechnung`}
                                </div>
                                <div className="mt-1.5 space-y-0.5 text-slate-700">
                                  <div>
                                    Weitere Träger:{" "}
                                    <strong>
                                      {a.weitere_traeger_labels.length > 0
                                        ? a.weitere_traeger_labels.join(", ")
                                        : "keine"}
                                    </strong>
                                  </div>
                                  <div>
                                    Qualifizierte Reserve im Haus:{" "}
                                    <strong>
                                      {a.qualifizierte_reserve_labels.length > 0
                                        ? a.qualifizierte_reserve_labels.join(", ")
                                        : "keine erfasst"}
                                    </strong>
                                  </div>
                                  {a.interessierte_labels.length > 0 && (
                                    <div>
                                      Freigegebene Wünsche: <strong>{a.interessierte_labels.join(", ")}</strong>
                                    </div>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
