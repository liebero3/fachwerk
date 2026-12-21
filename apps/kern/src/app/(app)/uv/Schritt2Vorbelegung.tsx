"use client";

import { useMemo, useState } from "react";
import { formatHours } from "@fachwerk/schema/client";
import type { UvLehrkraftZeile, UvWorkspaceDaten } from "@fachwerk/fach";
import { Fehlermeldung, Tabelle } from "@/components/ui";
import { Auswahl, Fachleiste, stundenAlsCh, Umschalter, useUvAktion } from "./uv-bausteine";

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
  const [subTab, setSubTab] = useState<"lerngruppen" | "fachrahmen">("lerngruppen");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const { busy, err, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);
  const [fr, setFr] = useState({
    personId: ws.lehrkraefte[0]?.person_id ?? "",
    stufe: "alle" as "alle" | "Sek I" | "Sek II",
    std: "12",
    tol: "1",
  });

  const fachLgs = useMemo(
    () => ws.lerngruppen.filter((l) => l.fach_id === selectedFachId),
    [ws.lerngruppen, selectedFachId],
  );
  const fachMeta = ws.faecher.find((f) => f.fach_id === selectedFachId);
  const fachGesperrt = fachMeta?.status === "entschieden";
  const darfVorbelegen = kannSchreiben && !fachGesperrt;

  const qualLehrkraefteFuerFach = useMemo(() => {
    return ws.lehrkraefte.filter((lk) => {
      const q = lk.qualifikationen_je_fach[selectedFachId];
      return Boolean(q && (q.sek1 || q.sek2));
    });
  }, [ws.lehrkraefte, selectedFachId]);

  function toggleId(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function waehleMitVorgaenger(jahrgang?: string) {
    setSelectedIds(
      fachLgs
        .filter((l) => l.vorgaenger_person_id && (!jahrgang || l.jahrgang.toUpperCase() === jahrgang))
        .map((l) => l.lerngruppe_id),
    );
  }

  async function handleSammelVorbelegung() {
    if (selectedIds.length === 0) return;
    const ok = await sendeUv<{ vorbelegt?: number; uebersprungen?: number }>(
      "vorbelegung_sammel",
      { lerngruppe_ids: selectedIds },
      {
        fehler: "Sammel-Vorbelegung fehlgeschlagen.",
        erfolg: (d) =>
          `📌 ${d.vorbelegt ?? 0} Lerngruppen mit bisheriger Lehrkraft vorbelegt${
            d.uebersprungen ? ` (${d.uebersprungen} übersprungen)` : ""
          }.`,
      },
    );
    if (ok) setSelectedIds([]);
  }

  async function handleEinzelVorbelegung(lgId: string, personId: string | null) {
    await sendeUv("vorbelegung_setzen", { lerngruppe_id: lgId, person_id: personId }, {
      fehler: "Vorbelegung konnte nicht gespeichert werden.",
      erfolg: personId ? "📌 Vorbelegung gespeichert." : "Vorbelegung entfernt.",
    });
  }

  async function handleSaveFachrahmen(e: React.FormEvent) {
    e.preventDefault();
    if (!fr.personId || !selectedFachId) return;
    await sendeUv(
      "fachrahmen_speichern",
      {
        person_id: fr.personId,
        fach_id: selectedFachId,
        stufe: fr.stufe,
        stunden_soll_ch: stundenAlsCh(fr.std),
        toleranz_ch: stundenAlsCh(fr.tol),
      },
      { fehler: "Fachrahmen konnte nicht gespeichert werden.", erfolg: "Optionaler Fachrahmen gespeichert." },
    );
  }

  const fachRahmenGefiltert = ws.fachrahmen.filter((fr) => fr.fach_id === selectedFachId);

  return (
    <div className="space-y-4">
      {/* Fach-Auswahl + Sub-Tabs */}
      <Fachleiste
        id="schritt2-fach"
        ws={ws}
        fachId={selectedFachId}
        onFach={(fid) => {
          onSelectFach(fid);
          setSelectedIds([]);
        }}
        zusatz={(f) => `${f.lerngruppen_anzahl} Gruppen · 📌 ${f.vorbelegungen_anzahl}`}
        hinweis={
          fachGesperrt && (
            <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
              🔒 Fach abgeschlossen
            </span>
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

      <Fehlermeldung text={err} />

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
                <button
                  type="button"
                  onClick={() => waehleMitVorgaenger()}
                  className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                >
                  Alle mit Vorjahr wählen
                </button>
                <button
                  type="button"
                  onClick={() => waehleMitVorgaenger("Q2")}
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
            <Tabelle
              zelle="px-2.5 py-1.5"
              className="min-w-full divide-y divide-slate-200 text-left"
              kopf={[
                "Person",
                "Stufe",
                ["Soll", "text-right"],
                ["Toleranz ±", "text-right"],
                ...(kannSchreiben ? [["Aktion", "text-right"] as [string, string]] : []),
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
                        <button
                          type="button"
                          onClick={() =>
                            sendeUv(
                              "fachrahmen_entfernen",
                              { person_id: z.person_id, fach_id: selectedFachId, stufe: z.stufe },
                              { erfolg: "Fachrahmen-Eintrag entfernt." },
                            )
                          }
                          className="text-red-700 hover:underline"
                        >
                          Entfernen
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
            </Tabelle>
          )}
          {kannSchreiben && (
            <form onSubmit={handleSaveFachrahmen} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
              <div>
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
