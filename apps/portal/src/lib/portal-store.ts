import crypto from "node:crypto";
import type Database from "better-sqlite3";
import type { JWK } from "jose";
import {
  berechneJwkFingerabdruck,
  berechneKanalId,
  berechneKopplungscodeTag,
  entpackeHinPaket,
  erzeugePortalSchluesselSet,
  extrahiereKopplungscodeTag,
  extrahiereOeffentlichenJwk,
  formatiereFingerabdruckKurz,
  hashKopplungscodeAsync,
  isoDateSchema,
  istSelbstauskunftQualifikationArt,
  MAX_RUECK_OIDC_KOPPLUNGEN,
  MAX_RUECK_QUALIFIKATIONEN,
  MAX_RUECK_RUECKMELDUNGEN,
  MAX_RUECK_VEREINBARUNGEN,
  MAX_RUECK_WUENSCHE,
  PortalOidcKopplungSchema,
  PortalQualifikationMutationSchema,
  PortalRueckmeldungNeuSchema,
  PortalVereinbarungBestaetigungSchema,
  PortalWunschDatenSchema,
  PortalWunschMutationSchema,
  pruefeOeffentlicheSchluessel,
  RueckmeldungBezugTypSchema,
  vergleicheHashKonstantzeit,
  verpackeRueckPaket,
  WunschSichtbarkeitSchema,
  type PortalHinPaketV1,
  type PortalKataloge,
  type PortalKopplungscodeEintrag,
  type PortalOidcKopplung,
  type PortalPersonAusschnitt,
  type PortalQualifikationMutation,
  type PortalRueckmeldungNeu,
  type PortalRueckPaketV1,
  type PortalUmschlagV1,
  type PortalVereinbarungBestaetigung,
  type PortalWunschMutation,
  type WunschSichtbarkeit,
} from "@fachwerk/portal-paket";
import { withPortalTransaction } from "./db";

/** N-8: Einheitliches Tagesdatum in deutscher Schulzeitzone (Europe/Berlin) statt UTC. */
export function lokalesDatumDe(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(date);
}

/** Obergrenzen je Person für offene, noch nicht quittierte Mutationen (N-2). */
const MAX_OFFENE_RUECKMELDUNGEN_JE_PERSON = 20;
const MAX_OFFENE_WUENSCHE_JE_PERSON = 50;
const MAX_OFFENE_QUALS_JE_PERSON = 50;
const MAX_OFFENE_VEREINBARUNGEN_JE_PERSON = 50;

function pruefeOffeneMutationenLimit(
  db: Database.Database,
  personId: string,
  typ: string,
  maxAnzahl: number,
  bezeichnung: string,
): void {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM portal_pending_mutation
       WHERE person_id = ? AND typ = ? AND quittiert = 0 AND quarantaene = 0`,
    )
    .get(personId, typ) as { cnt: number };
  if (row.cnt >= maxAnzahl) {
    throw new PortalFehler(
      `Obergrenze von ${maxAnzahl} offenen ${bezeichnung} bis zum nächsten Abgleich mit dem Kern erreicht.`,
      429,
      "LIMIT_OFFENE_MUTATIONEN",
    );
  }
}

/** N-6: Gesamtzahl der in Quarantäne isolierten Mutationen (für /admin & Kern-Sync-Hinweis). */
export function holeQuarantaeneGesamtAnzahl(db: Database.Database): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS cnt FROM portal_pending_mutation WHERE quarantaene = 1`)
    .get() as { cnt: number };
  return row.cnt;
}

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
  kanal_id: string | null;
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
    const envSign = tryParseEnvJwk("FACHWERK_PORTAL_KERN_SIGN_PUB_JWK");
    const envEnc = tryParseEnvJwk("FACHWERK_PORTAL_KERN_ENC_PUB_JWK");
    if (envSign && envEnc) {
      const curSign = row.kern_sign_pub_jwk_json ? (JSON.parse(row.kern_sign_pub_jwk_json) as JWK) : null;
      const curEnc = row.kern_enc_pub_jwk_json ? (JSON.parse(row.kern_enc_pub_jwk_json) as JWK) : null;
      const changed =
        !curSign ||
        !curEnc ||
        berechneJwkFingerabdruck(curSign) !== berechneJwkFingerabdruck(envSign) ||
        berechneJwkFingerabdruck(curEnc) !== berechneJwkFingerabdruck(envEnc);
      if (changed) {
        // Env-Konfiguration darf Kern-Schlüssel beim Start rotieren (P1-6)
        await speichereKernPublicKeys(db, { sign_pub_jwk: envSign, enc_pub_jwk: envEnc }, { allowOverwrite: true });
        return db.prepare(`SELECT * FROM portal_config WHERE id = 1`).get() as PortalConfigRow;
      }
    }
    return row;
  }

  const keys = await erzeugePortalSchluesselSet("portal");
  const envSign = tryParseEnvJwk("FACHWERK_PORTAL_KERN_SIGN_PUB_JWK");
  const envEnc = tryParseEnvJwk("FACHWERK_PORTAL_KERN_ENC_PUB_JWK");
  let initialKanalId: string | null = null;
  if (envSign && envEnc) {
    await pruefeOeffentlicheSchluessel(envSign, envEnc);
    initialKanalId = berechneKanalId({
      kern_sign_pub_jwk: envSign,
      kern_enc_pub_jwk: envEnc,
      portal_sign_pub_jwk: keys.sign_pub_jwk,
      portal_enc_pub_jwk: keys.enc_pub_jwk,
    });
  }
  const jetzt = new Date().toISOString();

  withPortalTransaction(db, () => {
    const again = db.prepare(`SELECT id FROM portal_config WHERE id = 1`).get();
    if (!again) {
      db.prepare(
        `INSERT INTO portal_config (
          id, portal_sign_jwk_json, portal_enc_jwk_json,
          kern_sign_pub_jwk_json, kern_enc_pub_jwk_json, kanal_id,
          aktualisiert_am
        ) VALUES (1, ?, ?, ?, ?, ?, ?)`,
      ).run(
        JSON.stringify(keys.sign_priv_jwk),
        JSON.stringify(keys.enc_priv_jwk),
        envSign ? JSON.stringify(envSign) : null,
        envEnc ? JSON.stringify(envEnc) : null,
        initialKanalId,
        jetzt,
      );
    }
  });

  return db.prepare(`SELECT * FROM portal_config WHERE id = 1`).get() as PortalConfigRow;
}

