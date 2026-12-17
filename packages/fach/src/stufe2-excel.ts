import crypto from "node:crypto";
import zlib from "node:zlib";
import type ExcelJSType from "exceljs";
import { berechneFachschaftsVorlageDaten, type UebergabelisteDaten } from "./stufe2-export.ts";
import { berechneUvWorkspace, ermittleJahrespaar, holeJahrespaarLerngruppen } from "./stufe2-uv.ts";
import { Fachfehler } from "./validierung.ts";
import type { PlanAbzug } from "./types.ts";

async function loadExcelJS(): Promise<typeof ExcelJSType> {
  const mod = await import("exceljs");
  return (mod.default ?? mod) as typeof ExcelJSType;
}

export const FACHSCHAFT_FORMULAR_VERSION = "1";

const MAX_XLSX_ENTRIES = 256;
const MAX_XLSX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024; // 20 MiB gesamt (P1-10)
const MAX_XLSX_SINGLE_ENTRY_BYTES = 10 * 1024 * 1024; // 10 MiB pro XML-Eintrag
const MAX_XLSX_COMPRESSION_RATIO = 100;
const MAX_XLSX_ROWS = 2500;
const MAX_BEMERKUNG_ZEICHEN = 240;

/**
 * P1-10 & R2: Strenger, real entpackender ZIP-Bomben-Schutz VOR `exceljs`!
 * Vertraut KEINEN Größenangaben in ZIP-Headern:
 * - Verbietet Präfixe vor dem ersten Local File Header und Lücken/versteckte Einträge im Archiv
 * - Prüft exakte EOCD- und Central-Directory-Konsistenz (kein ZIP64, keine gekürzte Eintragszahl)
 * - Dekomprimiert jeden Deflate-Eintrag über `zlib.inflateRawSync` mit hartem C++-`maxOutputLength`,
 *   sodass gefälschte Größenangaben sofort bei Überschreiten des Limits abbrechen (ohne RAM-Spitze).
 */
