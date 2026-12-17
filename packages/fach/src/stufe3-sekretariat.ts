import { eq } from "drizzle-orm";
import {
  aenderungsprotokoll,
  newId,
  person,
  person_qualifikation,
  planstand,
  qualifikation,
  rueckmeldung,
  svws_berichtigung,
  withImmediateTransaction,
  type FachwerkConnection,
} from "@fachwerk/schema";
import { ermittleAktuellsteNachweise, istFormaleQualifikation, lokalesDatumDe } from "./stufe3-helfer.ts";
import { Fachfehler, istGueltigesIsoDatum } from "./validierung.ts";
import type { PlanAbzug } from "./types.ts";

function addMonthsIso(isoDate: string, months: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

const GESPERRTE_SEKRETARIAT_QUAL_ARTEN = [
  "Lehrbefähigung",
  "Unterrichtserlaubnis",
  "Unterrichtspraxis",
] as const;

export function istSekretariatQualifikationErlaubt(q: { fach_id: string | null; art: string }): boolean {
  if (q.fach_id !== null) return false;
  const artLower = q.art.trim().toLowerCase();
  return !GESPERRTE_SEKRETARIAT_QUAL_ARTEN.some((g) => artLower.startsWith(g.toLowerCase()));
}

export interface SekretariatNachweisZeile {
  key: string;
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  personalgruppe: string;
  qualifikation_id: string;
  qualifikation_bezeichnung: string;
  qualifikation_art: string;
  aktueller_nachweis: string | null;
  erworben_am: string | null;
  gueltig_bis: string | null;
  historie_anzahl: number;
  status: "fehlt_bei_traeger" | "abgelaufen" | "bald_ablaufend" | "demnaechst" | "gueltig";
  betroffene_aufgaben: string[];
}

export interface SekretariatExternerVertragZeile {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  personalgruppe: string;
  dienstherr: string;
  befristet_bis: string | null;
  status: "abgelaufen" | "bald_ablaufend" | "ok" | "unbefristet";
}

export interface SekretariatBerichtigungZeile {
  berichtigung_id: string;
  plan_id: string | null;
  code: string;
  text_inhalt: string;
  bezug: string | null;
  quelle: string;
  status: "offen" | "erledigt";
  erstellt_am: string;
  erledigt_am: string | null;
  erledigt_von: string | null;
  notiz: string | null;
  ist_rueckmeldung?: boolean;
}

export interface SekretariatWorkspaceDaten {
  plan_id: string | null;
  halbjahr: string | null;
  zaehler: {
    nachweise_abgelaufen_oder_fehlt: number;
    nachweise_bald_ablaufend: number;
    nachweise_gesamt: number;
    berichtigungen_offen: number;
    berichtigungen_erledigt: number;
    externe_befristet: number;
  };
  nachweise: SekretariatNachweisZeile[];
  externe_vertraege: SekretariatExternerVertragZeile[];
  berichtigungen: SekretariatBerichtigungZeile[];
  personen_optionen: Array<{ person_id: string; kuerzel: string; name: string; vorname: string }>;
  qualifikationen_optionen: Array<{ qualifikation_id: string; bezeichnung: string; art: string }>;
}

/** Einheitliche Prüfung auf Landes-Dienstherr inkl. NFKC-Normalisierung & Schutz vor Zero-Width-/Kyrillisch-Tricks (P2-6). */
function istLandDienstherr(wert: string): boolean {
  const norm = wert
    .normalize("NFKC")
    .replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, "")
    .replace(/\u0430/gi, "a")
    .replace(/\u0435/gi, "e")
    .replace(/\u043E/gi, "o")
    .replace(/\u0441/gi, "c")
    .replace(/\u0440/gi, "p")
    .replace(/\u0445/gi, "x")
    .trim();
  return /^land(?:\b|\s|[-/]|$)/i.test(norm);
}

