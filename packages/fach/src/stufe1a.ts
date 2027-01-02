import { and, eq } from "drizzle-orm";
import {
  bedarf,
  jahrgangsgeruest,
  lerngruppe,
  person,
  stundentafel,
  withImmediateTransaction,
  type Centihours,
  type FachwerkConnection,
} from "@fachwerk/schema";
import {
  berechneFachbilanz,
  berechneKollegiumListe,
  ermittleWirksameZuteilungen,
  pruefeUnterrichtsQualifikation,
} from "./abfragen.ts";
import { protokolliere } from "./protokoll.ts";
import {
  ermittleAktuellsteNachweise,
  hatEinsatzNachfolge,
  istFormaleQualifikation,
  lokalesDatumAusZeitstempelDe,
  lokalesDatumDe,
} from "./stufe3-helfer.ts";
import {
  addiere,
  felder,
  gehoertZumJahrespaar,
  geltendeStundentafeln,
  giltImHalbjahr,
  giltImJahrespaar,
  ladePlanstand,
  sichtbarFuerPlanung,
  stundentafelAnteil,
} from "./uv-helfer.ts";
import {
  Fachfehler,
  istGueltigesIsoDatum,
  kanonischerJahrgang,
} from "./validierung.ts";
import type {
  FachbilanzZeile,
  FachDetailDaten,
  FachDetailPersonEinsatz,
  JahrgangsgeruestRec,
  KollegiumZeile,
  LagebildChecklistenSchritt,
  LagebildDaten,
  LagebildFristEintrag,
  LerngruppeRec,
  PersonenblattDaten,
  PlanAbzug,
  PlanstandRec,
  StundentafelRec,
  StundentafelVorschlagZeile,
  ZuteilungRec,
} from "./types.ts";

function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function istSek1Jahrgang(jg: string): boolean {
  const num = Number.parseInt(kanonischerJahrgang(jg), 10);
  return !Number.isNaN(num) && num >= 5 && num <= 10;
}

function istKlassenverbandKursart(kursart: string): boolean {
  return kursart === "Klassenverband" || kursart === "PUK" || kursart === "Klassenunterricht";
}

function sortJahrgang(a: string, b: string): number {
  const na = Number.parseInt(a, 10);
  const nb = Number.parseInt(b, 10);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a.localeCompare(b, "de");
}

const ABGANGSFELDER = ["abgang_voraussichtlich", "abgang_art", "abgang_sicherheit"] as const;

/** Feststehende und angekündigte Abgänge gelten als bekannt, rechnerische nicht. */
function abgangIstBekannt(sicherheit: string | null): boolean {
  return sicherheit === "feststehend" || sicherheit === "angekündigt";
}

/**
 * Leitet eine Stundentafel-Vorschlagstabelle aus dem Ist-Unterricht (Klassenverband / Sek I)
 * des gewählten Planstands ab (Modus je Fach und kanonischem Jahrgang "5".."10").
 */
export function leiteStundentafelAusIstAb(
  abzug: PlanAbzug,
  zielPlanId: string,
): StundentafelVorschlagZeile[] {
  const plan = abzug.planstaende.find((p) => p.plan_id === zielPlanId);
  if (!plan) return [];

  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));

  const relevanteLgs = abzug.lerngruppen.filter((l) => {
    if (!gehoertZumJahrespaar(l, plan, abzug.planstaende) || l.wochenstunden_ch <= 0) return false;
    const aufg = aufgabeById.get(l.aufgabe_id);
    if (!aufg || aufg.art !== "Unterricht" || !aufg.fach_id) return false;
    if (aufg.stufe !== "Sek I" && !istSek1Jahrgang(l.jahrgang)) return false;
    return istKlassenverbandKursart(l.kursart);
  });

  const buckets = new Map<
    string,
    {
      aufgabe_id: string;
      fach_id: string;
      jahrgang: string;
      werte: Centihours[];
      giltInCounts: Map<string, number>;
    }
  >();

  for (const lg of relevanteLgs) {
    const aufg = aufgabeById.get(lg.aufgabe_id);
    if (!aufg || !aufg.fach_id) continue;
    const jg = kanonischerJahrgang(lg.jahrgang);
    const key = `${lg.aufgabe_id}::${jg}`;
    const b = buckets.get(key) ?? {
      aufgabe_id: lg.aufgabe_id,
      fach_id: aufg.fach_id,
      jahrgang: jg,
      werte: [],
      giltInCounts: new Map<string, number>(),
    };
    b.werte.push(lg.wochenstunden_ch);
    addiere(b.giltInCounts, lg.gilt_in, 1);
    buckets.set(key, b);
  }

  const bestehend = geltendeStundentafeln(abzug.stundentafeln, plan.gilt_ab);
  const zeilen: StundentafelVorschlagZeile[] = [];
  for (const b of buckets.values()) {
    const f = fachById.get(b.fach_id);
    if (!f) continue;

    const freq = new Map<Centihours, number>();
    for (const w of b.werte) addiere(freq, w, 1);
    const sortedFreq = [...freq.entries()].sort((a, b2) => b2[1] - a[1] || b2[0] - a[0]);
    const modus = sortedFreq[0]![0];
    const beobachtet = [...freq.keys()].sort((a, b2) => a - b2);

    const giltSorted = [...b.giltInCounts.entries()].sort((a, b2) => b2[1] - a[1]);
    const topGilt = giltSorted[0]?.[0] ?? "beide";
    const halbjahre: StundentafelVorschlagZeile["halbjahre"] =
      topGilt === "nur 1. HJ"
        ? "nur das erste"
        : topGilt === "nur 2. HJ"
          ? "nur das zweite"
          : "beide";

    const ex = bestehend.get(b.aufgabe_id)?.get(b.jahrgang);
    zeilen.push({
      ...felder(b, "aufgabe_id", "fach_id"),
      fach_kuerzel: f.kuerzel,
      fach_bezeichnung: f.bezeichnung,
      jahrgang: b.jahrgang,
      vorgeschlagen_ch: modus,
      halbjahre,
      stichprobe_klassen: b.werte.length,
      uneinheitlich: beobachtet.length > 1,
      beobachtete_werte_ch: beobachtet,
      bestehend_ch: ex?.wochenstunden_ch ?? null,
      bestehend_halbjahre: ex?.halbjahre ?? null,
    });
  }

  return zeilen.sort(
    (a, b) =>
      a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de") || sortJahrgang(a.jahrgang, b.jahrgang),
  );
}

/**
 * Sek-I-Soll je Aufgabe eines Planstands: Stundentafel × Züge (Gerüst ersatzweise vom Partner-Halbjahr) und getrennt
 * davon die Nicht-Klassenverbands-Kurse (WP, Förder, Differenzierung) des jeweiligen Halbjahrs, die zu bewahren sind.
 */
