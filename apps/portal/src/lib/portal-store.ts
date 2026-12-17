import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type { JWK } from "jose";
import {
  entpackeHinPaket,
  erzeugePortalSchluesselSet,
  extrahiereOeffentlichenJwk,
  hashKopplungscode,
  PortalWunschDatenSchema,
  pruefeOeffentlicheSchluessel,
  RueckmeldungBezugTypSchema,
  verpackeRueckPaket,
  type PortalHinPaketV1,
  type PortalKataloge,
  type PortalOidcKopplung,
  type PortalPersonAusschnitt,
  type PortalQualifikationMutation,
  type PortalRueckmeldungNeu,
  type PortalRueckPaketV1,
  type PortalUmschlagV1,
  type PortalVereinbarungBestaetigung,
  type PortalWunschMutation,
} from "@fachwerk/portal-paket";
import { withPortalTransaction } from "./db";

export class PortalFehler extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface PortalConfigRow {
  id: number;
  portal_sign_jwk_json: string;
  portal_enc_jwk_json: string;
  kern_sign_pub_jwk_json: string | null;
  kern_enc_pub_jwk_json: string | null;
  schulnummer: string;
  schulname: string;
  uebungsdaten_aktiv: number;
  selbstauskunft_aktiv: number;
  stand: string | null;
  planstand_json: string | null;
  kataloge_json: string | null;
  letzte_hin_nr: number;
  letzte_rueck_nr: number;
  quittierte_ruecklauf_nr: number;
  aktualisiert_am: string;
}

function tryParseEnvJwk(envName: string): JWK | null {
  const raw = process.env[envName]?.trim();
  if (!raw) return null;
  try {
    return extrahiereOeffentlichenJwk(JSON.parse(raw) as JWK);
  } catch {
    return null;
  }
}

export async function ladeOderInitialisierePortalConfig(db: Database.Database): Promise<PortalConfigRow> {
  const row = db.prepare(`SELECT * FROM portal_config WHERE id = 1`).get() as PortalConfigRow | undefined;
  if (row) {
    // Falls Kern-Public-Keys über Env vorbelegt wurden und noch nicht gespeichert sind, übernehmen
    if (!row.kern_sign_pub_jwk_json || !row.kern_enc_pub_jwk_json) {
      const envSign = tryParseEnvJwk("FACHWERK_PORTAL_KERN_SIGN_PUB_JWK");
      const envEnc = tryParseEnvJwk("FACHWERK_PORTAL_KERN_ENC_PUB_JWK");
      if (envSign && envEnc) {
        await speichereKernPublicKeys(db, { sign_pub_jwk: envSign, enc_pub_jwk: envEnc });
        return db.prepare(`SELECT * FROM portal_config WHERE id = 1`).get() as PortalConfigRow;
      }
    }
    return row;
  }

  const keys = await erzeugePortalSchluesselSet("portal");
  const envSign = tryParseEnvJwk("FACHWERK_PORTAL_KERN_SIGN_PUB_JWK");
  const envEnc = tryParseEnvJwk("FACHWERK_PORTAL_KERN_ENC_PUB_JWK");
  const jetzt = new Date().toISOString();

  withPortalTransaction(db, () => {
    const again = db.prepare(`SELECT id FROM portal_config WHERE id = 1`).get();
    if (!again) {
      db.prepare(
        `INSERT INTO portal_config (
          id, portal_sign_jwk_json, portal_enc_jwk_json,
          kern_sign_pub_jwk_json, kern_enc_pub_jwk_json,
          aktualisiert_am
        ) VALUES (1, ?, ?, ?, ?, ?)`,
      ).run(
        JSON.stringify(keys.sign_priv_jwk),
        JSON.stringify(keys.enc_priv_jwk),
        envSign ? JSON.stringify(envSign) : null,
        envEnc ? JSON.stringify(envEnc) : null,
        jetzt,
      );
    }
  });

  return db.prepare(`SELECT * FROM portal_config WHERE id = 1`).get() as PortalConfigRow;
}

