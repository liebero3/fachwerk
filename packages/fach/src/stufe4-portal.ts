import path from "node:path";
import { and, desc, eq, lt } from "drizzle-orm";
import type { JWK } from "jose";
import {
  aenderungsprotokoll,
  aufgabe,
  createVerifiedBackup,
  fach,
  lerngruppe,
  newId,
  person,
  person_extern,
  person_qualifikation,
  planstand,
  portal_kopplungscode,
  portal_paket_log,
  portal_verbindung,
  qualifikation,
  rueckmeldung,
  schule_einstellung,
  svws_berichtigung,
  vereinbarung,
  withImmediateTransaction,
  wunsch,
  type FachwerkConnection,
} from "@fachwerk/schema";
import {
  berechneVereinbarungInhaltHash,
  entpackeRueckPaket,
  erzeugePortalSchluesselSet,
  extrahiereOeffentlichenJwk,
  generiereKopplungscode,
  hashKopplungscode,
  pruefeOeffentlicheSchluessel,
  verpackeHinPaket,
  type PortalHinPaketV1,
  type PortalUmschlagV1,
  type WunschSichtbarkeit,
} from "@fachwerk/portal-paket";
import { ladePlanAbzugAusDb } from "./import-service.ts";
import { berechnePersonenblatt } from "./stufe1a.ts";
import { lokalesDatumDe } from "./stufe3-helfer.ts";
import { Fachfehler, istGueltigesIsoDatum } from "./validierung.ts";

export function istWunschSichtbarFuerSchulleitung(sichtbarFuer: string | null | undefined): boolean {
  return (
    sichtbarFuer === "nur Schulleitung" ||
    sichtbarFuer === "auch Aufgabenplanung" ||
    sichtbarFuer === "auch die eigene Fachschaft" ||
    sichtbarFuer === "Aufgabenplanung" ||
    sichtbarFuer === "Fachschaft"
  );
}

export function normalisiereWunschSichtbarkeit(raw: string): WunschSichtbarkeit {
  if (raw === "auch Aufgabenplanung" || raw === "Aufgabenplanung") return "auch Aufgabenplanung";
  if (raw === "auch die eigene Fachschaft" || raw === "Fachschaft") return "auch die eigene Fachschaft";
  return "nur Schulleitung";
}

function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function addYearsIso(isoDate: string, years: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
}

export interface PortalVerbindungIntern {
  id: number;
  portal_url: string | null;
  sync_token: string | null;
  kern_sign_jwk: JWK;
  kern_enc_jwk: JWK;
  portal_sign_pub_jwk: JWK | null;
  portal_enc_pub_jwk: JWK | null;
  letzte_hin_nr: number;
  letzte_rueck_nr: number;
  letzter_export_am: string | null;
  letzter_import_am: string | null;
  aktualisiert_am: string;
}

/** Lädt die Portal-Verbindung oder erzeugt beim ersten Aufruf automatisch das Kern-Schlüsselpaar (Ed25519 + P-256). */
export async function ladeOderInitialisierePortalVerbindung(
  conn: FachwerkConnection,
): Promise<PortalVerbindungIntern> {
  const existing = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0];
  if (existing) {
    return {
      id: existing.id,
      portal_url: existing.portal_url,
      sync_token: existing.sync_token,
      kern_sign_jwk: JSON.parse(existing.kern_sign_jwk_json) as JWK,
      kern_enc_jwk: JSON.parse(existing.kern_enc_jwk_json) as JWK,
      portal_sign_pub_jwk: existing.portal_sign_pub_jwk_json
        ? (JSON.parse(existing.portal_sign_pub_jwk_json) as JWK)
        : null,
      portal_enc_pub_jwk: existing.portal_enc_pub_jwk_json
        ? (JSON.parse(existing.portal_enc_pub_jwk_json) as JWK)
        : null,
      letzte_hin_nr: existing.letzte_hin_nr,
      letzte_rueck_nr: existing.letzte_rueck_nr,
      letzter_export_am: existing.letzter_export_am,
      letzter_import_am: existing.letzter_import_am,
      aktualisiert_am: existing.aktualisiert_am,
    };
  }

  const keys = await erzeugePortalSchluesselSet("kern");
  const jetzt = new Date().toISOString();

  withImmediateTransaction(conn.sqlite, () => {
    const again = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0];
    if (!again) {
      conn.db
        .insert(portal_verbindung)
        .values({
          id: 1,
          portal_url: null,
          sync_token: null,
          kern_sign_jwk_json: JSON.stringify(keys.sign_priv_jwk),
          kern_enc_jwk_json: JSON.stringify(keys.enc_priv_jwk),
          portal_sign_pub_jwk_json: null,
          portal_enc_pub_jwk_json: null,
          letzte_hin_nr: 0,
          letzte_rueck_nr: 0,
          letzter_export_am: null,
          letzter_import_am: null,
          aktualisiert_am: jetzt,
        })
        .run();
    }
  });

  return ladeOderInitialisierePortalVerbindung(conn);
}

export interface PortalStatusAnsicht {
  konfiguriert: boolean;
  portal_url: string | null;
  hat_sync_token: boolean;
  kern_public_keys: {
    sign_pub_jwk: JWK;
    enc_pub_jwk: JWK;
  };
  portal_public_keys: {
    sign_pub_jwk: JWK;
    enc_pub_jwk: JWK;
  } | null;
  letzte_hin_nr: number;
  letzte_rueck_nr: number;
  letzter_export_am: string | null;
  letzter_import_am: string | null;
  selbstauskunft_aktiv: boolean;
  uebungsdaten_aktiv: boolean;
  offene_rueckmeldungen: number;
  personen_kopplung: Array<{
    person_id: string;
    kuerzel: string;
    name: string;
    vorname: string;
    oidc_gekoppelt: boolean;
    oidc_provider: string | null;
    offene_codes: number;
    naechster_code_gueltig_bis: string | null;
  }>;
  paket_log: Array<{
    eintrag_id: string;
    richtung: string;
    paket_nr: number;
    paket_sha256: string;
    personen_anzahl: number;
    uebertragungsweg: string;
    zeitpunkt: string;
    benutzer_kennung: string;
  }>;
}

