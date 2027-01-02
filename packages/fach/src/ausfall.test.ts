import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openFachwerkDb } from "@fachwerk/schema";
import {
  berechneAusfall,
  berechneAusfallFolgen,
  berechneEffektiveZeitscheiben,
  berechneErweiterteUvKonflikte,
  berechneUnterrichtssollMap,
  berechneUvWorkspace,
  ermittleWirksameZuteilungen,
  erstelleDeltaVarianteMitAenderungen,
  importiereMusterschuleJson,
  ladePlanAbzugAusDb,
  sortiereAusfallMoeglichkeiten,
  uebernehmeDeltaVariante,
  vergleicheVarianteMitHauptplan,
  wendeAusfallAenderungenAn,
  type AusfallErgebnis,
  type AusfallMoeglichkeit,
  type AusfallParams,
  type PlanAbzug,
} from "./index.ts";

const musterschule = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../../musterschule/musterschule.json"), "utf-8"),
) as Record<string, unknown>;

/** Musterschule, wahlweise mit dem vollständig besetzten Halbjahr 2026/27-1 als offener Planung. */
function musterDb(vollePlanung: boolean, datei = ":memory:") {
  const conn = openFachwerkDb(datei);
  importiereMusterschuleJson(conn, musterschule);
  if (vollePlanung) conn.sqlite.prepare("UPDATE planstand SET art = 'Planung' WHERE plan_id = '2026/27-1'").run();
  return conn;
}

const auswahlVon = (l: AusfallMoeglichkeit) =>
  l.wechsel.map((w) => ({ lerngruppe_id: w.lerngruppe_id, person_id: w.nach_person_id }));

// --- Kleine Schulen für den Vergleich mit vollständigem Durchprobieren -------------------------------------

const HJ = [
  { id: "H1", ab: "2027-08-01", bis: "2028-01-31" },
  { id: "H2", ab: "2028-02-01", bis: "2028-07-31" },
];

interface MiniLg {
  id: string;
  fach: string;
  std: number;
  halter: string;
  gilt_in?: string;
  schiene?: string | null;
}
interface MiniPerson {
  id: string;
  soll: number;
  faecher: string[];
}

function miniAbzug(personen: MiniPerson[], lgs: MiniLg[]): PlanAbzug {
  const faecher = ["X", "Y", "Z", "V"];
  return {
    planstaende: HJ.map((h, i) => ({
      plan_id: h.id,
      halbjahr: `2027/28-${i + 1}`,
      gilt_ab: h.ab,
      gilt_bis: h.bis,
      art: "Planung",
      basis_plan_id: null,
      partner_plan_id: HJ[1 - i]!.id,
      bezeichnung: h.id,
      anrechnungskontingent_ch: 0,
      leitungszeit_ch: 0,
      version: 1,
    })),
    faecher: faecher.map((f) => ({ fach_id: f, kuerzel: f, bezeichnung: f, faechergruppe: "", aktiv: true })),
    personen: personen.map((p) => ({
      person_id: p.id,
      kuerzel: p.id,
      name: p.id,
      vorname: "",
      personalgruppe: "Lehrkraft",
      dienstherr: "Land",
      status: "Lebenszeit",
      amt: null,
      befristet_bis: null,
      abgang_voraussichtlich: null,
      abgang_art: null,
      abgang_sicherheit: null,
      ist_platzhalter: false,
    })),
    kapazitaeten: personen.flatMap((p) =>
      HJ.map((h) => ({
        person_id: p.id,
        plan_id: h.id,
        gilt_ab: h.ab,
        gilt_bis: h.bis,
        einheit: "Unterrichtsstunden",
        umfang_ch: p.soll,
        ermaessigung_ch: 0,
        abwesenheit_ch: 0,
        mehrleistung_ch: 0,
        einsatzstatus: "",
        andere_schule_ch: 0,
      })),
    ),
    qualifikationen: faecher.map((f) => ({
      qualifikation_id: `Q${f}`,
      bezeichnung: f,
      art: "Lehrbefähigung",
      fach_id: f,
      stufe: null,
    })),
    person_qualifikationen: personen.flatMap((p) =>
      p.faecher.map((f) => ({ person_id: p.id, qualifikation_id: `Q${f}`, nachweis: "", gueltig_bis: null })),
    ),
    aufgaben: faecher.map((f) => ({
      aufgabe_id: `A${f}`,
      bezeichnung: f,
      art: "Unterricht",
      funktionsart: null,
      gvp_bereich: null,
      gvp_sortierung: null,
      fach_id: f,
      stufe: "Sek I",
      ziel_id: null,
      besetzung_durch: null,
      fuehrende_quelle: "SVWS",
    })),
    lerngruppen: lgs.map((l) => ({
      lerngruppe_id: l.id,
      plan_id: "H1",
      aufgabe_id: `A${l.fach}`,
      jahrgang: "7",
      bezeichnung: l.id,
      kursart: "Klassenverband",
      wochenstunden_ch: l.std,
      schuelerzahl: 28,
      gilt_in: l.gilt_in ?? "beide",
      kooperation: "nein",
      schiene: l.schiene ?? null,
      vorgaenger_id: null,
    })),
    zuteilungen: lgs.map((l) => ({
      lerngruppe_id: l.id,
      person_id: l.halter,
      ebene: "Entscheidung der Schulleitung",
      gilt_ab: l.gilt_in === "nur 2. HJ" ? HJ[1]!.ab : HJ[0]!.ab,
      gilt_bis: l.gilt_in === "nur 1. HJ" ? HJ[0]!.bis : HJ[1]!.bis,
      wochenstunden_ch: l.std,
      deputat_stunden_ch: l.std,
      doppelbesetzung: false,
    })),
    voraussetzungen: [],
    bedarfe: [],
    stundentafeln: [],
    jahrgangsgerueste: [],
    einsaetze: [],
    wuensche: [],
    variante_aenderungen: [],
  };
}

const TAGE = [184, 182];

/** Unabhängige Gegenrechnung: probiert jede Belegung aller Lerngruppen durch und prüft die Regeln am Endstand. */
function durchprobieren(personen: MiniPerson[], lgs: MiniLg[], toleranz = 100) {
  const andere = personen.filter((p) => p.id !== "A");
  const last = (l: MiniLg) => [l.gilt_in === "nur 2. HJ" ? 0 : l.std, l.gilt_in === "nur 1. HJ" ? 0 : l.std];
  const vorher = new Map(personen.map((p) => [p.id, [0, 0]]));
  for (const l of lgs) last(l).forEach((x, s) => (vorher.get(l.halter)![s]! += x));
  const beste = new Map<number, { offen: number; abw: number }>();
  const wahl: Array<string | null> = [];
  const pruefe = () => {
    const zuege = lgs.flatMap((l, i) => (wahl[i] !== l.halter && wahl[i] !== null ? [{ l, nach: wahl[i]! }] : []));
    if (zuege.length === 0) return;
    // Gleiche Schiene im selben Halbjahr: weder neben bisherigem noch neben übernommenem Unterricht.
    const zugleich = (a: MiniLg, b: MiniLg) =>
      a !== b && !!a.schiene && a.schiene === b.schiene && [0, 1].some((s) => last(a)[s]! > 0 && last(b)[s]! > 0);
    for (const z of zuege) {
      if (lgs.some((l) => l.halter === z.nach && zugleich(l, z.l))) return;
      if (zuege.some((x) => x.nach === z.nach && zugleich(x.l, z.l))) return;
    }
    const nach = new Map([...vorher].map(([k, v]) => [k, [...v]]));
    for (const z of zuege) {
      last(z.l).forEach((x, s) => {
        nach.get(z.nach)![s]! += x;
        nach.get(z.l.halter)![s]! -= x;
      });
    }
    const soll = (id: string) => personen.find((p) => p.id === id)!.soll;
    for (const z of zuege) {
      for (const s of [0, 1]) {
        if (nach.get(z.nach)![s]! > Math.max(soll(z.nach) + toleranz, vorher.get(z.nach)![s]!)) return;
        const h = z.l.halter;
        if (h !== "A" && last(z.l)[s]! > 0) {
          if (nach.get(h)![s]! < Math.min(soll(h) - toleranz, vorher.get(h)![s]!)) return;
        }
      }
      if (
        z.l.halter !== "A" &&
        ![0, 1].some(
          (s) =>
            last(z.l)[s]! > 0 &&
            nach.get(z.l.halter)![s]! + last(z.l)[s]! >
              Math.max(soll(z.l.halter) + toleranz, vorher.get(z.l.halter)![s]!),
        )
      ) {
        return;
      }
    }
    const stufe = new Map([["A", 0]]);
    for (let r = 1; r <= 3; r++) {
      for (const z of zuege) if (stufe.get(z.l.halter) === r - 1 && !stufe.has(z.nach)) stufe.set(z.nach, r);
    }
    if (zuege.some((z) => (stufe.get(z.l.halter) ?? 99) + 1 > 3)) return;
    const k = zuege.filter((z) => z.l.halter !== "A").length;
    const offen = lgs
      .filter((_, i) => wahl[i] === null)
      .reduce((a, l) => a + last(l).reduce((b, x, s) => b + x * TAGE[s]!, 0), 0);
    let abw = 0;
    for (const p of andere) {
      for (const s of [0, 1]) {
        abw += TAGE[s]! * (Math.abs(nach.get(p.id)![s]! - p.soll) - Math.abs(vorher.get(p.id)![s]! - p.soll));
      }
    }
    const b = beste.get(k);
    if (!b || offen < b.offen || (offen === b.offen && abw < b.abw)) beste.set(k, { offen, abw });
  };
  const rek = (i: number) => {
    if (i === lgs.length) return pruefe();
    const l = lgs[i]!;
    for (const w of [
      l.halter === "A" ? null : l.halter,
      ...andere.filter((p) => p.id !== l.halter && p.faecher.includes(l.fach)).map((p) => p.id),
    ]) {
      wahl[i] = w;
      rek(i + 1);
    }
  };
  rek(0);
  // Wie in der Suche: mehr Wechsel zählen nur, wenn weniger offen bleibt.
  const reihe: Array<{ k: number; offen: number; abw: number }> = [];
  for (const k of [...beste.keys()].sort((a, b) => a - b)) {
    const b = beste.get(k)!;
    if (reihe.length === 0 || b.offen < reihe[reihe.length - 1]!.offen) reihe.push({ k, ...b });
  }
  return reihe;
}