export async function holePortalPublicKeys(db: Database.Database): Promise<{
  sign_pub_jwk: JWK;
  enc_pub_jwk: JWK;
}> {
  const cfg = await ladeOderInitialisierePortalConfig(db);
  return {
    sign_pub_jwk: extrahiereOeffentlichenJwk(JSON.parse(cfg.portal_sign_jwk_json) as JWK),
    enc_pub_jwk: extrahiereOeffentlichenJwk(JSON.parse(cfg.portal_enc_jwk_json) as JWK),
  };
}

export async function speichereKernPublicKeys(
  db: Database.Database,
  keys: { sign_pub_jwk: JWK; enc_pub_jwk: JWK },
): Promise<{ ok: true }> {
  await ladeOderInitialisierePortalConfig(db);
  try {
    await pruefeOeffentlicheSchluessel(keys.sign_pub_jwk, keys.enc_pub_jwk);
  } catch (err) {
    throw new PortalFehler(
      `Ungültige öffentliche Kern-Schlüssel: ${err instanceof Error ? err.message : "Formatfehler"}`,
      400,
    );
  }
  const signPub = extrahiereOeffentlichenJwk(keys.sign_pub_jwk);
  const encPub = extrahiereOeffentlichenJwk(keys.enc_pub_jwk);
  withPortalTransaction(db, () => {
    db.prepare(
      `UPDATE portal_config
       SET kern_sign_pub_jwk_json = ?, kern_enc_pub_jwk_json = ?, aktualisiert_am = ?
       WHERE id = 1`,
    ).run(JSON.stringify(signPub), JSON.stringify(encPub), new Date().toISOString());
  });
  return { ok: true };
}

/**
 * Doppelt verriegelter Demo-Login-Check:
 * Nur aktiv, wenn SOWOHL die Umgebungsvariable FACHWERK_PORTAL_DEMO_LOGIN gesetzt ist
 * ALS AUCH das kryptografisch signierte Kern-Hin-Paket ausdrücklich `uebungsdaten_aktiv = true` trägt!
 */
export function istDemoLoginErlaubt(db: Database.Database): boolean {
  const envVal = (process.env.FACHWERK_PORTAL_DEMO_LOGIN ?? "").trim().toLowerCase();
  if (envVal !== "1" && envVal !== "true") return false;
  const row = db
    .prepare(`SELECT uebungsdaten_aktiv, letzte_hin_nr FROM portal_config WHERE id = 1`)
    .get() as { uebungsdaten_aktiv: number; letzte_hin_nr: number } | undefined;
  return Boolean(row && row.uebungsdaten_aktiv === 1 && row.letzte_hin_nr >= 1);
}

