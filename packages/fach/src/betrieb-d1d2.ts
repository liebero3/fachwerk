/**
 * H2-Betriebs- & D1/D2-Datenschutz-Fachlogik:
 * - Sicherungs-Aufbewahrung, sichere Einzel-/Sammel-Löschung mit Symlink-/Pfadschutz und Protokollierung
 * - 100 % klartextfreier D1/D2-Datenschutz- und Freigabe-Statusbericht (reine Aggregatabfragen)
 */
import fs from "node:fs";
import path from "node:path";
import { formatiereZeitpunktBerlin, withImmediateTransaction, type FachwerkConnection } from "@fachwerk/schema";
import { protokolliere } from "./protokoll.ts";
import { lokalesDatumDe } from "./stufe3-helfer.ts";
import { Fachfehler } from "./validierung.ts";

export const STANDARD_AUFBEWAHRUNG_TAGE = 30;
export const MIN_AUFBEWAHRUNG_TAGE = 7;
export const MAX_AUFBEWAHRUNG_TAGE = 365;
export const STANDARD_MINDEST_BEHALTEN = 3;
export const SICHERUNG_DATEINAME_RE = /^[a-zA-Z0-9._-]+\.sqlite$/;

const MS_PRO_TAG = 86_400_000;

export interface SicherungsDateiInfo {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
}

export type SicherungsHerkunft =
  | "manuell"
  | "vor_import"
  | "vor_uv_fassung"
  | "vor_uebergang_planung"
  | "vor_gvp_fassung"
  | "vor_variante"
  | "vor_portal_sync"
  | "sonstige";

export type SicherungsKategorie = "manuell" | "automatisch" | "sonstige";

export interface BewerteteSicherung extends SicherungsDateiInfo {
  herkunft: SicherungsHerkunft;
  herkunftLabel: string;
  kategorie: SicherungsKategorie;
  alterTage: number;
  ueberFrist: boolean;
  geschuetzt: boolean;
  abgelaufen: boolean;
  loeschbar: boolean;
}

export interface SicherungsAufbewahrungOptionen {
  /** Aufbewahrungsfrist in Tagen (Standard 30, zulässig 7–365). */
  aufbewahrungTage?: number;
  /** Mindestanzahl neuester Sicherungen, die immer geschützt bleiben (Standard 3, Minimum 1). */
  mindestBehalten?: number;
  /** Bewertungszeitpunkt für deterministische Tests (Standard: jetzt). */
  jetzt?: Date | string;
}

export interface SicherungsAufbewahrungBewertung {
  aufbewahrungTage: number;
  mindestBehalten: number;
  bewertetAm: string;
  gesamtAnzahl: number;
  gesamtBytes: number;
  aeltesteSicherung: string | null;
  neuesteSicherung: string | null;
  geschuetzteNamen: string[];
  abgelaufenAnzahl: number;
  abgelaufeneNamen: string[];
  eintraege: BewerteteSicherung[];
}

export interface SicherungenLesenOptionen {
  /** Optionale aktive DB-Verbindung, deren Datei vor Auflistung geschützt wird. */
  conn?: Pick<FachwerkConnection, "dbPath">;
  /** Optionaler expliziter Pfad zur aktiven SQLite-Datenbank (Vorrang vor `conn.dbPath`). */
  aktiveDbPfad?: string | null;
}

export interface SicherungLoeschenOptionen extends SicherungsAufbewahrungOptionen {
  /** Optionale DB-Verbindung für Serialisierung, DB-Schutz und Änderungsprotokoll. */
  conn?: FachwerkConnection;
  /** Optionaler expliziter Pfad zur aktiven SQLite-Datenbank (Vorrang vor `conn.dbPath`). */
  aktiveDbPfad?: string | null;
  /** Benutzerkennung für das Änderungsprotokoll (ohne Personendaten Dritter). */
  benutzer_kennung?: string;
}

export interface SicherungLoeschenErgebnis {
  geloescht: string[];
  verbleibend: number;
  freigegebenBytes: number;
}

export interface SicherungenBereinigenErgebnis extends SicherungLoeschenErgebnis {
  aufbewahrungTage: number;
  mindestBehalten: number;
}

export interface TechnischeSchutzmassnahme {
  id: string;
  titel: string;
  status: "aktiv" | "hinweis" | "inaktiv";
  statusLabel: string;
  detail: string;
}

export interface D1D2StatusberichtOptionen extends SicherungsAufbewahrungOptionen {
  /** Lokales Sicherungsverzeichnis (wird ignoriert, wenn `sicherungen` direkt übergeben werden). */
  backupDir?: string;
  /** Optionaler expliziter Pfad zur aktiven SQLite-Datenbank (Standard: `conn.dbPath`). */
  aktiveDbPfad?: string | null;
  /** Bereits eingelesene lokale Sicherungsdateien. */
  sicherungen?: readonly SicherungsDateiInfo[];
  /** Ob die TOTP-2FA-Pflicht im Kern aktiv ist (Standard: `process.env.FACHWERK_REQUIRE_2FA !== "0"`). */
  twoFactorRequired?: boolean;
}