function berechneSollAnteile(
  pl: PlanstandRec,
  planstaende: readonly PlanstandRec[],
  aufgabeIds: Iterable<string>,
  stundentafeln: StundentafelRec[],
  lerngruppen: LerngruppeRec[],
  geruestVon: (planId: string) => JahrgangsgeruestRec[],
): Array<{ aufgabe_id: string; stAnteilCh: Centihours; restAnteilCh: Centihours }> {
  const istHj2 = pl.halbjahr.endsWith("-2");
  let geruest = geruestVon(pl.plan_id);
  if (geruest.length === 0 && pl.partner_plan_id) geruest = geruestVon(pl.partner_plan_id);
  const zuege: Record<string, number> = {};
  for (const g of geruest) {
    if (g.zuege !== null) zuege[kanonischerJahrgang(g.jahrgang)] = g.zuege;
  }
  // Stundentafel zum Planbeginn (gueltig_ab <= pl.gilt_ab)
  const tafeln = geltendeStundentafeln(stundentafeln, pl.gilt_ab);
  const restJeAufgabe = new Map<string, Centihours>();
  for (const lg of lerngruppen) {
    if (lg.wochenstunden_ch <= 0 || lg.kooperation === "Kurs an Partnerschule") continue;
    if (!gehoertZumJahrespaar(lg, pl, planstaende) || !giltImHalbjahr(lg, istHj2)) continue;
    if (!istKlassenverbandKursart(lg.kursart)) addiere(restJeAufgabe, lg.aufgabe_id, lg.wochenstunden_ch);
  }
  return [...aufgabeIds].map((aufgabe_id) => ({
    aufgabe_id,
    stAnteilCh: stundentafelAnteil(tafeln.get(aufgabe_id), zuege, istHj2),
    restAnteilCh: restJeAufgabe.get(aufgabe_id) ?? 0,
  }));
}

export interface StundentafelEintrag {
  aufgabe_id: string;
  jahrgang: string;
  wochenstunden_ch: Centihours;
  halbjahre: "beide" | "nur das erste" | "nur das zweite";
}

export interface StundentafelBedarfsVorschauZeile {
  plan_id: string;
  halbjahr: string;
  aufgabe_id: string;
  fach_kuerzel: string;
  fach_bezeichnung: string;
  soll_vorher_ch: Centihours;
  stundentafel_anteil_ch: Centihours;
  rest_anteil_ch: Centihours;
  soll_nachher_ch: Centihours;
  delta_ch: Centihours;
}

/**
 * Berechnet vor dem Speichern die exakte Vorher/Nachher-Wirkung einer Stundentafel auf das Sek-I-Soll
 * (inkl. Bewahrung aller Nicht-Klassenverbands-Kurse wie WP/Förder und beider Halbjahre im Jahrespaar, P0-2).
 */
export function berechneStundentafelBedarfsVorschau(
  abzug: PlanAbzug,
  planId: string,
  gueltigAb: string,
  eintraege: StundentafelEintrag[],
): StundentafelBedarfsVorschauZeile[] {
  const basis = abzug.planstaende.find((p) => p.plan_id === planId);
  if (!basis) return [];
  const partner = basis.partner_plan_id
    ? abzug.planstaende.find((p) => p.plan_id === basis.partner_plan_id)
    : undefined;
  const zielPlaene = partner ? [basis, partner] : [basis];

  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const betroffeneAufgaben = [...new Set(eintraege.map((e) => e.aufgabe_id))];

  // Virtuelle Stundentafel nach Anwenden der Einträge aufbauen
  const simSt: StundentafelRec[] = abzug.stundentafeln.filter(
    (st) =>
      !eintraege.some(
        (e) =>
          e.aufgabe_id === st.aufgabe_id &&
          kanonischerJahrgang(e.jahrgang) === kanonischerJahrgang(st.jahrgang) &&
          st.gueltig_ab === gueltigAb,
      ),
  );
  for (const e of eintraege) {
    if (e.wochenstunden_ch > 0) simSt.push({ ...e, gueltig_ab: gueltigAb });
  }

  const out: StundentafelBedarfsVorschauZeile[] = [];
  for (const pl of zielPlaene) {
    const anteile = berechneSollAnteile(pl, abzug.planstaende, betroffeneAufgaben, simSt, abzug.lerngruppen, (planId) =>
      abzug.jahrgangsgerueste.filter((g) => g.plan_id === planId),
    );
    for (const { aufgabe_id: aufgabeId, stAnteilCh, restAnteilCh } of anteile) {
      const aufg = aufgabeById.get(aufgabeId);
      const f = aufg?.fach_id ? fachById.get(aufg.fach_id) : undefined;
      if (!aufg || !f) continue;

      const exBedarf = abzug.bedarfe.find((b) => b.plan_id === pl.plan_id && b.aufgabe_id === aufgabeId);
      const sollVorher = exBedarf?.soll_stunden_ch ?? 0;
      const sollNachher = stAnteilCh + restAnteilCh;

      out.push({
        plan_id: pl.plan_id,
        halbjahr: pl.halbjahr,
        aufgabe_id: aufgabeId,
        fach_kuerzel: f.kuerzel,
        fach_bezeichnung: f.bezeichnung,
        soll_vorher_ch: sollVorher,
        stundentafel_anteil_ch: stAnteilCh,
        rest_anteil_ch: restAnteilCh,
        soll_nachher_ch: sollNachher,
        delta_ch: sollNachher - sollVorher,
      });
    }
  }

  return out.sort(
    (a, b) => a.halbjahr.localeCompare(b.halbjahr) || a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de"),
  );
}

/**
 * Speichert bestätigte Stundentafel-Einträge atomar (kanonische Jahrgänge "5".."10") und berechnet
 * optional die Sek-I-Bedarfe NUR in Planständen mit art = 'Planung' (inkl. Partner-HJ, unter Bewahrung
 * von WP-/Förderkursen und unveränderter Bedarfszeilen, P0-2 & P2-6).
 */