/**
 * Stellt genau die 2 fokussierten Arbeitslisten für das Sekretariat (UI/UX-Konzept §2) bereit:
 * (1) Nachweise & Fristen (+ optionale Vertragsdaten externer Beschäftigter)
 * (2) Im SVWS zu berichtigen (druckbare Datenqualitäts-Liste inkl. Auto-Abgleich)
 * Garantiert ohne Geburtsdaten, ohne Wünsche (Kl. 2), ohne Vereinbarungen (Kl. 3) und ohne GVP-Entwurfsnotizen.
 */
export function berechneSekretariatWorkspace(
  abzug: PlanAbzug,
  zielPlanId: string | null,
  heuteIso = lokalesDatumDe(),
  options?: { nurGueltigeAufgaben?: boolean },
): SekretariatWorkspaceDaten {
  const plan = zielPlanId ? (abzug.planstaende.find((p) => p.plan_id === zielPlanId) ?? null) : null;
  // P2-19: Varianten-IDs sind im Sekretariat strikt abzuweisen (verrät sonst Variantenexistenz)
  if (zielPlanId && plan?.art === "Variante") {
    throw new Fachfehler(
      "Arbeitsvarianten stehen im Arbeitsraum Sekretariat nicht zur Verfügung.",
      400,
      "VARIANTE_NICHT_ZULAESSIG",
    );
  }
  if (zielPlanId && !plan) {
    throw new Fachfehler(`Planstand nicht gefunden: ${zielPlanId}`, 404);
  }

  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));

  const in6Monaten = addMonthsIso(heuteIso, 6);
  const in12Monaten = addMonthsIso(heuteIso, 12);

  // Aktive Personen im Planstand (oder alle Nicht-Platzhalter falls noch kein Planstand)
  const aktivePersonIds = new Set<string>();
  if (plan) {
    for (const k of abzug.kapazitaeten) {
      if (k.plan_id === plan.plan_id) aktivePersonIds.add(k.person_id);
    }
    for (const e of abzug.einsaetze) {
      if (e.plan_id === plan.plan_id) aktivePersonIds.add(e.person_id);
    }
  } else {
    for (const p of abzug.personen) {
      if (!p.ist_platzhalter) aktivePersonIds.add(p.person_id);
    }
  }

  // Alle Pflicht-Voraussetzungen je Aufgabe und welche Personen diese Aufgabe tragen
  const pflichtByAufgabe = new Map<string, string[]>();
  for (const v of abzug.voraussetzungen) {
    if (!v.pflicht) continue;
    const arr = pflichtByAufgabe.get(v.aufgabe_id) ?? [];
    arr.push(v.qualifikation_id);
    pflichtByAufgabe.set(v.aufgabe_id, arr);
  }

  // P2-20: Für Sekretariat keine noch ungeprüften GVP-Entwurfsbesetzungen aus Planungs-Plänen preisgeben
  const aufgabenPlan =
    options?.nurGueltigeAufgaben && plan && plan.art !== "gültig"
      ? (abzug.planstaende.find((p) => p.art === "gültig") ?? null)
      : plan;

  const aufgabenFuerPersonQual = new Map<string, string[]>();
  if (aufgabenPlan) {
    for (const e of abzug.einsaetze) {
      if (e.plan_id !== aufgabenPlan.plan_id) continue;
      if (e.endet_am && e.endet_am < heuteIso) continue;
      const aufg = aufgabeById.get(e.aufgabe_id);
      if (!aufg || aufg.art === "Unterricht" || aufg.aktiv === false) continue;
      const qids = pflichtByAufgabe.get(e.aufgabe_id) ?? [];
      for (const qid of qids) {
        const key = `${e.person_id}::${qid}`;
        const arr = aufgabenFuerPersonQual.get(key) ?? [];
        if (!arr.includes(aufg.bezeichnung)) arr.push(aufg.bezeichnung);
        aufgabenFuerPersonQual.set(key, arr);
      }
    }
  }

  // P1-11 & P0-1: Nur FORMALE Pflichtnachweise (Schutzklasse 1); Selbstauskunft (Klasse 2) ist für das Sekretariat strikt ausgeschlossen!
  const aktuellste = ermittleAktuellsteNachweise(
    abzug.person_qualifikationen.filter((pq) => {
      if (!istFormaleQualifikation(pq)) return false;
      const q = qualById.get(pq.qualifikation_id);
      if (!q || !istSekretariatQualifikationErlaubt(q)) return false;
      return aktivePersonIds.has(pq.person_id);
    }),
  );

  const relevanteKeys = new Set<string>(aktuellste.keys());
  for (const key of aufgabenFuerPersonQual.keys()) {
    const [, qid] = key.split("::") as [string, string];
    const q = qualById.get(qid);
    if (q && istSekretariatQualifikationErlaubt(q)) {
      relevanteKeys.add(key);
    }
  }

  const nachweise: SekretariatNachweisZeile[] = [];
  for (const key of relevanteKeys) {
    const [personId, qualId] = key.split("::") as [string, string];
    const p = personById.get(personId);
    const q = qualById.get(qualId);
    if (!p || !q || p.ist_platzhalter) continue;

    const entry = aktuellste.get(key);
    const neuester = entry?.neuester ?? null;
    const betroffeneAufgaben = aufgabenFuerPersonQual.get(key) ?? [];

    let status: SekretariatNachweisZeile["status"];
    if (!neuester) {
      status = "fehlt_bei_traeger";
    } else if (!neuester.gueltig_bis) {
      status = "gueltig";
    } else if (neuester.gueltig_bis < heuteIso) {
      status = "abgelaufen";
    } else if (neuester.gueltig_bis <= in6Monaten) {
      status = "bald_ablaufend";
    } else if (neuester.gueltig_bis <= in12Monaten) {
      status = "demnaechst";
    } else {
      status = "gueltig";
    }

    nachweise.push({
      key,
      person_id: p.person_id,
      kuerzel: p.kuerzel,
      name: p.name,
      vorname: p.vorname,
      personalgruppe: p.personalgruppe,
      qualifikation_id: q.qualifikation_id,
      qualifikation_bezeichnung: q.bezeichnung,
      qualifikation_art: q.art,
      aktueller_nachweis: neuester?.nachweis ?? null,
      erworben_am: neuester?.erworben_am ?? null,
      gueltig_bis: neuester?.gueltig_bis ?? null,
      historie_anzahl: entry?.historie_anzahl ?? 0,
      status,
      betroffene_aufgaben: betroffeneAufgaben,
    });
  }

  const statusPrio: Record<SekretariatNachweisZeile["status"], number> = {
    fehlt_bei_traeger: 0,
    abgelaufen: 1,
    bald_ablaufend: 2,
    demnaechst: 3,
    gueltig: 4,
  };
  nachweise.sort(
    (a, b) =>
      statusPrio[a.status] - statusPrio[b.status] ||
      (a.gueltig_bis ?? "9999-99-99").localeCompare(b.gueltig_bis ?? "9999-99-99") ||
      a.kuerzel.localeCompare(b.kuerzel, "de"),
  );

  // Optionale Vertragsdaten externer / nichtlehrender Beschäftigter
  const externeVertraege: SekretariatExternerVertragZeile[] = abzug.personen
    .filter((p) => !p.ist_platzhalter && (!istLandDienstherr(p.dienstherr) || p.personalgruppe !== "Lehrkraft"))
    .map((p) => {
      const status: SekretariatExternerVertragZeile["status"] = !p.befristet_bis
        ? "unbefristet"
        : p.befristet_bis < heuteIso
          ? "abgelaufen"
          : p.befristet_bis <= in6Monaten
            ? "bald_ablaufend"
            : "ok";
      return {
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: p.name,
        vorname: p.vorname,
        personalgruppe: p.personalgruppe,
        dienstherr: p.dienstherr,
        befristet_bis: p.befristet_bis,
        status,
      };
    })
    .sort((a, b) => (a.befristet_bis ?? "9999-99-99").localeCompare(b.befristet_bis ?? "9999-99-99") || a.name.localeCompare(b.name, "de"));

  // Liste 2: Im SVWS zu berichtigen (P2-4: offene Punkte früherer Pläne bleiben sichtbar; erledigte nur für aktuellen Plan/global)
  const berichtigungen: SekretariatBerichtigungZeile[] = (abzug.svws_berichtigungen ?? [])
    .filter((b) => b.status === "offen" || b.plan_id === null || !plan || b.plan_id === plan.plan_id)
    .map((b) => ({
      berichtigung_id: b.berichtigung_id,
      plan_id: b.plan_id,
      code: b.code,
      text_inhalt: b.text_inhalt,
      bezug: b.bezug,
      quelle: b.quelle,
      status: b.status === "erledigt" ? ("erledigt" as const) : ("offen" as const),
      erstellt_am: b.erstellt_am,
      erledigt_am: b.erledigt_am,
      erledigt_von: b.erledigt_von,
      notiz: b.notiz,
    }));

  // P2-21: Rückmeldungen ohne rohen Freitext der Lehrkraft oder interne SL-Antwort im Sekretariat
  for (const rm of abzug.rueckmeldungen ?? []) {
    if (rm.status !== "im_svws_berichtigen") continue;
    const p = personById.get(rm.person_id);
    berichtigungen.push({
      berichtigung_id: rm.rueckmeldung_id,
      plan_id: plan?.plan_id ?? null,
      code: "RUECKMELDUNG_SVWS",
      text_inhalt: `Unstimmigkeit im Bereich „${rm.bezug_typ}“ (${p ? `${p.kuerzel} – ${p.name}` : rm.bezug_id}) im SVWS prüfen und berichtigen.`,
      bezug: p?.kuerzel ?? rm.bezug_id,
      quelle: "Rückmeldung",
      status: rm.erledigt_am ? "erledigt" : "offen",
      erstellt_am: rm.erstellt_am,
      erledigt_am: rm.erledigt_am,
      erledigt_von: null,
      notiz: null,
      ist_rueckmeldung: true,
    });
  }

  berichtigungen.sort(
    (a, b) =>
      (a.status === "offen" ? 0 : 1) - (b.status === "offen" ? 0 : 1) ||
      b.erstellt_am.localeCompare(a.erstellt_am),
  );

  return {
    plan_id: plan?.plan_id ?? null,
    halbjahr: plan?.halbjahr ?? null,
    zaehler: {
      nachweise_abgelaufen_oder_fehlt: nachweise.filter(
        (n) => n.status === "abgelaufen" || n.status === "fehlt_bei_traeger",
      ).length,
      nachweise_bald_ablaufend: nachweise.filter((n) => n.status === "bald_ablaufend").length,
      nachweise_gesamt: nachweise.length,
      berichtigungen_offen: berichtigungen.filter((b) => b.status === "offen").length,
      berichtigungen_erledigt: berichtigungen.filter((b) => b.status === "erledigt").length,
      externe_befristet: externeVertraege.filter((e) => e.befristet_bis !== null).length,
    },
    nachweise,
    externe_vertraege: externeVertraege,
    berichtigungen,
    personen_optionen: abzug.personen
      .filter((p) => !p.ist_platzhalter)
      .map((p) => ({ person_id: p.person_id, kuerzel: p.kuerzel, name: p.name, vorname: p.vorname }))
      .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de")),
    qualifikationen_optionen: abzug.qualifikationen
      .filter((q) => istSekretariatQualifikationErlaubt(q))
      .map((q) => ({ qualifikation_id: q.qualifikation_id, bezeichnung: q.bezeichnung, art: q.art }))
      .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de")),
  };
}