/** Liefert den sicheren Portal-Status für die Schulleitungs-UI (NIEMALS private Schlüssel oder sync_token!). */
export async function ladePortalStatus(
  conn: FachwerkConnection,
  heuteIso = lokalesDatumDe(),
): Promise<PortalStatusAnsicht> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  const einst = conn.db.select().from(schule_einstellung).limit(1).all()[0];
  const personen = conn.db
    .select({
      person_id: person.person_id,
      kuerzel: person.kuerzel,
      name: person.name,
      vorname: person.vorname,
      ist_platzhalter: person.ist_platzhalter,
    })
    .from(person)
    .all()
    .filter((p) => !p.ist_platzhalter)
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  const oidcRows = conn.db.select().from(person_extern).where(eq(person_extern.quelle, "OIDC")).all();
  const oidcByPerson = new Map(oidcRows.map((r) => [r.person_id, r]));

  const codes = conn.db.select().from(portal_kopplungscode).all();
  const codesByPerson = new Map<string, Array<{ gueltig_bis: string }>>();
  for (const c of codes) {
    if (c.eingeloest_am || c.gueltig_bis < heuteIso) continue;
    const arr = codesByPerson.get(c.person_id) ?? [];
    arr.push({ gueltig_bis: c.gueltig_bis });
    codesByPerson.set(c.person_id, arr);
  }

  const offeneRm = conn.db
    .select({ id: rueckmeldung.rueckmeldung_id })
    .from(rueckmeldung)
    .where(eq(rueckmeldung.status, "offen"))
    .all().length;

  const logs = conn.db
    .select()
    .from(portal_paket_log)
    .orderBy(desc(portal_paket_log.zeitpunkt))
    .limit(20)
    .all();

  return {
    konfiguriert: Boolean(verb.portal_sign_pub_jwk && verb.portal_enc_pub_jwk),
    portal_url: verb.portal_url,
    hat_sync_token: Boolean(verb.sync_token),
    kern_public_keys: {
      sign_pub_jwk: extrahiereOeffentlichenJwk(verb.kern_sign_jwk),
      enc_pub_jwk: extrahiereOeffentlichenJwk(verb.kern_enc_jwk),
    },
    portal_public_keys:
      verb.portal_sign_pub_jwk && verb.portal_enc_pub_jwk
        ? {
            sign_pub_jwk: extrahiereOeffentlichenJwk(verb.portal_sign_pub_jwk),
            enc_pub_jwk: extrahiereOeffentlichenJwk(verb.portal_enc_pub_jwk),
          }
        : null,
    letzte_hin_nr: verb.letzte_hin_nr,
    letzte_rueck_nr: verb.letzte_rueck_nr,
    letzter_export_am: verb.letzter_export_am,
    letzter_import_am: verb.letzter_import_am,
    selbstauskunft_aktiv: Boolean(einst?.selbstauskunft_aktiv),
    uebungsdaten_aktiv: Boolean(einst?.uebungsdaten_aktiv ?? true),
    offene_rueckmeldungen: offeneRm,
    personen_kopplung: personen.map((p) => {
      const o = oidcByPerson.get(p.person_id);
      const pc = (codesByPerson.get(p.person_id) ?? []).sort((a, b) => a.gueltig_bis.localeCompare(b.gueltig_bis));
      return {
        person_id: p.person_id,
        kuerzel: p.kuerzel,
        name: p.name,
        vorname: p.vorname,
        oidc_gekoppelt: Boolean(o?.oidc_sub),
        oidc_provider: o?.extern_id ?? null,
        offene_codes: pc.length,
        naechster_code_gueltig_bis: pc[0]?.gueltig_bis ?? null,
      };
    }),
    paket_log: logs,
  };
}

/** Speichert Portal-URL, optionales Sync-Token und die öffentlichen Schlüssel des Portals (JWE+JWS). */
export async function speicherePortalKonfiguration(
  conn: FachwerkConnection,
  params: {
    portal_url?: string | null;
    sync_token?: string | null;
    portal_sign_pub_jwk?: JWK | null;
    portal_enc_pub_jwk?: JWK | null;
    benutzer_kennung: string;
  },
): Promise<{ ok: boolean }> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);

  let nextUrl = verb.portal_url;
  if (params.portal_url !== undefined) {
    const trimmed = params.portal_url?.trim() || null;
    if (trimmed) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Fachfehler("Ungültige Portal-URL.", 400);
      }
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Fachfehler("Die Portal-URL muss mit https:// oder http:// beginnen.", 400);
      }
      nextUrl = trimmed.replace(/\/+$/, "");
    } else {
      nextUrl = null;
    }
  }

  let nextSignPub = verb.portal_sign_pub_jwk;
  let nextEncPub = verb.portal_enc_pub_jwk;
  if (params.portal_sign_pub_jwk !== undefined || params.portal_enc_pub_jwk !== undefined) {
    if (!params.portal_sign_pub_jwk || !params.portal_enc_pub_jwk) {
      throw new Fachfehler(
        "Sowohl Signatur- als auch Verschlüsselungs-Public-Key des Portals müssen zusammen angegeben werden.",
        400,
      );
    }
    try {
      await pruefeOeffentlicheSchluessel(params.portal_sign_pub_jwk, params.portal_enc_pub_jwk);
    } catch (err) {
      throw new Fachfehler(
        `Ungültige öffentliche Portal-Schlüssel: ${err instanceof Error ? err.message : "Formatfehler"}`,
        400,
      );
    }
    nextSignPub = extrahiereOeffentlichenJwk(params.portal_sign_pub_jwk);
    nextEncPub = extrahiereOeffentlichenJwk(params.portal_enc_pub_jwk);
  }

  const nextToken =
    params.sync_token !== undefined
      ? params.sync_token?.trim() || null
      : verb.sync_token;

  const jetzt = new Date().toISOString();
  withImmediateTransaction(conn.sqlite, () => {
    conn.db
      .update(portal_verbindung)
      .set({
        portal_url: nextUrl,
        sync_token: nextToken,
        portal_sign_pub_jwk_json: nextSignPub ? JSON.stringify(nextSignPub) : null,
        portal_enc_pub_jwk_json: nextEncPub ? JSON.stringify(nextEncPub) : null,
        aktualisiert_am: jetzt,
      })
      .where(eq(portal_verbindung.id, 1))
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "portal_verbindung",
        datensatz_id: "1",
        aktion: "portal_konfig_aktualisiert",
        alt_wert_json: JSON.stringify({ portal_url: verb.portal_url, konfiguriert: Boolean(verb.portal_sign_pub_jwk) }),
        neu_wert_json: JSON.stringify({ portal_url: nextUrl, konfiguriert: Boolean(nextSignPub) }),
      })
      .run();
  });

  return { ok: true };
}

/** Erzeugt einen offline gültigen Einmal-Kopplungscode für die OIDC-Erstkopplung einer Person. */
export function erzeugeKopplungscode(
  conn: FachwerkConnection,
  params: {
    person_id: string;
    gueltig_tage?: number;
    benutzer_kennung: string;
    heuteIso?: string;
  },
): { code_id: string; person_id: string; kuerzel: string; code: string; gueltig_bis: string } {
  const tage = Math.min(90, Math.max(1, Math.round(params.gueltig_tage ?? 30)));
  const heute = params.heuteIso ?? lokalesDatumDe();
  const gueltigBis = addDaysIso(heute, tage);
  const code = generiereKopplungscode();
  const codeHash = hashKopplungscode(code);
  const codeId = newId("KPL");
  const jetzt = new Date().toISOString();

  return withImmediateTransaction(conn.sqlite, () => {
    const p = conn.db.select().from(person).where(eq(person.person_id, params.person_id)).all()[0];
    if (!p || p.ist_platzhalter) {
      throw new Fachfehler(`Person nicht gefunden oder Platzhalter-Stelle: ${params.person_id}`, 404);
    }

    conn.db
      .insert(portal_kopplungscode)
      .values({
        code_id: codeId,
        person_id: p.person_id,
        code_hash: codeHash,
        gueltig_bis: gueltigBis,
        eingeloest_am: null,
        erstellt_am: jetzt,
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "portal_kopplungscode",
        datensatz_id: codeId,
        aktion: "kopplungscode_erzeugt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ person_id: p.person_id, gueltig_bis: gueltigBis }),
      })
      .run();

    return {
      code_id: codeId,
      person_id: p.person_id,
      kuerzel: p.kuerzel,
      code,
      gueltig_bis: gueltigBis,
    };
  });
}

/** Hebt eine bestehende OIDC-Zuordnung einer Person auf (z. B. nach Kontowechsel) und löscht offene Codes. */
export function entferneOidcKopplung(
  conn: FachwerkConnection,
  params: { person_id: string; benutzer_kennung: string },
): { ok: boolean } {
  const jetzt = new Date().toISOString();
  return withImmediateTransaction(conn.sqlite, () => {
    conn.db
      .delete(person_extern)
      .where(and(eq(person_extern.person_id, params.person_id), eq(person_extern.quelle, "OIDC")))
      .run();
    conn.db
      .delete(portal_kopplungscode)
      .where(eq(portal_kopplungscode.person_id, params.person_id))
      .run();
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "person_extern",
        datensatz_id: params.person_id,
        aktion: "oidc_kopplung_entfernt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ person_id: params.person_id }),
      })
      .run();
    return { ok: true };
  });
}

/**
 * Erzeugt ein signiertes und verschlüsseltes Hin-Paket (Kern → Portal) mit streng minimalen
 * Personenblatt-Ausschnitten (ohne Geburtsdaten, ohne Abgangsdaten, ohne Varianten).
 */
