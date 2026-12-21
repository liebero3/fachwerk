"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { ExcelRuecklaufPruefung, UvWorkspaceDaten } from "@fachwerk/fach";
import { Fehlermeldung, Tabelle } from "@/components/ui";
import { Fachleiste, lehrkraefteNachKuerzel, Umschalter, useUvAktion } from "./uv-bausteine";

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  offen: { label: "Offen", cls: "bg-slate-100 text-slate-700" },
  vorlage_ausgegeben: { label: "Vorlage ausgegeben", cls: "bg-blue-100 text-blue-900" },
  eingelesen: { label: "Eingelesen", cls: "bg-amber-100 text-amber-950" },
  entschieden: { label: "Entschieden 🔒", cls: "bg-emerald-100 text-emerald-900" },
};

interface Vorschlagseintrag {
  lerngruppe_id: string;
  person_id: string | null;
  bemerkung: string | null;
}

interface UebernahmeErgebnis {
  neu_oder_geaendert?: number;
  unveraendert?: number;
  geschuetzte_entscheidungen?: number;
  abweichung_von_vorbelegung?: number;
}

const uebernahmeText = (r: UebernahmeErgebnis) =>
  `${r.neu_oder_geaendert ?? 0} neu/geändert, ${r.unveraendert ?? 0} unverändert`;

