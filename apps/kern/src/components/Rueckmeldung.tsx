"use client";

import { useEffect, useState } from "react";
import { NEBEN_DIALOG } from "@/lib/dialog";
import type { Statusmeldung } from "./ui";

/** Meldung nach einer Aktion; `rueckgaengig` nimmt sie zurück. */
export interface RueckmeldungText extends Statusmeldung {
  rueckgaengig?: () => unknown;
}

const ANZEIGEDAUER_MS = 12_000;

/**
 * Feste Rückmeldung am unteren linken Rand, unabhängig vom Rollstand und neben geöffneten Schubladen sichtbar.
 * Erfolge verschwinden von selbst, solange weder Zeiger noch Fokus darauf stehen; Fehler bleiben stehen.
 */
export function Rueckmeldung({
  msg,
  onSchliessen,
}: {
  msg: RueckmeldungText | null;
  onSchliessen: () => void;
}) {
  const [gehalten, setGehalten] = useState(false);
  const fehler = msg?.type === "err";

  useEffect(() => {
    if (!msg || fehler || gehalten) return;
    const timer = setTimeout(onSchliessen, ANZEIGEDAUER_MS);
    return () => clearTimeout(timer);
  }, [msg, fehler, gehalten, onSchliessen]);

  // Mit der Meldung verschwindet auch ihr Knopf und damit das Ereignis, das `gehalten` zurücksetzt.
  useEffect(() => {
    if (!msg) setGehalten(false);
  }, [msg]);

  const knopf = "shrink-0 rounded border border-current px-2 py-1 font-semibold hover:bg-white/60";
  return (
    <div
      {...{ [NEBEN_DIALOG]: "" }}
      role="status"
      onMouseEnter={() => setGehalten(true)}
      onMouseLeave={() => setGehalten(false)}
      onFocus={() => setGehalten(true)}
      onBlur={() => setGehalten(false)}
      className="no-print fixed bottom-20 left-4 right-4 z-50 text-sm sm:bottom-4 sm:right-auto sm:max-w-md"
    >
      {msg && (
        <div
          role={fehler ? "alert" : undefined}
          className={`flex items-start gap-3 rounded-lg border px-4 py-3 shadow-lg ${
            fehler ? "border-red-400 bg-red-50 text-red-950" : "border-emerald-400 bg-emerald-50 text-emerald-950"
          }`}
        >
          <span className="min-w-0 flex-1 break-words">{msg.text}</span>
          {msg.rueckgaengig && (
            <button type="button" onClick={() => void msg.rueckgaengig?.()} className={`${knopf} text-xs`}>
              Rückgängig
            </button>
          )}
          <button type="button" onClick={onSchliessen} aria-label="Meldung schließen" className={`${knopf} text-xs`}>
            ×
          </button>
        </div>
      )}
    </div>
  );
}