export async function holePortalPublicKeys(db: Database.Database): Promise<{
  sign_pub_jwk: JWK;
  enc_pub_jwk: JWK;
  sign_fingerabdruck: string;
  enc_fingerabdruck: string;
  sign_fingerabdruck_kurz: string;
  enc_fingerabdruck_kurz: string;
}> {
  const cfg = await ladeOderInitialisierePortalConfig(db);
  const signPub = extrahiereOeffentlichenJwk(JSON.parse(cfg.portal_sign_jwk_json) as JWK);
  const encPub = extrahiereOeffentlichenJwk(JSON.parse(cfg.portal_enc_jwk_json) as JWK);
  const signFp = berechneJwkFingerabdruck(signPub);
  const encFp = berechneJwkFingerabdruck(encPub);
  return {
    sign_pub_jwk: signPub,
    enc_pub_jwk: encPub,
    sign_fingerabdruck: signFp,
    enc_fingerabdruck: encFp,
    sign_fingerabdruck_kurz: formatiereFingerabdruckKurz(signFp),
    enc_fingerabdruck_kurz: formatiereFingerabdruckKurz(encFp),
  };
}

/**
 * Speichert die öffentlichen Schlüssel des Kerns.
 * - P1-6: Über die API ist dies standardmäßig NUR zur Erstkopplung erlaubt (`allowOverwrite = false`).
 *   Sind bereits Kern-Schlüssel gesetzt, wird ein Überschreiben mit 409 abgewiesen (Schlüsselrotation nur über Env + Neustart).
 * - P1-3: Berechnet `kanal_id` und setzt Zähler bei Schlüsselwechsel zurück.
 */
export async function speichereKernPublicKeys(
  db: Database.Database,
  keys: { sign_pub_jwk: JWK; enc_pub_jwk: JWK },
  options?: { allowOverwrite?: boolean },
): Promise<{ ok: true; kanal_id: string }> {
  const cfg = await ladeOderInitialisierePortalConfig(db);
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
  const portalSignPub = extrahiereOeffentlichenJwk(JSON.parse(cfg.portal_sign_jwk_json) as JWK);
  const portalEncPub = extrahiereOeffentlichenJwk(JSON.parse(cfg.portal_enc_jwk_json) as JWK);
  const newKanalId = berechneKanalId({
    kern_sign_pub_jwk: signPub,
    kern_enc_pub_jwk: encPub,
    portal_sign_pub_jwk: portalSignPub,
    portal_enc_pub_jwk: portalEncPub,
  });

  return withPortalTransaction(db, () => {
    const live = db
      .prepare(`SELECT kern_sign_pub_jwk_json, kern_enc_pub_jwk_json, kanal_id FROM portal_config WHERE id = 1`)
      .get() as { kern_sign_pub_jwk_json: string | null; kern_enc_pub_jwk_json: string | null; kanal_id: string | null };

    if (live.kern_sign_pub_jwk_json && live.kern_enc_pub_jwk_json && !options?.allowOverwrite) {
      if (live.kanal_id === newKanalId) {
        return { ok: true as const, kanal_id: newKanalId };
      }
      throw new PortalFehler(
        "Die Kern-Schlüssel sind bereits gepinnt (Erstkopplung abgeschlossen). Ein Schlüsselwechsel ist über die API gesperrt und erfolgt ausschließlich per Umgebungsvariable und Neustart.",
        409,
        "KERN_SCHLUESSEL_BEREITS_GESETZT",
      );
    }

    const kanalGewechselt = Boolean(live.kanal_id && live.kanal_id !== newKanalId);
    db.prepare(
      `UPDATE portal_config
       SET kern_sign_pub_jwk_json = ?, kern_enc_pub_jwk_json = ?, kanal_id = ?,
           letzte_hin_nr = CASE WHEN ? = 1 THEN 0 ELSE letzte_hin_nr END,
           letzte_rueck_nr = CASE WHEN ? = 1 THEN 0 ELSE letzte_rueck_nr END,
           quittierte_ruecklauf_nr = CASE WHEN ? = 1 THEN 0 ELSE quittierte_ruecklauf_nr END,
           aktualisiert_am = ?
       WHERE id = 1`,
    ).run(
      JSON.stringify(signPub),
      JSON.stringify(encPub),
      newKanalId,
      kanalGewechselt ? 1 : 0,
      kanalGewechselt ? 1 : 0,
      kanalGewechselt ? 1 : 0,
      new Date().toISOString(),
    );
    return { ok: true as const, kanal_id: newKanalId };
  });
}

