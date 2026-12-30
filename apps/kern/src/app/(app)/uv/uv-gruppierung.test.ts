import { describe, expect, it } from "vitest";
import type { UvKonfliktErweitert } from "@fachwerk/fach";
import { gruppiereUvKonflikte, konfliktKategorie } from "./uv-gruppierung";

function beispielKonflikt(teil: Partial<UvKonfliktErweitert> & Pick<UvKonfliktErweitert, "konflikt_key" | "stufe" | "code">): UvKonfliktErweitert {
  return {
    text: "Beispiel",
    status: "offen",
    notiz: null,
    ...teil,
  };
}

describe("gruppiereUvKonflikte", () => {
  it("gruppiert gleichartige Blocker und zählt Statusanteile sauber", () => {
    const konflikte: UvKonfliktErweitert[] = [
      beispielKonflikt({
        konflikt_key: "UNBESETZTE_LERNGRUPPE|lg1|",
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        status: "offen",
      }),
      beispielKonflikt({
        konflikt_key: "UNBESETZTE_LERNGRUPPE|lg2|",
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        status: "in_klaerung",
      }),
      beispielKonflikt({
        konflikt_key: "UNBESETZTE_LERNGRUPPE|lg3|",
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        status: "geklaert_bleibt_so",
      }),
      beispielKonflikt({
        konflikt_key: "FACHFREMD|lg4|p1",
        stufe: "entscheiden",
        code: "FACHFREMD",
        status: "offen",
      }),
    ];

    const gruppen = gruppiereUvKonflikte(konflikte);
    expect(gruppen).toHaveLength(2);
    expect(gruppen[0]).toMatchObject({
      schluessel: "blocker::UNBESETZTE_LERNGRUPPE",
      titel: "Unbesetzte Lerngruppen",
      zaehler: { gesamt: 3, offen: 1, in_klaerung: 1, geklaert: 1 },
    });
    expect(gruppen[0]!.eintraege.map((e) => e.konflikt_key)).toEqual([
      "UNBESETZTE_LERNGRUPPE|lg1|",
      "UNBESETZTE_LERNGRUPPE|lg2|",
      "UNBESETZTE_LERNGRUPPE|lg3|",
    ]);
    expect(gruppen[1]).toMatchObject({
      schluessel: "entscheiden::FACHFREMD",
      titel: "Fachfremder Unterricht",
      zaehler: { gesamt: 1, offen: 1, in_klaerung: 0, geklaert: 0 },
    });
  });

  it("trennt SALDO_TOLERANZ nach Überdeckung/Unterdeckung und Stufe", () => {
    const ueberdeckung = beispielKonflikt({
      konflikt_key: "SALDO_TOLERANZ|2027/28-1|p1",
      stufe: "entscheiden",
      code: "SALDO_TOLERANZ",
    });
    const freieStdHinweis = beispielKonflikt({
      konflikt_key: "SALDO_UNTERDECKUNG|2027/28-1|p2",
      stufe: "hinweis",
      code: "SALDO_TOLERANZ",
    });
    const starkeUnterdeckung = beispielKonflikt({
      konflikt_key: "SALDO_UNTERDECKUNG|2027/28-1|p3",
      stufe: "entscheiden",
      code: "SALDO_TOLERANZ",
    });
    const halbjahresUeberdeckungHinweis = beispielKonflikt({
      konflikt_key: "SALDO_TOLERANZ|2027/28-1|p4",
      stufe: "hinweis",
      code: "SALDO_TOLERANZ",
    });

    const gruppen = gruppiereUvKonflikte([
      freieStdHinweis,
      ueberdeckung,
      starkeUnterdeckung,
      halbjahresUeberdeckungHinweis,
    ]);
    expect(gruppen.map((g) => [g.schluessel, g.titel])).toEqual([
      ["entscheiden::SALDO_TOLERANZ", "Deputatsüberdeckung außerhalb Toleranz"],
      ["entscheiden::SALDO_UNTERDECKUNG", "Starke Unterdeckung (freie Stunden)"],
      ["hinweis::SALDO_UNTERDECKUNG", "Freie Stunden / Halbjahresausgleich"],
      ["hinweis::SALDO_TOLERANZ", "Halbjahres-Überdeckung mit Jahresausgleich"],
    ]);
  });

  it("sortiert nach Schweregrad, offenen Gruppen vor geklärten und Größe", () => {
    const konflikte: UvKonfliktErweitert[] = [
      beispielKonflikt({
        konflikt_key: "DOPPELTE_SCHIENE|lg1|p1",
        stufe: "hinweis",
        code: "DOPPELTE_SCHIENE",
      }),
      beispielKonflikt({
        konflikt_key: "PERSON_ABWESEND|lg1|p1",
        stufe: "blocker",
        code: "PERSON_ABWESEND",
        status: "geklaert_bleibt_so",
      }),
      beispielKonflikt({
        konflikt_key: "SALDO_BLOCKER|2027/28-1|p1",
        stufe: "blocker",
        code: "SALDO_BLOCKER",
        status: "offen",
      }),
      beispielKonflikt({
        konflikt_key: "UNBESETZTE_LERNGRUPPE|lg1|",
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        status: "offen",
      }),
      beispielKonflikt({
        konflikt_key: "UNBESETZTE_LERNGRUPPE|lg2|",
        stufe: "blocker",
        code: "UNBESETZTE_LERNGRUPPE",
        status: "offen",
      }),
    ];

    const gruppen = gruppiereUvKonflikte(konflikte);
    expect(gruppen.map((g) => g.schluessel)).toEqual([
      "blocker::UNBESETZTE_LERNGRUPPE",
      "blocker::SALDO_BLOCKER",
      "blocker::PERSON_ABWESEND",
      "hinweis::DOPPELTE_SCHIENE",
    ]);
  });

  it("liefert für unbekannte Konfliktcodes einen lesbaren Rückfalltitel", () => {
    const kat = konfliktKategorie(
      beispielKonflikt({
        konflikt_key: "NEUER_PRUEFCODE|lg1|",
        stufe: "hinweis",
        code: "NEUER_PRUEFCODE",
      }),
    );
    expect(kat).toEqual({
      schluessel: "hinweis::NEUER_PRUEFCODE",
      art: "NEUER_PRUEFCODE",
      titel: "Weitere Punkte (NEUER PRUEFCODE)",
    });
  });
});
