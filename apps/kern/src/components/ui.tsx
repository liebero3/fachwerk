import type { ReactNode } from "react";

/** Fehlerkasten (role="alert"); `className` überschreibt nur Abstände/Farbtöne, wo eine Seite davon abweicht. */
export function Fehlermeldung({
  text,
  className = "rounded border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900",
}: {
  text: ReactNode;
  className?: string;
}) {
  if (!text) return null;
  return (
    <div role="alert" className={className}>
      {text}
    </div>
  );
}

export interface Statusmeldung {
  type: "ok" | "err";
  text: string;
}

/** Erfolgs-/Fehlermeldung nach einer Aktion. */
export function Meldung({ msg, className }: { msg: Statusmeldung | null; className?: string }) {
  if (!msg) return null;
  const farbe =
    msg.type === "err"
      ? "border-red-300 bg-red-50 text-red-900"
      : "border-emerald-300 bg-emerald-50 text-emerald-900";
  return (
    <div
      role={msg.type === "err" ? "alert" : "status"}
      className={[className?.trim(), "rounded-lg border px-4 py-3 text-sm", farbe].filter(Boolean).join(" ")}
    >
      {msg.text}
    </div>
  );
}

/** Spaltenkopf als Text oder `[Text, zusätzliche Klassen]`. */
export type Spalte = ReactNode | [ReactNode, string];

/** Datentabelle mit einheitlichem Kopf; der Rumpf (`<tr>…`) kommt als Kinder. */
export function Tabelle({
  kopf,
  zelle = "px-3 py-2",
  className = "min-w-full divide-y divide-slate-200 text-left text-xs",
  kopfClassName = "bg-slate-50 text-slate-600",
  rumpfClassName = "divide-y divide-slate-100",
  children,
}: {
  kopf: Spalte[];
  zelle?: string;
  className?: string;
  kopfClassName?: string;
  rumpfClassName?: string;
  children: ReactNode;
}) {
  return (
    <table className={className}>
      <thead className={kopfClassName}>
        <tr>
          {kopf.map((k, i) => {
            const [text, extra] = Array.isArray(k) ? (k as [ReactNode, string]) : [k, ""];
            return (
              <th key={i} className={extra ? `${zelle} ${extra}` : zelle}>
                {text}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody className={rumpfClassName}>{children}</tbody>
    </table>
  );
}