export interface D1D2Statusbericht {
  erstellt_am_iso: string;
  erstellt_am_datum: string;
  erstellt_am_de: string;
  hinweis_klartextfrei: string;
  schul_rahmen: {
    eingerichtet: boolean;
    uebungsdaten_aktiv: boolean;
    schulform: string;
    benutzerkonten: {
      gesamt: number;
      schulleitung: number;
      sekretariat: number;
      sonstige: number;
      mit_2fa: number;
      ohne_2fa: number;
    };
  };
  d1_verwaltungsdaten: {
    schalter: {
      geburtsdatum_abgang: boolean;
      probezeit_hinweis: boolean;
      gvp_anrechnung_kollegium: boolean;
      alle_standard_aus: boolean;
    };
    zaehlungen: {
      aktive_personen: number;
      platzhalter: number;
      planstaende: {
        gesamt: number;
        gueltig: number;
        planung: number;
        variante: number;
        abgeschlossen: number;
        sonstige: number;
      };
      uv_fassungen: number;
      gvp_fassungen: number;
      offene_rueckmeldungen: number;
      offene_svws_berichtigungen: number;
    };
  };
  d2_selbstauskunft_vereinbarungen: {
    schalter: {
      selbstauskunft_aktiv: boolean;
    };
    zaehlungen: {
      wuensche_gesamt: number;
      wuensche_aktiv: number;
      wuensche_abgelaufen: number;
      freiwillige_kenntnisse: number;
      vereinbarungen_gesamt: number;
      vereinbarungen_beidseitig_bestaetigt: number;
      vereinbarungen_offen_bestaetigung: number;
    };
    portal_kopplung: {
      konfiguriert: boolean;
      gekoppelte_personen: number;
      offene_kopplungscodes: number;
      ausgetauschte_pakete: number;
      pakete_hin: number;
      pakete_rueck: number;
    };
  };
  speicherbegrenzung: {
    aufbewahrung_tage: number;
    mindest_behalten: number;
    sicherungen_anzahl: number;
    gesamt_bytes: number;
    aelteste_sicherung: string | null;
    neueste_sicherung: string | null;
    abgelaufen_anzahl: number;
    geschuetzt_anzahl: number;
    hinweis_kl2_kl3_in_sicherungen: string;
  };
  technische_schutzmassnahmen: TechnischeSchutzmassnahme[];
}

/** Prüft streng auf einen zulässigen lokalen `.sqlite`-Dateinamen ohne Pfadbestandteile. */
export function pruefeSicherungsDateiname(dateiname: string): string {
  if (
    typeof dateiname !== "string" ||
    dateiname.length === 0 ||
    dateiname.length > 255 ||
    dateiname.includes("/") ||
    dateiname.includes("\\") ||
    dateiname.includes("\0") ||
    dateiname.includes("..") ||
    dateiname.startsWith(".") ||
    !SICHERUNG_DATEINAME_RE.test(dateiname)
  ) {
    throw new Fachfehler(
      "Ungültiger Sicherungsdateiname. Zulässig sind ausschließlich einfache .sqlite-Dateinamen ohne Pfadangaben.",
      400,
      "UNGUELTIGER_DATEINAME",
    );
  }
  return dateiname;
}

/** Parst den optionalen Query-Parameter `aufbewahrungTage` streng (7–365); wirft bei Ungültigkeit Fachfehler 400. */
export function parseAufbewahrungTageQuery(
  quelle: URLSearchParams | string | null | undefined,
): number | undefined {
  const raw = quelle instanceof URLSearchParams ? quelle.get("aufbewahrungTage") : quelle;
  if (raw === null || raw === undefined || raw === "") return undefined;
  if (!/^\d+$/.test(raw)) {
    throw new Fachfehler(
      `Parameter aufbewahrungTage muss eine ganze Zahl zwischen ${MIN_AUFBEWAHRUNG_TAGE} und ${MAX_AUFBEWAHRUNG_TAGE} sein.`,
      400,
      "UNGUELTIGE_AUFBEWAHRUNGSFRIST",
    );
  }
  const n = Number.parseInt(raw, 10);
  if (n < MIN_AUFBEWAHRUNG_TAGE || n > MAX_AUFBEWAHRUNG_TAGE) {
    throw new Fachfehler(
      `Aufbewahrungsfrist muss zwischen ${MIN_AUFBEWAHRUNG_TAGE} und ${MAX_AUFBEWAHRUNG_TAGE} Tagen liegen.`,
      400,
      "UNGUELTIGE_AUFBEWAHRUNGSFRIST",
    );
  }
  return n;
}

/** Klassifiziert die Herkunft einer Sicherungsdatei anhand ihres Dateinamenpräfixes. */
export function klassifiziereSicherungsHerkunft(name: string): {
  herkunft: SicherungsHerkunft;
  herkunftLabel: string;
  kategorie: SicherungsKategorie;
} {
  if (name.startsWith("sicherung-")) {
    return { herkunft: "manuell", herkunftLabel: "Manuell", kategorie: "manuell" };
  }
  if (name.startsWith("sicherungspunkt-")) {
    return { herkunft: "manuell", herkunftLabel: "Manuell (UV-Punkt)", kategorie: "manuell" };
  }
  if (name.startsWith("vor-import-") || name.startsWith("vor-musterschule-")) {
    return { herkunft: "vor_import", herkunftLabel: "Automatisch (vor Import)", kategorie: "automatisch" };
  }
  if (name.startsWith("vor-uv-fassung-")) {
    return { herkunft: "vor_uv_fassung", herkunftLabel: "Automatisch (vor UV-Fassung)", kategorie: "automatisch" };
  }
  if (name.startsWith("vor-uebergang-planung-")) {
    return {
      herkunft: "vor_uebergang_planung",
      herkunftLabel: "Automatisch (vor Planungsübergang)",
      kategorie: "automatisch",
    };
  }
  if (name.startsWith("vor-gvp-fassung-")) {
    return { herkunft: "vor_gvp_fassung", herkunftLabel: "Automatisch (vor GVP-Fassung)", kategorie: "automatisch" };
  }
  if (name.startsWith("vor-variante-")) {
    return { herkunft: "vor_variante", herkunftLabel: "Automatisch (vor Variante)", kategorie: "automatisch" };
  }
  if (name.startsWith("vor-portal-sync-") || name.startsWith("vor-portal-rueck-")) {
    return {
      herkunft: "vor_portal_sync",
      herkunftLabel: "Automatisch (vor Portal-Abgleich)",
      kategorie: "automatisch",
    };
  }
  return { herkunft: "sonstige", herkunftLabel: "Sonstige", kategorie: "sonstige" };
}

