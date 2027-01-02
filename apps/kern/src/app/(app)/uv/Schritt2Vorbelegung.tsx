"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type { UvLehrkraftZeile } from "@fachwerk/fach";
import { Tabelle } from "@/components/ui";
import { Auswahl, Fachleiste, Knopf, Marke, rechts, Umschalter, useUv, useUvAktion } from "./uv-bausteine";
import { stundenAlsCh, umgeschaltet } from "./uv-bausteine";

const SPALTEN = [
  "Jg.",
  "Klasse / Kurs",
  "Kursart",
  "Std.",
  "Halbjahre",
  "Vorjahr",
  "📌 Vorbelegung (SL)",
  "Aktuell wirksam",
];

const personOption = (lk: UvLehrkraftZeile) => [lk.person_id, `${lk.kuerzel} – ${lk.name}`] as const;

function PersonenOptionen({ label, personen }: { label: string; personen: UvLehrkraftZeile[] }) {
  if (personen.length === 0) return null;
  return (
    <optgroup label={label}>
      {personen.map(personOption).map(([id, text]) => (
        <option key={id} value={id}>
          {text}
        </option>
      ))}
    </optgroup>
  );
}

export function Schritt2Vorbelegung() {
  const { ws, fachId, kannSchreiben, oeffneLerngruppe, setzeEntwuerfe } = useUv();
  const [subTab, setSubTab] = useState<"lerngruppen" | "fachrahmen">("lerngruppen");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const { busy, sendeUv } = useUvAktion();
  const [fr, setFr] = useState({
    personId: ws.lehrkraefte[0]?.person_id ?? "",
    stufe: "alle" as "alle" | "Sek I" | "Sek II",
    std: "12",
    tol: "1",
  });
  const propVersion = ws.plan.version ?? 1;
  const planVersionRef = useRef({ planId: ws.plan.plan_id, version: propVersion });
  useEffect(() => {
    if (planVersionRef.current.planId !== ws.plan.plan_id) {
      planVersionRef.current = { planId: ws.plan.plan_id, version: propVersion };
    } else if (propVersion > planVersionRef.current.version) {
      planVersionRef.current.version = propVersion;
    }
  }, [ws.plan.plan_id, propVersion]);

  function aktuellePlanVersion(): number {
    if (planVersionRef.current.planId !== ws.plan.plan_id) {
      planVersionRef.current = { planId: ws.plan.plan_id, version: propVersion };
    }
    return Math.max(planVersionRef.current.version, propVersion);
  }

  function merkePlanVersion(version: number | undefined) {
    if (typeof version === "number" && planVersionRef.current.planId === ws.plan.plan_id) {
      planVersionRef.current.version = version;
    }
  }

  const fachLgs = useMemo(
    () => ws.lerngruppen.filter((l) => l.fach_id === fachId),
    [ws.lerngruppen, fachId],
  );
  const fachMeta = ws.faecher.find((f) => f.fach_id === fachId);
  const fachGesperrt = fachMeta?.status === "entschieden";
  const darfVorbelegen = kannSchreiben && !fachGesperrt;

  const qualLehrkraefteFuerFach = useMemo(() => {
    return ws.lehrkraefte.filter((lk) => {
      const q = lk.qualifikationen_je_fach[fachId];
      return Boolean(q && (q.sek1 || q.sek2));
    });
  }, [ws.lehrkraefte, fachId]);

  function waehleMitVorgaenger(jahrgang?: string) {
    setSelectedIds(
      fachLgs
        .filter((l) => l.vorgaenger_person_id && (!jahrgang || l.jahrgang.toUpperCase() === jahrgang))
        .map((l) => l.lerngruppe_id),
    );
  }

  async function handleSammelVorbelegung() {
    if (selectedIds.length === 0) return;
    const daten = await sendeUv<{ vorbelegt?: number; uebersprungen?: number }>(
      "vorbelegung_sammel",
      { lerngruppe_ids: selectedIds },
      {
        fehler: "Sammel-Vorbelegung fehlgeschlagen.",
        erfolg: (d) =>
          `📌 ${d.vorbelegt ?? 0} Lerngruppen mit bisheriger Lehrkraft vorbelegt${
            d.uebersprungen ? ` (${d.uebersprungen} übersprungen)` : ""
          }.`,
        umkehrbar: (d) => (d.vorbelegt ?? 0) > 0,
      },
    );
    if (daten) {
      if ((daten.vorbelegt ?? 0) > 0) {
        setzeEntwuerfe("kuerzel", Object.fromEntries(selectedIds.map((id) => [id, null])));
      }
      setSelectedIds([]);
    }
  }

  async function handleEinzelVorbelegung(lgId: string, personId: string | null) {
    const ok = await sendeUv("vorbelegung_setzen", { lerngruppe_id: lgId, person_id: personId }, {
      fehler: "Vorbelegung konnte nicht gespeichert werden.",
      erfolg: personId ? "📌 Vorbelegung gespeichert." : "Vorbelegung entfernt.",
      umkehrbar: true,
    });
    if (ok) setzeEntwuerfe("kuerzel", { [lgId]: null });
  }

  async function handleSaveFachrahmen(e: React.FormEvent) {
    e.preventDefault();
    if (!fr.personId || !fachId) return;
    const daten = await sendeUv<{ version?: number }>(
      "fachrahmen_speichern",
      {
        person_id: fr.personId,
        fach_id: fachId,
        stufe: fr.stufe,
        stunden_soll_ch: stundenAlsCh(fr.std),
        toleranz_ch: stundenAlsCh(fr.tol),
        erwartete_version: aktuellePlanVersion(),
      },
      { fehler: "Fachrahmen konnte nicht gespeichert werden.", erfolg: "Optionaler Fachrahmen gespeichert." },
    );
    merkePlanVersion(daten?.version);
  }

  async function handleRemoveFachrahmen(personId: string, stufe: string) {
    const daten = await sendeUv<{ version?: number }>(
      "fachrahmen_entfernen",
      {
        person_id: personId,
        fach_id: fachId,
        stufe,
        erwartete_version: aktuellePlanVersion(),
      },
      {
        fehler: "Fachrahmen konnte nicht entfernt werden.",
        erfolg: "Fachrahmen-Eintrag entfernt.",
      },
    );
    merkePlanVersion(daten?.version);
  }

  const fachRahmenGefiltert = ws.fachrahmen.filter((fr) => fr.fach_id === fachId);

  return (
    <div className="space-y-4">
      {/* Fach-Auswahl + Sub-Tabs */}
      <Fachleiste
        id="schritt2-fach"
        onWechsel={() => setSelectedIds([])}
        zusatz={(f) => `${f.lerngruppen_anzahl} Gruppen · 📌 ${f.vorbelegungen_anzahl}`}
        hinweis={
          fachGesperrt && (
            <Marke farbe="gruen" form="px-2 py-0.5 text-[11px] font-semibold">🔒 Fach abgeschlossen</Marke>
          )
        }
      >
        <Umschalter
          wert={subTab}
          onWert={setSubTab}
          optionen={[
            ["lerngruppen", `Lerngruppen & 📌-Vorbelegungen (${fachLgs.length})`],
            ["fachrahmen", `Fachrahmen (optional, ${fachRahmenGefiltert.length})`],
          ]}
        />
      </Fachleiste>

      {subTab === "lerngruppen" ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              <strong>📌-Regel:</strong> Eine Vorbelegung wird von der Schulleitung gesetzt (z. B. Kontinuität in
              Jg. 6/7 oder Q2). Die Fachschaft kann in der Bemerkung widersprechen, die Zelle aber nicht still
              überschreiben.
            </p>
            {darfVorbelegen && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Knopf
                  onClick={() => waehleMitVorgaenger()}
                  className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                >
                  Alle mit Vorjahr wählen
                </Knopf>
                <Knopf
                  onClick={() => waehleMitVorgaenger("Q2")}
                  className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                >
                  Nur Q2 wählen
                </Knopf>
                <Knopf
                  disabled={busy || selectedIds.length === 0}
                  onClick={handleSammelVorbelegung}
                  className="rounded bg-amber-700 px-3 py-1 font-semibold text-white hover:bg-amber-800 disabled:opacity-40"
                >
                  📌 Gewählte ({selectedIds.length}) mit bisheriger Lehrkraft vorbelegen
                </Knopf>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  {darfVorbelegen && <th className="w-8 px-2 py-2">Wahl</th>}
                  {SPALTEN.map((k) => (
                    <th key={k} className={k === "Std." ? "px-2.5 py-2 text-right" : "px-2.5 py-2"}>
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fachLgs.map((lg) => (
                  <tr key={lg.lerngruppe_id} className="hover:bg-slate-50/70">
                    {darfVorbelegen && (
                      <td className="px-2 py-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(lg.lerngruppe_id)}
                          onChange={() => setSelectedIds((prev) => umgeschaltet(prev, lg.lerngruppe_id))}
                          aria-label={`${lg.bezeichnung} auswählen`}
                        />
                      </td>
                    )}
                    <td className="px-2.5 py-2 font-mono">{lg.jahrgang}</td>
                    <td className="px-2.5 py-2 font-medium text-slate-900">
                      <Knopf
                        onClick={() => oeffneLerngruppe(lg.lerngruppe_id)}
                        className="hover:underline text-left"
                      >
                        {lg.bezeichnung}
                      </Knopf>
                      {lg.kooperation !== "nein" && (
                        <Marke farbe="blau" abstand="ml-1.5 " form="px-1 py-0.5 text-[10px]">
                          {lg.kooperation}
                        </Marke>
                      )}
                    </td>
                    <td className="px-2.5 py-2 text-slate-600">{lg.kursart}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{formatHours(lg.wochenstunden_ch)}</td>
                    <td className="px-2.5 py-2 text-slate-600">{lg.gilt_in}</td>
                    <td className="px-2.5 py-2 font-mono text-slate-600">{lg.vorgaenger_kuerzel ?? "–"}</td>
                    <td className="px-2.5 py-2">
                      {darfVorbelegen ? (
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
                          <PersonenOptionen
                            label={`Qualifiziert in ${fachMeta?.kuerzel ?? "Fach"} (alphabetisch)`}
                            personen={qualLehrkraefteFuerFach}
                          />
                          <PersonenOptionen label="Alle Lehrkräfte (alphabetisch)" personen={ws.lehrkraefte} />
                        </select>
                      ) : lg.vorbelegung ? (
                        <Marke farbe="gelb" form="px-1.5 py-0.5 font-mono font-semibold">
                          📌 {lg.vorbelegung.person_kuerzel}
                        </Marke>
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
            <div className="overflow-x-auto max-w-full">
              <Tabelle
                zelle="px-2.5 py-1.5"
                className="min-w-full divide-y divide-slate-200 text-left"
                kopf={[
                  "Person",
                  "Stufe",
                  ...rechts("Soll", "Toleranz ±"),
                  ...(kannSchreiben ? rechts("Aktion") : []),
                ]}
              >
                {fachRahmenGefiltert.map((z) => (
                  <tr key={`${z.person_id}-${z.stufe}`}>
                    <td className="px-2.5 py-1.5 font-medium">
                      <span className="font-mono font-semibold">{z.person_kuerzel}</span> {z.person_name}
                    </td>
                    <td className="px-2.5 py-1.5">{z.stufe}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(z.stunden_soll_ch)} Std.</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">±{formatHours(z.toleranz_ch)} Std.</td>
                    {kannSchreiben && (
                      <td className="px-2.5 py-1.5 text-right">
                        <Knopf
                          disabled={busy}
                          onClick={() => void handleRemoveFachrahmen(z.person_id, z.stufe)}
                          className="text-red-700 hover:underline disabled:opacity-40"
                        >
                          Entfernen
                        </Knopf>
                      </td>
                    )}
                  </tr>
                ))}
              </Tabelle>
            </div>
          )}
          {kannSchreiben && (
            <form onSubmit={handleSaveFachrahmen} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <div className="min-w-0 max-w-full">
                <label className="block text-slate-600">Lehrkraft</label>
                <Auswahl
                  wert={fr.personId}
                  onWert={(personId) => setFr({ ...fr, personId })}
                  optionen={ws.lehrkraefte.map(personOption)}
                  className="mt-1 rounded border border-slate-300 bg-white px-2 py-1"
                />
              </div>
              <div>
                <label className="block text-slate-600">Stufe</label>
                <Auswahl
                  wert={fr.stufe}
                  onWert={(stufe) => setFr({ ...fr, stufe })}
                  optionen={[["alle", "alle"], ["Sek I", "Sek I"], ["Sek II", "Sek II"]]}
                  className="mt-1 rounded border border-slate-300 bg-white px-2 py-1"
                />
              </div>
              {(
                [
                  ["Ziel-Std.", "std"],
                  ["Toleranz ±", "tol"],
                ] as const
              ).map(([text, feld]) => (
                <div key={feld}>
                  <label className="block text-slate-600">{text}</label>
                  <input
                    type="text"
                    value={fr[feld]}
                    onChange={(e) => setFr({ ...fr, [feld]: e.target.value })}
                    className="mt-1 w-20 rounded border border-slate-300 px-2 py-1 font-mono"
                  />
                </div>
              ))}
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