/**
 * Handlung „Neuen Nachweis eintragen“ (UI/UX-Konzept §2 & umsetzungsplan.md 4.1):
 * Legt IMMER eine neue person_qualifikation-Zeile mit eigener ID an (Historie bleibt erhalten).
 * P1-12: Fach-Lehrbefähigungen / Unterrichtserlaubnisse werden serverseitig strikt abgewiesen (403)!
 */
export function trageNeuenNachweisEin(
  conn: FachwerkConnection,
  params: {
    person_id: string;
    qualifikation_id: string;
    nachweis: string;
    erworben_am: string;
    gueltig_bis: string | null;
    benutzer_kennung: string;
    heuteIso?: string;
  },
): { id: string } {
  const nachweisText = params.nachweis.trim();
  if (!nachweisText || nachweisText.length > 200) {
    throw new Fachfehler("Nachweis-Angabe (z. B. Bescheinigung / Kursdatum) muss zwischen 1 und 200 Zeichen lang sein.", 400);
  }
  if (!istGueltigesIsoDatum(params.erworben_am)) {
    throw new Fachfehler(`Ungültiges Ausstellungs-/Kursdatum: „${params.erworben_am}“.`, 400);
  }
  const heute = params.heuteIso ?? lokalesDatumDe();
  // P2-22: Ausstellungs-/Kursdatum darf nicht in der Zukunft liegen
  if (params.erworben_am > heute) {
    throw new Fachfehler(`Ausstellungs-/Kursdatum (${params.erworben_am}) darf nicht in der Zukunft liegen.`, 400);
  }
  if (params.gueltig_bis !== null && !istGueltigesIsoDatum(params.gueltig_bis)) {
    throw new Fachfehler(`Ungültiges Ablaufdatum: „${params.gueltig_bis}“.`, 400);
  }
  if (params.gueltig_bis !== null && params.gueltig_bis < params.erworben_am) {
    throw new Fachfehler("Ablaufdatum (gültig bis) darf nicht vor dem Ausstellungsdatum liegen.", 400);
  }

  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();
  const newPqId = newId("PQ");

  return withImmediateTransaction(conn.sqlite, () => {
    const p = conn.db
      .select({ id: person.person_id, ist_platzhalter: person.ist_platzhalter })
      .from(person)
      .where(eq(person.person_id, params.person_id))
      .all()[0];
    if (!p) throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
    if (p.ist_platzhalter) {
      throw new Fachfehler("Für Platzhalter-Stellen können keine Pflichtnachweise eingetragen werden.", 400);
    }

    const q = conn.db
      .select({ id: qualifikation.qualifikation_id, fach_id: qualifikation.fach_id, art: qualifikation.art })
      .from(qualifikation)
      .where(eq(qualifikation.qualifikation_id, params.qualifikation_id))
      .all()[0];
    if (!q) throw new Fachfehler(`Qualifikation nicht gefunden: ${params.qualifikation_id}`, 404);

    // P1-12: Fach-Lehrbefähigungen / Unterrichtserlaubnisse dürfen im Sekretariat NIE eingetragen werden!
    if (!istSekretariatQualifikationErlaubt(q)) {
      throw new Fachfehler(
        "Über die Nachweispflege dürfen nur fachunabhängige Pflichtnachweise eingetragen werden – keine Fach-Lehrbefähigungen oder Unterrichtserlaubnisse.",
        403,
        "NUR_PFLICHTNACHWEISE_ERLAUBT",
      );
    }

    conn.db
      .insert(person_qualifikation)
      .values({
        id: newPqId,
        person_id: params.person_id,
        qualifikation_id: params.qualifikation_id,
        nachweis: nachweisText,
        erworben_am: params.erworben_am,
        gueltig_bis: params.gueltig_bis,
        erfasst_quelle: "Sekretariat",
        stand,
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "person_qualifikation",
        datensatz_id: newPqId,
        aktion: "nachweis_eingetragen",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({
          person_id: params.person_id,
          qualifikation_id: params.qualifikation_id,
          erworben_am: params.erworben_am,
          gueltig_bis: params.gueltig_bis,
        }),
      })
      .run();

    return { id: newPqId };
  });
}

