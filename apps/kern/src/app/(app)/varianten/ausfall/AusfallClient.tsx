"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type {
  AusfallErgebnis,
  AusfallFolgen,
  AusfallLerngruppe,
  AusfallMoeglichkeit,
  AusfallSortierung,
  AusfallWechselEingabe,
} from "@fachwerk/fach";
import { mitKomma } from "@/lib/anzeige";
import { datum, Umbesetzungsliste } from "./Umbesetzungsliste";

const istFormalQualifiziert = (rang: string) => rang === "Lehrbefähigung" || rang === "Unterrichtserlaubnis";

const SORTIERUNGEN: Array<{ wert: AusfallSortierung; text: string; dann: string }> = [
  { wert: "offen", text: "Wenigste offene Stunden", dann: "fachfremd, zusätzliche Wechsel, Saldo-Abweichung" },
  { wert: "wechsel", text: "Wenigste zusätzliche Wechsel", dann: "offene Stunden, fachfremd, Saldo-Abweichung" },
  { wert: "saldo", text: "Kleinste Saldo-Abweichung", dann: "offene Stunden, fachfremd, zusätzliche Wechsel" },
];

const auswahlVon = (m: AusfallMoeglichkeit): AusfallWechselEingabe[] =>
  m.wechsel.map((w) => ({ lerngruppe_id: w.lerngruppe_id, person_id: w.nach_person_id }));

/** Saldo je Zeitabschnitt, gleiche Nachbarwerte zusammengefasst. */
function saldoText(vorher: number[], nachher: number[]): string {
  const teile = vorher.map((v, i) => `${formatHours(v, true)} → ${formatHours(nachher[i]!, true)}`);
  return teile.filter((t, i) => t !== teile[i - 1]).join(" / ");
}

function suchStatusHinweis(ergebnis: AusfallErgebnis): { warnung: boolean; text: string } {
  const { schritte, vollstaendig_bis: vollBis, max_zusatzwechsel: maxZusatz, abgebrochen } = ergebnis.suche;
  if (!abgebrochen) {
    return {
      warnung: false,
      text: `Vollständig gesucht (bis ${maxZusatz} zusätzliche Wechsel): Weniger offene Stunden sind mit diesen Angaben nicht möglich.`,
    };
  }
  const schritteText = `Die Suche wurde nach ${schritte.toLocaleString("de-DE")} Rechenschritten beendet.`;
  const beste = ergebnis.moeglichkeiten[0] ?? null;
  const vollAbgedeckt = beste !== null && beste.offen_ch === 0;
  const minFremd = beste?.fachfremd_ch ?? 0;
  const minZusatz = beste?.zusatzwechsel ?? 0;
  const bisWechsel = (n: number) =>
    n === 0
      ? "ohne zusätzliche Wechsel"
      : `bis zu ${n} ${n === 1 ? "zusätzlichem Wechsel" : "zusätzlichen Wechseln"}`;

  if (vollBis >= maxZusatz) {
    const befund = vollAbgedeckt
      ? `Alle eingerechneten Lerngruppen sind abgedeckt${
          minZusatz === 1
            ? " (ohne zusätzlichen Wechsel ist das nicht möglich)"
            : minZusatz > 1
              ? ` (weniger als ${minZusatz} zusätzliche Wechsel reichen dafür nicht)`
              : ""
        }`
      : "Weniger offene Stunden sind mit diesen Angaben nicht möglich";
    return {
      warnung: false,
      text: `${schritteText} ${befund}; es kann höchstens noch Alternativen mit günstigerer Saldoverteilung geben, die hier fehlen.`,
    };
  }

  if (vollAbgedeckt) {
    const gruende: string[] = [];
    if (minFremd > 0) gruende.push("weniger fachfremden Stunden");
    if (vollBis < minZusatz) gruende.push("weniger zusätzlichen Wechseln");
    gruende.push("günstigerer Saldoverteilung");
    const liste =
      gruende.length === 1
        ? gruende[0]!
        : `${gruende.slice(0, -1).join(", ")} oder ${gruende[gruende.length - 1]!}`;
    const bereich =
      vollBis >= 0 ? `${bisWechsel(vollBis)} wurde vollständig gesucht, darüber kann es` : "es kann";
    return {
      warnung: true,
      text: `${schritteText} Alle eingerechneten Lerngruppen sind abgedeckt; ${bereich} noch Möglichkeiten mit ${liste} geben, die hier fehlen.`,
    };
  }

  const bereich =
    vollBis >= 0
      ? `${vollBis === 0 ? "Ohne zusätzliche Wechsel" : `Bis zu ${vollBis} ${vollBis === 1 ? "zusätzlichem Wechsel" : "zusätzlichen Wechseln"}`} ist die geringste Zahl offener Stunden sicher gefunden; darüber kann es`
      : "Es kann";
  return {
    warnung: true,
    text: `${schritteText} ${bereich} Möglichkeiten mit weniger offenen Stunden geben, die hier fehlen.`,
  };
}

