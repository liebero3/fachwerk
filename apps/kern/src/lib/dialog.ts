"use client";

import { useEffect, useRef } from "react";

const BEDIENBAR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/** Kennzeichnet Bedienelemente außerhalb eines Dialogs, die per Tabulator erreichbar bleiben (Rückmeldung mit „Rückgängig“). */
export const NEBEN_DIALOG = "data-neben-dialog";

/** Offene Dialoge in der Reihenfolge des Öffnens; Tastatureingaben gelten nur dem obersten. */
const offene: HTMLElement[] = [];

const sichtbar = (el: HTMLElement) => el.offsetParent !== null || el === document.activeElement;

/**
 * Tastatur- und Fokusführung eines Dialogs: Fokus hinein, Tabulator bleibt im Dialog, Escape schließt,
 * danach steht der Fokus wieder auf dem auslösenden Element.
 */
export function useDialog(aktiv: boolean, onClose: () => void) {
  const ref = useRef<HTMLElement | null>(null);
  const schliessen = useRef(onClose);
  useEffect(() => {
    schliessen.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (!aktiv || !dialog) return;
    const ausloeser = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    offene.push(dialog);
    document.documentElement.style.overflow = "hidden";
    (dialog.querySelector<HTMLElement>("[data-autofokus]") ?? dialog).focus();

    function onKeyDown(e: KeyboardEvent) {
      if (!dialog || offene.at(-1) !== dialog) return;
      if (e.key === "Escape") {
        e.preventDefault();
        schliessen.current();
        return;
      }
      if (e.key !== "Tab") return;
      const ziele = [
        ...dialog.querySelectorAll<HTMLElement>(BEDIENBAR),
        ...document.querySelectorAll<HTMLElement>(`[${NEBEN_DIALOG}] button`),
      ].filter((el) => el.tabIndex >= 0 && sichtbar(el));
      if (ziele.length === 0) return;
      e.preventDefault();
      const stelle = ziele.indexOf(document.activeElement as HTMLElement);
      const naechste = e.shiftKey ? (stelle <= 0 ? ziele.length : stelle) - 1 : (stelle + 1) % ziele.length;
      ziele[naechste]!.focus();
    }
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      offene.splice(offene.indexOf(dialog), 1);
      if (offene.length === 0) document.documentElement.style.overflow = "";
      const ziel = ausloeser?.isConnected && ausloeser !== document.body ? ausloeser : document.getElementById("inhalt");
      ziel?.focus({ preventScroll: true });
    };
  }, [aktiv]);

  return ref;
}