/**
 * Doppelt verriegelter Demo-Login-Check:
 * Nur aktiv, wenn SOWOHL FACHWERK_PORTAL_DEMO_LOGIN gesetzt ist ALS AUCH
 * das kryptografisch signierte Kern-Hin-Paket ausdrücklich `uebungsdaten_aktiv = true` trägt!
 */
export function istDemoLoginErlaubt(db: Database.Database): boolean {
  const envVal = (process.env.FACHWERK_PORTAL_DEMO_LOGIN ?? "").trim().toLowerCase();
  if (envVal !== "1" && envVal !== "true") return false;
  const row = db
    .prepare(`SELECT uebungsdaten_aktiv, letzte_hin_nr FROM portal_config WHERE id = 1`)
    .get() as { uebungsdaten_aktiv: number; letzte_hin_nr: number } | undefined;
  return Boolean(row && row.uebungsdaten_aktiv === 1 && row.letzte_hin_nr >= 1);
}

/**
 * Verarbeitet ein eingehendes Hin-Paket (Kern → Portal) mit:
 * - Signatur-, Richtungs- und Kanal-ID-Prüfung (P1-3)
 * - Replay-Schutz & Schutz gegen unmögliche Quittungen (`quittierte_ruecklauf_nr > letzte_rueck_nr`, P1-3)
 * - Erhalt aller unquittierten Mutationen & Filtern bereits eingelöster Einmal-Kopplungscodes (P1-4)
 */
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
  if (!cfg.kern_sign_pub_jwk_json || !cfg.kern_enc_pub_jwk_json || !cfg.kanal_id) {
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
    const live = db
      .prepare(`SELECT kanal_id, letzte_hin_nr, letzte_rueck_nr FROM portal_config WHERE id = 1`)
      .get() as { kanal_id: string | null; letzte_hin_nr: number; letzte_rueck_nr: number };

    // P1-3: Kanal-ID strikt prüfen
    if (paket.kanal_id !== live.kanal_id) {
      throw new PortalFehler(
        "Kanal-ID des Hin-Pakets stimmt nicht mit der Portal-Kopplung überein (anderes Schlüsselpaar).",
        409,
        "PORTAL_KANAL_KONFLIKT",
      );
    }
    if (paket.paket_nr <= live.letzte_hin_nr) {
      throw new PortalFehler(
        `Replay-Schutz: Hin-Paket Nr. ${paket.paket_nr} ist nicht neuer als der aktuelle Stand (Nr. ${live.letzte_hin_nr}).`,
        409,
        "PORTAL_HIN_REPLAY",
      );
    }
    // P1-3: Unmögliche Quittung ablehnen (schützt vor Datenverlust bei Zählerversatz / Neuaufsetzen!)
    if (paket.quittierte_ruecklauf_nr > live.letzte_rueck_nr) {
      throw new PortalFehler(
        `Unmögliche Quittung: Kern quittiert Rücklauf Nr. ${paket.quittierte_ruecklauf_nr}, dieses Portal hat aber erst Nr. ${live.letzte_rueck_nr} erzeugt. Bitte Schlüssel sauber neu koppeln.`,
        409,
        "PORTAL_QUITTUNG_UNGUELTIG",
      );
    }

    // 1. Quittungs-Synchronisation: Nur vom Kern ausdrücklich quittierte Mutationen entfernen
    const quittDel = db
      .prepare(
        `DELETE FROM portal_pending_mutation
         WHERE gesendet_in_nr IS NOT NULL AND gesendet_in_nr <= ? AND quarantaene = 0`,
      )
      .run(paket.quittierte_ruecklauf_nr);

    // 2. Falls echte Produktivdaten ankommen (uebungsdaten_aktiv = false), sofort alle Demo-Sessions entfernen!
    if (!paket.uebungsdaten_aktiv) {
      db.prepare(`DELETE FROM portal_session WHERE modus = 'demo'`).run();
    }

    // P1-4: Bereits im Portal eingelöste Einmal-Code-IDs dauerhaft aus eingehenden Snapshots filtern!
    const eingeloesteCodes = new Set(
      (db.prepare(`SELECT code_id FROM portal_eingeloester_code`).all() as Array<{ code_id: string }>).map(
        (r) => r.code_id,
      ),
    );

    // 3. Personen-Ausschnitte erneuern
    db.prepare(`DELETE FROM portal_person_snapshot`).run();
    const ins = db.prepare(
      `INSERT INTO portal_person_snapshot (
        person_id, kuerzel, name, vorname, oidc_provider, oidc_sub, kopplungscodes_json, snapshot_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const p of paket.personen) {
      const restCodes = p.kopplungscodes.filter((c) => !eingeloesteCodes.has(c.code_id));
      const cleanPerson: PortalPersonAusschnitt = { ...p, kopplungscodes: restCodes };
      ins.run(
        p.person_id,
        p.kuerzel,
        p.name,
        p.vorname,
        p.oidc_bindung?.provider_id ?? null,
        p.oidc_bindung?.oidc_sub ?? null,
        JSON.stringify(restCodes),
        JSON.stringify(cleanPerson),
      );
    }

    // Noch ausstehende lokale OIDC-Kopplungen auf den frischen Snapshots beibehalten (nur falls Person noch ungebunden!)
    const offeneOidc = db
      .prepare(
        `SELECT person_id, payload_json
         FROM portal_pending_mutation
         WHERE typ = 'oidc_kopplung' AND quittiert = 0 AND quarantaene = 0
         ORDER BY erstellt_am ASC, rowid ASC`,
      )
      .all() as Array<{ person_id: string; payload_json: string }>;
    const updOidc = db.prepare(
      `UPDATE portal_person_snapshot
       SET oidc_provider = ?, oidc_sub = ?
       WHERE person_id = ? AND oidc_sub IS NULL`,
    );
    for (const row of offeneOidc) {
      const k = JSON.parse(row.payload_json) as PortalOidcKopplung;
      updOidc.run(k.provider_id, k.oidc_sub, row.person_id);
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
      .prepare(`SELECT COUNT(*) AS cnt FROM portal_pending_mutation WHERE quittiert = 0 AND quarantaene = 0`)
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

/**
 * Erzeugt ein signiertes & verschlüsseltes Rück-Paket (Portal → Kern).
 * - P1-1: Validiert JEDE Mutation vorab gegen ihr Zod-Schema; schadhafte Zeilen werden in Quarantäne verschoben.
 * - N-2: Teilt große Mengen automatisch an den Schema-Grenzen (`MAX_RUECK_*`) auf mehrere Pakete auf (älteste zuerst),
 *   sodass keine Person den Rücklauf durch schiere Menge blockieren kann.
 * - Zähler & `gesendet_in_nr` werden erst festgeschrieben, NACHDEM `verpackeRueckPaket` fehlerfrei abgeschlossen wurde!
 */
export async function erzeugeRueckPaket(db: Database.Database): Promise<
  | {
      leer: true;
      offene_mutationen: 0;
      quarantaene_anzahl: number;
      weitere_offen: false;
      verbleibende_mutationen: 0;
    }
  | {
      leer: false;
      paket_nr: number;
      offene_mutationen: number;
      umschlag: PortalUmschlagV1;
      quarantaene_anzahl: number;
      weitere_offen: boolean;
      verbleibende_mutationen: number;
    }
> {
  const cfg = await ladeOderInitialisierePortalConfig(db);
  if (!cfg.kern_sign_pub_jwk_json || !cfg.kern_enc_pub_jwk_json || !cfg.kanal_id || cfg.letzte_hin_nr < 1) {
    throw new PortalFehler("Portal wurde noch nicht mit einem Hin-Paket aus dem Kern initialisiert.", 409);
  }

  const rows = db
    .prepare(
      `SELECT mutation_id, person_id, typ, payload_json, erstellt_am
       FROM portal_pending_mutation
       WHERE quittiert = 0 AND quarantaene = 0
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
    return {
      leer: true,
      offene_mutationen: 0,
      quarantaene_anzahl: holeQuarantaeneGesamtAnzahl(db),
      weitere_offen: false,
      verbleibende_mutationen: 0,
    };
  }

  const wunschMutationen: PortalWunschMutation[] = [];
  const qualMutationen: PortalQualifikationMutation[] = [];
  const rueckmeldungen: PortalRueckmeldungNeu[] = [];
  const vereinbarungBestaetigungen: PortalVereinbarungBestaetigung[] = [];
  const oidcKopplungen: PortalOidcKopplung[] = [];
  const gueltigeIds: string[] = [];
  const defekteIds: string[] = [];
  let verbleibendeMutationen = 0;

  for (const r of rows) {
    let rawObj: unknown;
    try {
      rawObj = JSON.parse(r.payload_json) as unknown;
    } catch {
      defekteIds.push(r.mutation_id);
      continue;
    }

    if (r.typ === "wunsch_setzen" || r.typ === "wunsch_loeschen") {
      const p = PortalWunschMutationSchema.safeParse(rawObj);
      if (!p.success) {
        defekteIds.push(r.mutation_id);
      } else if (wunschMutationen.length >= MAX_RUECK_WUENSCHE) {
        verbleibendeMutationen += 1;
      } else {
        wunschMutationen.push(p.data);
        gueltigeIds.push(r.mutation_id);
      }
    } else if (r.typ === "qual_setzen" || r.typ === "qual_loeschen") {
      const p = PortalQualifikationMutationSchema.safeParse(rawObj);
      if (!p.success) {
        defekteIds.push(r.mutation_id);
      } else if (qualMutationen.length >= MAX_RUECK_QUALIFIKATIONEN) {
        verbleibendeMutationen += 1;
      } else {
        qualMutationen.push(p.data);
        gueltigeIds.push(r.mutation_id);
      }
    } else if (r.typ === "rueckmeldung") {
      const p = PortalRueckmeldungNeuSchema.safeParse(rawObj);
      if (!p.success) {
        defekteIds.push(r.mutation_id);
      } else if (rueckmeldungen.length >= MAX_RUECK_RUECKMELDUNGEN) {
        verbleibendeMutationen += 1;
      } else {
        rueckmeldungen.push(p.data);
        gueltigeIds.push(r.mutation_id);
      }
    } else if (r.typ === "vereinbarung_bestaetigen") {
      const p = PortalVereinbarungBestaetigungSchema.safeParse(rawObj);
      if (!p.success) {
        defekteIds.push(r.mutation_id);
      } else if (vereinbarungBestaetigungen.length >= MAX_RUECK_VEREINBARUNGEN) {
        verbleibendeMutationen += 1;
      } else {
        vereinbarungBestaetigungen.push(p.data);
        gueltigeIds.push(r.mutation_id);
      }
    } else if (r.typ === "oidc_kopplung") {
      const p = PortalOidcKopplungSchema.safeParse(rawObj);
      if (!p.success) {
        defekteIds.push(r.mutation_id);
      } else if (oidcKopplungen.length >= MAX_RUECK_OIDC_KOPPLUNGEN) {
        verbleibendeMutationen += 1;
      } else {
        oidcKopplungen.push(p.data);
        gueltigeIds.push(r.mutation_id);
      }
    } else {
      defekteIds.push(r.mutation_id);
    }
  }

  if (defekteIds.length > 0) {
    withPortalTransaction(db, () => {
      const markBad = db.prepare(`UPDATE portal_pending_mutation SET quarantaene = 1 WHERE mutation_id = ?`);
      for (const id of defekteIds) markBad.run(id);
    });
  }

  const gesamtQuarantaene = holeQuarantaeneGesamtAnzahl(db);
  if (gueltigeIds.length === 0) {
    return {
      leer: true,
      offene_mutationen: 0,
      quarantaene_anzahl: gesamtQuarantaene,
      weitere_offen: false,
      verbleibende_mutationen: 0,
    };
  }

  const jetzt = new Date().toISOString();
  const nextNr = cfg.letzte_rueck_nr + 1;

  const payload: PortalRueckPaketV1 = {
    schema_version: "1.0",
    richtung: "rueck",
    kanal_id: cfg.kanal_id,
    paket_nr: nextNr,
    quittierte_hin_nr: cfg.letzte_hin_nr,
    erstellt_am: jetzt,
    schulnummer: cfg.schulnummer,
    wunsch_mutationen: wunschMutationen,
    qualifikation_mutationen: qualMutationen,
    rueckmeldungen,
    vereinbarung_bestaetigungen: vereinbarungBestaetigungen,
    oidc_kopplungen: oidcKopplungen,
  };

  // Erst vollständig validieren, signieren & verschlüsseln – danach Zähler atomar fortschreiben (P1-1)!
  const umschlag = await verpackeRueckPaket(payload, {
    senderSignPrivJwk: JSON.parse(cfg.portal_sign_jwk_json) as JWK,
    empfaengerEncPubJwk: JSON.parse(cfg.kern_enc_pub_jwk_json) as JWK,
  });

  withPortalTransaction(db, () => {
    const live = db.prepare(`SELECT letzte_rueck_nr FROM portal_config WHERE id = 1`).get() as {
      letzte_rueck_nr: number;
    };
    if (live.letzte_rueck_nr !== cfg.letzte_rueck_nr) {
      throw new PortalFehler("Paralleler Rücklauf-Export erkannt – bitte erneut versuchen.", 409);
    }
    db.prepare(`UPDATE portal_config SET letzte_rueck_nr = ?, aktualisiert_am = ? WHERE id = 1`).run(nextNr, jetzt);
    const mark = db.prepare(`UPDATE portal_pending_mutation SET gesendet_in_nr = ? WHERE mutation_id = ?`);
    for (const id of gueltigeIds) {
      mark.run(nextNr, id);
    }
  });

  return {
    leer: false,
    paket_nr: nextNr,
    offene_mutationen: gueltigeIds.length,
    umschlag,
    quarantaene_anzahl: gesamtQuarantaene,
    weitere_offen: verbleibendeMutationen > 0,
    verbleibende_mutationen: verbleibendeMutationen,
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
  quarantaene_anzahl: number;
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
       WHERE person_id = ? AND quittiert = 0 AND quarantaene = 0
       ORDER BY erstellt_am ASC, rowid ASC`,
    )
    .all(personId) as Array<{ mutation_id: string; typ: string; payload_json: string; erstellt_am: string }>;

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
        sichtbar_fuer: qm.daten.sichtbar_fuer,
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

  const quarantaeneRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM portal_pending_mutation WHERE person_id = ? AND quarantaene = 1`)
    .get(personId) as { cnt: number };

  return {
    schulname: cfg.schulname,
    stand: cfg.stand,
    uebungsdaten_aktiv: cfg.uebungsdaten_aktiv === 1,
    selbstauskunft_aktiv: cfg.selbstauskunft_aktiv === 1,
    planstand: JSON.parse(cfg.planstand_json) as PortalHinPaketV1["planstand"],
    kataloge,
    offene_aenderungen_anzahl: pending.length,
    quarantaene_anzahl: quarantaeneRow.cnt,
    person: {
      ...person,
      // P1-2: Eigene bestehende Wünsche bleiben auch bei Schalter „aus“ für die Lehrkraft selbst widerrufbar!
      wuensche: [...wunschMap.values()],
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
  pruefeOffeneMutationenLimit(db, personId, "wunsch_setzen", MAX_OFFENE_WUENSCHE_JE_PERSON, "Wunsch-Änderungen");
  const parsed = PortalWunschDatenSchema.safeParse(rawDaten);
  if (!parsed.success) {
    throw new PortalFehler(parsed.error.issues[0]?.message ?? "Ungültige Wunsch-Angaben.", 400);
  }

  const blatt = ladeMeinPersonenblatt(db, personId);
  if (!blatt) {
    throw new PortalFehler("Personenblatt nicht gefunden.", 404);
  }
  // P2-22: Client darf nur eine eigene bereits vorhandene wunsch_id übergeben; sonst generiert der Server die ID!
  const eigeneVorhandeneId =
    wunschId && blatt.person.wuensche.some((w) => w.wunsch_id === wunschId.trim()) ? wunschId.trim() : null;
  const wid = eigeneVorhandeneId ?? `W_${crypto.randomBytes(8).toString("hex")}`;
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
  PortalWunschMutationSchema.parse(mut);

  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'wunsch_setzen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });

  return { wunsch_id: wid };
}

/** P1-2: Widerruf / Löschen eines eigenen Wunschs ist IMMER erlaubt – auch bei ausgeschaltetem Schalter! */
export function loescheWunschImPortal(
  db: Database.Database,
  personId: string,
  wunschId: string,
): { ok: true } {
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
  PortalWunschMutationSchema.parse(mut);
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'wunsch_loeschen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });
  return { ok: true };
}

/**
 * P0-1 & P1-1 & P2-32: Prüft Positivliste (`Fortbildung`/`Kenntnis`/…), strenge ISO-Daten
 * und Sichtbarkeit vor dem Speichern.
 */
export function speichereSelbstQualImPortal(
  db: Database.Database,
  personId: string,
  daten: {
    qualifikation_id: string;
    sichtbar_fuer?: WunschSichtbarkeit;
    erworben_am?: string | null;
    gueltig_bis?: string | null;
  },
): { id: string } {
  assertSelbstauskunftImPortal(db);
  pruefeOffeneMutationenLimit(db, personId, "qual_setzen", MAX_OFFENE_QUALS_JE_PERSON, "Kenntnis-Einträgen");
  const blatt = ladeMeinPersonenblatt(db, personId);
  const q = blatt?.kataloge.qualifikationen.find((x) => x.qualifikation_id === daten.qualifikation_id);
  if (!q) {
    throw new PortalFehler("Qualifikation nicht im Katalog der freiwilligen Kenntnisse gefunden.", 400);
  }
  if (!istSelbstauskunftQualifikationArt(q.art)) {
    throw new PortalFehler(
      `Qualifikationsart „${q.art}“ erfordert einen formalen Nachweis und ist für Selbstauskunft gesperrt.`,
      403,
    );
  }
  if (daten.erworben_am != null && !isoDateSchema.safeParse(daten.erworben_am).success) {
    throw new PortalFehler("Ungültiges Erwerbsdatum (YYYY-MM-DD).", 400);
  }
  if (daten.gueltig_bis != null && !isoDateSchema.safeParse(daten.gueltig_bis).success) {
    throw new PortalFehler("Ungültiges Ablaufdatum (YYYY-MM-DD).", 400);
  }
  const sichtParsed = WunschSichtbarkeitSchema.safeParse(daten.sichtbar_fuer ?? "nur Schulleitung");
  if (!sichtParsed.success) {
    throw new PortalFehler("Ungültige Sichtbarkeitsangabe.", 400);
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
      sichtbar_fuer: sichtParsed.data,
      erworben_am: daten.erworben_am ?? null,
      gueltig_bis: daten.gueltig_bis ?? null,
    },
  };
  PortalQualifikationMutationSchema.parse(mut);

  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'qual_setzen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(mut), jetzt);
  });
  return { id };
}

