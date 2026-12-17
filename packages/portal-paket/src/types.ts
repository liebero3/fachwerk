import { z } from "zod";

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

export function istValidesIsoDatum(val: string): boolean {
  if (!ISO_DATE_RE.test(val)) return false;
  const [y, m, d] = val.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function istValiderIsoZeitstempel(val: string): boolean {
  if (!ISO_TIMESTAMP_RE.test(val)) return false;
  return !Number.isNaN(Date.parse(val));
}

export const isoDateSchema = z.string().refine(istValidesIsoDatum, {
  message: "Ungültiges ISO-Datum (YYYY-MM-DD).",
});

export const isoTimestampSchema = z.string().refine(istValiderIsoZeitstempel, {
  message: "Ungültiger ISO-8601-Zeitstempel.",
});

/** Positivliste für freiwillige Selbstauskunft (Schutzklasse 2). Pflichtnachweise & Lehrbefähigungen sind strikt ausgeschlossen (P0-1). */
export const SELBSTAUSKUNFT_QUALIFIKATION_ARTEN = [
  "besondere Kenntnis",
  "Kenntnis",
  "Erfahrung",
  "Fortbildung",
  "Zusatzqualifikation",
] as const;

export function istSelbstauskunftQualifikationArt(art: string | null | undefined): boolean {
  if (!art) return false;
  return (SELBSTAUSKUNFT_QUALIFIKATION_ARTEN as readonly string[]).includes(art.trim());
}

export const WunschSichtbarkeitSchema = z.enum([
  "nur Schulleitung",
  "auch Aufgabenplanung",
  "auch die eigene Fachschaft",
]);
export type WunschSichtbarkeit = z.infer<typeof WunschSichtbarkeitSchema>;

export const WunschRichtungSchema = z.enum([
  "übernehmen",
  "weiterführen",
  "abgeben",
  "fortbilden",
]);
export type WunschRichtung = z.infer<typeof WunschRichtungSchema>;

export const RueckmeldungStatusSchema = z.enum([
  "offen",
  "im_svws_berichtigen",
  "im_werkzeug_berichtigt",
  "bestaetigt",
]);
export type RueckmeldungStatus = z.infer<typeof RueckmeldungStatusSchema>;

export const RueckmeldungBezugTypSchema = z.enum([
  "stammdaten",
  "kapazitaet",
  "unterricht",
  "aufgabe",
  "qualifikation",
  "sonstiges",
]);
export type RueckmeldungBezugTyp = z.infer<typeof RueckmeldungBezugTypSchema>;

export const VereinbarungStatusSchema = z.enum(["offen", "erreicht", "beendet"]);
export type VereinbarungStatus = z.infer<typeof VereinbarungStatusSchema>;

export const VereinbarungUnterstuetzungSchema = z.enum([
  "Einarbeitung im Tandem",
  "Fortbildung",
  "Entlastung",
  "erweiterte Verantwortung",
  "Klärung",
]);
export type VereinbarungUnterstuetzung = z.infer<typeof VereinbarungUnterstuetzungSchema>;

export const PortalWunschDatenSchema = z
  .object({
    fach_id: z.string().min(1).max(120).nullable(),
    aufgabe_id: z.string().min(1).max(120).nullable(),
    lerngruppe_id: z.string().min(1).max(120).nullable(),
    qualifikation_id: z.string().min(1).max(120).nullable(),
    richtung: WunschRichtungSchema,
    stufe: z.enum(["Sek I", "Sek II"]).nullable().optional(),
    jahrgang: z.string().max(16).nullable().optional(),
    stunden_von_ch: z.number().int().min(0).max(4000).nullable().optional(),
    stunden_bis_ch: z.number().int().min(0).max(4000).nullable().optional(),
    ab_halbjahr: z.string().max(24).nullable().optional(),
    text_inhalt: z.string().max(500).nullable().optional(),
    erfasst_am: isoDateSchema,
    verfaellt_am: isoDateSchema,
    sichtbar_fuer: WunschSichtbarkeitSchema.default("nur Schulleitung"),
  })
  .superRefine((val, ctx) => {
    const ziele = [val.fach_id, val.aufgabe_id, val.lerngruppe_id, val.qualifikation_id].filter(Boolean);
    if (ziele.length !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Genau ein Ziel (Fach, Aufgabe, Lerngruppe oder Qualifikation) muss angegeben werden.",
      });
    }
    if (val.verfaellt_am < val.erfasst_am) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Verfallsdatum darf nicht vor dem Erfassungsdatum liegen.",
      });
    }
    if (
      val.stunden_von_ch != null &&
      val.stunden_bis_ch != null &&
      val.stunden_von_ch > val.stunden_bis_ch
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Mindeststunden dürfen Höchststunden nicht übersteigen.",
      });
    }
  });