export function pruefeXlsxZipSicher(raw: Buffer | Uint8Array): void {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  // Kein Köder-Präfix: Archiv muss direkt mit Local File Header (PK\x03\x04) beginnen
  if (buf.byteLength < 30 || buf.readUInt32LE(0) !== 0x04034b50) {
    throw new Fachfehler("Die hochgeladene Datei ist keine gültige Excel-Datei (.xlsx).", 400);
  }

  // Z1: End-of-Central-Directory (EOCD, 0x06054b50) muss exakt am Dateiende ohne Kommentar liegen.
  // So lesen Prüfer und exceljs/JSZip garantiert dasselbe Zentralverzeichnis (kein verstecktes CD im Kommentarfeld).
  const eocdPos = buf.byteLength - 22;
  if (eocdPos < 0 || buf.readUInt32LE(eocdPos) !== 0x06054b50) {
    throw new Fachfehler(
      "Ungültige ZIP-Struktur oder unzulässiger ZIP-Kommentar in der Excel-Datei.",
      413,
      "XLSX_ZIP_BOMBE",
    );
  }
  const eocdCommentLen = buf.readUInt16LE(eocdPos + 20);
  if (eocdCommentLen !== 0) {
    throw new Fachfehler("ZIP-Kommentare sind in Fachschaftsvorlagen nicht zulässig.", 413, "XLSX_ZIP_BOMBE");
  }

  const diskNum = buf.readUInt16LE(eocdPos + 4);
  const cdDisk = buf.readUInt16LE(eocdPos + 6);
  const diskEntries = buf.readUInt16LE(eocdPos + 8);
  const totalEntries = buf.readUInt16LE(eocdPos + 10);
  const cdSize = buf.readUInt32LE(eocdPos + 12);
  const cdOffset = buf.readUInt32LE(eocdPos + 16);

  if (
    diskNum !== 0 ||
    cdDisk !== 0 ||
    diskEntries !== totalEntries ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Fachfehler("Mehrteilige oder ZIP64-Archive sind für Fachschaftsvorlagen nicht zulässig.", 413, "XLSX_ZIP_BOMBE");
  }
  if (totalEntries === 0 || totalEntries > MAX_XLSX_ENTRIES) {
    throw new Fachfehler(
      `Excel-Archiv enthält eine unzulässige Anzahl von Einträgen (${totalEntries}, erlaubt max. ${MAX_XLSX_ENTRIES}).`,
      413,
      "XLSX_ZIP_BOMBE",
    );
  }
  // Exakter Anschluss von Central Directory an EOCD (verhindert versteckte CD-Einträge / ZIP64-Locator)
  if (cdOffset + cdSize !== eocdPos) {
    throw new Fachfehler("Manipuliertes oder beschädigtes ZIP-Zentralverzeichnis in der Excel-Datei.", 413, "XLSX_ZIP_BOMBE");
  }

  interface CdEntryInfo {
    name: string;
    flags: number;
    method: number;
    compSize: number;
    uncompSize: number;
    localHeaderOffset: number;
  }

  const entries: CdEntryInfo[] = [];
  let offset = cdOffset;
  let declaredTotal = 0;

  while (offset < cdOffset + cdSize) {
    if (offset + 46 > cdOffset + cdSize || buf.readUInt32LE(offset) !== 0x02014b50) {
      throw new Fachfehler("Ungültiger Eintrag im ZIP-Zentralverzeichnis.", 400);
    }
    const flags = buf.readUInt16LE(offset + 8);
    const method = buf.readUInt16LE(offset + 10);
    const compSize = buf.readUInt32LE(offset + 20);
    const uncompSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);

    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Fachfehler("ZIP64-Einträge sind für Fachschaftsvorlagen nicht zulässig.", 413, "XLSX_ZIP_BOMBE");
    }
    if ((flags & 0x0001) !== 0) {
      throw new Fachfehler("Verschlüsselte ZIP-Einträge sind nicht zulässig.", 400);
    }
    if (method !== 0 && method !== 8) {
      throw new Fachfehler(`Nicht unterstützte ZIP-Kompressionsmethode (${method}).`, 400);
    }
    if (offset + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) {
      throw new Fachfehler("Abgeschnittener Eintrag im ZIP-Zentralverzeichnis.", 400);
    }

    const entryName = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    if (entryName.includes("..") || entryName.startsWith("/") || entryName.startsWith("\\")) {
      throw new Fachfehler("Unzulässiger Dateipfad innerhalb der Excel-Datei.", 400);
    }
    if (uncompSize > MAX_XLSX_SINGLE_ENTRY_BYTES) {
      throw new Fachfehler(
        `Einzelner Inhalt der Excel-Datei überschreitet das Limit von ${MAX_XLSX_SINGLE_ENTRY_BYTES / (1024 * 1024)} MiB.`,
        413,
        "XLSX_ZIP_BOMBE",
      );
    }
    declaredTotal += uncompSize;
    if (declaredTotal > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new Fachfehler(
        `Entpackte Gesamtgröße der Excel-Datei überschreitet das Limit von ${MAX_XLSX_UNCOMPRESSED_BYTES / (1024 * 1024)} MiB.`,
        413,
        "XLSX_ZIP_BOMBE",
      );
    }
    entries.push({ name: entryName, flags, method, compSize, uncompSize, localHeaderOffset });
    if (entries.length > MAX_XLSX_ENTRIES) {
      throw new Fachfehler("Zu viele Einträge im ZIP-Zentralverzeichnis.", 413, "XLSX_ZIP_BOMBE");
    }
    offset += 46 + nameLen + extraLen + commentLen;
  }

  // Exakte Übereinstimmung mit EOCD-Eintragszahl (blockt gekürztes EOCD!)
  if (entries.length !== totalEntries || offset !== cdOffset + cdSize) {
    throw new Fachfehler("Inkonsistente Eintragszahl im ZIP-Zentralverzeichnis.", 413, "XLSX_ZIP_BOMBE");
  }

  // Local File Headers sortiert prüfen (keine Überlappungen, keine versteckten Einträge!) und REAL mit Byte-Limit entpacken!
  const sortedByLocal = [...entries].sort((a, b) => a.localHeaderOffset - b.localHeaderOffset);
  let expectedLocalOffset = 0;
  let realTotalUncompressed = 0;

  for (const e of sortedByLocal) {
    if (e.localHeaderOffset !== expectedLocalOffset) {
      throw new Fachfehler(
        "Unzulässige Lücke oder versteckter Eintrag im Excel-Archiv (ZIP-Strukturprüfung).",
        413,
        "XLSX_ZIP_BOMBE",
      );
    }
    if (e.localHeaderOffset + 30 > cdOffset || buf.readUInt32LE(e.localHeaderOffset) !== 0x04034b50) {
      throw new Fachfehler("Ungültiger Local File Header in der Excel-Datei.", 400);
    }
    const lhFlags = buf.readUInt16LE(e.localHeaderOffset + 6);
    const lhMethod = buf.readUInt16LE(e.localHeaderOffset + 8);
    const lhNameLen = buf.readUInt16LE(e.localHeaderOffset + 26);
    const lhExtraLen = buf.readUInt16LE(e.localHeaderOffset + 28);
    if (lhMethod !== e.method) {
      throw new Fachfehler("Widersprüchliche Kompressionsmethode im Excel-Archiv.", 400);
    }

    const dataStart = e.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const dataEnd = dataStart + e.compSize;
    if (dataEnd > cdOffset) {
      throw new Fachfehler("Komprimierte Daten überschreiten das Zentralverzeichnis.", 400);
    }

    // Optionaler Data Descriptor (12 oder 16 Bytes mit Signatur 0x08074b50) nach den Daten, falls Bit 3 gesetzt
    let nextOffset = dataEnd;
    if ((e.flags & 0x0008) !== 0 || (lhFlags & 0x0008) !== 0) {
      if (dataEnd + 16 <= cdOffset && buf.readUInt32LE(dataEnd) === 0x08074b50) {
        nextOffset = dataEnd + 16;
      } else if (dataEnd + 12 <= cdOffset) {
        nextOffset = dataEnd + 12;
      } else {
        throw new Fachfehler("Ungültiger Data Descriptor in der Excel-Datei.", 400);
      }
    }
    expectedLocalOffset = nextOffset;

    const remaining = MAX_XLSX_UNCOMPRESSED_BYTES - realTotalUncompressed;
    const entryLimit = Math.min(MAX_XLSX_SINGLE_ENTRY_BYTES, remaining);
    const compSlice = buf.subarray(dataStart, dataEnd);

    let realLen: number;
    if (e.method === 0) {
      realLen = compSlice.byteLength;
      if (realLen > entryLimit) {
        throw new Fachfehler("Entpackte Größe der Excel-Datei überschreitet das Limit.", 413, "XLSX_ZIP_BOMBE");
      }
    } else {
      let inflated: Buffer;
      try {
        inflated = zlib.inflateRawSync(compSlice, { maxOutputLength: entryLimit });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === "ERR_BUFFER_TOO_LARGE") {
          throw new Fachfehler(
            `Entpackter Inhalt der Excel-Datei überschreitet das Limit von ${MAX_XLSX_UNCOMPRESSED_BYTES / (1024 * 1024)} MiB (ZIP-Bomben-Schutz).`,
            413,
            "XLSX_ZIP_BOMBE",
          );
        }
        throw new Fachfehler("Beschädigter komprimierter Eintrag in der Excel-Datei.", 400);
      }
      realLen = inflated.byteLength;
    }

    // Gefälschte uncompSize-Header sofort erkennen!
    if (realLen !== e.uncompSize) {
      throw new Fachfehler(
        "Unstimmige Größenangabe in der Excel-Datei (möglicher manipulierter ZIP-Header).",
        413,
        "XLSX_ZIP_BOMBE",
      );
    }
    if (realLen > 100_000 && e.compSize > 0 && realLen / e.compSize > MAX_XLSX_COMPRESSION_RATIO) {
      throw new Fachfehler(
        "Unplausibel hohes Kompressionsverhältnis in der Excel-Datei (ZIP-Bomben-Schutz).",
        413,
        "XLSX_ZIP_BOMBE",
      );
    }
    realTotalUncompressed += realLen;
  }

  if (expectedLocalOffset !== cdOffset) {
    throw new Fachfehler(
      "Versteckte oder nicht indizierte Daten im Excel-Archiv erkannt.",
      413,
      "XLSX_ZIP_BOMBE",
    );
  }
}

