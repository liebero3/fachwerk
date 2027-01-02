"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UntisGpu002Warnung, UntisGpu002WarnungTyp, UntisGpu002Zeile } from "@fachwerk/fach";
import { Fehlermeldung, Tabelle } from "@/components/ui";
import { Knopf, Marke } from "@/components/ui-formular";
import { ersetzeIsoDatenDe } from "@/lib/anzeige";
import { sendeJson } from "@/lib/api-client";
import { rechts, useUv } from "./uv-bausteine";

interface UntisVorschauAntwort {
  planId: string;
  halbjahr: string;
  schuljahr: string;
  dateiname: string;
  zeilenAnzahl: number;
  lerngruppenAnzahl: number;
  ausgelassenUnbesetzt: number;
  ausgelassenPlatzhalter: number;
  warnungen: UntisGpu002Warnung[];
  vorschauZeilen: UntisGpu002Zeile[];
  vorschauCsvZeilen: string[];
}

const WARNUNG_META: Record<
  UntisGpu002WarnungTyp,
  { label: string; farbe: "rot" | "gelb" | "lila" | "blau" | "grau"; prio: number }
> = {
  gebrochene_stunden: { label: "Gebrochene Stunden (gerundet)", farbe: "rot", prio: 1 },
  unbesetzt: { label: "Unbesetzt", farbe: "gelb", prio: 2 },
  platzhalter: { label: "Platzhalter-Lehrkraft", farbe: "lila", prio: 3 },
  kurs_kurzbez_fallback: { label: "Fehlende Kurs-Kurzbezeichnung", farbe: "blau", prio: 4 },
  fach_kuerzel_fallback: { label: "Fehlendes SVWS-Fachkürzel", farbe: "grau", prio: 5 },
};

const WARNUNG_TYPEN = Object.keys(WARNUNG_META) as UntisGpu002WarnungTyp[];

function formatUntisDatumDe(jjjjmmtt: string): string {
  if (!/^\d{8}$/.test(jjjjmmtt)) return jjjjmmtt;
  return `${jjjjmmtt.slice(6, 8)}.${jjjjmmtt.slice(4, 6)}.${jjjjmmtt.slice(0, 4)}`;
}

