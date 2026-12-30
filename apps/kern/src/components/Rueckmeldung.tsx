"use client";

import { useEffect, useRef, useState } from "react";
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
  const [hover, setHover] = useState(false);
  const [fokus, setFokus] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const gehalten = hover || fokus;
  const fehler = msg?.type === "err";

  useEffect(() => {
    if (!msg || fehler || gehalten) return;
    const timer = setTimeout(onSchliessen, ANZEIGEDAUER_MS);
    return () => clearTimeout(timer);
  }, [msg, fehler, gehalten, onSchliessen]);

  // Verschwindet eine Meldung oder ihr fokussierter Knopf, feuert kein `onMouseLeave`/`onBlur` zuverlässig.
  useEffect(() => {
    if (!msg) {
      setHover(false);
      setFokus(false);
      return;
    }
    if (!boxRef.current?.contains(document.activeElement)) setFokus(false);
  }, [msg]);

  const knopf = "shrink-0 rounded border border-current px-2 py-1 font-semibold hover:bg-white/60";
  const kasten = msg && (
    <div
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
  );

  return (
    <div
      ref={boxRef}
      {...{ [NEBEN_DIALOG]: "" }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setFokus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFokus(false);
      }}
      className="no-print fixed bottom-20 left-4 right-4 z-50 text-sm sm:bottom-4 sm:right-auto sm:max-w-md"
    >
      <div role="status" aria-live="polite" aria-atomic="true">
        {msg && !fehler ? kasten : null}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true">
        {msg && fehler ? kasten : null}
      </div>
    </div>
  );
}
