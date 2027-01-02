"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { AufgabenGvpWorkspaceDaten } from "@fachwerk/fach";
import { Auswahl, Knopf, Marke, TextFeld } from "@/components/ui-formular";
import { ersetzeIsoDatenDe, formatiereDatumDe, mitKomma } from "@/lib/anzeige";
import { useFormular, type useAktion } from "@/lib/formular";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";

type Profil = "struktur" | "kollegium" | "vollfassung";

/** Darstellung der drei Ausgaben; Farben unterscheiden die Vertraulichkeitsstufen. */
const AUSGABEN: Array<{
  profil: Profil;
  marke: string;
  titel: string;
  text: string;
  farben: { karte: string; marke: string; druck: string; csv: string };
}> = [
  {
    profil: "struktur",
    marke: "Ausgabe 1 · Öffentlich / Struktur",
    titel: "Aufgabenstruktur (ohne Namen)",
    text:
      "Funktionsbezogene Gliederung nach BASS 21-02 Nr. 7 (1.1–1.5, 2 + Gremien) ohne Personenzuordnungen, " +
      "Abgangsdaten und Freitext-Nachweise; erkannte Personennamen und Kürzel im Freitext werden automatisch " +
      "geschwärzt. Die Schwärzung ist eine Hilfe, keine Garantie; Hinweise der Vorab-Prüfung beachten.",
    farben: {
      karte: "border-slate-200 bg-slate-50/70",
      marke: "bg-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-800",
      druck: "bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800",
      csv: "border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100",
    },
  },
  {
    profil: "kollegium",
    marke: "Ausgabe 2 · Intern Kollegium",
    titel: "Zuständigkeiten (Kollegium)",
    text: "Zuständige (Leitung/Stellvertretung) ohne Abgangsdaten, Befristungen oder Wünsche.",
    farben: {
      karte: "border-blue-200 bg-blue-50/40",
      marke: "bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-900",
      druck: "bg-blue-800 px-3 py-1.5 font-medium text-white hover:bg-blue-900",
      csv: "border-blue-300 bg-white px-3 py-1.5 font-medium text-blue-950 hover:bg-blue-50",
    },
  },
  {
    profil: "vollfassung",
    marke: "Ausgabe 3 · Nicht zur Veröffentlichung",
    titel: "Vollfassung (Schulleitung & Schulaufsicht)",
    text:
      "Vollständig inkl. Anrechnungstöpfen, Befristungen, Fundstellen und NN-Ausschreibungsdaten. Trägt " +
      "auf jeder Seite die Fußzeile „VERTRAULICH – NICHT ZUR VERÖFFENTLICHUNG“.",
    farben: {
      karte: "border-red-200 bg-red-50/40",
      marke: "bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900",
      druck: "bg-red-800 px-3 py-1.5 font-medium text-white hover:bg-red-900",
      csv: "border-red-300 bg-white px-3 py-1.5 font-medium text-red-950 hover:bg-red-50",
    },
  },
];

const NACHWEIS_STIL = {
  beschriftung: "text-[11px] font-medium text-slate-700",
  className: "mt-0.5 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs",
};