const mini: AusfallParams = { plan_id: "H1", person_id: "A", gilt_ab: HJ[0]!.ab, gilt_bis: HJ[1]!.bis };

describe("Ausfall durchrechnen: Suche", () => {
  it("findet die Kette A → B → C, wenn keine direkte Übernahme möglich ist", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 400, faecher: ["X", "Y"] },
        { id: "C", soll: 400, faecher: ["Y"] },
      ],
      [
        { id: "7a-X", fach: "X", std: 400, halter: "A" },
        { id: "7b-Y", fach: "Y", std: 400, halter: "B" },
      ],
    );
    const r = berechneAusfall(abzug, mini);
    expect(r.lerngruppen[0]!.direkt).toEqual([]);
    expect(r.lerngruppen[0]!.ausgeschlossen).toEqual([
      { person_id: "B", kuerzel: "B", grund: "ohne Abgabe 3,0 Std. über der Obergrenze" },
    ]);
    expect(r.moeglichkeiten).toHaveLength(1);
    expect(r.moeglichkeiten[0]!.offen_ch).toBe(0);
    expect(r.moeglichkeiten[0]!.wechsel.map((w) => [w.stufe, w.von_kuerzel, w.nach_kuerzel])).toEqual([
      [1, "A", "B"],
      [2, "B", "C"],
    ]);
    expect(r.suche.abgebrochen).toBe(false);
  });

  it("geht bis zur dritten Stufe, aber nicht weiter", () => {
    // Jede Person ist voll; die Lerngruppe wandert A → B → C → D und bräuchte bei fünf Personen einen vierten Schritt.
    const kette = (anzahl: number) => {
      const faecher = ["X", "Y", "Z", "V"];
      const ids = ["A", "B", "C", "D", "E"].slice(0, anzahl);
      return miniAbzug(
        ids.map((id, i) => ({ id, soll: 400, faecher: [faecher[i - 1], faecher[i]].filter((f) => f !== undefined) })),
        ids.slice(0, -1).map((id, i) => ({ id: `L${i}`, fach: faecher[i]!, std: 400, halter: id })),
      );
    };
    expect(berechneAusfall(kette(4), mini).moeglichkeiten[0]).toMatchObject({ offen_ch: 0, zusatzwechsel: 2 });
    expect(berechneAusfall(kette(5), mini).moeglichkeiten).toEqual([]);
  });

  it("stimmt bei 150 kleinen Zufallsschulen mit vollständigem Durchprobieren überein", () => {
    let seed = 7;
    const zufall = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    let mitKette = 0;
    for (let nr = 0; nr < 150; nr++) {
      const faecher = ["X", "Y", "Z"];
      const personen: MiniPerson[] = ["A", "B", "C", "D", "E"].map((id) => ({
        id,
        soll: 0,
        faecher: faecher.filter(() => zufall(100) < 60),
      }));
      const lgs: MiniLg[] = [];
      const neu = (halter: MiniPerson) => {
        const fach = halter.faecher[zufall(halter.faecher.length)] ?? "X";
        const gilt = zufall(6);
        lgs.push({
          id: `L${lgs.length}`,
          fach,
          std: 200 + 100 * zufall(4),
          halter: halter.id,
          gilt_in: gilt === 0 ? "nur 1. HJ" : gilt === 1 ? "nur 2. HJ" : "beide",
          // Jede zweite Zufallsschule hat zusätzlich Schienen.
          schiene: nr % 2 === 1 ? ([null, "Schiene A", "Schiene B"][zufall(3)] ?? null) : null,
        });
      };
      for (let i = 0; i < 1 + zufall(3); i++) neu(personen[0]!);
      for (const p of personen.slice(1)) for (let i = 0; i < 1 + zufall(2); i++) if (lgs.length < 8) neu(p);
      for (const p of personen) {
        p.soll = lgs.filter((l) => l.halter === p.id).reduce((a, l) => a + l.std, 0) + 100 * (zufall(6) - 2);
        p.soll = Math.max(100, p.soll);
      }
      const erwartet = durchprobieren(personen, lgs);
      const r = berechneAusfall(miniAbzug(personen, lgs), mini);
      expect(r.suche.abgebrochen).toBe(false);
      const erste = new Map<number, AusfallMoeglichkeit>();
      for (const m of sortiereAusfallMoeglichkeiten(r.moeglichkeiten, "offen")) {
        if (!erste.has(m.zusatzwechsel)) erste.set(m.zusatzwechsel, m);
      }
      const ist = [...erste.values()]
        .sort((a, b) => a.zusatzwechsel - b.zusatzwechsel)
        .map((m) => ({ k: m.zusatzwechsel, offen: m.offen_ch, abw: m.saldo_abweichung_ch }));
      expect(ist, `Zufallsschule ${nr}`).toEqual(
        erwartet.map((e) => ({ k: e.k, offen: Math.round(e.offen / 366), abw: Math.round(e.abw / 366) })),
      );
      if (ist.some((x) => x.k > 0)) mitKette++;
    }
    expect(mitKette).toBeGreaterThan(20);
  }, 30_000);

  it("meldet ehrlich, wenn die Rechenschritte aufgebraucht sind", () => {
    const abzug = ladePlanAbzugAusDb(musterDb(false).db);
    const p = { plan_id: "2026/27-1", person_id: "P_014", gilt_ab: "2026-08-01", gilt_bis: "2027-01-31" };
    const r = berechneAusfall(abzug, { ...p, max_schritte: 5_000 });
    expect(r.suche.abgebrochen).toBe(true);
    expect(r.suche.vollstaendig_bis).toBeLessThan(r.suche.max_zusatzwechsel);
    expect(berechneAusfall(abzug, p)).toEqual(berechneAusfall(abzug, p));
  });
});

