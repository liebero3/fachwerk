"use client";

import { useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type { UvWorkspaceDaten } from "@fachwerk/fach";
import { Fehlermeldung, Tabelle } from "@/components/ui";
import { stundenAlsCh, useUvAktion } from "./uv-bausteine";

/** Kapazität gegen Bedarf eines Halbjahrs; ohne `halbjahr` gibt es kein gekoppeltes Partner-Halbjahr. */
function Halbjahresbilanz({
  titel,
  halbjahr,
  kapazitaetCh,
  bedarfCh,
  differenzCh,
  children,
}: {
  titel: string;
  halbjahr: string | null;
  kapazitaetCh: number;
  bedarfCh: number;
  differenzCh: number;
  children?: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-slate-900">
          {titel} ({halbjahr ?? "nicht gekoppelt"})
        </h2>
        {halbjahr && (
          <span
            className={`rounded px-2 py-0.5 font-mono text-xs font-semibold ${
              differenzCh >= 0 ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-900"
            }`}
          >
            {formatHours(differenzCh, true)} Std.
          </span>
        )}
      </div>
      {halbjahr ? (
        <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
          {(
            [
              ["Verfügbares Unterrichtssoll", kapazitaetCh],
              ["Geschätzter Gesamtbedarf", bedarfCh],
            ] as const
          ).map(([text, ch]) => (
            <div key={text} className="rounded bg-slate-50 p-2.5">
              <dt className="text-slate-500">{text}</dt>
              <dd className="mt-0.5 font-mono text-base font-semibold text-slate-900">{formatHours(ch)} Std.</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-3 text-xs text-slate-500">Kein gekoppeltes Partner-Halbjahr vorhanden.</p>
      )}
      {children}
    </div>
  );
}

interface Veraenderung {
  person: { person_id: string; kuerzel: string; name: string };
  marke?: { text: string; flaeche: string; schrift: string };
  angabe: string | null;
  angabeFarbe: string;
}

function Veraenderungen({
  titel,
  leer,
  zeilen,
  onOpenPerson,
}: {
  titel: string;
  leer: string;
  zeilen: Veraenderung[];
  onOpenPerson: (personId: string) => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-slate-900">
        {titel} ({zeilen.length})
      </h3>
      {zeilen.length === 0 ? (
        <p className="mt-2 text-xs text-slate-500">{leer}</p>
      ) : (
        <ul className="mt-2.5 divide-y divide-slate-100 text-xs">
          {zeilen.map(({ person, marke, angabe, angabeFarbe }, i) => (
            <li key={`${i}-${person.person_id}`} className="flex items-center justify-between py-1.5">
              <button
                type="button"
                onClick={() => onOpenPerson(person.person_id)}
                className="text-left hover:underline"
              >
                <span className="font-mono font-semibold text-slate-900">{person.kuerzel}</span> {person.name}
                {marke && (
                  <span className={`ml-1.5 rounded ${marke.flaeche} px-1.5 py-0.5 text-[10px] font-medium ${marke.schrift}`}>
                    {marke.text}
                  </span>
                )}
              </button>
              <span className={angabeFarbe}>{angabe}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NEUER_PLATZHALTER = { krz: "", bez: "", stdHj1: "25.5", stdHj2: "25.5", fachIds: [] as string[] };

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
  const [neu, setNeu] = useState(NEUER_PLATZHALTER);
  const { busy, err, setErr, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);

  const a = ws.ausgangslage;

  function toggleFach(fid: string) {
    setNeu((alt) => ({
      ...alt,
      fachIds: alt.fachIds.includes(fid) ? alt.fachIds.filter((x) => x !== fid) : [...alt.fachIds, fid],
    }));
  }

  async function handleCreatePlatzhalter(e: React.FormEvent) {
    e.preventDefault();
    const ch1 = stundenAlsCh(neu.stdHj1);
    const ch2 = stundenAlsCh(neu.stdHj2);
    if (!Number.isFinite(ch1) || !Number.isFinite(ch2) || ch1 < 0 || ch2 < 0) {
      setErr("Bitte gültige Stundenzahlen eingeben.");
      return;
    }
    const ok = await sendeUv(
      "platzhalter_anlegen",
      {
        kuerzel: neu.krz.trim(),
        bezeichnung: neu.bez.trim(),
        umfang_hj1_ch: ch1,
        umfang_hj2_ch: ch2,
        fach_ids: neu.fachIds,
      },
      {
        fehler: "Platzhalter konnte nicht angelegt werden.",
        erfolg: "Platzhalter-Lehrkraft für das Planjahr angelegt.",
      },
    );
    if (ok) setNeu((alt) => ({ ...alt, krz: "", bez: "", fachIds: [] }));
  }

  async function handleDeletePlatzhalter(personId: string, kuerzel: string) {
    if (!window.confirm(`Platzhalter „${kuerzel}“ wirklich entfernen?`)) return;
    await sendeUv("platzhalter_loeschen", { person_id: personId }, {
      fehler: "Entfernen fehlgeschlagen.",
      erfolg: `Platzhalter „${kuerzel}“ entfernt.`,
    });
  }

  return (
    <div className="space-y-5">
      {/* Gesamtbilanz 1. HJ & 2. HJ */}
      <div className="grid gap-4 md:grid-cols-2">
        <Halbjahresbilanz
          titel="Gesamtbilanz 1. Halbjahr"
          halbjahr={a.hj1_halbjahr ?? ws.plan.halbjahr}
          kapazitaetCh={a.kapazitaet_hj1_ch}
          bedarfCh={a.bedarf_hj1_ch}
          differenzCh={a.differenz_hj1_ch}
        >
          {a.platzhalter_kapazitaet_ch > 0 && (
            <p className="mt-2 text-xs text-purple-900">
              Darin enthalten: <strong>{formatHours(a.platzhalter_kapazitaet_ch)} Std.</strong> über
              Platzhalter-Lehrkräfte (N. N.).
            </p>
          )}
        </Halbjahresbilanz>
        <Halbjahresbilanz
          titel="Gesamtbilanz 2. Halbjahr"
          halbjahr={a.hj2_halbjahr}
          kapazitaetCh={a.kapazitaet_hj2_ch}
          bedarfCh={a.bedarf_hj2_ch}
          differenzCh={a.differenz_hj2_ch}
        />
      </div>

      {/* Veränderungen im Planjahr */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Veraenderungen
          titel="Abgänge & Befristungen im Planjahr"
          leer="Keine Abgänge oder Befristungen im Planungszeitraum."
          onOpenPerson={onOpenPerson}
          zeilen={[
            ...a.abgaenge.map((x) => ({
              person: x,
              marke: { text: `Abgang (${x.sicherheit ?? "geplant"})`, flaeche: "bg-red-100", schrift: "text-red-900" },
              angabe: x.datum,
              angabeFarbe: "font-mono text-slate-600",
            })),
            ...a.befristungen.map((x) => ({
              person: x,
              marke: { text: "Befristet", flaeche: "bg-amber-100", schrift: "text-amber-950" },
              angabe: x.befristet_bis,
              angabeFarbe: "font-mono text-slate-600",
            })),
          ]}
        />
        <Veraenderungen
          titel="Abordnungen & Wechsel im Halbjahr"
          leer="Keine Abordnungen oder Halbjahreswechsel vermerkt."
          onOpenPerson={onOpenPerson}
          zeilen={[
            ...a.abordnungen.map((x) => ({
              person: x,
              angabe:
                x.einsatzstatus + (x.andere_schule_ch > 0 ? ` (${formatHours(x.andere_schule_ch)} Std. ext.)` : ""),
              angabeFarbe: "text-slate-600",
            })),
            ...a.halbjahreswechsel.map((x) => ({
              person: x,
              angabe: x.hinweis,
              angabeFarbe: "text-blue-900",
            })),
          ]}
        />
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

        <Fehlermeldung text={err} />

        {a.platzhalter.length > 0 && (
          <div className="overflow-x-auto">
            <Tabelle
              zelle="px-2.5 py-2"
              kopf={[
                "Kürzel",
                "Bezeichnung",
                "Fächer",
                ["Soll 1. HJ", "text-right"],
                ["Soll 2. HJ", "text-right"],
                ["Zuteilungen", "text-right"],
                ...(kannSchreiben ? [["Aktion", "text-right"] as [string, string]] : []),
              ]}
            >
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
            </Tabelle>
          </div>
        )}

        {kannSchreiben && (
          <form onSubmit={handleCreatePlatzhalter} className="border-t border-slate-100 pt-3 space-y-3 text-xs">
            <div className="font-semibold text-slate-700">Neue Platzhalter-Lehrkraft anlegen:</div>
            <div className="grid gap-2 sm:grid-cols-4">
              {(
                [
                  {
                    feld: "krz",
                    placeholder: "Kürzel (z. B. NN-CH)",
                    pflicht: { required: true, minLength: 2, maxLength: 12 },
                    stil: "font-mono uppercase",
                  },
                  {
                    feld: "bez",
                    placeholder: "Bezeichnung (z. B. N. N. Chemie/Mathe)",
                    pflicht: { required: true, minLength: 2, maxLength: 80 },
                    stil: "sm:col-span-1",
                  },
                  {
                    feld: "stdHj1",
                    placeholder: "Std. 1. HJ (z. B. 25.5)",
                    label: "Stunden 1. Halbjahr",
                    stil: "font-mono",
                  },
                  {
                    feld: "stdHj2",
                    placeholder: "Std. 2. HJ (z. B. 25.5)",
                    label: "Stunden 2. Halbjahr",
                    stil: "font-mono",
                  },
                ] as const
              ).map((f) => (
                <input
                  key={f.feld}
                  type="text"
                  {...("pflicht" in f ? f.pflicht : {})}
                  value={neu[f.feld]}
                  onChange={(e) => setNeu({ ...neu, [f.feld]: e.target.value })}
                  placeholder={f.placeholder}
                  aria-label={"label" in f ? f.label : undefined}
                  className={`rounded border border-slate-300 px-2.5 py-1.5 ${f.stil}`}
                />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-slate-500 mr-1">Fächer (Lehrbefähigung):</span>
              {alleFaecher.map((f) => {
                const active = neu.fachIds.includes(f.fach_id);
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
