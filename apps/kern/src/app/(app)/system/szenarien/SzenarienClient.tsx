"use client";

import { useState, type InputHTMLAttributes } from "react";
import { useRouter } from "next/navigation";
import type {
  EingangsprognoseRec,
  PrognoseszenarioRec,
  UebergangsannahmeRec,
} from "@fachwerk/fach";
import { Meldung, Tabelle } from "@/components/ui";
import { Knopf, TextFeld, umschalter } from "@/components/ui-formular";
import { useAktion, useFormular } from "@/lib/formular";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";

interface SzenarioBundle {
  szenario: PrognoseszenarioRec;
  eingangsprognosen: EingangsprognoseRec[];
  uebergangsannahmen: UebergangsannahmeRec[];
}

type Uebergang = Pick<UebergangsannahmeRec, "ziel_jahrgang" | "verbleib_faktor" | "zuzug_extern" | "grundlage">;
type Eingang = Pick<EingangsprognoseRec, "schuljahr" | "zuege" | "schuelerzahl" | "grundlage">;

const NEU = "__neu__";

const DEFAULT_UEBERGAENGE: Uebergang[] = (
  [
    ["6", 1.0, 0],
    ["7", 1.0, 0],
    ["8", 1.0, 0],
    ["9", 1.0, 0],
    ["10", 1.0, 0],
    ["EF", 0.95, 20],
    ["Q1", 0.98, 0],
    ["Q2", 0.98, 0],
  ] as const
).map(([ziel_jahrgang, verbleib_faktor, zuzug_extern]) => ({
  ziel_jahrgang,
  verbleib_faktor,
  zuzug_extern,
  grundlage: "Mittelwert",
}));

const DEFAULT_EINGANG: Eingang[] = ["2027/28", "2028/29", "2029/30", "2030/31", "2031/32", "2032/33"].map(
  (schuljahr) => ({ schuljahr, zuege: 4, schuelerzahl: 108, grundlage: "Annahme" }),
);

/** Formularwerte eines gespeicherten Szenarios; ohne Szenario die Vorbelegung für ein neues. */
function formularWerte(b?: SzenarioBundle) {
  return {
    bezeichnung: b?.szenario.bezeichnung ?? "",
    beschreibung: b?.szenario.beschreibung ?? "",
    ist_standard: b?.szenario.ist_standard ?? false,
    kurs_max_gk: b?.szenario.kurs_max_gk ?? 28,
    kurs_max_lk: b?.szenario.kurs_max_lk ?? 24,
    eingangsprognosen: b?.eingangsprognosen.length
      ? b.eingangsprognosen.map(({ schuljahr, zuege, schuelerzahl, grundlage }) => ({
          schuljahr,
          zuege,
          schuelerzahl,
          grundlage,
        }))
      : DEFAULT_EINGANG,
    uebergangsannahmen: b?.uebergangsannahmen.length
      ? b.uebergangsannahmen.map(({ ziel_jahrgang, verbleib_faktor, zuzug_extern, grundlage }) => ({
          ziel_jahrgang,
          verbleib_faktor,
          zuzug_extern,
          grundlage,
        }))
      : DEFAULT_UEBERGAENGE,
  };
}

const RAHMEN = { rahmen: "space-y-1", beschriftung: "font-semibold text-slate-700" };
const TEXT = "w-full rounded border border-slate-300 px-2.5 py-1.5";
const TABELLE = {
  zelle: "px-2 py-1.5",
  className: "min-w-full divide-y divide-slate-200 text-left text-xs border border-slate-200",
};
const TABELLENTITEL = "text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2";