export async function erzeugePortalHinPaket(
  conn: FachwerkConnection,
  params: {
    plan_id?: string;
    uebertragungsweg?: "datei" | "https_sync";
    benutzer_kennung: string;
    heuteIso?: string;
  },
): Promise<{ umschlag: PortalUmschlagV1; paket_nr: number; personen_anzahl: number; stand: string }> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  if (!verb.portal_sign_pub_jwk || !verb.portal_enc_pub_jwk) {
    throw new Fachfehler(
      "Das Portal ist noch nicht gekoppelt (öffentliche Schlüssel des Portals fehlen).",
      400,
      "PORTAL_NICHT_GEKOPPELT",
    );
  }

  const heute = params.heuteIso ?? lokalesDatumDe();
  const jetzt = new Date().toISOString();
  const abzug = ladePlanAbzugAusDb(conn.db);
  const einst = abzug.schule_einstellung;

  // Planstand wählen: gewünschter Hauptplan oder neuester gültiger Stand
  const hauptPlaene = abzug.planstaende
    .filter((p) => p.art !== "Variante")
    .sort((a, b) => b.halbjahr.localeCompare(a.halbjahr));
  const zielPlan =
    (params.plan_id ? hauptPlaene.find((p) => p.plan_id === params.plan_id) : undefined) ??
    hauptPlaene.find((p) => p.art === "gültig") ??
    hauptPlaene[0];

  if (!zielPlan) {
    throw new Fachfehler("Es ist noch kein Planstand vorhanden, der ans Portal übertragen werden könnte.", 400);
  }

  const selbstauskunftAktiv = Boolean(einst?.selbstauskunft_aktiv);
  const uebungsdatenAktiv = Boolean(einst?.uebungsdaten_aktiv ?? true);
  const fachById = new Map(abzug.faecher.map((f) => [f.fach_id, f]));
  const aufgabeById = new Map(abzug.aufgaben.map((a) => [a.aufgabe_id, a]));
  const qualById = new Map(abzug.qualifikationen.map((q) => [q.qualifikation_id, q]));
  const lgById = new Map(abzug.lerngruppen.map((l) => [l.lerngruppe_id, l]));

  const oidcRows = conn.db.select().from(person_extern).where(eq(person_extern.quelle, "OIDC")).all();
  const oidcByPerson = new Map(oidcRows.map((r) => [r.person_id, r.oidc_sub ?? null]));

  const offeneCodes = conn.db.select().from(portal_kopplungscode).all();
  const codeHashesByPerson = new Map<string, string[]>();
  for (const c of offeneCodes) {
    if (c.eingeloest_am || c.gueltig_bis < heute) continue;
    const arr = codeHashesByPerson.get(c.person_id) ?? [];
    if (arr.length < 10) arr.push(c.code_hash);
    codeHashesByPerson.set(c.person_id, arr);
  }

  const alleVereinbarungen = conn.db.select().from(vereinbarung).all();
  const vereinbarungenByPerson = new Map<string, typeof alleVereinbarungen>();
  for (const v of alleVereinbarungen) {
    const arr = vereinbarungenByPerson.get(v.person_id) ?? [];
    arr.push(v);
    vereinbarungenByPerson.set(v.person_id, arr);
  }

  const allePq = conn.db.select().from(person_qualifikation).all();
  const pqByPerson = new Map<string, typeof allePq>();
  for (const pq of allePq) {
    const arr = pqByPerson.get(pq.person_id) ?? [];
    arr.push(pq);
    pqByPerson.set(pq.person_id, arr);
  }

  const alleRueckmeldungen = conn.db.select().from(rueckmeldung).all();
  const rmByPerson = new Map<string, typeof alleRueckmeldungen>();
  for (const r of alleRueckmeldungen) {
    const arr = rmByPerson.get(r.person_id) ?? [];
    arr.push(r);
    rmByPerson.set(r.person_id, arr);
  }

  const alleWuensche = selbstauskunftAktiv
    ? conn.db.select().from(wunsch).all().filter((w) => w.verfaellt_am >= heute)
    : [];
  const wuenscheByPerson = new Map<string, typeof alleWuensche>();
  for (const w of alleWuensche) {
    const arr = wuenscheByPerson.get(w.person_id) ?? [];
    arr.push(w);
    wuenscheByPerson.set(w.person_id, arr);
  }

  // Kataloge für Wunsch- & Kenntnis-Auswahl (streng ohne interne Planungsnotizen)
  const katalogFaecher = abzug.faecher
    .filter((f) => f.aktiv)
    .map((f) => ({ fach_id: f.fach_id, kuerzel: f.kuerzel, bezeichnung: f.bezeichnung }))
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const katalogAufgaben = abzug.aufgaben
    .filter((a) => a.aktiv !== false && a.art !== "Unterricht")
    .map((a) => ({
      aufgabe_id: a.aufgabe_id,
      bezeichnung: a.bezeichnung,
      art: a.art,
      gvp_bereich: a.gvp_bereich,
    }))
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const katalogQualifikationen = abzug.qualifikationen
    .map((q) => ({
      qualifikation_id: q.qualifikation_id,
      bezeichnung: q.bezeichnung,
      art: q.art,
      fach_id: q.fach_id,
      stufe: q.stufe,
    }))
    .sort((a, b) => a.art.localeCompare(b.art, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const planungsPlan =
    abzug.planstaende
      .filter((p) => p.art === "Planung")
      .sort((a, b) => b.halbjahr.localeCompare(a.halbjahr))[0] ?? zielPlan;

  const katalogLerngruppen = abzug.lerngruppen
    .filter((l) => l.plan_id === planungsPlan.plan_id || l.plan_id === zielPlan.plan_id)
    .slice(0, 400)
    .map((l) => {
      const a = aufgabeById.get(l.aufgabe_id);
      const f = a?.fach_id ? fachById.get(a.fach_id) : undefined;
      return {
        lerngruppe_id: l.lerngruppe_id,
        bezeichnung: l.bezeichnung,
        jahrgang: l.jahrgang,
        fach_kuerzel: f?.kuerzel ?? "?",
        kursart: l.kursart,
      };
    })
    .sort((a, b) => a.fach_kuerzel.localeCompare(b.fach_kuerzel, "de") || a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const personenAusschnitte: PortalHinPaketV1["personen"] = [];

  for (const p of abzug.personen) {
    if (p.ist_platzhalter) continue;
    const blatt = berechnePersonenblatt(abzug, zielPlan.plan_id, p.person_id, heute);
    if (!blatt) continue;

    const pQuals = (pqByPerson.get(p.person_id) ?? []).map((pq) => {
      const q = qualById.get(pq.qualifikation_id);
      const f = q?.fach_id ? fachById.get(q.fach_id) : undefined;
      return {
        id: pq.id,
        qualifikation_id: pq.qualifikation_id,
        bezeichnung: q?.bezeichnung ?? pq.qualifikation_id,
        art: q?.art ?? "Qualifikation",
        fach_kuerzel: f?.kuerzel ?? null,
        stufe: q?.stufe ?? null,
        nachweis: pq.nachweis,
        erfasst_quelle: pq.erfasst_quelle,
        erworben_am: pq.erworben_am,
        gueltig_bis: pq.gueltig_bis,
      };
    });

    const pWuensche = (wuenscheByPerson.get(p.person_id) ?? []).map((w) => {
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
        fach_id: w.fach_id,
        aufgabe_id: w.aufgabe_id,
        lerngruppe_id: w.lerngruppe_id,
        qualifikation_id: w.qualifikation_id,
        ziel_label: zielLabel,
        richtung: (["übernehmen", "weiterführen", "abgeben", "fortbilden"].includes(w.richtung)
          ? w.richtung
          : "übernehmen") as PortalHinPaketV1["personen"][number]["wuensche"][number]["richtung"],
        stufe: w.stufe,
        jahrgang: w.jahrgang,
        stunden_von_ch: w.stunden_von_ch,
        stunden_bis_ch: w.stunden_bis_ch,
        ab_halbjahr: w.ab_halbjahr,
        text_inhalt: w.text_inhalt,
        erfasst_am: w.erfasst_am,
        verfaellt_am: w.verfaellt_am,
        sichtbar_fuer: normalisiereWunschSichtbarkeit(w.sichtbar_fuer),
      };
    });

    const pVereinbarungen = (vereinbarungenByPerson.get(p.person_id) ?? []).map((v) => {
      const hash =
        v.inhalt_hash ||
        berechneVereinbarungInhaltHash({
          person_id: v.person_id,
          aufgabe_id: v.aufgabe_id,
          ziel: v.ziel,
          unterstuetzung: v.unterstuetzung,
          termin: v.termin,
          status: v.status,
          gespraech_am: v.gespraech_am,
          ruecksprache_bis: v.ruecksprache_bis,
        });
      return {
        vereinbarung_id: v.vereinbarung_id,
        aufgabe_id: v.aufgabe_id,
        aufgabe_bezeichnung: aufgabeById.get(v.aufgabe_id)?.bezeichnung ?? v.aufgabe_id,
        ziel: v.ziel,
        unterstuetzung: v.unterstuetzung,
        termin: v.termin,
        status: (["offen", "erreicht", "beendet"].includes(v.status) ? v.status : "offen") as
          | "offen"
          | "erreicht"
          | "beendet",
        gespraech_am: v.gespraech_am,
        sl_bestaetigt_am: v.sl_bestaetigt_am,
        lk_bestaetigt_am: v.lk_bestaetigt_am,
        von_beiden_bestaetigt: Boolean(v.von_beiden_bestaetigt),
        ruecksprache_bis: v.ruecksprache_bis,
        inhalt_hash: hash,
      };
    });

    const pRueckmeldungen = (rmByPerson.get(p.person_id) ?? [])
      .map((r) => ({
        rueckmeldung_id: r.rueckmeldung_id,
        bezug_typ: r.bezug_typ,
        bezug_id: r.bezug_id,
        text_inhalt: r.text_inhalt,
        status: (["offen", "im_svws_berichtigen", "im_werkzeug_berichtigt", "bestaetigt"].includes(r.status)
          ? r.status
          : "offen") as "offen" | "im_svws_berichtigen" | "im_werkzeug_berichtigt" | "bestaetigt",
        antwort_text: r.antwort_text,
        erstellt_am: r.erstellt_am,
        erledigt_am: r.erledigt_am,
      }))
      .sort((a, b) => b.erstellt_am.localeCompare(a.erstellt_am));

    personenAusschnitte.push({
      person_id: p.person_id,
      kuerzel: p.kuerzel,
      name: p.name,
      vorname: p.vorname,
      personalgruppe: p.personalgruppe,
      dienstherr: p.dienstherr,
      status: p.status,
      amt: p.amt,
      befristet_bis: p.befristet_bis,
      oidc_sub: oidcByPerson.get(p.person_id) ?? null,
      kopplungscode_hashes: codeHashesByPerson.get(p.person_id) ?? [],
      kopfrechnung: blatt.kopfrechnung,
      unterricht: blatt.unterricht.map((u) => ({
        lerngruppe_id: u.lerngruppe_id,
        bezeichnung: u.bezeichnung,
        jahrgang: u.jahrgang,
        kursart: u.kursart,
        fach_kuerzel: u.fach_kuerzel,
        fach_bezeichnung: u.fach_bezeichnung,
        stufe: u.stufe,
        wochenstunden_ch: u.wochenstunden_ch,
        deputat_stunden_ch: u.deputat_stunden_ch,
        doppelbesetzung: u.doppelbesetzung,
        gilt_ab: u.gilt_ab,
        gilt_bis: u.gilt_bis,
      })),
      aufgaben: blatt.aufgaben,
      qualifikationen: pQuals,
      geschichte: blatt.geschichte.map((g) => ({
        halbjahr: g.halbjahr,
        art: g.art,
        unterricht_ist_ch: g.unterricht_ist_ch,
        einsatz_je_fach: g.einsatz_je_fach,
        aufgaben: g.aufgaben,
      })),
      wuensche: pWuensche,
      vereinbarungen: pVereinbarungen,
      rueckmeldungen: pRueckmeldungen,
    });
  }

  // Monotone Hin-Paketnummer atomar vergeben
  const { paketNr, quittierteRueckNr } = withImmediateTransaction(conn.sqlite, () => {
    const cur = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0]!;
    const nextNr = cur.letzte_hin_nr + 1;
    conn.db
      .update(portal_verbindung)
      .set({
        letzte_hin_nr: nextNr,
        letzter_export_am: jetzt,
        aktualisiert_am: jetzt,
      })
      .where(eq(portal_verbindung.id, 1))
      .run();
    return { paketNr: nextNr, quittierteRueckNr: cur.letzte_rueck_nr };
  });

  const payload: PortalHinPaketV1 = {
    schema_version: "1.0",
    richtung: "hin",
    paket_nr: paketNr,
    quittierte_ruecklauf_nr: quittierteRueckNr,
    erstellt_am: jetzt,
    stand: heute,
    schulnummer: einst?.schulnummer ?? "",
    schulname: einst?.schulname ?? "Muster-Schule",
    uebungsdaten_aktiv: uebungsdatenAktiv,
    selbstauskunft_aktiv: selbstauskunftAktiv,
    planstand: {
      plan_id: zielPlan.plan_id,
      halbjahr: zielPlan.halbjahr,
      art: zielPlan.art,
      gilt_ab: zielPlan.gilt_ab,
      gilt_bis: zielPlan.gilt_bis,
    },
    kataloge: {
      faecher: katalogFaecher,
      aufgaben: katalogAufgaben,
      qualifikationen: katalogQualifikationen,
      lerngruppen: katalogLerngruppen,
    },
    personen: personenAusschnitte,
  };

  const umschlag = await verpackeHinPaket(payload, {
    senderSignPrivJwk: verb.kern_sign_jwk,
    empfaengerEncPubJwk: verb.portal_enc_pub_jwk,
  });

  withImmediateTransaction(conn.sqlite, () => {
    conn.db
      .insert(portal_paket_log)
      .values({
        eintrag_id: newId("PPL"),
        richtung: "hin",
        paket_nr: paketNr,
        paket_sha256: umschlag.paket_sha256,
        personen_anzahl: personenAusschnitte.length,
        uebertragungsweg: params.uebertragungsweg ?? "datei",
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
      })
      .run();
  });

  return {
    umschlag,
    paket_nr: paketNr,
    personen_anzahl: personenAusschnitte.length,
    stand: heute,
  };
}

