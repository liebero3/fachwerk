import path from "node:path";
import {
  aufgabe,
  bedarf,
  besetzungsvorgang,
  createVerifiedBackup,
  einsatz,
  eingangsprognose,
  fach,
  fach_extern,
  fachrahmen,
  fachschaftsstatus,
  jahrgangsgeruest,
  kapazitaet,
  klasse_extern,
  lerngruppe,
  newId,
  person,
  person_extern,
  person_qualifikation,
  planstand,
  prognoseszenario,
  qualifikation,
  qualifikation_extern,
  schule_einstellung,
  schulprogrammziel,
  stundentafel,
  toCentihours,
  uebergangsannahme,
  variante_aenderung,
  vereinbarung,
  voraussetzung,
  withImmediateTransaction,
  wunsch,
  zuteilung,
  type FachwerkConnection,
  type FachwerkDb,
  type ImportPaketV1,
  type ImportWarnung,
} from "@fachwerk/schema";
import type { PlanAbzug } from "./types.ts";

export interface PrueflisteErgebnis {
  zur_kenntnis: ImportWarnung[];
  zu_entscheiden: ImportWarnung[];
  im_svws_berichtigen: ImportWarnung[];
  summenprobe: {
    ok: boolean;
    paket_unterricht_ch: number;
    berechnet_unterricht_ch: number;
    paket_anrechnung_ch: number;
    berechnet_anrechnung_ch: number;
    abweichungen: string[];
  };
  zusammenfassung: {
    halbjahr: string;
    schule: string;
    ist_erstimport: boolean;
    personen_neu: number;
    personen_bestehend: number;
    faecher: number;
    lerngruppen: number;
  };
}

/** Lädt den aktuellen SQLite-Bestand als reinen PlanAbzug für die Fachlogik. */
export function ladePlanAbzugAusDb(db: FachwerkDb): PlanAbzug {
  return {
    planstaende: db.select().from(planstand).all(),
    faecher: db.select().from(fach).all(),
    personen: db.select().from(person).all(),
    kapazitaeten: db.select().from(kapazitaet).all(),
    qualifikationen: db.select().from(qualifikation).all(),
    person_qualifikationen: db.select().from(person_qualifikation).all(),
    aufgaben: db.select().from(aufgabe).all(),
    voraussetzungen: db.select().from(voraussetzung).all(),
    bedarfe: db.select().from(bedarf).all(),
    stundentafeln: db.select().from(stundentafel).all(),
    jahrgangsgerueste: db.select().from(jahrgangsgeruest).all(),
    einsaetze: db.select().from(einsatz).all(),
    lerngruppen: db.select().from(lerngruppe).all(),
    zuteilungen: db.select().from(zuteilung).all(),
    wuensche: db.select().from(wunsch).all(),
    variante_aenderungen: db.select().from(variante_aenderung).all(),
  };
}

/** Erzeugt vor dem Schreiben die 3-Arten-Prüfliste und führt die Summenprobe vor der Übernahme aus. */
export function erstelleImportPruefliste(
  db: FachwerkDb,
  paket: ImportPaketV1,
): PrueflisteErgebnis {
  const bestehendePersonen = db.select().from(person).all();
  const bestehendeExtern = db.select().from(person_extern).all();
  const istErstimport = bestehendePersonen.length === 0;

  const bekannteSvwsIds = new Set(
    bestehendeExtern.filter((e) => e.quelle === "SVWS").map((e) => e.extern_id),
  );
  const bekannteKuerzel = new Set(bestehendePersonen.map((p) => p.kuerzel));

  let neu = 0;
  let bestehend = 0;
  const zurKenntnis: ImportWarnung[] = [];
  const zuEntscheiden: ImportWarnung[] = [];
  const imSvwsBerichtigen: ImportWarnung[] = [];

  for (const p of paket.personen) {
    if (bekannteSvwsIds.has(String(p.svws_id)) || bekannteKuerzel.has(p.kuerzel)) {
      bestehend += 1;
    } else {
      neu += 1;
      if (!istErstimport) {
        zurKenntnis.push({
          kategorie: "zur_kenntnis",
          code: "NEUE_PERSON",
          text: `Neue Person aus SVWS: ${p.kuerzel} (${p.name}, ${p.vorname})`,
          bezug: p.kuerzel,
        });
      }
    }
  }

  if (istErstimport) {
    zurKenntnis.push({
      kategorie: "zur_kenntnis",
      code: "ERSTIMPORT_ZUSAMMENFASSUNG",
      text: `Erstimport: ${paket.personen.length} Personen, ${paket.faecher.length} Fächer, ${paket.lerngruppen.length} Lerngruppen für ${paket.abschnitt.halbjahr}.`,
    });
  }

  for (const w of paket.warnungen) {
    if (w.kategorie === "zur_kenntnis") zurKenntnis.push(w);
    else if (w.kategorie === "zu_entscheiden") zuEntscheiden.push(w);
    else imSvwsBerichtigen.push(w);
  }

  // Summenprobe VOR Übernahme gegen die Detailtabellen im Paket
  let berechnetUnterricht = 0;
  const jeLehrerBer = new Map<string, number>();
  for (const lg of paket.lerngruppen) {
    for (const z of lg.zuteilungen) {
      berechnetUnterricht += z.deputat_stunden_ch;
      const k = String(z.svws_lehrer_id);
      jeLehrerBer.set(k, (jeLehrerBer.get(k) ?? 0) + z.deputat_stunden_ch);
    }
  }
  const berechnetAnrechnung = paket.anrechnungen
    .filter((a) => a.anrechnungsgrund_krz !== "945")
    .reduce((acc, a) => acc + a.stunden_ch, 0);

  const abweichungen: string[] = [];
  if (Math.abs(berechnetUnterricht - paket.summenprobe_quelle.unterricht_deputat_gesamt_ch) > 1) {
    abweichungen.push(
      `Gesamtunterricht weicht ab: berechnet ${berechnetUnterricht / 100} Std. vs. Quelle ${paket.summenprobe_quelle.unterricht_deputat_gesamt_ch / 100} Std.`,
    );
  }
  if (Math.abs(berechnetAnrechnung - paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch) > 1) {
    abweichungen.push(
      `Anrechnung weicht ab: berechnet ${berechnetAnrechnung / 100} Std. vs. Quelle ${paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch / 100} Std.`,
    );
  }
  for (const [lid, qVal] of Object.entries(paket.summenprobe_quelle.je_lehrer_unterricht_ch)) {
    const bVal = jeLehrerBer.get(lid) ?? 0;
    if (Math.abs(bVal - qVal) > 1) {
      abweichungen.push(`Lehrkraft SVWS-ID ${lid}: ${bVal / 100} Std. vs. Quelle ${qVal / 100} Std.`);
    }
  }

  return {
    zur_kenntnis: zurKenntnis,
    zu_entscheiden: zuEntscheiden,
    im_svws_berichtigen: imSvwsBerichtigen,
    summenprobe: {
      ok: abweichungen.length === 0,
      paket_unterricht_ch: paket.summenprobe_quelle.unterricht_deputat_gesamt_ch,
      berechnet_unterricht_ch: berechnetUnterricht,
      paket_anrechnung_ch: paket.summenprobe_quelle.anrechnung_gesamt_ohne_945_ch,
      berechnet_anrechnung_ch: berechnetAnrechnung,
      abweichungen,
    },
    zusammenfassung: {
      halbjahr: paket.abschnitt.halbjahr,
      schule: paket.schule.bezeichnung,
      ist_erstimport: istErstimport,
      personen_neu: neu,
      personen_bestehend: bestehend,
      faecher: paket.faecher.length,
      lerngruppen: paket.lerngruppen.length,
    },
  };
}

