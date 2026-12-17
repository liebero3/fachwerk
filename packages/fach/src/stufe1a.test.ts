import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { aenderungsprotokoll, openFachwerkDb, stundentafel, toCentihours } from "@fachwerk/schema";
import {
  aktualisierePersonPlanungsdaten,
  berechneFachDetail,
  berechneKollegiumListe,
  berechneLagebild,
  berechnePersonenblatt,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  leiteStundentafelAusIstAb,
  speichereStundentafelUndBedarf,
} from "./index.ts";

const musterschulePath = path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json");

describe("@fachwerk/fach – Stufe 1a (Lagebild, Stundentafel-Ableitung, Personenblatt, Fachdetail)", () => {
  const conn = openFachwerkDb(":memory:");
  const raw = JSON.parse(fs.readFileSync(musterschulePath, "utf-8")) as Record<string, unknown>;
  importiereMusterschuleJson(conn, raw);
  const abzug = ladePlanAbzugAusDb(conn.db);

  it("leitet Stundentafel aus Sek-I-Klassenverband ab und speichert inkl. Bedarfs-Update und Protokoll", () => {
    const vorschlaege = leiteStundentafelAusIstAb(abzug, "2026/27-1");
    expect(vorschlaege.length).toBeGreaterThan(20);
    const ch07 = vorschlaege.find((v) => v.fach_kuerzel === "CH" && v.jahrgang === "07");
    expect(ch07).toBeDefined();
    expect(ch07?.vorgeschlagen_ch).toBe(toCentihours(2));
    expect(ch07?.stichprobe_klassen).toBeGreaterThanOrEqual(4);

    const saveRes = speichereStundentafelUndBedarf(conn, {
      plan_id: "2026/27-1",
      gueltig_ab: "2026-08-01",
      benutzer_kennung: "test@schule.local",
      bedarf_aktualisieren: true,
      eintraege: [
        {
          aufgabe_id: ch07!.aufgabe_id,
          jahrgang: "07",
          wochenstunden_ch: toCentihours(2),
          halbjahre: "beide",
        },
      ],
    });
    expect(saveRes.gespeichert).toBe(1);
    expect(saveRes.bedarfe_aktualisiert).toBe(1);

    const stRows = conn.db.select().from(stundentafel).all();
    expect(stRows.some((s) => s.aufgabe_id === ch07!.aufgabe_id && s.jahrgang === "07")).toBe(true);
    const logs = conn.db.select().from(aenderungsprotokoll).all();
    expect(logs.some((l) => l.aktion === "stundentafel_abgeleitet")).toBe(true);
  });

  it("erkennt Wechsel im Halbjahr in der Kollegiumsliste und im Personenblatt (HOF / P_007 in 2027/28)", () => {
    const liste27 = berechneKollegiumListe(abzug, "2027/28-1");
    expect(liste27.some((z) => z.ist_platzhalter)).toBe(true);

    const blattHof = berechnePersonenblatt(abzug, "2026/27-1", "P_001", "2026-10-01");
    expect(blattHof).not.toBeNull();
    expect(blattHof?.person.kuerzel).toBe("HOF");
    expect(blattHof?.kopfrechnung?.unterrichtssoll_ch).toBe(toCentihours(20));
    expect(blattHof?.unterricht.length).toBeGreaterThan(0);
    expect(blattHof?.aufgaben.length).toBeGreaterThan(0);
    expect(blattHof?.geschichte.length).toBeGreaterThanOrEqual(2);
    // Keine sensiblen Geburtsdaten im Personenblatt-Objekt
    expect("geburtsdatum" in blattHof!.person).toBe(false);
  });

  it("aktualisiert Planungsdaten (Befristung / Abgang) einer Person mit Änderungsprotokoll", () => {
    aktualisierePersonPlanungsdaten(conn, {
      person_id: "P_002",
      benutzer_kennung: "sl@schule.local",
      befristet_bis: "2027-07-31",
      abgang_voraussichtlich: "2027-07-31",
      abgang_art: "Befristungsende",
      abgang_sicherheit: "feststehend",
    });
    const neuAbzug = ladePlanAbzugAusDb(conn.db);
    const p2 = neuAbzug.personen.find((p) => p.person_id === "P_002");
    expect(p2?.befristet_bis).toBe("2027-07-31");
    expect(p2?.abgang_sicherheit).toBe("feststehend");
    const logs = conn.db.select().from(aenderungsprotokoll).all();
    expect(logs.some((l) => l.tabelle === "person" && l.datensatz_id === "P_002")).toBe(true);
  });

  it("aggregiert Lagebild mit Erststart-Checkliste, offenen Varianten, Fristen und Fachampel", () => {
    const lage = berechneLagebild(abzug, "2026/27-1", "2026-10-01");
    expect(lage.ist_leer).toBe(false);
    expect(lage.checkliste).toHaveLength(5);
    expect(lage.checkliste[1]?.erledigt).toBe(true);
    expect(lage.offene_vorgaenge.some((v) => v.typ === "variante")).toBe(true);
    expect(lage.fristen.length).toBeGreaterThan(0);
    expect(lage.fachampel.length).toBeGreaterThan(0);
    // Ausnahmen zuerst: kritische/hinweis Fächer vor ok
    const firstOk = lage.fachampel.findIndex((f) => f.ampel === "ok");
    const lastNonOk = Math.max(
      ...lage.fachampel.map((f, i) => (f.ampel !== "ok" ? i : -1)),
    );
    if (firstOk !== -1 && lastNonOk !== -1) {
      expect(lastNonOk).toBeLessThan(firstOk);
    }
  });

  it("berechnet Fachdetail inkl. eingesetzter Lehrkräfte und zusätzlich qualifizierter Reserve im Haus", () => {
    const detail = berechneFachDetail(abzug, "2026/27-1", "F_CH");
    expect(detail).not.toBeNull();
    expect(detail?.gesamt_soll_ch).toBe(toCentihours(54));
    expect(detail?.gesamt_fachfremd_ch).toBe(toCentihours(4));
    expect(detail?.eingesetzt.length).toBeGreaterThan(0);
    expect(detail?.eingesetzt.some((p) => p.kuerzel === "HOF")).toBe(true);
  });
});