export interface PortalRueckImportErgebnis {
  ok: true;
  paket_nr: number;
  wuensche_gesetzt: number;
  wuensche_geloescht: number;
  wuensche_verfallen_bereinigt: number;
  qualifikationen_gesetzt: number;
  qualifikationen_geloescht: number;
  rueckmeldungen_neu: number;
  vereinbarungen_bestaetigt: number;
  oidc_kopplungen: number;
  warnungen: string[];
}

/**
 * Prüft, entschlüsselt und übernimmt ein Rück-Paket (Portal → Kern) atomar mit Replay-Schutz,
 * echter Löschung zurückgezogener Wünsche, Schutz formaler Qualifikationen und ohne Klartext-Auditlog.
 */
export async function uebernehmePortalRueckPaket(
  conn: FachwerkConnection,
  params: {
    umschlag: unknown;
    uebertragungsweg?: "datei" | "https_sync";
    backupDir?: string;
    benutzer_kennung: string;
    heuteIso?: string;
  },
): Promise<PortalRueckImportErgebnis> {
  const verb = await ladeOderInitialisierePortalVerbindung(conn);
  if (!verb.portal_sign_pub_jwk || !verb.portal_enc_pub_jwk) {
    throw new Fachfehler("Das Portal ist nicht gekoppelt (öffentlicher Signaturschlüssel fehlt).", 400);
  }

  let entpackt: Awaited<ReturnType<typeof entpackeRueckPaket>>;
  try {
    entpackt = await entpackeRueckPaket(params.umschlag, {
      empfaengerEncPrivJwk: verb.kern_enc_jwk,
      senderSignPubJwk: verb.portal_sign_pub_jwk,
    });
  } catch (err) {
    throw new Fachfehler(
      err instanceof Error ? err.message : "Rück-Paket konnte nicht entschlüsselt oder verifiziert werden.",
      400,
      "PORTAL_PAKET_UNGUELTIG",
    );
  }

  const { umschlag, paket } = entpackt;
  const heute = params.heuteIso ?? lokalesDatumDe();
  const jetzt = new Date().toISOString();

  if (params.backupDir && conn.dbPath !== ":memory:") {
    const stamp = jetzt.replace(/[:.]/g, "-");
    createVerifiedBackup(conn.sqlite, path.join(params.backupDir, `vor-portal-rueck-${stamp}.sqlite`), {
      maxBackups: 15,
      prefix: "vor-portal-rueck-",
    });
  }

  return withImmediateTransaction(conn.sqlite, () => {
    const liveVerb = conn.db.select().from(portal_verbindung).where(eq(portal_verbindung.id, 1)).all()[0]!;
    if (paket.paket_nr <= liveVerb.letzte_rueck_nr) {
      throw new Fachfehler(
        `Replay-Schutz: Rück-Paket Nr. ${paket.paket_nr} wurde bereits verarbeitet (aktueller Stand: Nr. ${liveVerb.letzte_rueck_nr}).`,
        409,
        "PORTAL_PAKET_REPLAY",
      );
    }

    const einst = conn.db.select().from(schule_einstellung).limit(1).all()[0];
    if (einst?.schulnummer && paket.schulnummer && einst.schulnummer !== paket.schulnummer) {
      throw new Fachfehler(
        `Schulnummer des Rück-Pakets (${paket.schulnummer}) passt nicht zur Schule im Kern (${einst.schulnummer}).`,
        400,
        "PORTAL_SCHULNUMMER_FALSCH",
      );
    }

    const selbstauskunftAktiv = Boolean(einst?.selbstauskunft_aktiv);
    const bekanntePersonen = new Set(conn.db.select({ id: person.person_id }).from(person).all().map((p) => p.id));
    const bekannteFaecher = new Set(conn.db.select({ id: fach.fach_id }).from(fach).all().map((f) => f.id));
    const bekannteAufgaben = new Set(conn.db.select({ id: aufgabe.aufgabe_id }).from(aufgabe).all().map((a) => a.id));
    const bekannteLgs = new Set(
      conn.db.select({ id: lerngruppe.lerngruppe_id }).from(lerngruppe).all().map((l) => l.id),
    );
    const bekannteQuals = new Set(
      conn.db.select({ id: qualifikation.qualifikation_id }).from(qualifikation).all().map((q) => q.id),
    );

    const warnungen: string[] = [];
    let wuenscheGesetzt = 0;
    let wuenscheGeloescht = 0;
    let qualGesetzt = 0;
    let qualGeloescht = 0;
    let rueckmeldungenNeu = 0;
    let vereinbarungenBestaetigt = 0;
    let oidcKopplungen = 0;
    const betroffenePersonen = new Set<string>();

    // 1. Wünsche (Schutzklasse 2) — strikt nur bei aktivierter Selbstauskunft; Rückzug = echte Löschung!
    if (paket.wunsch_mutationen.length > 0 && !selbstauskunftAktiv) {
      warnungen.push(
        `${paket.wunsch_mutationen.length} Wunsch-Änderung(en) ignoriert, da der Schalter „Selbstauskunft“ im Kern ausgeschaltet ist.`,
      );
    } else {
      for (const m of paket.wunsch_mutationen) {
        if (!bekanntePersonen.has(m.person_id)) {
          warnungen.push(`Unbekannte Person in Wunsch-Mutation übersprungen.`);
          continue;
        }
        betroffenePersonen.add(m.person_id);
        if (m.aktion === "loeschen") {
          const del = conn.db
            .delete(wunsch)
            .where(and(eq(wunsch.wunsch_id, m.wunsch_id), eq(wunsch.person_id, m.person_id)))
            .run();
          if (del.changes > 0) wuenscheGeloescht += 1;
          continue;
        }

        const d = m.daten;
        if (d.fach_id && !bekannteFaecher.has(d.fach_id)) {
          warnungen.push(`Wunsch übersprungen: Fach nicht gefunden.`);
          continue;
        }
        if (d.aufgabe_id && !bekannteAufgaben.has(d.aufgabe_id)) {
          warnungen.push(`Wunsch übersprungen: Aufgabe nicht gefunden.`);
          continue;
        }
        if (d.lerngruppe_id && !bekannteLgs.has(d.lerngruppe_id)) {
          warnungen.push(`Wunsch übersprungen: Lerngruppe nicht gefunden.`);
          continue;
        }
        if (d.qualifikation_id && !bekannteQuals.has(d.qualifikation_id)) {
          warnungen.push(`Wunsch übersprungen: Qualifikation nicht gefunden.`);
          continue;
        }
        const maxVerfall = addYearsIso(d.erfasst_am, 2);
        const effektiverVerfall = d.verfaellt_am > maxVerfall ? maxVerfall : d.verfaellt_am;
        if (effektiverVerfall < heute) {
          continue; // bereits verfallen
        }

        // Bestehenden Wunsch derselben Person prüfen (fremde wunsch_id darf nie überschrieben werden!)
        const ex = conn.db.select().from(wunsch).where(eq(wunsch.wunsch_id, m.wunsch_id)).all()[0];
        if (ex && ex.person_id !== m.person_id) {
          warnungen.push(`Wunsch-ID-Konflikt mit anderer Person abgelehnt.`);
          continue;
        }

        const row = {
          wunsch_id: m.wunsch_id,
          person_id: m.person_id,
          fach_id: d.fach_id,
          aufgabe_id: d.aufgabe_id,
          lerngruppe_id: d.lerngruppe_id,
          qualifikation_id: d.qualifikation_id,
          richtung: d.richtung,
          stufe: d.stufe ?? null,
          jahrgang: d.jahrgang ?? null,
          stunden_von_ch: d.stunden_von_ch ?? null,
          stunden_bis_ch: d.stunden_bis_ch ?? null,
          ab_halbjahr: d.ab_halbjahr ?? null,
          text_inhalt: d.text_inhalt?.trim() || null,
          erfasst_am: d.erfasst_am,
          verfaellt_am: effektiverVerfall,
          sichtbar_fuer: d.sichtbar_fuer,
          erfasst_quelle: "Selbstauskunft",
          stand: heute,
        };

        if (ex) {
          conn.db.update(wunsch).set(row).where(eq(wunsch.wunsch_id, m.wunsch_id)).run();
        } else {
          conn.db.insert(wunsch).values(row).run();
        }
        wuenscheGesetzt += 1;
      }
    }

    // Automatischer Verfall abgelaufener Wünsche (echte Löschung)
    const verfallenDel = conn.db.delete(wunsch).where(lt(wunsch.verfaellt_am, heute)).run();
    const wuenscheVerfallenBereinigt = verfallenDel.changes;

    // 2. Selbst gemeldete Kenntnisse (Schutzklasse 2 — strikt nur erfasst_quelle = 'Selbstauskunft'!)
    if (paket.qualifikation_mutationen.length > 0 && !selbstauskunftAktiv) {
      warnungen.push(
        `${paket.qualifikation_mutationen.length} Kenntnis-Änderung(en) ignoriert, da „Selbstauskunft“ ausgeschaltet ist.`,
      );
    } else {
      for (const m of paket.qualifikation_mutationen) {
        if (!bekanntePersonen.has(m.person_id)) continue;
        betroffenePersonen.add(m.person_id);
        if (m.aktion === "loeschen") {
          const del = conn.db
            .delete(person_qualifikation)
            .where(
              and(
                eq(person_qualifikation.id, m.id),
                eq(person_qualifikation.person_id, m.person_id),
                eq(person_qualifikation.erfasst_quelle, "Selbstauskunft"),
              ),
            )
            .run();
          if (del.changes > 0) qualGeloescht += 1;
          continue;
        }
        if (!bekannteQuals.has(m.daten.qualifikation_id)) {
          warnungen.push(`Selbst gemeldete Kenntnis übersprungen: Qualifikation nicht im Katalog.`);
          continue;
        }
        const ex = conn.db
          .select()
          .from(person_qualifikation)
          .where(eq(person_qualifikation.id, m.id))
          .all()[0];
        if (ex && (ex.person_id !== m.person_id || ex.erfasst_quelle !== "Selbstauskunft")) {
          warnungen.push(`Formale Qualifikation darf durch Selbstauskunft nicht überschrieben werden.`);
          continue;
        }
        if (ex) {
          conn.db
            .update(person_qualifikation)
            .set({
              qualifikation_id: m.daten.qualifikation_id,
              erworben_am: m.daten.erworben_am ?? null,
              gueltig_bis: m.daten.gueltig_bis ?? null,
              stand: heute,
            })
            .where(eq(person_qualifikation.id, m.id))
            .run();
        } else {
          conn.db
            .insert(person_qualifikation)
            .values({
              id: m.id,
              person_id: m.person_id,
              qualifikation_id: m.daten.qualifikation_id,
              nachweis: "Selbstauskunft",
              erworben_am: m.daten.erworben_am ?? null,
              gueltig_bis: m.daten.gueltig_bis ?? null,
              erfasst_quelle: "Selbstauskunft",
              stand: heute,
            })
            .run();
        }
        qualGesetzt += 1;
      }
    }

    // 3. Rückmeldungen („Unstimmigkeit melden“, 4-Stationen-Ablauf, Schutzklasse 1)
    for (const r of paket.rueckmeldungen) {
      if (!bekanntePersonen.has(r.person_id)) continue;
      betroffenePersonen.add(r.person_id);
      const ex = conn.db
        .select({ id: rueckmeldung.rueckmeldung_id })
        .from(rueckmeldung)
        .where(eq(rueckmeldung.rueckmeldung_id, r.rueckmeldung_id))
        .all()[0];
      if (ex) continue;
      conn.db
        .insert(rueckmeldung)
        .values({
          rueckmeldung_id: r.rueckmeldung_id,
          person_id: r.person_id,
          bezug_typ: r.bezug_typ,
          bezug_id: r.bezug_id,
          text_inhalt: r.text_inhalt.trim(),
          status: "offen",
          antwort_text: null,
          erstellt_am: r.erstellt_am,
          erledigt_am: null,
        })
        .run();
      rueckmeldungenNeu += 1;
    }

    // 4. Vereinbarungs-Bestätigungen (Klasse 3: streng gegen aktuellen inhalt_hash prüfen!)
    for (const b of paket.vereinbarung_bestaetigungen) {
      const v = conn.db
        .select()
        .from(vereinbarung)
        .where(eq(vereinbarung.vereinbarung_id, b.vereinbarung_id))
        .all()[0];
      if (!v || v.person_id !== b.person_id) {
        warnungen.push(`Vereinbarungs-Bestätigung übersprungen: Datensatz nicht gefunden oder falsche Person.`);
        continue;
      }
      betroffenePersonen.add(b.person_id);
      const aktuellerHash =
        v.inhalt_hash ||
        berechneVereinbarungInhaltHash({
          person_id: v.person_id,
          aufgabe_id: v.aufgabe_id,
          ziel: v.ziel,
          unterstuetzung: v.unterstuetzung,
          termin: v.termin,
          status: v.status,
          gespraech_am: v.gespraech_am,
          ruecksprache_bis: v.ruecksprache_bis,
        });
      if (aktuellerHash !== b.inhalt_hash) {
        warnungen.push(
          `VEREINBARUNG_GEAENDERT_NEU_BESTAETIGEN: Eine Vereinbarung wurde nach dem letzten Portal-Abgleich im Kern geändert und benötigt nach erneutem Abgleich eine frische Bestätigung.`,
        );
        continue;
      }
      conn.db
        .update(vereinbarung)
        .set({
          lk_bestaetigt_am: b.bestaetigt_am,
          von_beiden_bestaetigt: Boolean(v.sl_bestaetigt_am),
          stand: heute,
        })
        .where(eq(vereinbarung.vereinbarung_id, v.vereinbarung_id))
        .run();
      vereinbarungenBestaetigt += 1;
    }

    // 5. OIDC-Erstkopplungen (über geprüften Einmal-Kopplungscode)
    for (const k of paket.oidc_kopplungen) {
      if (!bekanntePersonen.has(k.person_id)) continue;
      const codeRow = conn.db
        .select()
        .from(portal_kopplungscode)
        .where(
          and(
            eq(portal_kopplungscode.code_hash, k.code_hash),
            eq(portal_kopplungscode.person_id, k.person_id),
          ),
        )
        .all()[0];
      if (!codeRow || codeRow.eingeloest_am || codeRow.gueltig_bis < heute) {
        warnungen.push(`OIDC-Kopplung abgelehnt: Kopplungscode ungültig, abgelaufen oder bereits eingelöst.`);
        continue;
      }
      // Prüfen, ob derselbe oidc_sub bereits an eine andere Person gebunden ist
      const fremdSub = conn.db
        .select()
        .from(person_extern)
        .where(and(eq(person_extern.quelle, "OIDC"), eq(person_extern.oidc_sub, k.oidc_sub)))
        .all()
        .find((r) => r.person_id !== k.person_id);
      if (fremdSub) {
        warnungen.push(`OIDC-Kopplung abgelehnt: Dieses OIDC-Konto ist bereits einer anderen Person zugeordnet.`);
        continue;
      }

      betroffenePersonen.add(k.person_id);
      conn.db
        .update(portal_kopplungscode)
        .set({ eingeloest_am: k.gekoppelt_am })
        .where(eq(portal_kopplungscode.code_id, codeRow.code_id))
        .run();

      const exExt = conn.db
        .select()
        .from(person_extern)
        .where(and(eq(person_extern.person_id, k.person_id), eq(person_extern.quelle, "OIDC")))
        .all()[0];
      if (exExt) {
        conn.db
          .update(person_extern)
          .set({ extern_id: k.provider_id, oidc_sub: k.oidc_sub })
          .where(and(eq(person_extern.person_id, k.person_id), eq(person_extern.quelle, "OIDC")))
          .run();
      } else {
        conn.db
          .insert(person_extern)
          .values({
            person_id: k.person_id,
            quelle: "OIDC",
            extern_id: k.provider_id,
            gu_id: null,
            oidc_sub: k.oidc_sub,
          })
          .run();
      }
      oidcKopplungen += 1;
    }

    conn.db
      .update(portal_verbindung)
      .set({
        letzte_rueck_nr: paket.paket_nr,
        letzter_import_am: jetzt,
        aktualisiert_am: jetzt,
      })
      .where(eq(portal_verbindung.id, 1))
      .run();

    // Ausschließlich Metadaten ins Paket-Log (NIEMALS Schutzklasse-2/3-Klartext!)
    conn.db
      .insert(portal_paket_log)
      .values({
        eintrag_id: newId("PPL"),
        richtung: "rueck",
        paket_nr: paket.paket_nr,
        paket_sha256: umschlag.paket_sha256,
        personen_anzahl: betroffenePersonen.size,
        uebertragungsweg: params.uebertragungsweg ?? "datei",
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
      })
      .run();

    return {
      ok: true as const,
      paket_nr: paket.paket_nr,
      wuensche_gesetzt: wuenscheGesetzt,
      wuensche_geloescht: wuenscheGeloescht,
      wuensche_verfallen_bereinigt: wuenscheVerfallenBereinigt,
      qualifikationen_gesetzt: qualGesetzt,
      qualifikationen_geloescht: qualGeloescht,
      rueckmeldungen_neu: rueckmeldungenNeu,
      vereinbarungen_bestaetigt: vereinbarungenBestaetigt,
      oidc_kopplungen: oidcKopplungen,
      warnungen,
    };
  });
}