describe("Ausfall durchrechnen: Regeln an der Musterschule", () => {
  const conn = musterDb(true);
  const abzug = ladePlanAbzugAusDb(conn.db);
  const planId = "2026/27-1";
  const zeitraum = { gilt_ab: "2026-08-01", gilt_bis: "2027-01-31" };
  const lehrkraefte = abzug.personen.filter((p) => p.personalgruppe === "Lehrkraft" && !p.ist_platzhalter);

  it("setzt niemanden über die Grenze, doppelt, abwesend oder unqualifiziert ein (jede 9. Lehrkraft, beide Grenzen)", () => {
    const soll = berechneUnterrichtssollMap(abzug, planId);
    let geprueft = 0;
    for (const [i, a] of lehrkraefte.entries()) {
      if (i % 9 !== 0) continue;
      for (const obergrenze of ["toleranz", "blocker"] as const) {
        const params: AusfallParams = {
          plan_id: planId,
          person_id: a.person_id,
          ...zeitraum,
          obergrenze,
          max_schritte: 40_000,
        };
        const r = berechneAusfall(abzug, params);
        const alle = [...r.moeglichkeiten, ...r.lerngruppen.flatMap((l) => l.ketten.slice(0, 1))];
        for (const l of alle) {
          const f = berechneAusfallFolgen(
            abzug,
            // Einzelketten lassen die übrigen Lerngruppen offen; für die Prüfung zählt nur die Belegung.
            params,
            auswahlVon(l),
          );
          geprueft++;
          const lgIds = l.wechsel.map((w) => w.lerngruppe_id);
          expect(new Set(lgIds).size).toBe(lgIds.length);
          for (const w of l.wechsel) {
            expect(w.nach_person_id).not.toBe(a.person_id);
            expect(w.nach_person_id).not.toBe("P_007"); // im 1. Halbjahr vollständig abwesend
            expect(soll.get(w.nach_person_id)!.verfuegbar_ch).toBeGreaterThan(0);
            expect(["Lehrbefähigung", "Unterrichtserlaubnis"]).toContain(w.rang);
          }
          for (const p of f.personen) {
            if (p.faellt_aus) continue;
            expect(p.saldo_nachher_ch[0]!).toBeLessThanOrEqual(
              Math.max(obergrenze === "toleranz" ? 100 : 300, p.saldo_vorher_ch[0]!),
            );
            const uv = f.halbjahre[0]!.uv_salden.find((u) => u.person_id === p.person_id)!;
            expect(uv.nachher_ch).toBe(p.saldo_nachher_ch[0]);
            expect(uv.durchschnitt_ch).toBe(p.saldo_nachher_ch[0]);
          }
          expect(f.halbjahre[0]!.neue_konflikte.map((k) => k.code)).not.toContain("SALDO_BLOCKER");
          expect(f.halbjahre[0]!.neue_konflikte.map((k) => k.code)).not.toContain("PERSON_ABWESEND");
          expect(f.halbjahre[0]!.neue_konflikte.map((k) => k.code)).not.toContain("DOPPELTE_SCHIENE");
        }
      }
    }
    expect(geprueft).toBeGreaterThan(60);
  }, 30_000);

  it("bleibt für jede der 78 Lehrkräfte innerhalb der Rechenschritte und deckt mit Folgetäuschen mehr ab", () => {
    let direkt = 0;
    let mitTausch = 0;
    for (const a of lehrkraefte) {
      const r = berechneAusfall(abzug, { plan_id: planId, person_id: a.person_id, ...zeitraum, max_schritte: 40_000 });
      expect(r.suche.schritte).toBeLessThanOrEqual(80_000);
      const ohne = r.moeglichkeiten.filter((l) => l.zusatzwechsel === 0)[0];
      direkt += ohne?.offen_ch ?? r.betroffen_ch;
      mitTausch += r.moeglichkeiten[0]?.offen_ch ?? r.betroffen_ch;
    }
    expect(lehrkraefte).toHaveLength(78);
    expect(mitTausch).toBeLessThan(direkt / 2);
  }, 30_000);

  it("Abgewählte, vorgegebene und ausgenommene Angaben wirken; 📌 und entschiedene Fächer bleiben unberührt", () => {
    const basis: AusfallParams = { plan_id: planId, person_id: "P_001", ...zeitraum, max_schritte: 100_000 };
    const r = berechneAusfall(abzug, basis);
    const lg = r.lerngruppen.find((l) => l.direkt.length > 0)!;
    const ziel = lg.direkt[lg.direkt.length - 1]!;
    const mitVorgabe = berechneAusfall(abzug, {
      ...basis,
      vorgaben: [{ lerngruppe_id: lg.lerngruppe_id, person_id: ziel.person_id }],
    });
    expect(mitVorgabe.moeglichkeiten.length).toBeGreaterThan(0);
    for (const l of mitVorgabe.moeglichkeiten) {
      expect(l.wechsel.find((w) => w.lerngruppe_id === lg.lerngruppe_id)?.nach_person_id).toBe(ziel.person_id);
    }
    const ohne = berechneAusfall(abzug, { ...basis, ausgenommen: [ziel.person_id], abgewaehlt: [lg.lerngruppe_id] });
    for (const l of ohne.moeglichkeiten) {
      expect(l.wechsel.some((w) => w.lerngruppe_id === lg.lerngruppe_id)).toBe(false);
      expect(l.wechsel.some((w) => [w.nach_person_id, w.von_person_id].includes(ziel.person_id))).toBe(false);
    }

    // Folgetausch heraussuchen, dessen eigene Lerngruppe festlegen: sie darf dann nicht mehr abgegeben werden.
    const kette = r.moeglichkeiten.flatMap((l) => l.wechsel).find((w) => w.stufe === 2)!;
    const mitPin: PlanAbzug = {
      ...abzug,
      zuteilungen: [
        ...abzug.zuteilungen,
        {
          ...abzug.zuteilungen.find((z) => z.lerngruppe_id === kette.lerngruppe_id)!,
          ebene: "Vorbelegung der Schulleitung",
        },
      ],
    };
    const fachId = abzug.faecher.find((f) => f.kuerzel === kette.fach_kuerzel)!.fach_id;
    const entschieden: PlanAbzug = {
      ...abzug,
      fachschaftsstatus: [
        { plan_id: planId, fach_id: fachId, status: "entschieden", eingereicht_am: null, quelle_formular: null },
      ],
    };
    for (const l of berechneAusfall(mitPin, basis).moeglichkeiten) {
      expect(l.wechsel.map((w) => w.lerngruppe_id)).not.toContain(kette.lerngruppe_id);
    }
    const gesperrt = berechneAusfall(entschieden, basis);
    for (const l of gesperrt.moeglichkeiten) {
      expect(l.wechsel.map((w) => w.fach_kuerzel)).not.toContain(kette.fach_kuerzel);
    }
  });

  it("weist Auswahlen ab, die nicht zu den Regeln passen", () => {
    const basis: AusfallParams = { plan_id: planId, person_id: "P_001", ...zeitraum, max_schritte: 50_000 };
    const lg = berechneAusfall(abzug, basis).lerngruppen[0]!;
    const waehle = (person_id: string) => () =>
      berechneAusfallFolgen(abzug, basis, [{ lerngruppe_id: lg.lerngruppe_id, person_id }]);
    expect(waehle("P_007")).toThrow(/abwesend/);
    expect(waehle("P_001")).toThrow(/fällt selbst aus/);
    const voll = lg.ausgeschlossen.find((x) => x.grund.includes("Obergrenze"))!;
    expect(waehle(voll.person_id)).toThrow(/über der Obergrenze/);
    const fremdeLg = abzug.zuteilungen.find((z) => z.person_id === voll.person_id)!.lerngruppe_id;
    expect(() =>
      berechneAusfallFolgen(abzug, basis, [{ lerngruppe_id: fremdeLg, person_id: lehrkraefte[20]!.person_id }]),
    ).toThrow();
  });

  it("rechnet Befristung und Abgang als Ausschluss und Zeitanteile tagesgenau", () => {
    const orig = ladePlanAbzugAusDb(musterDb(false).db);
    const basis = { plan_id: "2027/28-1", person_id: "P_001" };
    const ganz = berechneAusfall(orig, { ...basis, gilt_ab: "2027-08-01", gilt_bis: "2028-07-31" });
    for (const l of ganz.moeglichkeiten) {
      // P_006/P_078 bis 31.10.2027, P_079 bis 31.12.2027
      expect(l.wechsel.some((w) => ["P_006", "P_078", "P_079"].includes(w.nach_person_id))).toBe(false);
    }
    // LG_0620 liegt nur im 1. Halbjahr bei P_001, danach bei P_007.
    expect(ganz.lerngruppen.find((l) => l.lerngruppe_id === "LG_0620")).toMatchObject({ gilt_bis: "2028-01-31" });

    const teil = { ...basis, gilt_ab: "2027-11-01", gilt_bis: "2028-03-15" };
    const r = berechneAusfall(orig, teil);
    expect(r.abschnitte.reduce((a, s) => a + s.tage, 0)).toBe(92 + 44);
    const f = berechneAusfallFolgen(orig, teil, auswahlVon(r.moeglichkeiten[0]!));
    expect(f.halbjahre.map((h) => h.ganzes_halbjahr)).toEqual([false, false]);
    const [h1] = f.halbjahre;
    const aufnehmend = f.personen.find((p) => !p.faellt_aus)!;
    const uv = h1!.uv_salden.find((u) => u.person_id === aufnehmend.person_id)!;
    // Zum Halbjahresbeginn unverändert, im Durchschnitt 92 von 184 Tagen.
    expect(uv.nachher_ch).toBe(uv.vorher_ch);
    const i1 = f.abschnitte.findIndex((a) => a.halbjahr === "2027/28-1");
    expect(uv.durchschnitt_ch - uv.vorher_ch).toBe(
      Math.round(((aufnehmend.saldo_nachher_ch[i1]! - aufnehmend.saldo_vorher_ch[i1]!) * 92) / 184),
    );
  });
});

describe("Ausfall durchrechnen: Folgen prüfen dieselben Regeln wie die Suche", () => {
  const w = (lerngruppe_id: string, person_id: string) => ({ lerngruppe_id, person_id });
  const folgen = (abzug: PlanAbzug, auswahl: ReturnType<typeof w>[], params: Partial<AusfallParams> = {}) =>
    berechneAusfallFolgen(abzug, { ...mini, ...params }, auswahl);
  const abgewiesen = (abzug: PlanAbzug, auswahl: ReturnType<typeof w>[], text: RegExp, params = {}) => {
    let fehler: unknown;
    try {
      folgen(abzug, auswahl, params);
    } catch (e) {
      fehler = e;
    }
    expect(fehler).toMatchObject({ status: 409, code: "AUSFALL_NICHT_MOEGLICH", message: expect.stringMatching(text) });
  };

  it("Qualifikation bei direkter Übernahme: fachfremd nur, wenn es zugelassen ist", () => {
    const abzug = ladePlanAbzugAusDb(musterDb(false).db);
    const params = { plan_id: "2027/28-1", person_id: "P_007", gilt_ab: "2027-08-01", gilt_bis: "2028-07-31" };
    abgewiesen(abzug, [w("LG_0629", "P_008")], /nicht qualifiziert/, params);
    const f = folgen(abzug, [w("LG_0629", "P_008")], { ...params, fachfremd: true });
    expect(f.moeglichkeit.wechsel[0]!.rang).toBe("fachfremd");
    expect(f.moeglichkeit.fachfremd_ch).toBeGreaterThan(0);
  });

  it("Qualifikation beim Folgetausch: immer nötig, auch wenn fachfremd zugelassen ist", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 400, faecher: ["X", "Y"] },
        { id: "C", soll: 400, faecher: ["Z"] },
      ],
      [
        { id: "LA", fach: "X", std: 400, halter: "A" },
        { id: "LB", fach: "Y", std: 400, halter: "B" },
      ],
    );
    abgewiesen(abzug, [w("LA", "B"), w("LB", "C")], /nicht qualifiziert/, { fachfremd: true });
  });

  it("Obergrenze: gilt in jedem Zeitabschnitt, nicht nur im Durchschnitt oder zu Beginn", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 600, faecher: ["X"] },
      ],
      [
        { id: "LA", fach: "X", std: 400, halter: "A" },
        { id: "LB", fach: "X", std: 400, halter: "B", gilt_in: "nur 2. HJ" },
      ],
    );
    abgewiesen(abzug, [w("LA", "B")], /über der Obergrenze/);
    expect(folgen(abzug, [w("LA", "B")], { gilt_bis: HJ[0]!.bis }).moeglichkeit.offen_ch).toBe(0);
    expect(folgen(abzug, [w("LA", "B")], { obergrenze: "blocker" }).moeglichkeit.offen_ch).toBe(0);
  });

  it("Untergrenze: niemand gibt so viel ab, dass der Saldo unter die Toleranz rutscht", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 200, faecher: ["X"] },
        { id: "B", soll: 600, faecher: ["X", "Y"] },
        { id: "C", soll: 600, faecher: ["Y"] },
      ],
      [
        { id: "LA", fach: "X", std: 200, halter: "A" },
        { id: "LB", fach: "Y", std: 600, halter: "B" },
      ],
    );
    abgewiesen(abzug, [w("LA", "B"), w("LB", "C")], /unter der Toleranz/);
  });

  it("Schiene: neben bisherigem Unterricht und zwischen zwei ausgewählten Lerngruppen", () => {
    const abzug = (b: string | null, zweite: string) =>
      miniAbzug(
        [
          { id: "A", soll: 400, faecher: ["X"] },
          { id: "B", soll: 900, faecher: ["X"] },
        ],
        [
          { id: "L1", fach: "X", std: 200, halter: "A", schiene: "7-1" },
          { id: "L2", fach: "X", std: 200, halter: "A", schiene: zweite },
          { id: "LB", fach: "X", std: 200, halter: "B", schiene: b },
        ],
      );
    abgewiesen(abzug("7-1", "7-2"), [w("L1", "B")], /gleichzeitig in Schiene 7-1/);
    abgewiesen(abzug(null, "7-1"), [w("L1", "B"), w("L2", "B")], /gleichzeitig in Schiene 7-1/);
    expect(folgen(abzug(null, "7-2"), [w("L1", "B"), w("L2", "B")]).moeglichkeit.offen_ch).toBe(0);
  });

  it("Stufe: ein vierter Schritt wird abgewiesen, ein Tausch ohne Anschluss auch", () => {
    const faecher = ["X", "Y", "Z", "V"];
    const ids = ["A", "B", "C", "D", "E"];
    const abzug = miniAbzug(
      ids.map((id, i) => ({ id, soll: 400, faecher: [faecher[i - 1], faecher[i]].filter((f) => f !== undefined) })),
      ids.slice(0, -1).map((id, i) => ({ id: `L${i}`, fach: faecher[i]!, std: 400, halter: id })),
    );
    abgewiesen(abzug, [w("L0", "B"), w("L1", "C"), w("L2", "D"), w("L3", "E")], /höchstens 3 Schritte/);
    abgewiesen(abzug, [w("L3", "E")], /zu keiner Übernahme/);
  });

  it("Vorbereitungsdienst: höchstens zehn Stunden, auch bei höherem Soll", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 1400, faecher: ["X"] },
      ],
      [
        { id: "LA", fach: "X", std: 400, halter: "A" },
        { id: "LB", fach: "X", std: 800, halter: "B" },
      ],
    );
    expect(folgen(abzug, [w("LA", "B")]).moeglichkeit.offen_ch).toBe(0);
    abzug.personen.find((p) => p.person_id === "B")!.status = "Vorbereitungsdienst";
    abgewiesen(abzug, [w("LA", "B")], /über der Obergrenze/, { obergrenze: "blocker" });
  });

  it("Folgetausch: nur, wenn die abgebende Person sonst über der Grenze läge", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 200, faecher: ["X"] },
        { id: "B", soll: 800, faecher: ["X", "Y"] },
        { id: "C", soll: 400, faecher: ["Y"] },
      ],
      [
        { id: "LA", fach: "X", std: 200, halter: "A" },
        { id: "LB", fach: "Y", std: 200, halter: "B" },
        { id: "LB2", fach: "Y", std: 400, halter: "B" },
      ],
    );
    expect(folgen(abzug, [w("LA", "B")]).moeglichkeit.offen_ch).toBe(0);
    abgewiesen(abzug, [w("LA", "B"), w("LB", "C")], /nicht nötig/);
  });

  it("Zahl der Folgetausche: höchstens sechs", () => {
    const schule = (std: number) =>
      miniAbzug(
        [
          { id: "A", soll: std, faecher: ["X"] },
          { id: "B", soll: 700, faecher: ["X", "Y"] },
          { id: "C", soll: 700, faecher: ["Y"] },
        ],
        [
          { id: "LA", fach: "X", std, halter: "A" },
          ...Array.from({ length: 7 }, (_, i) => ({ id: `B${i}`, fach: "Y", std: 100, halter: "B" })),
        ],
      );
    const wahl = (n: number) => [w("LA", "B"), ...Array.from({ length: n }, (_, i) => w(`B${i}`, "C"))];
    expect(folgen(schule(700), wahl(6)).moeglichkeit.zusatzwechsel).toBe(6);
    abgewiesen(schule(800), wahl(7), /höchstens 6/);
  });

  it("nimmt alles an, was die Suche ausgibt, auch mit Vorgaben und fachfremd, mit denselben Zahlen", () => {
    const schulen = [
      { abzug: ladePlanAbzugAusDb(musterDb(true).db), plan_id: "2026/27-1", gilt_ab: "2026-08-01", gilt_bis: "2027-01-31" },
      { abzug: ladePlanAbzugAusDb(musterDb(false).db), plan_id: "2027/28-1", gilt_ab: "2027-10-01", gilt_bis: "2028-07-31" },
    ];
    let geprueft = 0;
    let mitFachfremd = 0;
    for (const { abzug, ...rest } of schulen) {
      for (const person_id of ["P_001", "P_007", "P_014"]) {
        for (const fachfremd of [false, true]) {
          const params: AusfallParams = { ...rest, person_id, fachfremd, max_schritte: 30_000 };
          const r = berechneAusfall(abzug, params);
          const vorgaben = r.lerngruppen.flatMap((l) => [
            ...l.direkt.slice(-1).map((k) => w(l.lerngruppe_id, k.person_id)),
            ...l.ketten.slice(0, 1).map((k) => w(l.lerngruppe_id, k.wechsel[0]!.nach_person_id)),
          ]);
          const laeufe = [r, ...vorgaben.slice(0, 3).map((v) => berechneAusfall(abzug, { ...params, vorgaben: [v] }))];
          for (const m of laeufe.flatMap((l) => l.moeglichkeiten)) {
            const f = berechneAusfallFolgen(abzug, params, auswahlVon(m)).moeglichkeit;
            expect({ ...f, wechsel: null, beteiligte: null }).toEqual({ ...m, wechsel: null, beteiligte: null });
            geprueft++;
            if (m.fachfremd_ch > 0) mitFachfremd++;
          }
          for (const k of r.lerngruppen.flatMap((l) => l.ketten.slice(0, 2))) berechneAusfallFolgen(abzug, params, auswahlVon(k));
        }
      }
    }
    expect(geprueft).toBeGreaterThan(60);
    expect(mitFachfremd).toBeGreaterThan(0);
  }, 30_000);

  it("eine Vorgabe hebt die Qualifikation nicht auf", () => {
    const abzug = ladePlanAbzugAusDb(musterDb(false).db);
    const params: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_007",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-07-31",
      vorgaben: [w("LG_0629", "P_008")],
    };
    expect(berechneAusfall(abzug, params).moeglichkeiten).toEqual([]);
    expect(berechneAusfall(abzug, { ...params, fachfremd: true }).moeglichkeiten.length).toBeGreaterThan(0);
  });
});