function WechselListe({ m, lerngruppen }: { m: AusfallMoeglichkeit; lerngruppen: AusfallLerngruppe[] }) {
  return (
    <ul className="space-y-0.5">
      {m.wechsel.map((w) => (
        <li key={w.lerngruppe_id} style={{ paddingLeft: `${(w.stufe - 1) * 1.25}rem` }}>
          {w.stufe > 1 && <span className="text-slate-500">↳ dafür </span>}
          <span className="font-medium text-slate-900">
            {w.fach_kuerzel} {w.klasse}
          </span>{" "}
          <span className="text-slate-500">({formatHours(w.stunden_ch)} Std.)</span>{" "}
          <span className="font-mono">
            {w.von_kuerzel} → <strong>{w.nach_kuerzel}</strong>
          </span>
          {w.rang !== "Lehrbefähigung" && (
            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-950">
              {w.rang}
            </span>
          )}
        </li>
      ))}
      {m.offene_lerngruppen.map((id) => {
        const lg = lerngruppen.find((l) => l.lerngruppe_id === id);
        return (
          <li key={id} className="text-red-900">
            {lg?.fach_kuerzel} {lg?.klasse} ({formatHours(lg?.stunden_ch ?? 0)} Std.) <strong>bleibt offen</strong>
          </li>
        );
      })}
    </ul>
  );
}

