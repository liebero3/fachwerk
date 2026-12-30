import fs from "node:fs";
import path from "node:path";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { openFachwerkDb } from "@fachwerk/schema";
import {
  berechneAusfall,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  type AusfallErgebnis,
  type AusfallFolgen,
  type AusfallMoeglichkeit,
} from "@fachwerk/fach";
import { suchStatusHinweis } from "./such-status";
import { Umbesetzungsliste } from "./Umbesetzungsliste";

// Vitest nutzt ohne React-Plugin das klassische JSX-Transform in Umbesetzungsliste.tsx.
(globalThis as { React?: typeof React }).React = React;

function moeglichkeit(
  schluessel: string,
  offen_ch: number,
  fachfremd_ch: number,
  zusatzwechsel: number,
  offene_lerngruppen: string[] = offen_ch > 0 ? ["LG_OFFEN"] : [],
): AusfallMoeglichkeit {
  return {
    schluessel,
    offen_ch,
    fachfremd_ch,
    zusatzwechsel,
    saldo_abweichung_ch: 0,
    wechsel: [],
    offene_lerngruppen,
    beteiligte: [],
  };
}

describe("suchStatusHinweis", () => {
  it("meldet vollständige Suche ohne Warnung", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 1200, vollstaendig_bis: 6, max_zusatzwechsel: 6, abgebrochen: false },
      moeglichkeiten: [moeglichkeit("a", 0, 0, 1)],
    });
    expect(h.warnung).toBe(false);
    expect(h.text).toContain("Vollständig gesucht (bis 6 zusätzliche Wechsel)");
  });

  it("behauptet bei fachfremd=true und bereits vorhandener 0-Wechsel-Vollabdeckung nicht, dass weniger als 2 Wechsel nicht reichen", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 154714, vollstaendig_bis: 6, max_zusatzwechsel: 6, abgebrochen: true },
      moeglichkeiten: [
        moeglichkeit("qual2", 0, 0, 2),
        moeglichkeit("fremd0", 0, 500, 0),
      ],
    });
    expect(h.warnung).toBe(false);
    expect(h.text).not.toContain("(weniger als 2 zusätzliche Wechsel reichen dafür nicht)");
    expect(h.text).toContain("ohne fachfremden Einsatz reichen weniger als 2 zusätzliche Wechsel nicht");
  });

  it("nennt bei rein qualifizierter Mindestwechselzahl ohne fachfremde Abdeckung die direkte Untergrenze", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 90000, vollstaendig_bis: 6, max_zusatzwechsel: 6, abgebrochen: true },
      moeglichkeiten: [moeglichkeit("qual2", 0, 0, 2)],
    });
    expect(h.warnung).toBe(false);
    expect(h.text).toContain("weniger als 2 zusätzliche Wechsel reichen dafür nicht");
  });

  it("behauptet nach vollständig gesuchter Stufe 0 bei minZusatz=1 keine möglichen Lösungen mit weniger Wechseln", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 200000, vollstaendig_bis: 0, max_zusatzwechsel: 6, abgebrochen: true },
      moeglichkeiten: [
        moeglichkeit("fremd1", 0, 200, 1),
        moeglichkeit("fremd0", 0, 500, 0),
      ],
    });
    expect(h.warnung).toBe(true);
    expect(h.text).toContain("weniger fachfremden Stunden");
    expect(h.text).not.toContain("weniger zusätzlichen Wechseln");
  });

  it("differenziert bei unvollständiger Zwischenstufe mit fachfremder 0-Wechsel-Vollabdeckung auf rein qualifizierte Wechsel", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 200000, vollstaendig_bis: 0, max_zusatzwechsel: 6, abgebrochen: true },
      moeglichkeiten: [
        moeglichkeit("qual2", 0, 0, 2),
        moeglichkeit("fremd0", 0, 500, 0),
      ],
    });
    expect(h.warnung).toBe(true);
    expect(h.text).toContain("weniger zusätzlichen Wechseln ohne fachfremden Einsatz");
  });

  it("präzisiert bei fachfremder 0-Wechsel-Vollabdeckung und verbliebenem fachfremdem Anteil die Wechsel-Aussage", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 200000, vollstaendig_bis: 0, max_zusatzwechsel: 6, abgebrochen: true },
      moeglichkeiten: [
        moeglichkeit("fremd2", 0, 200, 2),
        moeglichkeit("fremd1", 0, 300, 1),
        moeglichkeit("fremd0", 0, 600, 0),
      ],
    });
    expect(h.warnung).toBe(true);
    expect(h.text).toContain("weniger zusätzlichen Wechseln bei gleichem fachfremden Anteil");
  });

  it("meldet bei auf 0 ch gerundeter offener Lerngruppe keine vollständige Abdeckung", () => {
    const h = suchStatusHinweis({
      suche: { schritte: 50000, vollstaendig_bis: 6, max_zusatzwechsel: 6, abgebrochen: true },
      moeglichkeiten: [moeglichkeit("teil", 0, 0, 0, ["LG_1"])],
    });
    expect(h.text).not.toContain("Alle eingerechneten Lerngruppen sind abgedeckt");
    expect(h.text).toContain("Weniger offene Stunden sind mit diesen Angaben nicht möglich");
  });

  it("widerspricht auf der Musterschule (2026/27-1, P_024, fachfremd=true) nicht den 0-Wechsel-Vollabdeckungen", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const jsonPath = path.resolve(process.cwd(), "musterschule/musterschule.json");
      importiereMusterschuleJson(conn, JSON.parse(fs.readFileSync(jsonPath, "utf-8")));
      const abzug = ladePlanAbzugAusDb(conn.db);
      const erg = berechneAusfall(abzug, {
        plan_id: "2026/27-1",
        person_id: "P_024",
        gilt_ab: "2026-08-01",
        gilt_bis: "2027-01-31",
        obergrenze: "toleranz",
        fachfremd: true,
        max_schritte: 200_000,
      });
      const h = suchStatusHinweis(erg);
      expect(erg.moeglichkeiten.some((m) => m.offen_ch === 0 && m.zusatzwechsel === 0)).toBe(true);
      expect(h.text).not.toContain("(weniger als 2 zusätzliche Wechsel reichen dafür nicht)");
      expect(h.text).toContain("ohne fachfremden Einsatz reichen weniger als 2 zusätzliche Wechsel nicht");
    } finally {
      conn.sqlite.close();
    }
  });
});