/** Tabellenzelle mit einer Zahleneingabe. */
function ZahlZelle({
  onZahl,
  breite = "w-20",
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & { onZahl: (zahl: number) => void; breite?: string }) {
  return (
    <td className="px-2 py-1">
      <input
        type="number"
        {...rest}
        onChange={(e) => onZahl(Number(e.target.value))}
        className={`${breite} rounded border border-slate-300 px-1.5 py-0.5 font-mono`}
      />
    </td>
  );
}

export function SzenarienClient({ bundles }: { bundles: SzenarioBundle[] }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(bundles[0]?.szenario.szenario_id ?? NEU);
  const suche = (id: string) => bundles.find((b) => b.szenario.szenario_id === id);
  const f = useFormular(() => formularWerte(suche(selectedId)));
  const [gespeichertStand, setGespeichertStand] = useState(() => JSON.stringify(formularWerte(suche(selectedId))));
  const { eingangsprognosen, uebergangsannahmen, kurs_max_gk, kurs_max_lk } = f.werte;
  const { busy: saving, msg, setMsg, sende } = useAktion();

  const geaendert = JSON.stringify(f.werte) !== gespeichertStand;
  useUngespeichert(geaendert);

  function zeige(id: string) {
    const werte = formularWerte(suche(id));
    setSelectedId(id);
    f.setze(werte);
    setGespeichertStand(JSON.stringify(werte));
  }

  function loadBundle(id: string) {
    if (!darfVerwerfen(geaendert)) return;
    setMsg(null);
    zeige(id);
  }

  function aendereEingang(idx: number, teil: Partial<Eingang>) {
    f.setze({ eingangsprognosen: eingangsprognosen.map((r, i) => (i === idx ? { ...r, ...teil } : r)) });
  }

  function aendereUebergang(idx: number, teil: Partial<Uebergang>) {
    f.setze({ uebergangsannahmen: uebergangsannahmen.map((r, i) => (i === idx ? { ...r, ...teil } : r)) });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const gespeichert = {
      ...f.werte,
      bezeichnung: f.werte.bezeichnung.trim(),
      beschreibung: f.werte.beschreibung.trim(),
      eingangsprognosen: f.werte.eingangsprognosen.map((ep) => ({ ...ep, grundlage: ep.grundlage.trim() })),
      uebergangsannahmen: f.werte.uebergangsannahmen.map((ua) => ({ ...ua, grundlage: ua.grundlage.trim() })),
    };
    await sende<{ szenario_id?: string }>(
      "/api/szenarien",
      {
        szenario_id: selectedId === NEU ? null : selectedId,
        ...gespeichert,
        beschreibung: gespeichert.beschreibung || null,
      },
      {
        fallback: "Speichern fehlgeschlagen.",
        erfolg: "Prognoseszenario gespeichert.",
        danach: (data) => {
          f.setze(gespeichert);
          setGespeichertStand(JSON.stringify(gespeichert));
          if (data.szenario_id) setSelectedId(data.szenario_id);
          router.refresh();
        },
      },
    );
  }

  async function handleDelete() {
    if (selectedId === NEU) return;
    if (!window.confirm(`Prognoseszenario „${f.werte.bezeichnung}“ unwiderruflich löschen?`)) return;
    await sende("/api/szenarien", { szenario_id: selectedId }, {
      method: "DELETE",
      fallback: "Löschen fehlgeschlagen.",
      erfolg: `Prognoseszenario „${f.werte.bezeichnung}“ gelöscht.`,
      danach: () => {
        zeige(NEU);
        router.refresh();
      },
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {bundles.map((b) => (
          <button
            key={b.szenario.szenario_id}
            type="button"
            onClick={() => loadBundle(b.szenario.szenario_id)}
            className={umschalter(selectedId === b.szenario.szenario_id, "px-3 py-1.5 text-xs font-medium")}
          >
            {b.szenario.bezeichnung}
            {b.szenario.ist_standard ? " ★" : ""}
          </button>
        ))}
        <button
          type="button"
          onClick={() => loadBundle(NEU)}
          className={umschalter(
            selectedId === NEU,
            "px-3 py-1.5 text-xs font-medium",
            "bg-blue-800 text-white",
            "border border-blue-300 bg-blue-50 text-blue-900 hover:bg-blue-100",
          )}
        >
          + Neues Vergleichsszenario
        </button>
      </div>

      <Meldung msg={msg} />

      <form onSubmit={handleSave} className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
        <div className="grid gap-3 md:grid-cols-2 text-xs">
          <TextFeld
            label="Bezeichnung"
            {...RAHMEN}
            type="text"
            required
            {...f.feld("bezeichnung")}
            placeholder="z. B. Dauerhaft fünfzügig"
            className={TEXT}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextFeld
              label="Richtgröße GK (max. SuS)"
              {...RAHMEN}
              type="number"
              min={10}
              max={40}
              value={kurs_max_gk}
              onChange={(e) => f.setze({ kurs_max_gk: Number(e.target.value) })}
              className={`${TEXT} font-mono`}
            />
            <TextFeld
              label="Richtgröße LK (max. SuS)"
              {...RAHMEN}
              type="number"
              min={8}
              max={35}
              value={kurs_max_lk}
              onChange={(e) => f.setze({ kurs_max_lk: Number(e.target.value) })}
              className={`${TEXT} font-mono`}
            />
          </div>
          <TextFeld
            label="Beschreibung / Annahme"
            {...RAHMEN}
            rahmen="space-y-1 md:col-span-2"
            type="text"
            {...f.feld("beschreibung")}
            className={TEXT}
          />
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" {...f.haken("ist_standard")} />
            Als Standardszenario in der Mehrjahresvorschau vorbelegen
          </label>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <h3 className={TABELLENTITEL}>Eingangsprognose (Jahrgang 5)</h3>
            <div className="overflow-x-auto">
              <Tabelle {...TABELLE} kopf={["Schuljahr", "Züge", "SuS", "Grundlage"]}>
                {eingangsprognosen.map((row, idx) => (
                  <tr key={row.schuljahr}>
                    <td className="px-2 py-1 font-mono">{row.schuljahr}</td>
                    <ZahlZelle
                      min={1}
                      max={15}
                      value={row.zuege}
                      breite="w-16"
                      onZahl={(zuege) => aendereEingang(idx, { zuege, schuelerzahl: zuege * 27 })}
                    />
                    <ZahlZelle
                      min={10}
                      max={500}
                      value={row.schuelerzahl}
                      onZahl={(schuelerzahl) => aendereEingang(idx, { schuelerzahl })}
                    />
                    <td className="px-2 py-1">
                      <input
                        type="text"
                        value={row.grundlage}
                        onChange={(e) => aendereEingang(idx, { grundlage: e.target.value })}
                        className="w-full min-w-28 rounded border border-slate-300 px-1.5 py-0.5"
                      />
                    </td>
                  </tr>
                ))}
              </Tabelle>
            </div>
          </div>

          <div className="min-w-0">
            <h3 className={TABELLENTITEL}>Übergangsannahmen (inkl. additivem externen Zuzug)</h3>
            <div className="overflow-x-auto">
              <Tabelle {...TABELLE} kopf={["Ziel-Jg.", "Verbleib-Faktor", "Zuzug extern (+SuS)"]}>
                {uebergangsannahmen.map((row, idx) => (
                  <tr key={row.ziel_jahrgang}>
                    <td className="px-2 py-1 font-mono font-semibold">{row.ziel_jahrgang}</td>
                    <ZahlZelle
                      step="0.01"
                      min={0.3}
                      max={1.5}
                      value={row.verbleib_faktor}
                      onZahl={(verbleib_faktor) => aendereUebergang(idx, { verbleib_faktor })}
                    />
                    <ZahlZelle
                      min={0}
                      max={200}
                      value={row.zuzug_extern}
                      onZahl={(zuzug_extern) => aendereUebergang(idx, { zuzug_extern })}
                    />
                  </tr>
                ))}
              </Tabelle>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <Knopf
            art="dunkel"
            mass="px-4 py-2 text-xs font-semibold"
            zusatz="disabled:opacity-50"
            type="submit"
            disabled={saving}
          >
            {saving ? "Speichere…" : "Prognoseszenario speichern"}
          </Knopf>
          {selectedId !== NEU && (
            <Knopf
              disabled={saving}
              onClick={handleDelete}
              className="rounded border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
            >
              Szenario löschen
            </Knopf>
          )}
        </div>
      </form>
    </div>
  );
}