/** Aktualisiert Vertragsbefristung/Träger für externes bzw. nichtlehrendes Personal im Sekretariat. */
export function aktualisiereExternenVertrag(
  conn: FachwerkConnection,
  params: {
    person_id: string;
    dienstherr: string;
    befristet_bis: string | null;
    benutzer_kennung: string;
  },
): { ok: boolean } {
  const dienstherr = params.dienstherr.trim();
  if (!dienstherr || dienstherr.length > 80) {
    throw new Fachfehler("Träger / Dienstherr muss zwischen 1 und 80 Zeichen lang sein.", 400);
  }
  if (params.befristet_bis !== null && !istGueltigesIsoDatum(params.befristet_bis)) {
    throw new Fachfehler(`Ungültiges Befristungsdatum: „${params.befristet_bis}“.`, 400);
  }
  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db.select().from(person).where(eq(person.person_id, params.person_id)).all()[0];
    if (!alt) throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
    if (alt.ist_platzhalter || (istLandDienstherr(alt.dienstherr) && alt.personalgruppe === "Lehrkraft")) {
      throw new Fachfehler(
        "Vertragsdaten von Landes-Lehrkräften oder Platzhaltern werden nicht über den Externen-Vertragsbereich gepflegt.",
        403,
        "NUR_EXTERNE_VERTRAGSDATEN",
      );
    }
    // P2-23 / P2-g: Weder Wechsel zu „Land“/„Land NRW“ noch Weg-Umstellung eines Landesbeschäftigten zulassen
    if (istLandDienstherr(alt.dienstherr) && !istLandDienstherr(dienstherr)) {
      throw new Fachfehler(
        "Landesbeschäftigte können hier nicht auf einen anderen Dienstherrn umgestellt werden (SVWS-geführt).",
        403,
        "DIENSTHERR_LAND_GESPERRT",
      );
    }
    if (!istLandDienstherr(alt.dienstherr) && istLandDienstherr(dienstherr)) {
      throw new Fachfehler(
        "Dienstherr „Land“ (inkl. Land NRW) wird ausschließlich über den SVWS geführt und kann hier nicht gesetzt werden.",
        400,
        "DIENSTHERR_LAND_GESPERRT",
      );
    }

    conn.db
      .update(person)
      .set({ dienstherr, befristet_bis: params.befristet_bis, stand })
      .where(eq(person.person_id, params.person_id))
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "person",
        datensatz_id: params.person_id,
        aktion: "externer_vertrag_aktualisiert",
        alt_wert_json: JSON.stringify({ dienstherr: alt.dienstherr, befristet_bis: alt.befristet_bis }),
        neu_wert_json: JSON.stringify({ dienstherr, befristet_bis: params.befristet_bis }),
      })
      .run();

    return { ok: true };
  });
}