export function AusfallClient({
  planId,
  halbjahre,
  planungsLink,
  personen,
  start,
}: {
  planId: string;
  halbjahre: Array<{ halbjahr: string; ab: string; bis: string }>;
  planungsLink: { href: string; halbjahr: string } | null;
  personen: Array<{ person_id: string; kuerzel: string; name: string }>;
  start: { person: string; ab: string; bis: string };
}) {
  const router = useRouter();
  const [person, setPerson] = useState(start.person);
  const [ab, setAb] = useState(start.ab);
  const [bis, setBis] = useState(start.bis);
  const [abgewaehlt, setAbgewaehlt] = useState<string[]>([]);
  const [ausgenommen, setAusgenommen] = useState<string[]>([]);
  const [vorgaben, setVorgaben] = useState<AusfallWechselEingabe[]>([]);
  const [obergrenze, setObergrenze] = useState<"toleranz" | "blocker">("toleranz");
  const [fachfremd, setFachfremd] = useState(false);
  const [sortierung, setSortierung] = useState<AusfallSortierung>("offen");
  const [offeneZeile, setOffeneZeile] = useState<string | null>(null);

  const [ergebnis, setErgebnis] = useState<AusfallErgebnis | null>(null);
  const [folgen, setFolgen] = useState<AusfallFolgen | null>(null);
  const [name, setName] = useState("");
  const [rechnet, setRechnet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const folgenRef = useRef<HTMLHeadingElement>(null);

  const grundlage = useMemo(
    () => ({
      plan_id: planId,
      person_id: person,
      gilt_ab: ab,
      gilt_bis: bis,
      abgewaehlt,
      ausgenommen,
      obergrenze,
      fachfremd,
    }),
    [planId, person, ab, bis, abgewaehlt, ausgenommen, obergrenze, fachfremd],
  );

  // Trifft die Antwort erst nach einer geänderten Angabe (inkl. Vorgaben) ein, wird sie verworfen.
  const anfrageStand = useMemo(() => ({ grundlage, vorgaben }), [grundlage, vorgaben]);
  const anfrageStandRef = useRef(anfrageStand);
  anfrageStandRef.current = anfrageStand;
  const folgenCtrlRef = useRef<AbortController | null>(null);

  useEffect(() => () => folgenCtrlRef.current?.abort(), []);

  async function sende<T>(body: object, signal?: AbortSignal): Promise<T> {
    const res = await fetch("/api/ausfall", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(data.error || "Anfrage fehlgeschlagen.");
    return data;
  }

  // Jede Änderung an den Angaben rechnet neu; eine frühere Auswahl gilt dann nicht mehr.
  useEffect(() => {
    folgenCtrlRef.current?.abort();
    folgenCtrlRef.current = null;
    setBusy(false);
    setFolgen(null);
    setFehler(null);
    if (!person || !ab || !bis) {
      setErgebnis(null);
      setRechnet(false);
      return;
    }
    const qs = new URLSearchParams({ plan: planId, person, ab, bis });
    window.history.replaceState(null, "", `/varianten/ausfall?${qs.toString()}`);
    const ctrl = new AbortController();
    setRechnet(true);
    sende<{ ergebnis: AusfallErgebnis }>({ aktion: "berechnen", ...grundlage, vorgaben }, ctrl.signal)
      .then((d) => {
        setErgebnis(d.ergebnis);
        setRechnet(false);
      })
      .catch((e: unknown) => {
        if (ctrl.signal.aborted) return;
        setErgebnis(null);
        setRechnet(false);
        setFehler(e instanceof Error ? e.message : "Netzwerkfehler.");
      });
    return () => ctrl.abort();
  }, [planId, person, ab, bis, grundlage, vorgaben]);

  // Erst nach dem Zeichnen gibt es die Überschrift, zu der gesprungen wird.
  useEffect(() => {
    if (!folgen) return;
    folgenRef.current?.scrollIntoView({ block: "start" });
    folgenRef.current?.focus({ preventScroll: true });
  }, [folgen]);

  function waehlePerson(id: string) {
    setPerson(id);
    setAbgewaehlt([]);
    setAusgenommen([]);
    setVorgaben([]);
    setOffeneZeile(null);
  }

  async function zeigeFolgen(m: AusfallMoeglichkeit) {
    folgenCtrlRef.current?.abort();
    const ctrl = new AbortController();
    folgenCtrlRef.current = ctrl;
    const stand = anfrageStand;
    setBusy(true);
    setFehler(null);
    try {
      const d = await sende<{ folgen: AusfallFolgen }>(
        { aktion: "folgen", ...grundlage, auswahl: auswahlVon(m) },
        ctrl.signal,
      );
      if (ctrl.signal.aborted || anfrageStandRef.current !== stand) return;
      setFolgen(d.folgen);
      setName(`Ausfall ${ergebnis!.person.kuerzel} ${datum(ab)}–${datum(bis)}`);
    } catch (e) {
      if (ctrl.signal.aborted || anfrageStandRef.current !== stand) return;
      setFehler(e instanceof Error ? e.message : "Netzwerkfehler.");
    } finally {
      if (folgenCtrlRef.current === ctrl) {
        folgenCtrlRef.current = null;
        setBusy(false);
      }
    }
  }

  async function legeVarianteAn(e: React.FormEvent) {
    e.preventDefault();
    if (!folgen || !ergebnis) return;
    setBusy(true);
    setFehler(null);
    try {
      const d = await sende<{ variante_plan_id: string }>({
        aktion: "variante_anlegen",
        ...grundlage,
        auswahl: auswahlVon(folgen.moeglichkeit),
        bezeichnung: name,
        plan_version: ergebnis.plan_version,
      });
      router.push(
        `/varianten?plan=${encodeURIComponent(planId)}&variante=${encodeURIComponent(d.variante_plan_id)}`,
      );
      router.refresh();
    } catch (err) {
      setFehler(err instanceof Error ? err.message : "Netzwerkfehler.");
      setBusy(false);
    }
  }

  function schalteFachfremd(an: boolean) {
    setFachfremd(an);
    // Festgelegte nicht-formal-qualifizierte Übernahmen (direkt oder über Ketten) gelten nur mit „Fachfremd zulassen“.
    const formalQualifiziert = (v: AusfallWechselEingabe) => {
      const lg = ergebnis?.lerngruppen.find((l) => l.lerngruppe_id === v.lerngruppe_id);
      if (!lg) return false;
      return (
        lg.direkt.some((k) => k.person_id === v.person_id && istFormalQualifiziert(k.rang)) ||
        lg.ketten.some((m) => {
          const w = m.wechsel.find((x) => x.lerngruppe_id === v.lerngruppe_id) ?? m.wechsel[0];
          return w?.nach_person_id === v.person_id && istFormalQualifiziert(w.rang);
        }) ||
        lg.ausgeschlossen.some((a) => a.person_id === v.person_id)
      );
    };
    if (!an && ergebnis) setVorgaben((alt) => alt.filter(formalQualifiziert));
  }

  const kuerzelVon = (id: string) => personen.find((p) => p.person_id === id)?.kuerzel ?? id;
  const sortiert = ergebnis
    ? ergebnis.reihenfolge[sortierung].map((k) => ergebnis.moeglichkeiten.find((m) => m.schluessel === k)!)
    : [];
  const suchStatus = ergebnis ? suchStatusHinweis(ergebnis) : null;
  const zeitraeume = [
    ...halbjahre.map((h) => ({ text: h.halbjahr, ab: h.ab, bis: h.bis })),
    ...(halbjahre.length > 1
      ? [{ text: "Ganzes Schuljahr", ab: halbjahre[0]!.ab, bis: halbjahre[halbjahre.length - 1]!.bis }]
      : []),
  ];
  const karte = "rounded-lg border border-slate-200 bg-white p-4";
  const th = "px-2 py-1.5 font-semibold";
  const saldoFarbe = (ch: number) =>
    ergebnis && ch > ergebnis.toleranz_ch ? "text-amber-900" : "text-slate-900";

  const druckknopf = (hauptknopf: boolean) => (
    <button
      type="button"
      onClick={() => window.print()}
      disabled={rechnet}
      className={`rounded px-3.5 py-1.5 font-semibold disabled:opacity-50 ${
        hauptknopf
          ? "bg-slate-900 text-white hover:bg-slate-800"
          : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
      }`}
    >
      Umbesetzungsliste drucken
    </button>
  );

  return (
    <>
      {ergebnis && folgen && <Umbesetzungsliste ergebnis={ergebnis} folgen={folgen} />}
      <div className={`space-y-4 text-xs ${folgen ? "no-print" : ""}`}>
        {/* 1. Person und Zeitraum */}
        <div className={`${karte} space-y-3 no-print`}>
          <h2 className="text-sm font-semibold text-slate-900">1. Wer fällt wann aus?</h2>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Lehrkraft</span>
              <select
                value={person}
                onChange={(e) => waehlePerson(e.target.value)}
                className="w-64 rounded border border-slate-300 bg-white px-2 py-1.5"
              >
                <option value="">– bitte wählen –</option>
                {personen.map((p) => (
                  <option key={p.person_id} value={p.person_id}>
                    {p.kuerzel} – {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Erster Tag</span>
              <input
                type="date"
                value={ab}
                min={halbjahre[0]!.ab}
                max={halbjahre[halbjahre.length - 1]!.bis}
                onChange={(e) => setAb(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
              />
            </label>
            <label className="space-y-1">
              <span className="block font-medium text-slate-700">Letzter Tag</span>
              <input
                type="date"
                value={bis}
                min={halbjahre[0]!.ab}
                max={halbjahre[halbjahre.length - 1]!.bis}
                onChange={(e) => setBis(e.target.value)}
                className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
              />
            </label>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Zeitraum übernehmen">
              {zeitraeume.map((z) => (
                <button
                  key={z.text}
                  type="button"
                  aria-pressed={ab === z.ab && bis === z.bis}
                  onClick={() => {
                    setAb(z.ab);
                    setBis(z.bis);
                  }}
                  className={`rounded border px-2.5 py-1.5 font-medium ${
                    ab === z.ab && bis === z.bis
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {z.text}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div aria-live="polite">
          {rechnet && <p className="text-slate-600">Rechnet …</p>}
          {fehler && (
            <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-red-900">
              {fehler}
            </p>
          )}
        </div>

        {ergebnis && (
          <div className={`space-y-4 ${rechnet ? "opacity-60" : ""}`}>
            {/* 2. Betroffene Lerngruppen */}
            <div className={`${karte} space-y-3`}>
              <h2 className="text-sm font-semibold text-slate-900">
                2. Betroffene Lerngruppen von {ergebnis.person.kuerzel} ({ergebnis.lerngruppen.length},{" "}
                {formatHours(ergebnis.betroffen_ch)} Std. je Woche eingerechnet)
              </h2>
              {ergebnis.lerngruppen.length === 0 ? (
                <p className="text-slate-600">Im Zeitraum ist kein Unterricht eingetragen.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-200 text-left">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className={th}>Einrechnen</th>
                        <th className={th}>Fach</th>
                        <th className={th}>Klasse / Kurs</th>
                        <th className={`${th} text-right`}>Std.</th>
                        <th className={th}>Einzeln möglich</th>
                        <th className={th}>Hinweis</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ergebnis.lerngruppen.map((lg) => {
                        const auf = offeneZeile === lg.lerngruppe_id;
                        const abweichend = lg.gilt_ab !== ergebnis.gilt_ab || lg.gilt_bis !== ergebnis.gilt_bis;
                        return (
                          <Fragment key={lg.lerngruppe_id}>
                            <tr className={lg.einbezogen ? "" : "text-slate-400"}>
                              <td className="px-2 py-1.5">
                                <input
                                  type="checkbox"
                                  checked={lg.gesperrt_grund === null && !abgewaehlt.includes(lg.lerngruppe_id)}
                                  disabled={lg.gesperrt_grund !== null}
                                  aria-label={`${lg.fach_kuerzel} ${lg.klasse} einrechnen`}
                                  onChange={(e) => {
                                    const ein = e.target.checked;
                                    setAbgewaehlt((v) =>
                                      ein
                                        ? v.filter((x) => x !== lg.lerngruppe_id)
                                        : [...v, lg.lerngruppe_id],
                                    );
                                    if (!ein) {
                                      setVorgaben((vg) => vg.filter((x) => x.lerngruppe_id !== lg.lerngruppe_id));
                                    }
                                  }}
                                />
                              </td>
                              <td className="px-2 py-1.5 font-mono" title={lg.fach_bezeichnung}>
                                {lg.fach_kuerzel}
                              </td>
                              <td className="px-2 py-1.5 font-medium">
                                {lg.klasse}
                                {lg.klasse !== lg.bezeichnung && !lg.klasse.endsWith(lg.bezeichnung) && (
                                  <span className="ml-1 text-slate-500">({lg.bezeichnung})</span>
                                )}
                              </td>
                              <td className="px-2 py-1.5 text-right font-mono">{formatHours(lg.stunden_ch)}</td>
                              <td className="px-2 py-1.5">
                                <button
                                  type="button"
                                  aria-expanded={auf}
                                  onClick={() => setOffeneZeile(auf ? null : lg.lerngruppe_id)}
                                  className="font-medium text-blue-800 underline-offset-2 hover:underline"
                                >
                                  {auf ? "▾" : "▸"} {lg.direkt.length} direkt, {lg.ketten_vollstaendig ? "" : "mind. "}
                                  {lg.ketten.length} mit Folgetausch
                                </button>
                              </td>
                              <td className="px-2 py-1.5 text-slate-600">
                                {[
                                  lg.gesperrt_grund,
                                  lg.vorbelegt ? "📌 von der Schulleitung vorbelegt" : null,
                                  lg.vorschlag_kuerzel ? `Vorschlag der Fachschaft: ${lg.vorschlag_kuerzel}` : null,
                                  abweichend ? `nur ${datum(lg.gilt_ab)}–${datum(lg.gilt_bis)}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                                {lg.einbezogen && lg.vorgabe_person_id && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      setVorgaben((v) => v.filter((x) => x.lerngruppe_id !== lg.lerngruppe_id))
                                    }
                                    className="ml-1 rounded border border-purple-300 bg-purple-50 px-1.5 py-0.5 font-medium text-purple-950 disabled:opacity-50"
                                  >
                                    fest: {kuerzelVon(lg.vorgabe_person_id)} ×
                                  </button>
                                )}
                              </td>
                            </tr>
                            {auf && (
                              <tr>
                                <td colSpan={6} className="bg-slate-50 px-3 py-3">
                                  <EinzelMoeglichkeiten
                                    lg={lg}
                                    busy={busy}
                                    onVorgabe={(personId) =>
                                      setVorgaben((v) => [
                                        ...v.filter((x) => x.lerngruppe_id !== lg.lerngruppe_id),
                                        { lerngruppe_id: lg.lerngruppe_id, person_id: personId },
                                      ])
                                    }
                                  />
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {abgewaehlt.length > 0 && (
                <p className="text-slate-600">Nicht eingerechnete Lerngruppen bleiben im Plan bei {ergebnis.person.kuerzel}.</p>
              )}
              {ergebnis.hinweise.map((h) => (
                <p key={h} className="rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-amber-950">
                  {h}
                </p>
              ))}
              {ergebnis.aufgaben.length > 0 && (
                <div>
                  <h3 className="font-semibold text-slate-700">Weitere Aufgaben (hier nicht umverteilt)</h3>
                  <ul className="mt-1 space-y-0.5">
                    {ergebnis.aufgaben.map((a) => (
                      <li key={`${a.bezeichnung}|${a.detail}|${a.rolle}`}>
                        {a.bezeichnung}
                        {a.detail ? ` – ${a.detail}` : ""} ({a.rolle}
                        {a.anrechnung_ch > 0 ? `, ${formatHours(a.anrechnung_ch)} Std. Anrechnung` : ""}):{" "}
                        {a.weitere_traeger.length > 0 ? (
                          <span className="text-slate-600">auch {a.weitere_traeger.join(", ")}</span>
                        ) : (
                          <strong className="text-red-900">keine Vertretung eingetragen</strong>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* 3. Möglichkeiten für alle Lerngruppen zusammen */}
            {ergebnis.lerngruppen.length > 0 && (
              <div className={`${karte} space-y-3`}>
                <h2 className="text-sm font-semibold text-slate-900">
                  3. Möglichkeiten für alle Lerngruppen zusammen ({sortiert.length})
                </h2>
                <div className="flex flex-wrap items-end gap-x-4 gap-y-2 no-print">
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Sortieren nach</span>
                    <select
                      value={sortierung}
                      onChange={(e) => setSortierung(e.target.value as AusfallSortierung)}
                      className="rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      {SORTIERUNGEN.map((s) => (
                        <option key={s.wert} value={s.wert}>
                          {s.text}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Höchstens über dem Soll</span>
                    <select
                      value={obergrenze}
                      onChange={(e) => setObergrenze(e.target.value as "toleranz" | "blocker")}
                      className="rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="toleranz">bis zur Toleranz</option>
                      <option value="blocker">bis zur harten Grenze</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Person ausnehmen</span>
                    <select
                      value=""
                      onChange={(e) => e.target.value && setAusgenommen((v) => [...v, e.target.value])}
                      className="rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="">– wählen –</option>
                      {personen
                        .filter((p) => p.person_id !== person && !ausgenommen.includes(p.person_id))
                        .map((p) => (
                          <option key={p.person_id} value={p.person_id}>
                            {p.kuerzel} – {p.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5 py-1.5">
                    <input type="checkbox" checked={fachfremd} onChange={(e) => schalteFachfremd(e.target.checked)} />
                    Fachfremd zulassen
                  </label>
                  {ausgenommen.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setAusgenommen((v) => v.filter((x) => x !== id))}
                      className="rounded border border-slate-300 bg-slate-50 px-2 py-1.5"
                      aria-label={`${kuerzelVon(id)} wieder einbeziehen`}
                    >
                      ohne {kuerzelVon(id)} ×
                    </button>
                  ))}
                </div>
                <p className="text-slate-600">
                  Bei Gleichstand: {SORTIERUNGEN.find((s) => s.wert === sortierung)!.dann}, dann Kürzel. Die Reihenfolge ist
                  keine Empfehlung.
                </p>

                {sortiert.length === 0 ? (
                  <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-amber-950">
                    {vorgaben.length > 0
                      ? "Mit den festgelegten Übernahmen gibt es keine Möglichkeit innerhalb der Grenzen."
                      : "Mit diesen Angaben kann niemand qualifiziert übernehmen, ohne über die Grenze zu kommen."}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="min-w-full divide-y divide-slate-200 text-left">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className={`${th} text-right`}>Offen</th>
                          <th className={`${th} text-right`}>Zusätzliche Wechsel</th>
                          <th className={`${th} text-right`}>Fachfremd</th>
                          <th className={`${th} text-right`}>Saldo-Abweichung</th>
                          <th className={th}>Wer übernimmt was</th>
                          <th className={th}>Saldo der Beteiligten</th>
                          <th className={`${th} no-print`} />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {sortiert.map((m) => {
                          const aktiv = folgen?.moeglichkeit.schluessel === m.schluessel;
                          return (
                            <tr key={m.schluessel} className={`align-top ${aktiv ? "bg-purple-50" : ""}`}>
                              <td className={`px-2 py-2 text-right font-mono ${m.offen_ch > 0 ? "text-red-900" : ""}`}>
                                {formatHours(m.offen_ch)}
                              </td>
                              <td className="px-2 py-2 text-right font-mono">{m.zusatzwechsel}</td>
                              <td className="px-2 py-2 text-right font-mono">{formatHours(m.fachfremd_ch)}</td>
                              <td className="px-2 py-2 text-right font-mono">
                                {formatHours(m.saldo_abweichung_ch, true)}
                              </td>
                              <td className="px-2 py-2">
                                <WechselListe m={m} lerngruppen={ergebnis.lerngruppen} />
                              </td>
                              <td className="px-2 py-2 font-mono">
                                {m.beteiligte.map((b) => (
                                  <div key={b.person_id} className="whitespace-nowrap">
                                    {b.kuerzel} {saldoText(b.saldo_vorher_ch, b.saldo_nachher_ch)}
                                  </div>
                                ))}
                              </td>
                              <td className="px-2 py-2 no-print">
                                <button
                                  type="button"
                                  disabled={busy || rechnet}
                                  onClick={() => void zeigeFolgen(m)}
                                  className="whitespace-nowrap rounded bg-slate-900 px-2.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                                >
                                  Folgen ansehen
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {suchStatus && (
                  <p
                    role="status"
                    className={
                      suchStatus.warnung
                        ? "rounded border border-amber-200 bg-amber-50 px-3 py-1.5 text-amber-950"
                        : "text-slate-600"
                    }
                  >
                    {suchStatus.text}
                  </p>
                )}
                <details>
                  <summary className="cursor-pointer font-medium text-slate-700">Wie gerechnet wird</summary>
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-slate-600">
                    <li>
                      Eingesetzt wird nur, wer Lehrbefähigung oder Unterrichtserlaubnis für Fach und Stufe hat. „Fachfremd
                      zulassen“ gilt nur für die direkte Übernahme.
                    </li>
                    <li>
                      Nicht eingesetzt werden: Abwesende, Personen mit Abgang oder Befristungsende vor dem letzten Tag,
                      Platzhalter-Stellen und wer in der Lerngruppe schon eingesetzt ist (Doppelbesetzung).
                    </li>
                    <li>
                      Niemand übernimmt eine Lerngruppe, wenn in derselben Schiene schon eigener Unterricht liegt. Das gilt
                      auch, wenn dieser Unterricht abgegeben werden könnte. Andere Überschneidungen sind nicht bekannt.
                    </li>
                    <li>
                      Niemand liegt nachher mehr als {formatHours(ergebnis.obergrenze_ch)} Std. über dem eigenen Soll
                      (Teilzeit, Ermäßigung und Anrechnung sind abgezogen). Im Vorbereitungsdienst gilt zusätzlich die
                      Grenze für selbstständigen Unterricht.
                    </li>
                    <li>
                      Abgegeben wird nur, wenn die Person sonst über der Grenze läge, und höchstens so viel, dass sie nicht
                      weiter als {formatHours(ergebnis.toleranz_ch)} Std. unter das Soll rutscht. Eine Kette hat höchstens
                      drei Schritte.
                    </li>
                    <li>📌-Vorbelegungen werden nicht weitergegeben, Fächer mit Stand „entschieden“ nicht verändert.</li>
                    <li>
                      Saldo-Abweichung: um wie viele Stunden sich die Salden im Kollegium zusammen vom Soll entfernen (+)
                      oder ihm nähern (-). {ergebnis.person.kuerzel} zählt nicht mit.
                    </li>
                    <li>Wünsche aus der Selbstauskunft gehen nicht ein.</li>
                  </ul>
                </details>
              </div>
            )}

            {/* 4. Folgen */}
            {folgen && (
              <div className={`${karte} space-y-4`}>
                <h2 ref={folgenRef} tabIndex={-1} className="scroll-mt-4 text-sm font-semibold text-slate-900 outline-none">
                  4. Folgen der ausgewählten Möglichkeit
                </h2>
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className="overflow-x-auto">
                    <h3 className="mb-1 font-semibold text-slate-700">Saldo vorher → nachher</h3>
                    <table className="min-w-full divide-y divide-slate-200 text-left">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className={th}>Person</th>
                          {folgen.abschnitte.map((a) => (
                            <th key={a.gilt_ab} className={`${th} text-right`}>
                              {datum(a.gilt_ab)}–{datum(a.gilt_bis)}
                            </th>
                          ))}
                          {folgen.halbjahre
                            .filter(
                              (h) =>
                                !h.ganzes_halbjahr ||
                                folgen.abschnitte.filter((a) => a.halbjahr === h.halbjahr).length > 1,
                            )
                            .map((h) => (
                              <th key={h.plan_id} className={`${th} text-right`}>
                                Durchschnitt {h.halbjahr}
                              </th>
                            ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {folgen.personen.map((p) => (
                          <tr key={p.person_id} className={p.faellt_aus ? "text-slate-500" : ""}>
                            <td className="px-2 py-1.5">
                              <span className="font-mono font-semibold">{p.kuerzel}</span> {p.name}
                              {p.faellt_aus ? " (fällt aus)" : ""}
                            </td>
                            {folgen.abschnitte.map((a, i) => (
                              <td key={a.gilt_ab} className="whitespace-nowrap px-2 py-1.5 text-right font-mono">
                                {formatHours(p.saldo_vorher_ch[i]!, true)} →{" "}
                                <strong className={p.faellt_aus ? "" : saldoFarbe(p.saldo_nachher_ch[i]!)}>
                                  {formatHours(p.saldo_nachher_ch[i]!, true)}
                                </strong>
                              </td>
                            ))}
                            {folgen.halbjahre
                              .filter(
                                (h) =>
                                  !h.ganzes_halbjahr ||
                                  folgen.abschnitte.filter((a) => a.halbjahr === h.halbjahr).length > 1,
                              )
                              .map((h) => {
                                const u = h.uv_salden.find((x) => x.person_id === p.person_id)!;
                                return (
                                  <td key={h.plan_id} className="whitespace-nowrap px-2 py-1.5 text-right font-mono">
                                    {formatHours(u.durchschnitt_vorher_ch, true)} → {formatHours(u.durchschnitt_ch, true)}
                                  </td>
                                );
                              })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-1 text-slate-500">
                      Die Abwesenheit selbst steht noch nicht im Plan. {ergebnis.person.kuerzel} erscheint deshalb mit freien
                      Stunden, bis die Kapazität aus dem SVWS angepasst ist.
                    </p>
                  </div>
                  <div className="space-y-3">
                    <div>
                      <h3 className="mb-1 font-semibold text-slate-700">Wechsel</h3>
                      <WechselListe m={folgen.moeglichkeit} lerngruppen={ergebnis.lerngruppen} />
                    </div>
                    {folgen.entfallende_doppelbesetzungen.length > 0 && (
                      <p>
                        <strong>Entfallende Doppelbesetzung:</strong>{" "}
                        {folgen.entfallende_doppelbesetzungen
                          .map((d) => `${d.fach_kuerzel} ${d.klasse} (${formatHours(d.stunden_ch)} Std., entfällt)`)
                          .join(", ")}
                      </p>
                    )}
                    <p>
                      <strong>Klassen und Kurse mit Wechsel oder Lücke ({folgen.klassen.length}):</strong>{" "}
                      {folgen.klassen.join(", ")}
                    </p>
                    <p>
                      <strong>Offen:</strong>{" "}
                      {folgen.offene.length === 0
                        ? "nichts"
                        : `${folgen.offene.map((o) => `${o.fach_kuerzel} ${o.klasse}`).join(", ")} (${formatHours(folgen.moeglichkeit.offen_ch)} Std.)${ergebnis.variante_moeglich ? ", in der Variante als unbesetzt geführt" : ""}`}
                    </p>
                    {folgen.halbjahre.map((h) => (
                      <div key={h.plan_id}>
                        <h3 className="font-semibold text-slate-700">Prüfpunkte der UV {h.halbjahr}</h3>
                        <ul className="mt-0.5 list-disc pl-5">
                          {h.neue_konflikte.map((k) => (
                            <li key={k.konflikt_key} className="text-amber-950">
                              neu: {mitKomma(k.text)}
                            </li>
                          ))}
                          {h.geloeste_konflikte.map((k) => (
                            <li key={k.konflikt_key} className="text-slate-500">
                              entfällt: {mitKomma(k.text)}
                            </li>
                          ))}
                          {h.neue_konflikte.length + h.geloeste_konflikte.length === 0 && (
                            <li className="text-slate-500">keine Änderung</li>
                          )}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>

                {ergebnis.variante_moeglich ? (
                  <form onSubmit={legeVarianteAn} className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3 no-print">
                    <label className="min-w-64 flex-1 space-y-1">
                      <span className="block font-medium text-slate-700">Name der Variante</span>
                      <input
                        type="text"
                        required
                        minLength={2}
                        maxLength={120}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        className="w-full rounded border border-slate-300 px-3 py-1.5"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={busy || rechnet}
                      className="rounded bg-purple-800 px-3.5 py-1.5 font-semibold text-white hover:bg-purple-900 disabled:opacity-50"
                    >
                      Als Variante anlegen
                    </button>
                    {druckknopf(false)}
                    <span className="w-full text-slate-600">
                      Der Plan ändert sich dadurch nicht. Übernommen wird erst auf der Seite „Varianten“.
                    </span>
                  </form>
                ) : (
                  <div className="space-y-3 border-t border-slate-100 pt-3">
                    {druckknopf(true)}
                    <p className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-blue-950">
                      {ergebnis.plan_art === "Planung" ? (
                        <>
                          Für {ergebnis.halbjahr} lässt sich keine Variante anlegen, weil das gekoppelte Partner-Halbjahr
                          nicht mehr im Status „Planung“ ist. Die Umbesetzungsliste dient als Vorlage, um den Wechsel nach der
                          Entscheidung im Hauptplan oder im SVWS einzutragen.
                        </>
                      ) : (
                        <>
                          Der Planstand {ergebnis.halbjahr} hat den Status „{ergebnis.plan_art}“. Dort gelten die Angaben aus
                          dem SVWS, eine Variante gibt es deshalb nicht. Die Umbesetzungsliste ist die Vorlage, um den Wechsel
                          nach der Entscheidung im SVWS einzutragen.
                        </>
                      )}{" "}
                      {planungsLink && (
                        <Link
                          href={`${planungsLink.href}&person=${encodeURIComponent(person)}`}
                          className="font-semibold underline"
                        >
                          Dieselbe Person in der Planung {planungsLink.halbjahr} durchrechnen
                        </Link>
                      )}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function EinzelMoeglichkeiten({
  lg,
  busy,
  onVorgabe,
}: {
  lg: AusfallLerngruppe;
  busy: boolean;
  onVorgabe: (personId: string) => void;
}) {
  const [alleKetten, setAlleKetten] = useState(false);
  const ketten = alleKetten ? lg.ketten : lg.ketten.slice(0, 6);
  const festlegen = (personId: string, kuerzel: string) =>
    lg.einbezogen ? (
      <button
        type="button"
        disabled={busy}
        onClick={() => onVorgabe(personId)}
        aria-label={`${kuerzel} für ${lg.fach_kuerzel} ${lg.klasse} festlegen`}
        className="rounded border border-purple-300 bg-white px-1.5 py-0.5 font-medium text-purple-950 hover:bg-purple-50 disabled:opacity-50"
      >
        Festlegen
      </button>
    ) : null;
  if (lg.gesperrt_grund) {
    return <p className="text-slate-600">{lg.gesperrt_grund} – diese Lerngruppe wird nicht umbesetzt.</p>;
  }
  return (
    <div className="grid gap-4 text-slate-900 lg:grid-cols-3">
      <div>
        <h3 className="font-semibold text-slate-700">Direkt</h3>
        {lg.direkt.length === 0 ? (
          <p className="text-slate-600">Niemand innerhalb der Grenze.</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {lg.direkt.map((k) => (
              <li key={k.person_id} className="flex items-center justify-between gap-2">
                <span>
                  <span className="font-mono font-semibold">{k.kuerzel}</span> {k.name}{" "}
                  <span className="font-mono text-slate-600">{saldoText(k.saldo_vorher_ch, k.saldo_nachher_ch)}</span>
                  {k.rang !== "Lehrbefähigung" ? ` · ${k.rang}` : ""}
                  {k.kennt_klasse ? " · schon in der Klasse" : ""}
                </span>
                {festlegen(k.person_id, k.kuerzel)}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h3 className="font-semibold text-slate-700">Mit Folgetausch</h3>
        {lg.ketten.length === 0 ? (
          <p className="text-slate-600">
            {lg.ketten_vollstaendig ? "Keine Kette gefunden." : "Suche abgebrochen, keine Kette gefunden."}
          </p>
        ) : (
          <ul className="mt-1 space-y-2">
            {ketten.map((m) => (
              <li key={m.schluessel} className="flex items-start justify-between gap-2">
                <WechselListe m={m} lerngruppen={[lg]} />
                {festlegen(m.wechsel[0]!.nach_person_id, m.wechsel[0]!.nach_kuerzel)}
              </li>
            ))}
          </ul>
        )}
        {lg.ketten.length > ketten.length && (
          <button type="button" onClick={() => setAlleKetten(true)} className="mt-1 text-blue-800 hover:underline">
            {lg.ketten.length - ketten.length} weitere zeigen
          </button>
        )}
      </div>
      <div>
        <h3 className="font-semibold text-slate-700">Qualifiziert, aber nicht direkt möglich</h3>
        {lg.ausgeschlossen.length === 0 ? (
          <p className="text-slate-600">Niemand.</p>
        ) : (
          <ul className="mt-1 space-y-0.5">
            {lg.ausgeschlossen.map((a) => (
              <li key={a.person_id}>
                <span className="font-mono font-semibold">{a.kuerzel}</span>{" "}
                <span className="text-slate-600">{a.grund}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