// ---------------------------------------------------------------------------
// Vereinbarungen (Schutzklasse 3 – Schulleitungsseite im Kern)
// ---------------------------------------------------------------------------

export interface VereinbarungDetailRec {
  vereinbarung_id: string;
  person_id: string;
  aufgabe_id: string;
  aufgabe_bezeichnung: string;
  ziel: string;
  unterstuetzung: string;
  termin: string | null;
  status: string;
  gespraech_am: string;
  sl_bestaetigt_am: string | null;
  lk_bestaetigt_am: string | null;
  von_beiden_bestaetigt: boolean;
  ruecksprache_bis: string | null;
  inhalt_hash: string;
  version: number;
}

export function listeVereinbarungenFuerPerson(
  conn: FachwerkConnection,
  personId: string,
): VereinbarungDetailRec[] {
  const aufgaben = new Map(
    conn.db.select({ id: aufgabe.aufgabe_id, bez: aufgabe.bezeichnung }).from(aufgabe).all().map((a) => [a.id, a.bez]),
  );
  return conn.db
    .select()
    .from(vereinbarung)
    .where(eq(vereinbarung.person_id, personId))
    .all()
    .map((v) => ({
      vereinbarung_id: v.vereinbarung_id,
      person_id: v.person_id,
      aufgabe_id: v.aufgabe_id,
      aufgabe_bezeichnung: aufgaben.get(v.aufgabe_id) ?? v.aufgabe_id,
      ziel: v.ziel,
      unterstuetzung: v.unterstuetzung,
      termin: v.termin,
      status: v.status,
      gespraech_am: v.gespraech_am,
      sl_bestaetigt_am: v.sl_bestaetigt_am,
      lk_bestaetigt_am: v.lk_bestaetigt_am,
      von_beiden_bestaetigt: Boolean(v.von_beiden_bestaetigt),
      ruecksprache_bis: v.ruecksprache_bis,
      inhalt_hash: v.inhalt_hash,
      version: v.version,
    }))
    .sort((a, b) => b.gespraech_am.localeCompare(a.gespraech_am));
}

