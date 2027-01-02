import type { ReactNode } from "react";
import Link from "next/link";
import { Knopf } from "./ui-formular";

/** Seite für „nicht gefunden“ und unerwartete Fehler; mit `onErneut` auch zum erneuten Versuch. */
export function Hinweisseite({
  titel,
  onErneut,
  children,
}: {
  titel: string;
  onErneut?: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto my-12 max-w-xl rounded-lg border border-slate-200 bg-white p-6">
      <h1 className="text-xl font-semibold text-slate-900">{titel}</h1>
      <p className="mt-2 text-sm text-slate-600">{children}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {onErneut && (
          <Knopf art="dunkel" mass="px-4 py-2 text-sm font-medium" onClick={onErneut}>
            Erneut versuchen
          </Knopf>
        )}
        <Link
          href="/"
          className="rounded border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Zur Startseite
        </Link>
      </div>
    </div>
  );
}
