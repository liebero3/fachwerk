import { z } from "zod";

export const IMPORT_PAKET_FORMAT = "fachwerk-import.v1" as const;

export const ImportWarnungSchema = z.object({
  kategorie: z.enum(["zur_kenntnis", "zu_entscheiden", "im_svws_berichtigen"]),
  code: z.string(),
  text: z.string(),
  bezug: z.string().optional(),
});

export const ImportFachSchema = z.object({
  svws_id: z.number().int(),
  fach_krz: z.string(),
  statistik_krz: z.string(),
  bezeichnung: z.string(),
  faechergruppe: z.string().default(""),
  sichtbar: z.boolean().default(true),
});

export const ImportPersonSchema = z.object({
  svws_id: z.number().int(),
  gu_id: z.string().nullable().default(null),
  kuerzel: z.string(),
  name: z.string(),
  vorname: z.string().default(""),
  person_typ: z.enum(["LEHRKRAFT", "SEKRETARIAT", "PERSONAL", "EXTERN", "SONSTIGE"]).default("LEHRKRAFT"),
  amt: z.string().nullable().default(null),
  status: z.string().nullable().default(null),
  eintritt_schule: z.string().nullable().default(null),
  abgang_vollzogen: z.string().nullable().default(null),
  abgang_grund: z.string().nullable().default(null),
  sichtbar: z.boolean().default(true),
});

export const ImportKapazitaetSchema = z.object({
  svws_lehrer_id: z.number().int(),
  einheit: z.enum(["Unterrichtsstunden", "Zeitstunden"]).default("Unterrichtsstunden"),
  /** Alle Stundenwerte im Importpaket als Festkomma-Hundertstel (z. B. 25,5 Std. -> 2550). */
  umfang_ch: z.number().int(),
  ermaessigung_ch: z.number().int().default(0),
  abwesenheit_ch: z.number().int().default(0),
  mehrleistung_ch: z.number().int().default(0),
  einsatzstatus: z.enum([
    "nur hier tätig",
    "Stammschule hier und auch anderswo tätig",
    "Stammschule anderswo",
  ]).default("nur hier tätig"),
  stammschul_nr: z.string().nullable().default(null),
  rechtsverhaeltnis: z.string().nullable().default(null),
  beschaeftigungsart: z.string().nullable().default(null),
  /** Detailtabellen-Prüfsumme für die Summenprobe (ohne Einzelgründe!). */
  svws_pflicht_soll_ch: z.number().int().default(0),
});

export const ImportQualifikationSchema = z.object({
  svws_lehrer_id: z.number().int(),
  katalog_id: z.number().int(),
  fach_krz: z.string(),
  bezeichnung: z.string(),
  art: z.enum(["Lehrbefähigung", "Unterrichtserlaubnis", "Unterrichtspraxis ohne formale Befähigung"]),
  stufe: z.enum(["Sek I", "Sek II"]),
});

export const ImportJahrgangSchema = z.object({
  jahrgang: z.string(),
  sek_stufe: z.enum(["Sek I", "Sek II"]),
  schuelerzahl: z.number().int().nonnegative(),
  zuege: z.number().int().nonnegative().nullable(),
  klassen: z.array(
    z.object({
      svws_klasse_id: z.number().int(),
      klassen_kuerzel: z.string(),
      vklasse_kuerzel: z.string().nullable().default(null),
    }),
  ),
});

export const ImportKlassenleitungSchema = z.object({
  klassen_kuerzel: z.string(),
  svws_lehrer_id: z.number().int(),
  rolle: z.enum(["Leitung", "Stellvertretung"]),
});

export const ImportLerngruppeSchema = z.object({
  svws_key: z.string(),
  fach_statistik_krz: z.string(),
  fach_krz: z.string(),
  stufe: z.enum(["Sek I", "Sek II"]),
  jahrgang: z.string(),
  bezeichnung: z.string(),
  kursart: z.string(),
  wochenstunden_ch: z.number().int().nonnegative(),
  schuelerzahl: z.number().int().nonnegative(),
  gilt_in: z.enum(["beide", "nur 1. HJ", "nur 2. HJ"]).default("beide"),
  kooperation: z.enum(["nein", "eigener Kurs mit Externen", "Kurs an Partnerschule"]).default("nein"),
  schiene: z.string().nullable().default(null),
  svws_kurzbez: z.string().nullable().default(null),
  klassen_kuerzel: z.string().nullable().default(null),
  /** True, wenn eine Schülergruppe ohne Fachlehrkraft neben einer unterrichteten Teilgruppe derselben Klasse/Fach existiert (kein eigener Bedarf). */
  scheingruppe_ohne_bedarf: z.boolean().optional(),
  /** R8/Z3: Pseudonymer 128-Bit-Bloom-Filter (32 Hex-Zeichen, ohne Klartext-Schüler-IDs) für stabiles Teilgruppen-Matching beim Folgeimport. */
  teilgruppen_bf: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  zuteilungen: z.array(
    z.object({
      svws_lehrer_id: z.number().int(),
      wochenstunden_ch: z.number().int().nonnegative(),
      deputat_stunden_ch: z.number().int().nonnegative(),
      doppelbesetzung: z.boolean().default(false),
    }),
  ).max(20),
});