describe("Ausfall durchrechnen: Variante anlegen und übernehmen", () => {
  const uebernimm = (vollePlanung: boolean, params: AusfallParams, waehle: (r: AusfallErgebnis) => AusfallMoeglichkeit) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fw-ausfall-"));
    const conn = musterDb(vollePlanung, path.join(tmp, "kern.sqlite"));
    try {
      const vorher = ladePlanAbzugAusDb(conn.db);
      const r = berechneAusfall(vorher, params);
      const m = waehle(r);
      const folgen = berechneAusfallFolgen(vorher, params, auswahlVon(m));
      const { variante_plan_id } = erstelleDeltaVarianteMitAenderungen(conn, {
        basis_plan_id: params.plan_id,
        bezeichnung: "Ausfall Test",
        benutzer_kennung: "test@sl",
        erwartete_basis_version: r.plan_version,
        ermittleAenderungen: (a) => berechneAusfallFolgen(a, params, auswahlVon(m)).aenderungen,
      });
      const mitVariante = ladePlanAbzugAusDb(conn.db);
      expect(mitVariante.zuteilungen).toEqual(vorher.zuteilungen);
      const vergleich = vergleicheVarianteMitHauptplan(mitVariante, variante_plan_id)!;
      expect(vergleich.hauptplan_konflikte_anzahl).toBe(0);
      uebernehmeDeltaVariante(conn, {
        variante_plan_id,
        backup_dir: path.join(tmp, "backups"),
        benutzer_kennung: "test@sl",
      });
      return { r, m, folgen, vergleich, nachher: ladePlanAbzugAusDb(conn.db) };
    } finally {
      conn.sqlite.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  };

  it("Kette mit offenem Rest: Stand nach Übernahme ist genau der vorhergesagte", () => {
    const params: AusfallParams = {
      plan_id: "2026/27-1",
      person_id: "P_001",
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
      max_schritte: 150_000,
    };
    const { m, folgen, vergleich, nachher } = uebernimm(
      true,
      params,
      (r) => r.moeglichkeiten.find((x) => x.zusatzwechsel >= 1 && x.offene_lerngruppen.length > 0)!,
    );
    const uv = berechneErweiterteUvKonflikte(nachher, params.plan_id);
    for (const s of folgen.halbjahre[0]!.uv_salden) {
      expect(uv.saldenAktiv.get(s.person_id)!.saldo_ch).toBe(s.nachher_ch);
      const v = vergleich.betroffene_personen.find((p) => p.person_id === s.person_id);
      if (v) expect([v.alt_saldo_ch, v.neu_saldo_ch]).toEqual([s.vorher_ch, s.nachher_ch]);
    }
    const wirksam = new Map(
      ermittleWirksameZuteilungen(nachher, params.plan_id)
        .filter((w) => !w.zuteilung.doppelbesetzung)
        .map((w) => [w.lerngruppe.lerngruppe_id, w.zuteilung.person_id]),
    );
    for (const w of m.wechsel) expect(wirksam.get(w.lerngruppe_id)).toBe(w.nach_person_id);
    for (const id of m.offene_lerngruppen) {
      expect(wirksam.has(id)).toBe(false);
      expect(uv.konflikte.some((k) => k.code === "UNBESETZTE_LERNGRUPPE" && k.lerngruppe_id === id)).toBe(true);
    }
    expect([...wirksam.values()]).not.toContain("P_001");
    expect(vergleich.deltas.filter((d) => d.neu_person_kuerzel === null)).toHaveLength(m.offene_lerngruppen.length);
  });

  it("Ausfall über den Halbjahreswechsel: beide Halbjahre wie vorhergesagt, danach gilt wieder der alte Plan", () => {
    const params: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-10-01",
      gilt_bis: "2028-03-31",
    };
    const { m, folgen, nachher } = uebernimm(false, params, (r) => r.moeglichkeiten[0]!);
    const ws = berechneUvWorkspace(nachher, "2027/28-2", "2027-05-10")!;
    for (const s of folgen.halbjahre[1]!.uv_salden) {
      expect(ws.lehrkraefte.find((l) => l.person_id === s.person_id)!.saldo_aktiv_ch).toBe(s.nachher_ch);
    }
    for (const w of m.wechsel.filter((x) => x.stufe === 1)) {
      const reihe = berechneEffektiveZeitscheiben(
        nachher.zuteilungen.filter((z) => z.lerngruppe_id === w.lerngruppe_id),
        "2027-08-01",
        "2028-07-31",
        false,
      );
      expect(reihe[0]).toMatchObject({ person_id: "P_001", gilt_bis: "2027-09-30" });
      expect(reihe[1]).toMatchObject({ person_id: w.nach_person_id, gilt_ab: "2027-10-01" });
      // LG_0620 geht im 2. Halbjahr ohnehin an eine andere Person über.
      if (w.lerngruppe_id !== "LG_0620" && reihe.length > 2) {
        expect(reihe[2]).toMatchObject({ person_id: "P_001", gilt_ab: "2028-04-01" });
      }
    }
  });

  it("legt bei einem Fehler in einer Änderung gar nichts an und erkennt einen geänderten Hauptplan", () => {
    const conn = musterDb(false);
    const planstaende = () => ladePlanAbzugAusDb(conn.db).planstaende.length;
    const vorher = planstaende();
    const abzug = ladePlanAbzugAusDb(conn.db);
    const params: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-07-31",
    };
    const m = berechneAusfall(abzug, params).moeglichkeiten[0]!;
    const { aenderungen } = berechneAusfallFolgen(abzug, params, auswahlVon(m));
    const lege = (version: number, kaputt: boolean) => () =>
      erstelleDeltaVarianteMitAenderungen(conn, {
        basis_plan_id: "2027/28-1",
        bezeichnung: "Ausfall",
        benutzer_kennung: "test@sl",
        erwartete_basis_version: version,
        ermittleAenderungen: () =>
          kaputt ? [...aenderungen, { ...aenderungen[0]!, ersetzt_person_id: "P_050" }] : aenderungen,
      });
    expect(lege(1, true)).toThrow();
    expect(lege(99, false)).toThrow(/zwischenzeitlich geändert/);
    expect(planstaende()).toBe(vorher);
    expect(ladePlanAbzugAusDb(conn.db).variante_aenderungen).toHaveLength(1);
    lege(1, false)();
    expect(ladePlanAbzugAusDb(conn.db).variante_aenderungen).toHaveLength(1 + aenderungen.length);
    // Ein gültiger Plan bleibt für Varianten gesperrt.
    expect(() =>
      erstelleDeltaVarianteMitAenderungen(conn, {
        basis_plan_id: "2026/27-1",
        bezeichnung: "Ausfall",
        benutzer_kennung: "test@sl",
        erwartete_basis_version: 1,
        ermittleAenderungen: () => aenderungen,
      }),
    ).toThrow(/Planung/);
  });

  it("Befund H1 (1): verdeckter Fachschaftsvorschlag von abwesender 2.-HJ-Lehrkraft P_007 auf LG_0620 rückt nicht nach, parallele Doppelbesetzung bleibt erhalten", () => {
    const basis = ladePlanAbzugAusDb(musterDb(false).db);
    // P_001 führt LG_0620 im 1. HJ als SL-Entscheidung; darunter liegt ein verdeckter Vorschlag der im 1. HJ
    // abwesenden P_007 (die LG_0620 regulär erst im 2. HJ führt). Außerdem hat P_055 im 1. HJ sowohl eine
    // wirksame Doppelbesetzung als auch einen verdeckten Hauptbesetzungs-Vorschlag auf LG_0620.
    const abzug: PlanAbzug = {
      ...basis,
      kapazitaeten: basis.kapazitaeten.map((k) =>
        k.person_id === "P_007" && k.plan_id === "2027/28-1" ? { ...k, abwesenheit_ch: k.umfang_ch } : k,
      ),
      zuteilungen: [
        ...basis.zuteilungen.map((z) =>
          z.lerngruppe_id === "LG_0620" && z.person_id === "P_001"
            ? { ...z, ebene: "Entscheidung der Schulleitung" }
            : z,
        ),
        {
          lerngruppe_id: "LG_0620",
          person_id: "P_007",
          ebene: "Vorschlag der Fachschaft",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
        {
          lerngruppe_id: "LG_0620",
          person_id: "P_055",
          ebene: "Entscheidung der Schulleitung",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: true,
        },
        {
          lerngruppe_id: "LG_0620",
          person_id: "P_055",
          ebene: "Vorschlag der Fachschaft",
          gilt_ab: "2027-08-01",
          gilt_bis: "2028-01-31",
          wochenstunden_ch: 200,
          deputat_stunden_ch: 200,
          doppelbesetzung: false,
        },
      ],
    };

    const params: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-07-31",
    };
    // Nur eine andere Lerngruppe von P_001 vergeben, sodass LG_0620 im 1. HJ offen bleibt.
    const folgen = berechneAusfallFolgen(abzug, params, [{ lerngruppe_id: "LG_0616", person_id: "P_002" }]);
    expect(folgen.offene.map((o) => o.lerngruppe_id)).toContain("LG_0620");
    expect(
      folgen.aenderungen.some(
        (a) =>
          a.aktion === "delete" &&
          a.lerngruppe_id === "LG_0620" &&
          a.person_id === "P_007" &&
          a.gilt_ab === "2027-08-01" &&
          a.gilt_bis === "2028-01-31" &&
          a.doppelbesetzung === false,
      ),
    ).toBe(true);
    expect(
      folgen.aenderungen.some(
        (a) =>
          a.aktion === "delete" &&
          a.lerngruppe_id === "LG_0620" &&
          a.person_id === "P_055" &&
          a.doppelbesetzung === false,
      ),
    ).toBe(true);

    const nachher = wendeAusfallAenderungenAn(abzug, folgen.aenderungen);
    const hj1 = ermittleWirksameZuteilungen(abzug, "2027/28-1", nachher).filter(
      (w) => w.lerngruppe.lerngruppe_id === "LG_0620",
    );
    // Keine Hauptbesetzung im 1. HJ (weder P_007 noch P_055 rücken nach), parallele Doppelbesetzung P_055 bleibt!
    expect(hj1.filter((w) => !w.zuteilung.doppelbesetzung)).toEqual([]);
    expect(hj1.filter((w) => w.zuteilung.doppelbesetzung).map((w) => w.zuteilung.person_id)).toEqual(["P_055"]);
    // Im 2. HJ bleibt P_007 unverändert wirksame Hauptbesetzung auf LG_0620.
    const hj2 = ermittleWirksameZuteilungen(abzug, "2027/28-2", nachher).filter(
      (w) => w.lerngruppe.lerngruppe_id === "LG_0620" && !w.zuteilung.doppelbesetzung,
    );
    expect(hj2.map((w) => w.zuteilung.person_id)).toEqual(["P_007"]);
    // Kein PERSON_ABWESEND-Konflikt durch ein nachgerücktes P_007 im 1. HJ.
    expect(
      folgen.halbjahre[0]!.neue_konflikte.some((k) => k.code === "PERSON_ABWESEND" && k.person_id === "P_007"),
    ).toBe(false);
  });

  it("Befund H1 (2): P_007 wird bei ganzjährigem Ausfall von P_001 für LG_0620 im 1. HJ nicht fälschlich ausgeschlossen", () => {
    const abzug = ladePlanAbzugAusDb(musterDb(false).db);
    const params: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-07-31",
    };
    const r = berechneAusfall(abzug, params);
    const lg0620 = r.lerngruppen.find((l) => l.lerngruppe_id === "LG_0620")!;
    expect(lg0620.ausgeschlossen.find((a) => a.person_id === "P_007")).toBeUndefined();
    expect(lg0620.direkt.some((k) => k.person_id === "P_007")).toBe(true);

    // Auch in berechneAusfallFolgen darf P_007 LG_0620 für das 1. HJ übernehmen.
    const f = berechneAusfallFolgen(abzug, params, [{ lerngruppe_id: "LG_0620", person_id: "P_007" }]);
    expect(f.moeglichkeit.wechsel[0]).toMatchObject({ lerngruppe_id: "LG_0620", nach_person_id: "P_007" });

    // Gegenprobe: Wer im selben Zeitabschnitt bereits Doppelbesetzung ist (P_060 auf LG_0053), bleibt ausgeschlossen.
    const abzug26 = ladePlanAbzugAusDb(musterDb(true).db);
    const r55 = berechneAusfall(abzug26, {
      plan_id: "2026/27-1",
      person_id: "P_055",
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
      max_schritte: 20_000,
    });
    const lg0053 = r55.lerngruppen.find((l) => l.lerngruppe_id === "LG_0053")!;
    expect(lg0053.ausgeschlossen.find((a) => a.person_id === "P_060")).toMatchObject({
      grund: "bereits in dieser Lerngruppe eingesetzt",
    });
  });

  it("Befund M1: Doppelbesetzung der ausfallenden Person (P_060 / LG_0053) wird aus Änderungen, Saldo, Umbesetzungsliste und Variante entfernt", () => {
    const params: AusfallParams = {
      plan_id: "2026/27-1",
      person_id: "P_060",
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
      max_schritte: 40_000,
    };
    const { r, folgen, vergleich, nachher } = uebernimm(true, params, (erg) => erg.moeglichkeiten[0]!);
    expect(r.hinweise.some((h) => h.includes("Doppelbesetzung") && h.includes("5a"))).toBe(true);
    expect(
      folgen.aenderungen.some(
        (a) =>
          a.aktion === "delete" &&
          a.lerngruppe_id === "LG_0053" &&
          a.person_id === "P_060" &&
          a.doppelbesetzung === true &&
          a.deputat_stunden_ch === 200,
      ),
    ).toBe(true);
    expect(folgen.entfallende_doppelbesetzungen).toEqual([
      {
        lerngruppe_id: "LG_0053",
        fach_kuerzel: "M",
        klasse: "5a",
        bezeichnung: "5a",
        stunden_ch: 200,
        gilt_ab: "2026-08-01",
        gilt_bis: "2027-01-31",
      },
    ]);

    const p60 = folgen.personen.find((p) => p.person_id === "P_060")!;
    const p60Uv = folgen.halbjahre[0]!.uv_salden.find((u) => u.person_id === "P_060")!;
    // P_060 hatte 25,5 Std. Soll und 25,0 Std. Ist (23 Haupt + 2 Doppel); nach vollständigem Wegfall bleibt 0 Ist → -25,5 Std.
    expect(p60.saldo_vorher_ch).toEqual([-50]);
    expect(p60.saldo_nachher_ch).toEqual([-2550]);
    expect(p60Uv.nachher_ch).toBe(-2550);
    expect(p60Uv.durchschnitt_ch).toBe(-2550);

    // Nach Übernahme der Variante: P_060 hat keine Doppelbesetzung mehr auf LG_0053, Hauptbesetzung P_055 bleibt.
    expect(vergleich.hauptplan_konflikte_anzahl).toBe(0);
    const wirksamLg53 = ermittleWirksameZuteilungen(nachher, "2026/27-1").filter(
      (w) => w.lerngruppe.lerngruppe_id === "LG_0053",
    );
    expect(wirksamLg53.map((w) => [w.zuteilung.person_id, w.zuteilung.doppelbesetzung])).toEqual([["P_055", false]]);
    const uv = berechneErweiterteUvKonflikte(nachher, "2026/27-1");
    expect(uv.saldenAktiv.get("P_060")!.saldo_ch).toBe(-2550);
    expect(uv.konflikte.some((k) => k.code === "UNBESETZTE_LERNGRUPPE" && k.lerngruppe_id === "LG_0053")).toBe(false);
  });

  it("Befund M2: Halbjahresdurchschnitt bei unterjährigem Kapazitätswechsel von P_002 wird tagesgewichtet über alle Zeitscheiben berechnet", () => {
    const basis = ladePlanAbzugAusDb(musterDb(false).db);
    // P_002 wechselt in 2027/28-1 zum 01.11. von 15,0 auf 25,5 Std. Umfang (Anrechnung 0,5 Std., Ist 16,0 Std.):
    // 01.08.–31.10. (92 Tage): Soll 14,5 → Saldo +1,5 Std. (+150 ch)
    // 01.11.–31.01. (92 Tage): Soll 25,0 → Saldo −9,0 Std. (−900 ch)
    // Echter Halbjahresdurchschnitt vorher: (92 × 150 + 92 × −900) / 184 = −375 ch (−3,75 Std.)
    // Nach Übernahme von LG_0620 (+2,0 Std.) ab 01.11.: (92 × 150 + 92 × −700) / 184 = −275 ch (−2,75 Std.)
    const kapP002 = basis.kapazitaeten.find((k) => k.person_id === "P_002" && k.plan_id === "2027/28-1")!;
    const abzug: PlanAbzug = {
      ...basis,
      kapazitaeten: [
        ...basis.kapazitaeten.filter((k) => !(k.person_id === "P_002" && k.plan_id === "2027/28-1")),
        { ...kapP002, gilt_ab: "2027-08-01", gilt_bis: "2027-10-31", umfang_ch: 1500 },
        { ...kapP002, gilt_ab: "2027-11-01", gilt_bis: "2028-01-31", umfang_ch: 2550 },
      ],
    };
    const folgen = berechneAusfallFolgen(
      abzug,
      { plan_id: "2027/28-1", person_id: "P_001", gilt_ab: "2027-11-01", gilt_bis: "2028-01-31" },
      [{ lerngruppe_id: "LG_0620", person_id: "P_002" }],
    );
    const p002 = folgen.personen.find((p) => p.person_id === "P_002")!;
    expect(p002.saldo_vorher_ch).toEqual([-900]);
    expect(p002.saldo_nachher_ch).toEqual([-700]);

    const uvP002 = folgen.halbjahre[0]!.uv_salden.find((u) => u.person_id === "P_002")!;
    // UV-Stand zum Halbjahresbeginn bleibt +1,5 Std. (unverändert), tagesgewichteter Halbjahresdurchschnitt −3,75 → −2,75 Std.
    expect(uvP002.vorher_ch).toBe(150);
    expect(uvP002.nachher_ch).toBe(150);
    expect(uvP002.durchschnitt_vorher_ch).toBe(-375);
    expect(uvP002.durchschnitt_ch).toBe(-275);
  });

  it("Runde 2 (1): Epochenausgleich im unberührten 1. HJ blockiert weder Direktübernahme im 2. HJ noch Folgen und erzwingt keinen 1.-HJ-Folgetausch", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 200, faecher: ["X"] },
        { id: "B", soll: 400, faecher: ["X", "Y"] },
        { id: "C", soll: 400, faecher: ["Y"] },
      ],
      [
        { id: "LA_HJ2", fach: "X", std: 200, halter: "A", gilt_in: "nur 2. HJ" },
        { id: "LB_HJ1_A", fach: "Y", std: 400, halter: "B", gilt_in: "nur 1. HJ" },
        { id: "LB_HJ1_B", fach: "Y", std: 200, halter: "B", gilt_in: "nur 1. HJ" },
      ],
    );

    const r = berechneAusfall(abzug, mini);
    const lg = r.lerngruppen.find((l) => l.lerngruppe_id === "LA_HJ2")!;
    expect(lg.ausgeschlossen).toEqual([]);
    expect(lg.direkt.map((k) => k.person_id)).toEqual(["B"]);
    expect(lg.direkt[0]!.saldo_vorher_ch).toEqual([200, -400]);
    expect(lg.direkt[0]!.saldo_nachher_ch).toEqual([200, -200]);

    expect(r.moeglichkeiten).toHaveLength(1);
    expect(r.moeglichkeiten[0]!).toMatchObject({ offen_ch: 0, zusatzwechsel: 0 });
    expect(r.moeglichkeiten[0]!.wechsel.map((w) => [w.lerngruppe_id, w.von_kuerzel, w.nach_kuerzel])).toEqual([
      ["LA_HJ2", "A", "B"],
    ]);

    const folgen = berechneAusfallFolgen(abzug, mini, [{ lerngruppe_id: "LA_HJ2", person_id: "B" }]);
    expect(folgen.offene).toEqual([]);
    expect(folgen.moeglichkeit.zusatzwechsel).toBe(0);
    const personB = folgen.personen.find((p) => p.person_id === "B")!;
    expect(personB.saldo_vorher_ch).toEqual([200, -400]);
    expect(personB.saldo_nachher_ch).toEqual([200, -200]);

    // Sachfremder Folgetausch im unberührten 1. HJ bleibt als unnötig abgewiesen.
    expect(() =>
      berechneAusfallFolgen(abzug, mini, [
        { lerngruppe_id: "LA_HJ2", person_id: "B" },
        { lerngruppe_id: "LB_HJ1_B", person_id: "C" },
      ]),
    ).toThrow(/nicht nötig/);

    // Gegenprobe: Eine zusätzliche 1.-HJ-Lerngruppe von A erhöht den bereits überzogenen 1. HJ aktiv und verlangt Abgabe.
    const abzugMitHj1 = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 400, faecher: ["X", "Y"] },
        { id: "C", soll: 400, faecher: ["Y"] },
      ],
      [
        { id: "LA_HJ1", fach: "X", std: 200, halter: "A", gilt_in: "nur 1. HJ" },
        { id: "LB_HJ1_A", fach: "Y", std: 400, halter: "B", gilt_in: "nur 1. HJ" },
        { id: "LB_HJ1_B", fach: "Y", std: 200, halter: "B", gilt_in: "nur 1. HJ" },
      ],
    );
    const rHj1 = berechneAusfall(abzugMitHj1, mini);
    const lgHj1 = rHj1.lerngruppen.find((l) => l.lerngruppe_id === "LA_HJ1")!;
    expect(lgHj1.direkt).toEqual([]);
    expect(lgHj1.ausgeschlossen).toEqual([
      { person_id: "B", kuerzel: "B", grund: "ohne Abgabe 3,0 Std. über der Obergrenze" },
    ]);
    expect(() => berechneAusfallFolgen(abzugMitHj1, mini, [{ lerngruppe_id: "LA_HJ1", person_id: "B" }])).toThrow(
      /über der Obergrenze/,
    );
    const folgenTausch = berechneAusfallFolgen(abzugMitHj1, mini, [
      { lerngruppe_id: "LA_HJ1", person_id: "B" },
      { lerngruppe_id: "LB_HJ1_B", person_id: "C" },
    ]);
    expect(folgenTausch.moeglichkeit.offen_ch).toBe(0);
    expect(folgenTausch.moeglichkeit.zusatzwechsel).toBe(1);
    expect(folgenTausch.personen.find((p) => p.person_id === "B")!.saldo_nachher_ch).toEqual([200, -400]);

    // Runde 2 (4): Entfernte ungenutzte Felder erscheinen nicht mehr im Ergebnis.
    expect("rahmen_ab" in r).toBe(false);
    expect("rahmen_bis" in r).toBe(false);
    expect("halbjahr_tage" in r.abschnitte[0]!).toBe(false);
  });

  it("Runde 2 (2): Weitere Aufgaben berücksichtigen einsatz.detail und Einsatzzeiträume (beginnt_am/endet_am)", () => {
    const basis = ladePlanAbzugAusDb(musterDb(true).db);
    const params: AusfallParams = {
      plan_id: "2026/27-1",
      person_id: "P_030",
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
      max_schritte: 20_000,
    };

    const r = berechneAusfall(basis, params);
    const kl5a = r.aufgaben.find(
      (a) => a.bezeichnung === "Klassenleitung (Sekundarstufe I)" && a.detail === "5a",
    );
    expect(kl5a).toEqual({
      bezeichnung: "Klassenleitung (Sekundarstufe I)",
      detail: "5a",
      rolle: "Leitung",
      anrechnung_ch: 0,
      weitere_traeger: ["ROT"],
    });
    const kl10a = r.aufgaben.find(
      (a) => a.bezeichnung === "Klassenleitung (Sekundarstufe I)" && a.detail === "10a",
    );
    expect(kl10a).toEqual({
      bezeichnung: "Klassenleitung (Sekundarstufe I)",
      detail: "10a",
      rolle: "Stellvertretung",
      anrechnung_ch: 0,
      weitere_traeger: ["ROT"],
    });

    // Nach Entfernen von P_052 (ROT) aus Klasse 5a ist weitere_traeger leer (Warnung „keine Vertretung eingetragen“).
    const ohneP52In5a: PlanAbzug = {
      ...basis,
      einsaetze: basis.einsaetze.filter(
        (e) => !(e.plan_id === "2026/27-1" && e.aufgabe_id === "A_GVP_KL" && e.detail === "5a" && e.person_id === "P_052"),
      ),
    };
    const rAllein = berechneAusfall(ohneP52In5a, params);
    expect(
      rAllein.aufgaben.find((a) => a.bezeichnung === "Klassenleitung (Sekundarstufe I)" && a.detail === "5a")
        ?.weitere_traeger,
    ).toEqual([]);
    expect(
      rAllein.aufgaben.find((a) => a.bezeichnung === "Klassenleitung (Sekundarstufe I)" && a.detail === "10a")
        ?.weitere_traeger,
    ).toEqual(["ROT"]);

    // Einsatz mit endet_am = 2026-09-30 erscheint bei Ausfall 2026-11-01..2027-01-31 weder als Aufgabe noch als weiterer Träger.
    const mitBefristetenEinsaetzen: PlanAbzug = {
      ...basis,
      einsaetze: basis.einsaetze.map((e) => {
        if (e.plan_id === "2026/27-1" && e.aufgabe_id === "A_GVP_KL" && e.detail === "5a" && e.person_id === "P_030") {
          return { ...e, endet_am: "2026-09-30" };
        }
        if (e.plan_id === "2026/27-1" && e.aufgabe_id === "A_GVP_KL" && e.detail === "10a" && e.person_id === "P_052") {
          return { ...e, endet_am: "2026-09-30" };
        }
        return e;
      }),
    };
    const rSpaeter = berechneAusfall(mitBefristetenEinsaetzen, {
      ...params,
      gilt_ab: "2026-11-01",
      gilt_bis: "2027-01-31",
    });
    expect(rSpaeter.aufgaben.find((a) => a.detail === "5a")).toBeUndefined();
    expect(rSpaeter.aufgaben.find((a) => a.detail === "10a")?.weitere_traeger).toEqual([]);
  });

  it("Runde 3 (1): gesperrte und abgewählte Lerngruppen ignorieren Vorgaben konsistent und gesperrte liefern keine Einzelkandidaten", () => {
    const basis = ladePlanAbzugAusDb(musterDb(false).db);
    const lg616 = basis.lerngruppen.find((l) => l.lerngruppe_id === "LG_0616")!;
    const aufgabe616 = basis.aufgaben.find((a) => a.aufgabe_id === lg616.aufgabe_id)!;

    // 1) Abgewählte Lerngruppe mit gesetzter Vorgabe: einbezogen=false, vorgabe_person_id=null.
    const rAbgewaehlt = berechneAusfall(basis, {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-01-31",
      abgewaehlt: ["LG_0616"],
      vorgaben: [{ lerngruppe_id: "LG_0616", person_id: "P_002" }],
    });
    const entryAbg = rAbgewaehlt.lerngruppen.find((l) => l.lerngruppe_id === "LG_0616")!;
    expect(entryAbg.einbezogen).toBe(false);
    expect(entryAbg.vorgabe_person_id).toBeNull();

    // 2) Gesperrtes Fach („entschieden“) mit gesetzter Vorgabe: einbezogen=false, direkt/ketten/ausgeschlossen leer, vorgabe_person_id=null.
    const mitGesperrt: PlanAbzug = {
      ...basis,
      fachschaftsstatus: [
        ...(basis.fachschaftsstatus ?? []).filter(
          (f) => !(f.plan_id === "2027/28-1" && f.fach_id === aufgabe616.fach_id),
        ),
        {
          plan_id: "2027/28-1",
          fach_id: aufgabe616.fach_id!,
          status: "entschieden",
          quelle_formular: null,
          eingereicht_am: null,
        },
      ],
    };
    const rGesperrt = berechneAusfall(mitGesperrt, {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-01-31",
      vorgaben: [{ lerngruppe_id: "LG_0616", person_id: "P_002" }],
    });
    const entryGesp = rGesperrt.lerngruppen.find((l) => l.lerngruppe_id === "LG_0616")!;
    expect(entryGesp.einbezogen).toBe(false);
    expect(entryGesp.gesperrt_grund).toBeTruthy();
    expect(entryGesp.vorgabe_person_id).toBeNull();
    expect(entryGesp.direkt).toEqual([]);
    expect(entryGesp.ketten).toEqual([]);
    expect(entryGesp.ausgeschlossen).toEqual([]);
  });

  it("Runde 4 (1 & 4): P_006 (KRA) in 2026/27-1 meldet nachgewiesene Vollabdeckung (vollstaendig_bis = max_zusatzwechsel) und entfernte Felder fehlen", () => {
    const abzug = ladePlanAbzugAusDb(musterDb(false).db);
    const r = berechneAusfall(abzug, {
      plan_id: "2026/27-1",
      person_id: "P_006",
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
    });
    expect(r.person.kuerzel).toBe("KRA");
    expect(r.moeglichkeiten.length).toBeGreaterThan(0);
    expect(r.moeglichkeiten[0]!.offen_ch).toBe(0);
    expect(r.moeglichkeiten[0]!.fachfremd_ch).toBe(0);
    expect(r.suche.vollstaendig_bis).toBe(r.suche.max_zusatzwechsel);
    // Runde 4 (4): vier entfernte ungenutzte Felder erscheinen nicht mehr im Ergebnis.
    expect("max_schritte" in r.suche).toBe(false);
    expect("jahrgang" in r.lerngruppen[0]!).toBe(false);
    expect("kursart" in r.lerngruppen[0]!).toBe(false);
    expect("gilt_in" in r.lerngruppen[0]!).toBe(false);
  });

  it("Runde 4 (2): unnötige zyklische Folgetausche werden in berechneAusfallFolgen abgewiesen, echte Ringtausche bleiben erlaubt", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 200, faecher: ["X"] },
        { id: "B", soll: 600, faecher: ["X", "Y", "Z"] },
        { id: "C", soll: 400, faecher: ["Y", "Z"] },
      ],
      [
        { id: "LA", fach: "X", std: 200, halter: "A" },
        { id: "LB", fach: "Y", std: 400, halter: "B" },
        { id: "LC", fach: "Z", std: 400, halter: "C" },
      ],
    );
    // B liegt nach LA→B bei 6,0 Std. <= 7,0 Std. (max); der geschlossene Zyklus LB→C, LC→B ist unnötig.
    expect(berechneAusfallFolgen(abzug, mini, [{ lerngruppe_id: "LA", person_id: "B" }]).moeglichkeit).toMatchObject({
      offen_ch: 0,
      zusatzwechsel: 0,
    });
    let fehler: unknown;
    try {
      berechneAusfallFolgen(abzug, mini, [
        { lerngruppe_id: "LA", person_id: "B" },
        { lerngruppe_id: "LB", person_id: "C" },
        { lerngruppe_id: "LC", person_id: "B" },
      ]);
    } catch (e) {
      fehler = e;
    }
    expect(fehler).toMatchObject({
      status: 409,
      code: "AUSFALL_NICHT_MOEGLICH",
      message: expect.stringMatching(/nicht nötig/),
    });

    // Gegenprobe 1: Echter Ringtausch bei tatsächlicher Überlastung von B (LA = 4 Std. -> B wäre 8 > 7; C gibt 3 Std. zurück -> B=7, C=5).
    const echterRing = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 600, faecher: ["X", "Y", "Z"] },
        { id: "C", soll: 400, faecher: ["Y", "Z"] },
      ],
      [
        { id: "LA", fach: "X", std: 400, halter: "A" },
        { id: "LB", fach: "Y", std: 400, halter: "B" },
        { id: "LC", fach: "Z", std: 300, halter: "C" },
        { id: "LC_REST", fach: "Z", std: 100, halter: "C" },
      ],
    );
    const fRing = berechneAusfallFolgen(echterRing, mini, [
      { lerngruppe_id: "LA", person_id: "B" },
      { lerngruppe_id: "LB", person_id: "C" },
      { lerngruppe_id: "LC", person_id: "B" },
    ]);
    expect(fRing.moeglichkeit).toMatchObject({ offen_ch: 0, zusatzwechsel: 2 });

    // Gegenprobe 2: Auch bei echter Überlastung von B wird ein angehängter unnötiger 2er-Zyklus abgewiesen.
    const mitExtraZyklus = miniAbzug(
      [
        { id: "A", soll: 200, faecher: ["X"] },
        { id: "B", soll: 400, faecher: ["X", "Y", "Z"] },
        { id: "C", soll: 400, faecher: ["Y", "Z"] },
        { id: "D", soll: 400, faecher: ["Y"] },
      ],
      [
        { id: "LA", fach: "X", std: 200, halter: "A" },
        { id: "LB1", fach: "Y", std: 200, halter: "B" },
        { id: "LB2", fach: "Y", std: 200, halter: "B" },
        { id: "LC", fach: "Z", std: 200, halter: "C" },
        { id: "LC_REST", fach: "Z", std: 200, halter: "C" },
      ],
    );
    let extraFehler: unknown;
    try {
      berechneAusfallFolgen(mitExtraZyklus, mini, [
        { lerngruppe_id: "LA", person_id: "B" },
        { lerngruppe_id: "LB1", person_id: "C" },
        { lerngruppe_id: "LC", person_id: "B" },
        { lerngruppe_id: "LB2", person_id: "D" },
      ]);
    } catch (e) {
      extraFehler = e;
    }
    expect(extraFehler).toMatchObject({
      status: 409,
      code: "AUSFALL_NICHT_MOEGLICH",
      message: expect.stringMatching(/nicht nötig/),
    });
  });

  it("Runde 4 (3): Vorbereitungsdienst-Obergrenze deckelt nur selbstständigen Unterricht (ohne Doppelbesetzung)", () => {
    const baueLaaSchule = (ausfallStd: number) => {
      const abzug = miniAbzug(
        [
          { id: "A", soll: ausfallStd, faecher: ["X"] },
          { id: "B", soll: 1000, faecher: ["X"] },
          { id: "C", soll: 1000, faecher: ["Y"] },
        ],
        [
          { id: "LA", fach: "X", std: ausfallStd, halter: "A" },
          { id: "LB_HAUPT", fach: "X", std: 600, halter: "B" },
          { id: "LC_MAIN", fach: "Y", std: 200, halter: "C" },
        ],
      );
      abzug.personen.find((p) => p.person_id === "B")!.status = "Vorbereitungsdienst";
      // 2,0 Std. Doppelbesetzung für LAA B (zählt zum Gesamtsaldo 8,0 Std., nicht zum selbstständigen Unterricht 6,0 Std.)
      abzug.zuteilungen.push({
        lerngruppe_id: "LC_MAIN",
        person_id: "B",
        ebene: "Entscheidung der Schulleitung",
        gilt_ab: HJ[0]!.ab,
        gilt_bis: HJ[1]!.bis,
        wochenstunden_ch: 200,
        deputat_stunden_ch: 200,
        doppelbesetzung: true,
      });
      return abzug;
    };

    // 3,0-Std.-Lerngruppe: selbstständig 6,0 + 3,0 = 9,0 <= 10,0; Gesamt 8,0 + 3,0 = 11,0 (Saldo +1,0 <= Toleranz).
    const schule3 = baueLaaSchule(300);
    const r3 = berechneAusfall(schule3, mini);
    expect(r3.lerngruppen[0]!.direkt.map((k) => k.person_id)).toEqual(["B"]);
    expect(r3.moeglichkeiten[0]).toMatchObject({ offen_ch: 0, zusatzwechsel: 0 });
    const f3 = berechneAusfallFolgen(schule3, mini, [{ lerngruppe_id: "LA", person_id: "B" }]);
    expect(f3.personen.find((p) => p.person_id === "B")).toMatchObject({
      saldo_vorher_ch: [-200, -200],
      saldo_nachher_ch: [100, 100],
    });
    expect(f3.halbjahre.flatMap((h) => h.neue_konflikte).map((k) => k.code)).not.toContain("VORBEREITUNGSDIENST_LIMIT");

    // 5,0-Std.-Lerngruppe: selbstständig 6,0 + 5,0 = 11,0 > 10,0 -> sowohl bei Toleranz als auch bei Blocker-Obergrenze blockiert.
    const schule5 = baueLaaSchule(500);
    expect(berechneAusfall(schule5, mini).lerngruppen[0]!.direkt).toEqual([]);
    const r5Blocker = berechneAusfall(schule5, { ...mini, obergrenze: "blocker" });
    expect(r5Blocker.lerngruppen[0]!.direkt).toEqual([]);
    expect(r5Blocker.lerngruppen[0]!.ausgeschlossen).toEqual([
      { person_id: "B", kuerzel: "B", grund: "ohne Abgabe 1,0 Std. über der Obergrenze" },
    ]);
    let laaFehler: unknown;
    try {
      berechneAusfallFolgen(schule5, { ...mini, obergrenze: "blocker" }, [{ lerngruppe_id: "LA", person_id: "B" }]);
    } catch (e) {
      laaFehler = e;
    }
    expect(laaFehler).toMatchObject({
      status: 409,
      code: "AUSFALL_NICHT_MOEGLICH",
      message: expect.stringMatching(/über der Obergrenze/),
    });

    // Auch wenn die LAA B selbst ausfällt, läuft die Berechnung sauber und die Doppelbesetzung entfällt.
    const rLaaAusfall = berechneAusfall(schule3, { ...mini, person_id: "B" });
    expect(rLaaAusfall.lerngruppen.map((l) => l.lerngruppe_id)).toEqual(["LB_HAUPT"]);
    expect(rLaaAusfall.hinweise.some((h) => h.includes("Doppelbesetzung"))).toBe(true);
  });

  it("Runde 6 (1): Ausfall ab Halbjahresbeginn bis mitten ins Halbjahr meldet Unterjährigkeits-Hinweis und Teilhalbjahr", () => {
    const abzug = ladePlanAbzugAusDb(musterDb(false).db);

    // Fall A: 01.08. bis 31.10. (nur erster Teil des 1. HJ; 1 Wechsel, restliche Lerngruppen bleiben offen)
    const pTeilHj1: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2027-10-31",
    };
    const rTeilHj1 = berechneAusfall(abzug, pTeilHj1);
    expect(rTeilHj1.hinweise.some((h) => h.includes("beginnt, endet oder wechselt mitten im Halbjahr"))).toBe(true);
    const erstDirektA = rTeilHj1.lerngruppen.find((l) => l.einbezogen && l.direkt.length > 0)!;
    const fTeilHj1 = berechneAusfallFolgen(abzug, pTeilHj1, [
      { lerngruppe_id: erstDirektA.lerngruppe_id, person_id: erstDirektA.direkt[0]!.person_id },
    ]);
    expect(fTeilHj1.halbjahre).toHaveLength(1);
    expect(fTeilHj1.halbjahre[0]!.ganzes_halbjahr).toBe(false);
    expect(fTeilHj1.offene.length).toBeGreaterThan(0);
    // Alle Deltas greifen nur für 01.08.–31.10., die Rückkehr ab 01.11. bleibt bestehen
    expect(fTeilHj1.aenderungen.every((a) => a.gilt_ab === "2027-08-01" && a.gilt_bis === "2027-10-31")).toBe(true);
    const saldoP1Hj1 = fTeilHj1.halbjahre[0]!.uv_salden.find((s) => s.person_id === "P_001")!;
    expect(saldoP1Hj1.durchschnitt_ch).toBeLessThan(saldoP1Hj1.durchschnitt_vorher_ch);

    // Fall B: 9-monatige Abwesenheit 01.08.–30.04. (ganzes 1. HJ + Teil des 2. HJ)
    const pElternzeit: AusfallParams = {
      plan_id: "2027/28-1",
      person_id: "P_001",
      gilt_ab: "2027-08-01",
      gilt_bis: "2028-04-30",
    };
    const rElternzeit = berechneAusfall(abzug, pElternzeit);
    expect(rElternzeit.hinweise.some((h) => h.includes("beginnt, endet oder wechselt mitten im Halbjahr"))).toBe(true);
    const erstDirektB = rElternzeit.lerngruppen.find((l) => l.einbezogen && l.direkt.length > 0)!;
    const fElternzeit = berechneAusfallFolgen(abzug, pElternzeit, [
      { lerngruppe_id: erstDirektB.lerngruppe_id, person_id: erstDirektB.direkt[0]!.person_id },
    ]);
    expect(fElternzeit.halbjahre).toHaveLength(2);
    expect(fElternzeit.halbjahre[0]!.ganzes_halbjahr).toBe(true);
    expect(fElternzeit.halbjahre[1]!.ganzes_halbjahr).toBe(false);
    expect(fElternzeit.offene.length).toBeGreaterThan(0);
    expect(fElternzeit.halbjahre[0]!.neue_konflikte.some((k) => k.code === "UNBESETZTE_LERNGRUPPE")).toBe(true);
    const saldoP1Hj2 = fElternzeit.halbjahre[1]!.uv_salden.find((s) => s.person_id === "P_001")!;
    expect(saldoP1Hj2.durchschnitt_ch).toBeLessThan(saldoP1Hj2.durchschnitt_vorher_ch);
  });

  it("Runde 6 (2): vorbelegt prüft Zeitraumüberschneidung und schließt Doppelbesetzungen aus", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 600, faecher: ["X"] },
        { id: "B", soll: 600, faecher: ["X"] },
      ],
      [
        { id: "LG_HJ1_VORB", fach: "X", std: 200, halter: "A" },
        { id: "LG_DOPPEL_VORB", fach: "X", std: 200, halter: "A" },
        { id: "LG_ECHT_VORB", fach: "X", std: 200, halter: "A" },
      ],
    );
    // 1) Vorbelegung nur im 1. HJ -> bei Ausfall im 2. HJ nicht vorbelegt
    abzug.zuteilungen.push({
      lerngruppe_id: "LG_HJ1_VORB",
      person_id: "A",
      ebene: "Vorbelegung der Schulleitung",
      gilt_ab: HJ[0]!.ab,
      gilt_bis: HJ[0]!.bis,
      wochenstunden_ch: 200,
      deputat_stunden_ch: 200,
      doppelbesetzung: false,
    });
    // 2) Vorbelegung im 2. HJ als Doppelbesetzung -> nicht Haupt-vorbelegt
    abzug.zuteilungen.push({
      lerngruppe_id: "LG_DOPPEL_VORB",
      person_id: "A",
      ebene: "Vorbelegung der Schulleitung",
      gilt_ab: HJ[1]!.ab,
      gilt_bis: HJ[1]!.bis,
      wochenstunden_ch: 200,
      deputat_stunden_ch: 200,
      doppelbesetzung: true,
    });
    // 3) Reguläre Vorbelegung im 2. HJ -> vorbelegt = true
    abzug.zuteilungen.push({
      lerngruppe_id: "LG_ECHT_VORB",
      person_id: "A",
      ebene: "Vorbelegung der Schulleitung",
      gilt_ab: HJ[1]!.ab,
      gilt_bis: HJ[1]!.bis,
      wochenstunden_ch: 200,
      deputat_stunden_ch: 200,
      doppelbesetzung: false,
    });

    const erg = berechneAusfall(abzug, {
      plan_id: "H1",
      person_id: "A",
      gilt_ab: HJ[1]!.ab,
      gilt_bis: HJ[1]!.bis,
    });
    const byId = new Map(erg.lerngruppen.map((l) => [l.lerngruppe_id, l]));
    expect(byId.get("LG_HJ1_VORB")!.vorbelegt).toBe(false);
    expect(byId.get("LG_DOPPEL_VORB")!.vorbelegt).toBe(false);
    expect(byId.get("LG_ECHT_VORB")!.vorbelegt).toBe(true);
  });

  it("Runde 7 (1): vollständig abwesende Lehrkraft mit positiver Mehrleistung wird ausgeschlossen und mit 409 abgewiesen", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 1400, faecher: ["X"] },
      ],
      [{ id: "LA", fach: "X", std: 400, halter: "A" }],
    );
    // B ist vollständig abwesend (abwesenheit_ch >= umfang_ch), hat aber mehrleistung_ch > 0
    for (const k of abzug.kapazitaeten) {
      if (k.person_id === "B") {
        k.umfang_ch = 1400;
        k.abwesenheit_ch = 1400;
        k.mehrleistung_ch = 400;
      }
    }
    const erg = berechneAusfall(abzug, mini);
    expect(erg.lerngruppen[0]!.direkt).toEqual([]);
    expect(erg.moeglichkeiten).toEqual([]);
    let fehler: unknown;
    try {
      berechneAusfallFolgen(abzug, mini, [{ lerngruppe_id: "LA", person_id: "B" }]);
    } catch (e) {
      fehler = e;
    }
    expect(fehler).toMatchObject({ status: 409, code: "AUSFALL_NICHT_MOEGLICH" });
  });

  it("Runde 8 (1): rein rechnerischer Abgang schließt weder in berechneAusfall noch in berechneAusfallFolgen/UV aus", () => {
    const abzug = miniAbzug(
      [
        { id: "A", soll: 400, faecher: ["X"] },
        { id: "B", soll: 600, faecher: ["X"] },
      ],
      [{ id: "LA", fach: "X", std: 400, halter: "A" }],
    );
    const pB = abzug.personen.find((p) => p.person_id === "B")!;
    pB.abgang_voraussichtlich = HJ[0]!.bis;
    pB.abgang_sicherheit = "rechnerisch";

    const erg = berechneAusfall(abzug, mini);
    expect(erg.lerngruppen[0]!.direkt.map((k) => k.person_id)).toEqual(["B"]);
    expect(erg.lerngruppen[0]!.ausgeschlossen).toEqual([]);
    const folgen = berechneAusfallFolgen(abzug, mini, [{ lerngruppe_id: "LA", person_id: "B" }]);
    expect(folgen.halbjahre.flatMap((h) => h.neue_konflikte).map((k) => k.code)).not.toContain("PERSON_ABWESEND");

    // Ein angekündigter Abgang zum selben Datum schließt weiterhin hart aus
    pB.abgang_sicherheit = "angekündigt";
    const ergBekannt = berechneAusfall(abzug, mini);
    expect(ergBekannt.lerngruppen[0]!.direkt).toEqual([]);
    expect(ergBekannt.lerngruppen[0]!.ausgeschlossen[0]?.grund).toContain("Abgang am");
  });
});