export function speichereStundentafelUndBedarf(
  conn: FachwerkConnection,
  params: {
    plan_id: string;
    gueltig_ab: string;
    benutzer_kennung: string;
    bedarf_aktualisieren: boolean;
    eintraege: StundentafelEintrag[];
  },
): { gespeichert: number; bedarfe_aktualisiert: number } {
  if (!istGueltigesIsoDatum(params.gueltig_ab)) {
    throw new Fachfehler(`Ungültiges Datum „gueltig_ab“: ${params.gueltig_ab}`, 400);
  }

  const now = new Date();
  const jetzt = now.toISOString();
  const stand = lokalesDatumDe(now);
  let bedarfeAktualisiert = 0;

  withImmediateTransaction(conn.sqlite, () => {
    const zielPlan = ladePlanstand(conn, params.plan_id);
    if (!zielPlan) {
      throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
    }

    const partnerPlan = zielPlan.partner_plan_id ? ladePlanstand(conn, zielPlan.partner_plan_id) : undefined;

    if (params.bedarf_aktualisieren) {
      if (zielPlan.art !== "Planung") {
        throw new Fachfehler(
          `Sollbedarfe dürfen nur in Planständen mit Status „Planung“ neu berechnet werden (aktuell: „${zielPlan.art}“). Die Stundentafel lässt sich ohne Bedarfs-Aktualisierung speichern.`,
          400,
        );
      }
      if (partnerPlan && partnerPlan.art !== "Planung") {
        throw new Fachfehler(
          `Partner-Planstand ${partnerPlan.halbjahr} hat Status „${partnerPlan.art}“ und ist nicht bearbeitbar.`,
          400,
        );
      }
    }

    for (const e of params.eintraege) {
      const jg = kanonischerJahrgang(e.jahrgang);
      const loesche = (jahrgang: string) =>
        conn.db
          .delete(stundentafel)
          .where(
            and(
              eq(stundentafel.aufgabe_id, e.aufgabe_id),
              eq(stundentafel.jahrgang, jahrgang),
              eq(stundentafel.gueltig_ab, params.gueltig_ab),
            ),
          )
          .run();

      // Eventuelle Altzeilen mit führender Null am selben gueltig_ab bereinigen (P2-6)
      if (/^\d$/.test(jg)) loesche(`0${jg}`);

      if (e.wochenstunden_ch <= 0) {
        loesche(jg);
        continue;
      }

      const werte = { ...felder(e, "wochenstunden_ch", "halbjahre"), erfasst_quelle: "Schulleitung", stand };
      conn.db
        .insert(stundentafel)
        .values({ aufgabe_id: e.aufgabe_id, jahrgang: jg, gueltig_ab: params.gueltig_ab, ...werte })
        .onConflictDoUpdate({
          target: [stundentafel.aufgabe_id, stundentafel.jahrgang, stundentafel.gueltig_ab],
          set: werte,
        })
        .run();
    }

    if (params.bedarf_aktualisieren) {
      const zielPlaene = partnerPlan ? [zielPlan, partnerPlan] : [zielPlan];
      const alleSt = conn.db.select().from(stundentafel).all();
      const alleLgs = conn.db.select().from(lerngruppe).all();
      const aufgabenBetroffen = new Set(params.eintraege.map((e) => e.aufgabe_id));

      for (const pl of zielPlaene) {
        const anteile = berechneSollAnteile(pl, zielPlaene, aufgabenBetroffen, alleSt, alleLgs, (planId) =>
          conn.db.select().from(jahrgangsgeruest).where(eq(jahrgangsgeruest.plan_id, planId)).all(),
        );
        for (const { aufgabe_id: aufgabeId, stAnteilCh, restAnteilCh } of anteile) {
          const summeCh = stAnteilCh + restAnteilCh;
          if (summeCh <= 0) continue;

          const bedarfszeile = and(eq(bedarf.aufgabe_id, aufgabeId), eq(bedarf.plan_id, pl.plan_id));
          const exBedarf = conn.db.select().from(bedarf).where(bedarfszeile).all()[0];

          // P0-2: Wenn der Wert identisch ist, Zeile unangetastet lassen (zeilenart bleibt erhalten!)
          if (exBedarf && exBedarf.soll_stunden_ch === summeCh) {
            continue;
          }

          const rechnungText =
            restAnteilCh > 0
              ? `Stundentafel × Züge (${(stAnteilCh / 100).toFixed(1)} Std.) + Kurse außerhalb Klassenverband (${(restAnteilCh / 100).toFixed(1)} Std.)`
              : "Aus Stundentafel × Züge (Jahrgangsgerüst) berechnet";

          const werte = {
            soll_stunden_ch: summeCh,
            herkunft: "Stundentafel",
            berechnung: rechnungText,
            zeilenart: "geplant",
            version: (exBedarf?.version ?? 0) + 1,
            erfasst_quelle: "Schulleitung",
            stand,
          };
          if (exBedarf) {
            conn.db.update(bedarf).set(werte).where(bedarfszeile).run();
          } else {
            conn.db
              .insert(bedarf)
              .values({
                aufgabe_id: aufgabeId,
                plan_id: pl.plan_id,
                anrechnung_vorgesehen_ch: 0,
                sicherheit: "feststehend",
                ...werte,
              })
              .run();
          }
          bedarfeAktualisiert += 1;
        }
      }
    }

    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "stundentafel",
      datensatz_id: params.plan_id,
      aktion: "stundentafel_abgeleitet",
      neu: {
        plan_id: params.plan_id,
        gueltig_ab: params.gueltig_ab,
        anzahl_eintraege: params.eintraege.length,
        bedarfe_aktualisiert: bedarfeAktualisiert,
      },
    });
  });

  return { gespeichert: params.eintraege.length, bedarfe_aktualisiert: bedarfeAktualisiert };
}

function berechneKennzahlen(kollegium: KollegiumZeile[], fachbilanz: FachbilanzZeile[]): LagebildDaten["kennzahlen"] {
  const mitDeputat = kollegium.filter((z) => z.einheit === "Unterrichtsstunden");
  const personal = kollegium.filter((z) => !z.ist_platzhalter);
  const anzahl = (ampel: FachbilanzZeile["ampel"]) => fachbilanz.filter((f) => f.ampel === ampel).length;
  return {
    lehrkraefte_aktiv: personal.filter((z) => z.personalgruppe === "Lehrkraft").length,
    nichtlehrend_aktiv: personal.filter((z) => z.personalgruppe !== "Lehrkraft").length,
    platzhalter_aktiv: kollegium.filter((z) => z.ist_platzhalter).length,
    unterrichtssoll_ch: mitDeputat.reduce((a, z) => a + z.unterrichtssoll_ch, 0),
    unterricht_ist_ch: mitDeputat.reduce((a, z) => a + z.unterricht_ist_ch + z.doppelbesetzung_ch, 0),
    faecher_kritisch: anzahl("kritisch"),
    faecher_hinweis: anzahl("hinweis"),
    faecher_ok: anzahl("ok"),
    fachfremd_ch: fachbilanz.reduce((a, f) => a + f.fachfremd_ch, 0),
    unbesetzt_ch: fachbilanz.reduce((a, f) => a + f.unbesetzt_ch, 0),
    wechsel_im_halbjahr: kollegium.filter((z) => z.wechsel_im_halbjahr).length,
    befristungen_offen: kollegium.filter((z) => z.befristet_bis !== null).length,
  };
}

/**
 * Aggregiert das Lagebild (Startseite der Schulleitung nach UI/UX-Konzept 4.1 & 4.7).
 */
