"use client";

import { useState, type ChangeEvent } from "react";
import type { Statusmeldung } from "@/components/ui";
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
  /** Folgeschritte nach dem Erfolg; die Sperre bleibt bis zum Ende bestehen. */
  danach?: (daten: T) => void | Promise<void>;
}

/** Sendet Aktionen an eine Kern-API und führt dazu Sperre (`busy`) und Meldungszeile (`msg`). */
export function useAktion() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Statusmeldung | null>(null);

  async function sende<T = Record<string, unknown>>(url: string, body: unknown, opt: AktionOptionen<T> = {}) {
    setBusy(true);
    setMsg(null);
    try {
      const erg = await sendeJson<T>(url, body, opt);
      if (!erg.ok) {
        setMsg({ type: "err", text: erg.error });
        return null;
      }
      if (opt.erfolg) {
        setMsg({ type: "ok", text: typeof opt.erfolg === "string" ? opt.erfolg : opt.erfolg(erg.data) });
      }
      await opt.danach?.(erg.data);
      return erg.data;
    } finally {
      setBusy(false);
    }
  }

  return { busy, setBusy, msg, setMsg, sende };
}

/** Dezimalzahl mit Komma oder Punkt; Unlesbares zählt als 0. */
export const alsZahl = (text: string) => Number.parseFloat(text.replace(",", ".")) || 0;
