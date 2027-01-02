"use client";

import { useCallback, useRef, useState } from "react";
import { lokalesDatumAusZeitstempelDe } from "@fachwerk/portal-paket/client";
import type { SekretariatWorkspaceDaten } from "@fachwerk/fach";
import { Rueckmeldung } from "@/components/Rueckmeldung";
import {
  AuswahlFeld,
  Feld,
  FilterChips,
  Knopf,
  LeerZeile,
  Marke,
  Reiter,
  TextFeld,
  type Farbe,
} from "@/components/ui-formular";
import { formatiereDatumDe } from "@/lib/anzeige";
import { sendeJson } from "@/lib/api-client";
import { useAktion, useFormular } from "@/lib/formular";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";

const NACHWEIS_STATUS: Record<string, [Farbe, string]> = {
  fehlt_bei_traeger: ["rot", "▲ Nachweis fehlt"],
  abgelaufen: ["rot", "▲ Abgelaufen"],
  bald_ablaufend: ["gelb", "● Läuft bald ab"],
  demnaechst: ["blau", "○ In < 12 Mon."],
};
const EINGABE = "mt-1 w-full min-w-0 rounded border border-slate-300 bg-white px-2 py-1.5";
const NACHWEIS_GUELTIG: [Farbe, string] = ["gruen", "✓ Gültig"];

