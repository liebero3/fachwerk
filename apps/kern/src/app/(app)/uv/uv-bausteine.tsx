"use client";

import { createContext, useCallback, useContext, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { UvFachStatusZeile, UvLehrkraftZeile, UvWorkspaceDaten } from "@fachwerk/fach";
import type { Spalte, Statusmeldung } from "@/components/ui";
import { sendeJson } from "@/lib/api-client";
import { useDialog } from "@/lib/dialog";

interface AktionsOptionen<T> {
  /** Fehlertext, falls der Server keinen liefert. */
  fehler?: string;
  /** Erfolgsmeldung; danach wird die Seite neu geladen. */
  erfolg?: string | ((daten: T) => string);
  /** Kennung der laufenden Aktion, wenn nur eine Zeile gesperrt werden soll. */
  key?: string;
  /** Die Erfolgsmeldung bietet „Rückgängig“ an. */
  umkehrbar?: boolean | ((daten: T) => boolean);
}

export type Melde = (msg: (Statusmeldung & { umkehrbar?: boolean }) | null) => void;

export type UvAktionApi = ReturnType<typeof useAktion>;

/** Sperre und Rückmeldung für schreibende API-Aufrufe; `sende` liefert die Antwort oder bei Fehlern `null`. */
export function useAktion(melde: Melde) {
  const router = useRouter();
  const laufendRef = useRef<Map<string, number>>(new Map());
  const offenRef = useRef(0);
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(() => new Set());
  const meldeFehler = useCallback((text: string) => melde({ type: "err", text }), [melde]);

  const istBusy = useCallback((key?: string) => (key ? busyKeys.has(key) : busyKeys.size > 0), [busyKeys]);
  const istBusyJetzt = useCallback(
    (key?: string) => (key ? (laufendRef.current.get(key) ?? 0) > 0 : offenRef.current > 0),
    [],
  );

  const sende = useCallback(
    async <T = unknown,>(url: string, body: unknown, opts: AktionsOptionen<T> = {}): Promise<T | null> => {
      const key = opts.key ?? "aktion";
      melde(null);
      offenRef.current += 1;
      laufendRef.current.set(key, (laufendRef.current.get(key) ?? 0) + 1);
      setBusyKeys(new Set(laufendRef.current.keys()));
      try {
        const r = await sendeJson<T>(url, body, { fallback: opts.fehler });
        if (!r.ok) {
          const rawError = (r.data as { error?: unknown }).error;
          const serverText = typeof rawError === "string" ? rawError : "";
          const text =
            r.status === 409 && !serverText
              ? "Der Planstand wurde zwischenzeitlich geändert (Versionskonflikt). Bitte die Seite neu laden und die Aktion wiederholen."
              : r.error;
          meldeFehler(text);
          return null;
        }
        if (opts.erfolg) {
          const text = typeof opts.erfolg === "string" ? opts.erfolg : opts.erfolg(r.data);
          const umkehrbar = typeof opts.umkehrbar === "function" ? opts.umkehrbar(r.data) : opts.umkehrbar;
          melde({ type: "ok", text, umkehrbar });
          router.refresh();
        }
        return r.data;
      } finally {
        offenRef.current = Math.max(0, offenRef.current - 1);
        const rest = (laufendRef.current.get(key) ?? 1) - 1;
        if (rest <= 0) laufendRef.current.delete(key);
        else laufendRef.current.set(key, rest);
        setBusyKeys(new Set(laufendRef.current.keys()));
      }
    },
    [melde, meldeFehler, router],
  );

  return { busy: busyKeys.size > 0, istBusy, istBusyJetzt, meldeFehler, sende };
}

/** Noch nicht übernommene Eingaben je Lerngruppe; sie überstehen Schritt-, Sicht- und Fachwechsel. */
export interface UvEntwuerfe {
  /** Schritt 4: Vorschlag der Fachschaft. */
  raster: Record<string, { krz: string; bem: string }>;
  /** Schritt 5, Tafel und Kursliste: Kürzel. */
  kuerzel: Record<string, string>;
}

/** Gemeinsame Daten und Handlungen aller Schritte und Schubladen der Unterrichtsverteilung. */
interface UvKontext {
  ws: UvWorkspaceDaten;
  varianteId: string | null;
  kannSchreiben: boolean;
  /** In den Schritten 2 und 4 gewähltes Fach. */
  fachId: string;
  setFachId: (fachId: string) => void;
  oeffnePerson: (personId: string) => void;
  oeffneLerngruppe: (lgId: string) => void;
  melde: Melde;
  aktion: UvAktionApi;
  entwuerfe: UvEntwuerfe;
  /** Setzt oder verwirft (`null`) die Eingabe zu einzelnen Lerngruppen; `null` statt Objekt leert die ganze Art. */
  setzeEntwuerfe: <A extends keyof UvEntwuerfe>(
    art: A,
    teil: Record<string, UvEntwuerfe[A][string] | null> | null,
  ) => void;
  /** Meldet, ob eine geöffnete Schublade ungespeicherte Texteingaben hält (z. B. Kurzbegründung). */
  setzeSchubladeUngespeichert: (offen: boolean) => void;
}

const Kontext = createContext<UvKontext | null>(null);
export const UvProvider = Kontext.Provider;

export function useUv(): UvKontext {
  const kontext = useContext(Kontext);
  if (!kontext) throw new Error("useUv ist nur innerhalb des UvProvider verfügbar.");
  return kontext;
}

/** Wie `useAktion`, fest auf `/api/uv` und den geöffneten Planstand bezogen (teilt Sperrzustand im UV-Kontext). */
export function useUvAktion() {
  const { ws, aktion } = useUv();
  const { sende, ...rest } = aktion;
  return {
    ...rest,
    sendeUv: <T = unknown,>(aktionName: string, felder: Record<string, unknown>, opts?: AktionsOptionen<T>) =>
      sende<T>("/api/uv", { aktion: aktionName, plan_id: ws.plan.plan_id, ...felder }, opts),
  };
}

/** Rechtsbündige Spaltenköpfe für `Tabelle`. */
export const rechts = (...texte: string[]): Spalte[] => texte.map((text) => [text, "text-right"]);

const MARKENFARBE = {
  blau: ["bg-blue-100", "text-blue-900"],
  gruen: ["bg-emerald-100", "text-emerald-900"],
  gelb: ["bg-amber-100", "text-amber-950"],
  rot: ["bg-red-100", "text-red-900"],
  lila: ["bg-purple-100", "text-purple-900"],
  grau: ["bg-slate-100", "text-slate-700"],
  matt: ["bg-slate-200", "text-slate-700"],
  dunkel: ["bg-slate-200", "text-slate-800"],
};

/** Kleine farbige Kennzeichnung; `form` sind Innenabstand und Schriftschnitt. */
export function Marke({
  farbe,
  form = "px-1.5 py-0.5",
  abstand = "",
  children,
}: {
  farbe: keyof typeof MARKENFARBE;
  form?: string;
  abstand?: string;
  children: ReactNode;
}) {
  const [flaeche, schrift] = MARKENFARBE[farbe];
  return <span className={`${abstand}rounded ${flaeche} ${form} ${schrift}`}>{children}</span>;
}

/** Schaltfläche, die kein Formular absendet. */
export function Knopf(props: ComponentProps<"button">) {
  return <button type="button" {...props} />;
}

/** Eingabe in Stunden („25,5“ oder „25.5“) als Hundertstelstunden; NaN bei ungültiger Eingabe. */
export function stundenAlsCh(eingabe: string): number {
  return Math.round(Number(eingabe.replace(",", ".")) * 100);
}

/** Nimmt eine Kennung in die Auswahl auf oder wieder heraus. */
export const umgeschaltet = (auswahl: string[], id: string): string[] =>
  auswahl.includes(id) ? auswahl.filter((x) => x !== id) : [...auswahl, id];

export function lehrkraefteNachKuerzel(ws: UvWorkspaceDaten): Map<string, UvLehrkraftZeile> {
  return new Map(ws.lehrkraefte.map((lk) => [lk.kuerzel.toUpperCase(), lk]));
}

/** Seitliche Schublade; schließt per Hintergrundklick, Knopf und Escape. `fuss` bleibt beim Rollen sichtbar. */
export function Schublade({
  label,
  breite,
  abstand,
  kopf,
  aktionen,
  fuss,
  onClose,
  children,
}: {
  label: string;
  breite: string;
  abstand: string;
  kopf: ReactNode;
  aktionen?: ReactNode;
  fuss?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useDialog(true, onClose);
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
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`flex h-full w-full ${breite} flex-col bg-white shadow-2xl outline-none`}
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
        {fuss && <div className="border-t border-slate-200 bg-white px-5 py-3 text-xs">{fuss}</div>}
      </aside>
    </div>
  );
}