export const PortalWunschRecSchema = z.object({
  wunsch_id: z.string().min(1).max(120),
  fach_id: z.string().nullable(),
  aufgabe_id: z.string().nullable(),
  lerngruppe_id: z.string().nullable(),
  qualifikation_id: z.string().nullable(),
  ziel_label: z.string(),
  richtung: WunschRichtungSchema,
  stufe: z.string().nullable(),
  jahrgang: z.string().nullable(),
  stunden_von_ch: z.number().int().nullable(),
  stunden_bis_ch: z.number().int().nullable(),
  ab_halbjahr: z.string().nullable(),
  text_inhalt: z.string().nullable(),
  erfasst_am: isoDateSchema,
  verfaellt_am: isoDateSchema,
  sichtbar_fuer: WunschSichtbarkeitSchema,
});
export type PortalWunschRec = z.infer<typeof PortalWunschRecSchema>;

export const PortalVereinbarungRecSchema = z.object({
  vereinbarung_id: z.string().min(1).max(120),
  aufgabe_id: z.string().min(1).max(120),
  aufgabe_bezeichnung: z.string(),
  ziel: z.string().min(1).max(1000),
  unterstuetzung: z.string().min(1).max(120),
  termin: isoDateSchema.nullable(),
  status: VereinbarungStatusSchema,
  gespraech_am: isoDateSchema,
  sl_bestaetigt_am: z.string().nullable(),
  lk_bestaetigt_am: z.string().nullable(),
  von_beiden_bestaetigt: z.boolean(),
  ruecksprache_bis: isoDateSchema.nullable(),
  inhalt_hash: z.string().min(16).max(128),
});
export type PortalVereinbarungRec = z.infer<typeof PortalVereinbarungRecSchema>;

export const PortalRueckmeldungRecSchema = z.object({
  rueckmeldung_id: z.string().min(1).max(120),
  bezug_typ: z.string(),
  bezug_id: z.string(),
  text_inhalt: z.string(),
  status: RueckmeldungStatusSchema,
  antwort_text: z.string().nullable(),
  erstellt_am: z.string(),
  erledigt_am: z.string().nullable(),
});
export type PortalRueckmeldungRec = z.infer<typeof PortalRueckmeldungRecSchema>;

export const PortalKopplungscodeEintragSchema = z.object({
  code_id: z.string().min(1).max(120),
  code_salt: z.string().regex(/^[0-9a-f]{32}$/),
  code_hash: z.string().regex(/^[0-9a-f]{64}$/),
  gueltig_bis: isoDateSchema,
});
export type PortalKopplungscodeEintrag = z.infer<typeof PortalKopplungscodeEintragSchema>;

export const PortalOidcBindungSchema = z.object({
  provider_id: z.string().min(1).max(120),
  oidc_sub: z.string().min(1).max(255),
});
export type PortalOidcBindung = z.infer<typeof PortalOidcBindungSchema>;

export const PortalPersonAusschnittSchema = z.object({
  person_id: z.string().min(1).max(120),
  kuerzel: z.string().min(1).max(32),
  name: z.string().min(1).max(120),
  vorname: z.string().max(120),
  personalgruppe: z.string(),
  dienstherr: z.string(),
  status: z.string().nullable(),
  amt: z.string().nullable(),
  befristet_bis: isoDateSchema.nullable(),
  // Streng minimal: KEIN geburtsdatum, KEINE abgang_*-Daten!
  oidc_bindung: PortalOidcBindungSchema.nullable(),
  kopplungscodes: z.array(PortalKopplungscodeEintragSchema).max(10),
  kopfrechnung: z
    .object({
      einheit: z.string(),
      umfang_ch: z.number().int(),
      ermaessigung_ch: z.number().int(),
      abwesenheit_ch: z.number().int(),
      andere_schule_ch: z.number().int(),
      mehrleistung_ch: z.number().int(),
      verfuegbar_ch: z.number().int(),
      anrechnung_ch: z.number().int(),
      unterrichtssoll_ch: z.number().int(),
      unterricht_ist_ch: z.number().int(),
      doppelbesetzung_ch: z.number().int(),
      saldo_ch: z.number().int(),
    })
    .nullable(),
  unterricht: z.array(
    z.object({
      lerngruppe_id: z.string(),
      bezeichnung: z.string(),
      jahrgang: z.string(),
      kursart: z.string(),
      fach_kuerzel: z.string(),
      fach_bezeichnung: z.string(),
      stufe: z.string(),
      wochenstunden_ch: z.number().int(),
      deputat_stunden_ch: z.number().int(),
      doppelbesetzung: z.boolean(),
      gilt_ab: z.string(),
      gilt_bis: z.string(),
    }),
  ),
  aufgaben: z.array(
    z.object({
      einsatz_id: z.string(),
      aufgabe_id: z.string(),
      bezeichnung: z.string(),
      art: z.string(),
      gvp_bereich: z.string().nullable(),
      rolle: z.string(),
      detail: z.string(),
      anrechnungsstunden_ch: z.number().int(),
      anrechnung_aus: z.string().nullable(),
      beginnt_am: z.string().nullable(),
      endet_am: z.string().nullable(),
    }),
  ),
  qualifikationen: z.array(
    z.object({
      id: z.string(),
      qualifikation_id: z.string(),
      bezeichnung: z.string(),
      art: z.string(),
      fach_kuerzel: z.string().nullable(),
      stufe: z.string().nullable(),
      nachweis: z.string(),
      erfasst_quelle: z.string(),
      sichtbar_fuer: WunschSichtbarkeitSchema.nullable().optional(),
      erworben_am: z.string().nullable(),
      gueltig_bis: z.string().nullable(),
    }),
  ),
  geschichte: z.array(
    z.object({
      halbjahr: z.string(),
      art: z.string(),
      unterricht_ist_ch: z.number().int(),
      einsatz_je_fach: z.array(z.object({ kuerzel: z.string(), stunden_ch: z.number().int() })),
      aufgaben: z.array(
        z.object({ bezeichnung: z.string(), rolle: z.string(), anrechnungsstunden_ch: z.number().int() }),
      ),
    }),
  ),
  wuensche: z.array(PortalWunschRecSchema),
  vereinbarungen: z.array(PortalVereinbarungRecSchema),
  rueckmeldungen: z.array(PortalRueckmeldungRecSchema),
});
export type PortalPersonAusschnitt = z.infer<typeof PortalPersonAusschnittSchema>;