/** Verarbeitet ein eingehendes Hin-Paket (Kern → Portal) mit Signatur-, Replay- und Quittungsschutz. */
export async function verarbeiteHinPaket(
  db: Database.Database,
  rawUmschlag: unknown,
): Promise<{
  ok: true;
  paket_nr: number;
  personen_anzahl: number;
  quittiert_bereinigt: number;
  offene_mutationen: number;
  uebungsdaten_aktiv: boolean;
  selbstauskunft_aktiv: boolean;
}> {
  const cfg = await ladeOderInitialisierePortalConfig(db);
  if (!cfg.kern_sign_pub_jwk_json || !cfg.kern_enc_pub_jwk_json) {
    throw new PortalFehler(
      "Die öffentlichen Schlüssel des Kerns sind im Portal noch nicht hinterlegt.",
      400,
      "KERN_NICHT_GEKOPPELT",
    );
  }

  let paket: PortalHinPaketV1;
  try {
    const res = await entpackeHinPaket(rawUmschlag, {
      empfaengerEncPrivJwk: JSON.parse(cfg.portal_enc_jwk_json) as JWK,
      senderSignPubJwk: JSON.parse(cfg.kern_sign_pub_jwk_json) as JWK,
    });
    paket = res.paket;
  } catch (err) {
    throw new PortalFehler(
      err instanceof Error ? err.message : "Hin-Paket konnte nicht entschlüsselt oder verifiziert werden.",
      400,
      "HIN_PAKET_UNGUELTIG",
    );
  }

  return withPortalTransaction(db, () => {
    const live = db.prepare(`SELECT letzte_hin_nr FROM portal_config WHERE id = 1`).get() as {
      letzte_hin_nr: number;
    };
    if (paket.paket_nr <= live.letzte_hin_nr) {
      throw new PortalFehler(
        `Replay-Schutz: Hin-Paket Nr. ${paket.paket_nr} ist nicht neuer als der aktuelle Stand (Nr. ${live.letzte_hin_nr}).`,
        409,
        "PORTAL_HIN_REPLAY",
      );
    }

    // 1. Quittungs-Synchronisation: Nur vom Kern ausdrücklich quittierte Mutationen entfernen!
    // Noch nicht abgeholte Wünsche/Meldungen bleiben 100 % erhalten!
    const quittDel = db
      .prepare(
        `DELETE FROM portal_pending_mutation
         WHERE gesendet_in_nr IS NOT NULL AND gesendet_in_nr <= ?`,
      )
      .run(paket.quittierte_ruecklauf_nr);

    // 2. Falls echte Produktivdaten ankommen (uebungsdaten_aktiv = false), sofort alle Demo-Sessions entfernen!
    if (!paket.uebungsdaten_aktiv) {
      db.prepare(`DELETE FROM portal_session WHERE modus = 'demo'`).run();
    }

    // 3. Personen-Ausschnitte erneuern
    db.prepare(`DELETE FROM portal_person_snapshot`).run();
    const ins = db.prepare(
      `INSERT INTO portal_person_snapshot (
        person_id, kuerzel, name, vorname, oidc_sub, kopplungscode_hashes_json, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const p of paket.personen) {
      ins.run(
        p.person_id,
        p.kuerzel,
        p.name,
        p.vorname,
        p.oidc_sub,
        JSON.stringify(p.kopplungscode_hashes),
        JSON.stringify(p),
      );
    }

    // Noch ausstehende lokale OIDC-Kopplungen auch auf den frischen Snapshots aktiv halten
    const offeneOidc = db
      .prepare(`SELECT person_id, payload_json FROM portal_pending_mutation WHERE typ = 'oidc_kopplung' AND quittiert = 0`)
      .all() as Array<{ person_id: string; payload_json: string }>;
    const updOidc = db.prepare(`UPDATE portal_person_snapshot SET oidc_sub = ? WHERE person_id = ?`);
    for (const row of offeneOidc) {
      const k = JSON.parse(row.payload_json) as PortalOidcKopplung;
      updOidc.run(k.oidc_sub, row.person_id);
    }

    // 4. Konfiguration & Kataloge aktualisieren
    db.prepare(
      `UPDATE portal_config
       SET schulnummer = ?, schulname = ?, uebungsdaten_aktiv = ?, selbstauskunft_aktiv = ?,
           stand = ?, planstand_json = ?, kataloge_json = ?,
           letzte_hin_nr = ?, quittierte_ruecklauf_nr = ?, aktualisiert_am = ?
       WHERE id = 1`,
    ).run(
      paket.schulnummer,
      paket.schulname,
      paket.uebungsdaten_aktiv ? 1 : 0,
      paket.selbstauskunft_aktiv ? 1 : 0,
      paket.stand,
      JSON.stringify(paket.planstand),
      JSON.stringify(paket.kataloge),
      paket.paket_nr,
      paket.quittierte_ruecklauf_nr,
      new Date().toISOString(),
    );

    const restRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM portal_pending_mutation WHERE quittiert = 0`)
      .get() as { cnt: number };

    return {
      ok: true as const,
      paket_nr: paket.paket_nr,
      personen_anzahl: paket.personen.length,
      quittiert_bereinigt: quittDel.changes,
      offene_mutationen: restRow.cnt,
      uebungsdaten_aktiv: paket.uebungsdaten_aktiv,
      selbstauskunft_aktiv: paket.selbstauskunft_aktiv,
    };
  });
}

/** Erzeugt ein signiertes & verschlüsseltes Rück-Paket (Portal → Kern) mit allen unquittierten Änderungen. */
export async function erzeugeRueckPaket(db: Database.Database): Promise<
  | { leer: true; offene_mutationen: 0 }
  | { leer: false; paket_nr: number; offene_mutationen: number; umschlag: PortalUmschlagV1 }