export function berechneLagebild(
  abzug: PlanAbzug,
  zielPlanId: string | null,
  heuteIso = lokalesDatumDe(),
  zuteilungenOverride?: ZuteilungRec[],
  aktiveVarianteId?: string | null,
): LagebildDaten {
  const plan = zielPlanId ? (abzug.planstaende.find((p) => p.plan_id === zielPlanId) ?? null) : null;
  const istLeer = abzug.planstaende.length === 0 || abzug.personen.length === 0;

  const hatEinstellung = Boolean(abzug.schule_einstellung?.schulform);
  const hatImport = abzug.personen.length > 0 && abzug.planstaende.length > 0;
  const hatStundentafel = abzug.stundentafeln.length > 0;
  const hatBekannteAbgaenge = abzug.personen.some(
    (p) => p.abgang_voraussichtlich !== null && abgangIstBekannt(p.abgang_sicherheit),
  );
  const hatSonderaufgaben = abzug.aufgaben.some((a) => a.art !== "Unterricht");

  const qs = new URLSearchParams();
  if (plan) qs.set("plan", plan.plan_id);
  if (aktiveVarianteId) qs.set("variante", aktiveVarianteId);
  const planQuery = qs.toString() ? `?${qs.toString()}` : "";
  const personHref = (id: string) => `/kollegium/${encodeURIComponent(id)}${planQuery}`;
  const aufgabeHref = (id: string) => {
    const aufgQs = new URLSearchParams(qs);
    aufgQs.set("aufgabe", id);
    return `/aufgaben?${aufgQs.toString()}`;
  };

  const checkliste: LagebildChecklistenSchritt[] = [
    {
      nummer: 1,
      titel: "Leitungskonto & Schulform einrichten",
      beschreibung: "Schulleitungs-Zugang (mit TOTP) sowie Schulform und Grundeinstellungen prüfen.",
      erledigt: hatEinstellung,
      href: "/system",
      aktion_label: "System prüfen",
    },
    {
      nummer: 2,
      titel: "Erster SVWS-Import (oder Musterschule)",
      beschreibung: "Liefert sofort Personen, Fächer, Kapazität, Lerngruppen und Fachbilanz Ist.",
      erledigt: hatImport,
      href: "/import",
      aktion_label: hatImport ? "Weiteren Import starten" : "Zum SVWS-Import",
    },
    {
      nummer: 3,
      titel: "Stundentafel aus dem Ist ableiten",
      beschreibung: "Häufigste Wochenstunden je Fach und Jahrgang aus dem Klassenverband übernehmen.",
      erledigt: hatStundentafel,
      href: `/system/stundentafel${planQuery}`,
      aktion_label: hatStundentafel ? "Stundentafel prüfen" : "Jetzt ableiten",
    },
    {
      nummer: 4,
      titel: "Bekannte Abgänge & Befristungen eintragen",
      beschreibung: "Angekündigte oder feststehende Abgänge pflegen, damit die Vorschau sofort rechnet.",
      erledigt: hatBekannteAbgaenge,
      href: `/kollegium${planQuery}`,
      aktion_label: "Kollegium öffnen",
    },
    {
      nummer: 5,
      titel: "Aufgabenkatalog & GVP aufbauen",
      beschreibung: "Rechtliche Prüfliste durchgehen, bestehenden GVP per Tabellen-Einfügen übernehmen und ausgeben.",
      erledigt: hatSonderaufgaben,
      href: `/aufgaben${planQuery}`,
      aktion_label: hatSonderaufgaben ? "Aufgaben & GVP öffnen" : "Aufgabenkatalog aufbauen",
    },
  ];

  // Offene Vorgänge: Import-Entwürfe + Planungs-Varianten (nur wenn Basis noch "Planung" ist, P2-12)
  const planById = new Map(abzug.planstaende.map((p) => [p.plan_id, p]));
  const offeneVorgaenge: LagebildDaten["offene_vorgaenge"] = [];
  for (const imp of abzug.import_entwuerfe ?? []) {
    if (imp.status !== "offen") continue;
    offeneVorgaenge.push({
      id: imp.entwurf_id,
      typ: "import_entwurf",
      titel: `Unterbrochener SVWS-Import (${imp.ziel_plan_id})`,
      detail: `Modus: ${imp.modus} · aktualisiert ${lokalesDatumAusZeitstempelDe(imp.aktualisiert_am)}`,
      href: "/import",
    });
  }
  for (const p of abzug.planstaende) {
    if (p.art !== "Variante" || !p.basis_plan_id) continue;
    const basis = planById.get(p.basis_plan_id);
    if (!basis || basis.art !== "Planung") continue;
    const anzDeltas = abzug.variante_aenderungen.filter((v) => v.variante_plan_id === p.plan_id).length;
    offeneVorgaenge.push({
      id: p.plan_id,
      typ: "variante",
      titel: `Arbeitsvariante „${p.bezeichnung}“ (${p.halbjahr})`,
      detail: `${anzDeltas} gespeicherte Änderung${anzDeltas === 1 ? "" : "en"} gegenüber Hauptplan ${p.basis_plan_id}`,
      href: `/varianten?plan=${encodeURIComponent(p.basis_plan_id)}&variante=${encodeURIComponent(p.plan_id)}`,
    });
  }

  const kopf = { planstand: plan, ist_leer: istLeer, checkliste, offene_vorgaenge: offeneVorgaenge };
  if (!plan) return { ...kopf, fristen: [], fachampel: [], kennzahlen: berechneKennzahlen([], []) };

  const kollegium = berechneKollegiumListe(abzug, plan.plan_id, zuteilungenOverride);
  const fachbilanz = berechneFachbilanz(abzug, plan.plan_id, zuteilungenOverride);
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));

  const inSechsMonaten = addMonthsIso(heuteIso, 6);
  const inZwoelfMonaten = addMonthsIso(heuteIso, 12);
  const inVierundzwanzigMonaten = addMonthsIso(heuteIso, 24);

  const fristen: LagebildFristEintrag[] = [];
  for (const z of kollegium) {
    const href = personHref(z.person_id);
    const faecherText = z.faecher.length > 0 ? ` · Fächer: ${z.faecher.join(", ")}` : "";
    if (z.befristet_bis && z.befristet_bis <= inZwoelfMonaten) {
      fristen.push({
        id: `befr_${z.person_id}`,
        datum: z.befristet_bis,
        kategorie: "befristung",
        dringlichkeit: z.befristet_bis <= inSechsMonaten ? "hoch" : "mittel",
        titel: `Befristung endet: ${z.kuerzel} (${z.name})`,
        detail: `Vertragsende am ${z.befristet_bis}${faecherText}`,
        href,
      });
    }
    if (
      z.abgang_voraussichtlich &&
      abgangIstBekannt(z.abgang_sicherheit) &&
      z.abgang_voraussichtlich <= inVierundzwanzigMonaten
    ) {
      fristen.push({
        id: `abg_${z.person_id}`,
        datum: z.abgang_voraussichtlich,
        kategorie: "abgang",
        dringlichkeit: z.abgang_voraussichtlich <= inZwoelfMonaten ? "hoch" : "mittel",
        titel: `Abgang (${z.abgang_sicherheit}): ${z.kuerzel} (${z.name})`,
        detail: `${z.abgang_art ?? "Ausscheiden"} zum ${z.abgang_voraussichtlich}${faecherText}`,
        href,
      });
    }
    if (z.wechsel_im_halbjahr && z.wechsel_hinweis) {
      fristen.push({
        id: `wech_${z.person_id}`,
        datum: plan.gilt_ab,
        kategorie: "wechsel_im_halbjahr",
        dringlichkeit: "mittel",
        titel: `Wechsel im Halbjahr: ${z.kuerzel} (${z.name})`,
        detail: z.wechsel_hinweis,
        href,
      });
    }
  }

  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const aktivePersonIds = new Set(kollegium.map((z) => z.person_id));
  // P1-11 & P0-1: Nur aktuellste FORMALE Pflichtnachweise (ohne Selbstauskunft Klasse 2!)
  const aktuellsteNachweise = ermittleAktuellsteNachweise(abzug.person_qualifikationen.filter(istFormaleQualifikation));
  for (const { neuester: pq } of aktuellsteNachweise.values()) {
    if (!pq.gueltig_bis || !aktivePersonIds.has(pq.person_id)) continue;
    if (pq.gueltig_bis > inZwoelfMonaten) continue;
    const p = personById.get(pq.person_id);
    const q = qualById.get(pq.qualifikation_id);
    if (!p || !q) continue;
    fristen.push({
      id: `nachw_${pq.person_id}_${pq.qualifikation_id}_${pq.gueltig_bis}`,
      datum: pq.gueltig_bis,
      kategorie: "nachweis",
      dringlichkeit: pq.gueltig_bis <= inSechsMonaten ? "hoch" : "info",
      titel: `Nachweis läuft ab: ${q.bezeichnung} (${p.kuerzel})`,
      detail: `Gültig bis ${pq.gueltig_bis} · Nachweis: ${pq.nachweis}`,
      href: `/sekretariat${planQuery}`,
    });
  }

  // P2-5: Nur anstehende (nicht bereits beendete und nicht bereits übergebene) Fristen anzeigen
  for (const e of abzug.einsaetze) {
    if (e.plan_id !== plan.plan_id || !e.endet_am) continue;
    if (e.endet_am < heuteIso || e.endet_am > inZwoelfMonaten) continue;
    if (hatEinsatzNachfolge(abzug.einsaetze, e, plan.partner_plan_id)) continue;
    const a = aufgabeById.get(e.aufgabe_id);
    const p = personById.get(e.person_id);
    if (!a || !p || a.art === "Unterricht" || a.aktiv === false) continue;
    fristen.push({
      id: `wahl_${e.einsatz_id}`,
      datum: e.endet_am,
      kategorie: "wahlamt",
      dringlichkeit: e.endet_am <= inSechsMonaten ? "hoch" : "mittel",
      titel: `${(a.besetzung_durch ?? "").toLowerCase().includes("wahl") ? "Wahlamt endet" : "Aufgabe befristet"}: ${a.bezeichnung} (${p.kuerzel})`,
      detail: `Rolle: ${e.rolle} · endet am ${e.endet_am}`,
      href: aufgabeHref(a.aufgabe_id),
    });
  }

  for (const bv of abzug.besetzungsvorgaenge ?? []) {
    if (bv.plan_id !== plan.plan_id) continue;
    const termin = bv.uebergabe_bis ?? bv.besetzt_ab ?? bv.ausschreibung_am;
    if (!termin || termin > inZwoelfMonaten) continue;
    const a = aufgabeById.get(bv.aufgabe_id);
    if (!a || a.aktiv === false) continue;
    fristen.push({
      id: `bv_${bv.vorgang_id}`,
      datum: termin,
      kategorie: "besetzungsvorgang",
      dringlichkeit: termin <= inSechsMonaten ? "hoch" : "mittel",
      titel: `${bv.status === "in_ausschreibung" ? "Ausschreibung" : "Übergabe"}: ${a.bezeichnung}`,
      detail: bv.notiz ?? `Termin ${termin}`,
      href: aufgabeHref(a.aufgabe_id),
    });
  }

  // Stufe 4: Offene Rückmeldungen aus dem Lehrkräfte-Portal („Unstimmigkeit melden“)
  for (const rm of abzug.rueckmeldungen ?? []) {
    if (rm.status !== "offen") continue;
    const p = personById.get(rm.person_id);
    if (!p) continue;
    fristen.push({
      id: `rm_${rm.rueckmeldung_id}`,
      datum: lokalesDatumAusZeitstempelDe(rm.erstellt_am),
      kategorie: "rueckmeldung",
      dringlichkeit: "hoch",
      titel: `Unstimmigkeit gemeldet (${p.kuerzel} – ${rm.bezug_typ})`,
      detail: rm.text_inhalt.slice(0, 120),
      href: `${personHref(p.person_id)}#rueckmeldungen`,
    });
  }

  // Stufe 4: Fällige oder unbestätigte Vereinbarungen (nur Frist-Metadaten, KEIN Klartext im Lagebild!)
  for (const vf of abzug.vereinbarung_fristen ?? []) {
    if (vf.status !== "offen") continue;
    if (!vf.termin || vf.termin > inSechsMonaten) continue;
    const p = personById.get(vf.person_id);
    const a = aufgabeById.get(vf.aufgabe_id);
    if (!p || !a) continue;
    fristen.push({
      id: `ver_${vf.vereinbarung_id}`,
      datum: vf.termin,
      kategorie: "vereinbarung",
      dringlichkeit: vf.termin < heuteIso ? "hoch" : "mittel",
      titel: `Vereinbarung fällig (${p.kuerzel} – ${a.bezeichnung})`,
      detail: vf.von_beiden_bestaetigt
        ? "Von beiden Seiten bestätigt · Rückblick / Abschluss prüfen"
        : "Wartet noch auf Bestätigung der Lehrkraft im Portal",
      href: `${personHref(p.person_id)}#vereinbarungen`,
    });
  }

  fristen.sort((a, b) => a.datum.localeCompare(b.datum) || a.titel.localeCompare(b.titel, "de"));

  const ampelPrio = { kritisch: 0, hinweis: 1, ok: 2 };
  const fachampel = [...fachbilanz].sort(
    (a, b) =>
      ampelPrio[a.ampel] - ampelPrio[b.ampel] ||
      b.unbesetzt_ch - a.unbesetzt_ch ||
      b.fachfremd_ch - a.fachfremd_ch ||
      a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de"),
  );

  return { ...kopf, fristen, fachampel, kennzahlen: berechneKennzahlen(kollegium, fachbilanz) };
}