/** Legt einen manuellen „Im SVWS zu berichtigen“-Hinweis für die Sekretariatsliste an. */
export function erstelleSvwsBerichtigung(
  conn: FachwerkConnection,
  params: {
    plan_id: string | null;
    text_inhalt: string;
    bezug?: string | null;
    code?: string;
    benutzer_kennung: string;
  },
): { berichtigung_id: string } {
  const text = params.text_inhalt.trim();
  if (!text || text.length > 300) {
    throw new Fachfehler("Berichtigungshinweis muss zwischen 1 und 300 Zeichen lang sein.", 400);
  }
  const jetzt = new Date().toISOString();
  const id = newId("BER");
  const code = (params.code ?? "MANUELL_SVWS").trim().toUpperCase().slice(0, 40) || "MANUELL_SVWS";
  const schluessel = `MANUELL::${id}`;

  return withImmediateTransaction(conn.sqlite, () => {
    // P2-13 & P2-19: plan_id vorab prüfen (404/400 statt 500)
    if (params.plan_id !== null) {
      const pl = conn.db
        .select({ plan_id: planstand.plan_id, art: planstand.art })
        .from(planstand)
        .where(eq(planstand.plan_id, params.plan_id))
        .all()[0];
      if (!pl) throw new Fachfehler(`Planstand nicht gefunden: ${params.plan_id}`, 404);
      if (pl.art === "Variante") {
        throw new Fachfehler("Berichtigungshinweise können nicht an einer Variante angelegt werden.", 400);
      }
    }

    conn.db
      .insert(svws_berichtigung)
      .values({
        berichtigung_id: id,
        plan_id: params.plan_id,
        schluessel,
        code,
        text_inhalt: text,
        bezug: params.bezug?.trim() || null,
        quelle: "Manuell",
        status: "offen",
        erstellt_am: jetzt,
        erledigt_am: null,
        erledigt_von: null,
        notiz: null,
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "svws_berichtigung",
        datensatz_id: id,
        aktion: "svws_berichtigung_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ code, bezug: params.bezug?.trim() || null }),
      })
      .run();

    return { berichtigung_id: id };
  });
}

