"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type { ExcelRuecklaufPruefung, UvLerngruppeZeile, UvWorkspaceDaten } from "@fachwerk/fach";
import { Tabelle } from "@/components/ui";
import { Knopf, Marke } from "@/components/ui-formular";
import { FACHSTATUS, formatiereDatumDe, lerngruppeMitJahrgang } from "@/lib/anzeige";
import { KEINE_VERBINDUNG } from "@/lib/api-client";
import { darfVerwerfen } from "@/lib/ungespeichert";
import { Fachleiste, lehrkraefteNachKuerzel, rechts, Umschalter, useUv, useUvAktion } from "./uv-bausteine";

const STATUS_FARBE: Record<string, string> = {
  vorlage_ausgegeben: "bg-blue-100 text-blue-900",
  eingelesen: "bg-amber-100 text-amber-950",
  entschieden: "bg-emerald-100 text-emerald-900",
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

export function Schritt3Vorlagen({ onRuecklauf }: { onRuecklauf: (fachId: string) => void }) {
  const { ws, kannSchreiben } = useUv();
  const { istBusy, sendeUv } = useUvAktion();

  /** Druckblatt und Excel-Vorlage setzen ein offenes Fach auf „Vorlage ausgegeben“. */
  function markAusgegeben(f: UvWorkspaceDaten["faecher"][number], quelle: "Druckblatt" | "Excel-Vorlage") {
    if (!kannSchreiben || f.status !== "offen") return;
    void sendeUv(
      "fachschaftsstatus_setzen",
      { fach_id: f.fach_id, status: "vorlage_ausgegeben", quelle_formular: quelle },
      { key: f.fach_id, fehler: "Status konnte nicht geändert werden.", erfolg: "Status auf „Vorlage ausgegeben“ gesetzt." },
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-3 text-xs text-blue-950">
        <strong>Vorlagen für die Fachschaften:</strong> Druckblatt und Excel-Vorlage zeigen bewusst <em>keine</em>{" "}
        Stunden einer Lehrkraft in anderen Fächern, weil diese beim Ausfüllen schon veraltet sein können. In der
        Excel-Vorlage sind nur die Vorschlagsfelder beschreibbar; Filtern und Sortieren ist möglich.
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <Tabelle
          zelle="px-3 py-2.5"
          kopf={[
            "Fach",
            "Status",
            ...rechts("Gruppen", "📌 Vorbel.", "Vorschläge", "Entschieden"),
            "Ausgabe & Rücklauf",
          ]}
        >
          {ws.faecher.map((f) => {
            return (
              <tr key={f.fach_id} className="hover:bg-slate-50/60">
                <td className="px-3 py-2 font-medium text-slate-900">
                  <span className="font-mono font-semibold text-slate-700 mr-1.5">{f.kuerzel}</span>
                  {f.bezeichnung}
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                      STATUS_FARBE[f.status] ?? "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {FACHSTATUS[f.status] ?? f.status}
                  </span>
                  {f.eingereicht_am && (
                    <span className="ml-1.5 text-[10px] text-slate-500">{formatiereDatumDe(f.eingereicht_am)}</span>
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
                      onClick={() => markAusgegeben(f, "Druckblatt")}
                      className="rounded border border-slate-300 bg-white px-2 py-1 font-medium text-slate-800 hover:bg-slate-50"
                    >
                      Druckblatt
                    </Link>
                    <a
                      href={`/api/uv/vorlage?plan=${encodeURIComponent(ws.plan.plan_id)}&fach=${encodeURIComponent(f.fach_id)}&format=xlsx`}
                      download
                      onClick={() => markAusgegeben(f, "Excel-Vorlage")}
                      className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 font-medium text-emerald-950 hover:bg-emerald-100"
                    >
                      Excel (.xlsx)
                    </a>
                    <Knopf
                      disabled={istBusy(f.fach_id)}
                      onClick={() => onRuecklauf(f.fach_id)}
                      className="rounded border border-blue-300 bg-blue-50 px-2 py-1 font-medium text-blue-950 hover:bg-blue-100"
                    >
                      Rücklauf erfassen →
                    </Knopf>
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

export function Schritt4Ruecklaeufe() {
  const { ws, fachId, setFachId, kannSchreiben, melde, entwuerfe, setzeEntwuerfe } = useUv();
  const [modus, setModus] = useState<"raster" | "excel">("raster");
  const { busy: sendet, meldeFehler, sendeUv } = useUvAktion();
  const [liestDatei, setLiestDatei] = useState(false);
  const busy = sendet || liestDatei;
  // Der Vergleich gehört zum Fach der Datei; bei einem anderen gewählten Fach bleibt er ausgeblendet
  const [gelesen, setGelesen] = useState<ExcelRuecklaufPruefung | null>(null);
  const excelPruefung = gelesen?.fach_id === fachId ? gelesen : null;

  const fachLgs = useMemo(
    () => ws.lerngruppen.filter((l) => l.fach_id === fachId),
    [ws.lerngruppen, fachId],
  );
  const fachMeta = ws.faecher.find((f) => f.fach_id === fachId);
  const fachGesperrt = fachMeta?.status === "entschieden";

  const personByKrz = useMemo(() => lehrkraefteNachKuerzel(ws), [ws]);

  // Erfassungsraster: gespeichert werden nur Eingaben, die vom übernommenen Vorschlag abweichen
  const gespeichert = (lg: UvLerngruppeZeile) => ({
    krz: lg.vorschlag?.person_kuerzel ?? "",
    bem: lg.vorschlag?.bemerkung ?? "",
  });
  const entwurf = (lg: UvLerngruppeZeile) => entwuerfe.raster[lg.lerngruppe_id] ?? gespeichert(lg);
  const setzeEntwurf = (lg: UvLerngruppeZeile, teil: { krz?: string; bem?: string }) => {
    const neu = { ...entwurf(lg), ...teil };
    const alt = gespeichert(lg);
    const gleich = neu.krz.trim().toUpperCase() === alt.krz.trim().toUpperCase() && neu.bem === alt.bem;
    setzeEntwuerfe("raster", { [lg.lerngruppe_id]: gleich ? null : neu });
  };
  const verwirf = () => setzeEntwuerfe("raster", Object.fromEntries(fachLgs.map((lg) => [lg.lerngruppe_id, null])));
  const offeneLgs = ws.lerngruppen.filter((lg) => entwuerfe.raster[lg.lerngruppe_id]);
  const offenHier = offeneLgs.filter((lg) => lg.fach_id === fachId).length;
  const offenAndere = [...new Set(offeneLgs.filter((lg) => lg.fach_id !== fachId).map((lg) => lg.fach_kuerzel))];
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  function handleRasterKeyDown(idx: number, e: React.KeyboardEvent<HTMLInputElement>) {
    const schritt = { ArrowDown: 1, Enter: 1, ArrowUp: -1 }[e.key];
    if (!schritt) return;
    e.preventDefault();
    inputRefs.current[idx + schritt]?.focus();
  }

  async function handleSaveRaster() {
    const unbekannt: string[] = [];
    const eintraege: Vorschlagseintrag[] = [];
    for (const lg of fachLgs) {
      const d = entwurf(lg);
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
      meldeFehler(`Unbekannte Kürzel im Erfassungsraster: ${unbekannt.slice(0, 5).join(", ")}`);
      return;
    }

    const ok = await sendeUv<UebernahmeErgebnis>(
      "vorschlaege_uebernehmen",
      { fach_id: fachId, quelle_formular: "Erfassungsraster Bildschirm", eintraege },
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
    if (ok) verwirf();
  }

  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    melde(null);
    setGelesen(null);
    setLiestDatei(true);
    try {
      const bytes = await file.arrayBuffer();
      const res = await fetch(`/api/uv/vorlage?plan=${encodeURIComponent(ws.plan.plan_id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: bytes,
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; pruefung?: ExcelRuecklaufPruefung; error?: string };
      if (!res.ok || !json.ok || !json.pruefung) {
        meldeFehler(json.error || "Excel-Datei konnte nicht geprüft werden.");
        return;
      }
      setGelesen(json.pruefung);
      if (json.pruefung.fach_id !== fachId) {
        setFachId(json.pruefung.fach_id);
        melde({ type: "ok", text: `Die Datei gehört zum Fach ${json.pruefung.fach_kuerzel}; die Fachauswahl wurde umgestellt.` });
      }
    } catch {
      meldeFehler(KEINE_VERBINDUNG);
    } finally {
      e.target.value = "";
      setLiestDatei(false);
    }
  }

  async function handleCommitExcel() {
    if (!excelPruefung || excelPruefung.fehler_anzahl > 0 || !kannSchreiben || fachGesperrt) return;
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
        erfolg: (r) => `Excel-Rücklauf übernommen: ${uebernahmeText(r)}.`,
      },
    );
    if (ok) {
      setzeEntwuerfe("raster", Object.fromEntries(excelPruefung.zeilen.map((z) => [z.lerngruppe_id, null])));
      setGelesen(null);
    }
  }

  return (
    <div className="space-y-4">
      <Fachleiste id="schritt4-fach" zusatz={(f) => FACHSTATUS[f.status] ?? f.status}>
        <Umschalter
          wert={modus}
          onWert={setModus}
          optionen={[
            ["raster", "Erfassungsraster (Tastatur)"],
            ["excel", "Excel-Vorlage einlesen (.xlsx)"],
          ]}
        />
      </Fachleiste>

      {modus === "raster" ? (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              Kürzel tippen und mit <kbd className="rounded bg-slate-100 px-1 font-mono">Enter</kbd> oder{" "}
              <kbd className="rounded bg-slate-100 px-1 font-mono">↑</kbd>/
              <kbd className="rounded bg-slate-100 px-1 font-mono">↓</kbd> direkt zur nächsten Zeile springen.
              Entscheidungen der Schulleitung bleiben dabei immer erhalten.
            </p>
            {kannSchreiben && !fachGesperrt && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span role="status" className="font-medium text-amber-900">
                  {offenHier > 0 && `${offenHier} ${offenHier === 1 ? "Zeile" : "Zeilen"} noch nicht übernommen`}
                  {offenHier > 0 && offenAndere.length > 0 && " · "}
                  {offenAndere.length > 0 && `offen auch in ${offenAndere.join(", ")}`}
                </span>
                {offenHier > 0 && (
                  <Knopf
                    onClick={() => {
                      if (darfVerwerfen(true)) verwirf();
                    }}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Eingaben verwerfen
                  </Knopf>
                )}
                <Knopf
                  disabled={busy}
                  onClick={handleSaveRaster}
                  className="rounded bg-emerald-700 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {busy ? "Speichert…" : "Vorschläge übernehmen"}
                </Knopf>
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <Tabelle
              zelle="px-2.5 py-2"
              kopf={[
                "Jg.",
                "Klasse / Kurs",
                ...rechts("Std."),
                "Vorjahr",
                "📌 Vorbelegung",
                "Vorschlag (Kürzel)",
                "Bemerkung",
                "SL-Entscheidung",
              ]}
            >
              {fachLgs.map((lg, idx) => {
                const d = entwurf(lg);
                const krzNorm = d.krz.trim().toUpperCase();
                const bekannt = !krzNorm || personByKrz.has(krzNorm);
                const weichtVonVorbAb =
                  Boolean(lg.vorbelegung) && Boolean(krzNorm) && krzNorm !== lg.vorbelegung?.person_kuerzel.toUpperCase();
                return (
                  <tr key={lg.lerngruppe_id} className={weichtVonVorbAb ? "bg-amber-50/50" : ""}>
                    <td className="px-2.5 py-1.5 font-mono">
                      {entwuerfe.raster[lg.lerngruppe_id] && (
                        <span className="mr-1 text-amber-700" title="Noch nicht übernommen">●</span>
                      )}
                      {lg.jahrgang}
                    </td>
                    <td className="px-2.5 py-1.5 font-medium text-slate-900">
                      {lg.bezeichnung}{" "}
                      <span className="text-[10px] text-slate-500">({lg.gilt_in})</span>
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{formatHours(lg.wochenstunden_ch)}</td>
                    <td className="px-2.5 py-1.5 font-mono text-slate-500">{lg.vorgaenger_kuerzel ?? "–"}</td>
                    <td className="px-2.5 py-1.5 font-mono">
                      {lg.vorbelegung ? (
                        <Marke farbe="gelb" mass="rounded px-1.5 py-0.5">
                          📌 {lg.vorbelegung.person_kuerzel}
                        </Marke>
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
                        onChange={(e) => setzeEntwurf(lg, { krz: e.target.value.toUpperCase() })}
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
                        onChange={(e) => setzeEntwurf(lg, { bem: e.target.value })}
                        aria-label={`Bemerkung zu ${lg.bezeichnung}`}
                        placeholder={lg.vorbelegung ? "Hinweis zu 📌…" : "Bemerkung (optional)"}
                        className="w-48 rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-2.5 py-1.5 font-mono">
                      {lg.entscheidung ? (
                        <Marke farbe="gruen" mass="rounded px-1.5 py-0.5">
                          {lg.entscheidung.person_kuerzel} (geschützt)
                        </Marke>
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
              Excel-Fachschaftsvorlage prüfen & einlesen
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              Fachwerk prüft zuerst, ob die Datei zu diesem Planstand gehört und ihr Aufbau unverändert ist.
              Übernommen wird erst nach dem Vergleich; dieselbe Datei noch einmal einzulesen, ändert nichts.
            </p>
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy || !kannSchreiben || fachGesperrt}
              onChange={handleExcelUpload}
              aria-label="Ausgefüllte Excel-Vorlage"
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
                <Knopf
                  disabled={busy || excelPruefung.fehler_anzahl > 0 || !kannSchreiben || fachGesperrt}
                  onClick={handleCommitExcel}
                  className="rounded bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                >
                  Geprüfte Vorschläge übernehmen
                </Knopf>
              </div>

              {excelPruefung.fehlende_lerngruppen && excelPruefung.fehlende_lerngruppen.length > 0 && (
                <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                  <strong>Hinweis ({excelPruefung.fehlende_lerngruppen.length} fehlende Zeile(n) im Rücklauf):</strong>{" "}
                  Folgende Lerngruppen des Fachs fehlen in der hochgeladenen Datei und bleiben unverändert:{" "}
                  {excelPruefung.fehlende_lerngruppen
                    .slice(0, 8)
                    .map((l) => lerngruppeMitJahrgang(l.jahrgang, l.bezeichnung))
                    .join(", ")}
                  {excelPruefung.fehlende_lerngruppen.length > 8 ? " …" : ""}
                </div>
              )}

              <div className="max-h-80 max-w-full overflow-auto rounded border border-slate-200">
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
                        {lerngruppeMitJahrgang(z.jahrgang, z.bezeichnung)}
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
