import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fach_extern, openFachwerkDb } from "@fachwerk/schema";
import {
  EBENE_ENTSCHEIDUNG,
  EBENE_VORBELEGUNG,
  EBENE_VORSCHLAG,
  erzeugeUntisGpu002Export,
  Fachfehler,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  UNTIS_GPU002_SPALTEN,
  wendeDeltaVarianteAn,
  type PlanAbzug,
} from "./index.ts";

const musterschuleRaw = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

/**
 * Strenger RFC-4180-Semikolon-CSV-Parser als Gegenprobe für `GPU002.txt`.
 * Prüft Anführungszeichen-Escaping (`""`), ungeschlossene Strings und liefert zeilenweise Zellen.
 */
function parseSemicolonCsv(csv: string): string[][] {
  if (csv === "") return [];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let i = 0;

  while (i < csv.length) {
    const ch = csv[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csv[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        field += ch;
        i += 1;
      }
      continue;
    }

    if (ch === '"' && field === "") {
      inQuotes = true;
      i += 1;
    } else if (ch === ";") {
      row.push(field);
      field = "";
      i += 1;
    } else if (ch === "\r" || ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (ch === "\r" && csv[i + 1] === "\n") i += 2;
      else i += 1;
    } else {
      field += ch;
      i += 1;
    }
  }
  if (inQuotes) {
    throw new Error("Ungeschlossenes Anführungszeichen in CSV.");
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Baut einen minimalen, vollständigen PlanAbzug für gezielte Einheitstests. */
function basisAbzug(overrides: Partial<PlanAbzug> = {}): PlanAbzug {
  return {
    planstaende: [
      {
        plan_id: "2027/28-1",
        halbjahr: "2027/28-1",
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        art: "Planung",
        bezeichnung: "Planung 2027/28 1. HJ",
        basis_plan_id: null,
        partner_plan_id: "2027/28-2",
        anrechnungskontingent_ch: 0,
        leitungszeit_ch: 0,
      },
      {
        plan_id: "2027/28-2",
        halbjahr: "2027/28-2",
        gilt_ab: "2028-02-01",
        gilt_bis: "2028-07-31",
        art: "Planung",
        bezeichnung: "Planung 2027/28 2. HJ",
        basis_plan_id: null,
        partner_plan_id: "2027/28-1",
        anrechnungskontingent_ch: 0,
        leitungszeit_ch: 0,
      },
    ],
    faecher: [
      { fach_id: "F_D", kuerzel: "D", bezeichnung: "Deutsch", faechergruppe: "Deutsch", aktiv: true },
      { fach_id: "F_F", kuerzel: "F", bezeichnung: "Französisch", faechergruppe: "Fremdsprachen", aktiv: true },
      { fach_id: "F_PH", kuerzel: "PH", bezeichnung: "Physik", faechergruppe: "MINT", aktiv: true },
      { fach_id: "F_CH", kuerzel: "CH", bezeichnung: "Chemie", faechergruppe: "MINT", aktiv: true },
    ],
    fach_extern: [
      { quelle: "SVWS", svws_fach_krz: "DE", fach_id: "F_D", statistik_krz: "D" },
      { quelle: "SVWS", svws_fach_krz: "F6", fach_id: "F_F", statistik_krz: "F" },
    ],
    personen: [
      {
        person_id: "P_1",
        kuerzel: "HOF",
        name: "Hoffmann",
        vorname: "Alex",
        personalgruppe: "Lehrkraft",
        dienstherr: "Land",
        status: "Lebenszeit",
        amt: "StR",
        befristet_bis: null,
        abgang_voraussichtlich: "2030-07-31",
        abgang_art: "Ruhestand",
        abgang_sicherheit: "angekündigt",
        ist_platzhalter: false,
      },
      {
        person_id: "P_2",
        kuerzel: "KLE",
        name: "Klein",
        vorname: "Berta",
        personalgruppe: "Lehrkraft",
        dienstherr: "Land",
        status: "Lebenszeit",
        amt: "OStR",
        befristet_bis: null,
        abgang_voraussichtlich: null,
        abgang_art: null,
        abgang_sicherheit: null,
        ist_platzhalter: false,
      },
      {
        person_id: "P_NN",
        kuerzel: "NN-CH",
        name: "N. N. (Planstelle Chemie)",
        vorname: "",
        personalgruppe: "Lehrkraft",
        dienstherr: "Land",
        status: null,
        amt: null,
        befristet_bis: null,
        abgang_voraussichtlich: null,
        abgang_art: null,
        abgang_sicherheit: null,
        ist_platzhalter: true,
      },
    ],
    kapazitaeten: [],
    qualifikationen: [],
    person_qualifikationen: [],
    aufgaben: [
      {
        aufgabe_id: "A_D_S1",
        bezeichnung: "Unterricht D Sek I",
        art: "Unterricht",
        funktionsart: null,
        gvp_bereich: null,
        gvp_sortierung: null,
        fach_id: "F_D",
        stufe: "Sek I",
        ziel_id: null,
        besetzung_durch: null,
        fuehrende_quelle: "SVWS",
      },
      {
        aufgabe_id: "A_D_S2",
        bezeichnung: "Unterricht D Sek II",
        art: "Unterricht",
        funktionsart: null,
        gvp_bereich: null,
        gvp_sortierung: null,
        fach_id: "F_D",
        stufe: "Sek II",
        ziel_id: null,
        besetzung_durch: null,
        fuehrende_quelle: "SVWS",
      },
      {
        aufgabe_id: "A_F_S1",
        bezeichnung: "Unterricht F Sek I",
        art: "Unterricht",
        funktionsart: null,
        gvp_bereich: null,
        gvp_sortierung: null,
        fach_id: "F_F",
        stufe: "Sek I",
        ziel_id: null,
        besetzung_durch: null,
        fuehrende_quelle: "SVWS",
      },
      {
        aufgabe_id: "A_PH_S1",
        bezeichnung: "Unterricht PH Sek I",
        art: "Unterricht",
        funktionsart: null,
        gvp_bereich: null,
        gvp_sortierung: null,
        fach_id: "F_PH",
        stufe: "Sek I",
        ziel_id: null,
        besetzung_durch: null,
        fuehrende_quelle: "SVWS",
      },
      {
        aufgabe_id: "A_CH_S1",
        bezeichnung: "Unterricht CH Sek I",
        art: "Unterricht",
        funktionsart: null,
        gvp_bereich: null,
        gvp_sortierung: null,
        fach_id: "F_CH",
        stufe: "Sek I",
        ziel_id: null,
        besetzung_durch: null,
        fuehrende_quelle: "SVWS",
      },
    ],
    voraussetzungen: [],
    bedarfe: [],
    stundentafeln: [],
    jahrgangsgerueste: [],
    einsaetze: [],
    lerngruppen: [],
    zuteilungen: [],
    wuensche: [],
    variante_aenderungen: [],
    ...overrides,
  };
}

describe("@fachwerk/fach – Stufe 2b (Weg 2: Untis GPU002.txt)", () => {
  it("erzeugt exakt 46 Spalten nach UntisGPU002.java ohne Kopfzeile, nutzt svws_fach_krz im Klassenverband und svws_kurzbez bei Kursen", () => {
    expect(UNTIS_GPU002_SPALTEN).toHaveLength(46);

    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_KV",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 28,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_KV_FALLBACK",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "6",
          bezeichnung: "6b",
          klassen_kuerzel: null,
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 26,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_KURS",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S2",
          jahrgang: "Q1",
          bezeichnung: "Q1 Deutsch LK 1",
          svws_kurzbez: "D-LK1",
          kursart: "Leistungskurs",
          wochenstunden_ch: 500,
          schuelerzahl: 21,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: "Q1-B1",
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_KURS_FALLBACK",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S2",
          jahrgang: "Q2",
          bezeichnung: "Q2 GK2",
          svws_kurzbez: null,
          kursart: "Grundkurs",
          wochenstunden_ch: 300,
          schuelerzahl: null,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: "Q2-B3",
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_KV",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_KV_FALLBACK",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_KURS",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 500,
          deputat_stunden_ch: 500,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_KURS_FALLBACK",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    expect(res.zeilenAnzahl).toBe(4);
    expect(res.lerngruppenAnzahl).toBe(4);
    expect(res.dateiname).toBe("GPU002-2027-28-1.txt");

    // Keine Kopfzeile, jede Zeile exakt 46 Spalten
    const rows = parseSemicolonCsv(res.csvText);
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      expect(r).toHaveLength(46);
    }

    // 1. Klassenverband mit fach_extern (`DE`) und klassen_kuerzel (`05A`)
    expect(rows[0]![0]).toBe("1");
    expect(rows[0]![1]).toBe("4");
    expect(rows[0]![2]).toBe("4");
    expect(rows[0]![3]).toBe("4");
    expect(rows[0]![4]).toBe("05A");
    expect(rows[0]![5]).toBe("HOF");
    expect(rows[0]![6]).toBe("DE");
    expect(rows[0]![9]).toBe("28");
    expect(rows[0]![14]).toBe("20270801");
    expect(rows[0]![15]).toBe("20280731");
    expect(rows[0]![17]).toBe("Klassenverband");
    expect(rows[0]![20]).toBe("");

    // 2. Klassenverband ohne fach_extern -> Fallback auf fach.kuerzel (`PH`) + Warnung
    expect(rows[1]![0]).toBe("2");
    expect(rows[1]![4]).toBe("6b");
    expect(rows[1]![6]).toBe("PH");
    expect(
      res.warnungen.some((w) => w.typ === "fach_kuerzel_fallback" && w.lerngruppe_id === "LG_KV_FALLBACK"),
    ).toBe(true);
    expect(res.warnungen.some((w) => w.lerngruppe_id === "LG_KV")).toBe(false);

    // 3. Kurs mit svws_kurzbez (`D-LK1`) und Jahrgang (`Q1`)
    expect(rows[2]![0]).toBe("3");
    expect(rows[2]![1]).toBe("5");
    expect(rows[2]![4]).toBe("Q1");
    expect(rows[2]![5]).toBe("HOF");
    expect(rows[2]![6]).toBe("D-LK1");
    expect(rows[2]![9]).toBe("21");
    expect(rows[2]![17]).toBe("Leistungskurs");
    expect(rows[2]![20]).toBe("Q1-B1");
    expect(res.warnungen.some((w) => w.lerngruppe_id === "LG_KURS")).toBe(false);

    // 4. Kurs ohne svws_kurzbez -> Fallback bezieht Fachkürzel ein (`D-Q2 GK2`) + Warnung mit Fachkürzel
    expect(rows[3]![0]).toBe("4");
    expect(rows[3]![4]).toBe("Q2");
    expect(rows[3]![6]).toBe("D-Q2 GK2");
    expect(rows[3]![9]).toBe("");
    expect(rows[3]![20]).toBe("Q2-B3");
    const kursWarnung = res.warnungen.find(
      (w) => w.typ === "kurs_kurzbez_fallback" && w.lerngruppe_id === "LG_KURS_FALLBACK",
    );
    expect(kursWarnung).toBeDefined();
    expect(kursWarnung!.bezeichnung).toBe("Q2 GK2 · D");
  });

  it("bildet Epochen (1./2. HJ), unterjährige Wechsel und Ebenen-Überlagerung exakt als JJJJMMTT ab", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_EP1",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "8",
          bezeichnung: "8a",
          klassen_kuerzel: "08A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 25,
          gilt_in: "nur 1. HJ",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_EP2",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "8",
          bezeichnung: "8b",
          klassen_kuerzel: "08B",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 24,
          gilt_in: "nur 2. HJ",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_WECHSEL",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "7",
          bezeichnung: "7a",
          klassen_kuerzel: "07A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 27,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_EP1",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_EP2",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2028-02-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        // Vorschlag ganzjährig P_1, aber Entscheidung überschreibt ab 01.11. mit P_2
        {
          lerngruppe_id: "LG_WECHSEL",
          person_id: "P_1",
          ebene: EBENE_VORSCHLAG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_WECHSEL",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-11-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    const rows = parseSemicolonCsv(res.csvText);
    expect(rows).toHaveLength(4);
    expect(res.lerngruppenAnzahl).toBe(3);

    // 07A: zwei Zeitscheiben (Aug–Okt HOF, Nov–Jul KLE)
    const wechselZeilen = rows.filter((r) => r[4] === "07A");
    expect(wechselZeilen).toHaveLength(2);
    expect(wechselZeilen[0]![5]).toBe("HOF");
    expect(wechselZeilen[0]![14]).toBe("20270801");
    expect(wechselZeilen[0]![15]).toBe("20271031");
    expect(wechselZeilen[1]![5]).toBe("KLE");
    expect(wechselZeilen[1]![14]).toBe("20271101");
    expect(wechselZeilen[1]![15]).toBe("20280731");
    expect(wechselZeilen[0]![0]).not.toBe(wechselZeilen[1]![0]);

    // 08A (nur 1. HJ): 20270801–20280131
    const ep1 = rows.find((r) => r[4] === "08A")!;
    expect(ep1[14]).toBe("20270801");
    expect(ep1[15]).toBe("20280131");

    // 08B (nur 2. HJ): 20280201–20280731
    const ep2 = rows.find((r) => r[4] === "08B")!;
    expect(ep2[14]).toBe("20280201");
    expect(ep2[15]).toBe("20280731");
  });

  it("vergibt bei Doppelbesetzungen dieselbe idUnterricht mit wochenstundenKlasse = 0 auf der Folgezeile", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_DOP",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 28,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_SOLO",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5b",
          klassen_kuerzel: "05B",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 26,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_DOP",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_DOP",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
        },
        {
          lerngruppe_id: "LG_SOLO",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    const rows = parseSemicolonCsv(res.csvText);
    expect(rows).toHaveLength(3);
    expect(res.lerngruppenAnzahl).toBe(2);

    // 05A Hauptbesetzung + Zusatzkraft teilen idUnterricht = 1
    expect(rows[0]![0]).toBe("1");
    expect(rows[0]![1]).toBe("4");
    expect(rows[0]![2]).toBe("4"); // wochenstundenKlasse = wochenstunden
    expect(rows[0]![3]).toBe("4");
    expect(rows[0]![5]).toBe("HOF");
    expect(rows[0]![9]).toBe("28");

    expect(rows[1]![0]).toBe("1");
    expect(rows[1]![1]).toBe("2");
    expect(rows[1]![2]).toBe("0"); // wochenstundenKlasse = 0 auf Zusatzkraft!
    expect(rows[1]![3]).toBe("2");
    expect(rows[1]![5]).toBe("KLE");
    expect(rows[1]![9]).toBe("");

    // Nächste Lerngruppe erhält fortlaufend idUnterricht = 2
    expect(rows[2]![0]).toBe("2");
    expect(rows[2]![4]).toBe("05B");
    expect(rows[2]![2]).toBe("4");
  });

  it("ordnet zeitlich verkürzte Doppelbesetzungen dem passenden Unterricht zu und erkennt unterjährige unbesetzte Lücken", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_TEIL_DOP",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 27,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_LUECKE",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "6",
          bezeichnung: "6a",
          klassen_kuerzel: "06A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 25,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_TEIL_DOP",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_TEIL_DOP",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
        },
        // 06A nur im 1. HJ besetzt -> 2. HJ ist unbesetzte Lücke
        {
          lerngruppe_id: "LG_LUECKE",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    const rows = parseSemicolonCsv(res.csvText);
    expect(rows).toHaveLength(4);

    // 05A: Haupt ganzjährig + Doppel nur 1. HJ teilen idUnterricht = 1
    expect(rows[0]![0]).toBe("1");
    expect(rows[0]![14]).toBe("20270801");
    expect(rows[0]![15]).toBe("20280731");
    expect(rows[1]![0]).toBe("1");
    expect(rows[1]![2]).toBe("0");
    expect(rows[1]![14]).toBe("20270801");
    expect(rows[1]![15]).toBe("20280131");

    // 06A: 1. HJ HOF, 2. HJ unbesetzt + Warnung
    expect(rows[2]![4]).toBe("06A");
    expect(rows[2]![5]).toBe("HOF");
    expect(rows[2]![14]).toBe("20270801");
    expect(rows[2]![15]).toBe("20280131");
    expect(rows[3]![4]).toBe("06A");
    expect(rows[3]![5]).toBe("");
    expect(rows[3]![14]).toBe("20280201");
    expect(rows[3]![15]).toBe("20280731");
    expect(res.warnungen.some((w) => w.typ === "unbesetzt" && w.lerngruppe_id === "LG_LUECKE")).toBe(true);

    // Mit nurBesetzte = true fällt die 2.-HJ-Lücke weg, die besetzte 1.-HJ-Scheibe bleibt
    const resBesetzt = erzeugeUntisGpu002Export(abzug, "2027/28-1", { nurBesetzte: true });
    expect(resBesetzt.zeilenAnzahl).toBe(3);
    expect(resBesetzt.ausgelassenUnbesetzt).toBe(1);
  });

  it("rundet gebrochene Wochen- und Deputatsstunden ganzzahlig und erzeugt explizite gebrochene_stunden-Warnung mit Verweis auf Weg 1", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_HALB",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a Förder",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 150, // 1,5 Std.
          schuelerzahl: 14,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_DEP_HALB",
          plan_id: "2027/28-1",
          aufgabe_id: "A_F_S1",
          jahrgang: "7",
          bezeichnung: "7 F1",
          svws_kurzbez: "F6-K1",
          kursart: "Wahlpflichtkurs",
          wochenstunden_ch: 200,
          schuelerzahl: 18,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: "FS2-7",
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_HALB",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 150,
          deputat_stunden_ch: 150,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_DEP_HALB",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 50, // 0,5 Std. Deputat
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    const rows = parseSemicolonCsv(res.csvText);
    expect(rows).toHaveLength(2);

    // 1,5 -> 2 (ganzzahlig!)
    expect(rows[0]![1]).toBe("2");
    expect(rows[0]![2]).toBe("2");
    expect(rows[0]![3]).toBe("2");

    // 2,0 Wochenstunden, 0,5 Deputat -> 2 / 2 / 1 (ganzzahlig!)
    expect(rows[1]![1]).toBe("2");
    expect(rows[1]![2]).toBe("2");
    expect(rows[1]![3]).toBe("1");

    const bruchWarnungen = res.warnungen.filter((w) => w.typ === "gebrochene_stunden");
    expect(bruchWarnungen).toHaveLength(2);
    for (const w of bruchWarnungen) {
      expect(w.hinweis).toContain("gerundet");
      expect(w.hinweis).toContain("Weg 1");
    }
    expect(bruchWarnungen.find((w) => w.lerngruppe_id === "LG_DEP_HALB")!.hinweis).toContain("0,5 Std.");
  });

  it("behandelt Platzhalter, unbesetzte Lerngruppen und Filteroptionen (nurBesetzte, ohnePlatzhalter) sauber", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_OK",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 27,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_PLATZ",
          plan_id: "2027/28-1",
          aufgabe_id: "A_CH_S1",
          jahrgang: "7",
          bezeichnung: "7a",
          klassen_kuerzel: "07A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 26,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_UNBES",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "8",
          bezeichnung: "8a",
          klassen_kuerzel: "08A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 25,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_OK",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_PLATZ",
          person_id: "P_NN",
          ebene: EBENE_VORBELEGUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
      ],
    });

    // Standard: alle 3 exportiert, unbesetzt mit leerem Lehrer + Warnung, Platzhalter mit Kürzel + Warnung
    const standard = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    const stdRows = parseSemicolonCsv(standard.csvText);
    expect(stdRows).toHaveLength(3);
    expect(stdRows.find((r) => r[4] === "08A")![5]).toBe("");
    expect(stdRows.find((r) => r[4] === "07A")![5]).toBe("NN-CH");
    expect(standard.warnungen.some((w) => w.typ === "unbesetzt" && w.lerngruppe_id === "LG_UNBES")).toBe(true);
    expect(standard.warnungen.some((w) => w.typ === "platzhalter" && w.lerngruppe_id === "LG_PLATZ")).toBe(true);

    // nurBesetzte = true: unbesetzt ausgelassen, Platzhalter bleibt
    const nurBesetzt = erzeugeUntisGpu002Export(abzug, "2027/28-1", { nurBesetzte: true });
    expect(nurBesetzt.zeilenAnzahl).toBe(2);
    expect(nurBesetzt.ausgelassenUnbesetzt).toBe(1);
    expect(nurBesetzt.warnungen.some((w) => w.typ === "unbesetzt")).toBe(false);
    expect(nurBesetzt.warnungen.some((w) => w.typ === "platzhalter")).toBe(true);

    // ohnePlatzhalter = true: Platzhalter ausgelassen (nicht als unbesetzt umgedeutet), unbesetzt bleibt
    const ohnePlatz = erzeugeUntisGpu002Export(abzug, "2027/28-1", { ohnePlatzhalter: true });
    expect(ohnePlatz.zeilenAnzahl).toBe(2);
    expect(ohnePlatz.ausgelassenPlatzhalter).toBe(1);
    expect(ohnePlatz.csvText).not.toContain("NN-CH");
    expect(ohnePlatz.warnungen.some((w) => w.typ === "platzhalter")).toBe(false);
    expect(ohnePlatz.warnungen.some((w) => w.typ === "unbesetzt")).toBe(true);

    // Beide Schalter aktiv: nur 1 regulär besetzte Zeile
    const beide = erzeugeUntisGpu002Export(abzug, "2027/28-1", { nurBesetzte: true, ohnePlatzhalter: true });
    expect(beide.zeilenAnzahl).toBe(1);
    expect(beide.lerngruppenAnzahl).toBe(1);
    expect(parseSemicolonCsv(beide.csvText)[0]![5]).toBe("HOF");
  });

  it("schützt text/beschreibung vor CSV-Formelinjektion und Zeilenumbrüchen ohne Fach-/Klassenkürzel zu verstümmeln", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        {
          lerngruppe_id: "LG_SEC",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S2",
          jahrgang: "+EF",
          bezeichnung: "EF Kurs",
          svws_kurzbez: "-D-GK1",
          kursart: '=CMD|" /C calc"!A0\nZeile2',
          wochenstunden_ch: 300,
          schuelerzahl: 20,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: ' +Schiene; "A"\r\nB',
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_SEC",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
          bemerkung: "VERTRAULICHE_INTERNE_BEMERKUNG_12345",
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    // Exakt eine physische Zeile (keine eingebetteten Zeilenumbrüche)
    const rawLines = res.csvText.trimEnd().split("\r\n");
    expect(rawLines).toHaveLength(1);

    const rows = parseSemicolonCsv(res.csvText);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(46);

    // Echte Kennungsfelder werden NICHT mit ' verstümmelt
    expect(rows[0]![4]).toBe("+EF");
    expect(rows[0]![6]).toBe("-D-GK1");

    // Freie Beschreibungsfelder text (Sp. 18) & beschreibung (Sp. 21) sind gegen Formelinjektion entschärft
    expect(rows[0]![17]).toBe('\'=CMD|" /C calc"!A0 Zeile2');
    expect(rows[0]![20]).toBe('\'+Schiene; "A" B');

    // Interne Zuteilungs-Bemerkungen erscheinen niemals im Export
    expect(res.csvText).not.toContain("VERTRAULICHE_INTERNE_BEMERKUNG_12345");
  });

  it("wirft 404-Fachfehler für unbekannten Planstand oder eine Variante als planId", () => {
    const abzug = basisAbzug({
      planstaende: [
        ...basisAbzug().planstaende,
        {
          plan_id: "2027/28-1-V1",
          halbjahr: "2027/28-1",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          art: "Variante",
          bezeichnung: "Variante A",
          basis_plan_id: "2027/28-1",
          partner_plan_id: null,
          anrechnungskontingent_ch: 0,
          leitungszeit_ch: 0,
        },
      ],
    });

    expect(() => erzeugeUntisGpu002Export(abzug, "UNBEKANNT")).toThrow(Fachfehler);
    expect(() => erzeugeUntisGpu002Export(abzug, "UNBEKANNT")).toThrow(expect.objectContaining({ status: 404 }));
    expect(() => erzeugeUntisGpu002Export(abzug, "2027/28-1-V1")).toThrow(Fachfehler);
    expect(() => erzeugeUntisGpu002Export(abzug, "2027/28-1-V1")).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("begrenzt bei ungekoppeltem Paar (1. HJ gültig + 2. HJ Planung) den Export strikt auf das gewählte Halbjahr ohne 2.-HJ-Geisterzeilen oder falsche unbesetzt-Warnungen", () => {
    const abzug = basisAbzug({
      planstaende: [
        {
          ...basisAbzug().planstaende[0]!,
          art: "gültig",
          bezeichnung: "Gültig 2027/28 1. HJ",
        },
        {
          ...basisAbzug().planstaende[1]!,
          art: "Planung",
          bezeichnung: "Planung 2027/28 2. HJ",
        },
      ],
      lerngruppen: [
        {
          lerngruppe_id: "LG_BEIDE_HJ1",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 28,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_NUR_HJ2_IN_HJ1",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "6",
          bezeichnung: "6a",
          klassen_kuerzel: "06A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 25,
          gilt_in: "nur 2. HJ",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_PARTNER_PLANUNG",
          plan_id: "2027/28-2",
          aufgabe_id: "A_CH_S1",
          jahrgang: "7",
          bezeichnung: "7a",
          klassen_kuerzel: "07A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 26,
          gilt_in: "nur 2. HJ",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        // Im 1. HJ besetzt; im 2. HJ eine separate Zuteilung (oder unbesetzt) darf beim Export von 2027/28-1 nicht auftauchen
        {
          lerngruppe_id: "LG_BEIDE_HJ1",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_BEIDE_HJ1",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2028-02-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    expect(res.zeilenAnzahl).toBe(1);
    expect(res.lerngruppenAnzahl).toBe(1);
    expect(res.zeilen[0]!.lehrerKuerzel).toBe("HOF");
    expect(res.zeilen[0]!.datumVon).toBe("20270801");
    expect(res.zeilen[0]!.datumBis).toBe("20280131");
    expect(res.warnungen.filter((w) => w.typ === "unbesetzt")).toHaveLength(0);

    // Auch ohne jede 2.-HJ-Zuteilung entsteht für 1. HJ gültig keine falsche 2.-HJ-unbesetzt-Warnung
    const ohneHj2Zuteilung = {
      ...abzug,
      zuteilungen: [abzug.zuteilungen[0]!],
    };
    const resOhneHj2 = erzeugeUntisGpu002Export(ohneHj2Zuteilung, "2027/28-1");
    expect(resOhneHj2.zeilenAnzahl).toBe(1);
    expect(resOhneHj2.zeilen[0]!.datumVon).toBe("20270801");
    expect(resOhneHj2.zeilen[0]!.datumBis).toBe("20280131");
    expect(resOhneHj2.warnungen.filter((w) => w.typ === "unbesetzt")).toHaveLength(0);
  });

  it("unterscheidet gleich benannte Kurse verschiedener Fächer im Fallback-fachKuerzel und führt das Fachkürzel in allen Warnungen mit", () => {
    const abzug = basisAbzug({
      faecher: [
        ...basisAbzug().faecher,
        { fach_id: "F_E", kuerzel: "E", bezeichnung: "Englisch", faechergruppe: "Fremdsprachen", aktiv: true },
        { fach_id: "F_BI", kuerzel: "BI", bezeichnung: "Biologie", faechergruppe: "MINT", aktiv: true },
      ],
      aufgaben: [
        ...basisAbzug().aufgaben,
        {
          aufgabe_id: "A_E_S2",
          bezeichnung: "Unterricht E Sek II",
          art: "Unterricht",
          funktionsart: null,
          gvp_bereich: null,
          gvp_sortierung: null,
          fach_id: "F_E",
          stufe: "Sek II",
          ziel_id: null,
          besetzung_durch: null,
          fuehrende_quelle: "SVWS",
        },
        {
          aufgabe_id: "A_BI_S1",
          bezeichnung: "Unterricht BI Sek I",
          art: "Unterricht",
          funktionsart: null,
          gvp_bereich: null,
          gvp_sortierung: null,
          fach_id: "F_BI",
          stufe: "Sek I",
          ziel_id: null,
          besetzung_durch: null,
          fuehrende_quelle: "SVWS",
        },
      ],
      lerngruppen: [
        // Zwei gleich benannte Kurse („EF GK1“) in Deutsch (D) und Englisch (E — darf nicht mit „EF“ verwechselt werden!)
        {
          lerngruppe_id: "LG_EF_D",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S2",
          jahrgang: "EF",
          bezeichnung: "EF GK1",
          svws_kurzbez: null,
          kursart: "Grundkurs",
          wochenstunden_ch: 300,
          schuelerzahl: 22,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: "EF-B1",
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_EF_E",
          plan_id: "2027/28-1",
          aufgabe_id: "A_E_S2",
          jahrgang: "EF",
          bezeichnung: "EF GK1",
          svws_kurzbez: null,
          kursart: "Grundkurs",
          wochenstunden_ch: 300,
          schuelerzahl: 21,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: "EF-B2",
          vorgaenger_id: null,
        },
        // Kurs, der das Fachkürzel bereits als eigenes Token enthält -> nicht doppelt präfigieren
        {
          lerngruppe_id: "LG_WP_BI",
          plan_id: "2027/28-1",
          aufgabe_id: "A_BI_S1",
          jahrgang: "9",
          bezeichnung: "9 WP-BI-K1",
          svws_kurzbez: null,
          kursart: "Wahlpflichtkurs",
          wochenstunden_ch: 300,
          schuelerzahl: 19,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        // Zwei Fächer (BI und PH) derselben Klasse 5a -> eindeutige Warnungs-Bezeichnungen (`5a · BI`, `5a · PH`)
        {
          lerngruppe_id: "LG_5A_BI",
          plan_id: "2027/28-1",
          aufgabe_id: "A_BI_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "5a",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 27,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        {
          lerngruppe_id: "LG_5A_PH",
          plan_id: "2027/28-1",
          aufgabe_id: "A_PH_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "5a",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 27,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_EF_D",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_EF_E",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_WP_BI",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 300,
          deputat_stunden_ch: 300,
          doppelbesetzung: false,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");

    const efD = res.zeilen.find((z) => z.lerngruppe_id === "LG_EF_D")!;
    const efE = res.zeilen.find((z) => z.lerngruppe_id === "LG_EF_E")!;
    const wpBi = res.zeilen.find((z) => z.lerngruppe_id === "LG_WP_BI")!;
    expect(efD.fachKuerzel).toBe("D-EF GK1");
    expect(efE.fachKuerzel).toBe("E-EF GK1");
    expect(efD.fachKuerzel).not.toBe(efE.fachKuerzel);
    expect(wpBi.fachKuerzel).toBe("9 WP-BI-K1");

    // Klassenverband-Warnungen derselben Klasse tragen das jeweilige Fachkürzel
    const wBiUnbes = res.warnungen.find((w) => w.typ === "unbesetzt" && w.lerngruppe_id === "LG_5A_BI");
    const wPhUnbes = res.warnungen.find((w) => w.typ === "unbesetzt" && w.lerngruppe_id === "LG_5A_PH");
    const wBiFach = res.warnungen.find((w) => w.typ === "fach_kuerzel_fallback" && w.lerngruppe_id === "LG_5A_BI");
    const wPhFach = res.warnungen.find((w) => w.typ === "fach_kuerzel_fallback" && w.lerngruppe_id === "LG_5A_PH");
    expect(wBiUnbes?.bezeichnung).toBe("5a · BI");
    expect(wPhUnbes?.bezeichnung).toBe("5a · PH");
    expect(wBiFach?.bezeichnung).toBe("5a · BI");
    expect(wPhFach?.bezeichnung).toBe("5a · PH");
  });

  it("behandelt teilüberlappende und alleinstehende Doppelbesetzungen unter nurBesetzte und ohnePlatzhalter widerspruchsfrei", () => {
    const abzug = basisAbzug({
      lerngruppen: [
        // 1. HJ Hauptbesetzung (HOF), 2. HJ unbesetzt; ganzjährige Doppelbesetzung (KLE)
        {
          lerngruppe_id: "LG_TEIL_UNBES",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 28,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        // Ganzjährig unbesetzte Hauptstelle, aber ganzjährige reguläre Doppelbesetzung (KLE)
        {
          lerngruppe_id: "LG_SOLO_UNBES",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5b",
          klassen_kuerzel: "05B",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 26,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        // 1. HJ Hauptbesetzung (HOF), 2. HJ Platzhalter (NN-CH); ganzjährige Doppelbesetzung (KLE)
        {
          lerngruppe_id: "LG_TEIL_PLATZ",
          plan_id: "2027/28-1",
          aufgabe_id: "A_CH_S1",
          jahrgang: "7",
          bezeichnung: "7a",
          klassen_kuerzel: "07A",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 25,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
        // Ganzjähriger Platzhalter (NN-CH) als Hauptbesetzung, ganzjährige reguläre Doppelbesetzung (KLE)
        {
          lerngruppe_id: "LG_SOLO_PLATZ",
          plan_id: "2027/28-1",
          aufgabe_id: "A_CH_S1",
          jahrgang: "7",
          bezeichnung: "7b",
          klassen_kuerzel: "07B",
          kursart: "Klassenverband",
          wochenstunden_ch: 200,
          schuelerzahl: 24,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_TEIL_UNBES",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_TEIL_UNBES",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
        },
        {
          lerngruppe_id: "LG_SOLO_UNBES",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
        },
        {
          lerngruppe_id: "LG_TEIL_PLATZ",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_TEIL_PLATZ",
          person_id: "P_NN",
          ebene: EBENE_VORBELEGUNG,
          gilt_ab: "2028-02-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_TEIL_PLATZ",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 100,
          deputat_stunden_ch: 100,
          doppelbesetzung: true,
        },
        {
          lerngruppe_id: "LG_SOLO_PLATZ",
          person_id: "P_NN",
          ebene: EBENE_VORBELEGUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_SOLO_PLATZ",
          person_id: "P_2",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 100,
          deputat_stunden_ch: 100,
          doppelbesetzung: true,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1", {
      nurBesetzte: true,
      ohnePlatzhalter: true,
    });

    // 1. Teilüberlappend unter nurBesetzte: 1. HJ gekoppelt an HOF (wochenstundenKlasse = 0), 2. HJ NICHT abgeschnitten sondern eigene Zeile (wochenstundenKlasse = 2)!
    const teilUnbes = res.zeilen.filter((z) => z.lerngruppe_id === "LG_TEIL_UNBES");
    expect(teilUnbes).toHaveLength(3);
    expect(teilUnbes[0]!.lehrerKuerzel).toBe("HOF");
    expect(teilUnbes[0]!.datumVon).toBe("20270801");
    expect(teilUnbes[0]!.datumBis).toBe("20280131");
    expect(teilUnbes[1]!.idUnterricht).toBe(teilUnbes[0]!.idUnterricht);
    expect(teilUnbes[1]!.lehrerKuerzel).toBe("KLE");
    expect(teilUnbes[1]!.datumVon).toBe("20270801");
    expect(teilUnbes[1]!.datumBis).toBe("20280131");
    expect(teilUnbes[1]!.wochenstundenKlasse).toBe(0);
    expect(teilUnbes[1]!.studentenZahl).toBeNull();
    expect(teilUnbes[2]!.idUnterricht).not.toBe(teilUnbes[0]!.idUnterricht);
    expect(teilUnbes[2]!.lehrerKuerzel).toBe("KLE");
    expect(teilUnbes[2]!.datumVon).toBe("20280201");
    expect(teilUnbes[2]!.datumBis).toBe("20280731");
    expect(teilUnbes[2]!.wochenstundenKlasse).toBe(2);
    expect(teilUnbes[2]!.studentenZahl).toBe(28);
    expect(teilUnbes[2]!.doppelbesetzung).toBe(true);

    // 2. Alleinstehend unter nurBesetzte: konsistent eigene Zeile mit wochenstundenKlasse = 2 und studentenZahl = 26
    const soloUnbes = res.zeilen.filter((z) => z.lerngruppe_id === "LG_SOLO_UNBES");
    expect(soloUnbes).toHaveLength(1);
    expect(soloUnbes[0]!.lehrerKuerzel).toBe("KLE");
    expect(soloUnbes[0]!.datumVon).toBe("20270801");
    expect(soloUnbes[0]!.datumBis).toBe("20280731");
    expect(soloUnbes[0]!.wochenstundenKlasse).toBe(2);
    expect(soloUnbes[0]!.studentenZahl).toBe(26);
    expect(soloUnbes[0]!.doppelbesetzung).toBe(true);

    // 3. Teilüberlappend unter ohnePlatzhalter: 2. HJ nach weggefiltertem Platzhalter bleibt als eigene Zeile erhalten
    const teilPlatz = res.zeilen.filter((z) => z.lerngruppe_id === "LG_TEIL_PLATZ");
    expect(teilPlatz).toHaveLength(3);
    expect(teilPlatz[1]!.idUnterricht).toBe(teilPlatz[0]!.idUnterricht);
    expect(teilPlatz[1]!.wochenstundenKlasse).toBe(0);
    expect(teilPlatz[2]!.idUnterricht).not.toBe(teilPlatz[0]!.idUnterricht);
    expect(teilPlatz[2]!.lehrerKuerzel).toBe("KLE");
    expect(teilPlatz[2]!.datumVon).toBe("20280201");
    expect(teilPlatz[2]!.datumBis).toBe("20280731");
    expect(teilPlatz[2]!.wochenstundenKlasse).toBe(1);
    expect(teilPlatz[2]!.studentenZahl).toBe(25);

    // 4. Alleinstehend unter ohnePlatzhalter: konsistent eigene Zeile mit wochenstundenKlasse = 1 und studentenZahl = 24
    const soloPlatz = res.zeilen.filter((z) => z.lerngruppe_id === "LG_SOLO_PLATZ");
    expect(soloPlatz).toHaveLength(1);
    expect(soloPlatz[0]!.lehrerKuerzel).toBe("KLE");
    expect(soloPlatz[0]!.wochenstundenKlasse).toBe(1);
    expect(soloPlatz[0]!.studentenZahl).toBe(24);
  });

  it("berücksichtigt zuteilungenOverride aus wendeDeltaVarianteAn ohne den Basisplan zu verändern", () => {
    const abzug = basisAbzug({
      planstaende: [
        ...basisAbzug().planstaende,
        {
          plan_id: "2027/28-1-V1",
          halbjahr: "2027/28-1",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          art: "Variante",
          bezeichnung: "Variante Tausch",
          basis_plan_id: "2027/28-1",
          partner_plan_id: null,
          anrechnungskontingent_ch: 0,
          leitungszeit_ch: 0,
        },
      ],
      lerngruppen: [
        {
          lerngruppe_id: "LG_VAR",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 28,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_VAR",
          person_id: "P_1",
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
      ],
      variante_aenderungen: [
        {
          aenderung_id: "A_TAUSCH_1",
          variante_plan_id: "2027/28-1-V1",
          ziel_tabelle: "zuteilung",
          ziel_id: "LG_VAR",
          aktion: "set",
          payload_json: JSON.stringify({
            lerngruppe_id: "LG_VAR",
            person_id: "P_2",
            ersetzt_person_id: "P_1",
            ebene: EBENE_ENTSCHEIDUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            doppelbesetzung: false,
          }),
        },
      ],
    });

    const basisExport = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    expect(basisExport.zeilen).toHaveLength(1);
    expect(basisExport.zeilen[0]!.lehrerKuerzel).toBe("HOF");

    const deltaZuteilungen = wendeDeltaVarianteAn(abzug, "2027/28-1-V1");
    const variantenExport = erzeugeUntisGpu002Export(abzug, "2027/28-1", {
      zuteilungenOverride: deltaZuteilungen,
    });
    expect(variantenExport.zeilen).toHaveLength(1);
    expect(variantenExport.zeilen[0]!.lehrerKuerzel).toBe("KLE");
    expect(parseSemicolonCsv(variantenExport.csvText)[0]![5]).toBe("KLE");

    // Basisplan bleibt unverändert
    expect(erzeugeUntisGpu002Export(abzug, "2027/28-1").zeilen[0]!.lehrerKuerzel).toBe("HOF");
  });

  it("zerlegt zwei teilüberlappende Solo-Doppelbesetzungen unter nurBesetzte und ohnePlatzhalter ohne Doppelzählung von wochenstundenKlasse oder studentenZahl", () => {
    const abzugBase = basisAbzug();
    const personenMitMey = [
      ...abzugBase.personen,
      {
        person_id: "P_3",
        kuerzel: "MEY",
        name: "Meyer",
        vorname: "Clara",
        personalgruppe: "Lehrkraft",
        dienstherr: "Land",
        status: "Lebenszeit",
        amt: "StR",
        befristet_bis: null,
        abgang_voraussichtlich: null,
        abgang_art: null,
        abgang_sicherheit: null,
        ist_platzhalter: false,
      },
    ];
    const lg = {
      lerngruppe_id: "LG_SOLO_OVERLAP",
      plan_id: "2027/28-1",
      aufgabe_id: "A_D_S1",
      jahrgang: "5",
      bezeichnung: "5a",
      klassen_kuerzel: "05A",
      kursart: "Klassenverband",
      wochenstunden_ch: 400,
      schuelerzahl: 28,
      gilt_in: "beide",
      kooperation: "nein",
      schiene: null,
      vorgaenger_id: null,
    };
    const doppelZuteilungen = [
      {
        lerngruppe_id: "LG_SOLO_OVERLAP",
        person_id: "P_2", // KLE Ganzjahr
        ebene: EBENE_ENTSCHEIDUNG,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-07-31",
        wochenstunden_ch: 200,
        deputat_stunden_ch: 200,
        doppelbesetzung: true,
      },
      {
        lerngruppe_id: "LG_SOLO_OVERLAP",
        person_id: "P_3", // MEY 1. HJ
        ebene: EBENE_ENTSCHEIDUNG,
        gilt_ab: "2027-08-01",
        gilt_bis: "2028-01-31",
        wochenstunden_ch: 200,
        deputat_stunden_ch: 200,
        doppelbesetzung: true,
      },
    ];

    // Fall 1: unbesetzte Hauptstelle unter nurBesetzte: true
    const resUnbesetzt = erzeugeUntisGpu002Export(
      basisAbzug({ personen: personenMitMey, lerngruppen: [lg], zuteilungen: doppelZuteilungen }),
      "2027/28-1",
      { nurBesetzte: true },
    );

    // Fall 2: ausgeblendete Platzhalter-Hauptstelle unter ohnePlatzhalter: true
    const resPlatzhalter = erzeugeUntisGpu002Export(
      basisAbzug({
        personen: personenMitMey,
        lerngruppen: [lg],
        zuteilungen: [
          {
            lerngruppe_id: "LG_SOLO_OVERLAP",
            person_id: "P_NN",
            ebene: EBENE_VORBELEGUNG,
            gilt_ab: "2027-08-01",
            gilt_bis: "2028-07-31",
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            doppelbesetzung: false,
          },
          ...doppelZuteilungen,
        ],
      }),
      "2027/28-1",
      { ohnePlatzhalter: true },
    );

    for (const res of [resUnbesetzt, resPlatzhalter]) {
      expect(res.zeilen).toHaveLength(3);
      const hj1 = res.zeilen.filter((z) => z.datumVon === "20270801" && z.datumBis === "20280131");
      const hj2 = res.zeilen.filter((z) => z.datumVon === "20280201" && z.datumBis === "20280731");

      // 1. HJ: KLE + MEY teilen genau eine idUnterricht, wochenstundenKlasse & studentenZahl nur einmalig!
      expect(hj1).toHaveLength(2);
      expect(hj1[0]!.idUnterricht).toBe(hj1[1]!.idUnterricht);
      expect(hj1[0]!.lehrerKuerzel).toBe("KLE");
      expect(hj1[0]!.wochenstundenKlasse).toBe(2);
      expect(hj1[0]!.studentenZahl).toBe(28);
      expect(hj1[1]!.lehrerKuerzel).toBe("MEY");
      expect(hj1[1]!.wochenstundenKlasse).toBe(0);
      expect(hj1[1]!.studentenZahl).toBeNull();
      expect(hj1.reduce((s, z) => s + z.wochenstundenKlasse, 0)).toBe(2);
      expect(hj1.filter((z) => z.studentenZahl !== null)).toHaveLength(1);

      // 2. HJ: nur KLE mit eigener idUnterricht, wochenstundenKlasse = 2 & studentenZahl = 28
      expect(hj2).toHaveLength(1);
      expect(hj2[0]!.idUnterricht).not.toBe(hj1[0]!.idUnterricht);
      expect(hj2[0]!.lehrerKuerzel).toBe("KLE");
      expect(hj2[0]!.wochenstundenKlasse).toBe(2);
      expect(hj2[0]!.studentenZahl).toBe(28);
    }
  });

  it("zerlegt zwei teilüberlappende Hauptbesetzungen mit zusätzlicher Doppelbesetzung in disjunkte Anker ohne Stunden-Verdoppelung", () => {
    const abzugBase = basisAbzug();
    const abzug = basisAbzug({
      personen: [
        ...abzugBase.personen,
        {
          person_id: "P_3",
          kuerzel: "MEY",
          name: "Meyer",
          vorname: "Clara",
          personalgruppe: "Lehrkraft",
          dienstherr: "Land",
          status: "Lebenszeit",
          amt: "StR",
          befristet_bis: null,
          abgang_voraussichtlich: null,
          abgang_art: null,
          abgang_sicherheit: null,
          ist_platzhalter: false,
        },
      ],
      lerngruppen: [
        {
          lerngruppe_id: "LG_HAUPT_OVERLAP",
          plan_id: "2027/28-1",
          aufgabe_id: "A_D_S1",
          jahrgang: "5",
          bezeichnung: "5a",
          klassen_kuerzel: "05A",
          kursart: "Klassenverband",
          wochenstunden_ch: 400,
          schuelerzahl: 28,
          gilt_in: "beide",
          kooperation: "nein",
          schiene: null,
          vorgaenger_id: null,
        },
      ],
      zuteilungen: [
        {
          lerngruppe_id: "LG_HAUPT_OVERLAP",
          person_id: "P_1", // HOF Ganzjahr (Haupt)
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-07-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_HAUPT_OVERLAP",
          person_id: "P_2", // KLE 1. HJ (Haupt)
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 400,
          deputat_stunden_ch: 400,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_HAUPT_OVERLAP",
          person_id: "P_3", // MEY Aug–Apr (Doppel)
          ebene: EBENE_ENTSCHEIDUNG,
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-04-30",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
        },
      ],
    });

    const res = erzeugeUntisGpu002Export(abzug, "2027/28-1");
    expect(res.zeilen).toHaveLength(5);

    const hj1 = res.zeilen.filter((z) => z.datumVon === "20270801");
    const hj2 = res.zeilen.filter((z) => z.datumVon === "20280201");

    // 1. HJ: genau 1 idUnterricht für HOF (Primär), KLE (Folge) und MEY (Doppel — genau einmal!)
    expect(hj1).toHaveLength(3);
    expect(new Set(hj1.map((z) => z.idUnterricht)).size).toBe(1);
    expect(hj1.reduce((s, z) => s + z.wochenstundenKlasse, 0)).toBe(4);
    expect(hj1.filter((z) => z.studentenZahl !== null)).toHaveLength(1);
    expect(hj1.find((z) => z.lehrerKuerzel === "HOF")).toMatchObject({
      datumVon: "20270801",
      datumBis: "20280131",
      wochenstundenKlasse: 4,
      studentenZahl: 28,
      doppelbesetzung: false,
    });
    expect(hj1.find((z) => z.lehrerKuerzel === "KLE")).toMatchObject({
      datumVon: "20270801",
      datumBis: "20280131",
      wochenstundenKlasse: 0,
      studentenZahl: null,
      doppelbesetzung: false,
    });
    const meyHj1 = hj1.filter((z) => z.lehrerKuerzel === "MEY");
    expect(meyHj1).toHaveLength(1);
    expect(meyHj1[0]).toMatchObject({
      datumVon: "20270801",
      datumBis: "20280131",
      wochenstundenKlasse: 0,
      wochenstundenLehrer: 2,
      studentenZahl: null,
      doppelbesetzung: true,
    });

    // 2. HJ: genau 1 eigene idUnterricht für HOF (Feb–Jul) + MEY (Feb–Apr, gekoppelt an denselben Anker)
    expect(hj2).toHaveLength(2);
    expect(new Set(hj2.map((z) => z.idUnterricht)).size).toBe(1);
    expect(hj2[0]!.idUnterricht).not.toBe(hj1[0]!.idUnterricht);
    expect(hj2.find((z) => z.lehrerKuerzel === "HOF")).toMatchObject({
      datumVon: "20280201",
      datumBis: "20280731",
      wochenstundenKlasse: 4,
      studentenZahl: 28,
    });
    expect(hj2.find((z) => z.lehrerKuerzel === "MEY")).toMatchObject({
      datumVon: "20280201",
      datumBis: "20280430",
      wochenstundenKlasse: 0,
      wochenstundenLehrer: 2,
      studentenZahl: null,
      doppelbesetzung: true,
    });
  });

  it("exportiert die volle Musterschule (78 Lehrkräfte) deterministisch, 46-spaltig und streng Klasse 1 ohne Geburts-/Kl.2-/Kl.3-Daten", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      importiereMusterschuleJson(conn, musterschuleRaw);

      // Prüfe auch DB-Durchstich für fach_extern über ladePlanAbzugAusDb
      conn.db
        .insert(fach_extern)
        .values({ quelle: "SVWS", svws_fach_krz: "DE_SVWS", fach_id: "F_D", statistik_krz: "D" })
        .run();

      const abzug = ladePlanAbzugAusDb(conn.db);
      expect(abzug.personen.filter((p) => p.personalgruppe === "Lehrkraft" && !p.ist_platzhalter)).toHaveLength(78);

      // 1. Gültiges Halbjahr 2026/27-1 (inkl. Doppelbesetzung LG_0053)
      const resGueltig = erzeugeUntisGpu002Export(abzug, "2026/27-1");
      const rowsGueltig = parseSemicolonCsv(resGueltig.csvText);
      expect(rowsGueltig.length).toBeGreaterThan(480);
      expect(rowsGueltig.length).toBe(resGueltig.zeilenAnzahl);

      // Jede Zeile exakt 46 Spalten, gültige Ganzzahlen in Sp. 1..4, JJJJMMTT in Sp. 15..16
      for (const r of rowsGueltig) {
        expect(r).toHaveLength(46);
        expect(Number.isInteger(Number(r[0])) && Number(r[0]) >= 1).toBe(true);
        expect(/^\d+$/.test(r[1]!)).toBe(true);
        expect(/^\d+$/.test(r[2]!)).toBe(true);
        expect(/^\d+$/.test(r[3]!)).toBe(true);
        expect(/^\d{8}$/.test(r[14]!)).toBe(true);
        expect(/^\d{8}$/.test(r[15]!)).toBe(true);
      }

      // fach_extern aus DB greift im Klassenverband für Deutsch
      expect(rowsGueltig.some((r) => r[4] === "5a" && r[6] === "DE_SVWS")).toBe(true);

      // Doppelbesetzung LG_0053 in 2026/27-1 teilt idUnterricht mit wochenstundenKlasse = 0 auf Folgezeile
      const doppelRows = resGueltig.zeilen.filter((z) => z.lerngruppe_id === "LG_0053");
      expect(doppelRows).toHaveLength(2);
      expect(doppelRows[0]!.idUnterricht).toBe(doppelRows[1]!.idUnterricht);
      expect(doppelRows[0]!.wochenstundenKlasse).toBe(4);
      expect(doppelRows[1]!.wochenstundenKlasse).toBe(0);
      expect(doppelRows[1]!.wochenstundenLehrer).toBe(2);

      // Determinismus-Gegenprobe: umgekehrte Reihenfolge von lerngruppen & zuteilungen ergibt byte-identisches CSV
      const abzugUmgedreht: PlanAbzug = {
        ...abzug,
        lerngruppen: [...abzug.lerngruppen].reverse(),
        zuteilungen: [...abzug.zuteilungen].reverse(),
      };
      const resUmgedreht = erzeugeUntisGpu002Export(abzugUmgedreht, "2026/27-1");
      expect(resUmgedreht.csvText).toBe(resGueltig.csvText);

      // 2. Planungs-Jahrespaar 2027/28-1 (inkl. Epochen 1./2. HJ und Wechsel LG_0620)
      const resPlanung = erzeugeUntisGpu002Export(abzug, "2027/28-1");
      const rowsPlanung = parseSemicolonCsv(resPlanung.csvText);
      expect(rowsPlanung.length).toBeGreaterThan(500);
      for (const r of rowsPlanung) {
        expect(r).toHaveLength(46);
      }

      // Epochen 1. HJ und 2. HJ vorhanden
      expect(rowsPlanung.some((r) => r[14] === "20270801" && r[15] === "20280131")).toBe(true);
      expect(rowsPlanung.some((r) => r[14] === "20280201" && r[15] === "20280731")).toBe(true);
      // Unterjähriger Wechsel LG_0620 (7e Chemie) bildet 2 Zeitscheiben
      const lg0620 = resPlanung.zeilen.filter((z) => z.lerngruppe_id === "LG_0620");
      expect(lg0620).toHaveLength(2);
      expect(lg0620[0]!.datumVon).toBe("20270801");
      expect(lg0620[0]!.datumBis).toBe("20280131");
      expect(lg0620[1]!.datumVon).toBe("20280201");
      expect(lg0620[1]!.datumBis).toBe("20280731");

      // 3. Strenge Datenschutzprüfung (Klasse 1): 0 Geburtsdaten, 0 Abgangsdaten, 0 Kl. 2 Wünsche, 0 Kl. 3 Vereinbarungen
      const pruefTexte = [
        resGueltig.csvText,
        JSON.stringify(resGueltig.warnungen),
        resPlanung.csvText,
        JSON.stringify(resPlanung.warnungen),
      ].join("\n");

      const personenRaw = musterschuleRaw.person as Array<Record<string, unknown>>;
      const geburtsdaten = personenRaw
        .map((p) => p.geburtsdatum)
        .filter((g): g is string => typeof g === "string" && g.length >= 8);
      expect(geburtsdaten.length).toBeGreaterThan(50);
      for (const geb of geburtsdaten) {
        expect(pruefTexte).not.toContain(geb);
        expect(pruefTexte).not.toContain(geb.replace(/-/g, ""));
      }

      const wuenscheRaw = musterschuleRaw.wunsch as Array<Record<string, unknown>>;
      const wunschTexte = wuenscheRaw
        .map((w) => w.text)
        .filter((t): t is string => typeof t === "string" && t.trim().length >= 6);
      expect(wunschTexte.length).toBeGreaterThan(0);
      for (const wt of wunschTexte) {
        expect(pruefTexte).not.toContain(wt);
      }

      const vereinbarungenRaw = musterschuleRaw.vereinbarung as Array<Record<string, unknown>>;
      const vbTexte = vereinbarungenRaw
        .flatMap((v) => [v.ziel, v.unterstuetzung])
        .filter((t): t is string => typeof t === "string" && t.trim().length >= 6);
      expect(vbTexte.length).toBeGreaterThan(0);
      for (const vt of vbTexte) {
        expect(pruefTexte).not.toContain(vt);
      }
    } finally {
      conn.sqlite.close();
    }
  });
});
