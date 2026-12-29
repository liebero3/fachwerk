"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { WunschRichtung, WunschSichtbarkeit } from "@fachwerk/portal-paket";
import type { DemoPerson, MeinPersonenblattAnsicht } from "@/lib/portal-store";
import {
  formatiereDatumDe,
  Meldung,
  PersonenOptionen,
  sendeJson,
  useAktion,
  vollerName,
} from "./portal-bausteine";

function formatStd(ch: number, signed = false): string {
  const val = ch / 100;
  const s = val.toFixed(1).replace(".", ",").replace(/,0$/, "");
  if (signed && val > 0) return `+${s}`;
  return s;
}

function addTwoYears(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCFullYear(d.getUTCFullYear() + 2);
  return d.toISOString().slice(0, 10);
}

type ZielTyp = "fach" | "aufgabe" | "lerngruppe" | "qualifikation";
type Option = [wert: string, text: string];

const BEZUG_OPTIONEN: Option[] = [
  ["kapazitaet", "Stundenumfang / Kapazität"],
  ["unterricht", "Unterrichtseinsatz / Lerngruppe"],
  ["aufgabe", "Aufgabe / Anrechnung"],
  ["qualifikation", "Qualifikation / Nachweis"],
  ["stammdaten", "Stammdaten"],
  ["sonstiges", "Sonstiges"],
];
const ZIELTYP_OPTIONEN: Option[] = [
  ["fach", "Unterrichtsfach"],
  ["aufgabe", "Sonderaufgabe / GVP"],
  ["lerngruppe", "Bestimmte Lerngruppe"],
  ["qualifikation", "Fortbildung / Qualifikation"],
];
const RICHTUNGEN: WunschRichtung[] = ["übernehmen", "weiterführen", "abgeben", "fortbilden"];
const SICHTBARKEIT_OPTIONEN: Array<[WunschSichtbarkeit, string]> = [
  ["nur Schulleitung", "🔒 Nur Schulleitung (Standard)"],
  ["auch Aufgabenplanung", "👥 Auch Aufgabenplanung"],
  ["auch die eigene Fachschaft", "📘 Auch die eigene Fachschaft"],
];
const RUECKMELDUNG_STATUS: Record<string, string> = {
  offen: "Offen (bei der Schulleitung)",
  im_svws_berichtigen: "Wird im SVWS berichtigt",
  im_werkzeug_berichtigt: "Im Werkzeug berichtigt",
};

const STUNDENFELDER = [
  ["stdVon", "Stunden von (optional)", "z. B. 12"],
  ["stdBis", "Stunden bis (optional)", "z. B. 18"],
] as const;

const FELD = "w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-2 py-1.5";

function Feld({ label, block = "", children }: { label: string; block?: string; children: React.ReactNode }) {
  return (
    <label className={`${block}min-w-0 space-y-1`}>
      <span className="block font-medium text-slate-700">{label}</span>
      {children}
    </label>
  );
}

function Auswahl({
  optionen,
  onWert,
  className = FELD,
  ...rest
}: { optionen: Option[]; onWert: (wert: string) => void } & Omit<React.ComponentProps<"select">, "onChange">) {
  return (
    <select {...rest} onChange={(e) => onWert(e.target.value)} className={className}>
      {optionen.map(([wert, text]) => (
        <option key={wert} value={wert}>
          {text}
        </option>
      ))}
    </select>
  );
}

/** Überschrift mit Liste oder Leerhinweis (Unterricht, Aufgaben). */
function Einsatzliste({ titel, leer, children }: { titel: string; leer: string; children: React.ReactNode[] }) {
  return (
    <div>
      <h3 className="font-semibold uppercase tracking-wide text-slate-500">{titel}</h3>
      {children.length === 0 ? (
        <p className="mt-2 text-slate-500">{leer}</p>
      ) : (
        <ul className="mt-2 divide-y divide-slate-100 rounded border border-slate-200">{children}</ul>
      )}
    </div>
  );
}

/** Wunschfelder nach dem Speichern bzw. beim Öffnen (Privacy by Default: "nur Schulleitung"). */
const WUNSCH_LEER = { text: "", stdVon: "", stdBis: "", sichtbar: "nur Schulleitung" as WunschSichtbarkeit };