/** Hakt einen SVWS-Berichtigungshinweis (oder eine SVWS-Rückmeldung, P2-21) ab oder öffnet ihn wieder (P2-24). */
export function setzeSvwsBerichtigungStatus(
  conn: FachwerkConnection,
  params: {
    berichtigung_id: string;
    status: "offen" | "erledigt";
    notiz?: string | null;
    benutzer_kennung: string;
  },
): { ok: boolean } {
  const jetzt = new Date().toISOString();
  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db
      .select()
      .from(svws_berichtigung)
      .where(eq(svws_berichtigung.berichtigung_id, params.berichtigung_id))
      .all()[0];
    if (alt) {
      // P2-24: Keine Überschreibung von erledigt_am / erledigt_von bei unverändertem Status
      if (alt.status === params.status && params.notiz === undefined) {
        return { ok: true };
      }
      const nextNotiz = params.notiz !== undefined ? (params.notiz?.trim() || null) : alt.notiz;
      conn.db
        .update(svws_berichtigung)
        .set({
          status: params.status,
          erledigt_am:
            params.status === "erledigt"
              ? (alt.status === "erledigt" ? alt.erledigt_am : jetzt)
              : null,
          erledigt_von:
            params.status === "erledigt"
              ? (alt.status === "erledigt" ? alt.erledigt_von : params.benutzer_kennung)
              : null,
          notiz: nextNotiz,
        })
        .where(eq(svws_berichtigung.berichtigung_id, params.berichtigung_id))
        .run();

      // P2-34 / N-5: Wenn der Eintrag aus einer Portal-Rückmeldung stammt, deren `erledigt_am` synchron halten
      let rmId: string | null = null;
      if (alt.schluessel.startsWith("RUECKMELDUNG::")) {
        rmId = alt.schluessel.slice("RUECKMELDUNG::".length);
      } else if (alt.quelle === "Rueckmeldung" && alt.schluessel.startsWith("RM_")) {
        rmId = alt.schluessel.slice("RM_".length);
      }
      if (rmId) {
        conn.db
          .update(rueckmeldung)
          .set({ erledigt_am: params.status === "erledigt" ? jetzt : null })
          .where(eq(rueckmeldung.rueckmeldung_id, rmId))
          .run();
      }

      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: params.benutzer_kennung,
          tabelle: "svws_berichtigung",
          datensatz_id: params.berichtigung_id,
          aktion: params.status === "erledigt" ? "svws_berichtigung_erledigt" : "svws_berichtigung_wiedergeoeffnet",
          alt_wert_json: JSON.stringify({ status: alt.status }),
          neu_wert_json: JSON.stringify({ status: params.status }),
        })
        .run();

      return { ok: true };
    }

    // P2-21: Rückmeldungen im Status 'im_svws_berichtigen' ebenfalls abhakbar machen
    const rm = conn.db
      .select()
      .from(rueckmeldung)
      .where(eq(rueckmeldung.rueckmeldung_id, params.berichtigung_id))
      .all()[0];
    if (!rm || rm.status !== "im_svws_berichtigen") {
      throw new Fachfehler(`Berichtigungshinweis nicht gefunden: ${params.berichtigung_id}`, 404);
    }
    conn.db
      .update(rueckmeldung)
      .set({
        erledigt_am: params.status === "erledigt" ? (rm.erledigt_am ?? jetzt) : null,
      })
      .where(eq(rueckmeldung.rueckmeldung_id, rm.rueckmeldung_id))
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "rueckmeldung",
        datensatz_id: rm.rueckmeldung_id,
        aktion: params.status === "erledigt" ? "rueckmeldung_svws_erledigt" : "rueckmeldung_svws_wiedergeoeffnet",
        alt_wert_json: JSON.stringify({ erledigt_am: rm.erledigt_am }),
        neu_wert_json: JSON.stringify({ erledigt_am: params.status === "erledigt" ? jetzt : null }),
      })
      .run();
    return { ok: true };
  });
}