/**
 * Auswahlfeld mit Optionen als `[Wert, Text]`; `leer` ist der Text einer vorangestellten Option ohne Wert.
 * `label` benennt das Feld für Vorleseprogramme, `id` für ein `<label>`.
 */
export function Auswahl<T extends string>({
  id,
  label,
  leer,
  wert,
  onWert,
  optionen,
  className = "rounded border border-slate-300 bg-white px-2 py-1",
}: {
  id?: string;
  label?: string;
  leer?: string;
  wert: T;
  onWert: (wert: T) => void;
  optionen: ReadonlyArray<readonly [T, string]>;
  className?: string;
}) {
  return (
    <select
      id={id}
      aria-label={label}
      value={wert}
      onChange={(e) => onWert(e.target.value as T)}
      className={`min-w-0 max-w-full ${className}`}
    >
      {leer && <option value="">{leer}</option>}
      {optionen.map(([kennung, text]) => (
        <option key={kennung} value={kennung}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** Knopfleiste, in der genau eine Ansicht aktiv ist; mit `tabs` als Reiterleiste dieses Namens ausgezeichnet. */
export function Umschalter<T extends string>({
  optionen,
  wert,
  onWert,
  tabs,
  className = "inline-flex max-w-full flex-wrap rounded border border-slate-300 bg-slate-50 p-0.5 text-xs",
  knopf = "px-2.5 py-1",
  aktiv = "bg-slate-900 text-white",
  sonst = "text-slate-700 hover:bg-white",
}: {
  optionen: ReadonlyArray<readonly [T, string]>;
  wert: T;
  onWert: (wert: T) => void;
  tabs?: string;
  className?: string;
  knopf?: string;
  aktiv?: string;
  sonst?: string;
}) {
  return (
    <div role={tabs && "tablist"} aria-label={tabs} className={className}>
      {optionen.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role={tabs && "tab"}
          aria-selected={tabs ? wert === id : undefined}
          aria-pressed={tabs ? undefined : wert === id}
          onClick={() => onWert(id)}
          className={`rounded ${knopf} font-medium ${wert === id ? aktiv : sonst}`}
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
  onWechsel,
  zusatz,
  hinweis,
  children,
}: {
  id: string;
  onWechsel?: () => void;
  zusatz: (f: UvFachStatusZeile) => string;
  hinweis?: ReactNode;
  children: ReactNode;
}) {
  const { ws, fachId, setFachId } = useUv();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3.5">
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-xs">
        <label htmlFor={id} className="font-semibold text-slate-700">
          Fach:
        </label>
        <Auswahl
          id={id}
          wert={fachId}
          onWert={(neu) => {
            setFachId(neu);
            onWechsel?.();
          }}
          optionen={ws.faecher.map((f) => [f.fach_id, `${f.kuerzel} – ${f.bezeichnung} (${zusatz(f)})`])}
          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
        />
        {hinweis}
      </div>
      {children}
    </div>
  );
}