function pruefeAufbewahrungOptionen(optionen?: SicherungsAufbewahrungOptionen): {
  aufbewahrungTage: number;
  mindestBehalten: number;
  jetztDate: Date;
} {
  const aufbewahrungTage = optionen?.aufbewahrungTage ?? STANDARD_AUFBEWAHRUNG_TAGE;
  if (
    typeof aufbewahrungTage !== "number" ||
    !Number.isInteger(aufbewahrungTage) ||
    aufbewahrungTage < MIN_AUFBEWAHRUNG_TAGE ||
    aufbewahrungTage > MAX_AUFBEWAHRUNG_TAGE
  ) {
    throw new Fachfehler(
      `Aufbewahrungsfrist muss eine ganze Zahl zwischen ${MIN_AUFBEWAHRUNG_TAGE} und ${MAX_AUFBEWAHRUNG_TAGE} Tagen sein.`,
      400,
      "UNGUELTIGE_AUFBEWAHRUNGSFRIST",
    );
  }

  const mindestBehalten = optionen?.mindestBehalten ?? STANDARD_MINDEST_BEHALTEN;
  if (typeof mindestBehalten !== "number" || !Number.isInteger(mindestBehalten) || mindestBehalten < 1) {
    throw new Fachfehler(
      "Mindestanzahl geschützter Sicherungen muss eine ganze Zahl ab 1 sein.",
      400,
      "UNGUELTIGE_MINDESTANZAHL",
    );
  }

  const jetztDate =
    optionen?.jetzt instanceof Date
      ? new Date(optionen.jetzt.getTime())
      : typeof optionen?.jetzt === "string"
        ? new Date(optionen.jetzt)
        : new Date();
  if (Number.isNaN(jetztDate.getTime())) {
    throw new Fachfehler("Ungültiger Bewertungszeitpunkt.", 400, "UNGUELTIGER_ZEITPUNKT");
  }

  return { aufbewahrungTage, mindestBehalten, jetztDate };
}

function zeitstempelMs(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function vergleicheNeuesteZuerst(a: SicherungsDateiInfo, b: SicherungsDateiInfo): number {
  return zeitstempelMs(b.modifiedAt) - zeitstempelMs(a.modifiedAt) || b.name.localeCompare(a.name);
}

/**
 * Bewertet eine Liste lokaler `.sqlite`-Sicherungen gegen Aufbewahrungsfrist und Mindestschutz.
 * Die neuesten `mindestBehalten` Sicherungen gelten immer als geschützt (nie als abgelaufen/löschbar).
 */
export function bewerteSicherungsAufbewahrung(
  sicherungen: readonly SicherungsDateiInfo[],
  optionen?: SicherungsAufbewahrungOptionen,
): SicherungsAufbewahrungBewertung {
  const { aufbewahrungTage, mindestBehalten, jetztDate } = pruefeAufbewahrungOptionen(optionen);
  const jetztMs = jetztDate.getTime();
  const fristMs = aufbewahrungTage * MS_PRO_TAG;

  const sortiert = [...sicherungen].sort(vergleicheNeuesteZuerst);
  const eintraege: BewerteteSicherung[] = sortiert.map((s, index) => {
    const alterMs = Math.max(0, jetztMs - zeitstempelMs(s.modifiedAt));
    const alterTage = Math.floor(alterMs / MS_PRO_TAG);
    const ueberFrist = alterMs > fristMs;
    const geschuetzt = index < mindestBehalten;
    const abgelaufen = !geschuetzt && ueberFrist;
    const loeschbar = !geschuetzt;
    const klass = klassifiziereSicherungsHerkunft(s.name);
    return {
      name: s.name,
      sizeBytes: s.sizeBytes,
      modifiedAt: s.modifiedAt,
      ...klass,
      alterTage,
      ueberFrist,
      geschuetzt,
      abgelaufen,
      loeschbar,
    };
  });

  const gesamtBytes = eintraege.reduce((sum, e) => sum + e.sizeBytes, 0);
  const geschuetzteNamen = eintraege.filter((e) => e.geschuetzt).map((e) => e.name);
  const abgelaufeneNamen = eintraege.filter((e) => e.abgelaufen).map((e) => e.name);

  return {
    aufbewahrungTage,
    mindestBehalten,
    bewertetAm: jetztDate.toISOString(),
    gesamtAnzahl: eintraege.length,
    gesamtBytes,
    aeltesteSicherung: eintraege.length > 0 ? eintraege[eintraege.length - 1]!.modifiedAt : null,
    neuesteSicherung: eintraege.length > 0 ? eintraege[0]!.modifiedAt : null,
    geschuetzteNamen,
    abgelaufenAnzahl: abgelaufeneNamen.length,
    abgelaufeneNamen,
    eintraege,
  };
}

function ermittleAktivenDbPfad(optionen?: SicherungenLesenOptionen): string | null {
  const raw = optionen?.aktiveDbPfad ?? optionen?.conn?.dbPath;
  if (!raw || raw === ":memory:") return null;
  const aufgeloest = path.resolve(raw);
  try {
    return fs.realpathSync(aufgeloest);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(aufgeloest)), path.basename(aufgeloest));
    } catch {
      return aufgeloest;
    }
  }
}

function loeseSicheresBackupVerzeichnis(backupDir: string): string | null {
  if (!backupDir || !fs.existsSync(backupDir)) return null;
  const realDir = fs.realpathSync(backupDir);
  const stat = fs.lstatSync(realDir);
  if (!stat.isDirectory()) {
    throw new Fachfehler("Sicherungsverzeichnis ist kein gültiger Ordner.", 400, "UNGUELTIGES_VERZEICHNIS");
  }
  return realDir;
}

