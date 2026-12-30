"use client";

import { useRef, useState, type ChangeEvent } from "react";
import type { RueckmeldungText } from "@/components/Rueckmeldung";
import { sendeJson } from "./api-client";

type Eingabe = ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>;
type Felder<T, W> = { [K in keyof T]-?: T[K] extends W ? K : never }[keyof T];

/** Formularwerte als ein Objekt; `feld` und `haken` liefern die Anschlüsse für Eingaben und Kontrollkästchen. */
export function useFormular<T extends object>(anfang: T | (() => T)) {
  const [werte, setWerte] = useState<T>(anfang);
  const setze = (teil: Partial<T>) => setWerte((alt) => ({ ...alt, ...teil }));
  const feld = (name: Felder<T, string>) => ({
    value: werte[name] as string,
    onChange: (e: Eingabe) => setze({ [name]: e.target.value } as Partial<T>),
  });
  const haken = (name: Felder<T, boolean>) => ({
    checked: werte[name] as boolean,
    onChange: (e: ChangeEvent<HTMLInputElement>) => setze({ [name]: e.target.checked } as Partial<T>),
  });
  return { werte, setze, feld, haken };
}

interface AktionOptionen<T> {
  method?: "POST" | "PATCH" | "DELETE";
  /** Meldung, wenn der Server keinen Fehlertext liefert. */
  fallback?: string;
  /** Erfolgsmeldung; ohne Angabe bleibt die Meldungszeile leer. */
  erfolg?: string | ((daten: T) => string);
  /** Gegenaktion zur Erfolgsmeldung; `null`, wenn sich die Aktion nicht zurücknehmen lässt. */
  rueckgaengig?: (daten: T) => (() => unknown) | null;
  /** Folgeschritte nach dem Erfolg; die Sperre bleibt bis zum Ende bestehen. */
  danach?: (daten: T) => void | Promise<void>;
}

/** Sendet Aktionen an eine Kern-API und führt dazu Sperre (`busy`) und Meldungszeile (`msg`). */
export function useAktion() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<RueckmeldungText | null>(null);
  const offenRef = useRef(0);

  async function sende<T = Record<string, unknown>>(url: string, body: unknown, opt: AktionOptionen<T> = {}) {
    offenRef.current += 1;
    setBusy(true);
    setMsg(null);
    try {
      const erg = await sendeJson<T>(url, body, opt);
      if (!erg.ok) {
        setMsg({ type: "err", text: erg.error });
        return null;
      }
      try {
        await opt.danach?.(erg.data);
      } catch {
        setMsg({ type: "err", text: "Gespeichert, aber die Anzeige ist nicht aktuell. Bitte die Seite neu laden." });
        return erg.data;
      }
      if (opt.erfolg) {
        setMsg({
          type: "ok",
          text: typeof opt.erfolg === "string" ? opt.erfolg : opt.erfolg(erg.data),
          rueckgaengig: opt.rueckgaengig?.(erg.data) ?? undefined,
        });
      }
      return erg.data;
    } finally {
      offenRef.current = Math.max(0, offenRef.current - 1);
      if (offenRef.current === 0) setBusy(false);
    }
  }

  return { busy, setBusy, msg, setMsg, sende };
}

/** Dezimalzahl mit Komma oder Punkt; Unlesbares zählt als 0. */
export const alsZahl = (text: string) => Number.parseFloat(text.replace(",", ".")) || 0;