export function UntisExportKarte() {
  const { ws, varianteId } = useUv();
  const [nurBesetzte, setNurBesetzte] = useState(false);
  const [ohnePlatzhalter, setOhnePlatzhalter] = useState(false);
  const [ladend, setLadend] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [vorschau, setVorschau] = useState<UntisVorschauAntwort | null>(null);
  const [warnungFilter, setWarnungFilter] = useState<UntisGpu002WarnungTyp | "alle">("alle");
  const [alleWarnungenZeigen, setAlleWarnungenZeigen] = useState(false);
  const [alleVorschauZeilenZeigen, setAlleVorschauZeilenZeigen] = useState(false);

  const baueQuery = useCallback(
    (format: "vorschau" | "txt") => {
      const qs = new URLSearchParams({
        planId: ws.plan.plan_id,
        format,
        ohnePlatzhalter: ohnePlatzhalter ? "1" : "0",
        nurBesetzte: nurBesetzte ? "1" : "0",
      });
      if (varianteId) qs.set("variante", varianteId);
      return `/api/uv/untis?${qs.toString()}`;
    },
    [ws.plan.plan_id, varianteId, ohnePlatzhalter, nurBesetzte],
  );

  const abortRef = useRef<AbortController | null>(null);

  const ladeVorschau = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLadend(true);
    setFehler(null);
    const res = await sendeJson<UntisVorschauAntwort>(baueQuery("vorschau"), undefined, {
      method: "GET",
      fallback: "Untis-Vorschau konnte nicht geladen werden.",
      signal: controller.signal,
    });
    if (controller.signal.aborted || abortRef.current !== controller) return;
    abortRef.current = null;
    setLadend(false);
    if (!res.ok) {
      setVorschau(null);
      setFehler(res.error);
      return;
    }
    setVorschau(res.data);
    setAlleWarnungenZeigen(false);
    setAlleVorschauZeilenZeigen(false);
  }, [baueQuery]);

  // Auch bei ws-Wechsel (z. B. nach Strg+Z / Rückgängig in Schritt 6) neu laden
  useEffect(() => {
    void ladeVorschau();
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [ladeVorschau, ws]);

  const { warnungenNachTyp, aktiverWarnungFilter, sortierteWarnungen } = useMemo(() => {
    const zaehler: Partial<Record<UntisGpu002WarnungTyp, number>> = {};
    if (!vorschau) {
      return {
        warnungenNachTyp: zaehler,
        aktiverWarnungFilter: warnungFilter,
        sortierteWarnungen: [] as UntisGpu002Warnung[],
      };
    }
    for (const w of vorschau.warnungen) {
      zaehler[w.typ] = (zaehler[w.typ] ?? 0) + 1;
    }
    const aktiv: UntisGpu002WarnungTyp | "alle" =
      warnungFilter !== "alle" && (zaehler[warnungFilter] ?? 0) === 0 ? "alle" : warnungFilter;
    const gefiltert =
      aktiv === "alle" ? vorschau.warnungen : vorschau.warnungen.filter((w) => w.typ === aktiv);
    const sortiert = [...gefiltert].sort(
      (a, b) =>
        WARNUNG_META[a.typ].prio - WARNUNG_META[b.typ].prio ||
        a.bezeichnung.localeCompare(b.bezeichnung, "de", { numeric: true }),
    );
    return { warnungenNachTyp: zaehler, aktiverWarnungFilter: aktiv, sortierteWarnungen: sortiert };
  }, [vorschau, warnungFilter]);

  const sichtbareWarnungen = alleWarnungenZeigen ? sortierteWarnungen : sortierteWarnungen.slice(0, 15);
  const sichtbareZeilen = vorschau
    ? alleVorschauZeilenZeigen
      ? vorschau.vorschauZeilen
      : vorschau.vorschauZeilen.slice(0, 15)
    : [];

  return (
    <section
      aria-labelledby="untis-weg2-titel"
      className="rounded-lg border border-slate-200 bg-white p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="untis-weg2-titel" className="text-sm font-semibold text-slate-900">
            5. Weg 2: Untis GPU002.txt (nur Stundenplanung)
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            46-Spalten-Textdatei nach <span className="font-mono">UntisGPU002</span> (Semikolon-getrennt, ohne
            Kopfzeile, Datumsformat <span className="font-mono">JJJJMMTT</span>) für die direkte Übergabe an Untis.
            Enthält ausschließlich Unterrichtsdaten der Klasse 1.
          </p>
        </div>
        <Marke farbe="gelb" mass="rounded px-2 py-0.5 text-[11px]">
          Nur Stundenplanung
        </Marke>
      </div>

      <div
        role="note"
        aria-label="Abgrenzung zu Weg 1"
        className="rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
      >
        <strong>Wichtiger Hinweis:</strong> Nur für die Übergabe an Untis zur Stundenplanung. Ein anschließender
        GPU001-Import aus Untis legt im SVWS nur einen inaktiven Stundenplan an und ersetzt nicht Weg 1
        (Übergabeliste) für die SVWS-Verwaltungsdaten.
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
        <fieldset className="flex flex-wrap items-center gap-4">
          <legend className="sr-only">Filter für den Untis-Export GPU002.txt</legend>
          <label htmlFor="untis-nur-besetzte" className="inline-flex items-center gap-2 font-medium text-slate-800">
            <input
              id="untis-nur-besetzte"
              type="checkbox"
              checked={nurBesetzte}
              onChange={(e) => setNurBesetzte(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-slate-900"
            />
            Unbesetzte auslassen
          </label>
          <label htmlFor="untis-ohne-platzhalter" className="inline-flex items-center gap-2 font-medium text-slate-800">
            <input
              id="untis-ohne-platzhalter"
              type="checkbox"
              checked={ohnePlatzhalter}
              onChange={(e) => setOhnePlatzhalter(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-slate-900"
            />
            Platzhalter auslassen
          </label>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <Knopf
            disabled={ladend}
            onClick={() => void ladeVorschau()}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            {ladend ? "Vorschau wird geladen …" : "Vorschau aktualisieren"}
          </Knopf>
          <a
            href={baueQuery("txt")}
            download={vorschau?.dateiname ?? "GPU002.txt"}
            className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
          >
            GPU002.txt herunterladen
          </a>
        </div>
      </div>

      <Fehlermeldung text={fehler} />

      <div aria-live="polite" className="space-y-4">
        {vorschau && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1">
                <strong>{vorschau.zeilenAnzahl}</strong> GPU002-Zeilen
              </span>
              <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1">
                <strong>{vorschau.lerngruppenAnzahl}</strong> Lerngruppen
              </span>
              <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1">
                <strong>{vorschau.warnungen.length}</strong> Warnungen / Hinweise
              </span>
              <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px]">
                {vorschau.dateiname}
              </span>
              {vorschau.ausgelassenUnbesetzt > 0 && (
                <span className="text-slate-600">
                  ({vorschau.ausgelassenUnbesetzt} unbesetzte Abschnitte ausgelassen)
                </span>
              )}
              {vorschau.ausgelassenPlatzhalter > 0 && (
                <span className="text-slate-600">
                  ({vorschau.ausgelassenPlatzhalter} Platzhalter-Zeilen ausgelassen)
                </span>
              )}
            </div>

            {vorschau.warnungen.length > 0 && (
              <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-slate-900">
                    Hinweise und Warnungen vor der Übergabe an Untis ({vorschau.warnungen.length})
                  </div>
                  <div role="group" aria-label="Warnungen nach Art filtern" className="flex flex-wrap gap-1.5">
                    <Knopf
                      aria-pressed={aktiverWarnungFilter === "alle"}
                      onClick={() => {
                        setWarnungFilter("alle");
                        setAlleWarnungenZeigen(false);
                      }}
                      className={`rounded px-2 py-0.5 font-medium ${
                        aktiverWarnungFilter === "alle"
                          ? "bg-slate-900 text-white"
                          : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      Alle ({vorschau.warnungen.length})
                    </Knopf>
                    {WARNUNG_TYPEN.filter((t) => (warnungenNachTyp[t] ?? 0) > 0).map((typ) => (
                      <Knopf
                        key={typ}
                        aria-pressed={aktiverWarnungFilter === typ}
                        onClick={() => {
                          setWarnungFilter(typ);
                          setAlleWarnungenZeigen(false);
                        }}
                        className={`rounded px-2 py-0.5 font-medium ${
                          aktiverWarnungFilter === typ
                            ? "bg-slate-900 text-white"
                            : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {WARNUNG_META[typ].label} ({warnungenNachTyp[typ]})
                      </Knopf>
                    ))}
                  </div>
                </div>

                {sortierteWarnungen.length > 0 && (
                  <ul className="divide-y divide-slate-200 rounded border border-slate-200 bg-white">
                    {sichtbareWarnungen.map((w, idx) => (
                      <li
                        key={`${w.typ}-${w.lerngruppe_id}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5"
                      >
                        <div>
                          <strong className="text-slate-900">{w.bezeichnung}</strong>:{" "}
                          <span className="text-slate-700">{ersetzeIsoDatenDe(w.hinweis)}</span>
                        </div>
                        <Marke farbe={WARNUNG_META[w.typ].farbe} mass="rounded px-1.5 py-0.5 text-[10px]">
                          {WARNUNG_META[w.typ].label}
                        </Marke>
                      </li>
                    ))}
                  </ul>
                )}

                {sortierteWarnungen.length > 15 && (
                  <Knopf
                    onClick={() => setAlleWarnungenZeigen((v) => !v)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {alleWarnungenZeigen
                      ? "Weniger Warnungen anzeigen"
                      : `Alle ${sortierteWarnungen.length} Warnungen anzeigen`}
                  </Knopf>
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <h3 className="font-semibold text-slate-900">
                  Vorschau der erzeugten Zeilen
                  {vorschau.zeilenAnzahl > sichtbareZeilen.length
                    ? ` (${sichtbareZeilen.length} von ${vorschau.zeilenAnzahl})`
                    : ` (${vorschau.zeilenAnzahl})`}
                </h3>
                {vorschau.vorschauZeilen.length > 15 && (
                  <Knopf
                    onClick={() => setAlleVorschauZeilenZeigen((v) => !v)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {alleVorschauZeilenZeigen
                      ? "Auf 15 Zeilen kürzen"
                      : `Bis zu ${vorschau.vorschauZeilen.length} Zeilen zeigen`}
                  </Knopf>
                )}
              </div>

              {sichtbareZeilen.length === 0 ? (
                <p className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  Mit den aktuellen Filtern ergeben sich keine exportierbaren Unterrichtszeilen.
                </p>
              ) : (
                <div className="overflow-x-auto rounded border border-slate-200">
                  <Tabelle
                    zelle="px-2.5 py-1.5"
                    kopf={[
                      ...rechts("ID"),
                      "Klasse / Jg.",
                      "Fach / Kurs",
                      "Lehrkraft",
                      ...rechts("Std. (Unt/Kl/LK)", "Schüler"),
                      "Zeitraum",
                      "Text / Schiene",
                    ]}
                  >
                    {sichtbareZeilen.map((z, idx) => (
                      <tr key={`${z.idUnterricht}-${z.lerngruppe_id}-${idx}`}>
                        <td className="px-2.5 py-1.5 text-right font-mono text-slate-600">{z.idUnterricht}</td>
                        <td className="px-2.5 py-1.5 font-mono font-medium text-slate-900">{z.klasseKuerzel}</td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-900">{z.fachKuerzel}</td>
                        <td className="px-2.5 py-1.5 font-mono">
                          {z.lehrerKuerzel ? (
                            <span className="text-slate-900">
                              {z.lehrerKuerzel}
                              {z.doppelbesetzung && (
                                <Marke
                                  farbe="blau"
                                  mass="ml-1.5 rounded px-1 py-0.5 text-[10px] font-sans"
                                  gewicht="font-medium"
                                >
                                  Doppel
                                </Marke>
                              )}
                            </span>
                          ) : (
                            <span className="text-amber-800 italic">unbesetzt</span>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono text-slate-800">
                          {z.wochenstunden} / {z.wochenstundenKlasse} / {z.wochenstundenLehrer}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono text-slate-600">
                          {z.studentenZahl ?? "–"}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-slate-700">
                          {formatUntisDatumDe(z.datumVon)}–{formatUntisDatumDe(z.datumBis)}
                        </td>
                        <td className="px-2.5 py-1.5 text-slate-700">
                          {z.text}
                          {z.beschreibung ? ` · ${z.beschreibung}` : ""}
                        </td>
                      </tr>
                    ))}
                  </Tabelle>
                </div>
              )}

              {vorschau.vorschauCsvZeilen.length > 0 && (
                <details className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <summary className="cursor-pointer font-medium text-slate-700">
                    Rohformat-Vorschau GPU002.txt (erste {vorschau.vorschauCsvZeilen.length} Zeilen, 46 Spalten)
                  </summary>
                  <pre className="mt-2 overflow-x-auto rounded border border-slate-200 bg-white p-2.5 font-mono text-[11px] leading-relaxed text-slate-800">
                    {vorschau.vorschauCsvZeilen.join("\n")}
                  </pre>
                </details>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