function pruefeSichereZieldatei(
  realDir: string,
  dateiname: string,
  geschuetzterDbPfad?: string | null,
): { targetPath: string; lstat: fs.Stats } {
  pruefeSicherungsDateiname(dateiname);
  const targetPath = path.resolve(realDir, dateiname);
  const erwartetesPraefix = realDir.endsWith(path.sep) ? realDir : `${realDir}${path.sep}`;
  if (path.dirname(targetPath) !== realDir || !targetPath.startsWith(erwartetesPraefix)) {
    throw new Fachfehler("Pfad liegt außerhalb des Sicherungsverzeichnisses.", 400, "UNGUELTIGER_PFAD");
  }

  let lstat: fs.Stats;
  try {
    lstat = fs.lstatSync(targetPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new Fachfehler(`Sicherung nicht gefunden: ${dateiname}`, 404, "SICHERUNG_NICHT_GEFUNDEN");
    }
    throw err;
  }

  if (lstat.isSymbolicLink()) {
    throw new Fachfehler(
      "Symbolische Links im Sicherungsverzeichnis werden aus Sicherheitsgründen abgewiesen.",
      400,
      "SYMLINK_ABGEWIESEN",
    );
  }
  if (!lstat.isFile()) {
    throw new Fachfehler("Ziel ist keine reguläre Sicherungsdatei.", 400, "KEINE_REGULAERE_DATEI");
  }

  const realTarget = fs.realpathSync(targetPath);
  if (path.dirname(realTarget) !== realDir || realTarget !== targetPath) {
    throw new Fachfehler("Zieldatei verlässt das Sicherungsverzeichnis.", 400, "UNGUELTIGER_PFAD");
  }
  if (geschuetzterDbPfad && realTarget === geschuetzterDbPfad) {
    throw new Fachfehler(
      "Die aktive Fachwerk-Datenbankdatei darf nicht als Sicherung gelöscht werden.",
      409,
      "AKTIVE_DATENBANK_GESCHUETZT",
    );
  }

  return { targetPath, lstat };
}

/** Liest alle regulären, nicht-symbolischen `.sqlite`-Sicherungsdateien eines Verzeichnisses, neueste zuerst. */
export function leseSicherungsDateien(backupDir: string, optionen?: SicherungenLesenOptionen): SicherungsDateiInfo[] {
  const realDir = loeseSicheresBackupVerzeichnis(backupDir);
  if (!realDir) return [];
  const geschuetzterDbPfad = ermittleAktivenDbPfad(optionen);

  const result: SicherungsDateiInfo[] = [];
  for (const name of fs.readdirSync(realDir)) {
    if (
      !SICHERUNG_DATEINAME_RE.test(name) ||
      name.includes("..") ||
      name.startsWith(".") ||
      name.includes("/") ||
      name.includes("\\")
    ) {
      continue;
    }
    const fullPath = path.resolve(realDir, name);
    if (path.dirname(fullPath) !== realDir) continue;
    try {
      const lstat = fs.lstatSync(fullPath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) continue;
      if (geschuetzterDbPfad && fs.realpathSync(fullPath) === geschuetzterDbPfad) continue;
      result.push({
        name,
        sizeBytes: lstat.size,
        modifiedAt: lstat.mtime.toISOString(),
      });
    } catch {
      // Datei wurde zwischenzeitlich entfernt oder ist unzugänglich
    }
  }
  return result.sort(vergleicheNeuesteZuerst);
}

/**
 * Löscht eine einzelne lokale `.sqlite`-Sicherung nach strenger Pfad-, Symlink- und Mindestschutzprüfung.
 * Verweigert das Löschen geschützter Sicherungen oder der aktiven Datenbankdatei mit HTTP 409.
 */
export function loescheSicherungSicher(
  backupDir: string,
  dateiname: string,
  optionen?: SicherungLoeschenOptionen,
): SicherungLoeschenErgebnis {
  pruefeSicherungsDateiname(dateiname);
  const { aufbewahrungTage, mindestBehalten, jetztDate } = pruefeAufbewahrungOptionen(optionen);

  const ausfuehren = (): SicherungLoeschenErgebnis => {
    const realDir = loeseSicheresBackupVerzeichnis(backupDir);
    if (!realDir) {
      throw new Fachfehler(`Sicherung nicht gefunden: ${dateiname}`, 404, "SICHERUNG_NICHT_GEFUNDEN");
    }
    const geschuetzterDbPfad = ermittleAktivenDbPfad(optionen);

    const { targetPath, lstat } = pruefeSichereZieldatei(realDir, dateiname, geschuetzterDbPfad);
    const alle = leseSicherungsDateien(realDir, { aktiveDbPfad: geschuetzterDbPfad });
    const bewertung = bewerteSicherungsAufbewahrung(alle, {
      aufbewahrungTage,
      mindestBehalten,
      jetzt: jetztDate,
    });

    const eintrag = bewertung.eintraege.find((e) => e.name === dateiname);
    if (!eintrag) {
      throw new Fachfehler(`Sicherung nicht gefunden: ${dateiname}`, 404, "SICHERUNG_NICHT_GEFUNDEN");
    }
    if (eintrag.geschuetzt) {
      throw new Fachfehler(
        `Die Sicherung „${dateiname}“ gehört zu den ${mindestBehalten} neuesten geschützten Sicherungen und kann nicht entfernt werden.`,
        409,
        "SICHERUNG_GESCHUETZT",
      );
    }
    if (alle.length - 1 < mindestBehalten) {
      throw new Fachfehler(
        `Es müssen mindestens ${mindestBehalten} lokale Sicherungen erhalten bleiben.`,
        409,
        "MINDESTANZAHL_SICHERUNGEN",
      );
    }

    // Unmittelbar vor dem Löschen erneut prüfen (Schutz vor Symlink-Austausch)
    pruefeSichereZieldatei(realDir, dateiname, geschuetzterDbPfad);
    try {
      fs.unlinkSync(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new Fachfehler(`Sicherung nicht gefunden: ${dateiname}`, 404, "SICHERUNG_NICHT_GEFUNDEN");
      }
      throw err;
    }

    const verbleibend = leseSicherungsDateien(realDir, { aktiveDbPfad: geschuetzterDbPfad }).length;
    const freigegebenBytes = lstat.size;

    if (optionen?.conn) {
      protokolliere(optionen.conn, {
        benutzer_kennung: optionen.benutzer_kennung ?? "system",
        tabelle: "backup",
        datensatz_id: dateiname,
        aktion: "sicherung_geloescht",
        alt: { dateiname, sizeBytes: freigegebenBytes },
        neu: { verbleibend, mindestBehalten },
      });
    }

    return {
      geloescht: [dateiname],
      verbleibend,
      freigegebenBytes,
    };
  };

  return optionen?.conn ? withImmediateTransaction(optionen.conn.sqlite, ausfuehren) : ausfuehren();
}

/**
 * Bereinigt alle abgelaufenen lokalen `.sqlite`-Sicherungen über `aufbewahrungTage`.
 * Die neuesten `mindestBehalten` Sicherungen sowie die aktive Datenbankdatei bleiben geschützt.
 */