export function SekretariatClient({
  initialWorkspace,
  initialTab,
  heute,
}: {
  initialWorkspace: SekretariatWorkspaceDaten;
  initialTab: "nachweise" | "svws";
  heute: string;
}) {
  const [ws, setWs] = useState<SekretariatWorkspaceDaten>(initialWorkspace);
  const [tab, setTab] = useState<"nachweise" | "svws">(initialTab);
  const [berFilter, setBerFilter] = useState<"offen" | "erledigt" | "alle">("offen");
  const { busy, msg, setMsg, sende } = useAktion();
  const schliesseMeldung = useCallback(() => setMsg(null), [setMsg]);

  // „Neuen Nachweis eintragen“-Formular (UI/UX §2: neuer Eintrag, erhält Historie!)
  const nw = useFormular({
    person_id: "",
    qualifikation_id: "",
    nachweis: "",
    erworben_am: heute,
    gueltig_bis: "",
    unbefristet: false,
  });
  const nachweisFeld = useRef<HTMLInputElement>(null);
  // Manueller SVWS-Hinweis
  const ber = useFormular({ text: "", bezug: "" });
  // Externer Vertrag bearbeiten
  const [extEditId, setExtEditId] = useState<string | null>(null);
  const ext = useFormular({ dienstherr: "", befristet_bis: "" });
  const [extStart, setExtStart] = useState({ dienstherr: "", befristet_bis: "" });
  const extOffen = Boolean(
    extEditId && (ext.werte.dienstherr !== extStart.dienstherr || ext.werte.befristet_bis !== extStart.befristet_bis),
  );
  useUngespeichert(Boolean(nw.werte.nachweis || (!nw.werte.unbefristet && nw.werte.gueltig_bis) || ber.werte.text || extOffen));

  async function reload() {
    const qs = ws.plan_id ? `?plan=${encodeURIComponent(ws.plan_id)}` : "";
    const r = await sendeJson<{ workspace?: SekretariatWorkspaceDaten }>(`/api/sekretariat${qs}`, null, {
      method: "GET",
    });
    if (!r.ok || !r.data.workspace) throw new Error("Arbeitslisten konnten nicht neu geladen werden.");
    setWs(r.data.workspace);
  }

  const postAktion = (body: Record<string, unknown>, erfolg: string) =>
    sende("/api/sekretariat", body, { erfolg, danach: reload });

  async function handleNeuerNachweis(e: React.FormEvent) {
    e.preventDefault();
    const { unbefristet, ...angaben } = nw.werte;
    const ok = await postAktion(
      { aktion: "neuer_nachweis", ...angaben, gueltig_bis: unbefristet ? null : angaben.gueltig_bis },
      "Neuer Nachweis eingetragen (frühere Nachweise bleiben in der Historie erhalten).",
    );
    if (ok) nw.setze({ nachweis: "", gueltig_bis: "", unbefristet: false });
  }

  async function handleNeueBerichtigung(e: React.FormEvent) {
    e.preventDefault();
    const { text, bezug } = ber.werte;
    const ok = await postAktion(
      { aktion: "berichtigung_neu", plan_id: ws.plan_id, text_inhalt: text, bezug: bezug || null },
      "Hinweis für die SVWS-Berichtigungsliste aufgenommen.",
    );
    if (ok) ber.setze({ text: "", bezug: "" });
  }

  async function handleVertrag(personId: string) {
    const { dienstherr, befristet_bis } = ext.werte;
    const ok = await postAktion(
      { aktion: "externer_vertrag", person_id: personId, dienstherr, befristet_bis: befristet_bis || null },
      "Vertragsdaten aktualisiert.",
    );
    if (ok) setExtEditId(null);
  }

  const gefilterteBerichtigungen = ws.berichtigungen.filter((b) =>
    berFilter === "alle" ? true : b.status === berFilter,
  );

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-slate-900">Sekretariat</h1>
          <p className="mt-1 break-words text-sm text-slate-600">
            Zwei Arbeitslisten: <strong>Nachweise & Fristen</strong> sowie{" "}
            <strong>Im SVWS zu berichtigen</strong>
            {ws.halbjahr ? ` · Planstand ${ws.halbjahr}` : ""}.
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <Knopf onClick={() => window.print()}>Arbeitsliste drucken</Knopf>
        </div>
      </div>

      <Rueckmeldung msg={msg} onSchliessen={schliesseMeldung} />

      {/* Genau 2 Reiter nach UI/UX-Konzept §2 */}
      <Reiter
        className="no-print flex flex-wrap gap-2 border-b border-slate-200 pb-2 text-sm"
        aktiv={tab}
        onWahl={setTab}
        eintraege={[
          [
            "nachweise",
            `1. Nachweise & Fristen (${
              ws.zaehler.nachweise_abgelaufen_oder_fehlt + ws.zaehler.nachweise_bald_ablaufend
            } handlungsbedürftig)`,
          ],
          ["svws", `2. Im SVWS zu berichtigen (${ws.zaehler.berichtigungen_offen} offen)`],
        ]}
      />

      {/* REITER 1: Nachweise & Fristen (+ Externe Vertragsdaten) */}
      {tab === "nachweise" && (
        <div className="space-y-6">
          {/* Handlung „Neuen Nachweis eintragen“ */}
          <form
            onSubmit={handleNeuerNachweis}
            className="no-print rounded-lg border border-slate-200 bg-white p-4 space-y-3 text-xs"
          >
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Neuen Nachweis eintragen</h2>
              <p className="text-slate-600">
                Jeder neue Pflichtnachweis (z. B. Erste Hilfe, Rettungsfähigkeit, Strahlenschutz) wird als eigener
                Datensatz mit Ausstellungs- und Ablaufdatum gespeichert; ältere Nachweise bleiben nachvollziehbar.
              </p>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              <AuswahlFeld
                label="Person"
                leer="Person wählen…"
                optionen={ws.personen_optionen.map((p) => [p.person_id, `${p.kuerzel} – ${p.name}`] as const)}
                required
                {...nw.feld("person_id")}
                className={EINGABE}
              />
              <AuswahlFeld
                label="Art des Nachweises"
                leer="Nachweisart wählen…"
                optionen={ws.qualifikationen_optionen.map((q) => [q.qualifikation_id, q.bezeichnung] as const)}
                required
                {...nw.feld("qualifikation_id")}
                className={EINGABE}
              />
              <Feld label="Bescheinigung oder Kurs">
                <input
                  ref={nachweisFeld}
                  required
                  {...nw.feld("nachweis")}
                  placeholder="z. B. Erste-Hilfe-Kurs, 9 Std."
                  className={EINGABE}
                />
              </Feld>
              <TextFeld
                label="Ausgestellt am"
                type="date"
                required
                max={heute}
                {...nw.feld("erworben_am")}
                className={EINGABE}
              />
              <div className="min-w-0">
                <TextFeld
                  label="Gültig bis"
                  type="date"
                  required={!nw.werte.unbefristet}
                  disabled={nw.werte.unbefristet}
                  min={nw.werte.erworben_am}
                  {...nw.feld("gueltig_bis")}
                  value={nw.werte.unbefristet ? "" : nw.werte.gueltig_bis}
                  className={`${EINGABE} disabled:bg-slate-100`}
                />
                <label className="mt-1.5 flex items-center gap-1.5 text-slate-700">
                  <input
                    type="checkbox"
                    checked={nw.werte.unbefristet}
                    onChange={(e) =>
                      nw.setze({
                        unbefristet: e.target.checked,
                        ...(e.target.checked ? { gueltig_bis: "" } : {}),
                      })
                    }
                  />
                  <span>unbefristet gültig</span>
                </label>
              </div>
            </div>
            <Knopf
              art="dunkel"
              mass="px-3.5 py-1.5 font-semibold"
              zusatz="disabled:opacity-50"
              type="submit"
              disabled={busy}
            >
              Neuen Nachweis eintragen
            </Knopf>
          </form>

          {/* Nachweis-Tabelle */}
          <div className="overflow-x-auto max-w-full rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Person</th>
                  <th className="px-3 py-2">Pflichtnachweis / Qualifikation</th>
                  <th className="px-3 py-2">Aktuelle Bescheinigung</th>
                  <th className="px-3 py-2">Gültig bis</th>
                  <th className="px-3 py-2">Betroffene Aufgaben</th>
                  <th className="no-print px-3 py-2 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ws.nachweise.map((n) => {
                  const [farbe, label] = NACHWEIS_STATUS[n.status] ?? NACHWEIS_GUELTIG;
                  return (
                    <tr key={n.key}>
                      <td className="px-3 py-2">
                        <Marke farbe={farbe}>{label}</Marke>
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-mono font-semibold text-slate-900">{n.kuerzel}</span>{" "}
                        <span className="text-slate-700">{n.name}{n.vorname ? `, ${n.vorname}` : ""}</span>
                      </td>
                      <td className="px-3 py-2 font-medium text-slate-900">{n.qualifikation_bezeichnung}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {n.aktueller_nachweis ?? "–"}
                        {n.historie_anzahl > 1 && (
                          <span className="ml-1.5 rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-600">
                            {n.historie_anzahl} Einträge
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-700">
                        {n.gueltig_bis ? formatiereDatumDe(n.gueltig_bis) : n.aktueller_nachweis ? "unbefristet" : "–"}
                      </td>
                      <td className="px-3 py-2 text-slate-600">
                        {n.betroffene_aufgaben.length > 0 ? n.betroffene_aufgaben.join(", ") : "–"}
                      </td>
                      <td className="no-print px-3 py-2 text-right">
                        <Knopf
                          mass="px-2 py-1 text-[11px] font-medium"
                          onClick={() => {
                            nw.setze({ person_id: n.person_id, qualifikation_id: n.qualifikation_id });
                            nachweisFeld.current?.scrollIntoView({ block: "center" });
                            nachweisFeld.current?.focus();
                          }}
                        >
                          Neuen Nachweis eintragen
                        </Knopf>
                      </td>
                    </tr>
                  );
                })}
                {ws.nachweise.length === 0 && (
                  <LeerZeile spalten={7}>Noch keine zeitlich befristeten Pflichtnachweise hinterlegt.</LeerZeile>
                )}
              </tbody>
            </table>
          </div>

          {/* Optionale Vertragsdaten externer / nichtlehrender Beschäftigter */}
          {ws.externe_vertraege.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2 text-xs">
              <h2 className="text-sm font-semibold text-slate-900">
                Vertragsdaten externer / nichtlehrender Beschäftigter ({ws.externe_vertraege.length})
              </h2>
              <div className="overflow-x-auto max-w-full">
                <table className="min-w-full divide-y divide-slate-200 text-left">
                <thead className="bg-slate-50 font-semibold text-slate-600">
                  <tr>
                    <th className="px-2.5 py-2">Person</th>
                    <th className="px-2.5 py-2">Gruppe</th>
                    <th className="px-2.5 py-2">Träger / Dienstherr</th>
                    <th className="px-2.5 py-2">Befristet bis</th>
                    <th className="no-print px-2.5 py-2 text-right">Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ws.externe_vertraege.map((e) => (
                    <tr key={e.person_id}>
                      <td className="px-2.5 py-2">
                        <span className="font-mono font-semibold">{e.kuerzel}</span> – {e.name}
                        {e.vorname ? `, ${e.vorname}` : ""}
                      </td>
                      <td className="px-2.5 py-2 text-slate-600">{e.personalgruppe}</td>
                      <td className="px-2.5 py-2 text-slate-700">
                        {extEditId === e.person_id ? (
                          <input
                            {...ext.feld("dienstherr")}
                            aria-label="Träger / Dienstherr"
                            className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                          />
                        ) : (
                          e.dienstherr
                        )}
                      </td>
                      <td className="px-2.5 py-2 font-mono">
                        {extEditId === e.person_id ? (
                          <input
                            type="date"
                            {...ext.feld("befristet_bis")}
                            aria-label="Befristet bis"
                            className="rounded border border-slate-300 px-2 py-0.5 text-xs"
                          />
                        ) : (
                          e.befristet_bis ? formatiereDatumDe(e.befristet_bis) : "unbefristet"
                        )}
                      </td>
                      <td className="no-print px-2.5 py-2 text-right">
                        {extEditId === e.person_id ? (
                          <div className="inline-flex gap-1">
                            <Knopf
                              disabled={busy}
                              onClick={() => handleVertrag(e.person_id)}
                              className="rounded bg-slate-900 px-2 py-0.5 text-white"
                            >
                              Speichern
                            </Knopf>
                            <Knopf
                              onClick={() => {
                                if (darfVerwerfen(extOffen)) setExtEditId(null);
                              }}
                              className="rounded border border-slate-300 px-2 py-0.5"
                            >
                              Abbrechen
                            </Knopf>
                          </div>
                        ) : (
                          <Knopf
                            mass="px-2 py-0.5"
                            onClick={() => {
                              if (extEditId && !darfVerwerfen(extOffen)) return;
                              const werte = { dienstherr: e.dienstherr, befristet_bis: e.befristet_bis ?? "" };
                              setExtStart(werte);
                              ext.setze(werte);
                              setExtEditId(e.person_id);
                            }}
                          >
                            Bearbeiten
                          </Knopf>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* REITER 2: Im SVWS zu berichtigen */}
      {tab === "svws" && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <FilterChips
                aktiv={berFilter}
                onWahl={setBerFilter}
                eintraege={[
                  ["offen", `Offen (${ws.zaehler.berichtigungen_offen})`],
                  ["erledigt", `Erledigt (${ws.zaehler.berichtigungen_erledigt})`],
                  ["alle", `Alle (${ws.berichtigungen.length})`],
                ]}
              />
            </div>
            <span className="text-slate-500">
              Punkte aus SVWS-Importen haken sich beim Folgeimport automatisch ab, sobald der Fehler im SVWS behoben ist.
            </span>
          </div>

          <form
            onSubmit={handleNeueBerichtigung}
            className="no-print flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-3 text-xs"
          >
            <TextFeld
              label="Neuen SVWS-Berichtigungshinweis erfassen"
              rahmen="w-full min-w-0 sm:flex-1 sm:min-w-60"
              required
              {...ber.feld("text")}
              placeholder="z. B. Kurs CH-GK1 fehlt Lehrkraft in SchILD / doppeltes Kürzel prüfen"
              className="mt-1 w-full min-w-0 rounded border border-slate-300 px-2.5 py-1.5"
            />
            <TextFeld
              label="Bezug (optional)"
              rahmen="min-w-0"
              {...ber.feld("bezug")}
              placeholder="Kürzel / Klasse"
              className="mt-1 w-32 max-w-full rounded border border-slate-300 px-2.5 py-1.5"
            />
            <Knopf
              type="submit"
              disabled={busy}
              className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white"
            >
              Aufnehmen
            </Knopf>
          </form>

          <div className="overflow-x-auto max-w-full rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold text-slate-600">
                <tr>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Bezug / Quelle</th>
                  <th className="px-3 py-2">Im SVWS zu berichtigen</th>
                  <th className="px-3 py-2">Stand</th>
                  <th className="no-print px-3 py-2 text-right">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {gefilterteBerichtigungen.map((b) => (
                  <tr key={b.berichtigung_id}>
                    <td className="px-3 py-2">
                      <Marke farbe={b.status === "offen" ? "gelb" : "gruen"}>
                        {b.status === "offen" ? "Offen" : "Erledigt"}
                      </Marke>
                    </td>
                    <td className="px-3 py-2 break-words">
                      <div className="font-mono font-semibold text-slate-800">{b.bezug ?? b.code}</div>
                      <div className="text-[11px] text-slate-500">{b.quelle}</div>
                    </td>
                    <td className="px-3 py-2 break-words text-slate-900">
                      <div>{b.text_inhalt}</div>
                      {b.erledigt_von && (
                        <div className="text-[11px] text-slate-500">
                          Erledigt von {b.erledigt_von} (
                          {formatiereDatumDe(b.erledigt_am ? lokalesDatumAusZeitstempelDe(b.erledigt_am) : null)})
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-500">
                      {formatiereDatumDe(lokalesDatumAusZeitstempelDe(b.erstellt_am))}
                    </td>
                    <td className="no-print px-3 py-2 text-right">
                      <Knopf
                        mass="px-2 py-1 text-[11px] font-medium"
                        disabled={busy}
                        onClick={() =>
                          postAktion(
                            {
                              aktion: "berichtigung_status",
                              berichtigung_id: b.berichtigung_id,
                              status: b.status === "offen" ? "erledigt" : "offen",
                            },
                            b.status === "offen"
                              ? "Als im SVWS berichtigt abgehakt."
                              : "Hinweis wieder geöffnet.",
                          )
                        }
                      >
                        {b.status === "offen" ? "✓ Abhaken" : "Wieder öffnen"}
                      </Knopf>
                    </td>
                  </tr>
                ))}
                {gefilterteBerichtigungen.length === 0 && (
                  <LeerZeile spalten={5}>Keine Einträge in dieser Ansicht.</LeerZeile>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
