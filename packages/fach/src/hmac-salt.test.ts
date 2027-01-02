import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { ImportPaketV1Schema, openFachwerkDb, type ImportPaketV1 } from "@fachwerk/schema";
import { erstelleImportPruefliste, uebernehmeImportPaket } from "./import-service.ts";

const PLAN_ID = "2026/27-1";
const BASIS = "KV_301_3_PUK";

function saltFingerabdruck(salt: string): string {
  return crypto
    .createHash("sha256")
    .update(`fachwerk-bf-salt-fp-v1:${salt.trim()}`, "utf-8")
    .digest("hex")
    .slice(0, 16);
}

function hmacBloom(klassenId: number, fachId: number, sids: number[], salt: string): string {
  const bytes = new Uint8Array(16);
  const key = Buffer.from(salt.trim(), "utf-8");
  for (const sid of sids) {
    const mac = crypto
      .createHmac("sha256", key)
      .update(`fachwerk-tg-v1|${klassenId}|${fachId}|${sid}`, "utf-8")
      .digest();
    for (let k = 0; k < 4; k++) {
      const bit = mac[k]! & 0x7f;
      bytes[bit >> 3]! |= 1 << (bit & 7);
    }
  }
  return Buffer.from(bytes).toString("hex");
}

function fnvBloom(klassenId: number, fachId: number, sids: number[]): string {
  const bytes = new Uint8Array(16);
  const seeds = [0x811c9dc5, 0x9e3779b1, 0x85ebca77];
  for (const sid of sids) {
    const token = `${klassenId}:${fachId}:${sid}`;
    for (const seed of seeds) {
      let h = seed >>> 0;
      for (let i = 0; i < token.length; i++) {
        h ^= token.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      const bit = h & 127;
      bytes[bit >> 3]! |= 1 << (bit & 7);
    }
  }
  return Buffer.from(bytes).toString("hex");
}

function bauePaket(opts: {
  tg1: { key?: string; lehrerId: number; bf: string; sus: number };
  tg2: { key?: string; lehrerId: number; bf: string; sus: number };
  bfVersion?: "v0" | "hmac-v1";
  saltFingerprint?: string;
}): ImportPaketV1 {
  const jeLehrer: Record<string, number> = {};
  for (const tg of [opts.tg1, opts.tg2]) {
    jeLehrer[String(tg.lehrerId)] = (jeLehrer[String(tg.lehrerId)] ?? 0) + 400;
  }
  const basis = {
    format: "fachwerk-import.v1" as const,
    erzeugt_am: "2026-10-15T10:00:00.000Z",
    extraktor_version: "0.1.0",
    schule: {
      schulnummer: "999002",
      schulform: "GY",
      bezeichnung: "Test-Gymnasium HMAC",
      svws_revision: 70,
      is_tainted: false,
    },
    abschnitt: {
      svws_abschnitt_id: 10,
      schuljahr: "2026/27",
      halbjahr: PLAN_ID,
      gilt_ab: "2026-08-01",
      gilt_bis: "2027-01-31",
    },
    profil: "klassisch" as const,
    ...(opts.bfVersion ? { teilgruppen_bf_version: opts.bfVersion } : {}),
    ...(opts.saltFingerprint ? { teilgruppen_bf_salt_fingerprint: opts.saltFingerprint } : {}),
    faecher: [
      {
        svws_id: 3,
        fach_krz: "F6",
        statistik_krz: "F6",
        bezeichnung: "Französisch ab Jg. 6",
        faechergruppe: "I",
        sichtbar: true,
      },
    ],
    personen: [
      {
        svws_id: 101,
        gu_id: "gu-101",
        kuerzel: "HOF",
        name: "Hoffmann",
        vorname: "Alex",
        person_typ: "LEHRKRAFT" as const,
        amt: "OStR",
        status: "Lebenszeit",
        eintritt_schule: "2010-08-01",
        abgang_vollzogen: null,
        abgang_grund: null,
        sichtbar: true,
      },
      {
        svws_id: 102,
        gu_id: "gu-102",
        kuerzel: "DEM",
        name: "Demir",
        vorname: "Derya",
        person_typ: "LEHRKRAFT" as const,
        amt: "StR",
        status: "Lebenszeit",
        eintritt_schule: "2014-08-01",
        abgang_vollzogen: null,
        abgang_grund: null,
        sichtbar: true,
      },
      {
        svws_id: 103,
        gu_id: "gu-103",
        kuerzel: "KRA",
        name: "Krause",
        vorname: "Kim",
        person_typ: "LEHRKRAFT" as const,
        amt: "StR",
        status: "Lebenszeit",
        eintritt_schule: "2018-08-01",
        abgang_vollzogen: null,
        abgang_grund: null,
        sichtbar: true,
      },
      {
        svws_id: 104,
        gu_id: "gu-104",
        kuerzel: "NOV",
        name: "Novak",
        vorname: "Nils",
        person_typ: "LEHRKRAFT" as const,
        amt: "StR",
        status: "Lebenszeit",
        eintritt_schule: "2020-08-01",
        abgang_vollzogen: null,
        abgang_grund: null,
        sichtbar: true,
      },
    ],
    kapazitaeten: [101, 102, 103, 104].map((id) => ({
      svws_lehrer_id: id,
      einheit: "Unterrichtsstunden" as const,
      umfang_ch: 2550,
      ermaessigung_ch: 0,
      abwesenheit_ch: 0,
      mehrleistung_ch: 0,
      einsatzstatus: "nur hier tätig" as const,
      stammschul_nr: "999002",
      rechtsverhaeltnis: "L",
      beschaeftigungsart: "V",
      svws_pflicht_soll_ch: 2550,
    })),
    qualifikationen: [],
    jahrgaenge: [
      {
        jahrgang: "07",
        sek_stufe: "Sek I" as const,
        schuelerzahl: opts.tg1.sus + opts.tg2.sus,
        zuege: 1,
        klassen: [{ svws_klasse_id: 301, klassen_kuerzel: "07a", vklasse_kuerzel: "06a" }],
      },
    ],
    klassenleitungen: [],
    lerngruppen: [
      {
        svws_key: opts.tg1.key ?? `${BASIS}_TG_1`,
        fach_statistik_krz: "F6",
        fach_krz: "F6",
        stufe: "Sek I" as const,
        jahrgang: "07",
        bezeichnung: "07a",
        kursart: "Klassenverband",
        wochenstunden_ch: 400,
        schuelerzahl: opts.tg1.sus,
        gilt_in: "beide" as const,
        kooperation: "nein" as const,
        schiene: null,
        svws_kurzbez: null,
        klassen_kuerzel: "07a",
        teilgruppen_bf: opts.tg1.bf,
        zuteilungen: [
          {
            svws_lehrer_id: opts.tg1.lehrerId,
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            doppelbesetzung: false,
          },
        ],
      },
      {
        svws_key: opts.tg2.key ?? `${BASIS}_TG_2`,
        fach_statistik_krz: "F6",
        fach_krz: "F6",
        stufe: "Sek I" as const,
        jahrgang: "07",
        bezeichnung: "07a",
        kursart: "Klassenverband",
        wochenstunden_ch: 400,
        schuelerzahl: opts.tg2.sus,
        gilt_in: "beide" as const,
        kooperation: "nein" as const,
        schiene: null,
        svws_kurzbez: null,
        klassen_kuerzel: "07a",
        teilgruppen_bf: opts.tg2.bf,
        zuteilungen: [
          {
            svws_lehrer_id: opts.tg2.lehrerId,
            wochenstunden_ch: 400,
            deputat_stunden_ch: 400,
            doppelbesetzung: false,
          },
        ],
      },
    ],
    anrechnungen: [],
    funktionen: [],
    summenprobe_quelle: {
      unterricht_deputat_gesamt_ch: 800,
      anrechnung_gesamt_ohne_945_ch: 0,
      je_lehrer_unterricht_ch: jeLehrer,
      je_lehrer_anrechnung_ch: {},
    },
    warnungen: [],
  };

  const paketSha = crypto.createHash("sha256").update(JSON.stringify(basis), "utf-8").digest("hex");
  return ImportPaketV1Schema.parse({ ...basis, paket_sha256: paketSha });
}

function ladeZuordnung(conn: ReturnType<typeof openFachwerkDb>) {
  return conn.sqlite
    .prepare(
      `SELECT l.lerngruppe_id, l.svws_lerngruppe_id, z.person_id
       FROM lerngruppe l
       JOIN zuteilung z ON z.lerngruppe_id = l.lerngruppe_id
       WHERE l.plan_id = ? AND z.zeilenart = 'importiert' AND z.doppelbesetzung = 0
       ORDER BY l.lerngruppe_id`,
    )
    .all(PLAN_ID) as Array<{ lerngruppe_id: string; svws_lerngruppe_id: string; person_id: string }>;
}

describe("Z3 – Schulspezifischer HMAC-Salt im Importpaket & Import-Service", () => {
  it("ImportPaketV1Schema erzwingt Konsistenz zwischen teilgruppen_bf_version und teilgruppen_bf_salt_fingerprint", () => {
    const saltA = "SchulSalt-Schema-Test-2026!";
    const fpA = saltFingerabdruck(saltA);
    const bf1 = hmacBloom(301, 3, [1, 2, 3], saltA);
    const bf2 = hmacBloom(301, 3, [4, 5, 6], saltA);

    const basisGueltig = bauePaket({
      tg1: { lehrerId: 101, bf: bf1, sus: 3 },
      tg2: { lehrerId: 102, bf: bf2, sus: 3 },
      bfVersion: "hmac-v1",
      saltFingerprint: fpA,
    });
    expect(ImportPaketV1Schema.safeParse(basisGueltig).success).toBe(true);

    // Abwärtskompatibel: weder Version noch Fingerabdruck
    const ohneMeta = { ...basisGueltig };
    delete ohneMeta.teilgruppen_bf_version;
    delete ohneMeta.teilgruppen_bf_salt_fingerprint;
    expect(ImportPaketV1Schema.safeParse(ohneMeta).success).toBe(true);

    // v0 ohne Fingerabdruck -> gültig
    expect(
      ImportPaketV1Schema.safeParse({
        ...ohneMeta,
        teilgruppen_bf_version: "v0",
      }).success,
    ).toBe(true);

    // hmac-v1 ohne Fingerabdruck -> abgewiesen
    expect(
      ImportPaketV1Schema.safeParse({
        ...ohneMeta,
        teilgruppen_bf_version: "hmac-v1",
      }).success,
    ).toBe(false);

    // v0 mit Fingerabdruck -> abgewiesen
    expect(
      ImportPaketV1Schema.safeParse({
        ...ohneMeta,
        teilgruppen_bf_version: "v0",
        teilgruppen_bf_salt_fingerprint: fpA,
      }).success,
    ).toBe(false);

    // Fehlende Version mit Fingerabdruck -> abgewiesen
    expect(
      ImportPaketV1Schema.safeParse({
        ...ohneMeta,
        teilgruppen_bf_salt_fingerprint: fpA,
      }).success,
    ).toBe(false);

    // Ungültiges Fingerabdruck-Format (Großbuchstaben / falsche Länge) -> abgewiesen
    expect(
      ImportPaketV1Schema.safeParse({
        ...ohneMeta,
        teilgruppen_bf_version: "hmac-v1",
        teilgruppen_bf_salt_fingerprint: fpA.toUpperCase(),
      }).success,
    ).toBe(false);
  });

  it("gleicher hmac-v1-Salt hält Teilgruppen-IDs und geplante Vorschläge auch bei Lehrkraftwechsel stabil", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const saltA = "SchulSalt-Stabil-2026-Alpha!";
      const fpA = saltFingerabdruck(saltA);
      const gruppe1Sus = [10, 11, 12, 13, 14, 15];
      const gruppe2Sus = [20, 21, 22, 23, 24, 25];

      // Erstimport mit hmac-v1 (HOF -> Gruppe 1, DEM -> Gruppe 2)
      const pkt1 = bauePaket({
        tg1: { lehrerId: 101, bf: hmacBloom(301, 3, gruppe1Sus, saltA), sus: gruppe1Sus.length },
        tg2: { lehrerId: 102, bf: hmacBloom(301, 3, gruppe2Sus, saltA), sus: gruppe2Sus.length },
        bfVersion: "hmac-v1",
        saltFingerprint: fpA,
      });
      uebernehmeImportPaket(conn, pkt1, { uebungsdaten: true });

      const stand1 = ladeZuordnung(conn);
      const lg1 = stand1.find((r) => r.person_id === "P_SVWS_101")!;
      const lg2 = stand1.find((r) => r.person_id === "P_SVWS_102")!;
      expect(lg1.svws_lerngruppe_id).toBe(`${BASIS}_TG_1|BF1:${fpA}:${hmacBloom(301, 3, gruppe1Sus, saltA)}`);
      expect(lg2.svws_lerngruppe_id).toBe(`${BASIS}_TG_2|BF1:${fpA}:${hmacBloom(301, 3, gruppe2Sus, saltA)}`);

      // Fachschafts-Vorschlag an Gruppe 1 hängen
      conn.sqlite
        .prepare(
          `INSERT INTO zuteilung (lerngruppe_id, person_id, ebene, gilt_ab, gilt_bis, wochenstunden_ch, deputat_stunden_ch, doppelbesetzung, zeilenart, erfasst_quelle, stand)
           VALUES (?, 'P_SVWS_103', 'Vorschlag der Fachschaft', '2026-08-01', '2027-01-31', 400, 400, 0, 'geplant', 'Fachschaft', '2026-10-15')`,
        )
        .run(lg1.lerngruppe_id);

      // Folgeimport: gleicher Salt A, Slots gekippt (Gruppe 2 steht nun auf _TG_1) + Lehrkraftwechsel (KRA auf Gruppe 1, NOV auf Gruppe 2) + 1 Schülerwechsel je Gruppe
      const gruppe1Neu = [10, 11, 12, 13, 14, 99];
      const gruppe2Neu = [20, 21, 22, 23, 24, 98];
      const pkt2 = bauePaket({
        tg1: { key: `${BASIS}_TG_1`, lehrerId: 104, bf: hmacBloom(301, 3, gruppe2Neu, saltA), sus: gruppe2Neu.length },
        tg2: { key: `${BASIS}_TG_2`, lehrerId: 103, bf: hmacBloom(301, 3, gruppe1Neu, saltA), sus: gruppe1Neu.length },
        bfVersion: "hmac-v1",
        saltFingerprint: fpA,
      });

      const pruef2 = erstelleImportPruefliste(conn.db, pkt2);
      expect(pruef2.zur_kenntnis.some((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT")).toBe(false);
      expect(pruef2.zu_entscheiden.some((w) => w.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(false);

      uebernehmeImportPaket(conn, pkt2, { uebungsdaten: true });
      const stand2 = ladeZuordnung(conn);
      // Gruppe 1 (jetzt KRA = 103) behält exakt lg1.lerngruppe_id; Gruppe 2 (jetzt NOV = 104) behält lg2.lerngruppe_id!
      expect(stand2.find((r) => r.person_id === "P_SVWS_103")?.lerngruppe_id).toBe(lg1.lerngruppe_id);
      expect(stand2.find((r) => r.person_id === "P_SVWS_104")?.lerngruppe_id).toBe(lg2.lerngruppe_id);
      expect(stand2.find((r) => r.person_id === "P_SVWS_103")?.svws_lerngruppe_id).toContain(`|BF1:${fpA}:`);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Salt-Wechsel (Salt A -> Salt B) unterbindet Jaccard-Fehlzuordnung, fällt sauber auf Lehrkraft zurück und meldet TEILGRUPPEN_SALT_GEWECHSELT", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const saltA = "SchulSalt-Alt-Alpha-2026!!";
      const saltB = "SchulSalt-Neu-Bravo-2026!!";
      const fpA = saltFingerabdruck(saltA);
      const fpB = saltFingerabdruck(saltB);
      const bfAlt1 = hmacBloom(301, 3, [10, 11, 12, 13, 14], saltA);
      const bfAlt2 = hmacBloom(301, 3, [20, 21, 22, 23, 24], saltA);

      // Erstimport mit Salt A (HOF -> TG_1, DEM -> TG_2)
      uebernehmeImportPaket(
        conn,
        bauePaket({
          tg1: { lehrerId: 101, bf: bfAlt1, sus: 5 },
          tg2: { lehrerId: 102, bf: bfAlt2, sus: 5 },
          bfVersion: "hmac-v1",
          saltFingerprint: fpA,
        }),
        { uebungsdaten: true },
      );

      const standVor = ladeZuordnung(conn);
      const lgHofVor = standVor.find((r) => r.person_id === "P_SVWS_101")!.lerngruppe_id;
      const lgDemVor = standVor.find((r) => r.person_id === "P_SVWS_102")!.lerngruppe_id;

      // Fall 1: Salt B mit ABSICHTLICH überkreuzten Bitmustern (würde bei naivem Jaccard HOF & DEM vertauschen!),
      // aber unveränderten Lehrkräften -> KEIN Kreuztausch, Lehrkraft-Fallback hält exakte Zuordnung!
      const pktSaltB = bauePaket({
        tg1: { key: `${BASIS}_TG_1`, lehrerId: 101, bf: bfAlt2, sus: 5 },
        tg2: { key: `${BASIS}_TG_2`, lehrerId: 102, bf: bfAlt1, sus: 5 },
        bfVersion: "hmac-v1",
        saltFingerprint: fpB,
      });

      const pruefSaltB = erstelleImportPruefliste(conn.db, pktSaltB);
      const saltWarnung = pruefSaltB.zur_kenntnis.find((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT");
      expect(saltWarnung).toBeDefined();
      expect(saltWarnung?.text).toContain(fpA);
      expect(saltWarnung?.text).toContain(fpB);
      expect(saltWarnung?.text).not.toContain(saltA);
      expect(saltWarnung?.text).not.toContain(saltB);
      expect(pruefSaltB.zu_entscheiden.some((w) => w.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(false);

      // Fall 2: Salt B + zusätzlich neue Lehrkräfte (kein Lehrkraft-Match) -> keine fälschliche Jaccard-Zuordnung + beide Warnungen!
      const pktSaltBOhneLk = bauePaket({
        tg1: { key: `${BASIS}_TG_1`, lehrerId: 103, bf: bfAlt2, sus: 5 },
        tg2: { key: `${BASIS}_TG_2`, lehrerId: 104, bf: bfAlt1, sus: 5 },
        bfVersion: "hmac-v1",
        saltFingerprint: fpB,
      });
      const pruefOhneLk = erstelleImportPruefliste(conn.db, pktSaltBOhneLk);
      expect(pruefOhneLk.zur_kenntnis.some((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT")).toBe(true);
      expect(pruefOhneLk.zu_entscheiden.some((w) => w.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(true);

      // Übernahme von Fall 1 (mit Lehrkraft-Fallback): HOF & DEM behalten ihre Lerngruppen-IDs und speichern nun fpB!
      uebernehmeImportPaket(conn, pktSaltB, { uebungsdaten: true });
      const standNach = ladeZuordnung(conn);
      expect(standNach.find((r) => r.person_id === "P_SVWS_101")?.lerngruppe_id).toBe(lgHofVor);
      expect(standNach.find((r) => r.person_id === "P_SVWS_102")?.lerngruppe_id).toBe(lgDemVor);
      expect(standNach.find((r) => r.person_id === "P_SVWS_101")?.svws_lerngruppe_id).toContain(`|BF1:${fpB}:`);
      expect(standNach.find((r) => r.person_id === "P_SVWS_102")?.svws_lerngruppe_id).toContain(`|BF1:${fpB}:`);
    } finally {
      conn.sqlite.close();
    }
  });

  it("Übergang v0 -> hmac-v1 (und hmac-v1 -> v0) erkennt Verfahrenswechsel, fällt auf Lehrkraft zurück und migriert sauber", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const saltA = "SchulSalt-Migration-2026!!";
      const fpA = saltFingerabdruck(saltA);
      const gruppe1 = [1, 2, 3, 4, 5];
      const gruppe2 = [6, 7, 8, 9, 10];
      const bfV0_1 = fnvBloom(301, 3, gruppe1);
      const bfV0_2 = fnvBloom(301, 3, gruppe2);

      // Altdaten im Format v0 (|BF:<hex>)
      uebernehmeImportPaket(
        conn,
        bauePaket({
          tg1: { lehrerId: 101, bf: bfV0_1, sus: 5 },
          tg2: { lehrerId: 102, bf: bfV0_2, sus: 5 },
          bfVersion: "v0",
        }),
        { uebungsdaten: true },
      );

      const vor = ladeZuordnung(conn);
      const lgHof = vor.find((r) => r.person_id === "P_SVWS_101")!;
      const lgDem = vor.find((r) => r.person_id === "P_SVWS_102")!;
      expect(lgHof.svws_lerngruppe_id).toBe(`${BASIS}_TG_1|BF:${bfV0_1}`);
      expect(lgDem.svws_lerngruppe_id).toBe(`${BASIS}_TG_2|BF:${bfV0_2}`);

      // Folgeimport wechselt auf hmac-v1 (mit absichtlich vertauschten v0-Bitmustern als Kreuz-Falle!)
      const pktHmac = bauePaket({
        tg1: { key: `${BASIS}_TG_1`, lehrerId: 101, bf: bfV0_2, sus: 5 },
        tg2: { key: `${BASIS}_TG_2`, lehrerId: 102, bf: bfV0_1, sus: 5 },
        bfVersion: "hmac-v1",
        saltFingerprint: fpA,
      });
      const pruefUpgrade = erstelleImportPruefliste(conn.db, pktHmac);
      expect(pruefUpgrade.zur_kenntnis.some((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT")).toBe(true);
      expect(pruefUpgrade.zu_entscheiden.some((w) => w.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(false);

      // Nach Übernahme: Lehrkräfte behalten ihre IDs, Format in DB ist nun |BF1:<fpA>:...
      uebernehmeImportPaket(conn, pktHmac, { uebungsdaten: true });
      const nachUpgrade = ladeZuordnung(conn);
      expect(nachUpgrade.find((r) => r.person_id === "P_SVWS_101")?.lerngruppe_id).toBe(lgHof.lerngruppe_id);
      expect(nachUpgrade.find((r) => r.person_id === "P_SVWS_102")?.lerngruppe_id).toBe(lgDem.lerngruppe_id);
      expect(nachUpgrade.find((r) => r.person_id === "P_SVWS_101")?.svws_lerngruppe_id).toContain(`|BF1:${fpA}:`);

      // Rückschritt hmac-v1 -> v0 meldet ebenfalls TEILGRUPPEN_SALT_GEWECHSELT
      const pktDowngrade = bauePaket({
        tg1: { lehrerId: 101, bf: bfV0_1, sus: 5 },
        tg2: { lehrerId: 102, bf: bfV0_2, sus: 5 },
        bfVersion: "v0",
      });
      const pruefDowngrade = erstelleImportPruefliste(conn.db, pktDowngrade);
      expect(pruefDowngrade.zur_kenntnis.some((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT")).toBe(true);
    } finally {
      conn.sqlite.close();
    }
  });

  it("gemischte Bestands-Salts (fpA + fpB, z. B. durch zeilenart='geplant') setzen Jaccard-Matching für die gesamte Basis aus", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const saltA = "SchulSalt-Gemischt-Alpha-2026!";
      const saltB = "SchulSalt-Gemischt-Bravo-2026!";
      const fpA = saltFingerabdruck(saltA);
      const fpB = saltFingerabdruck(saltB);

      // 1. Erstimport mit Salt A (HOF -> TG_1, DEM -> TG_2)
      uebernehmeImportPaket(
        conn,
        bauePaket({
          tg1: { lehrerId: 101, bf: hmacBloom(301, 3, [10, 11, 12], saltA), sus: 3 },
          tg2: { lehrerId: 102, bf: hmacBloom(301, 3, [20, 21, 22], saltA), sus: 3 },
          bfVersion: "hmac-v1",
          saltFingerprint: fpA,
        }),
        { uebungsdaten: true },
      );

      const stand1 = ladeZuordnung(conn);
      const lgHof = stand1.find((r) => r.person_id === "P_SVWS_101")!.lerngruppe_id;
      const lgDem = stand1.find((r) => r.person_id === "P_SVWS_102")!.lerngruppe_id;

      // TG_1 (HOF) wird lokal als geplant markiert -> bleibt beim Folgeimport geschützt und behält fpA
      conn.sqlite.prepare(`UPDATE lerngruppe SET zeilenart = 'geplant' WHERE lerngruppe_id = ?`).run(lgHof);

      // 2. Folgeimport mit Salt B und unveränderten Lehrkräften:
      //    TG_1 bleibt durch zeilenart='geplant' auf fpA; TG_2 (DEM) wird auf fpB aktualisiert.
      const bfBAltDem = "0000000000000000000000000000000f"; // 4 gesetzte Bits (0x0f)
      uebernehmeImportPaket(
        conn,
        bauePaket({
          tg1: { lehrerId: 101, bf: "0000000000000000000000000000f000", sus: 3 },
          tg2: { lehrerId: 102, bf: bfBAltDem, sus: 3 },
          bfVersion: "hmac-v1",
          saltFingerprint: fpB,
        }),
        { uebungsdaten: true },
      );

      const standGemischt = conn.sqlite
        .prepare(`SELECT lerngruppe_id, svws_lerngruppe_id FROM lerngruppe WHERE plan_id = ? ORDER BY lerngruppe_id`)
        .all(PLAN_ID) as Array<{ lerngruppe_id: string; svws_lerngruppe_id: string }>;
      expect(standGemischt.find((r) => r.lerngruppe_id === lgHof)?.svws_lerngruppe_id).toContain(`|BF1:${fpA}:`);
      expect(standGemischt.find((r) => r.lerngruppe_id === lgDem)?.svws_lerngruppe_id).toBe(
        `${BASIS}_TG_2|BF1:${fpB}:${bfBAltDem}`,
      );

      // 3. Drittimport mit Salt B, Lehrkraftwechsel (KRA=103, NOV=104 -> kein Lehrkraft-Match)
      //    und 1-Bit-Rauschüberlappung zwischen tg1 und lgDem (Bit 0: 0x0f & 0xf1 = 0x01 -> Jaccard 1/8 > 0).
      //    Weil alleAltKompatibel === false (lgHof hat noch fpA), darf diese 1-Bit-Überlappung
      //    tg1 NICHT fälschlich an lgDem binden!
      const pktGemischtNeu = bauePaket({
        tg1: { key: `${BASIS}_TG_1`, lehrerId: 103, bf: "000000000000000000000000000000f1", sus: 3 },
        tg2: { key: `${BASIS}_TG_2`, lehrerId: 104, bf: "00000000000000000000000000000f00", sus: 3 },
        bfVersion: "hmac-v1",
        saltFingerprint: fpB,
      });

      const pruef = erstelleImportPruefliste(conn.db, pktGemischtNeu);
      const saltWarn = pruef.zur_kenntnis.find((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT");
      expect(saltWarn).toBeDefined();
      expect(saltWarn?.text).toContain(fpA);
      expect(saltWarn?.text).toContain(fpB);
      expect(pruef.zu_entscheiden.some((w) => w.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(true);

      uebernehmeImportPaket(conn, pktGemischtNeu, { uebungsdaten: true });
      const standNach = ladeZuordnung(conn);
      const lgKra = standNach.find((r) => r.person_id === "P_SVWS_103")?.lerngruppe_id;
      const lgNov = standNach.find((r) => r.person_id === "P_SVWS_104")?.lerngruppe_id;
      expect(lgKra).toBeDefined();
      expect(lgNov).toBeDefined();
      expect(lgKra).not.toBe(lgDem);
      expect(lgKra).not.toBe(lgHof);
      expect(lgNov).not.toBe(lgDem);
      expect(lgNov).not.toBe(lgHof);
      expect(lgKra).not.toBe(lgNov);
    } finally {
      conn.sqlite.close();
    }
  });

  it("erkennt N-zu-1-Lehrkraftkollision (2 neue Teilgruppen derselben Lehrkraft auf 1 Alt-Teilgruppe) bei Salt-Wechsel als TEILGRUPPEN_ZUORDNUNG_UNKLAR", () => {
    const conn = openFachwerkDb(":memory:");
    try {
      const saltA = "SchulSalt-Nzu1-Alpha-2026!";
      const saltB = "SchulSalt-Nzu1-Bravo-2026!";
      const fpA = saltFingerabdruck(saltA);
      const fpB = saltFingerabdruck(saltB);

      // Erstimport mit Salt A: TG_1 = HOF (101), TG_2 = DEM (102)
      uebernehmeImportPaket(
        conn,
        bauePaket({
          tg1: { lehrerId: 101, bf: hmacBloom(301, 3, [10, 11, 12, 13], saltA), sus: 4 },
          tg2: { lehrerId: 102, bf: hmacBloom(301, 3, [20, 21, 22, 23], saltA), sus: 4 },
          bfVersion: "hmac-v1",
          saltFingerprint: fpA,
        }),
        { uebungsdaten: true },
      );

      // Folgeimport mit Salt B: BEIDE neuen Teilgruppen derselben Basis tragen nun HOF (101)
      // -> für beide gilt einzeln lkTreffer.length === 1 (nämlich die alte HOF-Teilgruppe),
      //    aber gemeinsam entsteht eine N-zu-1-Kollision auf dasselbe Ziel!
      const pktNzu1 = bauePaket({
        tg1: { key: `${BASIS}_TG_1`, lehrerId: 101, bf: hmacBloom(301, 3, [10, 11, 12, 13], saltB), sus: 4 },
        tg2: { key: `${BASIS}_TG_2`, lehrerId: 101, bf: hmacBloom(301, 3, [20, 21, 22, 23], saltB), sus: 4 },
        bfVersion: "hmac-v1",
        saltFingerprint: fpB,
      });

      const pruef = erstelleImportPruefliste(conn.db, pktNzu1);
      expect(pruef.zur_kenntnis.some((w) => w.code === "TEILGRUPPEN_SALT_GEWECHSELT")).toBe(true);
      expect(pruef.zu_entscheiden.some((w) => w.code === "TEILGRUPPEN_ZUORDNUNG_UNKLAR")).toBe(true);
    } finally {
      conn.sqlite.close();
    }
  });
});