/** P1-2: Löschen eigener selbst gemeldeter Kenntnisse ist IMMER erlaubt (formale SVWS-Nachweise bleiben 403 gesperrt!). */
export function loescheSelbstQualImPortal(
  db: Database.Database,
  personId: string,
  id: string,
): { ok: true } {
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
  PortalQualifikationMutationSchema.parse(mut);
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
  pruefeOffeneMutationenLimit(db, personId, "rueckmeldung", MAX_OFFENE_RUECKMELDUNGEN_JE_PERSON, "Rückmeldungen");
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
  PortalRueckmeldungNeuSchema.parse(rm);
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'rueckmeldung', ?, ?)`,
    ).run(mid, personId, JSON.stringify(rm), jetzt);
  });
  return { rueckmeldung_id: rid };
}

/** P2-35: Idempotent gegen Doppelklicks (keine doppelte Bestätigungs-Mutation für identischen inhalt_hash). */
export function bestaetigeVereinbarungImPortal(
  db: Database.Database,
  personId: string,
  vereinbarungId: string,
): { ok: true } {
  pruefeOffeneMutationenLimit(
    db,
    personId,
    "vereinbarung_bestaetigen",
    MAX_OFFENE_VEREINBARUNGEN_JE_PERSON,
    "Vereinbarungs-Bestätigungen",
  );
  const blatt = ladeMeinPersonenblatt(db, personId);
  const v = blatt?.person.vereinbarungen.find((x) => x.vereinbarung_id === vereinbarungId);
  if (!v) {
    throw new PortalFehler("Eigene Vereinbarung nicht gefunden.", 404);
  }
  if (v.von_beiden_bestaetigt && v.lk_bestaetigt_am) {
    return { ok: true };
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
  PortalVereinbarungBestaetigungSchema.parse(vb);
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'vereinbarung_bestaetigen', ?, ?)`,
    ).run(mid, personId, JSON.stringify(vb), jetzt);
  });
  return { ok: true };
}

