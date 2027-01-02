"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatHours, toCentihours } from "@fachwerk/schema/client";
import type {
  StundentafelBedarfsVorschauZeile,
  StundentafelVorschlagZeile,
} from "@fachwerk/fach";
import { Meldung, Tabelle } from "@/components/ui";
import { Auswahl, Knopf, TextFeld } from "@/components/ui-formular";
import { useAktion } from "@/lib/formular";
import { useUngespeichert } from "@/lib/ungespeichert";

interface EditableRow extends StundentafelVorschlagZeile {
  stundenText: string;
  uebernehmen: boolean;
}

export function StundentafelAssistent({
  planId,
  planArt,
  gueltigAbDefault,
  vorschlaege,
  bedarfsVorschau,
}: {
  planId: string;
  planArt: string;
  gueltigAbDefault: string;
  vorschlaege: StundentafelVorschlagZeile[];
  bedarfsVorschau: StundentafelBedarfsVorschauZeile[];
}) {
  const router = useRouter();
  const istPlanung = planArt === "Planung";
  const [gueltigAb, setGueltigAb] = useState(gueltigAbDefault);
  // P0-2: Bedarfs-Aktualisierung standardmäßig AUS; auf gültig/abgeschlossen gesperrt!
  const [bedarfAktualisieren, setBedarfAktualisieren] = useState(false);
  const [nurUneinheitlich, setNurUneinheitlich] = useState(false);
  const { busy: saving, msg, setMsg, sende } = useAktion();

  const [rows, setRows] = useState<EditableRow[]>(() =>
    vorschlaege.map((v) => ({
      ...v,
      stundenText: String(v.vorgeschlagen_ch / 100).replace(".", ","),
      uebernehmen: true,
    })),
  );
  const aktuellerStand = JSON.stringify({ rows, gueltigAb });
  const [gespeichert, setGespeichert] = useState(aktuellerStand);
  useUngespeichert(aktuellerStand !== gespeichert);

  const visibleRows = nurUneinheitlich ? rows.filter((r) => r.uneinheitlich) : rows;
  const uneinheitlichCount = rows.filter((r) => r.uneinheitlich).length;

  function updateRow(aufgabeId: string, jahrgang: string, patch: Partial<EditableRow>) {
    setRows((prev) =>
      prev.map((r) => (r.aufgabe_id === aufgabeId && r.jahrgang === jahrgang ? { ...r, ...patch } : r)),
    );
  }

  async function handleSave() {
    const ausgewaehlt = rows.filter((r) => r.uebernehmen);
    if (ausgewaehlt.length === 0) {
      setMsg({ type: "err", text: "Bitte wählen Sie mindestens eine Zeile aus." });
      return;
    }
    const eintraege = ausgewaehlt.map((r) => ({
      aufgabe_id: r.aufgabe_id,
      jahrgang: r.jahrgang,
      stunden: Number.parseFloat(r.stundenText.replace(",", ".")),
      halbjahre: r.halbjahre,
    }));
    const fehler = eintraege.findIndex(({ stunden }) => !(stunden >= 0 && stunden <= 20));
    if (fehler >= 0) {
      const r = ausgewaehlt[fehler]!;
      setMsg({
        type: "err",
        text: `Ungültige Stundenzahl bei ${r.fach_bezeichnung} Jg. ${r.jahrgang}: „${r.stundenText}“`,
      });
      return;
    }

    await sende<{ gespeichert: number; bedarfe_aktualisiert?: number }>(
      "/api/stundentafel",
      {
        plan_id: planId,
        gueltig_ab: gueltigAb,
        bedarf_aktualisieren: istPlanung && bedarfAktualisieren,
        eintraege: eintraege.map(({ stunden, ...r }) => ({ ...r, wochenstunden_ch: toCentihours(stunden) })),
      },
      {
        fallback: "Speichern fehlgeschlagen.",
        erfolg: (data) =>
          `${data.gespeichert} Stundentafel-Einträge gespeichert` +
          (data.bedarfe_aktualisiert
            ? ` und ${data.bedarfe_aktualisiert} veränderte Sek-I-Fachbedarfe (inkl. Partner-HJ) neu berechnet.`
            : " (bestehende Sollbedarfe blieben unverändert)."),
        danach: () => {
          setGespeichert(aktuellerStand);
          router.refresh();
        },
      },
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <TextFeld
            label="Gültig ab:"
            rahmen="flex items-center gap-2"
            beschriftung="text-xs font-medium text-slate-600"
            type="date"
            value={gueltigAb}
            onChange={(e) => setGueltigAb(e.target.value)}
            className="rounded border border-slate-300 px-2 py-1 text-xs font-mono"
          />

          {istPlanung ? (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={bedarfAktualisieren}
                onChange={(e) => setBedarfAktualisieren(e.target.checked)}
                className="rounded border-slate-300"
              />
              Veränderte Sek-I-Sollbedarfe im Jahrespaar {planId} nachrechnen (inkl. WP/Förder-Anteil)
            </label>
          ) : (
            <span className="text-xs text-slate-500">
              Planstand ist „{planArt}“: Nur die Stundentafel wird gespeichert, bestehende Sollbedarfe bleiben
              geschützt.
            </span>
          )}

          {uneinheitlichCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-amber-900">
              <input
                type="checkbox"
                checked={nurUneinheitlich}
                onChange={(e) => setNurUneinheitlich(e.target.checked)}
                className="rounded border-amber-400"
              />
              Nur uneinheitliche Jahrgänge ({uneinheitlichCount})
            </label>
          )}
        </div>

        <Knopf
          art="dunkel"
          mass="px-4 py-2 text-sm font-medium"
          zusatz="disabled:opacity-50"
          disabled={saving}
          onClick={handleSave}
        >
          {saving ? "Speichere…" : `Stundentafel übernehmen (${rows.filter((r) => r.uebernehmen).length})`}
        </Knopf>
      </div>

      {/* Vorher/Nachher-Vorschau bei aktiver Bedarfs-Aktualisierung im Planungsstand (P0-2) */}
      {istPlanung && bedarfAktualisieren && bedarfsVorschau.length > 0 && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-blue-900">
            Vorschau Bedarfs-Neuberechnung (Basis- & Partner-Halbjahr, unveränderte Zeilen bleiben unangetastet)
          </h2>
          <div className="overflow-x-auto">
            <Tabelle
              kopf={[
                "Halbjahr", "Fach", ["Soll vorher", "text-right"], ["Stundentafel", "text-right"],
                ["WP / Förder", "text-right"], ["Soll nachher", "text-right"], ["Differenz", "text-right"],
              ]}
              zelle="px-2.5 py-1.5"
              className="min-w-full divide-y divide-blue-200 text-left text-xs bg-white rounded border border-blue-200"
              kopfClassName="bg-blue-50 text-blue-950"
            >
              {bedarfsVorschau.map((b) => (
                <tr key={`${b.plan_id}-${b.aufgabe_id}`} className={b.delta_ch !== 0 ? "bg-amber-50/50" : ""}>
                  <td className="px-2.5 py-1.5 font-mono">{b.halbjahr}</td>
                  <td className="px-2.5 py-1.5 font-medium text-slate-900">
                    {b.fach_kuerzel} {b.fach_bezeichnung}
                  </td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(b.soll_vorher_ch)}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(b.stundentafel_anteil_ch)}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(b.rest_anteil_ch)}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono font-semibold">{formatHours(b.soll_nachher_ch)}</td>
                  <td className="px-2.5 py-1.5 text-right font-mono">
                    <span className={b.delta_ch !== 0 ? "font-semibold text-amber-900" : "text-slate-400"}>
                      {formatHours(b.delta_ch, true)}
                    </span>
                  </td>
                </tr>
              ))}
            </Tabelle>
          </div>
        </div>
      )}

      <Meldung msg={msg} />

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <Tabelle
          kopf={[
            "Übernehmen", "Fach", "Jg.", "Wochenstunden", "Halbjahre", "Ist-Stichprobe",
            "Bisher in Stundentafel",
          ]}
          zelle="px-3 py-2.5"
          className="min-w-full divide-y divide-slate-200 text-left text-sm"
          kopfClassName="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-600"
        >
          {visibleRows.map((r) => (
            <tr
              key={`${r.aufgabe_id}-${r.jahrgang}`}
              className={r.uneinheitlich ? "bg-amber-50/40 hover:bg-amber-50" : "hover:bg-slate-50"}
            >
              <td className="px-3 py-2">
                <input
                  type="checkbox"
                  aria-label={`${r.fach_bezeichnung} Jahrgang ${r.jahrgang} übernehmen`}
                  checked={r.uebernehmen}
                  onChange={(e) => updateRow(r.aufgabe_id, r.jahrgang, { uebernehmen: e.target.checked })}
                />
              </td>
              <td className="px-3 py-2 font-medium text-slate-900">
                <span className="mr-2 font-mono text-xs text-slate-500">{r.fach_kuerzel}</span>
                {r.fach_bezeichnung}
              </td>
              <td className="px-3 py-2 font-mono text-xs font-semibold text-slate-800">{r.jahrgang}</td>
              <td className="px-3 py-2">
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={`Wochenstunden ${r.fach_bezeichnung} Jahrgang ${r.jahrgang}`}
                  value={r.stundenText}
                  onChange={(e) => updateRow(r.aufgabe_id, r.jahrgang, { stundenText: e.target.value })}
                  className="w-20 rounded border border-slate-300 px-2 py-1 font-mono text-xs text-slate-900"
                />
              </td>
              <td className="px-3 py-2">
                <Auswahl
                  optionen={["beide", "nur das erste", "nur das zweite"]}
                  value={r.halbjahre}
                  onChange={(e) =>
                    updateRow(r.aufgabe_id, r.jahrgang, {
                      halbjahre: e.target.value as EditableRow["halbjahre"],
                    })
                  }
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800"
                />
              </td>
              <td className="px-3 py-2 text-xs text-slate-600">
                {r.stichprobe_klassen} Klassen
                {r.uneinheitlich && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-950">
                    abweichend: {r.beobachtete_werte_ch.map((v) => formatHours(v)).join(" / ")} Std.
                  </span>
                )}
              </td>
              <td className="px-3 py-2 font-mono text-xs text-slate-600">
                {r.bestehend_ch !== null
                  ? `${formatHours(r.bestehend_ch)} Std. (${r.bestehend_halbjahre})`
                  : "noch leer"}
              </td>
            </tr>
          ))}
        </Tabelle>
      </div>
    </div>
  );
}
