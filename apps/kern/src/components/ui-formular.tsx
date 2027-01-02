import Link from "next/link";
import type {
  ComponentProps,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from "react";
import type { Statusmeldung } from "./ui";

const KNOPF_ARTEN = {
  dunkel: ["bg-slate-900", "text-white hover:bg-slate-800"],
  blau: ["bg-blue-800", "text-white hover:bg-blue-900"],
  hell: ["border border-slate-300 bg-white", "text-slate-700 hover:bg-slate-50"],
  rot: ["border border-red-200 bg-white", "text-red-800 hover:bg-red-50"],
} as const;

/** Schaltfläche; `art` und `mass` ergeben das übliche Aussehen, `className` ersetzt es ganz. */
export function Knopf({
  art = "hell",
  mass = "px-3 py-1.5 text-xs font-medium",
  zusatz = "",
  type = "button",
  className,
  ...rest
}: ComponentProps<"button"> & { art?: keyof typeof KNOPF_ARTEN; mass?: string; zusatz?: string }) {
  const [vorn, hinten] = KNOPF_ARTEN[art];
  const klassen = className ?? `rounded ${vorn} ${mass} ${hinten}${zusatz && ` ${zusatz}`}`;
  return <button type={type} {...rest} className={klassen} />;
}

/** Auswahlmöglichkeit als Text oder `[Wert, Beschriftung]`. */
export type Option = string | readonly [wert: string, text: string];

/** Auswahlliste; `leer` stellt einen Eintrag ohne Wert voran. */
export function Auswahl({
  optionen,
  leer,
  className,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { optionen: readonly Option[]; leer?: string }) {
  return (
    <select {...rest} className={className ? `min-w-0 max-w-full ${className}` : "min-w-0 max-w-full"}>
      {leer !== undefined && <option value="">{leer}</option>}
      {optionen.map((o) => {
        const [wert, text] = typeof o === "string" ? [o, o] : o;
        return (
          <option key={wert} value={wert}>
            {text}
          </option>
        );
      })}
    </select>
  );
}

interface FeldRahmen {
  label: ReactNode;
  /** Klassen des umschließenden `<label>`. */
  rahmen?: string;
  /** Klassen der Beschriftung. */
  beschriftung?: string;
}

/** Beschriftetes Formularfeld; die Eingabe kommt als Kind. */
export function Feld({
  label,
  rahmen = "block min-w-0",
  beschriftung = "font-medium text-slate-700",
  children,
}: FeldRahmen & { children: ReactNode }) {
  return (
    <label className={rahmen || undefined}>
      <span className={beschriftung}>{label}</span>
      {children}
    </label>
  );
}

/** Beschriftetes Eingabefeld. */
export function TextFeld({
  label,
  rahmen,
  beschriftung,
  className,
  ...rest
}: FeldRahmen & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <Feld label={label} rahmen={rahmen} beschriftung={beschriftung}>
      <input {...rest} className={className} />
    </Feld>
  );
}

/** Beschriftetes mehrzeiliges Eingabefeld. */
export function TextBereich({
  label,
  rahmen,
  beschriftung,
  className,
  ...rest
}: FeldRahmen & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Feld label={label} rahmen={rahmen} beschriftung={beschriftung}>
      <textarea {...rest} className={className} />
    </Feld>
  );
}

/** Beschriftete Auswahlliste. */
export function AuswahlFeld({
  label,
  rahmen,
  beschriftung,
  ...rest
}: FeldRahmen & Parameters<typeof Auswahl>[0]) {
  return (
    <Feld label={label} rahmen={rahmen} beschriftung={beschriftung}>
      <Auswahl {...rest} />
    </Feld>
  );
}

interface Wahl<T extends string> {
  eintraege: ReadonlyArray<readonly [id: T, text: ReactNode]>;
  aktiv: T;
  onWahl: (id: T) => void;
  mass?: string;
}