export const ImportAnrechnungSchema = z.object({
  svws_lehrer_id: z.number().int(),
  anrechnungsgrund_krz: z.string(),
  stunden_ch: z.number().int().nonnegative(),
  topf_vorschlag: z.enum([
    "Anrechnungsstunden der Schule",
    "Leitungszeit",
    "zweckgebundene Zuweisung",
  ]),
});

export const ImportFunktionSchema = z.object({
  svws_funktion_id: z.number().int(),
  bezeichnung: z.string(),
  zuordnungen: z.array(z.number().int()),
});

export const ImportPaketV1Schema = z.object({
  format: z.literal(IMPORT_PAKET_FORMAT),
  erzeugt_am: z.string(),
  extraktor_version: z.string(),
  paket_sha256: z.string().min(16),
  schule: z.object({
    schulnummer: z.string(),
    schulform: z.string(),
    bezeichnung: z.string(),
    svws_revision: z.number().int().nullable(),
    is_tainted: z.boolean().default(false),
  }),
  abschnitt: z.object({
    svws_abschnitt_id: z.number().int(),
    schuljahr: z.string(),
    halbjahr: z.string(), // z. B. 2026/27-1
    gilt_ab: z.string(),
    gilt_bis: z.string(),
  }),
  profil: z.enum(["klassisch", "klassisch+uv"]).default("klassisch"),
  /** Z3: Verfahren der pseudonymen Teilgruppen-Bloom-Filter (abwärtskompatibel optional). */
  teilgruppen_bf_version: z.enum(["v0", "hmac-v1"]).optional(),
  /** Z3: 16-Hex-Fingerabdruck des schulspezifischen Salts bei `hmac-v1` (niemals der Klartext-Salt). */
  teilgruppen_bf_salt_fingerprint: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  faecher: z.array(ImportFachSchema).max(500),
  personen: z.array(ImportPersonSchema).max(2000),
  kapazitaeten: z.array(ImportKapazitaetSchema).max(4000),
  qualifikationen: z.array(ImportQualifikationSchema).max(15000),
  jahrgaenge: z.array(ImportJahrgangSchema).max(50),
  klassenleitungen: z.array(ImportKlassenleitungSchema).max(2000),
  lerngruppen: z.array(ImportLerngruppeSchema).max(10000),
  anrechnungen: z.array(ImportAnrechnungSchema).max(5000),
  funktionen: z.array(ImportFunktionSchema).max(1000),
  summenprobe_quelle: z.object({
    unterricht_deputat_gesamt_ch: z.number().int(),
    anrechnung_gesamt_ohne_945_ch: z.number().int(),
    je_lehrer_unterricht_ch: z.record(z.string(), z.number().int()),
    je_lehrer_anrechnung_ch: z.record(z.string(), z.number().int()),
  }),
  warnungen: z.array(ImportWarnungSchema).max(5000),
}).superRefine((data, ctx) => {
  if (data.teilgruppen_bf_version === "hmac-v1" && !data.teilgruppen_bf_salt_fingerprint) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["teilgruppen_bf_salt_fingerprint"],
      message: "Bei teilgruppen_bf_version 'hmac-v1' ist teilgruppen_bf_salt_fingerprint erforderlich.",
    });
  }
  if (data.teilgruppen_bf_version !== "hmac-v1" && data.teilgruppen_bf_salt_fingerprint !== undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["teilgruppen_bf_salt_fingerprint"],
      message: "teilgruppen_bf_salt_fingerprint darf nur bei teilgruppen_bf_version 'hmac-v1' gesetzt sein.",
    });
  }
});

export type ImportPaketV1 = z.infer<typeof ImportPaketV1Schema>;
export type ImportWarnung = z.infer<typeof ImportWarnungSchema>;

/** Anonymer Diagnosebericht (keinerlei Personendaten, Namen oder Kürzel). */
export const DiagnoseBerichtSchema = z.object({
  format: z.literal("fachwerk-diagnose.v1"),
  erzeugt_am: z.string(),
  svws_revision: z.number().int().nullable(),
  is_tainted: z.boolean(),
  schulform: z.string(),
  abschnitte: z.array(
    z.object({
      id: z.number().int(),
      jahr: z.number().int(),
      abschnitt: z.number().int(),
      lehrer_abschnittsdaten: z.number().int(),
      kurse: z.number().int(),
    }),
  ),
  gewaehlter_abschnitt_id: z.number().int().nullable(),
  tabellen_vorhanden: z.record(z.string(), z.boolean()),
  zaehlungen: z.object({
    faecher: z.number().int(),
    lehrkraefte_gesamt: z.number().int(),
    lehrkraefte_im_abschnitt: z.number().int(),
    lehrbefaehigungen: z.number().int(),
    klassen_im_abschnitt: z.number().int(),
    kurse_im_abschnitt: z.number().int(),
    klassenverband_gruppen: z.number().int(),
    anrechnungen_im_abschnitt: z.number().int(),
    funktionen_im_abschnitt: z.number().int(),
    uv_tabellen_gefuellt: z.boolean(),
  }),
  summen_ch: z.object({
    unterricht_deputat_gesamt_ch: z.number().int(),
    anrechnung_ohne_945_ch: z.number().int(),
  }),
  warnungen_anzahl: z.object({
    zur_kenntnis: z.number().int(),
    zu_entscheiden: z.number().int(),
    im_svws_berichtigen: z.number().int(),
  }),
});

export type DiagnoseBericht = z.infer<typeof DiagnoseBerichtSchema>;
