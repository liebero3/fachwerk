"use client";

import { useEffect, useId } from "react";

const FRAGE = "Es gibt Eingaben, die noch nicht gespeichert sind. Trotzdem fortfahren und die Eingaben verwerfen?";

/** Kennungen der Formulare mit nicht gespeicherten Eingaben. */
const offen = new Set<string>();

/** Fragt nach, bevor nicht gespeicherte Eingaben verloren gehen; ohne solche Eingaben sofort `true`. */
export const darfVerwerfen = (ungespeichert = offen.size > 0) => !ungespeichert || window.confirm(FRAGE);

function vorEntladen(e: BeforeUnloadEvent) {
  e.preventDefault();
}

export interface LinkPruefung {
  origin: string;
  pathname: string;
  search: string;
  hash: string;
  target?: string;
  download?: boolean;
  neuesFenster?: boolean;
}

/** Prüft, ob ein Linkklick die aktuelle Ansicht verlässt (statt z. B. zu `#inhalt` zu springen). */
export function verlaesstSeite(
  link: LinkPruefung,
  aktuell: Pick<Location, "origin" | "pathname" | "search">,
): boolean {
  if (link.target === "_blank" || link.download || link.neuesFenster) return false;
  if (link.origin !== aktuell.origin) return false;
  if (link.pathname === aktuell.pathname && link.search === aktuell.search && Boolean(link.hash)) return false;
  return true;
}

/** Links innerhalb der Anwendung lösen kein `beforeunload` aus und werden deshalb eigens abgefragt. */
function vorLink(e: MouseEvent) {
  const link = (e.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return;
  const pruefung: LinkPruefung = {
    origin: link.origin,
    pathname: link.pathname,
    search: link.search,
    hash: link.hash,
    target: link.target,
    download: link.hasAttribute("download"),
    neuesFenster: e.ctrlKey || e.metaKey || e.shiftKey,
  };
  if (!verlaesstSeite(pruefung, window.location)) return;
  if (darfVerwerfen()) return;
  e.preventDefault();
  e.stopPropagation();
}

/** Schützt Eingaben beim Verlassen der Seite, solange `ungespeichert` gilt. */
export function useUngespeichert(ungespeichert: boolean) {
  const kennung = useId();
  useEffect(() => {
    if (!ungespeichert) return;
    if (offen.size === 0) {
      window.addEventListener("beforeunload", vorEntladen);
      document.addEventListener("click", vorLink, true);
    }
    offen.add(kennung);
    return () => {
      offen.delete(kennung);
      if (offen.size > 0) return;
      window.removeEventListener("beforeunload", vorEntladen);
      document.removeEventListener("click", vorLink, true);
    };
  }, [ungespeichert, kennung]);
}