/** Reiterleiste (role="tablist"). */
export function Reiter<T extends string>({
  eintraege,
  aktiv,
  onWahl,
  mass = "px-3 py-1.5",
  className = "flex flex-wrap gap-1 border-b border-slate-200 pb-2 text-xs",
}: Wahl<T> & { className?: string }) {
  return (
    <div className={className} role="tablist">
      {eintraege.map(([id, text]) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={aktiv === id}
          onClick={() => onWahl(id)}
          className={`rounded ${mass} font-medium ${
            aktiv === id ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const UMSCHALTER_AUS = "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50";

/** Klassen eines Umschalters: `an` im gewählten, `aus` im anderen Zustand. */
export function umschalter(gewaehlt: boolean, mass: string, an = "bg-slate-900 text-white", aus = UMSCHALTER_AUS) {
  return `rounded ${mass} ${gewaehlt ? an : aus}`;
}

/** Filter-Knöpfe, von denen genau einer gewählt ist. */
export function FilterChips<T extends string>({ eintraege, aktiv, onWahl, mass = "px-2.5 py-1 font-medium" }: Wahl<T>) {
  return eintraege.map(([id, text]) => (
    <button
      key={id}
      type="button"
      aria-pressed={aktiv === id}
      onClick={() => onWahl(id)}
      className={umschalter(aktiv === id, mass)}
    >
      {text}
    </button>
  ));
}

/** Farbpaare der Statusmarken. */
export const FARBE = {
  rot: "bg-red-100 text-red-900",
  gelb: "bg-amber-100 text-amber-950",
  gruen: "bg-emerald-100 text-emerald-900",
  blau: "bg-blue-100 text-blue-900",
  lila: "bg-purple-100 text-purple-900",
  grau: "bg-slate-100 text-slate-700",
  dunkelgrau: "bg-slate-200 text-slate-800",
} as const;

export type Farbe = keyof typeof FARBE;

/** Farbe zur Dringlichkeit eines Hinweises. */
export function dringlichkeitFarbe(dringlichkeit: string): Farbe {
  return dringlichkeit === "hoch" ? "rot" : dringlichkeit === "mittel" ? "gelb" : "grau";
}

/** Statusmarke; `mass` nimmt Abstände und Schriftgröße auf, `gewicht` das Schriftgewicht. */
export function Marke({
  farbe,
  mass = "rounded px-1.5 py-0.5 text-[11px]",
  gewicht = "font-semibold",
  children,
}: {
  farbe: Farbe;
  mass?: string;
  gewicht?: string;
  children: ReactNode;
}) {
  return <span className={`${mass}${gewicht ? ` ${gewicht}` : ""} ${FARBE[farbe]}`}>{children}</span>;
}

/** Tabellenzeile über alle Spalten, wenn es nichts anzuzeigen gibt. */
export function LeerZeile({ spalten, children }: { spalten: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={spalten} className="px-3 py-4 text-center text-slate-500">
        {children}
      </td>
    </tr>
  );
}

/** Hinweiszeile zum Planstand oberhalb einer Seite; ohne Text erscheint nichts. */
export function KontextHinweis({ text, className }: { text: ReactNode; className?: string }) {
  if (!text) return null;
  return (
    <div
      role="status"
      className={[className?.trim(), "rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950"]
        .filter(Boolean)
        .join(" ")}
    >
      {text}
    </div>
  );
}

/** Seite ohne Planstand mit Verweis auf den Import. */
export function KeinPlanstand({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6">
      <h1 className="text-xl font-semibold text-slate-900">{titel}</h1>
      <p className="mt-2 text-sm text-slate-600">{children}</p>
      <Link
        href="/import"
        className="mt-4 inline-block rounded bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
      >
        Zum SVWS-Import
      </Link>
    </div>
  );
}

/** Erfolgs-/Fehlermeldung im kleinen Format der Arbeitslisten. */
export function KleineMeldung({
  msg,
  mass = "rounded-lg border px-4 py-2 text-xs",
}: {
  msg: Statusmeldung | null;
  mass?: string;
}) {
  if (!msg) return null;
  const fehler = msg.type === "err";
  const farbe = fehler ? "border-red-300 bg-red-50 text-red-950" : "border-emerald-300 bg-emerald-50 text-emerald-950";
  return (
    <div role={fehler ? "alert" : "status"} className={`${mass} ${farbe}`}>
      {msg.text}
    </div>
  );
}

/**
 * Bezeichnung einer anklickbaren Tabellen- oder Listenzeile als Knopf ohne eigene Handlung: Der Klick steigt zur Zeile
 * auf, und mit der Tastatur ist sie über den Knopf erreichbar.
 */
export function ZeilenKnopf({
  className = "text-left font-medium hover:underline",
  children,
  ...rest
}: ComponentProps<"button">) {
  return (
    <button type="button" {...rest} className={className}>
      {children}
    </button>
  );
}