export function bereinigeAbgelaufeneSicherungen(
  backupDir: string,
  optionen?: SicherungLoeschenOptionen,
): SicherungenBereinigenErgebnis {
  const { aufbewahrungTage, mindestBehalten, jetztDate } = pruefeAufbewahrungOptionen(optionen);
  let hatFehler = false;
  let fehler: unknown;

  const ausfuehren = (): SicherungenBereinigenErgebnis => {
    const realDir = loeseSicheresBackupVerzeichnis(backupDir);
    if (!realDir) {
      return {
        geloescht: [],
        verbleibend: 0,
        freigegebenBytes: 0,
        aufbewahrungTage,
        mindestBehalten,
      };
    }
    const geschuetzterDbPfad = ermittleAktivenDbPfad(optionen);

    const alle = leseSicherungsDateien(realDir, { aktiveDbPfad: geschuetzterDbPfad });
    const bewertung = bewerteSicherungsAufbewahrung(alle, {
      aufbewahrungTage,
      mindestBehalten,
      jetzt: jetztDate,
    });

    // Älteste abgelaufene zuerst entfernen; niemals unter mindestBehalten fallen
    const kandidaten = bewertung.eintraege.filter((e) => e.abgelaufen && !e.geschuetzt && e.loeschbar).reverse();
    const geloescht: string[] = [];
    let freigegebenBytes = 0;
    let verbleibend = alle.length;

    try {
      for (const kandidat of kandidaten) {
        if (verbleibend <= mindestBehalten) break;
        let ziel: { targetPath: string; lstat: fs.Stats };
        try {
          ziel = pruefeSichereZieldatei(realDir, kandidat.name, geschuetzterDbPfad);
        } catch (err) {
          if (err instanceof Fachfehler && err.code === "SICHERUNG_NICHT_GEFUNDEN") {
            verbleibend = leseSicherungsDateien(realDir, { aktiveDbPfad: geschuetzterDbPfad }).length;
            continue;
          }
          throw err;
        }
        try {
          fs.unlinkSync(ziel.targetPath);
        } catch (err) {
          if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
            verbleibend = leseSicherungsDateien(realDir, { aktiveDbPfad: geschuetzterDbPfad }).length;
            continue;
          }
          throw err;
        }
        geloescht.push(kandidat.name);
        freigegebenBytes += ziel.lstat.size;
        verbleibend -= 1;
      }
    } catch (err) {
      hatFehler = true;
      fehler = err;
    } finally {
      verbleibend = leseSicherungsDateien(realDir, { aktiveDbPfad: geschuetzterDbPfad }).length;
      if (optionen?.conn && geloescht.length > 0) {
        protokolliere(optionen.conn, {
          benutzer_kennung: optionen.benutzer_kennung ?? "system",
          tabelle: "backup",
          datensatz_id: "bereinigung",
          aktion: "sicherungen_bereinigt",
          alt: {
            anzahl: geloescht.length,
            dateien: geloescht,
            freigegebenBytes,
          },
          neu: {
            verbleibend,
            aufbewahrungTage,
            mindestBehalten,
            ...(hatFehler ? { teilfehler: true } : {}),
          },
        });
      }
    }

    return {
      geloescht,
      verbleibend,
      freigegebenBytes,
      aufbewahrungTage,
      mindestBehalten,
    };
  };

  const ergebnis = optionen?.conn ? withImmediateTransaction(optionen.conn.sqlite, ausfuehren) : ausfuehren();
  if (hatFehler) throw fehler;
  return ergebnis;
}

function leseZaehler(sqlite: FachwerkConnection["sqlite"], sql: string, ...params: unknown[]): number {
  const row = sqlite.prepare(sql).get(...params) as { cnt?: number | null } | undefined;
  return Number(row?.cnt ?? 0);
}

/**
 * Erstellt den 100 % klartextfreien D1/D2-Datenschutz- und Freigabe-Statusbericht.
 * Führt ausschließlich Aggregat-, Schalter- und Technikabfragen aus – es werden keine
 * Namen, Kürzel, Geburtsdaten, E-Mails, Dateinamen oder Klartext-Inhalte aus Klasse 2/3 gelesen.
 */