export function Schritt3Vorlagen({
  ws,
  kannSchreiben,
  onSelectFachAndGoStep4,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  kannSchreiben: boolean;
  onSelectFachAndGoStep4: (fachId: string) => void;
  onMutateDone: (msg: string) => void;
}) {
  const { busyKey, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);

  /** Druckblatt und Excel-Vorlage setzen ein offenes Fach auf „Vorlage ausgegeben“. */
  function markAusgegeben(f: UvWorkspaceDaten["faecher"][number]) {
    if (!kannSchreiben || f.status !== "offen") return;
    void sendeUv(
      "fachschaftsstatus_setzen",
      { fach_id: f.fach_id, status: "vorlage_ausgegeben", quelle_formular: "Druckblatt" },
      { key: f.fach_id, erfolg: "Status auf „Vorlage ausgegeben“ gesetzt." },
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-3 text-xs text-blue-950">
        <strong>Fachschaftsvorlagen ohne veraltete Quer-Stunden:</strong> Sowohl das Druckblatt als auch die
        geschützte Excel-Vorlage (<code>.xlsx</code>, Filtern & Sortieren freigegeben, Strukturzellen und
        📌-Vorbelegungen geschützt) zeigen bewusst <em>keine</em> Stunden einer Lehrkraft in anderen Fächern.
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <Tabelle
          zelle="px-3 py-2.5"
          kopf={[
            "Fach",
            "Status",
            ["Gruppen", "text-right"],
            ["📌 Vorbel.", "text-right"],
            ["Vorschläge", "text-right"],
            ["Entschieden", "text-right"],
            "Ausgabe & Rücklauf",
          ]}
        >
            {ws.faecher.map((f) => {
              const badge = STATUS_BADGE[f.status] ?? STATUS_BADGE.offen!;
              return (
                <tr key={f.fach_id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2 font-medium text-slate-900">
                    <span className="font-mono font-semibold text-slate-700 mr-1.5">{f.kuerzel}</span>
                    {f.bezeichnung}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {f.eingereicht_am && (
                      <span className="ml-1.5 text-[10px] text-slate-500">{f.eingereicht_am}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{f.lerngruppen_anzahl}</td>
                  <td className="px-3 py-2 text-right font-mono">{f.vorbelegungen_anzahl}</td>
                  <td className="px-3 py-2 text-right font-mono">{f.vorschlaege_anzahl}</td>
                  <td className="px-3 py-2 text-right font-mono">{f.entscheidungen_anzahl}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Link
                        href={`/uv/druck?typ=vorlage&plan=${encodeURIComponent(ws.plan.plan_id)}&fach=${encodeURIComponent(f.fach_id)}`}
                        target="_blank"
                        onClick={() => markAusgegeben(f)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
                      >
                        Druckblatt
                      </Link>
                      <a
                        href={`/api/uv/vorlage?plan=${encodeURIComponent(ws.plan.plan_id)}&fach=${encodeURIComponent(f.fach_id)}&format=xlsx`}
                        onClick={() => markAusgegeben(f)}
                        className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-medium text-emerald-950 hover:bg-emerald-100"
                      >
                        Excel (.xlsx)
                      </a>
                      <button
                        type="button"
                        disabled={busyKey === f.fach_id}
                        onClick={() => onSelectFachAndGoStep4(f.fach_id)}
                        className="rounded border border-blue-300 bg-blue-50 px-2 py-1 font-medium text-blue-950 hover:bg-blue-100"
                      >
                        Rücklauf erfassen →
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
        </Tabelle>
      </div>
    </div>
  );
}

export function Schritt4Ruecklaeufe({
  ws,
  selectedFachId,
  onSelectFach,
  kannSchreiben,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  selectedFachId: string;
  onSelectFach: (fid: string) => void;
  kannSchreiben: boolean;
  onMutateDone: (msg: string) => void;
}) {
  const [modus, setModus] = useState<"raster" | "excel">("raster");
  const { busy: sendet, err, setErr, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);
  const [liestDatei, setLiestDatei] = useState(false);
  const busy = sendet || liestDatei;
  const [excelPruefung, setExcelPruefung] = useState<ExcelRuecklaufPruefung | null>(null);

  const fachLgs = useMemo(
    () => ws.lerngruppen.filter((l) => l.fach_id === selectedFachId),
    [ws.lerngruppen, selectedFachId],
  );
  const fachMeta = ws.faecher.find((f) => f.fach_id === selectedFachId);
  const fachGesperrt = fachMeta?.status === "entschieden";

  const personByKrz = useMemo(() => lehrkraefteNachKuerzel(ws), [ws]);

  // Lokaler Zustand für das schnelle Erfassungsraster (Kürzel + Bemerkung je Lerngruppe)
  const [drafts, setDrafts] = useState<Record<string, { krz: string; bem: string }>>({});
  const entwurf = (lgId: string) => drafts[lgId] ?? { krz: "", bem: "" };
  const setzeEntwurf = (lgId: string, teil: { krz?: string; bem?: string }) =>
    setDrafts((prev) => ({ ...prev, [lgId]: { ...entwurf(lgId), ...teil } }));
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    setDrafts(
      Object.fromEntries(
        fachLgs.map((lg) => [
          lg.lerngruppe_id,
          { krz: lg.vorschlag?.person_kuerzel ?? "", bem: lg.vorschlag?.bemerkung ?? "" },
        ]),
      ),
    );
    setExcelPruefung(null);
    setErr(null);
  }, [selectedFachId, fachLgs, setErr]);

  function handleRasterKeyDown(idx: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      inputRefs.current[Math.min(fachLgs.length - 1, idx + 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      inputRefs.current[Math.max(0, idx - 1)]?.focus();
    }
  }

  async function handleSaveRaster() {
    setErr(null);
    const unbekannt: string[] = [];
    const eintraege: Vorschlagseintrag[] = [];
    for (const lg of fachLgs) {
      const d = entwurf(lg.lerngruppe_id);
      const krzNorm = d.krz.trim().toUpperCase();
      const p = personByKrz.get(krzNorm);
      if (krzNorm && !p) unbekannt.push(`${lg.bezeichnung}: „${krzNorm}“`);
      else {
        eintraege.push({
          lerngruppe_id: lg.lerngruppe_id,
          person_id: p?.person_id ?? null,
          bemerkung: d.bem.trim() || null,
        });
      }
    }
    if (unbekannt.length > 0) {
      setErr(`Unbekannte Kürzel im Erfassungsraster: ${unbekannt.slice(0, 5).join(", ")}`);
      return;
    }

    await sendeUv<UebernahmeErgebnis>(
      "vorschlaege_uebernehmen",
      { fach_id: selectedFachId, quelle_formular: "Erfassungsraster Bildschirm", eintraege },
      {
        fehler: "Übernahme fehlgeschlagen.",
        erfolg: (r) =>
          `Fachschaftsvorschläge übernommen: ${uebernahmeText(r)}` +
          (r.geschuetzte_entscheidungen
            ? `, ${r.geschuetzte_entscheidungen} bestehende SL-Entscheidungen geschützt`
            : "") +
          (r.abweichung_von_vorbelegung
            ? `, ${r.abweichung_von_vorbelegung} Abweichungen von 📌-Vorbelegung markiert`
            : "") +
          ".",
      },
    );
  }

  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setErr(null);
    setExcelPruefung(null);
    setLiestDatei(true);
    try {
      const bytes = await file.arrayBuffer();
      const res = await fetch(
        `/api/uv/vorlage?plan=${encodeURIComponent(ws.plan.plan_id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: bytes,
        },
      );
      const json = (await res.json()) as { ok?: boolean; pruefung?: ExcelRuecklaufPruefung; error?: string };
      if (!res.ok || !json.ok || !json.pruefung) {
        setErr(json.error || "Excel-Datei konnte nicht geprüft werden.");
        return;
      }
      setExcelPruefung(json.pruefung);
      if (json.pruefung.fach_id !== selectedFachId) {
        onSelectFach(json.pruefung.fach_id);
      }
    } catch {
      setErr("Fehler beim Lesen der Excel-Datei.");
    } finally {
      e.target.value = "";
      setLiestDatei(false);
    }
  }

  async function handleCommitExcel() {
    if (!excelPruefung || excelPruefung.fehler_anzahl > 0) return;
    const eintraege: Vorschlagseintrag[] = excelPruefung.zeilen.map((z) => ({
      lerngruppe_id: z.lerngruppe_id,
      person_id: z.aufgeloest_person_id,
      bemerkung: z.bemerkung,
    }));
    const ok = await sendeUv<UebernahmeErgebnis>(
      "vorschlaege_uebernehmen",
      {
        plan_id: excelPruefung.plan_id,
        fach_id: excelPruefung.fach_id,
        quelle_formular: `Excel-Vorlage v${excelPruefung.formular_version}`,
        eintraege,
      },
      {
        fehler: "Excel-Übernahme fehlgeschlagen.",
        erfolg: (r) => `Excel-Rücklauf übernommen: ${uebernahmeText(r)} (idempotent).`,
      },
    );
    if (ok) setExcelPruefung(null);
  }

  return (
    <div className="space-y-4">
      <Fachleiste
        id="schritt4-fach"
        ws={ws}
        fachId={selectedFachId}
        onFach={onSelectFach}
        zusatz={(f) => STATUS_BADGE[f.status]?.label ?? f.status}
      >
        <Umschalter
          wert={modus}
          onWert={setModus}
          optionen={[
            ["raster", "Erfassungsraster (Tastatur)"],
            ["excel", "Excel-Vorlage einlesen (.xlsx)"],
          ]}
        />
      </Fachleiste>

      <Fehlermeldung text={err} />

      {modus === "raster" ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Kürzel tippen und mit <kbd className="rounded bg-slate-100 px-1 font-mono">Enter</kbd> oder{" "}
              <kbd className="rounded bg-slate-100 px-1 font-mono">↑</kbd>/
              <kbd className="rounded bg-slate-100 px-1 font-mono">↓</kbd> direkt zur nächsten Zeile springen.
              Bestehende SL-Entscheidungen werden durch die Ebenen-Überlagerung nie überschrieben.
            </p>
            {kannSchreiben && !fachGesperrt && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveRaster}
                className="rounded bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                {busy ? "Speichert…" : "Vorschläge übernehmen"}
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <Tabelle
              zelle="px-2.5 py-2"
              kopf={[
                "Jg.",
                "Klasse / Kurs",
                ["Std.", "text-right"],
                "Vorjahr",
                "📌 Vorbelegung",
                "Vorschlag (Kürzel)",
                "Bemerkung",
                "SL-Entscheidung",
              ]}
            >
                {fachLgs.map((lg, idx) => {
                  const d = entwurf(lg.lerngruppe_id);
                  const krzNorm = d.krz.trim().toUpperCase();
                  const bekannt = !krzNorm || personByKrz.has(krzNorm);
                  const weichtVonVorbAb =
                    Boolean(lg.vorbelegung) && Boolean(krzNorm) && krzNorm !== lg.vorbelegung?.person_kuerzel.toUpperCase();
                  return (
                    <tr key={lg.lerngruppe_id} className={weichtVonVorbAb ? "bg-amber-50/50" : ""}>
                      <td className="px-2.5 py-1.5 font-mono">{lg.jahrgang}</td>
                      <td className="px-2.5 py-1.5 font-medium text-slate-900">
                        {lg.bezeichnung}{" "}
                        <span className="text-[10px] text-slate-500">({lg.gilt_in})</span>
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(lg.wochenstunden_ch)}</td>
                      <td className="px-2.5 py-1.5 font-mono text-slate-500">{lg.vorgaenger_kuerzel ?? "–"}</td>
                      <td className="px-2.5 py-1.5 font-mono">
                        {lg.vorbelegung ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-950">
                            📌 {lg.vorbelegung.person_kuerzel}
                          </span>
                        ) : (
                          "–"
                        )}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          ref={(el) => {
                            inputRefs.current[idx] = el;
                          }}
                          type="text"
                          disabled={!kannSchreiben || fachGesperrt}
                          value={d.krz}
                          onChange={(e) => setzeEntwurf(lg.lerngruppe_id, { krz: e.target.value.toUpperCase() })}
                          onKeyDown={(e) => handleRasterKeyDown(idx, e)}
                          placeholder="Kürzel"
                          aria-label={`Vorschlag für ${lg.bezeichnung}`}
                          className={`w-24 rounded border px-2 py-1 font-mono uppercase ${
                            !bekannt
                              ? "border-red-400 bg-red-50 text-red-900"
                              : weichtVonVorbAb
                                ? "border-amber-400 bg-amber-50"
                                : "border-slate-300 bg-white"
                          }`}
                        />
                        {!bekannt && <span className="ml-1 text-[10px] text-red-700">unbekannt</span>}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          type="text"
                          disabled={!kannSchreiben || fachGesperrt}
                          value={d.bem}
                          onChange={(e) => setzeEntwurf(lg.lerngruppe_id, { bem: e.target.value })}
                          placeholder={lg.vorbelegung ? "Hinweis zu 📌…" : "Bemerkung (optional)"}
                          className="w-48 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-1.5 font-mono">
                        {lg.entscheidung ? (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold text-emerald-900">
                            {lg.entscheidung.person_kuerzel} (geschützt)
                          </span>
                        ) : (
                          <span className="text-slate-400">–</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
            </Tabelle>
          </div>
        </div>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Excel-Fachschaftsvorlage prüfen & einlesen (idempotent)
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Fachwerk prüft Formularversion, Planstand und zeilenweisen Struktur-Fingerprint. Zweimaliges
              Einlesen derselben Datei verändert den Bestand kein zweites Mal.
            </p>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy || !kannSchreiben || fachGesperrt}
              onChange={handleExcelUpload}
              className="mt-3 block text-xs text-slate-700 file:mr-3 file:rounded file:border-0 file:bg-slate-900 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-slate-800"
            />
          </div>

          {excelPruefung && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-700">
                  <strong>Vergleichsansicht („Quelle gegen Entscheidung“) – Fach {excelPruefung.fach_kuerzel}:</strong>{" "}
                  {excelPruefung.neu_oder_geaendert_anzahl} neu/geändert · {excelPruefung.unveraendert_anzahl}{" "}
                  unverändert · {excelPruefung.abweichung_vorbelegung_anzahl} 📌-Abweichungen ·{" "}
                  {excelPruefung.entscheidung_geschuetzt_anzahl} geschützte SL-Entscheidungen ·{" "}
                  <strong className={excelPruefung.fehler_anzahl > 0 ? "text-red-800" : "text-emerald-800"}>
                    {excelPruefung.fehler_anzahl} Fehler
                  </strong>
                </div>
                <button
                  type="button"
                  disabled={busy || excelPruefung.fehler_anzahl > 0 || !kannSchreiben}
                  onClick={handleCommitExcel}
                  className="rounded bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                >
                  Geprüfte Vorschläge übernehmen
                </button>
              </div>

              {excelPruefung.fehlende_lerngruppen && excelPruefung.fehlende_lerngruppen.length > 0 && (
                <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  <strong>Hinweis ({excelPruefung.fehlende_lerngruppen.length} fehlende Zeile(n) im Rücklauf):</strong>{" "}
                  Folgende Lerngruppen des Fachs fehlen in der hochgeladenen Datei und bleiben unverändert:{" "}
                  {excelPruefung.fehlende_lerngruppen
                    .slice(0, 8)
                    .map((l) => `${l.jahrgang} ${l.bezeichnung}`)
                    .join(", ")}
                  {excelPruefung.fehlende_lerngruppen.length > 8 ? " …" : ""}
                </div>
              )}

              <div className="max-h-80 overflow-y-auto rounded border border-slate-200">
                <Tabelle
                  zelle="px-2.5 py-1.5"
                  kopf={["Lerngruppe", "📌 Vorbel.", "Excel-Vorschlag", "SL-Entscheidung", "Bewertung"]}
                >
                    {excelPruefung.zeilen.map((z) => (
                      <tr
                        key={z.lerngruppe_id}
                        className={
                          z.status === "unbekanntes_kuerzel" || z.status === "struktur_abweichung"
                            ? "bg-red-50"
                            : z.status === "abweichung_von_vorbelegung"
                              ? "bg-amber-50"
                              : ""
                        }
                      >
                        <td className="px-2.5 py-1.5 font-medium text-slate-900">
                          {z.jahrgang} {z.bezeichnung}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono">{z.vorbelegung_kuerzel ?? "–"}</td>
                        <td className="px-2.5 py-1.5 font-mono font-semibold">{z.eingelesen_kuerzel ?? "–"}</td>
                        <td className="px-2.5 py-1.5 font-mono">{z.entscheidung_kuerzel ?? "–"}</td>
                        <td className="px-2.5 py-1.5 text-slate-700">{z.hinweis}</td>
                      </tr>
                    ))}
                </Tabelle>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