> {
  const cfg = await ladeOderInitialisierePortalConfig(db);
  if (!cfg.kern_sign_pub_jwk_json || !cfg.kern_enc_pub_jwk_json || cfg.letzte_hin_nr < 1) {
    throw new PortalFehler("Portal wurde noch nicht mit einem Hin-Paket aus dem Kern initialisiert.", 409);
  }

  const jetzt = new Date().toISOString();
  const prep = withPortalTransaction(db, () => {
    const rows = db
      .prepare(
        `SELECT mutation_id, person_id, typ, payload_json, erstellt_am
         FROM portal_pending_mutation
         WHERE quittiert = 0
         ORDER BY erstellt_am ASC, rowid ASC`,
      )
      .all() as Array<{
      mutation_id: string;
      person_id: string;
      typ: string;
      payload_json: string;
      erstellt_am: string;
    }>;

    if (rows.length === 0) {
      return null;
    }

    const cur = db
      .prepare(`SELECT letzte_rueck_nr, letzte_hin_nr, schulnummer FROM portal_config WHERE id = 1`)
      .get() as { letzte_rueck_nr: number; letzte_hin_nr: number; schulnummer: string };
    const nextNr = cur.letzte_rueck_nr + 1;

    db.prepare(`UPDATE portal_config SET letzte_rueck_nr = ?, aktualisiert_am = ? WHERE id = 1`).run(nextNr, jetzt);
    const mark = db.prepare(`UPDATE portal_pending_mutation SET gesendet_in_nr = ? WHERE mutation_id = ?`);
    for (const r of rows) {
      mark.run(nextNr, r.mutation_id);
    }

    return { rows, nextNr, hinNr: cur.letzte_hin_nr, schulnummer: cur.schulnummer };
  });

  if (!prep) {
    return { leer: true, offene_mutationen: 0 };
  }

  const wunschMutationen: PortalWunschMutation[] = [];
  const qualMutationen: PortalQualifikationMutation[] = [];
  const rueckmeldungen: PortalRueckmeldungNeu[] = [];
  const vereinbarungBestaetigungen: PortalVereinbarungBestaetigung[] = [];
  const oidcKopplungen: PortalOidcKopplung[] = [];

  for (const r of prep.rows) {
    const p = JSON.parse(r.payload_json) as unknown;
    if (r.typ === "wunsch_setzen" || r.typ === "wunsch_loeschen") {
      wunschMutationen.push(p as PortalWunschMutation);
    } else if (r.typ === "qual_setzen" || r.typ === "qual_loeschen") {
      qualMutationen.push(p as PortalQualifikationMutation);
    } else if (r.typ === "rueckmeldung") {
      rueckmeldungen.push(p as PortalRueckmeldungNeu);
    } else if (r.typ === "vereinbarung_bestaetigen") {
      vereinbarungBestaetigungen.push(p as PortalVereinbarungBestaetigung);
    } else if (r.typ === "oidc_kopplung") {
      oidcKopplungen.push(p as PortalOidcKopplung);
    }
  }

  const payload: PortalRueckPaketV1 = {
    schema_version: "1.0",
    richtung: "rueck",
    paket_nr: prep.nextNr,
    quittierte_hin_nr: prep.hinNr,
    erstellt_am: jetzt,
    schulnummer: prep.schulnummer,
    wunsch_mutationen: wunschMutationen,
    qualifikation_mutationen: qualMutationen,
    rueckmeldungen,
    vereinbarung_bestaetigungen: vereinbarungBestaetigungen,
    oidc_kopplungen: oidcKopplungen,
  };

  const umschlag = await verpackeRueckPaket(payload, {
    senderSignPrivJwk: JSON.parse(cfg.portal_sign_jwk_json) as JWK,
    empfaengerEncPubJwk: JSON.parse(cfg.kern_enc_pub_jwk_json) as JWK,
  });

  return {
    leer: false,
    paket_nr: prep.nextNr,
    offene_mutationen: prep.rows.length,
    umschlag,
  };
}

// ---------------------------------------------------------------------------
// Lehrkraft-Sicht & Mutationen (streng auf eigene person_id begrenzt!)
// ---------------------------------------------------------------------------

