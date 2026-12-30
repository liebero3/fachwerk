/**
 * Geschlossene Wertelisten des Datenmodells (einzige Quelle für Drizzle-Schema, Zod-Verträge und die
 * Prüf-Trigger der Datenbank, siehe `integritaet.ts`).
 *
 * Aufgenommen sind nur Spalten, an deren genauem Wert die Fachlogik hängt. Freie Listen (z. B. `aufgabe.art`,
 * `funktionsart`, `rolle`, `kursart`, `personalgruppe`, `person.status`) bleiben bewusst offen, ebenso `sichtbar_fuer`:
 * Dort liest die Fachlogik ältere Schreibweisen mit und behandelt unbekannte Werte als nicht freigegeben.
 *
 * Wird eine Liste geändert, braucht es eine neue Migration (höhere Schema-Version), damit `runMigrations`
 * die Prüf-Trigger auf bestehenden Datenbanken zentral neu anlegt und Bestandsdaten ggf. migriert.
 */

export const PLANSTAND_ARTEN = ["gültig", "Planung", "Variante", "abgeschlossen"] as const;
export const ZEILENARTEN = ["importiert", "geplant"] as const;
export const KAPAZITAET_EINHEITEN = ["Unterrichtsstunden", "Zeitstunden"] as const;
export const EINSATZSTATUS_WERTE = [
  "nur hier tätig",
  "Stammschule hier und auch anderswo tätig",
  "Stammschule anderswo",
] as const;
export const ABGANG_SICHERHEITEN = ["rechnerisch", "angekündigt", "feststehend"] as const;
export const FUEHRENDE_QUELLEN = ["SVWS", "Werkzeug"] as const;
/** Kanonische Anrechnungstöpfe in der Datenbank (`bedarf.anrechnung_aus`, `einsatz.anrechnung_aus`). */
export const ANRECHNUNG_TOPF_WERTE = [
  "Anrechnungsstunden der Schule",
  "Leitungszeit",
  "zweckgebunden",
] as const;
/** Zulässige Topf-Schreibweisen im Importpaket inkl. Altschreibweise `zweckgebundene Zuweisung` (wird beim Einlesen normalisiert). */
export const IMPORT_ANRECHNUNG_TOEPFE = [
  ...ANRECHNUNG_TOPF_WERTE,
  "zweckgebundene Zuweisung",
] as const;

/** Normalisiert bekannte Altschreibweisen (`zweckgebundene Zuweisung` -> `zweckgebunden`) am Dateneingang. */
export function normalisiereAnrechnungTopf(wert: string | null | undefined): string | null {
  if (wert === null || wert === undefined) return null;
  const trimmed = wert.trim();
  if (!trimmed) return null;
  if (trimmed === "zweckgebundene Zuweisung") return "zweckgebunden";
  return trimmed;
}
export const BEDARF_HERKUNFT_WERTE = [
  "Stundentafel",
  "Schulprogramm",
  "Rechtspflicht",
  "Organisation",
  "Gremium",
] as const;
export const BEDARF_SICHERHEITEN = ["feststehend", "berechnet", "geschätzt", "geplant"] as const;
export const STUNDENTAFEL_HALBJAHRE = ["beide", "nur das erste", "nur das zweite"] as const;
export const LERNGRUPPE_GILT_IN = ["beide", "nur 1. HJ", "nur 2. HJ"] as const;
export const LERNGRUPPE_KOOPERATIONEN = ["nein", "eigener Kurs mit Externen", "Kurs an Partnerschule"] as const;
export const ZUTEILUNG_EBENEN = [
  "Vorschlag der Fachschaft",
  "Vorbelegung der Schulleitung",
  "Entscheidung der Schulleitung",
] as const;
/** `vorschlag_eingereicht` stammt aus Entwurf und Musterschule, die Anwendung selbst schreibt `eingelesen`. */
export const FACHSCHAFTSSTATUS_WERTE = [
  "offen",
  "vorlage_ausgegeben",
  "vorschlag_eingereicht",
  "eingelesen",
  "entschieden",
] as const;
export const UV_KONFLIKT_STATUS_WERTE = ["offen", "in_klaerung", "geklaert_bleibt_so"] as const;
export const WUNSCH_RICHTUNGEN = ["übernehmen", "weiterführen", "abgeben", "fortbilden"] as const;
export const VEREINBARUNG_STATUS_WERTE = ["offen", "erreicht", "beendet"] as const;
export const BESETZUNGSVORGANG_STATUS_WERTE = ["in_ausschreibung", "uebergabe_laeuft"] as const;
export const VARIANTE_AKTIONEN = ["set", "insert", "delete"] as const;
export const RUECKMELDUNG_STATUS_WERTE = [
  "offen",
  "im_svws_berichtigen",
  "im_werkzeug_berichtigt",
  "bestaetigt",
] as const;
export const RUECKMELDUNG_BEZUG_TYPEN = [
  "stammdaten",
  "kapazitaet",
  "unterricht",
  "aufgabe",
  "qualifikation",
  "sonstiges",
] as const;
export const BERICHTIGUNG_QUELLEN = ["SVWS-Import", "Rueckmeldung", "Manuell"] as const;
export const BERICHTIGUNG_STATUS_WERTE = ["offen", "erledigt"] as const;
export const PORTAL_RICHTUNGEN = ["hin", "rueck"] as const;
export const PORTAL_UEBERTRAGUNGSWEGE = ["datei", "https_sync"] as const;
export const BENUTZER_ROLLEN = ["schulleitung", "sekretariat"] as const;
