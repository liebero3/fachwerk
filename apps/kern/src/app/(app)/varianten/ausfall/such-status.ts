import type { AusfallErgebnis } from "@fachwerk/fach";

/** Statusmeldung zur Suchtiefe und Vollständigkeit für Schritt 3 der Ausfallrechnung. */
export function suchStatusHinweis(
  ergebnis: Pick<AusfallErgebnis, "suche" | "moeglichkeiten">,
): { warnung: boolean; text: string } {
  const { schritte, vollstaendig_bis: vollBis, max_zusatzwechsel: maxZusatz, abgebrochen } = ergebnis.suche;
  if (!abgebrochen) {
    return {
      warnung: false,
      text: `Vollständig gesucht (bis ${maxZusatz} zusätzliche Wechsel): Weniger offene Stunden sind mit diesen Angaben nicht möglich.`,
    };
  }
  const schritteText = `Die Suche wurde nach ${schritte.toLocaleString("de-DE")} Rechenschritten beendet.`;
  const beste = ergebnis.moeglichkeiten[0] ?? null;
  const alleVoll = ergebnis.moeglichkeiten.filter((m) => m.offene_lerngruppen.length === 0);
  const vollAbgedeckt = alleVoll.length > 0;
  const minFremd = beste?.fachfremd_ch ?? 0;
  const minZusatz = beste?.zusatzwechsel ?? 0;
  const minZusatzVoll = vollAbgedeckt ? Math.min(...alleVoll.map((m) => m.zusatzwechsel)) : 0;
  const alleQualVoll = alleVoll.filter((m) => m.fachfremd_ch === 0);
  const minZusatzQual = alleQualVoll.length > 0 ? Math.min(...alleQualVoll.map((m) => m.zusatzwechsel)) : null;
  const bisWechsel = (n: number) =>
    n === 0
      ? "ohne zusätzliche Wechsel"
      : `bis zu ${n} ${n === 1 ? "zusätzlichem Wechsel" : "zusätzlichen Wechseln"}`;

  if (vollBis >= maxZusatz) {
    let befund: string;
    if (!vollAbgedeckt) {
      befund = "Weniger offene Stunden sind mit diesen Angaben nicht möglich";
    } else if (minZusatzQual !== null && minZusatzVoll < minZusatzQual) {
      // Vollabdeckung existiert bereits mit weniger Wechseln (fachfremd);
      // die nachgewiesene Untergrenze gilt für die rein qualifizierte Vollabdeckung.
      befund = `Alle eingerechneten Lerngruppen sind abgedeckt (${
        minZusatzQual === 1
          ? "ohne fachfremden Einsatz ist das ohne zusätzlichen Wechsel nicht möglich"
          : `ohne fachfremden Einsatz reichen weniger als ${minZusatzQual} zusätzliche Wechsel nicht`
      })`;
    } else {
      const kMin = minZusatzQual ?? minZusatzVoll;
      befund = `Alle eingerechneten Lerngruppen sind abgedeckt${
        kMin === 1
          ? " (ohne zusätzlichen Wechsel ist das nicht möglich)"
          : kMin > 1
            ? ` (weniger als ${kMin} zusätzliche Wechsel reichen dafür nicht)`
            : ""
      }`;
    }
    return {
      warnung: false,
      text: `${schritteText} ${befund}; es kann höchstens noch Alternativen mit günstigerer Saldoverteilung geben, die hier fehlen.`,
    };
  }

  if (vollAbgedeckt) {
    const gruende: string[] = [];
    if (minFremd > 0) gruende.push("weniger fachfremden Stunden");
    if (vollBis + 1 < minZusatz) {
      gruende.push(
        minZusatzVoll < minZusatz
          ? minFremd === 0
            ? "weniger zusätzlichen Wechseln ohne fachfremden Einsatz"
            : "weniger zusätzlichen Wechseln bei gleichem fachfremden Anteil"
          : "weniger zusätzlichen Wechseln",
      );
    }
    gruende.push("günstigerer Saldoverteilung");
    const liste =
      gruende.length === 1
        ? gruende[0]!
        : `${gruende.slice(0, -1).join(", ")} oder ${gruende[gruende.length - 1]!}`;
    const bereich =
      vollBis >= 0 ? `${bisWechsel(vollBis)} wurde vollständig gesucht, darüber kann es` : "es kann";
    return {
      warnung: true,
      text: `${schritteText} Alle eingerechneten Lerngruppen sind abgedeckt; ${bereich} noch Möglichkeiten mit ${liste} geben, die hier fehlen.`,
    };
  }

  const bereich =
    vollBis >= 0
      ? `${vollBis === 0 ? "Ohne zusätzliche Wechsel" : `Bis zu ${vollBis} ${vollBis === 1 ? "zusätzlichem Wechsel" : "zusätzlichen Wechseln"}`} ist die geringste Zahl offener Stunden sicher gefunden; darüber kann es`
      : "Es kann";
  return {
    warnung: true,
    text: `${schritteText} ${bereich} Möglichkeiten mit weniger offenen Stunden geben, die hier fehlen.`,
  };
}