/** P1-11 & P2-19: Typgerechtes, sicheres Auslesen einer Excel-Zelle ohne „[object Object]“-Artefakte. */
function leseExcelZelleSicher(
  cell: ExcelJSType.Cell,
): { ok: true; text: string; numValue?: number } | { ok: false; fehler: string } {
  const val = cell.value;
  if (val === null || val === undefined) return { ok: true, text: "" };
  if (typeof val === "string") return { ok: true, text: val.normalize("NFC") };
  if (typeof val === "number") return { ok: true, text: String(val), numValue: val };
  if (typeof val === "boolean") return { ok: true, text: val ? "WAHR" : "FALSCH" };
  if (val instanceof Date) return { ok: true, text: val.toISOString().slice(0, 10) };

  if (typeof val === "object") {
    const obj = val as unknown as Record<string, unknown>;
    if ("error" in obj) {
      return { ok: false, fehler: `Excel-Fehlerwert in Zelle (${String(obj.error)}) ist nicht zulässig.` };
    }
    if ("formula" in obj || "sharedFormula" in obj) {
      return { ok: false, fehler: "Formelzellen sind im Rücklauf nicht zulässig – bitte nur einfache Werte eintragen." };
    }
    if (Array.isArray(obj.richText)) {
      const joined = obj.richText
        .map((part) => (part && typeof part === "object" && "text" in part ? String((part as { text: unknown }).text ?? "") : ""))
        .join("")
        .normalize("NFC");
      return { ok: true, text: joined };
    }
    if ("text" in obj && typeof obj.text === "string") {
      return { ok: true, text: obj.text.normalize("NFC") };
    }
    return { ok: false, fehler: "Nicht unterstütztes Excel-Zellformat." };
  }

  return { ok: false, fehler: "Unbekannter Excel-Zelltyp." };
}

function safeExcelText(val: string | null | undefined): string {
  // P2-5: In .xlsx werden String-Zellen nicht als Formel ausgewertet; kein sichtbares Apostroph voranstellen.
  return (val ?? "").normalize("NFC");
}

function zeilenFingerprint(lg: {
  lerngruppe_id: string;
  jahrgang: string;
  bezeichnung: string;
  wochenstunden_ch: number;
  gilt_in: string;
}): string {
  const raw = `${lg.lerngruppe_id}|${lg.jahrgang}|${lg.bezeichnung}|${lg.wochenstunden_ch}|${lg.gilt_in}`;
  return crypto.createHash("sha256").update(raw, "utf-8").digest("hex").slice(0, 12);
}

/**
 * Erzeugt eine geschützte Excel-Fachschaftsvorlage (`.xlsx`) mit `exceljs` (B5 6.1 & UI/UX 4.2 Punkt 3):
 * - Freigegebenes Filtern und Sortieren, gesperrte Strukturspalten
 * - Geschützte Metadaten im versteckten Blatt `_fachwerk_meta` (`plan_id`, `fach_id`, `formular_version`)
 * - Zeilenweiser Struktur-Fingerprint je Lerngruppe für 100 % idempotenten Rücklauf
 * - Enthält bewusst KEINE Stunden einer Lehrkraft in anderen Fächern!
 */
