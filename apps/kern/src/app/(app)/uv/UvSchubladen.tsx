"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type {
  UmbesetzungsVorschauDaten,
  UvKonfliktErweitert,
  UvLehrkraftZeile,
  UvLerngruppeZeile,
  UvWorkspaceDaten,
} from "@fachwerk/fach";
import { Fehlermeldung } from "@/components/ui";
import { sendeJson } from "@/lib/api-client";
import { Schublade, stundenAlsCh, useUvAktion } from "./uv-bausteine";

/** Vorbelegte Entscheidungsfelder: wirksame Zuteilung, sonst der Zeitraum, in dem die Lerngruppe gilt. */
function startwerte(ws: UvWorkspaceDaten, lg: UvLerngruppeZeile) {
  const nurHj2 = lg.gilt_in === "nur 2. HJ" && ws.partner && ws.partner.halbjahr.endsWith("-2");
  const nurHj1 = lg.gilt_in === "nur 1. HJ" && ws.plan.halbjahr.endsWith("-1");
  return {
    personId: lg.wirksam?.person_id ?? "",
    giltAb: lg.wirksam?.gilt_ab ?? (nurHj2 && ws.partner ? ws.partner.gilt_ab : ws.paar_ab),
    giltBis: lg.wirksam?.gilt_bis ?? (nurHj1 ? ws.plan.gilt_bis : ws.paar_bis),
    bemerkung: lg.entscheidung?.bemerkung ?? "",
  };
}

function Ebene({
  titel,
  eintrag,
  hinweis,
  rahmen,
  farbe,
  hinweisFarbe = "text-slate-600",
}: {
  titel: string;
  eintrag: { person_kuerzel: string } | null | undefined;
  hinweis: string | null | undefined;
  rahmen: string;
  farbe: string;
  hinweisFarbe?: string;
}) {
  return (
    <div className={`rounded border ${rahmen} p-2`}>
      <div className={`text-[10px] font-semibold ${farbe}`}>{titel}</div>
      <div className="mt-1 font-mono text-sm font-semibold text-slate-900">
        {eintrag ? eintrag.person_kuerzel : "–"}
      </div>
      {hinweis && <div className={`mt-0.5 text-[10px] ${hinweisFarbe}`}>{hinweis}</div>}
    </div>
  );
}

function VorschauPerson({
  titel,
  person,
  rang,
  onOpenPerson,
}: {
  titel: string;
  person: NonNullable<UmbesetzungsVorschauDaten["abgebende_person"]>;
  rang?: string;
  onOpenPerson: (personId: string) => void;
}) {
  return (
    <div className="rounded border border-slate-200 bg-white p-2">
      <div className="text-[10px] text-slate-500">{titel}</div>
      <button
        type="button"
        onClick={() => onOpenPerson(person.person_id)}
        className="font-mono font-semibold text-slate-900 hover:underline"
      >
        {person.kuerzel} ({person.name})
      </button>
      <div className="mt-0.5 font-mono text-[11px]">
        Saldo: {formatHours(person.saldo_vorher_ch, true)} →{" "}
        <strong>{formatHours(person.saldo_nachher_ch, true)} Std.</strong>
        {rang && (
          <>
            {" "}
            · <span className={rang === "fachfremd" ? "font-semibold text-amber-900" : "text-emerald-800"}>{rang}</span>
          </>
        )}
      </div>
    </div>
  );
}

function Punkteliste({ titel, punkte, farbe }: { titel: string; punkte: UvKonfliktErweitert[]; farbe: string }) {
  if (punkte.length === 0) return null;
  return (
    <div className={`rounded ${farbe} px-2.5 py-1.5`}>
      <strong>
        {titel} ({punkte.length}):
      </strong>
      <ul className="mt-0.5 list-disc pl-4">
        {punkte.slice(0, 4).map((k) => (
          <li key={k.konflikt_key}>{k.text}</li>
        ))}
      </ul>
    </div>
  );
}