export function erstelleD1D2Statusbericht(
  conn: FachwerkConnection,
  optionen?: D1D2StatusberichtOptionen,
): D1D2Statusbericht {
  const { aufbewahrungTage, mindestBehalten, jetztDate } = pruefeAufbewahrungOptionen(optionen);
  const heuteIso = lokalesDatumDe(jetztDate);
  const twoFactorRequired = optionen?.twoFactorRequired ?? process.env.FACHWERK_REQUIRE_2FA !== "0";

  // 1. Schuleinstellungen (ausschließlich Schulform & boolesche Schalter – kein Schulname!)
  const einst = conn.sqlite
    .prepare(
      `SELECT schulform, geburtsdatum_abgang, probezeit_hinweis, gvp_anrechnung_kollegium,
              selbstauskunft_aktiv, uebungsdaten_aktiv
       FROM schule_einstellung LIMIT 1`,
    )
    .get() as
    | {
        schulform: string | null;
        geburtsdatum_abgang: number | null;
        probezeit_hinweis: number | null;
        gvp_anrechnung_kollegium: number | null;
        selbstauskunft_aktiv: number | null;
        uebungsdaten_aktiv: number | null;
      }
    | undefined;

  // 2. Benutzerkonten nach Rolle & 2FA-Status (niemals Namen oder E-Mails lesen!)
  const userRows = conn.sqlite
    .prepare(
      `SELECT role, COALESCE(two_factor_enabled, 0) AS tfa, COUNT(*) AS cnt
       FROM "user"
       GROUP BY role, COALESCE(two_factor_enabled, 0)`,
    )
    .all() as Array<{ role: string | null; tfa: number; cnt: number }>;

  const benutzerkonten = {
    gesamt: 0,
    schulleitung: 0,
    sekretariat: 0,
    sonstige: 0,
    mit_2fa: 0,
    ohne_2fa: 0,
  };
  for (const r of userRows) {
    const cnt = Number(r.cnt ?? 0);
    benutzerkonten.gesamt += cnt;
    if (r.role === "schulleitung") benutzerkonten.schulleitung += cnt;
    else if (r.role === "sekretariat") benutzerkonten.sekretariat += cnt;
    else benutzerkonten.sonstige += cnt;
    if (Number(r.tfa) === 1) benutzerkonten.mit_2fa += cnt;
    else benutzerkonten.ohne_2fa += cnt;
  }

  // 3. Schutzklasse 1 (D1 – Verwaltungsdaten)
  const personRows = conn.sqlite
    .prepare(`SELECT COALESCE(ist_platzhalter, 0) AS ph, COUNT(*) AS cnt FROM person GROUP BY COALESCE(ist_platzhalter, 0)`)
    .all() as Array<{ ph: number; cnt: number }>;
  let aktivePersonen = 0;
  let platzhalter = 0;
  for (const r of personRows) {
    if (Number(r.ph) === 1) platzhalter += Number(r.cnt ?? 0);
    else aktivePersonen += Number(r.cnt ?? 0);
  }

  const planRows = conn.sqlite
    .prepare(`SELECT art, COUNT(*) AS cnt FROM planstand GROUP BY art`)
    .all() as Array<{ art: string | null; cnt: number }>;
  const planstaende = {
    gesamt: 0,
    gueltig: 0,
    planung: 0,
    variante: 0,
    abgeschlossen: 0,
    sonstige: 0,
  };
  for (const r of planRows) {
    const cnt = Number(r.cnt ?? 0);
    planstaende.gesamt += cnt;
    if (r.art === "gültig") planstaende.gueltig += cnt;
    else if (r.art === "Planung") planstaende.planung += cnt;
    else if (r.art === "Variante") planstaende.variante += cnt;
    else if (r.art === "abgeschlossen") planstaende.abgeschlossen += cnt;
    else planstaende.sonstige += cnt;
  }

  const uvFassungen = leseZaehler(conn.sqlite, `SELECT COUNT(*) AS cnt FROM uv_fassung`);
  const gvpFassungen = leseZaehler(conn.sqlite, `SELECT COUNT(*) AS cnt FROM gvp_fassung`);
  const offeneRueckmeldungen = leseZaehler(conn.sqlite, `SELECT COUNT(*) AS cnt FROM rueckmeldung WHERE status = 'offen'`);
  const offeneSvwsBerichtigungen = leseZaehler(
    conn.sqlite,
    `SELECT COUNT(*) AS cnt FROM svws_berichtigung WHERE status = 'offen'`,
  );

  const d1Schalter = {
    geburtsdatum_abgang: Boolean(einst?.geburtsdatum_abgang),
    probezeit_hinweis: Boolean(einst?.probezeit_hinweis),
    gvp_anrechnung_kollegium: Boolean(einst?.gvp_anrechnung_kollegium),
    alle_standard_aus:
      !einst?.geburtsdatum_abgang && !einst?.probezeit_hinweis && !einst?.gvp_anrechnung_kollegium,
  };

  // 4. Schutzklassen 2 & 3 (D2 – Selbstauskunft & Vereinbarungen)
  const wunschRow = conn.sqlite
    .prepare(
      `SELECT
         COUNT(*) AS gesamt,
         COALESCE(SUM(CASE WHEN verfaellt_am >= ? THEN 1 ELSE 0 END), 0) AS aktiv,
         COALESCE(SUM(CASE WHEN verfaellt_am < ? THEN 1 ELSE 0 END), 0) AS abgelaufen
       FROM wunsch`,
    )
    .get(heuteIso, heuteIso) as { gesamt: number; aktiv: number; abgelaufen: number } | undefined;

  const freiwilligeKenntnisse = leseZaehler(
    conn.sqlite,
    `SELECT COUNT(*) AS cnt FROM person_qualifikation
     WHERE erfasst_quelle = 'Selbstauskunft' OR nachweis = 'Selbstauskunft'`,
  );

  const verRow = conn.sqlite
    .prepare(
      `SELECT
         COUNT(*) AS gesamt,
         COALESCE(SUM(CASE WHEN von_beiden_bestaetigt = 1 THEN 1 ELSE 0 END), 0) AS bestaetigt
       FROM vereinbarung`,
    )
    .get() as { gesamt: number; bestaetigt: number } | undefined;

  const vereinbarungenGesamt = Number(verRow?.gesamt ?? 0);
  const vereinbarungenBestaetigt = Number(verRow?.bestaetigt ?? 0);

  const portalVerbRow = conn.sqlite
    .prepare(
      `SELECT CASE
         WHEN portal_sign_pub_jwk_json IS NOT NULL
          AND portal_enc_pub_jwk_json IS NOT NULL
          AND kanal_id IS NOT NULL
          AND kanal_id != ''
         THEN 1 ELSE 0 END AS konfiguriert
       FROM portal_verbindung LIMIT 1`,
    )
    .get() as { konfiguriert: number } | undefined;
  const portalKonfiguriert = Number(portalVerbRow?.konfiguriert ?? 0) === 1;

  const gekoppeltePersonen = leseZaehler(
    conn.sqlite,
    `SELECT COUNT(DISTINCT person_id) AS cnt FROM person_extern
     WHERE quelle = 'OIDC' AND oidc_sub IS NOT NULL AND oidc_sub != ''`,
  );
  const offeneKopplungscodes = leseZaehler(
    conn.sqlite,
    `SELECT COUNT(*) AS cnt FROM portal_kopplungscode
     WHERE eingeloest_am IS NULL AND gueltig_bis >= ?`,
    heuteIso,
  );

  const paketRows = conn.sqlite
    .prepare(`SELECT richtung, COUNT(*) AS cnt FROM portal_paket_log GROUP BY richtung`)
    .all() as Array<{ richtung: string | null; cnt: number }>;
  let paketeHin = 0;
  let paketeRueck = 0;
  let paketeGesamt = 0;
  for (const r of paketRows) {
    const cnt = Number(r.cnt ?? 0);
    paketeGesamt += cnt;
    if (r.richtung === "hin") paketeHin += cnt;
    else if (r.richtung === "rueck") paketeRueck += cnt;
  }

  const selbstauskunftAktiv = Boolean(einst?.selbstauskunft_aktiv);

  // 5. Speicherbegrenzung / Löschkonzept (lokale Sicherungspunkte, ohne Dateinamen im Bericht!)
  const sicherungenListe =
    optionen?.sicherungen !== undefined
      ? optionen.sicherungen
      : optionen?.backupDir
        ? leseSicherungsDateien(optionen.backupDir, { conn, aktiveDbPfad: optionen.aktiveDbPfad })
        : [];
  const bewertung = bewerteSicherungsAufbewahrung(sicherungenListe, {
    aufbewahrungTage,
    mindestBehalten,
    jetzt: jetztDate,
  });

  // 6. Technische Schutzmaßnahmen (abgeleiteter Sachstatus)
  const secureDeleteVal = Number(conn.sqlite.pragma("secure_delete", { simple: true }) ?? 0);
  const secureDeleteAktiv = secureDeleteVal === 1 || secureDeleteVal === 2;
  const foreignKeysAktiv = Number(conn.sqlite.pragma("foreign_keys", { simple: true }) ?? 0) === 1;

  const protokollGesamt = leseZaehler(conn.sqlite, `SELECT COUNT(*) AS cnt FROM aenderungsprotokoll`);
  const protokollKlartextTreffer = leseZaehler(
    conn.sqlite,
    `SELECT COUNT(*) AS cnt FROM aenderungsprotokoll
     WHERE tabelle IN ('wunsch', 'vereinbarung')
       AND (
         COALESCE(alt_wert_json, '') LIKE '%"text_inhalt"%'
         OR COALESCE(neu_wert_json, '') LIKE '%"text_inhalt"%'
         OR COALESCE(alt_wert_json, '') LIKE '%"ziel"%'
         OR COALESCE(neu_wert_json, '') LIKE '%"ziel"%'
         OR COALESCE(alt_wert_json, '') LIKE '%"unterstuetzung"%'
         OR COALESCE(neu_wert_json, '') LIKE '%"unterstuetzung"%'
       )`,
  );

  const technischeSchutzmassnahmen: TechnischeSchutzmassnahme[] = [
    {
      id: "totp_2fa",
      titel: "TOTP-Zwei-Faktor-Pflicht im Kern",
      status: !twoFactorRequired ? "hinweis" : benutzerkonten.ohne_2fa === 0 ? "aktiv" : "hinweis",
      statusLabel: !twoFactorRequired
        ? "Testmodus (deaktiviert)"
        : benutzerkonten.ohne_2fa === 0
          ? "Aktiv"
          : "Pflicht aktiv (Einrichtung offen)",
      detail: !twoFactorRequired
        ? "Die verpflichtende Zwei-Faktor-Anmeldung ist derzeit per Testkonfiguration deaktiviert; im Produktivbetrieb zwingend aktivieren."
        : benutzerkonten.gesamt === 0
          ? "Die Zwei-Faktor-Pflicht im Kern ist aktiv; es ist noch kein lokales Benutzerkonto angelegt."
          : benutzerkonten.ohne_2fa === 0
            ? `Die Zwei-Faktor-Pflicht ist aktiv; alle ${benutzerkonten.gesamt} lokalen Konten haben TOTP eingerichtet.`
            : `Die Zwei-Faktor-Pflicht ist aktiv; bei ${benutzerkonten.ohne_2fa} von ${benutzerkonten.gesamt} Konten steht die TOTP-Ersteinrichtung noch aus (Fachbereiche bis dahin gesperrt).`,
    },
    {
      id: "sqlite_secure_delete",
      titel: "Physisches Überschreiben gelöschter Datensätze (SQLite)",
      status: secureDeleteAktiv ? "aktiv" : "inaktiv",
      statusLabel: secureDeleteAktiv ? "Aktiv (PRAGMA secure_delete = ON)" : "Nicht aktiv",
      detail: secureDeleteAktiv
        ? "PRAGMA secure_delete = ON ist in der laufenden Datenbankverbindung aktiv; entfernte Zeilen werden beim Löschen überschrieben."
        : "PRAGMA secure_delete ist in der aktuellen Datenbankverbindung nicht aktiviert.",
    },
    {
      id: "sqlite_foreign_keys",
      titel: "Referenzielle Integrität & kaskadierendes Löschen",
      status: foreignKeysAktiv ? "aktiv" : "inaktiv",
      statusLabel: foreignKeysAktiv ? "Aktiv (PRAGMA foreign_keys = ON)" : "Nicht aktiv",
      detail: foreignKeysAktiv
        ? "PRAGMA foreign_keys = ON erzwingt Fremdschlüsselbindungen und kaskadierendes Entfernen abhängiger Datensätze."
        : "PRAGMA foreign_keys ist nicht aktiviert.",
    },
    {
      id: "portal_jwe_jws",
      titel: "Verschlüsselter Paketaustausch Kern ↔ Portal (JWE+JWS)",
      status: portalKonfiguriert ? "aktiv" : "hinweis",
      statusLabel: portalKonfiguriert ? "Aktiv (JWE+JWS konfiguriert)" : "Nicht gekoppelt (nur Baustein 1)",
      detail: portalKonfiguriert
        ? "Ende-zu-Ende-Verschlüsselung und Signatur (JWE+JWS mit Kurvenbindung, Kanal-ID und Replay-Schutz) zwischen Kern und Portal sind eingerichtet."
        : "Aktuell ist kein ausgelagertes Lehrkräfte-Portal gekoppelt; bei Aktivierung von Stufe 4 wird verschlüsselter JWE+JWS-Paketaustausch erzwungen.",
    },
    {
      id: "protokoll_klartextausschluss",
      titel: "Klartextausschluss im Änderungsprotokoll (Schutzklassen 2 & 3)",
      status: protokollKlartextTreffer === 0 ? "aktiv" : "inaktiv",
      statusLabel: protokollKlartextTreffer === 0 ? "Bestätigt" : "Prüfbedarf",
      detail:
        protokollKlartextTreffer === 0
          ? `Geprüft über ${protokollGesamt} Protokolleinträge: keine Klartext-Inhaltsfelder aus Wünschen oder Vereinbarungen im Änderungsprotokoll.`
          : `${protokollKlartextTreffer} Protokolleinträge enthalten potentielle Klartext-Schlüssel aus Schutzklasse 2 oder 3.`,
    },
    {
      id: "datenschutz_schalter",
      titel: "Datenschutz-Wahlschalter (D1 & D2)",
      status: d1Schalter.alle_standard_aus && !selbstauskunftAktiv ? "aktiv" : "hinweis",
      statusLabel:
        d1Schalter.alle_standard_aus && !selbstauskunftAktiv ? "Alle Standard-Aus" : "Einzelne Schalter aktiv",
      detail:
        d1Schalter.alle_standard_aus && !selbstauskunftAktiv
          ? "Alle vier datenschutzrelevanten Wahlschalter (D1 und D2) stehen im Auslieferungszustand „Aus“."
          : "Mindestens ein D1- oder D2-Schalter ist aktiviert; die zugrunde liegende Freigabe durch Datenschutz und Lehrerrat ist zu dokumentieren.",
    },
    {
      id: "sicherungs_aufbewahrung",
      titel: "Speicherbegrenzung lokaler Sicherungspunkte",
      status:
        bewertung.gesamtAnzahl === 0
          ? "hinweis"
          : bewertung.abgelaufenAnzahl === 0
            ? "aktiv"
            : "hinweis",
      statusLabel:
        bewertung.gesamtAnzahl === 0
          ? "Keine lokale Sicherung"
          : bewertung.abgelaufenAnzahl === 0
            ? "Im Fristrahmen"
            : `${bewertung.abgelaufenAnzahl} abgelaufen`,
      detail:
        bewertung.gesamtAnzahl === 0
          ? "Im lokalen Sicherungsverzeichnis liegen derzeit keine .sqlite-Sicherungspunkte vor."
          : bewertung.abgelaufenAnzahl === 0
            ? `Alle ${bewertung.gesamtAnzahl} lokalen Sicherungspunkte liegen innerhalb der Frist von ${aufbewahrungTage} Tagen oder unter dem Mindestschutz (${mindestBehalten} neueste).`
            : `${bewertung.abgelaufenAnzahl} lokale Sicherung(en) überschreiten die Frist von ${aufbewahrungTage} Tagen und können unter System bereinigt werden.`,
    },
  ];

  return {
    erstellt_am_iso: jetztDate.toISOString(),
    erstellt_am_datum: heuteIso,
    erstellt_am_de: formatiereZeitpunktBerlin(jetztDate),
    hinweis_klartextfrei:
      "Dieser Statusbericht enthält ausschließlich aggregierte Kennzahlen, Konfigurationsschalter und technische Prüfergebnisse. Er enthält keine Namen, Kürzel, Geburtsdaten, E-Mail-Adressen sowie keine Inhalte aus Wünschen oder Vereinbarungen.",
    schul_rahmen: {
      eingerichtet: Boolean(einst),
      uebungsdaten_aktiv: Boolean(einst?.uebungsdaten_aktiv),
      schulform: einst?.schulform?.trim() || "nicht gesetzt",
      benutzerkonten,
    },
    d1_verwaltungsdaten: {
      schalter: d1Schalter,
      zaehlungen: {
        aktive_personen: aktivePersonen,
        platzhalter,
        planstaende,
        uv_fassungen: uvFassungen,
        gvp_fassungen: gvpFassungen,
        offene_rueckmeldungen: offeneRueckmeldungen,
        offene_svws_berichtigungen: offeneSvwsBerichtigungen,
      },
    },
    d2_selbstauskunft_vereinbarungen: {
      schalter: {
        selbstauskunft_aktiv: selbstauskunftAktiv,
      },
      zaehlungen: {
        wuensche_gesamt: Number(wunschRow?.gesamt ?? 0),
        wuensche_aktiv: Number(wunschRow?.aktiv ?? 0),
        wuensche_abgelaufen: Number(wunschRow?.abgelaufen ?? 0),
        freiwillige_kenntnisse: freiwilligeKenntnisse,
        vereinbarungen_gesamt: vereinbarungenGesamt,
        vereinbarungen_beidseitig_bestaetigt: vereinbarungenBestaetigt,
        vereinbarungen_offen_bestaetigung: Math.max(0, vereinbarungenGesamt - vereinbarungenBestaetigt),
      },
      portal_kopplung: {
        konfiguriert: portalKonfiguriert,
        gekoppelte_personen: gekoppeltePersonen,
        offene_kopplungscodes: offeneKopplungscodes,
        ausgetauschte_pakete: paketeGesamt,
        pakete_hin: paketeHin,
        pakete_rueck: paketeRueck,
      },
    },
    speicherbegrenzung: {
      aufbewahrung_tage: aufbewahrungTage,
      mindest_behalten: mindestBehalten,
      sicherungen_anzahl: bewertung.gesamtAnzahl,
      gesamt_bytes: bewertung.gesamtBytes,
      aelteste_sicherung: bewertung.aeltesteSicherung,
      neueste_sicherung: bewertung.neuesteSicherung,
      abgelaufen_anzahl: bewertung.abgelaufenAnzahl,
      geschuetzt_anzahl: bewertung.geschuetzteNamen.length,
      hinweis_kl2_kl3_in_sicherungen:
        "Lokale SQLite-Sicherungspunkte enthalten ein vollständiges Abbild der Datenbank zum Sicherungszeitpunkt und können damit auch ältere, im laufenden Bestand bereits gelöschte oder abgelaufene Einträge der Schutzklassen 2 (Selbstauskunft/Wünsche) und 3 (Vereinbarungen) enthalten. Abgelaufene Sicherungen sind gemäß dem schulischen Löschkonzept regelmäßig zu bereinigen; die externe verschlüsselte Zweitsicherung ist entsprechend abzustimmen.",
    },
    technische_schutzmassnahmen: technischeSchutzmassnahmen,
  };
}