export async function erzeugeFachschaftsExcel(
  abzug: PlanAbzug,
  planId: string,
  fachId: string,
): Promise<{ buffer: Buffer; filename: string; lerngruppen_anzahl: number }> {
  const daten = berechneFachschaftsVorlageDaten(abzug, planId, fachId);
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = "Fachwerk";
  wb.created = new Date();

  const sheet = wb.addWorksheet("Fachschaftsvorschlag", {
    views: [{ state: "frozen", ySplit: 4 }],
  });

  // Kopfzeilen
  sheet.mergeCells("A1:I1");
  sheet.getCell("A1").value = `${daten.schulname} – Fachschaftsvorlage ${daten.fach.bezeichnung} (${daten.fach.kuerzel}) – Schuljahr ${daten.schuljahr}`;
  sheet.getCell("A1").font = { bold: true, size: 12 };

  sheet.mergeCells("A2:I2");
  sheet.getCell("A2").value =
    "Hinweis: Nur Spalten „Vorschlag (Kürzel)“ und „Bemerkung“ ausfüllen. 📌-Vorbelegungen der Schulleitung bitte nicht überschreiben – abweichende Hinweise in „Bemerkung“ eintragen. Stunden in anderen Fächern sind bewusst ausgeblendet.";
  sheet.getCell("A2").font = { italic: true, size: 9, color: { argb: "FF475569" } };

  const headers = [
    "Jahrgang",
    "Klasse / Kurs",
    "Kursart",
    "Std.",
    "Halbjahre",
    "Vorjahr",
    "Vorbelegung (SL)",
    "Vorschlag (Kürzel)",
    "Bemerkung",
    "LG_ID",
    "FINGERPRINT",
  ];
  const headerRow = sheet.getRow(4);
  headerRow.values = headers;
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };

  sheet.columns = [
    { width: 10 },
    { width: 18 },
    { width: 16 },
    { width: 8 },
    { width: 13 },
    { width: 11 },
    { width: 16 },
    { width: 18 },
    { width: 34 },
    { width: 22, hidden: true },
    { width: 15, hidden: true },
  ];

  // P1-12: AutoFilter über ALLE Spalten A:K ziehen, damit beim Sortieren die versteckten
  // Strukturspalten J (LG_ID) und K (FINGERPRINT) mit den sichtbaren Zeilen zusammenbleiben!
  sheet.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: Math.max(4, 4 + daten.lerngruppen.length), column: 11 },
  };

  let rowIdx = 5;
  for (const lg of daten.lerngruppen) {
    const fp = zeilenFingerprint(lg);
    const r = sheet.getRow(rowIdx);
    const hatVorb = Boolean(lg.vorbelegung_kuerzel);
    r.values = [
      safeExcelText(lg.jahrgang),
      safeExcelText(lg.bezeichnung),
      safeExcelText(lg.kursart),
      Number((lg.wochenstunden_ch / 100).toFixed(2)),
      safeExcelText(lg.gilt_in),
      safeExcelText(lg.vorgaenger_kuerzel ?? ""),
      hatVorb ? `📌 ${safeExcelText(lg.vorbelegung_kuerzel)}` : "",
      safeExcelText(lg.vorschlag_kuerzel ?? ""),
      safeExcelText(lg.vorschlag_bemerkung ?? ""),
      lg.lerngruppe_id,
      fp,
    ];

    // Strukturzellen sperren, nur Vorschlag (wenn nicht 📌-vorbelegt) & Bemerkung entsperren!
    for (let c = 1; c <= 11; c++) {
      r.getCell(c).protection = { locked: true };
    }
    if (!hatVorb) {
      r.getCell(8).protection = { locked: false };
      r.getCell(8).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0F9FF" } };
    } else {
      r.getCell(7).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
      r.getCell(8).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    }
    r.getCell(9).protection = { locked: false };
    r.getCell(9).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
    rowIdx += 1;
  }

  // Blattschutz ohne Passwort (schützt vor versehentlichem Überschreiben, erlaubt Filtern & Sortieren!)
  await sheet.protect("", {
    selectLockedCells: true,
    selectUnlockedCells: true,
    sort: true,
    autoFilter: true,
    formatRows: true,
    formatColumns: true,
  });

  // Blatt 2: Qualifizierte Lehrkräfte dieses Fachs (OHNE Stunden aus anderen Fächern!)
  const lkSheet = wb.addWorksheet("Fach-Kollegium (Info)");
  lkSheet.addRow(["Kürzel", "Name", "Sek I", "Sek II", "Hinweis"]);
  lkSheet.getRow(1).font = { bold: true };
  lkSheet.columns = [{ width: 12 }, { width: 26 }, { width: 20 }, { width: 20 }, { width: 24 }];
  for (const lk of daten.qualifizierte_lehrkraefte) {
    lkSheet.addRow([
      safeExcelText(lk.kuerzel),
      safeExcelText(`${lk.name}${lk.vorname ? `, ${lk.vorname}` : ""}`),
      safeExcelText(lk.rang_sek1 ?? "–"),
      safeExcelText(lk.rang_sek2 ?? "–"),
      safeExcelText(lk.ist_platzhalter ? "Platzhalter (N. N.)" : (lk.abgang_hinweis ?? "")),
    ]);
  }
  await lkSheet.protect("", { selectLockedCells: true, sort: true, autoFilter: true });

  // Blatt 3: Versteckte Metadaten für idempotenten Rücklauf
  const metaSheet = wb.addWorksheet("_fachwerk_meta", { state: "veryHidden" });
  metaSheet.addRow(["key", "value"]);
  metaSheet.addRow(["formular_version", FACHSCHAFT_FORMULAR_VERSION]);
  metaSheet.addRow(["plan_id", planId]);
  metaSheet.addRow(["fach_id", fachId]);
  metaSheet.addRow(["fach_kuerzel", daten.fach.kuerzel]);
  metaSheet.addRow(["schuljahr", daten.schuljahr]);
  metaSheet.addRow(["erzeugt_am", new Date().toISOString()]);

  const arrBuf = await wb.xlsx.writeBuffer();
  const safeSj = daten.schuljahr.replace(/[^0-9A-Za-z_-]/g, "-");
  const safeKrz = daten.fach.kuerzel.replace(/[^0-9A-Za-z_-]/g, "");
  return {
    buffer: Buffer.from(arrBuf),
    filename: `fachwerk-vorlage-${safeSj}-${safeKrz}.xlsx`,
    lerngruppen_anzahl: daten.lerngruppen.length,
  };
}

export interface ExcelRuecklaufZeile {
  lerngruppe_id: string;
  jahrgang: string;
  bezeichnung: string;
  wochenstunden_ch: number;
  gilt_in: string;
  eingelesen_kuerzel: string | null;
  aufgeloest_person_id: string | null;
  bemerkung: string | null;
  vorbelegung_kuerzel: string | null;
  bisher_vorschlag_kuerzel: string | null;
  entscheidung_kuerzel: string | null;
  status:
    | "unveraendert"
    | "neu_oder_geaendert"
    | "abweichung_von_vorbelegung"
    | "entscheidung_geschuetzt"
    | "unbekanntes_kuerzel"
    | "struktur_abweichung";
  hinweis: string;
}

export interface ExcelRuecklaufPruefung {
  plan_id: string;
  fach_id: string;
  fach_kuerzel: string;
  formular_version: string;
  zeilen: ExcelRuecklaufZeile[];
  fehlende_lerngruppen: Array<{ lerngruppe_id: string; jahrgang: string; bezeichnung: string }>;
  fehler_anzahl: number;
  neu_oder_geaendert_anzahl: number;
  unveraendert_anzahl: number;
  abweichung_vorbelegung_anzahl: number;
  entscheidung_geschuetzt_anzahl: number;
}

/**
 * Liest eine zurückgesendete Fachschafts-Excel-Datei (`exceljs`) ein, prüft ZIP-Sicherheit, Metadaten &
 * zeilenweisen Struktur-Fingerprint (inkl. Abgleich der sichtbaren Spalten A–E) und erstellt die Vergleichsansicht.
 */