/**
 * Stellt alle Klasse-1-Daten für das Personenblatt (Schublade, Vollansicht & Druckblatt) zusammen.
 */
export function berechnePersonenblatt(
  abzug: PlanAbzug,
  zielPlanId: string,
  personId: string,
  heuteIso = lokalesDatumDe(),
  zuteilungenOverride?: ZuteilungRec[],
): PersonenblattDaten | null {
  const p = abzug.personen.find((x) => x.person_id === personId);
  const plan = abzug.planstaende.find((x) => x.plan_id === zielPlanId);
  if (!p || !plan) return null;

  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const alleZuteilungen = zuteilungenOverride ?? abzug.zuteilungen;

  const kollegiumZeile = berechneKollegiumListe(abzug, zielPlanId, zuteilungenOverride).find(
    (z) => z.person_id === personId,
  );
  const kapazitaeten = abzug.kapazitaeten
    .filter((k) => k.person_id === personId && k.plan_id === zielPlanId)
    .sort((a, b) => a.gilt_ab.localeCompare(b.gilt_ab));

  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));
  const wirksamSet = new Set(
    ermittleWirksameZuteilungen(abzug, zielPlanId, zuteilungenOverride)
      .filter((w) => w.zuteilung.person_id === personId)
      .map((w) => `${w.lerngruppe.lerngruppe_id}::${w.zuteilung.ebene}::${w.zuteilung.gilt_ab}`),
  );

  const unterricht: PersonenblattDaten["unterricht"] = [];
  for (const z of alleZuteilungen) {
    if (z.person_id !== personId) continue;
    if (z.gilt_ab > plan.gilt_bis || z.gilt_bis < plan.gilt_ab) continue;
    const lg = lgById.get(z.lerngruppe_id);
    if (!lg || !giltImJahrespaar(lg, plan, abzug.planstaende)) continue;
    const aufg = aufgabeById.get(lg.aufgabe_id);
    if (!aufg) continue;
    const f = aufg.fach_id ? fachById.get(aufg.fach_id) : undefined;
    const rang = pruefeUnterrichtsQualifikation(abzug, personId, aufg.fach_id, aufg.stufe);
    unterricht.push({
      ...felder(lg, "lerngruppe_id", "bezeichnung", "jahrgang", "kursart"),
      fach_kuerzel: f?.kuerzel ?? "?",
      fach_bezeichnung: f?.bezeichnung ?? aufg.bezeichnung,
      stufe: aufg.stufe ?? "",
      ...felder(z, "wochenstunden_ch", "deputat_stunden_ch", "doppelbesetzung", "ebene"),
      gilt_in: lg.gilt_in,
      gilt_ab: z.gilt_ab,
      gilt_bis: z.gilt_bis,
      rang,
      wirksam_zum_beginn: wirksamSet.has(`${lg.lerngruppe_id}::${z.ebene}::${z.gilt_ab}`),
    });
  }
  unterricht.sort(
    (a, b) =>
      Number(b.wirksam_zum_beginn) - Number(a.wirksam_zum_beginn) ||
      a.fach_bezeichnung.localeCompare(b.fach_bezeichnung, "de") ||
      sortJahrgang(a.jahrgang, b.jahrgang) ||
      a.bezeichnung.localeCompare(b.bezeichnung, "de") ||
      a.gilt_ab.localeCompare(b.gilt_ab),
  );

  const aufgaben = abzug.einsaetze
    .filter((e) => e.plan_id === zielPlanId && e.person_id === personId)
    .map((e) => {
      const aufg = aufgabeById.get(e.aufgabe_id);
      return {
        ...felder(e, "einsatz_id", "aufgabe_id"),
        bezeichnung: aufg?.bezeichnung ?? e.aufgabe_id,
        art: aufg?.art ?? "Sonstiges",
        gvp_bereich: aufg?.gvp_bereich ?? null,
        ...felder(e, "rolle", "detail", "anrechnungsstunden_ch", "anrechnung_aus", "beginnt_am", "endet_am"),
      };
    })
    .sort((a, b) => b.anrechnungsstunden_ch - a.anrechnungsstunden_ch || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const inSechsMonaten = addMonthsIso(heuteIso, 6);
  const selbstauskunftAktiv = Boolean(abzug.schule_einstellung?.selbstauskunft_aktiv);

  // P0-1: Formale Qualifikationen (Klasse 1) streng von selbst gemeldeten Kenntnissen (Klasse 2) trennen!
  const qualifikationen = abzug.person_qualifikationen
    .filter((pq) => pq.person_id === personId && istFormaleQualifikation(pq))
    .map((pq) => {
      const q = qualById.get(pq.qualifikation_id);
      const f = q?.fach_id ? fachById.get(q.fach_id) : undefined;
      const status: "ok" | "bald_ablaufend" | "abgelaufen" = !pq.gueltig_bis
        ? "ok"
        : pq.gueltig_bis < heuteIso
          ? "abgelaufen"
          : pq.gueltig_bis <= inSechsMonaten
            ? "bald_ablaufend"
            : "ok";
      return {
        qualifikation_id: pq.qualifikation_id,
        bezeichnung: q?.bezeichnung ?? pq.qualifikation_id,
        art: q?.art ?? "Qualifikation",
        fach_kuerzel: f?.kuerzel ?? null,
        stufe: q?.stufe ?? null,
        nachweis: pq.nachweis,
        gueltig_bis: pq.gueltig_bis,
        status,
      };
    })
    .sort((a, b) => a.art.localeCompare(b.art, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const selbstQualifikationen = selbstauskunftAktiv
    ? abzug.person_qualifikationen
        .filter((pq) => pq.person_id === personId && !istFormaleQualifikation(pq))
        .map((pq) => {
          const q = qualById.get(pq.qualifikation_id);
          return {
            id: pq.id ?? pq.qualifikation_id,
            qualifikation_id: pq.qualifikation_id,
            bezeichnung: q?.bezeichnung ?? pq.qualifikation_id,
            art: q?.art ?? "Kenntnis",
            sichtbar_fuer: pq.sichtbar_fuer ?? "nur Schulleitung",
            erworben_am: pq.erworben_am ?? null,
            gueltig_bis: pq.gueltig_bis,
          };
        })
        .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"))
    : [];

  const geschichte: PersonenblattDaten["geschichte"] = [];
  const hauptPlaene = abzug.planstaende
    .filter((pl) => pl.art !== "Variante")
    .sort((a, b) => b.halbjahr.localeCompare(a.halbjahr));

  for (const pl of hauptPlaene) {
    const wirksamPl = ermittleWirksameZuteilungen(abzug, pl.plan_id).filter(
      (w) => w.zuteilung.person_id === personId,
    );
    const einsaetzePl = abzug.einsaetze.filter((e) => e.plan_id === pl.plan_id && e.person_id === personId);
    if (wirksamPl.length === 0 && einsaetzePl.length === 0) continue;

    const jeFach = new Map<string, Centihours>();
    let istSum = 0;
    for (const w of wirksamPl) {
      istSum += w.zuteilung.deputat_stunden_ch;
      const krz = w.aufgabe.fach_id ? (fachById.get(w.aufgabe.fach_id)?.kuerzel ?? "?") : "?";
      addiere(jeFach, krz, w.zuteilung.deputat_stunden_ch);
    }

    geschichte.push({
      plan_id: pl.plan_id,
      halbjahr: pl.halbjahr,
      art: pl.art,
      unterricht_ist_ch: istSum,
      einsatz_je_fach: [...jeFach.entries()]
        .map(([kuerzel, stunden_ch]) => ({ kuerzel, stunden_ch }))
        .sort((a, b) => b.stunden_ch - a.stunden_ch),
      aufgaben: einsaetzePl.map((e) => ({
        bezeichnung: aufgabeById.get(e.aufgabe_id)?.bezeichnung ?? e.aufgabe_id,
        ...felder(e, "rolle", "anrechnungsstunden_ch"),
      })),
    });
  }

  const wuensche = selbstauskunftAktiv
    ? abzug.wuensche
        .filter(
          (w) =>
            w.person_id === personId && !(w.verfaellt_am && w.verfaellt_am < heuteIso) && sichtbarFuerPlanung(w),
        )
        .map((w) => {
          let zielLabel = "Wunsch";
          if (w.fach_id) {
            const f = fachById.get(w.fach_id);
            zielLabel = f ? `Fach ${f.bezeichnung} (${f.kuerzel})` : w.fach_id;
          } else if (w.aufgabe_id) {
            zielLabel = aufgabeById.get(w.aufgabe_id)?.bezeichnung ?? w.aufgabe_id;
          } else if (w.lerngruppe_id) {
            const lg = lgById.get(w.lerngruppe_id);
            zielLabel = lg ? `Lerngruppe ${lg.bezeichnung}` : w.lerngruppe_id;
          } else if (w.qualifikation_id) {
            zielLabel = qualById.get(w.qualifikation_id)?.bezeichnung ?? w.qualifikation_id;
          }
          return {
            wunsch_id: w.wunsch_id,
            ziel_label: zielLabel,
            richtung: w.richtung,
            stufe: w.stufe ?? null,
            jahrgang: w.jahrgang ?? null,
            stunden_von_ch: w.stunden_von_ch ?? null,
            stunden_bis_ch: w.stunden_bis_ch ?? null,
            ab_halbjahr: w.ab_halbjahr ?? null,
            text_inhalt: w.text_inhalt ?? null,
            erfasst_am: w.erfasst_am ?? null,
            verfaellt_am: w.verfaellt_am ?? null,
            sichtbar_fuer: w.sichtbar_fuer,
          };
        })
    : [];

  const rueckmeldungen = (abzug.rueckmeldungen ?? [])
    .filter((r) => r.person_id === personId)
    .sort((a, b) => b.erstellt_am.localeCompare(a.erstellt_am));

  return {
    person: {
      ...felder(p, "person_id", "kuerzel", "name", "vorname", "personalgruppe", "dienstherr", "status", "amt"),
      ...felder(p, "befristet_bis", ...ABGANGSFELDER, "ist_platzhalter"),
    },
    planstand: plan,
    kapazitaeten,
    kopfrechnung: kollegiumZeile
      ? {
          ...felder(kollegiumZeile, "einheit", "umfang_ch", "ermaessigung_ch", "abwesenheit_ch", "andere_schule_ch"),
          ...felder(kollegiumZeile, "mehrleistung_ch", "verfuegbar_ch", "anrechnung_ch", "unterrichtssoll_ch"),
          ...felder(kollegiumZeile, "unterricht_ist_ch", "doppelbesetzung_ch", "saldo_ch"),
        }
      : null,
    wechsel_im_halbjahr: kollegiumZeile?.wechsel_im_halbjahr ?? false,
    wechsel_hinweis: kollegiumZeile?.wechsel_hinweis ?? null,
    unterricht,
    aufgaben,
    qualifikationen,
    geschichte,
    selbstauskunft_aktiv: selbstauskunftAktiv,
    selbst_qualifikationen: selbstQualifikationen,
    wuensche,
    rueckmeldungen,
  };
}

/**
 * Aktualisiert Planungsfelder der Schutzklasse 1 an einer Person (Befristung, Abgangsdaten)
 * mit strenger Kalenderprüfung (P1-5) und Änderungsprotokoll.
 */
export function aktualisierePersonPlanungsdaten(
  conn: FachwerkConnection,
  params: {
    person_id: string;
    benutzer_kennung: string;
    befristet_bis: string | null;
    abgang_voraussichtlich: string | null;
    abgang_art: string | null;
    abgang_sicherheit: "feststehend" | "angekündigt" | "rechnerisch" | null;
  },
): { ok: boolean } {
  if (params.befristet_bis !== null && !istGueltigesIsoDatum(params.befristet_bis)) {
    throw new Fachfehler(`Ungültiges Befristungsdatum: „${params.befristet_bis}“.`, 400);
  }
  if (params.abgang_voraussichtlich !== null && !istGueltigesIsoDatum(params.abgang_voraussichtlich)) {
    throw new Fachfehler(`Ungültiges Abgangsdatum: „${params.abgang_voraussichtlich}“.`, 400);
  }
  if (params.abgang_voraussichtlich !== null && !params.abgang_sicherheit) {
    throw new Fachfehler("Bei eingetragenem Abgangsdatum muss eine Abgangssicherheit gewählt werden.", 400);
  }

  const now = new Date();
  const jetzt = now.toISOString();
  const stand = lokalesDatumDe(now);

  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db.select().from(person).where(eq(person.person_id, params.person_id)).all()[0];
    if (!alt) {
      throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
    }

    const neu = {
      befristet_bis: params.befristet_bis,
      abgang_voraussichtlich: params.abgang_voraussichtlich,
      abgang_art: params.abgang_voraussichtlich ? params.abgang_art : null,
      abgang_sicherheit: params.abgang_voraussichtlich ? params.abgang_sicherheit : null,
    };
    conn.db
      .update(person)
      .set({ ...neu, stand })
      .where(eq(person.person_id, params.person_id))
      .run();

    protokolliere(conn, {
      zeitpunkt: jetzt,
      benutzer_kennung: params.benutzer_kennung,
      tabelle: "person",
      datensatz_id: params.person_id,
      aktion: "planungsdaten_aktualisiert",
      alt: felder(alt, "befristet_bis", ...ABGANGSFELDER),
      neu,
    });

    return { ok: true };
  });
}

