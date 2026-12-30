"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { formatHours } from "@fachwerk/schema/client";
import type {
  UmbesetzungsVorschauDaten,
  UvKonfliktErweitert,
  UvLehrkraftZeile,
  UvLerngruppeZeile,
  UvWorkspaceDaten,
} from "@fachwerk/fach";
import { ersetzeIsoDatenDe, formatiereDatumDe, formatiereZeitraumDe, mitKomma } from "@/lib/anzeige";
import { sendeJson } from "@/lib/api-client";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";
import { Auswahl, Knopf, Marke, Schublade, stundenAlsCh, useUv, useUvAktion } from "./uv-bausteine";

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

function VorschauPerson({
  titel,
  person,
  rang,
  onOeffnePerson,
}: {
  titel: string;
  person: NonNullable<UmbesetzungsVorschauDaten["abgebende_person"]>;
  rang?: string;
  onOeffnePerson: (personId: string) => void;
}) {
  return (
    <div className="rounded border border-slate-200 bg-white p-2">
      <div className="text-[10px] text-slate-500">{titel}</div>
      <Knopf
        onClick={() => onOeffnePerson(person.person_id)}
        className="font-mono font-semibold text-slate-900 hover:underline"
      >
        {person.kuerzel} ({person.name})
      </Knopf>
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

const tauschText = (t: UvLerngruppeZeile) =>
  `${t.fach_kuerzel} ${t.bezeichnung} (Jg. ${t.jahrgang}, ${formatHours(t.wochenstunden_ch)} Std.) – aktuell ` +
  t.wirksam?.person_kuerzel;

function Punkteliste({ titel, punkte, farbe }: { titel: string; punkte: UvKonfliktErweitert[]; farbe: string }) {
  if (punkte.length === 0) return null;
  return (
    <div className={`rounded ${farbe} px-2.5 py-1.5`}>
      <strong>
        {titel} ({punkte.length}):
      </strong>
      <ul className="mt-0.5 list-disc pl-4">
        {punkte.slice(0, 4).map((k) => (
          <li key={k.konflikt_key}>{ersetzeIsoDatenDe(mitKomma(k.text))}</li>
        ))}
      </ul>
    </div>
  );
}

export function LerngruppenSchublade({
  lg,
  rueckwegPerson,
  onClose,
}: {
  lg: UvLerngruppeZeile;
  rueckwegPerson: UvLehrkraftZeile | null;
  onClose: () => void;
}) {
  const { ws, varianteId, kannSchreiben, oeffnePerson, setzeEntwuerfe, setzeSchubladeUngespeichert } = useUv();
  const [wahl, setWahl] = useState(() => startwerte(ws, lg));
  const [basis, setBasis] = useState(() => startwerte(ws, lg));
  const { personId: selectedPersonId, giltAb, giltBis, bemerkung } = wahl;
  const [zeigeAlle, setZeigeAlle] = useState(false);
  const [suchFilter, setSuchFilter] = useState("");
  const [vorschau, setVorschau] = useState<UmbesetzungsVorschauDaten | null>(null);
  const [vorschauLaedt, setVorschauLaedt] = useState(false);
  const [vorschauFehler, setVorschauFehler] = useState<string | null>(null);

  // Doppelbesetzung & 1:1-Tausch
  const [doppelPersonId, setDoppelPersonId] = useState("");
  const [doppelStd, setDoppelStd] = useState(formatHours(lg.wochenstunden_ch));
  const [tauschOffen, setTauschOffen] = useState(false);
  const [tauschPartnerId, setTauschPartnerId] = useState("");
  const [tauschSuche, setTauschSuche] = useState("");
  const tauschRef = useRef<HTMLDivElement>(null);
  const tauschSucheRef = useRef<HTMLInputElement>(null);
  const tauschKnopfRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!tauschOffen) return;
    tauschRef.current?.scrollIntoView({ block: "nearest" });
    tauschSucheRef.current?.focus({ preventScroll: true });
  }, [tauschOffen]);

  const { busy, meldeFehler, sendeUv } = useUvAktion();

  // Nach dem Speichern oder Rückgängigmachen gelten die neuen Werte; andere Aktualisierungen lassen die Eingaben stehen
  const start = JSON.stringify(startwerte(ws, lg));
  const geaendert = JSON.stringify(wahl) !== JSON.stringify(basis);
  const begruendungOffen = bemerkung !== basis.bemerkung;
  useUngespeichert(begruendungOffen);
  useEffect(() => {
    setzeSchubladeUngespeichert(begruendungOffen);
    return () => setzeSchubladeUngespeichert(false);
  }, [begruendungOffen, setzeSchubladeUngespeichert]);

  useEffect(() => {
    const anfang = JSON.parse(start) as typeof wahl;
    setWahl(anfang);
    setBasis(anfang);
    setTauschOffen(false);
    setTauschPartnerId("");
  }, [start]);

  // Folgen für beide Lehrkräfte vom Server abrufen, sobald Kandidat oder Zeitraum sich ändert
  useEffect(() => {
    setVorschauFehler(null);
    if (!selectedPersonId) {
      setVorschau(null);
      setVorschauLaedt(false);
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
      if (ctrl.signal.aborted) return;
      setVorschau(r.ok ? (r.data.vorschau ?? null) : null);
      setVorschauFehler(r.ok ? null : r.error);
      setVorschauLaedt(false);
    });
    return () => ctrl.abort();
  }, [ws, varianteId, lg.lerngruppe_id, selectedPersonId, giltAb, giltBis]);

  // Neutrale Liste qualifizierter Lehrkräfte in FESTER alphabetischer Ordnung nach Kürzel (kein Ranking!)
  const kandidaten = useMemo(() => {
    const q = suchFilter.trim().toLowerCase();
    const klName = (lg.klassen_kuerzel || (lg.ist_klassenverband ? lg.bezeichnung : "")).trim();
    return ws.lehrkraefte
      .filter((lk) => {
        if (!`${lk.kuerzel} ${lk.name} ${lk.vorname}`.toLowerCase().includes(q)) return false;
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
          !x.fach_gesperrt &&
          `${x.fach_kuerzel} ${x.bezeichnung} ${x.jahrgang} ${x.wirksam.person_kuerzel}`.toLowerCase().includes(q),
      )
      .slice(0, 60);
  }, [ws.lerngruppen, lg, tauschSuche]);

  const startJahr = ws.schuljahr.slice(0, 4);
  const novDatum = `${startJahr}-11-01`;
  const febDatum = `${Number(startJahr) + 1}-02-01`;
  const darfBearbeiten = kannSchreiben && !lg.fach_gesperrt;
  const gewaehlt = ws.lehrkraefte.find((lk) => lk.person_id === selectedPersonId);

  /** Alle Entscheidungen der Schublade beziehen sich auf die geöffnete Lerngruppe. */
  const entscheide = (
    unteraktion: string,
    felder: Record<string, unknown>,
    opts: { fehler: string; erfolg: string },
  ) =>
    sendeUv(
      "entscheidung_speichern",
      { lerngruppe_id: lg.lerngruppe_id, unteraktion, ...felder },
      { ...opts, umkehrbar: true },
    );

  async function handleSaveEntscheidung() {
    if (!selectedPersonId) return;
    const gespeichert = {
      personId: selectedPersonId,
      giltAb,
      giltBis,
      bemerkung: bemerkung.trim(),
    };
    const ok = await entscheide(
      "setzen",
      {
        person_id: gespeichert.personId,
        gilt_ab: gespeichert.giltAb,
        gilt_bis: gespeichert.giltBis,
        bemerkung: gespeichert.bemerkung || null,
      },
      {
        fehler: "Entscheidung konnte nicht gespeichert werden.",
        erfolg: `Entscheidung für ${lg.bezeichnung} (${lg.fach_kuerzel}) gespeichert.`,
      },
    );
    if (ok) {
      setWahl(gespeichert);
      setBasis(gespeichert);
      setzeEntwuerfe("kuerzel", { [lg.lerngruppe_id]: null });
    }
  }

  async function handleZurueckAufVorschlag() {
    const ok = await entscheide(
      "zurueck_auf_vorschlag",
      {},
      {
        fehler: "Zurücksetzen fehlgeschlagen.",
        erfolg: `${lg.bezeichnung} auf Vorbelegung/Vorschlag zurückgesetzt.`,
      },
    );
    if (ok) {
      const anfang = JSON.parse(start) as typeof wahl;
      setWahl(anfang);
      setBasis(anfang);
      setzeEntwuerfe("kuerzel", { [lg.lerngruppe_id]: null });
    }
  }

  async function handleAddDoppelbesetzung() {
    if (!doppelPersonId) return;
    const ch = stundenAlsCh(doppelStd);
    if (!Number.isFinite(ch) || ch <= 0) {
      meldeFehler("Ungültige Stundenzahl für Doppelbesetzung.");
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
    const partnerLgId = tauschPartnerId;
    const ok = await sendeUv(
      "tausch_1zu1",
      { lerngruppe_a_id: lg.lerngruppe_id, lerngruppe_b_id: partnerLgId },
      {
        fehler: "1:1-Tausch fehlgeschlagen.",
        erfolg: "1:1-Tausch durchgeführt.",
        umkehrbar: true,
      },
    );
    if (ok) {
      setzeEntwuerfe("kuerzel", { [lg.lerngruppe_id]: null, [partnerLgId]: null });
      setTauschOffen(false);
    }
  }

  function wechsleZuPerson(personId: string) {
    if (!darfVerwerfen(begruendungOffen)) return;
    oeffnePerson(personId);
  }

  return (
    <Schublade
      label={`Lerngruppe ${lg.bezeichnung}`}
      breite="max-w-xl"
      abstand="space-y-5"
      onClose={() => {
        if (darfVerwerfen(begruendungOffen)) onClose();
      }}
      fuss={
        darfBearbeiten && (
          <div className="space-y-2">
            <p aria-live="polite" className={geaendert ? "font-medium text-amber-900" : "text-slate-500"}>
              {geaendert
                ? `Noch nicht gespeichert: ${gewaehlt?.kuerzel ?? "–"}, ${formatiereZeitraumDe(giltAb, giltBis)}`
                : `Gespeicherter Stand: ${lg.wirksam?.person_kuerzel ?? "unbesetzt"}`}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Knopf
                disabled={busy || !selectedPersonId}
                onClick={handleSaveEntscheidung}
                className="rounded bg-slate-900 px-3.5 py-1.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                Entscheidung speichern
              </Knopf>
              {lg.entscheidung && (
                <Knopf
                  disabled={busy}
                  onClick={handleZurueckAufVorschlag}
                  className="rounded border border-slate-300 px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Zurück auf Vorschlag
                </Knopf>
              )}
              {lg.wirksam && (
                <Knopf
                  ref={tauschKnopfRef}
                  aria-expanded={tauschOffen}
                  aria-controls={tauschOffen ? "uv-tausch-bereich" : undefined}
                  onClick={() => setTauschOffen((v) => !v)}
                  className="rounded border border-blue-300 bg-blue-50 px-2.5 py-1.5 font-medium text-blue-950 hover:bg-blue-100"
                >
                  1:1-Tausch…
                </Knopf>
              )}
            </div>
          </div>
        )
      }
      kopf={
        <>
          {rueckwegPerson && (
            <Knopf
              onClick={() => wechsleZuPerson(rueckwegPerson.person_id)}
              className="mb-1 text-xs font-medium text-blue-700 hover:underline"
            >
              ← Zurück zu {rueckwegPerson.kuerzel} ({rueckwegPerson.name})
            </Knopf>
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

      {/* Die 3 Ebenen untereinander (Vorbelegung · Vorschlag · Entscheidung) */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Was gilt: Entscheidung vor Vorbelegung vor Vorschlag
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[
            {
              titel: "1. 📌 Vorbelegung",
              eintrag: lg.vorbelegung,
              hinweis: lg.vorbelegung?.bemerkung,
              rahmen: "border-amber-200 bg-white",
              farbe: "text-amber-900",
              hinweisFarbe: "text-slate-500",
            },
            {
              titel: "2. Fachschaft",
              eintrag: lg.vorschlag,
              hinweis: lg.vorschlag?.bemerkung && `„${lg.vorschlag.bemerkung}“`,
              rahmen: "border-blue-200 bg-white",
              farbe: "text-blue-900",
              hinweisFarbe: "text-slate-600",
            },
            {
              titel: "3. SL-Entscheidung",
              eintrag: lg.entscheidung,
              hinweis: lg.entscheidung && formatiereZeitraumDe(lg.entscheidung.gilt_ab, lg.entscheidung.gilt_bis),
              rahmen: "border-emerald-300 bg-emerald-50/40",
              farbe: "text-emerald-900",
              hinweisFarbe: "text-slate-600",
            },
          ].map((e) => (
            <div key={e.titel} className={`rounded border ${e.rahmen} p-2`}>
              <div className={`text-[10px] font-semibold ${e.farbe}`}>{e.titel}</div>
              <div className="mt-1 font-mono text-sm font-semibold text-slate-900">{e.eintrag?.person_kuerzel ?? "–"}</div>
              {e.hinweis && <div className={`mt-0.5 text-[10px] ${e.hinweisFarbe}`}>{e.hinweis}</div>}
            </div>
          ))}
        </div>
        {lg.hat_zeitwechsel && (
          <div className="rounded bg-blue-50 px-2.5 py-1.5 text-[11px] text-blue-950">
            <strong>Zeitscheiben im Planjahr:</strong>{" "}
            {lg.zeitscheiben
              .map((z) => `${z.person_kuerzel} (${formatiereZeitraumDe(z.gilt_ab, z.gilt_bis)})`)
              .join(" → ")}
          </div>
        )}
      </div>

      {/* Folgen für abgebende und aufnehmende Lehrkraft */}
      <div className="rounded-lg border border-blue-200 bg-blue-50/40 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-blue-900">
            Folgen für beide Lehrkräfte
          </span>
          {vorschauLaedt && <span className="text-[10px] text-blue-700">berechnet…</span>}
        </div>
        {vorschauFehler ? (
          <p role="alert" className="text-red-900">Folgen nicht berechnet. {vorschauFehler}</p>
        ) : !vorschau ? (
          <p className="text-slate-600">Wählen Sie unten eine Lehrkraft, um die Folgen zu sehen.</p>
        ) : (
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              {vorschau.abgebende_person && (
                <VorschauPerson
                  titel="Abgebende Person"
                  person={vorschau.abgebende_person}
                  onOeffnePerson={wechsleZuPerson}
                />
              )}
              {vorschau.aufnehmende_person && (
                <VorschauPerson
                  titel="Aufnehmende Person"
                  person={vorschau.aufnehmende_person}
                  rang={vorschau.aufnehmende_person.rang}
                  onOeffnePerson={wechsleZuPerson}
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
          aria-label="Lehrkräfte filtern"
          className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <div className="max-h-48 overflow-y-auto rounded border border-slate-200 divide-y divide-slate-100">
          {kandidaten.map(({ lk, rang, fachStd, unterrichtetKlasse }) => {
            const selected = selectedPersonId === lk.person_id;
            return (
              <button
                key={lk.person_id}
                type="button"
                aria-pressed={selected}
                onClick={() => setWahl({ ...wahl, personId: lk.person_id })}
                className={`flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-slate-50 ${
                  selected ? "bg-blue-50 font-medium" : ""
                }`}
              >
                <div>
                  <span className="font-mono font-semibold text-slate-900">{lk.kuerzel}</span>{" "}
                  <span className="text-slate-700">{lk.name}</span>
                  {lk.ist_platzhalter && (
                    <Marke farbe="lila" abstand="ml-1 " form="px-1 text-[10px]">N.N.</Marke>
                  )}
                  {unterrichtetKlasse && (
                    <Marke farbe="gruen" abstand="ml-1 " form="px-1 text-[10px]">
                      unterrichtet Klasse schon
                    </Marke>
                  )}
                  {lk.ruecksprache_hinweis && (
                    <Marke farbe="matt" abstand="ml-1 " form="px-1 text-[10px]">Rücksprache</Marke>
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
        </div>
      )}

      {/* 1:1-Tauschdialog */}
      {darfBearbeiten && tauschOffen && (
        <div
          id="uv-tausch-bereich"
          ref={tauschRef}
          className="rounded-lg border border-blue-300 bg-blue-50/50 p-3 space-y-2"
        >
          <div className="font-semibold text-blue-950">
            1:1-Tausch mit anderer Lerngruppe (aktuell hier: {lg.wirksam?.person_kuerzel})
          </div>
          <input
            ref={tauschSucheRef}
            type="search"
            value={tauschSuche}
            onChange={(e) => setTauschSuche(e.target.value)}
            placeholder="Partner-Lerngruppe oder Kürzel suchen…"
            aria-label="Partner-Lerngruppe suchen"
            className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 text-xs"
          />
          <Auswahl
            label="Partner-Lerngruppe für den Tausch"
            wert={tauschPartnerId}
            onWert={setTauschPartnerId}
            leer="— Tausch-Lerngruppe wählen —"
            optionen={tauschKandidaten.map((t) => [t.lerngruppe_id, tauschText(t)])}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
          />
          <div className="flex gap-2">
            <Knopf
              disabled={busy || !tauschPartnerId}
              onClick={handleTausch}
              className="rounded bg-blue-800 px-3 py-1 font-semibold text-white hover:bg-blue-900 disabled:opacity-40"
            >
              Tauschen
            </Knopf>
            <Knopf
              onClick={() => {
                setTauschOffen(false);
                tauschKnopfRef.current?.focus();
              }}
              className="rounded border border-slate-300 bg-white px-2.5 py-1 text-slate-700"
            >
              Abbrechen
            </Knopf>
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
                  <Knopf
                    disabled={busy}
                    onClick={() =>
                      entscheide("doppelbesetzung_entfernen", { person_id: d.person_id }, {
                        fehler: "Doppelbesetzung konnte nicht entfernt werden.",
                        erfolg: "Doppelbesetzung entfernt.",
                      })
                    }
                    className="text-red-700 hover:underline disabled:opacity-40"
                  >
                    Entfernen
                  </Knopf>
                )}
              </li>
            ))}
          </ul>
        )}
        {darfBearbeiten && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Auswahl
              label="Zusatzkraft"
              wert={doppelPersonId}
              onWert={setDoppelPersonId}
              leer="+ Zusatzkraft wählen…"
              optionen={ws.lehrkraefte.map((lk) => [
                lk.person_id,
                `${lk.kuerzel} – ${lk.name} (${formatHours(lk.saldo_aktiv_ch, true)} Std.)`,
              ])}
              className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            />
            <input
              type="text"
              value={doppelStd}
              onChange={(e) => setDoppelStd(e.target.value)}
              aria-label="Deputatsstunden Doppelbesetzung"
              className="w-16 rounded border border-slate-300 px-2 py-1 font-mono text-xs"
            />
            <Knopf
              disabled={busy || !doppelPersonId}
              onClick={handleAddDoppelbesetzung}
              className="rounded border border-slate-300 bg-slate-50 px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-40"
            >
              Hinzufügen
            </Knopf>
          </div>
        )}
      </div>
    </Schublade>
  );
}

export function UvPersonenSchublade({
  person,
  onOpenLerngruppe,
  onClose,
}: {
  person: UvLehrkraftZeile;
  onOpenLerngruppe: (lgId: string) => void;
  onClose: () => void;
}) {
  const { ws, varianteId } = useUv();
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
        <>
          <Link
            href={`/kollegium/${encodeURIComponent(person.person_id)}?${pbQs.toString()}`}
            className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Personenblatt
          </Link>
          {!person.ist_platzhalter && (
            <Link
              href={`/varianten/ausfall?plan=${encodeURIComponent(ws.plan.plan_id)}&person=${encodeURIComponent(person.person_id)}`}
              className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Ausfall durchrechnen
            </Link>
          )}
        </>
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
        <Marke farbe="grau" form="px-2 py-0.5">
          Korrekturgruppen: <strong>{person.korrekturgruppen}</strong> (Sek II: {person.oberstufen_kurse})
        </Marke>
        {person.teilzeit && <Marke farbe="blau" form="px-2 py-0.5">Teilzeit</Marke>}
        {person.ruecksprache_hinweis && (
          <Marke farbe="dunkel" form="px-2 py-0.5 font-medium">Rücksprache (neutraler Hinweis)</Marke>
        )}
        {person.abgang_voraussichtlich && (
          <Marke farbe="rot" form="px-2 py-0.5">Abgang: {formatiereDatumDe(person.abgang_voraussichtlich)}</Marke>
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
                  <Knopf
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
                  </Knopf>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Schublade>
  );
}