function stundenZuCh(eingabe: string): number | null {
  const ch = Math.round(Number(eingabe.replace(",", ".")) * 100);
  return eingabe.trim() && Number.isFinite(ch) ? ch : null;
}

export function MeinPersonenblattClient({
  initialBlatt,
  demoAktiv,
  demoPersonen,
}: {
  initialBlatt: MeinPersonenblattAnsicht;
  demoAktiv: boolean;
  demoPersonen: DemoPerson[];
}) {
  const router = useRouter();
  const [blatt, setBlatt] = useState<MeinPersonenblattAnsicht>(initialBlatt);
  const { busy, msg, starte } = useAktion();

  // Karte 1: Unstimmigkeit melden (mit Esc-/Fokusführung)
  const [rmOpen, setRmOpen] = useState(false);
  const [rm, setRm] = useState({ typ: "kapazitaet", bezug: "Unterrichtssoll", text: "" });
  const rmToggleRef = useRef<HTMLButtonElement>(null);
  const rmFirstRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (rmOpen) rmFirstRef.current?.focus();
  }, [rmOpen]);

  function schliesseRmFormular() {
    setRmOpen(false);
    requestAnimationFrame(() => rmToggleRef.current?.focus());
  }

  // Karte 3: Wunsch anlegen
  const [wunsch, setWunsch] = useState({
    ...WUNSCH_LEER,
    zielTyp: "fach" as ZielTyp,
    zielId: initialBlatt.kataloge.faecher[0]?.fach_id ?? "",
    richtung: "übernehmen" as WunschRichtung,
    stufe: "",
  });
  const setzeWunsch = (teil: Partial<typeof wunsch>) => setWunsch((alt) => ({ ...alt, ...teil }));

  // Karte 3: Selbst gemeldete Kenntnis (Privacy by Default: "nur Schulleitung")
  const [qId, setQId] = useState(initialBlatt.kataloge.qualifikationen[0]?.qualifikation_id ?? "");
  const [qSichtbar, setQSichtbar] = useState<WunschSichtbarkeit>("nur Schulleitung");

  const kat = blatt.kataloge;
  const ziele: Record<ZielTyp, Option[]> = {
    fach: kat.faecher.map((f) => [f.fach_id, `${f.bezeichnung} (${f.kuerzel})`]),
    aufgabe: kat.aufgaben.map((a) => [a.aufgabe_id, a.bezeichnung]),
    lerngruppe: kat.lerngruppen.map((l) => [
      l.lerngruppe_id,
      `${l.bezeichnung} (${l.fach_kuerzel}, Jg. ${l.jahrgang})`,
    ]),
    qualifikation: kat.qualifikationen.map((q) => [q.qualifikation_id, q.bezeichnung]),
  };

  function postMe(body: Record<string, unknown>, okText: string) {
    return starte(async () => {
      const { data, fehler } = await sendeJson<{ blatt: MeinPersonenblattAnsicht }>("/api/me", body, {
        fallback: "Speichern fehlgeschlagen.",
      });
      if (fehler) return fehler;
      setBlatt(data.blatt);
      return { type: "ok", text: okText };
    });
  }

  async function handleLogout() {
    await starte(async () => {
      await fetch("/api/logout", { method: "POST" });
      await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => {});
      router.push("/login");
      router.refresh();
      return null;
    });
  }

  async function handleSwitchDemoPerson(nextPersonId: string) {
    if (!nextPersonId || nextPersonId === blatt.person.person_id) return;
    await starte(async () => {
      const { fehler } = await sendeJson("/api/demo-login", { person_id: nextPersonId }, {
        fallback: "Demo-Anmeldung fehlgeschlagen.",
      });
      if (fehler) return fehler;
      const meRes = await fetch("/api/me");
      const meJson = (await meRes.json()) as { ok?: boolean; blatt?: MeinPersonenblattAnsicht; error?: string };
      router.refresh();
      if (!meRes.ok || !meJson.ok || !meJson.blatt) {
        return { type: "err", text: meJson.error || "Personenblatt konnte nicht geladen werden." };
      }
      setBlatt(meJson.blatt);
      const { kuerzel, name } = meJson.blatt.person;
      return { type: "ok", text: `Demo-Ansicht gewechselt zu ${kuerzel} (${name}).` };
    });
  }

  async function handleSendRueckmeldung(e: React.FormEvent) {
    e.preventDefault();
    const ok = await postMe(
      {
        aktion: "rueckmeldung_senden",
        bezug_typ: rm.typ,
        bezug_id: rm.bezug.trim() || rm.typ,
        text_inhalt: rm.text,
      },
      "Rückmeldung gespeichert – wird beim nächsten Abgleich an die Schulleitung übertragen.",
    );
    if (ok) {
      setRm({ ...rm, text: "" });
      setRmOpen(false);
    }
  }

  async function handleSaveWunsch(e: React.FormEvent) {
    e.preventDefault();
    const heute = new Date().toISOString().slice(0, 10);
    const zielId = (typ: ZielTyp) => (wunsch.zielTyp === typ ? wunsch.zielId : null);
    const ok = await postMe(
      {
        aktion: "wunsch_speichern",
        daten: {
          fach_id: zielId("fach"),
          aufgabe_id: zielId("aufgabe"),
          lerngruppe_id: zielId("lerngruppe"),
          qualifikation_id: zielId("qualifikation"),
          richtung: wunsch.richtung,
          stufe: wunsch.stufe || null,
          stunden_von_ch: stundenZuCh(wunsch.stdVon),
          stunden_bis_ch: stundenZuCh(wunsch.stdBis),
          text_inhalt: wunsch.text.trim() || null,
          erfasst_am: heute,
          verfaellt_am: addTwoYears(heute),
          sichtbar_fuer: wunsch.sichtbar,
        },
      },
      "Wunsch gespeichert – wird beim nächsten Abgleich übertragen.",
    );
    if (ok) setzeWunsch(WUNSCH_LEER);
  }

  async function handleAddSelbstQual(e: React.FormEvent) {
    e.preventDefault();
    if (!qId) return;
    const ok = await postMe(
      { aktion: "qual_speichern", qualifikation_id: qId, sichtbar_fuer: qSichtbar },
      "Selbst gemeldete Kenntnis gespeichert – wird beim nächsten Abgleich übertragen.",
    );
    if (ok) setQSichtbar("nur Schulleitung");
  }

  const wunschLoeschenKnopf = (wunschId: string) => (
    <button
      type="button"
      disabled={busy}
      onClick={() =>
        postMe(
          { aktion: "wunsch_loeschen", wunsch_id: wunschId },
          "Wunsch zur endgültigen Löschung vorgemerkt (wird beim nächsten Abgleich im Kern vollständig gelöscht).",
        )
      }
      className="rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-50"
    >
      Endgültig löschen
    </button>
  );

  const p = blatt.person;
  const kr = p.kopfrechnung;
  const formaleQuals = p.qualifikationen.filter((q) => q.erfasst_quelle !== "Selbstauskunft");
  const selbstQuals = p.qualifikationen.filter((q) => q.erfasst_quelle === "Selbstauskunft");

  const kenntnisliste = (flaeche: string, mitSichtbarkeit: boolean) =>
    selbstQuals.length > 0 && (
      <ul className="flex flex-wrap gap-2">
        {selbstQuals.map((q) => (
          <li key={q.id} className={`inline-flex items-center gap-2 rounded border ${flaeche} px-2.5 py-1`}>
            <span className="font-medium text-slate-900">{q.bezeichnung}</span>
            {mitSichtbarkeit && q.sichtbar_fuer && (
              <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-600 border border-indigo-200">
                {q.sichtbar_fuer}
              </span>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => postMe({ aktion: "qual_loeschen", id: q.id }, "Selbst gemeldete Kenntnis entfernt.")}
              className="text-red-800 hover:underline"
            >
              Entfernen
            </button>
          </li>
        ))}
      </ul>
    );

  return (
    <div className="min-h-screen bg-slate-50">
      <a
        href="#inhalt"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-50 focus:rounded focus:bg-slate-900 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Zum Inhalt springen
      </a>
      {/* Demo-Leiste (nur im doppelt verriegelten Übungsbetrieb) */}
      {demoAktiv && (
        <div role="status" className="border-b-2 border-amber-400 bg-amber-100 px-4 py-2 text-xs text-amber-950">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 break-words">
              <strong>ÜBUNGS- &amp; DEMOBETRIEB:</strong> Fiktive Musterschuldaten – Sie testen die echte
              Lehrkräfte-Sicht.
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <label htmlFor="demo-person-switch" className="font-medium">
                Demo-Person wechseln:
              </label>
              <select
                id="demo-person-switch"
                disabled={busy}
                value={p.person_id}
                onChange={(e) => handleSwitchDemoPerson(e.target.value)}
                className="min-w-0 max-w-full rounded border border-amber-400 bg-white px-2 py-1 text-xs font-medium text-slate-900"
              >
                <PersonenOptionen personen={demoPersonen} />
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Reduzierte Kopfzeile (kein Schulleitungsmenü!) */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <div className="text-xs font-semibold uppercase tracking-wide text-blue-800">
              {blatt.schulname} · Mein Personenblatt
            </div>
            <h1 className="break-words text-lg font-semibold text-slate-900">
              <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-sm">{p.kuerzel}</span>
              {vollerName(p)}
            </h1>
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-3 text-xs">
            <div className="min-w-0 sm:text-right">
              <div className="break-words text-slate-600">
                Stand der Daten: <strong className="font-mono text-slate-900">{formatiereDatumDe(blatt.stand)}</strong>{" "}
                · {blatt.planstand.halbjahr} ({blatt.planstand.art})
              </div>
              <div
                className={
                  blatt.offene_aenderungen_anzahl > 0 ? "font-semibold text-amber-800" : "text-emerald-800"
                }
              >
                {blatt.offene_aenderungen_anzahl > 0
                  ? `${blatt.offene_aenderungen_anzahl} Änderung${blatt.offene_aenderungen_anzahl === 1 ? "" : "en"} gespeichert – werden beim nächsten Abgleich übertragen`
                  : "✓ Alle Angaben mit dem Kern abgeglichen"}
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleLogout}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              Abmelden
            </button>
          </div>
        </div>
      </header>

      <main id="inhalt" tabIndex={-1} className="mx-auto max-w-4xl space-y-6 px-4 py-6 outline-none">
        {/* N-6: Sichtbarer Hinweis für die Lehrkraft, falls eine frühere Eingabe in Quarantäne isoliert wurde */}
        {blatt.quarantaene_anzahl > 0 && (
          <div role="alert" className="rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <strong>Hinweis zur Übermittlung:</strong> {blatt.quarantaene_anzahl}{" "}
            {blatt.quarantaene_anzahl === 1 ? "frühere Eingabe konnte" : "frühere Eingaben konnten"} wegen eines
            technischen Formatfehlers nicht an den Kern übermittelt werden (Quarantäne). Bitte prüfen Sie Ihre Angaben
            unten und erfassen Sie fehlende Einträge bei Bedarf neu.
          </div>
        )}

        <Meldung msg={msg} />

        {/* KARTE 1: Daten prüfen & Unstimmigkeit melden */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900">1. Daten prüfen &amp; Unstimmigkeit melden</h2>
              <p className="break-words text-xs text-slate-600">
                {p.personalgruppe} · Dienstherr: {p.dienstherr}
                {p.status ? ` · ${p.status}` : ""}
                {p.amt ? ` · ${p.amt}` : ""}
                {p.befristet_bis ? ` · Befristet bis ${formatiereDatumDe(p.befristet_bis)}` : ""}
              </p>
            </div>
            <button
              ref={rmToggleRef}
              type="button"
              aria-expanded={rmOpen}
              aria-controls="portal-rm-formular"
              onClick={() => (rmOpen ? schliesseRmFormular() : setRmOpen(true))}
              className="rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-950 hover:bg-blue-100"
            >
              {rmOpen ? "Formular schließen" : "Unstimmigkeit melden"}
            </button>
          </div>

          {kr && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
              <div className="font-semibold uppercase tracking-wide text-slate-500">
                Ihre Stundenrechnung ({blatt.planstand.halbjahr})
              </div>
              {kr.einheit === "Unterrichtsstunden" ? (
                <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono text-sm text-slate-900">
                  <div>
                    {formatStd(kr.umfang_ch)} Pflicht
                    {kr.ermaessigung_ch > 0 && ` − ${formatStd(kr.ermaessigung_ch)} Ermäßigung`}
                    {kr.abwesenheit_ch > 0 && ` − ${formatStd(kr.abwesenheit_ch)} Abwesenheit`}
                    {kr.andere_schule_ch > 0 && ` − ${formatStd(kr.andere_schule_ch)} andere Schule`}
                    {kr.mehrleistung_ch > 0 && ` + ${formatStd(kr.mehrleistung_ch)} Mehrleistung`}
                    {kr.anrechnung_ch > 0 && ` − ${formatStd(kr.anrechnung_ch)} Anrechnung`} ={" "}
                    <strong>{formatStd(kr.unterrichtssoll_ch)} Std. Soll</strong>
                  </div>
                  <div>
                    Ist: <strong>{formatStd(kr.unterricht_ist_ch + kr.doppelbesetzung_ch)} Std.</strong> · Saldo:{" "}
                    <strong>{formatStd(kr.saldo_ch, true)} Std.</strong>
                  </div>
                </div>
              ) : (
                <div className="font-mono text-sm">
                  Beschäftigungsumfang: <strong>{formatStd(kr.umfang_ch)} Zeitstunden</strong>
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Hinweis: Einzelne Gründe für Ermäßigungen oder Abwesenheiten werden in Fachwerk bewusst nicht
                gespeichert.
              </p>
            </div>
          )}

          {rmOpen && (
            <form
              id="portal-rm-formular"
              onSubmit={handleSendRueckmeldung}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  schliesseRmFormular();
                }
              }}
              className="rounded-lg border border-blue-200 bg-blue-50/50 p-4 space-y-3 text-xs"
            >
              <div className="font-semibold text-blue-950">Unstimmigkeit an die Schulleitung melden</div>
              <p className="text-[11px] text-slate-700">
                Bitte beschreiben Sie kurz und sachlich, welche Angabe nicht stimmt.{" "}
                <strong>Bitte tragen Sie hier keine Gründe für Ermäßigungen oder Abwesenheiten ein.</strong>
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Feld label="Betroffener Bereich">
                  <select
                    ref={rmFirstRef}
                    value={rm.typ}
                    onChange={(e) => setRm({ ...rm, typ: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {BEZUG_OPTIONEN.map(([wert, text]) => (
                      <option key={wert} value={wert}>
                        {text}
                      </option>
                    ))}
                  </select>
                </Feld>
                <Feld label="Stichwort / Bezug">
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={rm.bezug}
                    onChange={(e) => setRm({ ...rm, bezug: e.target.value })}
                    placeholder="z. B. Kurs 7a Chemie oder Pflichtstundenzahl"
                    className="w-full min-w-0 rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </Feld>
              </div>
              <Feld label="Sachlicher Hinweis" block="block ">
                <textarea
                  required
                  minLength={3}
                  maxLength={800}
                  rows={2}
                  value={rm.text}
                  onChange={(e) => setRm({ ...rm, text: e.target.value })}
                  placeholder="z. B. Meine Anrechnung für die Sammlungsleitung beträgt 2,0 statt 1,0 Stunden."
                  className="w-full min-w-0 rounded border border-slate-300 bg-white p-2"
                />
              </Feld>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded bg-blue-800 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
                >
                  Meldung speichern
                </button>
                <button
                  type="button"
                  onClick={schliesseRmFormular}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Abbrechen (Esc)
                </button>
              </div>
            </form>
          )}

          {p.rueckmeldungen.length > 0 && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Status Ihrer Meldungen ({p.rueckmeldungen.length})
              </div>
              <ul className="space-y-1.5 text-xs">
                {p.rueckmeldungen.map((r) => (
                  <li key={r.rueckmeldung_id} className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {r.bezug_typ} ({r.bezug_id})
                      </span>
                      <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                        {RUECKMELDUNG_STATUS[r.status] ?? "Angabe stimmt"}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-700">{r.text_inhalt}</p>
                    {r.antwort_text && (
                      <p className="mt-1 text-emerald-900">
                        <strong>Antwort:</strong> {r.antwort_text}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* KARTE 2: Meine Einsätze, Aufgaben & Vereinbarungen */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">2. Meine Einsätze, Aufgaben &amp; Vereinbarungen</h2>

          <div className="grid gap-4 md:grid-cols-2 text-xs">
            <Einsatzliste
              titel={`Unterricht (${p.unterricht.length} Lerngruppen)`}
              leer="Kein Unterrichtseinsatz im aktuellen Stand."
            >
              {p.unterricht.map((u, idx) => (
                <li key={`${u.lerngruppe_id}-${idx}`} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 break-words">
                    <span className="font-semibold text-slate-900">{u.bezeichnung}</span>{" "}
                    <span className="text-slate-500">
                      ({u.fach_kuerzel} · {u.stufe || u.jahrgang})
                    </span>
                  </div>
                  <span className="shrink-0 font-mono font-semibold text-slate-800">
                    {formatStd(u.deputat_stunden_ch)} Std.
                  </span>
                </li>
              ))}
            </Einsatzliste>

            <Einsatzliste
              titel={`Aufgaben außerhalb des Unterrichts (${p.aufgaben.length})`}
              leer="Keine Sonderaufgaben eingetragen."
            >
              {p.aufgaben.map((a) => (
                <li key={a.einsatz_id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0 break-words">
                    <div className="font-semibold text-slate-900">{a.bezeichnung}</div>
                    <div className="text-[11px] text-slate-500">
                      {a.rolle}
                      {a.endet_am ? ` · endet ${formatiereDatumDe(a.endet_am)}` : ""}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono font-semibold text-slate-800">
                    {a.anrechnungsstunden_ch > 0 ? `${formatStd(a.anrechnungsstunden_ch)} Std.` : "–"}
                  </span>
                </li>
              ))}
            </Einsatzliste>
          </div>

          {/* Formale Qualifikationen (SVWS / Schule, nur lesend) */}
          <div className="border-t border-slate-100 pt-3 text-xs">
            <h3 className="font-semibold uppercase tracking-wide text-slate-500">
              Formale Qualifikationen &amp; Pflichtnachweise ({formaleQuals.length})
            </h3>
            {formaleQuals.length === 0 ? (
              <p className="mt-1 text-slate-500">Keine formalen Qualifikationen hinterlegt.</p>
            ) : (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {formaleQuals.map((q) => (
                  <span
                    key={q.id}
                    className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-800"
                  >
                    <strong>{q.bezeichnung}</strong>{" "}
                    <span className="text-slate-500">
                      ({q.nachweis}
                      {q.gueltig_bis ? ` · bis ${formatiereDatumDe(q.gueltig_bis)}` : ""})
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Vereinbarungen (Schutzklasse 3 – Zwei-Seiten-Bestätigung) */}
          {p.vereinbarungen.length > 0 && (
            <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
              <h3 className="font-semibold uppercase tracking-wide text-amber-950">
                Gemeinsame Vereinbarungen (Schutzklasse 3 · {p.vereinbarungen.length})
              </h3>
              <ul className="space-y-2">
                {p.vereinbarungen.map((v) => (
                  <li key={v.vereinbarung_id} className="rounded-lg border border-amber-200 bg-amber-50/40 p-3 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-slate-900">{v.aufgabe_bezeichnung}</strong>{" "}
                        <span className="rounded bg-white px-1.5 py-0.5 text-[11px] text-slate-700 border border-amber-200">
                          {v.unterstuetzung}
                        </span>
                      </div>
                      {v.von_beiden_bestaetigt ? (
                        <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                          ✓ Von beiden Seiten bestätigt
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            postMe(
                              { aktion: "vereinbarung_bestaetigen", vereinbarung_id: v.vereinbarung_id },
                              "Bestätigung gespeichert – wird beim nächsten Abgleich an den Kern übertragen.",
                            )
                          }
                          className="rounded bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Vereinbarung bestätigen
                        </button>
                      )}
                    </div>
                    <p className="text-slate-800">{v.ziel}</p>
                    <div className="text-[11px] text-slate-600">
                      Gespräch: {formatiereDatumDe(v.gespraech_am)}
                      {v.termin ? ` · Termin: ${formatiereDatumDe(v.termin)}` : ""}
                      {v.ruecksprache_bis
                        ? ` · Rücksprache-Hinweis bis ${formatiereDatumDe(v.ruecksprache_bis)}`
                        : ""}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* KARTE 3: Meine Wünsche & selbst gemeldete Kenntnisse (Schutzklasse 2 – nur bei selbstauskunft_aktiv!) */}
        <section className="rounded-xl border border-indigo-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                3. Meine Wünsche &amp; selbst gemeldete Kenntnisse
              </h2>
              <p className="text-xs text-slate-600">
                Schutzklasse 2 · Ausschließlich von Ihnen bearbeitbar. Freiwillig – leere Angaben lösen keine Warnung
                aus. Zurückgezogene Wünsche werden endgültig gelöscht.
              </p>
            </div>
            <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-950">
              {blatt.selbstauskunft_aktiv ? "Freigeschaltet" : "Nicht aktiviert"}
            </span>
          </div>

          {!blatt.selbstauskunft_aktiv ? (
            <div className="space-y-4 text-xs">
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-slate-600">
                Die freiwillige Selbstauskunft ist für diese Schule aktuell nicht aktiviert. Neue Wünsche und
                Kenntnisse können erst eingetragen werden, wenn sie nach Mitbestimmung (D2) in den Schuleinstellungen
                eingeschaltet wurden. Bereits früher eingetragene Angaben können Sie jederzeit endgültig widerrufen.
              </p>

              {/* P1-2: Widerruf bestehender Angaben bleibt auch bei ausgeschaltetem Schalter möglich! */}
              {(p.wuensche.length > 0 || selbstQuals.length > 0) && (
                <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50/40 p-4">
                  <div className="font-semibold text-amber-950">Widerruf bestehender eigener Angaben</div>
                  {p.wuensche.length > 0 && (
                    <ul className="divide-y divide-amber-100 rounded border border-amber-200 bg-white">
                      {p.wuensche.map((w) => (
                        <li key={w.wunsch_id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                          <div>
                            <span className="font-semibold text-slate-900">
                              {w.richtung}: {w.ziel_label}
                              {w.stufe ? ` (${w.stufe})` : ""}
                            </span>
                            {w.text_inhalt && <span className="ml-2 text-slate-600">– {w.text_inhalt}</span>}
                          </div>
                          {wunschLoeschenKnopf(w.wunsch_id)}
                        </li>
                      ))}
                    </ul>
                  )}
                  {kenntnisliste("border-amber-200 bg-white", false)}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Bestehende eigene Wünsche */}
              <div className="space-y-2 text-xs">
                <h3 className="font-semibold uppercase tracking-wide text-slate-500">
                  Ihre aktiven Wünsche ({p.wuensche.length})
                </h3>
                {p.wuensche.length === 0 ? (
                  <p className="text-slate-500">Noch keine Wünsche eingetragen.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 rounded border border-slate-200">
                    {p.wuensche.map((w) => (
                      <li key={w.wunsch_id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
                        <div>
                          <div className="font-semibold text-slate-900">
                            {w.richtung}: {w.ziel_label}
                            {w.stufe ? ` (${w.stufe})` : ""}
                          </div>
                          {w.text_inhalt && <p className="mt-0.5 text-slate-700">{w.text_inhalt}</p>}
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            Sichtbarkeit: <strong>{w.sichtbar_fuer}</strong> · Verfällt automatisch am{" "}
                            <span className="font-mono">{formatiereDatumDe(w.verfaellt_am)}</span>
                          </div>
                        </div>
                        {wunschLoeschenKnopf(w.wunsch_id)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Neuen Wunsch eintragen (mit Radio-Auswahl Privacy by Default) */}
              <form
                onSubmit={handleSaveWunsch}
                className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-4 space-y-3 text-xs"
              >
                <div className="font-semibold text-indigo-950">Neuen Wunsch eintragen</div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Feld label="Art des Ziels">
                    <Auswahl
                      value={wunsch.zielTyp}
                      onWert={(wert) => {
                        const zielTyp = wert as ZielTyp;
                        setzeWunsch({ zielTyp, zielId: ziele[zielTyp][0]?.[0] ?? "" });
                      }}
                      optionen={ZIELTYP_OPTIONEN}
                    />
                  </Feld>
                  <Feld label="Ziel">
                    <Auswahl
                      required
                      value={wunsch.zielId}
                      onWert={(zielId) => setzeWunsch({ zielId })}
                      optionen={ziele[wunsch.zielTyp]}
                    />
                  </Feld>
                  <Feld label="Richtung">
                    <Auswahl
                      value={wunsch.richtung}
                      onWert={(wert) => setzeWunsch({ richtung: wert as WunschRichtung })}
                      optionen={RICHTUNGEN.map((r) => [r, r])}
                    />
                  </Feld>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <Feld label="Stufe (optional)">
                    <Auswahl
                      value={wunsch.stufe}
                      onWert={(stufe) => setzeWunsch({ stufe })}
                      optionen={[["", "– offen –"], ["Sek I", "Sek I"], ["Sek II", "Sek II"]]}
                    />
                  </Feld>
                  {STUNDENFELDER.map(([feld, label, beispiel]) => (
                    <Feld key={feld} label={label}>
                      <input
                        type="text"
                        value={wunsch[feld]}
                        onChange={(e) => setzeWunsch({ [feld]: e.target.value })}
                        placeholder={beispiel}
                        className={`${FELD} font-mono`}
                      />
                    </Feld>
                  ))}
                </div>

                <Feld label="Kurzer Hinweis (optional)" block="block ">
                  <input
                    type="text"
                    maxLength={500}
                    value={wunsch.text}
                    onChange={(e) => setzeWunsch({ text: e.target.value })}
                    placeholder="z. B. Gerne wieder einen Grundkurs in der EF."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </Feld>

                {/* Explizite Radio-Auswahl für Sichtbarkeit (Privacy by Default!) */}
                <fieldset className="space-y-1.5">
                  <legend className="font-medium text-slate-700">Wer darf diesen Wunsch sehen?</legend>
                  <div className="flex flex-wrap gap-3">
                    {SICHTBARKEIT_OPTIONEN.map(([wert, text]) => (
                      <label
                        key={wert}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2.5 py-1.5 ${
                          wunsch.sichtbar === wert
                            ? "border-indigo-500 bg-white font-semibold text-indigo-950"
                            : "border-slate-300 bg-white/70 text-slate-700"
                        }`}
                      >
                        <input
                          type="radio"
                          name="sichtbar_fuer"
                          value={wert}
                          checked={wunsch.sichtbar === wert}
                          onChange={() => setzeWunsch({ sichtbar: wert })}
                        />
                        <span>{text}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  disabled={busy || !wunsch.zielId}
                  className="rounded bg-indigo-800 px-4 py-1.5 font-semibold text-white hover:bg-indigo-900 disabled:opacity-50"
                >
                  Wunsch speichern
                </button>
              </form>

              {/* Selbst gemeldete Kenntnisse */}
              <div className="border-t border-slate-100 pt-4 space-y-2.5 text-xs">
                <h3 className="font-semibold uppercase tracking-wide text-slate-500">
                  Selbst gemeldete Kenntnisse &amp; Erfahrungen ({selbstQuals.length})
                </h3>
                <p className="text-[11px] text-slate-500">
                  Freiwillige Zusatzangaben (Schutzklasse 2). Formale Pflichtnachweise werden ausschließlich über das
                  Sekretariat/SVWS geführt.
                </p>
                {kenntnisliste("border-indigo-200 bg-indigo-50/50", true)}
                <form onSubmit={handleAddSelbstQual} className="flex flex-wrap items-center gap-2">
                  <Auswahl
                    aria-label="Kenntnis oder Erfahrung auswählen"
                    value={qId}
                    onWert={setQId}
                    optionen={kat.qualifikationen.map((q) => [q.qualifikation_id, `${q.bezeichnung} (${q.art})`])}
                    className="w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 sm:w-auto"
                  />
                  <Auswahl
                    aria-label="Sichtbarkeit der Kenntnis"
                    value={qSichtbar}
                    onWert={(wert) => setQSichtbar(wert as WunschSichtbarkeit)}
                    optionen={SICHTBARKEIT_OPTIONEN}
                    className="w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 sm:w-auto"
                  />
                  <button
                    type="submit"
                    disabled={busy || !qId}
                    className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    + Kenntnis ergänzen
                  </button>
                </form>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