/**
 * Löst einen offline erzeugten Einmal-Kopplungscode für ein OIDC-Paar `(provider_id, oidc_sub)` ein.
 * - P1-4: Prüft `gueltig_bis >= heuteIso`, sperrt `code_id` dauerhaft in `portal_eingeloester_code`
 *   und verhindert das Übernehmen bereits gekoppelter Personen.
 * - P1-5: Bindet strikt an das Paar `(provider_id, oidc_sub)`.
 * - P2-2 & N-4: Nutzt das 4-Zeichen-Tag für striktes O(1)-Nachschlagen und rechnet `scrypt` asynchron
 *   AUSSERHALB der SQLite-Schreibtransaktion (blockiert weder Event-Loop noch DB-Sperre).
 * - N-8: Nutzt deutsche Schulzeitzone (`lokalesDatumDe()`).
 */
export async function loeseKopplungscodeEin(
  db: Database.Database,
  params: { oidc_sub: string; provider_id: string; raw_code: string; heuteIso?: string },
): Promise<{ person_id: string; kuerzel: string; name: string }> {
  const heute = params.heuteIso ?? lokalesDatumDe();

  // Schritt 1 (lesend, ohne Schreibsperre): Kandidaten vorab über das 4-Zeichen-Tag filtern (N-4)
  const preExistingBind = db
    .prepare(`SELECT person_id FROM portal_person_snapshot WHERE oidc_provider = ? AND oidc_sub = ?`)
    .get(params.provider_id, params.oidc_sub) as { person_id: string } | undefined;
  if (preExistingBind) {
    throw new PortalFehler("Dieses OIDC-Konto ist bereits gekoppelt.", 409);
  }

  const tag = extrahiereKopplungscodeTag(params.raw_code);
  if (!tag) {
    throw new PortalFehler(
      "Kopplungscode ungültig, abgelaufen oder bereits eingelöst.",
      400,
      "KOPPLUNGSCODE_UNGUELTIG",
    );
  }

  const eingeloeste = new Set(
    (db.prepare(`SELECT code_id FROM portal_eingeloester_code`).all() as Array<{ code_id: string }>).map(
      (r) => r.code_id,
    ),
  );

  const rows = db
    .prepare(
      `SELECT person_id, kuerzel, name, oidc_sub, kopplungscodes_json
       FROM portal_person_snapshot`,
    )
    .all() as Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    oidc_sub: string | null;
    kopplungscodes_json: string;
  }>;

  const kandidaten: Array<{ row: (typeof rows)[number]; code: PortalKopplungscodeEintrag }> = [];
  for (const r of rows) {
    const codes = JSON.parse(r.kopplungscodes_json) as PortalKopplungscodeEintrag[];
    for (const c of codes) {
      if (eingeloeste.has(c.code_id)) continue;
      if (c.gueltig_bis < heute) continue;
      if (berechneKopplungscodeTag(c.code_id) !== tag) continue;
      kandidaten.push({ row: r, code: c });
    }
  }

  // Schritt 2 (asynchron & außerhalb jeder SQLite-Transaktion): O(1) scrypt-Prüfung (N-4)
  let matchPerson: (typeof rows)[number] | null = null;
  let matchCode: PortalKopplungscodeEintrag | null = null;
  for (const k of kandidaten) {
    const candidateHash = await hashKopplungscodeAsync(params.raw_code, k.code.code_salt);
    if (vergleicheHashKonstantzeit(candidateHash, k.code.code_hash)) {
      matchPerson = k.row;
      matchCode = k.code;
      break;
    }
  }

  if (!matchPerson || !matchCode) {
    throw new PortalFehler(
      "Kopplungscode ungültig, abgelaufen oder bereits eingelöst.",
      400,
      "KOPPLUNGSCODE_UNGUELTIG",
    );
  }

  // Schritt 3 (kurze atomare Schreibtransaktion mit erneuter Rennbedingungs-Prüfung)
  const jetzt = new Date().toISOString();
  const targetPersonId = matchPerson.person_id;
  const targetCode = matchCode;

  return withPortalTransaction(db, () => {
    const existingBind = db
      .prepare(`SELECT person_id FROM portal_person_snapshot WHERE oidc_provider = ? AND oidc_sub = ?`)
      .get(params.provider_id, params.oidc_sub) as { person_id: string } | undefined;
    if (existingBind) {
      throw new PortalFehler("Dieses OIDC-Konto ist bereits gekoppelt.", 409);
    }

    const alreadyRedeemed = db
      .prepare(`SELECT code_id FROM portal_eingeloester_code WHERE code_id = ?`)
      .get(targetCode.code_id);
    if (alreadyRedeemed) {
      throw new PortalFehler(
        "Kopplungscode ungültig, abgelaufen oder bereits eingelöst.",
        400,
        "KOPPLUNGSCODE_UNGUELTIG",
      );
    }

    const livePerson = db
      .prepare(`SELECT person_id, kuerzel, name, oidc_sub, kopplungscodes_json FROM portal_person_snapshot WHERE person_id = ?`)
      .get(targetPersonId) as (typeof rows)[number] | undefined;
    if (!livePerson) {
      throw new PortalFehler("Personenblatt nicht gefunden.", 404);
    }
    if (livePerson.oidc_sub) {
      throw new PortalFehler(
        "Dieses Personenblatt ist bereits mit einem OIDC-Konto verknüpft.",
        409,
        "PERSON_BEREITS_GEKOPPELT",
      );
    }

    const mid = `MUT_${crypto.randomBytes(8).toString("hex")}`;
    const kopplung: PortalOidcKopplung = {
      mutation_id: mid,
      person_id: livePerson.person_id,
      oidc_sub: params.oidc_sub,
      provider_id: params.provider_id,
      code_id: targetCode.code_id,
      code_hash: targetCode.code_hash,
      gekoppelt_am: jetzt,
    };
    PortalOidcKopplungSchema.parse(kopplung);

    // Code dauerhaft in portal_eingeloester_code sperren (überlebt jedes weitere Hin-Paket, P1-4!)
    db.prepare(`INSERT INTO portal_eingeloester_code (code_id, eingeloest_am) VALUES (?, ?)`).run(
      targetCode.code_id,
      jetzt,
    );

    const restCodes = (JSON.parse(livePerson.kopplungscodes_json) as PortalKopplungscodeEintrag[]).filter(
      (c) => c.code_id !== targetCode.code_id,
    );
    db.prepare(
      `UPDATE portal_person_snapshot
       SET oidc_provider = ?, oidc_sub = ?, kopplungscodes_json = ?
       WHERE person_id = ?`,
    ).run(params.provider_id, params.oidc_sub, JSON.stringify(restCodes), livePerson.person_id);

    db.prepare(
      `INSERT INTO portal_pending_mutation (mutation_id, person_id, typ, payload_json, erstellt_am)
       VALUES (?, ?, 'oidc_kopplung', ?, ?)`,
    ).run(mid, livePerson.person_id, JSON.stringify(kopplung), jetzt);

    return { person_id: livePerson.person_id, kuerzel: livePerson.kuerzel, name: livePerson.name };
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
