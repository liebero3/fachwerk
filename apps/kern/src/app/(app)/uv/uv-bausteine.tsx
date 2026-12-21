"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { UvFachStatusZeile, UvLehrkraftZeile, UvWorkspaceDaten } from "@fachwerk/fach";
import { sendeJson } from "@/lib/api-client";

interface AktionsOptionen<T> {
  /** Fehlertext, falls der Server keinen liefert. Ohne Angabe wird eine Ablehnung des Servers nicht angezeigt. */
  fehler?: string;
  /** Erfolgsmeldung; danach wird die Seite neu geladen. */
  erfolg?: string | ((daten: T) => string);
  /** Kennung der laufenden Aktion, wenn nur eine Zeile gesperrt werden soll. */
  key?: string;
}

/** Fehler- und Busy-Zustand für schreibende API-Aufrufe; `sende` liefert die Antwort oder bei Fehlern `null`. */
export function useAktion(onErfolg: (msg: string) => void) {
  const router = useRouter();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function sende<T = unknown>(url: string, body: unknown, opts: AktionsOptionen<T> = {}): Promise<T | null> {
    setErr(null);
    setBusyKey(opts.key ?? "aktion");
    const r = await sendeJson<T>(url, body, { fallback: opts.fehler });
    setBusyKey(null);
    if (!r.ok && (opts.fehler || r.status === 0)) {
      setErr(r.error);
      return null;
    }
    if (opts.erfolg) {
      onErfolg(typeof opts.erfolg === "string" ? opts.erfolg : opts.erfolg(r.data as T));
      router.refresh();
    }
    return r.data as T;
  }

  return { busy: busyKey !== null, busyKey, err, setErr, sende };
}

/** Wie `useAktion`, fest auf `/api/uv` und den Planstand bezogen. */
export function useUvAktion(planId: string, onErfolg: (msg: string) => void) {
  const { sende, ...rest } = useAktion(onErfolg);
  return {
    ...rest,
    sendeUv: <T = unknown,>(aktion: string, felder: Record<string, unknown>, opts?: AktionsOptionen<T>) =>
      sende<T>("/api/uv", { aktion, plan_id: planId, ...felder }, opts),
  };
}

/** Eingabe in Stunden („25,5“ oder „25.5“) als Hundertstelstunden; NaN bei ungültiger Eingabe. */
export function stundenAlsCh(eingabe: string): number {
  return Math.round(Number(eingabe.replace(",", ".")) * 100);
}

export function lehrkraefteNachKuerzel(ws: UvWorkspaceDaten): Map<string, UvLehrkraftZeile> {
  return new Map(ws.lehrkraefte.map((lk) => [lk.kuerzel.toUpperCase(), lk]));
}

/** Seitliche Schublade; schließt per Hintergrundklick, Knopf und Escape. */
export function Schublade({
  label,
  breite,
  abstand,
  kopf,
  aktionen,
  onClose,
  children,
}: {
  label: string;
  breite: string;
  abstand: string;
  kopf: ReactNode;
  aktionen?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const schliessen = (
    <button
      type="button"
      onClick={onClose}
      className="rounded border border-slate-300 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
    >
      Schließen
    </button>
  );
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/35" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`flex h-full w-full ${breite} flex-col bg-white shadow-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>{kopf}</div>
          {aktionen ? (
            <div className="flex items-center gap-2">
              {aktionen}
              {schliessen}
            </div>
          ) : (
            schliessen
          )}
        </div>
        <div className={`flex-1 overflow-y-auto px-5 py-4 ${abstand} text-xs`}>{children}</div>
      </aside>
    </div>
  );
}

/** Auswahlfeld mit Optionen als `[Wert, Text]`; `label` ist die Beschriftung für Vorleseprogramme. */
export function Auswahl<T extends string>({
  label,
  wert,
  onWert,
  optionen,
  className = "rounded border border-slate-300 bg-white px-2 py-1",
}: {
  label?: string;
  wert: T;
  onWert: (wert: T) => void;
  optionen: ReadonlyArray<readonly [T, string]>;
  className?: string;
}) {
  return (
    <select aria-label={label} value={wert} onChange={(e) => onWert(e.target.value as T)} className={className}>
      {optionen.map(([id, text]) => (
        <option key={id} value={id}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** Knopfleiste, in der genau eine Ansicht aktiv ist. */
export function Umschalter<T extends string>({
  optionen,
  wert,
  onWert,
  className = "inline-flex rounded border border-slate-300 bg-slate-50 p-0.5 text-xs",
  knopf = "px-2.5 py-1",
}: {
  optionen: ReadonlyArray<readonly [T, string]>;
  wert: T;
  onWert: (wert: T) => void;
  className?: string;
  knopf?: string;
}) {
  return (
    <div className={className}>
      {optionen.map(([id, text]) => (
        <button
          key={id}
          type="button"
          onClick={() => onWert(id)}
          className={`rounded ${knopf} font-medium ${
            wert === id ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-white"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Kopfzeile der Schritte 2 und 4: Fachauswahl links, Ansichtsumschalter rechts. */
export function Fachleiste({
  id,
  ws,
  fachId,
  onFach,
  zusatz,
  hinweis,
  children,
}: {
  id: string;
  ws: UvWorkspaceDaten;
  fachId: string;
  onFach: (fachId: string) => void;
  zusatz: (f: UvFachStatusZeile) => string;
  hinweis?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label htmlFor={id} className="font-semibold text-slate-700">
          Fach:
        </label>
        <select
          id={id}
          value={fachId}
          onChange={(e) => onFach(e.target.value)}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
        >
          {ws.faecher.map((f) => (
            <option key={f.fach_id} value={f.fach_id}>
              {f.kuerzel} – {f.bezeichnung} ({zusatz(f)})
            </option>
          ))}
        </select>
        {hinweis}
      </div>
      {children}
    </div>
  );
}