export const PortalKatalogeSchema = z.object({
  faecher: z.array(
    z.object({
      fach_id: z.string(),
      kuerzel: z.string(),
      bezeichnung: z.string(),
    }),
  ).max(200),
  aufgaben: z.array(
    z.object({
      aufgabe_id: z.string(),
      bezeichnung: z.string(),
      art: z.string(),
      gvp_bereich: z.string().nullable(),
    }),
  ).max(1000),
  /** Ausschließlich selbstauskunftsfähige Kenntnisse/Fortbildungen (KEINE Pflichtnachweise/Lehrbefähigungen, P0-1). */
  qualifikationen: z.array(
    z.object({
      qualifikation_id: z.string(),
      bezeichnung: z.string(),
      art: z.string(),
      fach_id: z.string().nullable(),
      stufe: z.string().nullable(),
    }),
  ).max(500),
  lerngruppen: z.array(
    z.object({
      lerngruppe_id: z.string(),
      bezeichnung: z.string(),
      jahrgang: z.string(),
      fach_kuerzel: z.string(),
      kursart: z.string(),
    }),
  ).max(1000),
});
export type PortalKataloge = z.infer<typeof PortalKatalogeSchema>;

export const PortalHinPaketSchema = z.object({
  schema_version: z.literal("1.0"),
  richtung: z.literal("hin"),
  kanal_id: z.string().regex(/^[0-9a-f]{64}$/),
  paket_nr: z.number().int().min(1),
  quittierte_ruecklauf_nr: z.number().int().min(0),
  erstellt_am: isoTimestampSchema,
  stand: isoDateSchema,
  schulnummer: z.string().max(32),
  schulname: z.string().min(1).max(160),
  uebungsdaten_aktiv: z.boolean(),
  selbstauskunft_aktiv: z.boolean(),
  planstand: z.object({
    plan_id: z.string(),
    halbjahr: z.string(),
    art: z.string(),
    gilt_ab: isoDateSchema,
    gilt_bis: isoDateSchema,
  }),
  kataloge: PortalKatalogeSchema,
  personen: z.array(PortalPersonAusschnittSchema).max(1000),
});
export type PortalHinPaketV1 = z.infer<typeof PortalHinPaketSchema>;

export const PortalWunschMutationSchema = z.discriminatedUnion("aktion", [
  z.object({
    mutation_id: z.string().min(1).max(120),
    person_id: z.string().min(1).max(120),
    aktion: z.literal("setzen"),
    wunsch_id: z.string().min(1).max(120),
    zeitpunkt: isoTimestampSchema,
    daten: PortalWunschDatenSchema,
  }),
  z.object({
    mutation_id: z.string().min(1).max(120),
    person_id: z.string().min(1).max(120),
    aktion: z.literal("loeschen"),
    wunsch_id: z.string().min(1).max(120),
    zeitpunkt: isoTimestampSchema,
  }),
]);
export type PortalWunschMutation = z.infer<typeof PortalWunschMutationSchema>;