export interface MeinPersonenblattAnsicht {
  schulname: string;
  stand: string;
  uebungsdaten_aktiv: boolean;
  selbstauskunft_aktiv: boolean;
  planstand: PortalHinPaketV1["planstand"];
  kataloge: PortalKataloge;
  offene_aenderungen_anzahl: number;
  person: PortalPersonAusschnitt;
}

/** Lädt ausschließlich das Personenblatt der angemeldeten `personId` inkl. lokaler noch nicht übertragener Änderungen. */
export function ladeMeinPersonenblatt(
  db: Database.Database,
  personId: string,
): MeinPersonenblattAnsicht | null {
  const cfg = db.prepare(`SELECT * FROM portal_config WHERE id = 1`).get() as PortalConfigRow | undefined;
  if (!cfg || !cfg.stand || !cfg.planstand_json || !cfg.kataloge_json) return null;

  const snapRow = db
    .prepare(`SELECT snapshot_json FROM portal_person_snapshot WHERE person_id = ?`)
    .get(personId) as { snapshot_json: string } | undefined;
  if (!snapRow) return null;

  const kataloge = JSON.parse(cfg.kataloge_json) as PortalKataloge;
  const person = JSON.parse(snapRow.snapshot_json) as PortalPersonAusschnitt;
  const fachById = new Map(kataloge.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(kataloge.aufgaben.map((a) => [a.aufgabe_id, a]));
  const qualById = new Map(kataloge.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const lgById = new Map(kataloge.lerngruppen.map((l) => [l.lerngruppe_id, l]));

  const pending = db
    .prepare(
      `SELECT mutation_id, typ, payload_json, erstellt_am
       FROM portal_pending_mutation
       WHERE person_id = ? AND quittiert = 0
       ORDER BY erstellt_am ASC, rowid ASC`,
    )
    .all(personId) as Array<{ mutation_id: string; typ: string; payload_json: string; erstellt_am: string }>;

  // Lokale noch nicht quittierte Mutationen auf den eigenen Ausschnitt anwenden
  const wunschMap = new Map(person.wuensche.map((w) => [w.wunsch_id, w]));
  const qualMap = new Map(person.qualifikationen.map((q) => [q.id, q]));
  const rmList = [...person.rueckmeldungen];
  const verMap = new Map(person.vereinbarungen.map((v) => [v.vereinbarung_id, { ...v }]));

  for (const m of pending) {
    const p = JSON.parse(m.payload_json) as unknown;
    if (m.typ === "wunsch_setzen") {
      const wm = p as Extract<PortalWunschMutation, { aktion: "setzen" }>;
      const d = wm.daten;
      let zielLabel = "Wunsch";
      if (d.fach_id) {
        const f = fachById.get(d.fach_id);
        zielLabel = f ? `Fach ${f.bezeichnung} (${f.kuerzel})` : d.fach_id;
      } else if (d.aufgabe_id) {
        zielLabel = aufgabeById.get(d.aufgabe_id)?.bezeichnung ?? d.aufgabe_id;
      } else if (d.lerngruppe_id) {
        const lg = lgById.get(d.lerngruppe_id);
        zielLabel = lg ? `Lerngruppe ${lg.bezeichnung}` : d.lerngruppe_id;
      } else if (d.qualifikation_id) {
        zielLabel = qualById.get(d.qualifikation_id)?.bezeichnung ?? d.qualifikation_id;
      }
      wunschMap.set(wm.wunsch_id, {
        wunsch_id: wm.wunsch_id,
        fach_id: d.fach_id,
        aufgabe_id: d.aufgabe_id,
        lerngruppe_id: d.lerngruppe_id,
        qualifikation_id: d.qualifikation_id,
        ziel_label: zielLabel,
        richtung: d.richtung,
        stufe: d.stufe ?? null,
        jahrgang: d.jahrgang ?? null,
        stunden_von_ch: d.stunden_von_ch ?? null,
        stunden_bis_ch: d.stunden_bis_ch ?? null,
        ab_halbjahr: d.ab_halbjahr ?? null,
        text_inhalt: d.text_inhalt ?? null,
        erfasst_am: d.erfasst_am,
        verfaellt_am: d.verfaellt_am,
        sichtbar_fuer: d.sichtbar_fuer,
      });
    } else if (m.typ === "wunsch_loeschen") {
      const wm = p as Extract<PortalWunschMutation, { aktion: "loeschen" }>;
      wunschMap.delete(wm.wunsch_id);
    } else if (m.typ === "qual_setzen") {
      const qm = p as Extract<PortalQualifikationMutation, { aktion: "setzen" }>;
      const q = qualById.get(qm.daten.qualifikation_id);
      const f = q?.fach_id ? fachById.get(q.fach_id) : undefined;
      qualMap.set(qm.id, {
        id: qm.id,
        qualifikation_id: qm.daten.qualifikation_id,
        bezeichnung: q?.bezeichnung ?? qm.daten.qualifikation_id,
        art: q?.art ?? "Fortbildung",
        fach_kuerzel: f?.kuerzel ?? null,
        stufe: q?.stufe ?? null,
        nachweis: "Selbstauskunft",
        erfasst_quelle: "Selbstauskunft",
        erworben_am: qm.daten.erworben_am ?? null,
        gueltig_bis: qm.daten.gueltig_bis ?? null,
      });
    } else if (m.typ === "qual_loeschen") {
      const qm = p as Extract<PortalQualifikationMutation, { aktion: "loeschen" }>;
      qualMap.delete(qm.id);
    } else if (m.typ === "rueckmeldung") {
      const rm = p as PortalRueckmeldungNeu;
      if (!rmList.some((x) => x.rueckmeldung_id === rm.rueckmeldung_id)) {
        rmList.unshift({
          rueckmeldung_id: rm.rueckmeldung_id,
          bezug_typ: rm.bezug_typ,
          bezug_id: rm.bezug_id,
          text_inhalt: rm.text_inhalt,
          status: "offen",
          antwort_text: null,
          erstellt_am: rm.erstellt_am,
          erledigt_am: null,
        });
      }
    } else if (m.typ === "vereinbarung_bestaetigen") {
      const vb = p as PortalVereinbarungBestaetigung;
      const v = verMap.get(vb.vereinbarung_id);
      if (v && v.inhalt_hash === vb.inhalt_hash) {
        v.lk_bestaetigt_am = vb.bestaetigt_am;
        v.von_beiden_bestaetigt = Boolean(v.sl_bestaetigt_am);
      }
    }
  }

  return {
    schulname: cfg.schulname,
    stand: cfg.stand,
    uebungsdaten_aktiv: cfg.uebungsdaten_aktiv === 1,
    selbstauskunft_aktiv: cfg.selbstauskunft_aktiv === 1,
    planstand: JSON.parse(cfg.planstand_json) as PortalHinPaketV1["planstand"],
    kataloge,
    offene_aenderungen_anzahl: pending.length,
    person: {
      ...person,
      wuensche: cfg.selbstauskunft_aktiv === 1 ? [...wunschMap.values()] : [],
      qualifikationen: [...qualMap.values()],
      rueckmeldungen: rmList,
      vereinbarungen: [...verMap.values()],
    },
  };
}

function assertSelbstauskunftImPortal(db: Database.Database): void {
  const row = db.prepare(`SELECT selbstauskunft_aktiv FROM portal_config WHERE id = 1`).get() as
    | { selbstauskunft_aktiv: number }
    | undefined;
  if (!row || row.selbstauskunft_aktiv !== 1) {
    throw new PortalFehler(
      "Die freiwillige Selbstauskunft (Schutzklasse 2) ist von der Schule aktuell nicht freigeschaltet.",
      403,
      "SELBSTAUSKUNFT_DEAKTIVIERT",
    );
  }
}

export function speichereWunschImPortal(
  db: Database.Database,
  personId: string,
  rawDaten: unknown,
  wunschId?: string,
): { wunsch_id: string } {
  assertSelbstauskunftImPortal(db);
  const parsed = PortalWunschDatenSchema.safeParse(rawDaten);
  if (!parsed.success) {
    throw new PortalFehler(parsed.error.issues[0]?.message ?? "Ungültige Wunsch-Angaben.", 400);
  }

  const wid = wunschId?.trim() || `W_${crypto.randomBytes(8).toString("hex")}`;
  const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
  const jetzt = new Date().toISOString();

  const mut: PortalWunschMutation = {
    mutation_id: mid,
    person_id: personId,
    aktion: "setzen",
    wunsch_id: wid,
    zeitpunkt: jetzt,
    daten: parsed.data,
  };

  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'wunsch_setzen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });

  return { wunsch_id: wid };
}

export function loescheWunschImPortal(
  db: Database.Database,
  personId: string,
  wunschId: string,
): { ok: true } {
  assertSelbstauskunftImPortal(db);
  const blatt = ladeMeinPersonenblatt(db, personId);
  if (!blatt?.person.wuensche.some((w) => w.wunsch_id === wunschId)) {
    throw new PortalFehler("Eigener Wunsch nicht gefunden.", 404);
  }
  const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
  const jetzt = new Date().toISOString();
  const mut: PortalWunschMutation = {
    mutation_id: mid,
    person_id: personId,
    aktion: "loeschen",
    wunsch_id: wunschId,
    zeitpunkt: jetzt,
  };
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'wunsch_loeschen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });
  return { ok: true };
}

export function speichereSelbstQualImPortal(
  db: Database.Database,
  personId: string,
  daten: { qualifikation_id: string; erworben_am?: string | null; gueltig_bis?: string | null },
): { id: string } {
  assertSelbstauskunftImPortal(db);
  const blatt = ladeMeinPersonenblatt(db, personId);
  if (!blatt?.kataloge.qualifikationen.some((q) => q.qualifikation_id === daten.qualifikation_id)) {
    throw new PortalFehler("Qualifikation nicht im Katalog gefunden.", 400);
  }
  const id = `PQ_SA_${crypto.randomBytes(8).toString("hex")}`;
  const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
  const jetzt = new Date().toISOString();
  const mut: PortalQualifikationMutation = {
    mutation_id: mid,
    person_id: personId,
    aktion: "setzen",
    id,
    zeitpunkt: jetzt,
    daten: {
      qualifikation_id: daten.qualifikation_id,
      erworben_am: daten.erworben_am ?? null,
      gueltig_bis: daten.gueltig_bis ?? null,
    },
  };
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'qual_setzen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });
  return { id };
}

export function loescheSelbstQualImPortal(
  db: Database.Database,
  personId: string,
  id: string,
): { ok: true } {
  assertSelbstauskunftImPortal(db);
  const blatt = ladeMeinPersonenblatt(db, personId);
  const target = blatt?.person.qualifikationen.find((q) => q.id === id);
  if (!target) {
    throw new PortalFehler("Eintrag nicht gefunden.", 404);
  }
  if (target.erfasst_quelle !== "Selbstauskunft") {
    throw new PortalFehler("Formale Qualifikationen (SVWS/Schule) können hier nicht gelöscht werden.", 403);
  }
  const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
  const jetzt = new Date().toISOString();
  const mut: PortalQualifikationMutation = {
    mutation_id: mid,
    person_id: personId,
    aktion: "loeschen",
    id,
    zeitpunkt: jetzt,
  };
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'qual_loeschen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });
  return { ok: true };
}

export function meldeUnstimmigkeitImPortal(
  db: Database.Database,
  personId: string,
  daten: { bezug_typ: string; bezug_id: string; text_inhalt: string },
): { rueckmeldung_id: string } {
  const typParsed = RueckmeldungBezugTypSchema.safeParse(daten.bezug_typ);
  if (!typParsed.success) {
    throw new PortalFehler("Ungültiger Bezugstyp.", 400);
  }
  const text = daten.text_inhalt.trim();
  if (text.length < 3 || text.length > 800) {
    throw new PortalFehler("Bitte eine kurze sachliche Beschreibung (3 bis 800 Zeichen) eintragen.", 400);
  }
  const bezugId = daten.bezug_id.trim().slice(0, 120) || typParsed.data;
  const rid = `RM_${crypto.randomBytes(8).toString("hex")}`;
  const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
  const jetzt = new Date().toISOString();
  const rm: PortalRueckmeldungNeu = {
    rueckmeldung_id: rid,
    person_id: personId,
    bezug_typ: typParsed.data,
    bezug_id: bezugId,
    text_inhalt: text,
    erstellt_am: jetzt,
  };
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'rueckmeldung', ?, ?)`,
    ).run(mid, personId, JSON.stringify(rm), jetzt);
  });
  return { rueckmeldung_id: rid };
}

export function bestaetigeVereinbarungImPortal(
  db: Database.Database,
  personId: string,
  vereinbarungId: string,
): { ok: true } {
  const blatt = ladeMeinPersonenblatt(db, personId);
  const v = blatt?.person.vereinbarungen.find((x) => x.vereinbarung_id === vereinbarungId);
  if (!v) {
    throw new PortalFehler("Eigene Vereinbarung nicht gefunden.", 404);
  }
  const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
  const jetzt = new Date().toISOString();
  const vb: PortalVereinbarungBestaetigung = {
    mutation_id: mid,
    person_id: personId,
    vereinbarung_id: v.vereinbarung_id,
    inhalt_hash: v.inhalt_hash,
    bestaetigt_am: jetzt,
  };
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'vereinbarung_bestaetigen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(vb), jetzt);
  });
  return { ok: true };
}

/** Löst einen offline erzeugten Einmal-Kopplungscode für einen authentisierten OIDC-Benutzer ein. */
export function loeseKopplungscodeEin(
  db: Database.Database,
  params: { oidc_sub: string; provider_id: string; raw_code: string },
): { person_id: string; kuerzel: string; name: string } {
  const codeHash = hashKopplungscode(params.raw_code);
  const jetzt = new Date().toISOString();

  return withPortalTransaction(db, () => {
    const existingBind = db
      .prepare(`SELECT person_id FROM portal_person_snapshot WHERE oidc_sub = ?`)
      .get(params.oidc_sub) as { person_id: string } | undefined;
    if (existingBind) {
      throw new PortalFehler("Dieses OIDC-Konto ist bereits gekoppelt.", 409);
    }

    const rows = db
      .prepare(`SELECT person_id, kuerzel, name, kopplungscode_hashes_json FROM portal_person_snapshot`)
      .all() as Array<{ person_id: string; kuerzel: string; name: string; kopplungscode_hashes_json: string }>;

    const match = rows.find((r) => {
      const hashes = JSON.parse(r.kopplungscode_hashes_json) as string[];
      return hashes.includes(codeHash);
    });
    if (!match) {
      throw new PortalFehler(
        "Kopplungscode ungültig oder im aktuellen Portalstand noch nicht enthalten.",
        400,
        "KOPPLUNGSCODE_UNGUELTIG",
      );
    }

    const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
    const kopplung: PortalOidcKopplung = {
      mutation_id: mid,
      person_id: match.person_id,
      oidc_sub: params.oidc_sub,
      provider_id: params.provider_id,
      code_hash: codeHash,
      gekoppelt_am: jetzt,
    };

    const restHashes = (JSON.parse(match.kopplungscode_hashes_json) as string[]).filter((h) => h !== codeHash);
    db.prepare(
      `UPDATE portal_person_snapshot SET oidc_sub = ?, kopplungscode_hashes_json = ? WHERE person_id = ?`,
    ).run(params.oidc_sub, JSON.stringify(restHashes), match.person_id);

    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'oidc_kopplung', ?, ?)`,
    ).run(mid, match.person_id, JSON.stringify(kopplung), jetzt);

    return { person_id: match.person_id, kuerzel: match.kuerzel, name: match.name };
  });
}

/** Liste fiktiver Personen für den doppelt verriegelten Demo-Wähler (streng leer, wenn nicht erlaubt!). */
export function listeDemoPersonen(
  db: Database.Database,
): Array<{ person_id: string; kuerzel: string; name: string; vorname: string }> {
  if (!istDemoLoginErlaubt(db)) return [];
  return db
    .prepare(`SELECT person_id, kuerzel, name, vorname FROM portal_person_snapshot ORDER BY kuerzel ASC`)
    .all() as Array<{ person_id: string; kuerzel: string; name: string; vorname: string }>;
}