export function LerngruppenSchublade({
  ws,
  lg,
  varianteId,
  kannSchreiben,
  rueckwegPerson,
  onBackToPerson,
  onOpenPerson,
  onClose,
  onMutateDone,
}: {
  ws: UvWorkspaceDaten;
  lg: UvLerngruppeZeile;
  varianteId: string | null;
  kannSchreiben: boolean;
  rueckwegPerson: UvLehrkraftZeile | null;
  onBackToPerson: () => void;
  onOpenPerson: (personId: string) => void;
  onClose: () => void;
  onMutateDone: (msg: string) => void;
}) {
  const [wahl, setWahl] = useState(() => startwerte(ws, lg));
  const { personId: selectedPersonId, giltAb, giltBis, bemerkung } = wahl;
  const [zeigeAlle, setZeigeAlle] = useState(false);
  const [suchFilter, setSuchFilter] = useState("");
  const [vorschau, setVorschau] = useState<UmbesetzungsVorschauDaten | null>(null);
  const [vorschauLaedt, setVorschauLaedt] = useState(false);

  // Doppelbesetzung & 1:1-Tausch
  const [doppelPersonId, setDoppelPersonId] = useState("");
  const [doppelStd, setDoppelStd] = useState((lg.wochenstunden_ch / 100).toFixed(1));
  const [tauschOffen, setTauschOffen] = useState(false);
  const [tauschPartnerId, setTauschPartnerId] = useState("");
  const [tauschSuche, setTauschSuche] = useState("");

  const { busy, err, setErr, sendeUv } = useUvAktion(ws.plan.plan_id, onMutateDone);

  useEffect(() => {
    setWahl(startwerte(ws, lg));
    setTauschOffen(false);
    setTauschPartnerId("");
    setErr(null);
  }, [ws, lg, setErr]);

  // Zwei-Seiten-Live-Wirkung vom Server abrufen, sobald Kandidat oder Zeitraum sich ändert
  useEffect(() => {
    if (!selectedPersonId) {
      setVorschau(null);
      return;
    }
    const ctrl = new AbortController();
    setVorschauLaedt(true);
    void sendeJson<{ vorschau?: UmbesetzungsVorschauDaten | null }>(
      "/api/uv",
      {
        aktion: "umbesetzung_vorschau",
        plan_id: ws.plan.plan_id,
        variante_id: varianteId,
        lerngruppe_id: lg.lerngruppe_id,
        neue_person_id: selectedPersonId,
        gilt_ab: giltAb,
        gilt_bis: giltBis,
      },
      { signal: ctrl.signal },
    ).then((r) => {
      if (r.ok) setVorschau(r.data.vorschau ?? null);
      setVorschauLaedt(false);
    });
    return () => ctrl.abort();
  }, [ws.plan.plan_id, varianteId, lg.lerngruppe_id, selectedPersonId, giltAb, giltBis]);

  // Neutrale Liste qualifizierter Lehrkräfte in FESTER alphabetischer Ordnung nach Kürzel (kein Ranking!)
  const kandidaten = useMemo(() => {
    const q = suchFilter.trim().toLowerCase();
    const klName = (lg.klassen_kuerzel || (lg.ist_klassenverband ? lg.bezeichnung : "")).trim();
    return ws.lehrkraefte
      .filter((lk) => {
        if (q) {
          const hit = `${lk.kuerzel} ${lk.name} ${lk.vorname}`.toLowerCase().includes(q);
          if (!hit) return false;
        }
        if (zeigeAlle) return true;
        const qual = lk.qualifikationen_je_fach[lg.fach_id];
        if (!qual) return false;
        return lg.stufe === "Sek II" ? Boolean(qual.sek2) : Boolean(qual.sek1 || qual.sek2);
      })
      .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"))
      .map((lk) => {
        const qual = lk.qualifikationen_je_fach[lg.fach_id];
        const rang = lg.stufe === "Sek II" ? qual?.sek2 ?? null : qual?.sek1 ?? qual?.sek2 ?? null;
        const fachStd = lk.einsatz_je_fach.find((f) => f.fach_id === lg.fach_id)?.stunden_ch ?? 0;
        const unterrichtetKlasse = Boolean(klName && lk.unterrichtete_klassen.includes(klName));
        return { lk, rang, fachStd, unterrichtetKlasse };
      });
  }, [ws.lehrkraefte, lg, zeigeAlle, suchFilter]);

  const tauschKandidaten = useMemo(() => {
    const q = tauschSuche.trim().toLowerCase();
    return ws.lerngruppen
      .filter(
        (x) =>
          x.lerngruppe_id !== lg.lerngruppe_id &&
          x.wirksam &&
          x.wirksam.person_id !== lg.wirksam?.person_id &&
          !x.fach_gesperrt,
      )
      .filter((x) =>
        q
          ? `${x.fach_kuerzel} ${x.bezeichnung} ${x.jahrgang} ${x.wirksam?.person_kuerzel ?? ""}`
              .toLowerCase()
              .includes(q)
          : true,
      )
      .slice(0, 60);
  }, [ws.lerngruppen, lg, tauschSuche]);

  const startJahr = ws.schuljahr.slice(0, 4);
  const novDatum = `${startJahr}-11-01`;
  const febDatum = `${Number(startJahr) + 1}-02-01`;
  const darfBearbeiten = kannSchreiben && !lg.fach_gesperrt && !ws.ist_variante;

  /** Alle Entscheidungen der Schublade beziehen sich auf die geöffnete Lerngruppe. */
  const entscheide = (
    unteraktion: string,
    felder: Record<string, unknown>,
    opts: { fehler?: string; erfolg: string },
  ) => sendeUv("entscheidung_speichern", { lerngruppe_id: lg.lerngruppe_id, unteraktion, ...felder }, opts);

  async function handleSaveEntscheidung() {
    if (!selectedPersonId) return;
    await entscheide(
      "setzen",
      { person_id: selectedPersonId, gilt_ab: giltAb, gilt_bis: giltBis, bemerkung: bemerkung.trim() || null },
      {
        fehler: "Entscheidung konnte nicht gespeichert werden.",
        erfolg: `Entscheidung für ${lg.bezeichnung} (${lg.fach_kuerzel}) gespeichert.`,
      },
    );
  }

  async function handleAddDoppelbesetzung() {
    if (!doppelPersonId) return;
    const ch = stundenAlsCh(doppelStd);
    if (!Number.isFinite(ch) || ch <= 0) {
      setErr("Ungültige Stundenzahl für Doppelbesetzung.");
      return;
    }
    const ok = await entscheide(
      "doppelbesetzung_setzen",
      { person_id: doppelPersonId, gilt_ab: giltAb, gilt_bis: giltBis, deputat_stunden_ch: ch },
      {
        fehler: "Doppelbesetzung fehlgeschlagen.",
        erfolg: `Doppelbesetzung für ${lg.bezeichnung} eingetragen.`,
      },
    );
    if (ok) setDoppelPersonId("");
  }

  async function handleTausch() {
    if (!tauschPartnerId) return;
    const ok = await sendeUv(
      "tausch_1zu1",
      { lerngruppe_a_id: lg.lerngruppe_id, lerngruppe_b_id: tauschPartnerId },
      {
        fehler: "1:1-Tausch fehlgeschlagen.",
        erfolg: "1:1-Tausch atomar durchgeführt (mit Strg+Z rückgängig machbar).",
      },
    );
    if (ok) setTauschOffen(false);
  }

  return (
    <Schublade
      label={`Lerngruppe ${lg.bezeichnung}`}
      breite="max-w-xl"
      abstand="space-y-5"
      onClose={onClose}
      kopf={
        <>
          {rueckwegPerson && (
            <button
              type="button"
              onClick={onBackToPerson}
              className="mb-1 text-xs font-medium text-blue-700 hover:underline"
            >
              ← Zurück zu {rueckwegPerson.kuerzel} ({rueckwegPerson.name})
            </button>
          )}
          <h2 className="text-base font-semibold text-slate-900">
            {lg.fach_bezeichnung} · {lg.bezeichnung}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Jg. {lg.jahrgang} · {lg.kursart} · <strong>{formatHours(lg.wochenstunden_ch)} Std.</strong> · {lg.gilt_in}
            {lg.schuelerzahl !== null ? ` · ${lg.schuelerzahl} SuS` : ""}
            {lg.schiene ? ` · Schiene ${lg.schiene}` : ""}
            {lg.vorgaenger_kuerzel ? ` · Vorjahr: ${lg.vorgaenger_kuerzel}` : ""}
          </p>
        </>
      }
    >
      {lg.fach_gesperrt && (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-950">
          🔒 Dieses Fach ist in Schritt 6 als „entschieden“ gesperrt. Zum Ändern das Fach dort wieder öffnen.
        </div>
      )}
      {ws.ist_variante && (
        <div className="rounded border border-purple-200 bg-purple-50 px-3 py-2 text-purple-950">
          Aktive Arbeitsvariante „{ws.variante_bezeichnung}“ (Lese-/Vorschau-Ansicht). Änderungen in einer
          Variante erfolgen über die Varianten-Ansicht.
        </div>
      )}

      <Fehlermeldung
        text={err}
        className="rounded border border-red-300 bg-red-50 px-3 py-2 text-red-900"
      />

      {/* Die 3 Ebenen untereinander (Vorbelegung · Vorschlag · Entscheidung) */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Ebenen-Überlagerung (Entscheidung &gt; Vorbelegung &gt; Vorschlag)
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Ebene
            titel="1. 📌 Vorbelegung"
            eintrag={lg.vorbelegung}
            hinweis={lg.vorbelegung?.bemerkung}
            rahmen="border-amber-200 bg-white"
            farbe="text-amber-900"
            hinweisFarbe="text-slate-500"
          />
          <Ebene
            titel="2. Fachschaft"
            eintrag={lg.vorschlag}
            hinweis={lg.vorschlag?.bemerkung && `„${lg.vorschlag.bemerkung}“`}
            rahmen="border-blue-200 bg-white"
            farbe="text-blue-900"
          />
          <Ebene
            titel="3. SL-Entscheidung"
            eintrag={lg.entscheidung}
            hinweis={lg.entscheidung && `${lg.entscheidung.gilt_ab}–${lg.entscheidung.gilt_bis}`}
            rahmen="border-emerald-300 bg-emerald-50/40"
            farbe="text-emerald-900"
          />
        </div>
        {lg.hat_zeitwechsel && (
          <div className="rounded bg-blue-50 px-2.5 py-1.5 text-[11px] text-blue-950">
            <strong>Zeitscheiben im Planjahr:</strong>{" "}
            {lg.zeitscheiben
              .map((z) => `${z.person_kuerzel} (${z.gilt_ab}–${z.gilt_bis})`)
              .join(" → ")}
          </div>
        )}
      </div>

      {/* Zwei-Seiten-Live-Wirkung */}
      <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">
            Zwei-Seiten-Live-Wirkung
          </span>
          {vorschauLaedt && <span className="text-[10px] text-blue-700">berechnet…</span>}
        </div>
        {!vorschau ? (
          <p className="text-slate-600">Wählen Sie unten eine Lehrkraft für die Live-Vorschau.</p>
        ) : (
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              {vorschau.abgebende_person && (
                <VorschauPerson
                  titel="Abgebende Person"
                  person={vorschau.abgebende_person}
                  onOpenPerson={onOpenPerson}
                />
              )}
              {vorschau.aufnehmende_person && (
                <VorschauPerson
                  titel="Aufnehmende Person"
                  person={vorschau.aufnehmende_person}
                  rang={vorschau.aufnehmende_person.rang}
                  onOpenPerson={onOpenPerson}
                />
              )}
            </div>

            <Punkteliste
              titel="Gelöste Punkte"
              punkte={vorschau.geloeste_konflikte}
              farbe="bg-emerald-50 text-emerald-950"
            />
            <Punkteliste
              titel="Neue Punkte"
              punkte={vorschau.neue_konflikte}
              farbe="bg-amber-50 text-amber-950"
            />
          </div>
        )}
      </div>

      {/* Neutrale Liste qualifizierter Lehrkräfte (feste alphabetische Ordnung nach Kürzel!) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-slate-900">
            Lehrkräfte (alphabetisch nach Kürzel, keine Rangfolge)
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
            <input
              type="checkbox"
              checked={zeigeAlle}
              onChange={(e) => setZeigeAlle(e.target.checked)}
            />
            <span>Alle Lehrkräfte zeigen</span>
          </label>
        </div>
        <input
          type="search"
          value={suchFilter}
          onChange={(e) => setSuchFilter(e.target.value)}
          placeholder="Nach Kürzel oder Name filtern…"
          className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <div className="max-h-48 overflow-y-auto rounded border border-slate-200 divide-y divide-slate-100">
          {kandidaten.map(({ lk, rang, fachStd, unterrichtetKlasse }) => {
            const selected = selectedPersonId === lk.person_id;
            return (
              <button
                key={lk.person_id}
                type="button"
                onClick={() => setWahl({ ...wahl, personId: lk.person_id })}
                className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-slate-50 ${
                  selected ? "bg-blue-50 font-medium" : ""
                }`}
              >
                <div>
                  <span className="font-mono font-semibold text-slate-900">{lk.kuerzel}</span>{" "}
                  <span className="text-slate-700">{lk.name}</span>
                  {lk.ist_platzhalter && (
                    <span className="ml-1 rounded bg-purple-100 px-1 text-[10px] text-purple-900">N.N.</span>
                  )}
                  {unterrichtetKlasse && (
                    <span className="ml-1 rounded bg-emerald-100 px-1 text-[10px] text-emerald-900">
                      unterrichtet Klasse schon
                    </span>
                  )}
                  {lk.ruecksprache_hinweis && (
                    <span className="ml-1 rounded bg-slate-200 px-1 text-[10px] text-slate-700">
                      Rücksprache
                    </span>
                  )}
                  <div className="text-[10px] text-slate-500">
                    {rang ?? "fachfremd"} · im Fach {formatHours(fachStd)} Std.
                  </div>
                </div>
                <div className="text-right font-mono">
                  <span
                    className={
                      lk.saldo_aktiv_ch < -ws.saldo_toleranz_ch
                        ? "font-semibold text-blue-800"
                        : lk.saldo_aktiv_ch > ws.saldo_toleranz_ch
                          ? "font-semibold text-red-800"
                          : "text-slate-700"
                    }
                  >
                    {formatHours(lk.saldo_aktiv_ch, true)} Std.
                  </span>
                </div>
              </button>
            );
          })}
          {kandidaten.length === 0 && (
            <div className="px-3 py-4 text-center text-slate-500">
              Keine passenden Lehrkräfte. Aktivieren Sie „Alle Lehrkräfte zeigen“.
            </div>
          )}
        </div>
      </div>

      {/* Zeitraum („ab Datum“ für unterjährigen Wechsel) & Kurzbegründung */}
      {darfBearbeiten && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <span className="font-semibold text-slate-700">Zeitraum / Wechsel „ab Datum“:</span>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["Ganzjahr", ws.paar_ab],
                  ["Ab 1. Feb.", febDatum],
                  ["Ab 1. Nov.", novDatum],
                ] as const
              ).map(([text, ab]) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => setWahl({ ...wahl, giltAb: ab, giltBis: ws.paar_bis })}
                  className="rounded border border-slate-300 px-1.5 py-0.5 text-[11px] hover:bg-slate-50"
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["Gilt ab", "giltAb"],
                ["Gilt bis", "giltBis"],
              ] as const
            ).map(([text, feld]) => (
              <label key={feld} className="block">
                <span className="text-[11px] text-slate-500">{text}</span>
                <input
                  type="date"
                  value={wahl[feld]}
                  onChange={(e) => setWahl({ ...wahl, [feld]: e.target.value })}
                  className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-mono text-xs"
                />
              </label>
            ))}
          </div>

          <label className="block">
            <span className="text-[11px] text-slate-500">
              Freiwillige Kurzbegründung (erscheint im Fachschafts-Rückmeldeblatt)
            </span>
            <input
              type="text"
              value={bemerkung}
              onChange={(e) => setWahl({ ...wahl, bemerkung: e.target.value })}
              placeholder="z. B. Deputatsausgleich Chemie/Mathematik"
              className="mt-0.5 w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
            />
          </label>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={busy || !selectedPersonId}
              onClick={handleSaveEntscheidung}
              className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
            >
              Entscheidung speichern
            </button>
            {lg.entscheidung && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  entscheide("zurueck_auf_vorschlag", {}, {
                    fehler: "Zurücksetzen fehlgeschlagen.",
                    erfolg: `${lg.bezeichnung} auf Vorbelegung/Vorschlag zurückgesetzt.`,
                  })
                }
                className="rounded border border-slate-300 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Zurück auf Vorschlag
              </button>
            )}
            {lg.wirksam && (
              <button
                type="button"
                onClick={() => setTauschOffen((v) => !v)}
                className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1.5 font-medium text-blue-950 hover:bg-blue-100"
              >
                1:1-Tausch…
              </button>
            )}
          </div>
        </div>
      )}

      {/* 1:1-Tauschdialog */}
      {darfBearbeiten && tauschOffen && (
        <div className="rounded-lg border border-blue-300 bg-blue-50/50 p-3 space-y-2">
          <div className="font-semibold text-blue-950">
            1:1-Tausch mit anderer Lerngruppe (aktuell hier: {lg.wirksam?.person_kuerzel})
          </div>
          <input
            type="search"
            value={tauschSuche}
            onChange={(e) => setTauschSuche(e.target.value)}
            placeholder="Partner-Lerngruppe oder Kürzel suchen…"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
          />
          <select
            value={tauschPartnerId}
            onChange={(e) => setTauschPartnerId(e.target.value)}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
          >
            <option value="">— Tausch-Lerngruppe wählen —</option>
            {tauschKandidaten.map((t) => (
              <option key={t.lerngruppe_id} value={t.lerngruppe_id}>
                {t.fach_kuerzel} {t.bezeichnung} (Jg. {t.jahrgang}, {formatHours(t.wochenstunden_ch)} Std.) – aktuell{" "}
                {t.wirksam?.person_kuerzel}
              </option>
            ))}
          </select>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy || !tauschPartnerId}
              onClick={handleTausch}
              className="rounded bg-blue-800 px-3 py-1 font-semibold text-white hover:bg-blue-900 disabled:opacity-40"
            >
              Atomar tauschen
            </button>
            <button
              type="button"
              onClick={() => setTauschOffen(false)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700"
            >
              Abbrechen
            </button>
          </div>
        </div>
      )}

      {/* Doppelbesetzung / Teilung */}
      <div className="rounded-lg border border-slate-200 p-3 space-y-2">
        <div className="font-semibold text-slate-800">
          Doppelbesetzung / Zusatzkraft ({lg.doppelbesetzungen.length})
        </div>
        {lg.doppelbesetzungen.length > 0 && (
          <ul className="divide-y divide-slate-100">
            {lg.doppelbesetzungen.map((d) => (
              <li key={`${d.person_id}-${d.gilt_ab}`} className="flex items-center justify-between py-1">
                <span>
                  <strong className="font-mono">{d.person_kuerzel}</strong> ({d.person_name}) –{" "}
                  {formatHours(d.deputat_stunden_ch)} Std.
                </span>
                {darfBearbeiten && (
                  <button
                    type="button"
                    onClick={() =>
                      entscheide("doppelbesetzung_entfernen", { person_id: d.person_id }, {
                        erfolg: "Doppelbesetzung entfernt.",
                      })
                    }
                    className="text-red-700 hover:underline"
                  >
                    Entfernen
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {darfBearbeiten && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <select
              value={doppelPersonId}
              onChange={(e) => setDoppelPersonId(e.target.value)}
              className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="">+ Zusatzkraft wählen…</option>
              {ws.lehrkraefte.map((lk) => (
                <option key={lk.person_id} value={lk.person_id}>
                  {lk.kuerzel} – {lk.name} ({formatHours(lk.saldo_aktiv_ch, true)} Std.)
                </option>
              ))}
            </select>
            <input
              type="text"
              value={doppelStd}
              onChange={(e) => setDoppelStd(e.target.value)}
              aria-label="Deputatsstunden Doppelbesetzung"
              className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
            />
            <button
              type="button"
              disabled={busy || !doppelPersonId}
              onClick={handleAddDoppelbesetzung}
              className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40"
            >
              Hinzufügen
            </button>
          </div>
        )}
      </div>
    </Schublade>
  );
}

export function UvPersonenSchublade({
  ws,
  person,
  varianteId,
  onOpenLerngruppe,
  onClose,
}: {
  ws: UvWorkspaceDaten;
  person: UvLehrkraftZeile;
  varianteId: string | null;
  onOpenLerngruppe: (lgId: string) => void;
  onClose: () => void;
}) {
  const eigeneLgs = useMemo(
    () =>
      ws.lerngruppen.filter(
        (l) =>
          l.wirksam?.person_id === person.person_id ||
          l.doppelbesetzungen.some((d) => d.person_id === person.person_id),
      ),
    [ws.lerngruppen, person.person_id],
  );

  const pbQs = new URLSearchParams({ plan: ws.plan.plan_id });
  if (varianteId) pbQs.set("variante", varianteId);

  return (
    <Schublade
      label={`Lehrkraft ${person.kuerzel}`}
      breite="max-w-lg"
      abstand="space-y-4"
      onClose={onClose}
      kopf={
        <>
          <h2 className="text-base font-semibold text-slate-900">
            <span className="font-mono">{person.kuerzel}</span> · {person.name}
            {person.vorname ? `, ${person.vorname}` : ""}
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            {person.status ?? "Lehrkraft"}
            {person.teilzeit ? " · Teilzeit" : ""}
            {person.andere_schule_ch > 0 ? ` · andere Schule ${formatHours(person.andere_schule_ch)} Std.` : ""}
            {person.ruecksprache_hinweis ? " · Rücksprache vermerkt" : ""}
          </p>
        </>
      }
      aktionen={
        <Link
          href={`/kollegium/${encodeURIComponent(person.person_id)}?${pbQs.toString()}`}
          className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Personenblatt
        </Link>
      }
    >
      {/* Sichtbare Kopfrechnung in einer Zeile */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Unterrichtssoll (Kopfrechnung)
        </div>
        <div className="mt-1 font-mono text-xs text-slate-800">
          {formatHours(person.umfang_ch)} − {formatHours(person.ermaessigung_ch)} Erm. −{" "}
          {formatHours(person.abwesenheit_ch)} Abw. − {formatHours(person.andere_schule_ch)} ext. +{" "}
          {formatHours(person.mehrleistung_ch)} Mehrl. − {formatHours(person.anrechnung_ch)} Anr. ={" "}
          <strong className="text-slate-950">{formatHours(person.soll_ch)} Std.</strong>
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px]">
          <div className="rounded bg-white p-1.5 border border-slate-200">
            1. HJ: {formatHours(person.ist_hj1_ch)} ({formatHours(person.saldo_hj1_ch, true)})
          </div>
          <div className="rounded bg-white p-1.5 border border-slate-200">
            2. HJ: {formatHours(person.ist_hj2_ch)} ({formatHours(person.saldo_hj2_ch, true)})
          </div>
          <div className="rounded bg-white p-1.5 border border-slate-200">
            Ø Jahr: <strong>{formatHours(person.saldo_jahresdurchschnitt_ch, true)}</strong>
          </div>
        </div>
      </div>

      {/* Stundenplan-Eckdaten */}
      <div className="flex flex-wrap gap-1.5 text-[11px]">
        <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
          Korrekturgruppen: <strong>{person.korrekturgruppen}</strong> (Sek II: {person.oberstufen_kurse})
        </span>
        {person.teilzeit && (
          <span className="rounded bg-blue-100 px-2 py-0.5 text-blue-900">Teilzeit</span>
        )}
        {person.ruecksprache_hinweis && (
          <span className="rounded bg-slate-200 px-2 py-0.5 font-medium text-slate-800">
            Rücksprache (neutraler Hinweis)
          </span>
        )}
        {person.abgang_voraussichtlich && (
          <span className="rounded bg-red-100 px-2 py-0.5 text-red-900">
            Abgang: {person.abgang_voraussichtlich}
          </span>
        )}
      </div>

      {/* Alle Lerngruppen über alle Fächer (Klick öffnet Lerngruppen-Schublade mit Rückweg!) */}
      <div>
        <h3 className="font-semibold text-slate-900 mb-2">
          Zugeordnete Lerngruppen im Planjahr ({eigeneLgs.length})
        </h3>
        {eigeneLgs.length === 0 ? (
          <p className="text-slate-500">Aktuell keine Lerngruppen zugeordnet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded border border-slate-200">
            {eigeneLgs.map((l) => {
              const istDoppel = l.wirksam?.person_id !== person.person_id;
              return (
                <li key={l.lerngruppe_id}>
                  <button
                    type="button"
                    onClick={() => onOpenLerngruppe(l.lerngruppe_id)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-50"
                  >
                    <div>
                      <span className="font-mono font-semibold text-slate-800">{l.fach_kuerzel}</span>{" "}
                      <span className="font-medium text-slate-900">{l.bezeichnung}</span>
                      <span className="ml-1.5 text-slate-500">
                        (Jg. {l.jahrgang}, {l.gilt_in}
                        {istDoppel ? ", Doppelbesetzung" : ""})
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatHours(l.wochenstunden_ch)} Std. →
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Schublade>
  );
}