/** Übernimmt ein geprüftes fachwerk-import.v1.json atomar per BEGIN IMMEDIATE (inkl. Vorab-Backup). */
export function uebernehmeImportPaket(
  conn: FachwerkConnection,
  paket: ImportPaketV1,
  optionen?: { backupDir?: string; uebungsdaten?: boolean },
): { planId: string; backupPath: string | null; personen: number; lerngruppen: number; zuteilungen: number } {
  const stand = paket.erzeugt_am.slice(0, 10);
  const planId = paket.abschnitt.halbjahr;

  let backupPath: string | null = null;
  if (conn.dbPath !== ":memory:" && optionen?.backupDir) {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const target = path.join(optionen.backupDir, `vor-import-${ts}.sqlite`);
    const res = createVerifiedBackup(conn.sqlite, target);
    backupPath = res.backupPath;
  }

  let zuteilungCount = 0;

  withImmediateTransaction(conn.sqlite, () => {
    // 0. Schuleinstellungen aktualisieren (Datenschutz-Schalter bleiben standardmäßig aus!)
    conn.db
      .insert(schule_einstellung)
      .values({
        id: 1,
        schulnummer: paket.schule.schulnummer,
        schulname: paket.schule.bezeichnung,
        schulform: paket.schule.schulform,
        uebungsdaten_aktiv: optionen?.uebungsdaten ?? false,
        stand,
      })
      .onConflictDoUpdate({
        target: schule_einstellung.id,
        set: {
          schulnummer: paket.schule.schulnummer,
          schulname: paket.schule.bezeichnung,
          schulform: paket.schule.schulform,
          uebungsdaten_aktiv: optionen?.uebungsdaten ?? false,
          stand,
        },
      })
      .run();

    // 1. Planstand anlegen/aktualisieren
    conn.db
      .insert(planstand)
      .values({
        plan_id: planId,
        halbjahr: paket.abschnitt.halbjahr,
        gilt_ab: paket.abschnitt.gilt_ab,
        gilt_bis: paket.abschnitt.gilt_bis,
        art: "gültig",
        bezeichnung: `SVWS-Import ${paket.abschnitt.halbjahr}`,
        erfasst_quelle: "SVWS-Extraktor",
        stand,
      })
      .onConflictDoUpdate({
        target: planstand.plan_id,
        set: { gilt_ab: paket.abschnitt.gilt_ab, gilt_bis: paket.abschnitt.gilt_bis, stand },
      })
      .run();

    // 2. Fächer (n:1 über statistik_krz) + Unterrichtsaufgaben je Stufe
    const fachIdByStatKrz = new Map<string, string>();
    for (const f of paket.faecher) {
      const statKrz = (f.statistik_krz || f.fach_krz).trim();
      const fid = `F_${statKrz}`;
      if (!fachIdByStatKrz.has(statKrz)) {
        fachIdByStatKrz.set(statKrz, fid);
        conn.db
          .insert(fach)
          .values({
            fach_id: fid,
            kuerzel: statKrz,
            bezeichnung: f.bezeichnung,
            faechergruppe: f.faechergruppe,
            aktiv: f.sichtbar,
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoUpdate({
            target: fach.fach_id,
            set: { bezeichnung: f.bezeichnung, aktiv: f.sichtbar, stand },
          })
          .run();
      }
      conn.db
        .insert(fach_extern)
        .values({
          quelle: "SVWS",
          svws_fach_krz: f.fach_krz,
          fach_id: fid,
          statistik_krz: statKrz,
        })
        .onConflictDoNothing()
        .run();
    }

    // 3. Personen & person_extern
    const personIdBySvws = new Map<number, string>();
    const existingExtern = conn.db.select().from(person_extern).all();
    for (const e of existingExtern) {
      if (e.quelle === "SVWS") personIdBySvws.set(Number(e.extern_id), e.person_id);
    }

    for (const p of paket.personen) {
      const pid = personIdBySvws.get(p.svws_id) ?? `P_SVWS_${p.svws_id}`;
      personIdBySvws.set(p.svws_id, pid);
      const personalgruppe =
        p.person_typ === "SEKRETARIAT"
          ? "Sekretariat"
          : p.person_typ === "LEHRKRAFT"
            ? "Lehrkraft"
            : "Sonstiges";
      conn.db
        .insert(person)
        .values({
          person_id: pid,
          kuerzel: p.kuerzel,
          name: p.name,
          vorname: p.vorname,
          personalgruppe,
          dienstherr: p.person_typ === "LEHRKRAFT" ? "Land" : "Schulträger",
          status: p.status,
          amt: p.amt,
          eintritt_schule: p.eintritt_schule,
          abgang_voraussichtlich: p.abgang_vollzogen,
          abgang_art: p.abgang_grund,
          abgang_sicherheit: p.abgang_vollzogen ? "feststehend" : null,
          ist_platzhalter: false,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: person.person_id,
          set: { kuerzel: p.kuerzel, name: p.name, vorname: p.vorname, status: p.status, amt: p.amt, stand },
        })
        .run();

      conn.db
        .insert(person_extern)
        .values({
          person_id: pid,
          quelle: "SVWS",
          extern_id: String(p.svws_id),
          gu_id: p.gu_id,
        })
        .onConflictDoNothing()
        .run();
    }

    // 4. Kapazitäten
    for (const k of paket.kapazitaeten) {
      const pid = personIdBySvws.get(k.svws_lehrer_id);
      if (!pid) continue;
      conn.db
        .insert(kapazitaet)
        .values({
          person_id: pid,
          plan_id: planId,
          gilt_ab: paket.abschnitt.gilt_ab,
          gilt_bis: paket.abschnitt.gilt_bis,
          einheit: k.einheit,
          umfang_ch: k.umfang_ch,
          ermaessigung_ch: k.ermaessigung_ch,
          abwesenheit_ch: k.abwesenheit_ch,
          mehrleistung_ch: k.mehrleistung_ch,
          einsatzstatus: k.einsatzstatus,
          andere_schule_ch: 0,
          zeilenart: "importiert",
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: [kapazitaet.person_id, kapazitaet.plan_id, kapazitaet.gilt_ab],
          set: {
            umfang_ch: k.umfang_ch,
            ermaessigung_ch: k.ermaessigung_ch,
            abwesenheit_ch: k.abwesenheit_ch,
            mehrleistung_ch: k.mehrleistung_ch,
            einsatzstatus: k.einsatzstatus,
            stand,
          },
        })
        .run();
    }

    // 5. Qualifikationen & person_qualifikation
    for (const q of paket.qualifikationen) {
      const pid = personIdBySvws.get(q.svws_lehrer_id);
      if (!pid) continue;
      const fid = fachIdByStatKrz.get(q.fach_krz) ?? null;
      const stufeKey = q.stufe === "Sek I" ? "SEK1" : "SEK2";
      const artKey = q.art === "Lehrbefähigung" ? "LB" : q.art === "Unterrichtserlaubnis" ? "UE" : "UP";
      const qid = `Q_${artKey}_${q.fach_krz}_${stufeKey}`;
      conn.db
        .insert(qualifikation)
        .values({
          qualifikation_id: qid,
          bezeichnung: `${q.art} ${q.bezeichnung} ${q.stufe}`,
          art: q.art,
          fach_id: fid,
          stufe: q.stufe,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();
      conn.db
        .insert(qualifikation_extern)
        .values({ quelle: "SVWS", katalog_id: `${q.katalog_id}_${stufeKey}`, qualifikation_id: qid })
        .onConflictDoNothing()
        .run();
      conn.db
        .insert(person_qualifikation)
        .values({
          id: `PQ_${pid}_${qid}`,
          person_id: pid,
          qualifikation_id: qid,
          nachweis: q.art === "Lehrbefähigung" ? "Zeugnis" : "Zertifikat",
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();
    }

    // 6. Jahrgangsgerüst & klasse_extern
    for (const jg of paket.jahrgaenge) {
      conn.db
        .insert(jahrgangsgeruest)
        .values({
          plan_id: planId,
          jahrgang: jg.jahrgang,
          schuelerzahl: jg.schuelerzahl,
          zuege: jg.zuege,
          grundlage: "Ist",
          zeilenart: "importiert",
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: [jahrgangsgeruest.plan_id, jahrgangsgeruest.jahrgang],
          set: { schuelerzahl: jg.schuelerzahl, zuege: jg.zuege, stand },
        })
        .run();
      for (const kl of jg.klassen) {
        conn.db
          .insert(klasse_extern)
          .values({
            plan_id: planId,
            klassen_kuerzel: kl.klassen_kuerzel,
            jahrgang: jg.jahrgang,
            svws_klasse_id: kl.svws_klasse_id,
            vklasse_kuerzel: kl.vklasse_kuerzel,
          })
          .onConflictDoNothing()
          .run();
      }
    }

    // 7. Lerngruppen, Unterrichtsaufgaben, Zuteilungen & Bedarf
    const bedarfSumme = new Map<string, { std: number; cnt: number }>();
    for (const lg of paket.lerngruppen) {
      const statKrz = lg.fach_statistik_krz || lg.fach_krz;
      let fid = fachIdByStatKrz.get(statKrz);
      if (!fid) {
        fid = `F_${statKrz}`;
        fachIdByStatKrz.set(statKrz, fid);
        conn.db
          .insert(fach)
          .values({
            fach_id: fid,
            kuerzel: statKrz,
            bezeichnung: statKrz,
            faechergruppe: "",
            aktiv: true,
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
      const stufeKey = lg.stufe === "Sek I" ? "SEK1" : "SEK2";
      const aid = `A_U_${statKrz}_${stufeKey}`;
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: aid,
          bezeichnung: `Unterricht ${statKrz} ${lg.stufe}`,
          art: "Unterricht",
          fach_id: fid,
          stufe: lg.stufe,
          besetzung_durch: "Schulleitung",
          fuehrende_quelle: "SVWS",
          aktiv: true,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();

      const lgId = `LG_${planId}_${lg.svws_key}`;
      conn.db
        .insert(lerngruppe)
        .values({
          lerngruppe_id: lgId,
          plan_id: planId,
          aufgabe_id: aid,
          jahrgang: lg.jahrgang,
          bezeichnung: lg.bezeichnung,
          kursart: lg.kursart,
          wochenstunden_ch: lg.wochenstunden_ch,
          schuelerzahl: lg.schuelerzahl,
          gilt_in: lg.gilt_in,
          kooperation: lg.kooperation,
          schiene: lg.schiene,
          zeilenart: "importiert",
          svws_lerngruppe_id: lg.svws_key,
          svws_kurzbez: lg.svws_kurzbez,
          klassen_kuerzel: lg.klassen_kuerzel,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: lerngruppe.lerngruppe_id,
          set: { wochenstunden_ch: lg.wochenstunden_ch, schuelerzahl: lg.schuelerzahl, stand },
        })
        .run();

      if (lg.kooperation !== "Kurs an Partnerschule") {
        const cur = bedarfSumme.get(aid) ?? { std: 0, cnt: 0 };
        cur.std += lg.wochenstunden_ch;
        cur.cnt += 1;
        bedarfSumme.set(aid, cur);
      }

      for (const z of lg.zuteilungen) {
        const pid = personIdBySvws.get(z.svws_lehrer_id);
        if (!pid) continue;
        conn.db
          .insert(zuteilung)
          .values({
            lerngruppe_id: lgId,
            person_id: pid,
            ebene: "Entscheidung der Schulleitung",
            gilt_ab: paket.abschnitt.gilt_ab,
            gilt_bis: paket.abschnitt.gilt_bis,
            wochenstunden_ch: z.wochenstunden_ch,
            deputat_stunden_ch: z.deputat_stunden_ch,
            doppelbesetzung: z.doppelbesetzung,
            zeilenart: "importiert",
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoUpdate({
            target: [zuteilung.lerngruppe_id, zuteilung.person_id, zuteilung.ebene, zuteilung.gilt_ab],
            set: { wochenstunden_ch: z.wochenstunden_ch, deputat_stunden_ch: z.deputat_stunden_ch, stand },
          })
          .run();
        zuteilungCount += 1;
      }
    }

    for (const [aid, info] of bedarfSumme.entries()) {
      conn.db
        .insert(bedarf)
        .values({
          aufgabe_id: aid,
          plan_id: planId,
          soll_stunden_ch: info.std,
          herkunft: "Stundentafel",
          sicherheit: "feststehend",
          berechnung: `SVWS-Ist aus ${info.cnt} Lerngruppen`,
          zeilenart: "importiert",
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoUpdate({
          target: [bedarf.aufgabe_id, bedarf.plan_id],
          set: { soll_stunden_ch: info.std, berechnung: `SVWS-Ist aus ${info.cnt} Lerngruppen`, stand },
        })
        .run();
    }

    // 8. Klassenleitungen
    if (paket.klassenleitungen.length > 0) {
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: "A_GVP_KL",
          bezeichnung: "Klassenleitung (Sekundarstufe I)",
          art: "Klassenleitung",
          funktionsart: "dauerhaft übertragen",
          gvp_bereich: "1.3 Stufenkoordination",
          gvp_sortierung: 100,
          besetzung_durch: "Schulleitung",
          fuehrende_quelle: "SVWS",
          aktiv: true,
          erfasst_quelle: "SVWS-Extraktor",
          stand,
        })
        .onConflictDoNothing()
        .run();
      for (const kl of paket.klassenleitungen) {
        const pid = personIdBySvws.get(kl.svws_lehrer_id);
        if (!pid) continue;
        conn.db
          .insert(einsatz)
          .values({
            einsatz_id: newId("E"),
            person_id: pid,
            aufgabe_id: "A_GVP_KL",
            plan_id: planId,
            rolle: kl.rolle,
            detail: kl.klassen_kuerzel,
            zeilenart: "importiert",
            erfasst_quelle: "SVWS-Extraktor",
            stand,
          })
          .onConflictDoNothing()
          .run();
      }
    }
  });

  const fkErrors = conn.sqlite.pragma("foreign_key_check") as unknown[];
  if (fkErrors.length > 0) {
    throw new Error(`Fremdschlüsselfehler nach Import: ${JSON.stringify(fkErrors.slice(0, 5))}`);
  }

  return {
    planId,
    backupPath,
    personen: paket.personen.length,
    lerngruppen: paket.lerngruppen.length,
    zuteilungen: zuteilungCount,
  };
}

/** Importiert die komplette synthetische Musterschule (musterschule.json) in die SQLite-Datenbank. */
export function importiereMusterschuleJson(
  conn: FachwerkConnection,
  raw: Record<string, unknown>,
): { planstaende: number; personen: number; lerngruppen: number } {
  const data = raw as Record<string, Array<Record<string, unknown>>>;
  const meta = (raw.meta ?? {}) as Record<string, string>;
  const stand = meta.stand ?? "2026-10-15";

  withImmediateTransaction(conn.sqlite, () => {
    // Vorhandene Fachdaten zurücksetzen (Auth-Tabellen bleiben unberührt!)
    const clearOrder = [
      "variante_aenderung",
      "besetzungsvorgang",
      "zuteilung",
      "fachschaftsstatus",
      "fachrahmen",
      "wunsch",
      "vereinbarung",
      "einsatz",
      "lerngruppe",
      "jahrgangsgeruest",
      "stundentafel",
      "bedarf",
      "voraussetzung",
      "aufgabe",
      "schulprogrammziel",
      "person_qualifikation",
      "qualifikation_extern",
      "qualifikation",
      "kapazitaet",
      "person_extern",
      "person",
      "fach_extern",
      "fach",
      "uebergangsannahme",
      "eingangsprognose",
      "prognoseszenario",
      "klasse_extern",
      "planstand",
    ];
    for (const tbl of clearOrder) {
      conn.sqlite.exec(`DELETE FROM "${tbl}"`);
    }

    conn.db
      .insert(schule_einstellung)
      .values({
        id: 1,
        schulnummer: "999001",
        schulname: "Muster-Gymnasium Weststadt",
        schulform: "GY",
        uebungsdaten_aktiv: true,
        stand,
      })
      .onConflictDoUpdate({
        target: schule_einstellung.id,
        set: {
          schulnummer: "999001",
          schulname: "Muster-Gymnasium Weststadt",
          schulform: "GY",
          uebungsdaten_aktiv: true,
          stand,
        },
      })
      .run();

    // Planstände zuerst ohne Selbstbezüge, danach partner_plan_id/basis_plan_id setzen
    for (const p of data.planstand ?? []) {
      conn.db
        .insert(planstand)
        .values({
          plan_id: String(p.plan_id),
          halbjahr: String(p.halbjahr),
          gilt_ab: String(p.gilt_ab),
          gilt_bis: String(p.gilt_bis),
          art: String(p.art),
          basis_plan_id: null,
          partner_plan_id: null,
          bezeichnung: String(p.bezeichnung),
          anrechnungskontingent_ch: toCentihours(Number(p.anrechnungskontingent_std ?? 0)),
          leitungszeit_ch: toCentihours(Number(p.leitungszeit_std ?? 0)),
          stellen_soll_ch: toCentihours(Number(p.stellen_soll_std ?? 0)),
          svws_planungsabschnitt_id: (p.svws_planungsabschnitt_id as number | null) ?? null,
          erfasst_quelle: String(p.erfasst_quelle ?? "Musterschule"),
          stand: String(p.stand ?? stand),
        })
        .run();
    }
    const updPlan = conn.sqlite.prepare(
      `UPDATE planstand SET basis_plan_id = ?, partner_plan_id = ? WHERE plan_id = ?`,
    );
    for (const p of data.planstand ?? []) {
      if (p.basis_plan_id || p.partner_plan_id) {
        updPlan.run(p.basis_plan_id ?? null, p.partner_plan_id ?? null, p.plan_id);
      }
    }

    for (const s of data.prognoseszenario ?? []) {
      conn.db
        .insert(prognoseszenario)
        .values({
          szenario_id: String(s.szenario_id),
          bezeichnung: String(s.bezeichnung),
          beschreibung: (s.beschreibung as string | null) ?? null,
          ist_standard: Boolean(s.ist_standard),
          kurs_max_gk: Number(s.kurs_max_gk ?? 28),
          kurs_max_lk: Number(s.kurs_max_lk ?? 24),
          erfasst_quelle: String(s.erfasst_quelle ?? "Musterschule"),
          stand: String(s.stand ?? stand),
        })
        .run();
    }
    for (const ep of data.eingangsprognose ?? []) {
      conn.db
        .insert(eingangsprognose)
        .values({
          szenario_id: String(ep.szenario_id),
          schuljahr: String(ep.schuljahr),
          zuege: Number(ep.zuege),
          schuelerzahl: Number(ep.schuelerzahl),
          grundlage: String(ep.grundlage),
          erfasst_quelle: String(ep.erfasst_quelle ?? "Musterschule"),
          stand: String(ep.stand ?? stand),
        })
        .run();
    }
    for (const ua of data.uebergangsannahme ?? []) {
      conn.db
        .insert(uebergangsannahme)
        .values({
          szenario_id: String(ua.szenario_id),
          ziel_jahrgang: String(ua.ziel_jahrgang),
          verbleib_faktor: Number(ua.verbleib_faktor),
          zuzug_extern: Number(ua.zuzug_extern),
          grundlage: String(ua.grundlage),
          erfasst_quelle: String(ua.erfasst_quelle ?? "Musterschule"),
          stand: String(ua.stand ?? stand),
        })
        .run();
    }
    for (const f of data.fach ?? []) {
      conn.db
        .insert(fach)
        .values({
          fach_id: String(f.fach_id),
          kuerzel: String(f.kuerzel),
          bezeichnung: String(f.bezeichnung),
          faechergruppe: String(f.faechergruppe ?? ""),
          aktiv: Boolean(f.aktiv ?? true),
          erfasst_quelle: String(f.erfasst_quelle ?? "Musterschule"),
          stand: String(f.stand ?? stand),
        })
        .run();
    }
    for (const p of data.person ?? []) {
      conn.db
        .insert(person)
        .values({
          person_id: String(p.person_id),
          kuerzel: String(p.kuerzel),
          name: String(p.name),
          vorname: String(p.vorname ?? ""),
          geburtsdatum: (p.geburtsdatum as string | null) ?? null,
          personalgruppe: String(p.personalgruppe),
          dienstherr: String(p.dienstherr),
          lehramt: (p.lehramt as string | null) ?? null,
          status: (p.status as string | null) ?? null,
          amt: (p.amt as string | null) ?? null,
          eintritt_schule: (p.eintritt_schule as string | null) ?? null,
          befristet_bis: (p.befristet_bis as string | null) ?? null,
          abgang_voraussichtlich: (p.abgang_voraussichtlich as string | null) ?? null,
          abgang_art: (p.abgang_art as string | null) ?? null,
          abgang_sicherheit: (p.abgang_sicherheit as string | null) ?? null,
          ist_platzhalter: Boolean(p.ist_platzhalter ?? false),
          erfasst_quelle: String(p.erfasst_quelle ?? "Musterschule"),
          stand: String(p.stand ?? stand),
        })
        .run();
    }
    for (const k of data.kapazitaet ?? []) {
      conn.db
        .insert(kapazitaet)
        .values({
          person_id: String(k.person_id),
          plan_id: String(k.plan_id),
          gilt_ab: String(k.gilt_ab),
          gilt_bis: String(k.gilt_bis),
          einheit: String(k.einheit),
          umfang_ch: toCentihours(Number(k.umfang_std ?? 0)),
          ermaessigung_ch: toCentihours(Number(k.ermaessigung_std ?? 0)),
          abwesenheit_ch: toCentihours(Number(k.abwesenheit_std ?? 0)),
          mehrleistung_ch: toCentihours(Number(k.mehrleistung_std ?? 0)),
          einsatzstatus: String(k.einsatzstatus),
          andere_schule_ch: toCentihours(Number(k.andere_schule_std ?? 0)),
          zeilenart: String(k.zeilenart ?? "importiert"),
          erfasst_quelle: String(k.erfasst_quelle ?? "Musterschule"),
          stand: String(k.stand ?? stand),
        })
        .run();
    }
    for (const q of data.qualifikation ?? []) {
      conn.db
        .insert(qualifikation)
        .values({
          qualifikation_id: String(q.qualifikation_id),
          bezeichnung: String(q.bezeichnung),
          art: String(q.art),
          fach_id: (q.fach_id as string | null) ?? null,
          stufe: (q.stufe as string | null) ?? null,
          erfasst_quelle: String(q.erfasst_quelle ?? "Musterschule"),
          stand: String(q.stand ?? stand),
        })
        .run();
    }
    for (const pq of data.person_qualifikation ?? []) {
      conn.db
        .insert(person_qualifikation)
        .values({
          id: `PQ_${pq.person_id}_${pq.qualifikation_id}`,
          person_id: String(pq.person_id),
          qualifikation_id: String(pq.qualifikation_id),
          nachweis: String(pq.nachweis),
          erworben_am: (pq.erworben_am as string | null) ?? null,
          gueltig_bis: (pq.gueltig_bis as string | null) ?? null,
          erfasst_quelle: String(pq.erfasst_quelle ?? "Musterschule"),
          stand: String(pq.stand ?? stand),
        })
        .run();
    }
    for (const z of data.schulprogrammziel ?? []) {
      conn.db
        .insert(schulprogrammziel)
        .values({
          ziel_id: String(z.ziel_id),
          bezeichnung: String(z.bezeichnung),
          beschlossen_am: (z.beschlossen_am as string | null) ?? null,
          gueltig_bis: (z.gueltig_bis as string | null) ?? null,
          erfasst_quelle: String(z.erfasst_quelle ?? "Musterschule"),
          stand: String(z.stand ?? stand),
        })
        .run();
    }
    // Aufgaben zuerst ohne Selbstbezug, danach uebergeordnete_aufgabe_id
    for (const a of data.aufgabe ?? []) {
      conn.db
        .insert(aufgabe)
        .values({
          aufgabe_id: String(a.aufgabe_id),
          bezeichnung: String(a.bezeichnung),
          art: String(a.art),
          funktionsart: (a.funktionsart as string | null) ?? null,
          gvp_bereich: (a.gvp_bereich as string | null) ?? null,
          gvp_sortierung: (a.gvp_sortierung as number | null) ?? null,
          aufgabenbeschreibung: (a.aufgabenbeschreibung as string | null) ?? null,
          uebergeordnete_aufgabe_id: null,
          fach_id: (a.fach_id as string | null) ?? null,
          stufe: (a.stufe as string | null) ?? null,
          ziel_id: (a.ziel_id as string | null) ?? null,
          fundstelle: (a.fundstelle as string | null) ?? null,
          besetzung_durch: (a.besetzung_durch as string | null) ?? null,
          asd_anrechnungsgrund: (a.asd_anrechnungsgrund as string | null) ?? null,
          fuehrende_quelle: String(a.fuehrende_quelle ?? "Werkzeug"),
          svws_funktion_id: (a.svws_funktion_id as number | null) ?? null,
          aktiv: Boolean(a.aktiv ?? true),
          erfasst_quelle: String(a.erfasst_quelle ?? "Musterschule"),
          stand: String(a.stand ?? stand),
        })
        .run();
    }
    const updAufg = conn.sqlite.prepare(`UPDATE aufgabe SET uebergeordnete_aufgabe_id = ? WHERE aufgabe_id = ?`);
    for (const a of data.aufgabe ?? []) {
      if (a.uebergeordnete_aufgabe_id) updAufg.run(a.uebergeordnete_aufgabe_id, a.aufgabe_id);
    }

    for (const v of data.voraussetzung ?? []) {
      conn.db
        .insert(voraussetzung)
        .values({
          aufgabe_id: String(v.aufgabe_id),
          qualifikation_id: String(v.qualifikation_id),
          pflicht: Boolean(v.pflicht ?? true),
          erfasst_quelle: String(v.erfasst_quelle ?? "Musterschule"),
          stand: String(v.stand ?? stand),
        })
        .run();
    }
    for (const b of data.bedarf ?? []) {
      conn.db
        .insert(bedarf)
        .values({
          aufgabe_id: String(b.aufgabe_id),
          plan_id: String(b.plan_id),
          soll_stunden_ch: toCentihours(Number(b.soll_stunden ?? 0)),
          soll_personen: (b.soll_personen as number | null) ?? null,
          soll_vertretung: (b.soll_vertretung as number | null) ?? null,
          anrechnung_vorgesehen_ch: toCentihours(Number(b.anrechnung_vorgesehen ?? 0)),
          anrechnung_aus: (b.anrechnung_aus as string | null) ?? null,
          herkunft: String(b.herkunft ?? "Stundentafel"),
          sicherheit: String(b.sicherheit ?? "feststehend"),
          berechnung: (b.berechnung as string | null) ?? null,
          zeilenart: String(b.zeilenart ?? "importiert"),
          erfasst_quelle: String(b.erfasst_quelle ?? "Musterschule"),
          stand: String(b.stand ?? stand),
        })
        .run();
    }
    for (const st of data.stundentafel ?? []) {
      conn.db
        .insert(stundentafel)
        .values({
          aufgabe_id: String(st.aufgabe_id),
          jahrgang: String(st.jahrgang),
          gueltig_ab: String(st.gueltig_ab),
          wochenstunden_ch: toCentihours(Number(st.wochenstunden)),
          halbjahre: String(st.halbjahre ?? "beide"),
          erfasst_quelle: String(st.erfasst_quelle ?? "Musterschule"),
          stand: String(st.stand ?? stand),
        })
        .run();
    }
    for (const jg of data.jahrgangsgeruest ?? []) {
      conn.db
        .insert(jahrgangsgeruest)
        .values({
          plan_id: String(jg.plan_id),
          jahrgang: String(jg.jahrgang),
          schuelerzahl: Number(jg.schuelerzahl),
          zuege: (jg.zuege as number | null) ?? null,
          grundlage: String(jg.grundlage),
          zeilenart: String(jg.zeilenart ?? "importiert"),
          erfasst_quelle: String(jg.erfasst_quelle ?? "Musterschule"),
          stand: String(jg.stand ?? stand),
        })
        .run();
    }
    for (const e of data.einsatz ?? []) {
      conn.db
        .insert(einsatz)
        .values({
          einsatz_id: String(e.einsatz_id),
          person_id: String(e.person_id),
          aufgabe_id: String(e.aufgabe_id),
          plan_id: String(e.plan_id),
          unterrichtsstunden_ch: toCentihours(Number(e.unterrichtsstunden ?? 0)),
          doppelbesetzung_ch: toCentihours(Number(e.doppelbesetzung_std ?? 0)),
          anrechnungsstunden_ch: toCentihours(Number(e.anrechnungsstunden ?? 0)),
          anrechnung_aus: (e.anrechnung_aus as string | null) ?? null,
          rolle: String(e.rolle),
          detail: String(e.detail ?? ""),
          beginnt_am: (e.beginnt_am as string | null) ?? null,
          endet_am: (e.endet_am as string | null) ?? null,
          zeilenart: String(e.zeilenart ?? "geplant"),
          erfasst_quelle: String(e.erfasst_quelle ?? "Musterschule"),
          stand: String(e.stand ?? stand),
        })
        .run();
    }
    // Lerngruppen zuerst ohne vorgaenger_id, danach Selbstbezug setzen
    for (const g of data.lerngruppe ?? []) {
      conn.db
        .insert(lerngruppe)
        .values({
          lerngruppe_id: String(g.lerngruppe_id),
          plan_id: String(g.plan_id),
          aufgabe_id: String(g.aufgabe_id),
          jahrgang: String(g.jahrgang),
          bezeichnung: String(g.bezeichnung),
          kursart: String(g.kursart),
          wochenstunden_ch: toCentihours(Number(g.wochenstunden)),
          schuelerzahl: (g.schuelerzahl as number | null) ?? null,
          gilt_in: String(g.gilt_in ?? "beide"),
          kooperation: String(g.kooperation ?? "nein"),
          kooperationsschule: (g.kooperationsschule as string | null) ?? null,
          schiene: (g.schiene as string | null) ?? null,
          vorgaenger_id: null,
          zeilenart: String(g.zeilenart ?? "importiert"),
          svws_lerngruppe_id: (g.svws_lerngruppe_id as string | null) ?? null,
          erfasst_quelle: String(g.erfasst_quelle ?? "Musterschule"),
          stand: String(g.stand ?? stand),
        })
        .run();
    }
    const updLg = conn.sqlite.prepare(`UPDATE lerngruppe SET vorgaenger_id = ? WHERE lerngruppe_id = ?`);
    for (const g of data.lerngruppe ?? []) {
      if (g.vorgaenger_id) updLg.run(g.vorgaenger_id, g.lerngruppe_id);
    }

    for (const w of data.wunsch ?? []) {
      conn.db
        .insert(wunsch)
        .values({
          wunsch_id: String(w.wunsch_id),
          person_id: String(w.person_id),
          fach_id: (w.fach_id as string | null) ?? null,
          aufgabe_id: (w.aufgabe_id as string | null) ?? null,
          lerngruppe_id: (w.lerngruppe_id as string | null) ?? null,
          qualifikation_id: (w.qualifikation_id as string | null) ?? null,
          richtung: String(w.richtung),
          stufe: (w.stufe as string | null) ?? null,
          jahrgang: (w.jahrgang as string | null) ?? null,
          stunden_von_ch: w.stunden_von != null ? toCentihours(Number(w.stunden_von)) : null,
          stunden_bis_ch: w.stunden_bis != null ? toCentihours(Number(w.stunden_bis)) : null,
          ab_halbjahr: (w.ab_halbjahr as string | null) ?? null,
          text_inhalt: (w.text as string | null) ?? null,
          erfasst_am: String(w.erfasst_am),
          verfaellt_am: String(w.verfaellt_am),
          sichtbar_fuer: String(w.sichtbar_fuer),
          erfasst_quelle: String(w.erfasst_quelle ?? "Selbstauskunft"),
          stand: String(w.stand ?? stand),
        })
        .run();
    }
    for (const vb of data.vereinbarung ?? []) {
      conn.db
        .insert(vereinbarung)
        .values({
          vereinbarung_id: String(vb.vereinbarung_id),
          person_id: String(vb.person_id),
          aufgabe_id: String(vb.aufgabe_id),
          ziel: String(vb.ziel),
          unterstuetzung: String(vb.unterstuetzung),
          termin: (vb.termin as string | null) ?? null,
          status: String(vb.status),
          gespraech_am: String(vb.gespraech_am),
          von_beiden_bestaetigt: Boolean(vb.von_beiden_bestaetigt),
          ruecksprache_bis: (vb.ruecksprache_bis as string | null) ?? null,
          erfasst_quelle: String(vb.erfasst_quelle ?? "Gespräch"),
          stand: String(vb.stand ?? stand),
        })
        .run();
    }
    for (const fr of data.fachrahmen ?? []) {
      conn.db
        .insert(fachrahmen)
        .values({
          person_id: String(fr.person_id),
          plan_id: String(fr.plan_id),
          fach_id: String(fr.fach_id),
          stufe: String(fr.stufe ?? "alle"),
          stunden_soll_ch: toCentihours(Number(fr.stunden_soll)),
          toleranz_ch: toCentihours(Number(fr.toleranz_std ?? 1.0)),
          erfasst_quelle: String(fr.erfasst_quelle ?? "Schulleitung"),
          stand: String(fr.stand ?? stand),
        })
        .run();
    }
    for (const fs of data.fachschaftsstatus ?? []) {
      conn.db
        .insert(fachschaftsstatus)
        .values({
          plan_id: String(fs.plan_id),
          fach_id: String(fs.fach_id),
          status: String(fs.status),
          eingereicht_am: (fs.eingereicht_am as string | null) ?? null,
          quelle_formular: (fs.quelle_formular as string | null) ?? null,
          erfasst_quelle: String(fs.erfasst_quelle ?? "Schulleitung"),
          stand: String(fs.stand ?? stand),
        })
        .run();
    }
    for (const z of data.zuteilung ?? []) {
      conn.db
        .insert(zuteilung)
        .values({
          lerngruppe_id: String(z.lerngruppe_id),
          person_id: String(z.person_id),
          ebene: String(z.ebene),
          gilt_ab: String(z.gilt_ab),
          gilt_bis: String(z.gilt_bis),
          wochenstunden_ch: toCentihours(Number(z.wochenstunden)),
          deputat_stunden_ch: toCentihours(Number(z.deputat_stunden)),
          doppelbesetzung: Boolean(z.doppelbesetzung ?? false),
          zeilenart: String(z.zeilenart ?? "importiert"),
          erfasst_quelle: String(z.erfasst_quelle ?? "Musterschule"),
          stand: String(z.stand ?? stand),
        })
        .run();
    }
    for (const bv of data.besetzungsvorgang ?? []) {
      conn.db
        .insert(besetzungsvorgang)
        .values({
          vorgang_id: String(bv.vorgang_id),
          aufgabe_id: String(bv.aufgabe_id),
          plan_id: String(bv.plan_id),
          status: String(bv.status),
          ausschreibung_am: (bv.ausschreibung_am as string | null) ?? null,
          besetzt_ab: (bv.besetzt_ab as string | null) ?? null,
          uebergabe_bis: (bv.uebergabe_bis as string | null) ?? null,
          notiz: (bv.notiz as string | null) ?? null,
          erfasst_quelle: String(bv.erfasst_quelle ?? "Schulleitung"),
          stand: String(bv.stand ?? stand),
        })
        .run();
    }
    for (const va of data.variante_aenderung ?? []) {
      conn.db
        .insert(variante_aenderung)
        .values({
          aenderung_id: String(va.aenderung_id),
          variante_plan_id: String(va.variante_plan_id),
          ziel_tabelle: String(va.ziel_tabelle),
          ziel_id: String(va.ziel_id),
          aktion: String(va.aktion),
          payload_json: String(va.payload_json),
          erstellt_am: String(va.erstellt_am ?? stand),
          erfasst_quelle: String(va.erfasst_quelle ?? "Schulleitung"),
          stand: String(va.stand ?? stand),
        })
        .run();
    }
  });

  const fkErrors = conn.sqlite.pragma("foreign_key_check") as unknown[];
  if (fkErrors.length > 0) {
    throw new Error(`Fremdschlüsselfehler nach Musterschule-Import: ${JSON.stringify(fkErrors.slice(0, 5))}`);
  }

  return {
    planstaende: (data.planstand ?? []).length,
    personen: (data.person ?? []).length,
    lerngruppen: (data.lerngruppe ?? []).length,
  };
}