export function GvpAusgabeUndFassungenPanel({
  ws,
  readOnly,
  onSelectAufgabe,
  onReload,
  onNachweisOffen,
  busy,
  sende,
}: {
  ws: AufgabenGvpWorkspaceDaten;
  readOnly: boolean;
  onSelectAufgabe: (aufgabeId: string) => void;
  onReload: () => Promise<void>;
  onNachweisOffen?: (offen: boolean) => void;
} & Pick<ReturnType<typeof useAktion>, "busy" | "sende">) {
  const neu = useFormular({ versionsnummer: `${ws.plan.halbjahr}-v${ws.fassungen.length + 1}`, bemerkung: "" });
  const [selectedFassungId, setSelectedFassungId] = useState("");
  const [anrKollegiumOverride, setAnrKollegiumOverride] = useState(ws.gvp_anrechnung_kollegium);

  // Nachweis-Editor für bestehende Fassung (BASS 21-02 Nr. 5/7)
  const [editFassungId, setEditFassungId] = useState<string | null>(null);
  const nw = useFormular({ geprueft_am: "", benehmen_am: "", genehmigung_am: "", aktenzeichen: "", bemerkung: "" });
  const [nwStart, setNwStart] = useState(nw.werte);
  const aktiveFassung = editFassungId ? ws.fassungen.find((f) => f.fassung_id === editFassungId) ?? null : null;
  const nachweisOffen = Boolean(!readOnly && aktiveFassung && JSON.stringify(nw.werte) !== JSON.stringify(nwStart));
  useUngespeichert(nachweisOffen);
  useEffect(() => {
    onNachweisOffen?.(nachweisOffen);
    return () => onNachweisOffen?.(false);
  }, [nachweisOffen, onNachweisOffen]);

  function handleFassungErstellen(e: React.FormEvent) {
    e.preventDefault();
    const { versionsnummer, bemerkung } = neu.werte;
    return sende<{ versionsnummer: string; backupName?: string | null }>(
      "/api/aufgaben",
      { aktion: "erstelle_gvp_fassung", plan_id: ws.plan.plan_id, versionsnummer, bemerkung: bemerkung || null },
      {
        fallback: "GVP-Fassung konnte nicht gespeichert werden.",
        erfolg: (json) =>
          `GVP-Fassung „${json.versionsnummer}“ unveränderlich festgehalten${
            json.backupName ? ` (Sicherung vorab: ${json.backupName})` : ""
          }.`,
        danach: () => {
          neu.setze({ bemerkung: "" });
          return onReload();
        },
      },
    );
  }

  function startEditNachweise(f: AufgabenGvpWorkspaceDaten["fassungen"][number]) {
    if (editFassungId === f.fassung_id) return;
    if (editFassungId && !darfVerwerfen(nachweisOffen)) return;
    const werte = {
      geprueft_am: f.geprueft_am ?? "",
      benehmen_am: f.benehmen_am ?? "",
      genehmigung_am: f.genehmigung_am ?? "",
      aktenzeichen: f.aktenzeichen ?? "",
      bemerkung: f.bemerkung ?? "",
    };
    setNwStart(werte);
    nw.setze(werte);
    setEditFassungId(f.fassung_id);
  }

  async function handleSaveNachweise(e: React.FormEvent) {
    e.preventDefault();
    if (!editFassungId) return;
    const nachweise = Object.fromEntries(Object.entries(nw.werte).map(([name, wert]) => [name, wert || null]));
    await sende(
      "/api/aufgaben",
      { aktion: "aktualisiere_gvp_fassung", fassung_id: editFassungId, ...nachweise },
      {
        fallback: "Nachweisdaten konnten nicht gespeichert werden.",
        erfolg: "Nachweisdaten (Prüfung / Benehmen / Genehmigung) gespeichert.",
        danach: () => {
          setEditFassungId(null);
          return onReload();
        },
      },
    );
  }

  function ausgabeHref(pfad: string, profil: Profil, format?: "csv") {
    const qs = new URLSearchParams({ profil, plan: ws.plan.plan_id, ...(format && { format }) });
    if (selectedFassungId) qs.set("fassung", selectedFassungId);
    if (profil === "kollegium") {
      qs.set("anrechnung", ws.gvp_anrechnung_kollegium && anrKollegiumOverride ? "1" : "0");
    }
    return `${pfad}?${qs.toString()}`;
  }

  return (
    <div className="space-y-6">
      {/* 1. Vorab-Prüfliste (Hinweis, keine Sperre) */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          1. Vorab-Prüfung vor der GVP-Ausgabe ({ws.vorab_pruefung.length} Hinweise – keine Sperre)
        </h2>
        {ws.vorab_pruefung.length === 0 ? (
          <p className="mt-2 text-xs text-emerald-800">
            Keine offenen GVP-Hinweise: Alle Aufgaben haben einen Bereich, Funktionsstellen eine Beschreibung,
            Pflichtfunktionen sind besetzt und kein Anrechnungstopf ist überschritten.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-xs">
            {ws.vorab_pruefung.map((h, i) => (
              <li key={`${h.code}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div>
                  <Marke
                    farbe={h.schwere === "warnung" ? "gelb" : "blau"}
                    mass="mr-2 rounded px-1.5 py-0.5 text-[11px]"
                  >
                    {h.schwere === "warnung" ? "Prüfen" : "Hinweis"}
                  </Marke>
                  <strong className="text-slate-900">{h.titel}</strong>
                  <div className="mt-0.5 break-words text-slate-600">{ersetzeIsoDatenDe(mitKomma(h.detail))}</div>
                </div>
                {h.aufgabe_id && (
                  <Knopf mass="px-2 py-1 text-xs font-medium" onClick={() => onSelectAufgabe(h.aufgabe_id!)}>
                    Zur Aufgabe →
                  </Knopf>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* 2. Drei synchrone GVP-Ausgaben mit Verwechslungsschutz */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              2. Drei GVP-Ausgaben
            </h2>
            <p className="text-xs text-slate-600">
              Alle drei Ausgaben entstehen aus demselben Datenbestand. Jede Seite trägt Ausgabe-Name, Fassung und Stand in der Fußzeile.
            </p>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-xs">
            <label htmlFor="gvp-quelle" className="font-medium text-slate-700">
              Stand für Ausgabe:
            </label>
            <Auswahl
              leer={`Aktueller Arbeitsstand (${ws.plan.halbjahr})`}
              optionen={ws.fassungen.map(
                (f) => [f.fassung_id, `Fassung ${f.versionsnummer} (${formatiereDatumDe(f.stand)})`] as const,
              )}
              id="gvp-quelle"
              value={selectedFassungId}
              onChange={(e) => setSelectedFassungId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {AUSGABEN.map(({ profil, marke, titel, text, farben }) => (
            <div key={profil} className={`flex min-w-0 flex-col justify-between rounded-lg border ${farben.karte} p-4`}>
              <div>
                <span className={`rounded ${farben.marke}`}>{marke}</span>
                <h3 className="mt-2 text-sm font-semibold text-slate-900">{titel}</h3>
                <p className="mt-1 text-xs text-slate-600">{text}</p>
                {profil === "kollegium" &&
                  (ws.gvp_anrechnung_kollegium ? (
                    <label className="mt-3 flex items-center gap-2 text-xs text-slate-800">
                      <input
                        type="checkbox"
                        checked={anrKollegiumOverride}
                        onChange={(e) => setAnrKollegiumOverride(e.target.checked)}
                      />
                      <span>Anrechnungsstunden in dieser Ausgabe anzeigen</span>
                    </label>
                  ) : (
                    <p className="mt-3 rounded border border-blue-200 bg-white/80 px-2 py-1 text-[11px] text-slate-600">
                      Anrechnungsstunden sind durch die Schuleinstellung verbindlich ausgeblendet (Änderung unter{" "}
                      <Link href="/system" className="text-blue-700 underline">
                        System → Schuleinstellungen
                      </Link>
                      ).
                    </p>
                  ))}
              </div>
              <div className="mt-4 flex flex-wrap gap-2 text-xs">
                <Link href={ausgabeHref("/aufgaben/gvp-druck", profil)} className={`rounded ${farben.druck}`}>
                  Druckansicht öffnen
                </Link>
                <a href={ausgabeHref("/api/aufgaben/gvp", profil, "csv")} download className={`rounded border ${farben.csv}`}>
                  CSV
                </a>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Unveränderliche GVP-Fassungen & Änderungsliste */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900">
          3. GVP-Fassungen festhalten, Änderungsliste & Nachweise (BASS 21-02 Nr. 5/7)
        </h2>

        {!readOnly && (
          <form onSubmit={handleFassungErstellen} className="flex flex-wrap items-end gap-3 rounded bg-slate-50 p-3">
            <div className="w-full min-w-0 sm:w-auto">
              <label htmlFor="gvp-ver" className="block text-xs font-medium text-slate-700">
                Versionsnummer
              </label>
              <input
                id="gvp-ver"
                required
                {...neu.feld("versionsnummer")}
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:w-44"
              />
            </div>
            <div className="w-full min-w-0 sm:flex-1 sm:min-w-52">
              <label htmlFor="gvp-bem" className="block text-xs font-medium text-slate-700">
                Bemerkung (optional)
              </label>
              <input
                id="gvp-bem"
                {...neu.feld("bemerkung")}
                placeholder="z. B. Stand vor Lehrerkonferenz / Vorlage Bezirksregierung"
                className="mt-1 w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <Knopf
              art="dunkel"
              mass="px-3 py-1.5 text-xs font-semibold"
              zusatz="disabled:opacity-50"
              type="submit"
              disabled={busy}
            >
              {busy ? "Speichert…" : "Fassung festhalten (mit Sicherung)"}
            </Knopf>
          </form>
        )}

        {ws.fassungen.length === 0 ? (
          <p className="text-xs text-slate-500">
            Für diesen Planstand wurde noch keine unveränderliche GVP-Fassung festgehalten.
          </p>
        ) : (
          <div className="space-y-3">
            {ws.fassungen.map((f) => (
              <div key={f.fassung_id} className="rounded border border-slate-200 p-3 text-xs space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 break-words">
                    <strong className="text-sm text-slate-900">Fassung {f.versionsnummer}</strong>
                    <span className="ml-2 text-slate-500">Stand {formatiereDatumDe(f.stand)}</span>
                    {f.bemerkung && <span className="ml-2 text-slate-600">· {f.bemerkung}</span>}
                  </div>
                  {!readOnly && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Knopf mass="px-2 py-1 text-xs font-medium" onClick={() => startEditNachweise(f)}>
                        Prüfung / Benehmen / Genehmigung pflegen
                      </Knopf>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-3 text-[11px] text-slate-600">
                  <span>
                    Jährl. Prüfung (Nr. 7): <strong>{f.geprueft_am ? formatiereDatumDe(f.geprueft_am) : "offen"}</strong>
                  </span>
                  <span>
                    Benehmen (Nr. 5): <strong>{f.benehmen_am ? formatiereDatumDe(f.benehmen_am) : "offen"}</strong>
                  </span>
                  <span>
                    Genehmigung obere Schulaufsicht:{" "}
                    <strong>{f.genehmigung_am ? formatiereDatumDe(f.genehmigung_am) : "offen"}</strong>
                  </span>
                  {f.aktenzeichen && <span>Az.: <strong>{f.aktenzeichen}</strong></span>}
                </div>

                {!readOnly && editFassungId === f.fassung_id && (
                  <form onSubmit={handleSaveNachweise} className="mt-2 grid gap-2 rounded bg-slate-50 p-3 sm:grid-cols-3">
                    <TextFeld label="Geprüft am" type="date" {...nw.feld("geprueft_am")} {...NACHWEIS_STIL} />
                    <TextFeld label="Benehmen am" type="date" {...nw.feld("benehmen_am")} {...NACHWEIS_STIL} />
                    <TextFeld label="Genehmigt am" type="date" {...nw.feld("genehmigung_am")} {...NACHWEIS_STIL} />
                    <TextFeld label="Aktenzeichen" {...nw.feld("aktenzeichen")} {...NACHWEIS_STIL} />
                    <TextFeld
                      label="Bemerkung"
                      rahmen="block sm:col-span-2"
                      {...nw.feld("bemerkung")}
                      {...NACHWEIS_STIL}
                    />
                    <div className="sm:col-span-3 flex gap-2">
                      <Knopf
                        type="submit"
                        disabled={busy}
                        className="rounded bg-slate-900 px-3 py-1 text-xs font-medium text-white"
                      >
                        Nachweise speichern
                      </Knopf>
                      <Knopf
                        onClick={() => {
                          if (darfVerwerfen(nachweisOffen)) setEditFassungId(null);
                        }}
                        className="rounded border border-slate-300 bg-white px-3 py-1 text-xs"
                      >
                        Abbrechen
                      </Knopf>
                    </div>
                  </form>
                )}

                {f.diff_zur_vorfassung.length > 0 && (
                  <details className="border-t border-slate-100 pt-2">
                    <summary className="cursor-pointer font-medium text-slate-700">
                      Änderungsliste gegenüber Vorfassung ({f.diff_zur_vorfassung.length} Änderungen)
                    </summary>
                    <ul className="mt-2 space-y-1 pl-3">
                      {f.diff_zur_vorfassung.map((d) => (
                        <li key={d.aufgabe_id} className="break-words">
                          <span className="font-semibold">
                            [{d.art === "neu" ? "NEU" : d.art === "entfallen" ? "ENTFALLEN" : "GEÄNDERT"}]{" "}
                            {d.bezeichnung}:
                          </span>{" "}
                          {ersetzeIsoDatenDe(mitKomma(d.details.join(" · ")))}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