export async function pruefeFachschaftsExcel(
  abzug: PlanAbzug,
  planId: string,
  buffer: Buffer | Uint8Array,
  erwartetesFachId?: string,
): Promise<ExcelRuecklaufPruefung> {
  // P1-10: ZIP-Zentralverzeichnis VOR dem Entpacken gegen ZIP-Bomben prüfen!
  pruefeXlsxZipSicher(buffer);

  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new Fachfehler("Die hochgeladene Datei ist keine gültige Excel-Datei (.xlsx).", 400);
  }

  const metaSheet = wb.getWorksheet("_fachwerk_meta");
  const mainSheet = wb.getWorksheet("Fachschaftsvorschlag");
  if (!metaSheet || !mainSheet) {
    throw new Fachfehler(
      "Die Excel-Datei enthält keine Fachwerk-Metadaten (_fachwerk_meta / Fachschaftsvorschlag). Bitte die aus Fachwerk erzeugte Vorlage verwenden.",
      400,
    );
  }
  if (mainSheet.rowCount > MAX_XLSX_ROWS) {
    throw new Fachfehler(
      `Excel-Blatt überschreitet das Zeilenlimit (${mainSheet.rowCount} Zeilen, erlaubt max. ${MAX_XLSX_ROWS}).`,
      400,
    );
  }

  const meta = new Map<string, string>();
  metaSheet.eachRow((row, idx) => {
    if (idx === 1) return;
    const kRes = leseExcelZelleSicher(row.getCell(1));
    const vRes = leseExcelZelleSicher(row.getCell(2));
    if (kRes.ok && vRes.ok && kRes.text.trim()) {
      meta.set(kRes.text.trim(), vRes.text.trim());
    }
  });

  const formVer = meta.get("formular_version") ?? "";
  const metaPlanId = meta.get("plan_id") ?? "";
  const metaFachId = meta.get("fach_id") ?? "";
  if (formVer !== FACHSCHAFT_FORMULAR_VERSION) {
    throw new Fachfehler(`Unbekannte Formularversion „${formVer}“ (erwartet ${FACHSCHAFT_FORMULAR_VERSION}).`, 400);
  }

  const paar = ermittleJahrespaar(abzug, planId);
  if (!paar) throw new Fachfehler(`Planstand nicht gefunden: ${planId}`, 404);
  const paarIds = new Set([paar.plan.plan_id, ...(paar.partner ? [paar.partner.plan_id] : [])]);
  if (!paarIds.has(metaPlanId)) {
    throw new Fachfehler(
      `Excel-Vorlage gehört zu Planstand „${metaPlanId}“, aktiv ist jedoch ${paar.plan.halbjahr}.`,
      400,
    );
  }
  if (erwartetesFachId && metaFachId !== erwartetesFachId) {
    throw new Fachfehler("Excel-Vorlage gehört zu einem anderen Fach.", 400);
  }

  const f = abzug.faecher.find((x) => x.fach_id === metaFachId);
  if (!f) throw new Fachfehler(`Fach aus Excel-Metadaten nicht gefunden: ${metaFachId}`, 404);

  const ws = berechneUvWorkspace(abzug, paar.plan.plan_id, new Date().toISOString().slice(0, 10));
  if (!ws) throw new Fachfehler("UV-Workspace konnte nicht geladen werden.", 500);

  const paarLgIds = new Set(holeJahrespaarLerngruppen(abzug, paar).map((l) => l.lerngruppe_id));
  const lgById = new Map(ws.lerngruppen.filter((l) => l.fach_id === metaFachId).map((l) => [l.lerngruppe_id, l]));
  // P2-19: Unicode NFC-Normalisierung für den Kürzelabgleich (z. B. Umlaute aus macOS/LibreOffice)
  const personByKrz = new Map(
    abzug.personen.map((p) => [p.kuerzel.normalize("NFC").trim().toUpperCase(), p]),
  );
  const konfliktNotizByLg = new Map<string, string | null>();
  for (const st of abzug.uv_konflikt_status ?? []) {
    if (st.plan_id === paar.plan.plan_id && st.lerngruppe_id && st.konflikt_key === `UNBESETZTE_LERNGRUPPE|${st.lerngruppe_id}|`) {
      konfliktNotizByLg.set(st.lerngruppe_id, st.notiz ?? null);
    }
  }

  const zeilen: ExcelRuecklaufZeile[] = [];
  const seenLg = new Set<string>();

  mainSheet.eachRow((row, rowNumber) => {
    if (rowNumber < 5) return;
    const lgIdCell = leseExcelZelleSicher(row.getCell(10));
    const fpCell = leseExcelZelleSicher(row.getCell(11));
    const lgId = lgIdCell.ok ? lgIdCell.text.trim() : "";
    const fpExcel = fpCell.ok ? fpCell.text.trim() : "";
    const krzProbe = leseExcelZelleSicher(row.getCell(8));
    const bemProbe = leseExcelZelleSicher(row.getCell(9));
    if (!lgId) {
      // P2-20: Wenn Kürzel oder Bemerkung eingetragen wurden, aber die versteckte LG_ID fehlt, nicht still verwerfen!
      const hatEingabe =
        !krzProbe.ok ||
        !bemProbe.ok ||
        krzProbe.text.trim().length > 0 ||
        bemProbe.text.trim().length > 0;
      if (hatEingabe) {
        const visJg = leseExcelZelleSicher(row.getCell(1));
        const visBez = leseExcelZelleSicher(row.getCell(2));
        zeilen.push({
          lerngruppe_id: `ZEILE_${rowNumber}`,
          jahrgang: visJg.ok ? visJg.text.trim() : "",
          bezeichnung: visBez.ok ? visBez.text.trim() || `Zeile ${rowNumber}` : `Zeile ${rowNumber}`,
          wochenstunden_ch: 0,
          gilt_in: "",
          eingelesen_kuerzel: krzProbe.ok ? (krzProbe.text.trim().toUpperCase() || null) : null,
          aufgeloest_person_id: null,
          bemerkung: bemProbe.ok ? (bemProbe.text.trim() || null) : null,
          vorbelegung_kuerzel: null,
          bisher_vorschlag_kuerzel: null,
          entscheidung_kuerzel: null,
          status: "struktur_abweichung",
          hinweis: `Zeile ${rowNumber} enthält Eingaben, aber die versteckte Lerngruppen-ID fehlt.`,
        });
      }
      return;
    }

    const visJgCell = leseExcelZelleSicher(row.getCell(1));
    const visBezCell = leseExcelZelleSicher(row.getCell(2));
    const visStdCell = leseExcelZelleSicher(row.getCell(4));
    const visGiltCell = leseExcelZelleSicher(row.getCell(5));
    const krzCell = leseExcelZelleSicher(row.getCell(8));
    const bemCell = leseExcelZelleSicher(row.getCell(9));

    const visJg = visJgCell.ok ? visJgCell.text.trim() : "";
    const visBez = visBezCell.ok ? visBezCell.text.trim() : "";
    const visGilt = visGiltCell.ok ? visGiltCell.text.trim() : "";

    // P2-20: Doppelte Zeilen derselben Lerngruppe nicht still ignorieren, sondern als Strukturfehler melden!
    if (seenLg.has(lgId)) {
      const lgRef = lgById.get(lgId);
      zeilen.push({
        lerngruppe_id: lgId,
        jahrgang: lgRef?.jahrgang ?? visJg,
        bezeichnung: lgRef?.bezeichnung ?? visBez,
        wochenstunden_ch: lgRef?.wochenstunden_ch ?? 0,
        gilt_in: lgRef?.gilt_in ?? visGilt,
        eingelesen_kuerzel: krzCell.ok ? (krzCell.text.trim().toUpperCase() || null) : null,
        aufgeloest_person_id: null,
        bemerkung: bemCell.ok ? (bemCell.text.trim() || null) : null,
        vorbelegung_kuerzel: lgRef?.vorbelegung?.person_kuerzel ?? null,
        bisher_vorschlag_kuerzel: lgRef?.vorschlag?.person_kuerzel ?? null,
        entscheidung_kuerzel: lgRef?.entscheidung?.person_kuerzel ?? null,
        status: "struktur_abweichung",
        hinweis: `Doppelte Zeile für Lerngruppe ${lgRef?.bezeichnung ?? lgId} in Zeile ${rowNumber} – bitte Duplikat entfernen.`,
      });
      return;
    }
    seenLg.add(lgId);

    // P1-11: Formel-/Fehlerzellen sofort als Strukturabweichung abweisen (kein "[object Object]")
    if (!krzCell.ok || !bemCell.ok || !visJgCell.ok || !visBezCell.ok || !visStdCell.ok || !visGiltCell.ok) {
      const lgRef = lgById.get(lgId);
      const fehlerGrund =
        (!krzCell.ok && krzCell.fehler) ||
        (!bemCell.ok && bemCell.fehler) ||
        "Unzulässiger Zellinhalt (Formel oder Fehlerwert) in dieser Zeile.";
      zeilen.push({
        lerngruppe_id: lgId,
        jahrgang: lgRef?.jahrgang ?? visJg,
        bezeichnung: lgRef?.bezeichnung ?? visBez,
        wochenstunden_ch: lgRef?.wochenstunden_ch ?? 0,
        gilt_in: lgRef?.gilt_in ?? visGilt,
        eingelesen_kuerzel: null,
        aufgeloest_person_id: null,
        bemerkung: null,
        vorbelegung_kuerzel: lgRef?.vorbelegung?.person_kuerzel ?? null,
        bisher_vorschlag_kuerzel: lgRef?.vorschlag?.person_kuerzel ?? null,
        entscheidung_kuerzel: lgRef?.entscheidung?.person_kuerzel ?? null,
        status: "struktur_abweichung",
        hinweis: fehlerGrund,
      });
      return;
    }

    const rawKrz = krzCell.text.normalize("NFC").trim().replace(/^'/, "");
    const rawBem = bemCell.text.normalize("NFC").trim().replace(/^'/, "");
    const normKrz = rawKrz ? rawKrz.toUpperCase() : null;
    const normBem = rawBem || null;

    const lg = lgById.get(lgId);
    if (!lg || !paarLgIds.has(lgId)) {
      zeilen.push({
        lerngruppe_id: lgId,
        jahrgang: visJg,
        bezeichnung: visBez || lgId,
        wochenstunden_ch: 0,
        gilt_in: visGilt,
        eingelesen_kuerzel: normKrz,
        aufgeloest_person_id: null,
        bemerkung: normBem,
        vorbelegung_kuerzel: null,
        bisher_vorschlag_kuerzel: null,
        entscheidung_kuerzel: null,
        status: "struktur_abweichung",
        hinweis: "Lerngruppe existiert im aktuellen Planstand dieses Fachs nicht mehr.",
      });
      return;
    }

    // P1-12 & P2-20: Fingerprint Pflicht (leer = Fehler!) UND Abgleich der sichtbaren Spalten A, B, D, E gegen DB!
    const expectedFp = zeilenFingerprint(lg);
    const visStdNum =
      visStdCell.numValue !== undefined
        ? visStdCell.numValue
        : Number(visStdCell.text.trim().replace(",", "."));
    const visStdCh = Number.isFinite(visStdNum) ? Math.round(visStdNum * 100) : -1;
    const sichtbarerFp = zeilenFingerprint({
      lerngruppe_id: lgId,
      jahrgang: visJg,
      bezeichnung: visBez,
      wochenstunden_ch: visStdCh,
      gilt_in: visGilt,
    });

    if (!fpExcel || fpExcel !== expectedFp || sichtbarerFp !== expectedFp) {
      zeilen.push({
        lerngruppe_id: lgId,
        jahrgang: lg.jahrgang,
        bezeichnung: lg.bezeichnung,
        wochenstunden_ch: lg.wochenstunden_ch,
        gilt_in: lg.gilt_in,
        eingelesen_kuerzel: normKrz,
        aufgeloest_person_id: null,
        bemerkung: normBem,
        vorbelegung_kuerzel: lg.vorbelegung?.person_kuerzel ?? null,
        bisher_vorschlag_kuerzel: lg.vorschlag?.person_kuerzel ?? null,
        entscheidung_kuerzel: lg.entscheidung?.person_kuerzel ?? null,
        status: "struktur_abweichung",
        hinweis: !fpExcel
          ? "Struktur-Fingerprint fehlt – Zeile manipuliert oder unvollständig."
          : sichtbarerFp !== expectedFp
            ? "Sichtbare Spalten (Jahrgang, Klasse/Kurs, Std. oder Halbjahre) passen nicht zur versteckten Lerngruppen-ID – mögliche unvollständige Sortierung."
            : "Struktur-Fingerprint weicht ab (Stunden, Halbjahr oder Bezeichnung seit Ausgabe geändert).",
      });
      return;
    }

    // P2-22: Bemerkungslänge bereits beim Einlesen prüfen (statt späterem 400 beim Übernehmen)
    if (normBem && normBem.length > MAX_BEMERKUNG_ZEICHEN) {
      zeilen.push({
        lerngruppe_id: lgId,
        jahrgang: lg.jahrgang,
        bezeichnung: lg.bezeichnung,
        wochenstunden_ch: lg.wochenstunden_ch,
        gilt_in: lg.gilt_in,
        eingelesen_kuerzel: normKrz,
        aufgeloest_person_id: null,
        bemerkung: normBem,
        vorbelegung_kuerzel: lg.vorbelegung?.person_kuerzel ?? null,
        bisher_vorschlag_kuerzel: lg.vorschlag?.person_kuerzel ?? null,
        entscheidung_kuerzel: lg.entscheidung?.person_kuerzel ?? null,
        status: "struktur_abweichung",
        hinweis: `Bemerkung überschreitet ${MAX_BEMERKUNG_ZEICHEN} Zeichen (${normBem.length} Zeichen) – bitte kürzen.`,
      });
      return;
    }

    const person = normKrz ? personByKrz.get(normKrz) : undefined;
    if (normKrz && !person) {
      zeilen.push({
        lerngruppe_id: lgId,
        jahrgang: lg.jahrgang,
        bezeichnung: lg.bezeichnung,
        wochenstunden_ch: lg.wochenstunden_ch,
        gilt_in: lg.gilt_in,
        eingelesen_kuerzel: normKrz,
        aufgeloest_person_id: null,
        bemerkung: normBem,
        vorbelegung_kuerzel: lg.vorbelegung?.person_kuerzel ?? null,
        bisher_vorschlag_kuerzel: lg.vorschlag?.person_kuerzel ?? null,
        entscheidung_kuerzel: lg.entscheidung?.person_kuerzel ?? null,
        status: "unbekanntes_kuerzel",
        hinweis: `Kürzel „${normKrz}“ ist im Kollegium unbekannt.`,
      });
      return;
    }

    // P1-13: Bemerkung ohne Kürzel konsistent & idempotent gegen bestehenden Vorschlag oder Klärungshinweis prüfen
    const gleichWieBisher =
      !person && normBem !== null
        ? lg.vorschlag
          ? (lg.vorschlag.bemerkung ?? null) === normBem
          : (konfliktNotizByLg.get(lgId) ?? null) === normBem
        : (lg.vorschlag?.person_id ?? null) === (person?.person_id ?? null) &&
          (lg.vorschlag?.bemerkung ?? null) === normBem;

    let status: ExcelRuecklaufZeile["status"] = "neu_oder_geaendert";
    let hinweis = person
      ? `Vorschlag: ${person.kuerzel}`
      : normBem
        ? lg.vorschlag
          ? `Bemerkung zu bestehendem Vorschlag (${lg.vorschlag.person_kuerzel}) aktualisieren`
          : "Klärungshinweis ohne Kürzel (wird als Rückfrage hinterlegt)"
        : "Kein Vorschlag eingetragen";

    if (gleichWieBisher) {
      status = "unveraendert";
      hinweis = "Unverändert (idempotent)";
    } else if (lg.entscheidung) {
      status = "entscheidung_geschuetzt";
      hinweis = `SL-Entscheidung (${lg.entscheidung.person_kuerzel}) bleibt durch Ebenen-Überlagerung geschützt; Vorschlag wird nur dokumentiert.`;
    } else if (
      lg.vorbelegung &&
      ((person && person.person_id !== lg.vorbelegung.person_id) || normBem !== null)
    ) {
      status = "abweichung_von_vorbelegung";
      hinweis = `Abweichung / Hinweis zu 📌-Vorbelegung (${lg.vorbelegung.person_kuerzel}) – erscheint im Abgleich.`;
    }

    zeilen.push({
      lerngruppe_id: lgId,
      jahrgang: lg.jahrgang,
      bezeichnung: lg.bezeichnung,
      wochenstunden_ch: lg.wochenstunden_ch,
      gilt_in: lg.gilt_in,
      eingelesen_kuerzel: normKrz,
      aufgeloest_person_id: person?.person_id ?? null,
      bemerkung: normBem,
      vorbelegung_kuerzel: lg.vorbelegung?.person_kuerzel ?? null,
      bisher_vorschlag_kuerzel: lg.vorschlag?.person_kuerzel ?? null,
      entscheidung_kuerzel: lg.entscheidung?.person_kuerzel ?? null,
      status,
      hinweis,
    });
  });

  // P2-20: Fehlende/gelöschte Lerngruppen aus dem Rücklauf sichtbar ausweisen
  const fehlendeLerngruppen: ExcelRuecklaufPruefung["fehlende_lerngruppen"] = [];
  for (const lg of lgById.values()) {
    if (!seenLg.has(lg.lerngruppe_id)) {
      fehlendeLerngruppen.push({
        lerngruppe_id: lg.lerngruppe_id,
        jahrgang: lg.jahrgang,
        bezeichnung: lg.bezeichnung,
      });
    }
  }

  return {
    plan_id: paar.plan.plan_id,
    fach_id: f.fach_id,
    fach_kuerzel: f.kuerzel,
    formular_version: formVer,
    zeilen,
    fehlende_lerngruppen: fehlendeLerngruppen,
    fehler_anzahl: zeilen.filter((z) => z.status === "unbekanntes_kuerzel" || z.status === "struktur_abweichung").length,
    neu_oder_geaendert_anzahl: zeilen.filter(
      (z) =>
        z.status === "neu_oder_geaendert" ||
        z.status === "abweichung_von_vorbelegung" ||
        z.status === "entscheidung_geschuetzt",
    ).length,
    unveraendert_anzahl: zeilen.filter((z) => z.status === "unveraendert").length,
    abweichung_vorbelegung_anzahl: zeilen.filter((z) => z.status === "abweichung_von_vorbelegung").length,
    entscheidung_geschuetzt_anzahl: zeilen.filter((z) => z.status === "entscheidung_geschuetzt").length,
  };
}

/** Erzeugt die Weg-1-Übergabeliste in exakter SVWS-Pflegereihenfolge als Excel-Arbeitsmappe (4 Blätter). */
export async function erzeugeWeg1UebergabelisteExcel(
  daten: UebergabelisteDaten,
): Promise<{ buffer: Buffer; filename: string }> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = "Fachwerk";
  wb.created = new Date();

  const styleHeader = (sheet: ExcelJSType.Worksheet) => {
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
  };

  // Blatt 1: Klassenleitungen
  const sheetKl = wb.addWorksheet("1_Klassenleitungen");
  sheetKl.addRow(["Klassen.Klasse", "Lehrkraft-Kürzel", "Name", "Rolle"]);
  sheetKl.columns = [{ width: 16 }, { width: 18 }, { width: 28 }, { width: 16 }];
  styleHeader(sheetKl);
  for (const r of daten.klassenleitungen) {
    sheetKl.addRow([safeExcelText(r.klasse), safeExcelText(r.person_kuerzel), safeExcelText(r.person_name), safeExcelText(r.rolle)]);
  }

  // Blatt 2: Kurse & Kurslehrkräfte
  const sheetKurse = wb.addWorksheet("2_Kurse");
  sheetKurse.addRow(["Kurse.KurzBez", "Jahrgang", "Fach", "Kursart", "Wochenstd.", "Halbjahre", "Schiene", "Kurslehrkraft", "Name", "Doppelbesetzung", "Hinweis"]);
  sheetKurse.columns = [
    { width: 18 },
    { width: 10 },
    { width: 10 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 10 },
    { width: 14 },
    { width: 24 },
    { width: 20 },
    { width: 26 },
  ];
  styleHeader(sheetKurse);
  for (const r of daten.kurse) {
    sheetKurse.addRow([
      safeExcelText(r.kurzbez),
      safeExcelText(r.jahrgang),
      safeExcelText(r.fach_kuerzel),
      safeExcelText(r.kursart),
      Number((r.wochenstunden_ch / 100).toFixed(2)),
      safeExcelText(r.gilt_in),
      safeExcelText(r.schiene),
      safeExcelText(r.lehrkraft_kuerzel),
      safeExcelText(r.lehrkraft_name),
      safeExcelText(r.doppelbesetzung),
      safeExcelText(r.hinweis),
    ]);
  }

  // Blatt 3: Fachlehrkräfte im Klassenverband (Gruppenprozess)
  const sheetKv = wb.addWorksheet("3_Klassenverband");
  sheetKv.addRow(["Klasse", "Jahrgang", "Fach", "Wochenstd.", "Halbjahre", "Fachlehrkraft", "Name", "Doppelbesetzung", "Hinweis"]);
  sheetKv.columns = [
    { width: 12 },
    { width: 10 },
    { width: 10 },
    { width: 12 },
    { width: 12 },
    { width: 14 },
    { width: 24 },
    { width: 20 },
    { width: 26 },
  ];
  styleHeader(sheetKv);
  for (const r of daten.klassenverband) {
    sheetKv.addRow([
      safeExcelText(r.klasse),
      safeExcelText(r.jahrgang),
      safeExcelText(r.fach_kuerzel),
      Number((r.wochenstunden_ch / 100).toFixed(2)),
      safeExcelText(r.gilt_in),
      safeExcelText(r.lehrkraft_kuerzel),
      safeExcelText(r.lehrkraft_name),
      safeExcelText(r.doppelbesetzung),
      safeExcelText(r.hinweis),
    ]);
  }

  // Blatt 4: Änderungsliste
  const sheetDiff = wb.addWorksheet("4_Aenderungsliste");
  if (daten.delta_seit_fassung) {
    sheetDiff.addRow(["Typ", "Fach", "Jahrgang", "Lerngruppe", "Vorher", "Neu", "Detail"]);
    sheetDiff.columns = [{ width: 12 }, { width: 10 }, { width: 10 }, { width: 18 }, { width: 14 }, { width: 14 }, { width: 42 }];
    styleHeader(sheetDiff);
    for (const a of daten.aenderungen_seit_fassung) {
      sheetDiff.addRow([
        safeExcelText(a.typ),
        safeExcelText(a.fach_kuerzel),
        safeExcelText(a.jahrgang),
        safeExcelText(a.bezeichnung),
        safeExcelText(a.alt_person_kuerzel ?? "–"),
        safeExcelText(a.neu_person_kuerzel ?? "–"),
        safeExcelText(a.detail),
      ]);
    }
  } else {
    sheetDiff.addRow(["Fach", "Jahrgang", "Lerngruppe", "Vorjahr", "Vorschlag (FS)", "Entscheidung (SL)", "Begründung"]);
    sheetDiff.columns = [{ width: 10 }, { width: 10 }, { width: 18 }, { width: 12 }, { width: 14 }, { width: 16 }, { width: 38 }];
    styleHeader(sheetDiff);
    for (const a of daten.aenderungen_gegenueber_vorschlag) {
      sheetDiff.addRow([
        safeExcelText(a.fach_kuerzel),
        safeExcelText(a.jahrgang),
        safeExcelText(a.bezeichnung),
        safeExcelText(a.vorjahr_kuerzel),
        safeExcelText(a.vorschlag_kuerzel),
        safeExcelText(a.entscheidung_kuerzel),
        safeExcelText(a.begruendung),
      ]);
    }
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  const safeSj = daten.schuljahr.replace(/[^0-9A-Za-z_-]/g, "-");
  const suffix = daten.delta_seit_fassung ? "-delta" : "";
  return {
    buffer: Buffer.from(arrBuf),
    filename: `fachwerk-uebergabeliste-${safeSj}${suffix}.xlsx`,
  };
}