/**
 * Legt eine Vereinbarung (Klasse 3) an oder bearbeitet sie seitens der Schulleitung.
 * - Die Schulleitung kann `lk_bestaetigt_am` / `von_beiden_bestaetigt` NIEMALS einseitig setzen.
 * - Jede inhaltliche Änderung setzt eine bestehende Lehrkraft-Bestätigung automatisch zurück.
 * - Das Änderungsprotokoll speichert KEINEN Klartext von `ziel` oder `unterstuetzung`.
 */
export function speichereVereinbarung(
  conn: FachwerkConnection,
  params: {
    vereinbarung_id?: string;
    person_id: string;
    aufgabe_id: string;
    ziel: string;
    unterstuetzung: string;
    termin: string | null;
    status: "offen" | "erreicht" | "beendet";
    gespraech_am: string;
    ruecksprache_bis: string | null;
    expected_version?: number;
    benutzer_kennung: string;
  },
): { vereinbarung_id: string; version: number; bestaetigung_zurueckgesetzt: boolean } {
  const ziel = params.ziel.trim();
  const unterstuetzung = params.unterstuetzung.trim();
  if (!ziel || ziel.length > 1000) {
    throw new Fachfehler("Ziel der Vereinbarung muss zwischen 1 und 1000 Zeichen lang sein.", 400);
  }
  if (!unterstuetzung || unterstuetzung.length > 120) {
    throw new Fachfehler("Unterstützung muss angegeben werden.", 400);
  }
  if (!istGueltigesIsoDatum(params.gespraech_am)) {
    throw new Fachfehler(`Ungültiges Gesprächsdatum: ${params.gespraech_am}`, 400);
  }
  if (params.termin !== null && !istGueltigesIsoDatum(params.termin)) {
    throw new Fachfehler(`Ungültiger Termin: ${params.termin}`, 400);
  }
  if (params.ruecksprache_bis !== null && !istGueltigesIsoDatum(params.ruecksprache_bis)) {
    throw new Fachfehler(`Ungültiges Rücksprache-Datum: ${params.ruecksprache_bis}`, 400);
  }

  const jetzt = new Date().toISOString();
  const stand = lokalesDatumDe();

  return withImmediateTransaction(conn.sqlite, () => {
    const p = conn.db.select().from(person).where(eq(person.person_id, params.person_id)).all()[0];
    if (!p || p.ist_platzhalter) {
      throw new Fachfehler(`Person nicht gefunden: ${params.person_id}`, 404);
    }
    const a = conn.db.select().from(aufgabe).where(eq(aufgabe.aufgabe_id, params.aufgabe_id)).all()[0];
    if (!a) {
      throw new Fachfehler(`Aufgabe nicht gefunden: ${params.aufgabe_id}`, 404);
    }

    const newHash = berechneVereinbarungInhaltHash({
      person_id: params.person_id,
      aufgabe_id: params.aufgabe_id,
      ziel,
      unterstuetzung,
      termin: params.termin,
      status: params.status,
      gespraech_am: params.gespraech_am,
      ruecksprache_bis: params.ruecksprache_bis,
    });

    if (params.vereinbarung_id) {
      const alt = conn.db
        .select()
        .from(vereinbarung)
        .where(eq(vereinbarung.vereinbarung_id, params.vereinbarung_id))
        .all()[0];
      if (!alt) {
        throw new Fachfehler(`Vereinbarung nicht gefunden: ${params.vereinbarung_id}`, 404);
      }
      if (alt.person_id !== params.person_id) {
        throw new Fachfehler("Die Person einer bestehenden Vereinbarung kann nicht gewechselt werden.", 400);
      }
      if (params.expected_version !== undefined && alt.version !== params.expected_version) {
        throw new Fachfehler(
          "Die Vereinbarung wurde zwischenzeitlich bearbeitet. Bitte neu laden.",
          409,
          "VERSION_KONFLIKT",
        );
      }

      const geaendert = alt.inhalt_hash !== newHash;
      const nextLkBest = geaendert ? null : alt.lk_bestaetigt_am;
      const nextBeide = geaendert ? false : Boolean(alt.von_beiden_bestaetigt);
      const nextVersion = alt.version + 1;

      conn.db
        .update(vereinbarung)
        .set({
          aufgabe_id: params.aufgabe_id,
          ziel,
          unterstuetzung,
          termin: params.termin,
          status: params.status,
          gespraech_am: params.gespraech_am,
          ruecksprache_bis: params.ruecksprache_bis,
          sl_bestaetigt_am: jetzt,
          lk_bestaetigt_am: nextLkBest,
          von_beiden_bestaetigt: nextBeide,
          inhalt_hash: newHash,
          version: nextVersion,
          stand,
        })
        .where(eq(vereinbarung.vereinbarung_id, alt.vereinbarung_id))
        .run();

      // Datenschutz (B5 4.3): KEIN Klartext der Vereinbarung (Klasse 3) im Änderungsprotokoll!
      conn.db
        .insert(aenderungsprotokoll)
        .values({
          log_id: newId("LOG"),
          zeitpunkt: jetzt,
          benutzer_kennung: params.benutzer_kennung,
          tabelle: "vereinbarung",
          datensatz_id: alt.vereinbarung_id,
          aktion: "vereinbarung_aktualisiert",
          alt_wert_json: JSON.stringify({ status: alt.status, von_beiden_bestaetigt: Boolean(alt.von_beiden_bestaetigt) }),
          neu_wert_json: JSON.stringify({ status: params.status, von_beiden_bestaetigt: nextBeide }),
        })
        .run();

      return {
        vereinbarung_id: alt.vereinbarung_id,
        version: nextVersion,
        bestaetigung_zurueckgesetzt: geaendert && Boolean(alt.lk_bestaetigt_am),
      };
    }

    const vid = newId("VER");
    conn.db
      .insert(vereinbarung)
      .values({
        vereinbarung_id: vid,
        person_id: params.person_id,
        aufgabe_id: params.aufgabe_id,
        ziel,
        unterstuetzung,
        termin: params.termin,
        status: params.status,
        gespraech_am: params.gespraech_am,
        sl_bestaetigt_am: jetzt,
        lk_bestaetigt_am: null,
        von_beiden_bestaetigt: false,
        ruecksprache_bis: params.ruecksprache_bis,
        inhalt_hash: newHash,
        version: 1,
        erfasst_quelle: "Gespräch",
        stand,
      })
      .run();

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "vereinbarung",
        datensatz_id: vid,
        aktion: "vereinbarung_angelegt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ status: params.status, von_beiden_bestaetigt: false }),
      })
      .run();

    return { vereinbarung_id: vid, version: 1, bestaetigung_zurueckgesetzt: false };
  });
}