export const PortalQualifikationMutationSchema = z.discriminatedUnion("aktion", [
  z.object({
    mutation_id: z.string().min(1).max(120),
    person_id: z.string().min(1).max(120),
    aktion: z.literal("setzen"),
    id: z.string().min(1).max(120),
    zeitpunkt: isoTimestampSchema,
    daten: z.object({
      qualifikation_id: z.string().min(1).max(120),
      sichtbar_fuer: WunschSichtbarkeitSchema.default("nur Schulleitung"),
      erworben_am: isoDateSchema.nullable().optional(),
      gueltig_bis: isoDateSchema.nullable().optional(),
    }),
  }),
  z.object({
    mutation_id: z.string().min(1).max(120),
    person_id: z.string().min(1).max(120),
    aktion: z.literal("loeschen"),
    id: z.string().min(1).max(120),
    zeitpunkt: isoTimestampSchema,
  }),
]);
export type PortalQualifikationMutation = z.infer<typeof PortalQualifikationMutationSchema>;

export const PortalRueckmeldungNeuSchema = z.object({
  rueckmeldung_id: z.string().min(1).max(120),
  person_id: z.string().min(1).max(120),
  bezug_typ: RueckmeldungBezugTypSchema,
  bezug_id: z.string().min(1).max(120),
  text_inhalt: z.string().min(3).max(800),
  erstellt_am: isoTimestampSchema,
});
export type PortalRueckmeldungNeu = z.infer<typeof PortalRueckmeldungNeuSchema>;

export const PortalVereinbarungBestaetigungSchema = z.object({
  mutation_id: z.string().min(1).max(120),
  person_id: z.string().min(1).max(120),
  vereinbarung_id: z.string().min(1).max(120),
  inhalt_hash: z.string().min(16).max(128),
  bestaetigt_am: isoTimestampSchema,
});
export type PortalVereinbarungBestaetigung = z.infer<typeof PortalVereinbarungBestaetigungSchema>;

export const PortalOidcKopplungSchema = z.object({
  mutation_id: z.string().min(1).max(120),
  person_id: z.string().min(1).max(120),
  oidc_sub: z.string().min(1).max(255),
  provider_id: z.string().min(1).max(120),
  code_id: z.string().min(1).max(120),
  code_hash: z.string().regex(/^[0-9a-f]{64}$/),
  gekoppelt_am: isoTimestampSchema,
});
export type PortalOidcKopplung = z.infer<typeof PortalOidcKopplungSchema>;

/** Feste Paket-Obergrenzen für Rück-Pakete (werden sowohl im Schema als auch beim Aufteilen im Portal genutzt, N-2). */
export const MAX_RUECK_WUENSCHE = 5000;
export const MAX_RUECK_QUALIFIKATIONEN = 2000;
export const MAX_RUECK_RUECKMELDUNGEN = 1000;
export const MAX_RUECK_VEREINBARUNGEN = 1000;
export const MAX_RUECK_OIDC_KOPPLUNGEN = 500;

export const PortalRueckPaketSchema = z.object({
  schema_version: z.literal("1.0"),
  richtung: z.literal("rueck"),
  kanal_id: z.string().regex(/^[0-9a-f]{64}$/),
  paket_nr: z.number().int().min(1),
  quittierte_hin_nr: z.number().int().min(0),
  erstellt_am: isoTimestampSchema,
  schulnummer: z.string().max(32),
  wunsch_mutationen: z.array(PortalWunschMutationSchema).max(MAX_RUECK_WUENSCHE),
  qualifikation_mutationen: z.array(PortalQualifikationMutationSchema).max(MAX_RUECK_QUALIFIKATIONEN),
  rueckmeldungen: z.array(PortalRueckmeldungNeuSchema).max(MAX_RUECK_RUECKMELDUNGEN),
  vereinbarung_bestaetigungen: z.array(PortalVereinbarungBestaetigungSchema).max(MAX_RUECK_VEREINBARUNGEN),
  oidc_kopplungen: z.array(PortalOidcKopplungSchema).max(MAX_RUECK_OIDC_KOPPLUNGEN),
});
export type PortalRueckPaketV1 = z.infer<typeof PortalRueckPaketSchema>;

export const PortalUmschlagSchema = z.object({
  format: z.literal("fachwerk-portal-paket.v1"),
  richtung: z.enum(["hin", "rueck"]),
  paket_nr: z.number().int().min(1),
  erstellt_am: isoTimestampSchema,
  jwe: z.string().min(32),
  /** Reine Transport-Integritätsprüfsumme über `jwe` (Authentizität liefert JWS-in-JWE). */
  paket_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type PortalUmschlagV1 = z.infer<typeof PortalUmschlagSchema>;

export const PublicKeyBundleSchema = z.object({
  sign_pub_jwk: z.record(z.unknown()),
  enc_pub_jwk: z.record(z.unknown()),
});
export type PublicKeyBundle = z.infer<typeof PublicKeyBundleSchema>;