/**
 * Detailansicht für ein einzelnes Fach (Reiter 1: Aktuelle Fachbilanz & Fachpotenzial nach UI/UX-Konzept 4.3).
 * Berücksichtigt auch reine Doppelbesetzungs-Einsätze im Fach (P2-10).
 */
export function berechneFachDetail(
  abzug: PlanAbzug,
  zielPlanId: string,
  fachId: string,
  zuteilungenOverride?: ZuteilungRec[],
): FachDetailDaten | null {
  const f = abzug.faecher.find((x) => x.fach_id === fachId);
  if (!f) return null;

  const alleBilanz = berechneFachbilanz(abzug, zielPlanId, zuteilungenOverride);
  const stufen = alleBilanz.filter((z) => z.fach_id === fachId);
  const kollegium = berechneKollegiumListe(abzug, zielPlanId, zuteilungenOverride);
  const kollegiumById = new Map(kollegium.map((z) => [z.person_id, z]));
  const wirksam = ermittleWirksameZuteilungen(abzug, zielPlanId, zuteilungenOverride);

  const eingesetztMap = new Map<string, FachDetailPersonEinsatz>();

  for (const w of wirksam) {
    if (w.aufgabe.fach_id !== fachId) continue;
    const pid = w.zuteilung.person_id;
    const kz = kollegiumById.get(pid);
    const p = abzug.personen.find((x) => x.person_id === pid);
    if (!p) continue;

    let entry = eingesetztMap.get(pid);
    if (!entry) {
      const rangSek1 = pruefeUnterrichtsQualifikation(abzug, pid, fachId, "Sek I");
      const rangSek2 = pruefeUnterrichtsQualifikation(abzug, pid, fachId, "Sek II");
      entry = {
        ...felder(p, "person_id", "kuerzel", "name", "vorname", "ist_platzhalter"),
        stunden_fach_ch: 0,
        stunden_sek1_ch: 0,
        stunden_sek2_ch: 0,
        unterrichtssoll_ch: kz?.unterrichtssoll_ch ?? 0,
        unterricht_ist_gesamt_ch: (kz?.unterricht_ist_ch ?? 0) + (kz?.doppelbesetzung_ch ?? 0),
        saldo_ch: kz?.saldo_ch ?? 0,
        rang_sek1: rangSek1 === "fachfremd" ? null : rangSek1,
        rang_sek2: rangSek2 === "fachfremd" ? null : rangSek2,
        andere_faecher: (kz?.einsatz_je_fach ?? []).filter((e) => e.kuerzel !== f.kuerzel),
        lerngruppen: [],
        ...felder(p, "abgang_voraussichtlich", "abgang_sicherheit"),
      };
      eingesetztMap.set(pid, entry);
    }

    const std = w.zuteilung.deputat_stunden_ch;
    entry.stunden_fach_ch += std;
    if (w.aufgabe.stufe === "Sek II") entry.stunden_sek2_ch += std;
    else entry.stunden_sek1_ch += std;

    const rang = pruefeUnterrichtsQualifikation(abzug, pid, fachId, w.aufgabe.stufe);
    entry.lerngruppen.push({
      lerngruppe_id: w.lerngruppe.lerngruppe_id,
      bezeichnung: w.zuteilung.doppelbesetzung
        ? `${w.lerngruppe.bezeichnung} (Doppelbes.)`
        : w.lerngruppe.bezeichnung,
      jahrgang: w.lerngruppe.jahrgang,
      stufe: w.aufgabe.stufe ?? "",
      stunden_ch: std,
      rang,
    });
  }

  const eingesetzt = [...eingesetztMap.values()].sort(
    (a, b) => b.stunden_fach_ch - a.stunden_fach_ch || a.kuerzel.localeCompare(b.kuerzel, "de"),
  );
  for (const e of eingesetzt) {
    e.lerngruppen.sort(
      (a, b) => sortJahrgang(a.jahrgang, b.jahrgang) || a.bezeichnung.localeCompare(b.bezeichnung, "de"),
    );
  }

  const zusaetzlich: FachDetailDaten["zusaetzlich_qualifiziert"] = [];
  for (const kz of kollegium) {
    if (kz.personalgruppe !== "Lehrkraft" || kz.unterrichtssoll_ch <= 0) continue;
    if (eingesetztMap.has(kz.person_id)) continue;
    const rangSek1 = pruefeUnterrichtsQualifikation(abzug, kz.person_id, fachId, "Sek I");
    const rangSek2 = pruefeUnterrichtsQualifikation(abzug, kz.person_id, fachId, "Sek II");
    const qualSek1 = rangSek1 === "Lehrbefähigung" || rangSek1 === "Unterrichtserlaubnis" ? rangSek1 : null;
    const qualSek2 = rangSek2 === "Lehrbefähigung" || rangSek2 === "Unterrichtserlaubnis" ? rangSek2 : null;
    if (!qualSek1 && !qualSek2) continue;

    zusaetzlich.push({
      ...felder(kz, "person_id", "kuerzel", "name", "vorname"),
      rang_sek1: qualSek1,
      rang_sek2: qualSek2,
      unterrichtssoll_ch: kz.unterrichtssoll_ch,
      unterricht_ist_gesamt_ch: kz.unterricht_ist_ch + kz.doppelbesetzung_ch,
      saldo_ch: kz.saldo_ch,
      andere_faecher: kz.einsatz_je_fach.filter((e) => e.kuerzel !== f.kuerzel),
      ...felder(kz, "abgang_voraussichtlich", "abgang_sicherheit"),
    });
  }
  zusaetzlich.sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  const sek1Row = stufen.find((s) => s.stufe === "Sek I");
  const sek2Row = stufen.find((s) => s.stufe === "Sek II");

  return {
    fach: f,
    stufen,
    gesamt_soll_ch: stufen.reduce((a, s) => a + s.soll_ch, 0),
    gesamt_ist_ch: stufen.reduce((a, s) => a + s.ist_ch, 0),
    gesamt_lehrbefaehigung_ch: stufen.reduce((a, s) => a + s.lehrbefaehigung_ch, 0),
    gesamt_unterrichtserlaubnis_ch: stufen.reduce((a, s) => a + s.unterrichtserlaubnis_ch, 0),
    gesamt_unterrichtspraxis_ch: stufen.reduce((a, s) => a + s.unterrichtspraxis_ch, 0),
    gesamt_fachfremd_ch: stufen.reduce((a, s) => a + s.fachfremd_ch, 0),
    gesamt_unbesetzt_ch: stufen.reduce((a, s) => a + s.unbesetzt_ch, 0),
    potenzial_sek1_ch: sek1Row?.fachpotenzial_ch ?? 0,
    potenzial_sek2_ch: sek2Row?.fachpotenzial_ch ?? 0,
    eingesetzt,
    zusaetzlich_qualifiziert: zusaetzlich,
  };
}