export function loescheVereinbarung(
  conn: FachwerkConnection,
  params: { vereinbarung_id: string; benutzer_kennung: string },
): { ok: boolean } {
  const jetzt = new Date().toISOString();
  return withImmediateTransaction(conn.sqlite, () => {
    const alt = conn.db
      .select({ id: vereinbarung.vereinbarung_id, status: vereinbarung.status })
      .from(vereinbarung)
      .where(eq(vereinbarung.vereinbarung_id, params.vereinbarung_id))
      .all()[0];
    if (!alt) {
      throw new Fachfehler(`Vereinbarung nicht gefunden: ${params.vereinbarung_id}`, 404);
    }
    conn.db.delete(vereinbarung).where(eq(vereinbarung.vereinbarung_id, alt.id)).run();
    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "vereinbarung",
        datensatz_id: alt.id,
        aktion: "vereinbarung_geloescht",
        alt_wert_json: JSON.stringify({ status: alt.status }),
        neu_wert_json: null,
      })
      .run();
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Rückmeldungen („Unstimmigkeit melden“, 4-Stationen-Ablauf, Schutzklasse 1)
// ---------------------------------------------------------------------------

export interface RueckmeldungDetailRec {
  rueckmeldung_id: string;
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
  bezug_typ: string;
  bezug_id: string;
  text_inhalt: string;
  status: string;
  antwort_text: string | null;
  erstellt_am: string;
  erledigt_am: string | null;
}

export function listeRueckmeldungen(
  conn: FachwerkConnection,
  filter?: { person_id?: string; nur_offen?: boolean },
): RueckmeldungDetailRec[] {
  const personen = new Map(
    conn.db
      .select({
        id: person.person_id,
        kuerzel: person.kuerzel,
        name: person.name,
        vorname: person.vorname,
      })
      .from(person)
      .all()
      .map((p) => [p.id, p]),
  );

  return conn.db
    .select()
    .from(rueckmeldung)
    .all()
    .filter((r) => (!filter?.person_id || r.person_id === filter.person_id))
    .filter((r) => (!filter?.nur_offen || r.status === "offen"))
    .map((r) => {
      const p = personen.get(r.person_id);
      return {
        rueckmeldung_id: r.rueckmeldung_id,
        person_id: r.person_id,
        kuerzel: p?.kuerzel ?? r.person_id,
        name: p?.name ?? r.person_id,
        vorname: p?.vorname ?? "",
        bezug_typ: r.bezug_typ,
        bezug_id: r.bezug_id,
        text_inhalt: r.text_inhalt,
        status: r.status,
        antwort_text: r.antwort_text,
        erstellt_am: r.erstellt_am,
        erledigt_am: r.erledigt_am,
      };
    })
    .sort((a, b) => {
      if (a.status === "offen" && b.status !== "offen") return -1;
      if (a.status !== "offen" && b.status === "offen") return 1;
      return b.erstellt_am.localeCompare(a.erstellt_am);
    });
}

/**
 * Station 3 des 4-Stationen-Ablaufs: Schulleitung beantwortet eine Rückmeldung aus dem Portal.
 * Bei Status `im_svws_berichtigen` wird automatisch ein Eintrag für die Sekretariatsliste
 * „Im SVWS zu berichtigen“ angelegt (UI/UX-Konzept 4.5).
 */
export function beantworteRueckmeldung(
  conn: FachwerkConnection,
  params: {
    rueckmeldung_id: string;
    status: "im_svws_berichtigen" | "im_werkzeug_berichtigt" | "bestaetigt";
    antwort_text: string;
    plan_id?: string | null;
    benutzer_kennung: string;
  },
): { ok: boolean; svws_berichtigung_id: string | null } {
  const antwort = params.antwort_text.trim();
  if (!antwort || antwort.length > 600) {
    throw new Fachfehler("Bitte eine kurze Antwort (1 bis 600 Zeichen) eintragen.", 400);
  }
  const jetzt = new Date().toISOString();

  return withImmediateTransaction(conn.sqlite, () => {
    const rm = conn.db
      .select()
      .from(rueckmeldung)
      .where(eq(rueckmeldung.rueckmeldung_id, params.rueckmeldung_id))
      .all()[0];
    if (!rm) {
      throw new Fachfehler(`Rückmeldung nicht gefunden: ${params.rueckmeldung_id}`, 404);
    }

    const p = conn.db.select().from(person).where(eq(person.person_id, rm.person_id)).all()[0];

    conn.db
      .update(rueckmeldung)
      .set({
        status: params.status,
        antwort_text: antwort,
        erledigt_am: jetzt,
      })
      .where(eq(rueckmeldung.rueckmeldung_id, rm.rueckmeldung_id))
      .run();

    let berId: string | null = null;
    if (params.status === "im_svws_berichtigen") {
      // Aktiven Planstand ermitteln, falls keiner übergeben wurde
      const zielPlanId =
        params.plan_id ??
        conn.db
          .select({ id: planstand.plan_id, art: planstand.art, hj: planstand.halbjahr })
          .from(planstand)
          .all()
          .filter((x) => x.art === "gültig")
          .sort((a, b) => b.hj.localeCompare(a.hj))[0]?.id ??
        null;

      const schluessel = `RM_${rm.rueckmeldung_id}`;
      const existingBer = conn.db
        .select()
        .from(svws_berichtigung)
        .where(eq(svws_berichtigung.schluessel, schluessel))
        .all()[0];

      const berText = `Rückmeldung ${p?.kuerzel ?? rm.person_id} (${rm.bezug_typ}): ${antwort}`;
      if (existingBer) {
        conn.db
          .update(svws_berichtigung)
          .set({
            status: "offen",
            text_inhalt: berText,
            erledigt_am: null,
            erledigt_von: null,
          })
          .where(eq(svws_berichtigung.berichtigung_id, existingBer.berichtigung_id))
          .run();
        berId = existingBer.berichtigung_id;
      } else {
        berId = newId("BER");
        conn.db
          .insert(svws_berichtigung)
          .values({
            berichtigung_id: berId,
            plan_id: zielPlanId,
            schluessel,
            code: "RUECKMELDUNG_KOLLEGIUM",
            text_inhalt: berText,
            bezug: p?.kuerzel ?? rm.bezug_id,
            quelle: "Rueckmeldung",
            status: "offen",
            erstellt_am: jetzt,
            erledigt_am: null,
            erledigt_von: null,
            notiz: null,
          })
          .run();
      }
    }

    conn.db
      .insert(aenderungsprotokoll)
      .values({
        log_id: newId("LOG"),
        zeitpunkt: jetzt,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "rueckmeldung",
        datensatz_id: rm.rueckmeldung_id,
        aktion: "rueckmeldung_beantwortet",
        alt_wert_json: JSON.stringify({ status: rm.status }),
        neu_wert_json: JSON.stringify({ status: params.status, svws_berichtigung_id: berId }),
      })
      .run();

    return { ok: true, svws_berichtigung_id: berId };
  });
}