describe("Umbesetzungsliste", () => {
  const basisErgebnis = {
    plan_id: "2026/27-1",
    halbjahr: "2026/27-1",
    plan_art: "gültig",
    gilt_ab: "2026-08-01",
    gilt_bis: "2027-01-31",
    person: { person_id: "P_001", kuerzel: "HOF", name: "Hofmann", vorname: "Anna" },
    lerngruppen: [],
  } as unknown as AusfallErgebnis;

  const basisFolgen = {
    moeglichkeit: moeglichkeit("a", 0, 0, 0),
    aenderungen: [],
    entfallende_doppelbesetzungen: [],
    offene: [],
    abschnitte: [{ gilt_ab: "2026-08-01", gilt_bis: "2027-01-31", halbjahr: "2026/27-1" }],
    personen: [],
  } as unknown as AusfallFolgen;

  it("zeigt das Übungsdaten-Banner im Übungsmodus", () => {
    const html = renderToStaticMarkup(
      createElement(Umbesetzungsliste, {
        ergebnis: basisErgebnis,
        folgen: basisFolgen,
        uebungsdatenAktiv: true,
      }),
    );
    expect(html).toContain("ÜBUNGSDATEN – KEIN PRODUKTIVBESTAND");
  });

  it("blendet das Übungsdaten-Banner im Produktivbetrieb aus", () => {
    const html = renderToStaticMarkup(
      createElement(Umbesetzungsliste, {
        ergebnis: basisErgebnis,
        folgen: basisFolgen,
        uebungsdatenAktiv: false,
      }),
    );
    expect(html).not.toContain("ÜBUNGSDATEN");
  });
});
