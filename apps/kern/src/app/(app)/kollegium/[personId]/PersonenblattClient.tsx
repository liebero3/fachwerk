"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { PersonenblattDaten, VereinbarungDetailRec } from "@fachwerk/fach";
import { Rueckmeldung } from "@/components/Rueckmeldung";
import { Tabelle } from "@/components/ui";
import { AuswahlFeld, Knopf, TextFeld, umschalter } from "@/components/ui-formular";
import type { AbgangsvorschauAnsicht } from "@/lib/abgangsvorschau";
import { formatiereDatumDe, formatiereZeitraumDe, kopfrechnungText, nameVorname, saldoFarbe } from "@/lib/anzeige";
import { useAktion, useFormular } from "@/lib/formular";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";
import { PersonenblattStufe4Panel } from "./PersonenblattStufe4Panel";

const ABGANGSARTEN = [
  "Ruhestand",
  "Versetzung",
  "Befristungsende",
  "Vorbereitungsdienst-Ende",
  "Abordnung-Ende",
  "Sonstiges",
];
const FELD = { rahmen: "block min-w-0 space-y-1", beschriftung: "block font-medium text-slate-700" };
const DATUM = "w-full min-w-0 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono";
const LISTE = "w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-2.5 py-1.5";
const TABELLE = {
  zelle: "px-2 py-1.5",
  className: "mt-3 min-w-full divide-y divide-slate-200 text-left text-xs",
};

interface PlanungWerte {
  befristet_bis: string;
  abgang_voraussichtlich: string;
  abgang_art: string;
  abgang_sicherheit: string;
}

function planungAusPerson(p: PersonenblattDaten["person"]): PlanungWerte {
  const abgang = p.abgang_voraussichtlich ?? "";
  return {
    befristet_bis: p.befristet_bis ?? "",
    abgang_voraussichtlich: abgang,
    abgang_art: abgang ? (p.abgang_art ?? "") : "",
    abgang_sicherheit: abgang ? (p.abgang_sicherheit ?? "") : "",
  };
}

function planungZuApi(w: PlanungWerte) {
  const abgang = w.abgang_voraussichtlich.trim() || null;
  return {
    befristet_bis: w.befristet_bis.trim() || null,
    abgang_voraussichtlich: abgang,
    abgang_art: (abgang && w.abgang_art.trim()) || null,
    abgang_sicherheit: (abgang && w.abgang_sicherheit) || null,
  };
}

function planungAusApi(a: ReturnType<typeof planungZuApi>): PlanungWerte {
  return {
    befristet_bis: a.befristet_bis ?? "",
    abgang_voraussichtlich: a.abgang_voraussichtlich ?? "",
    abgang_art: a.abgang_art ?? "",
    abgang_sicherheit: a.abgang_sicherheit ?? "",
  };
}

function planungGleich(a: PlanungWerte, b: PlanungWerte): boolean {
  return (
    a.befristet_bis === b.befristet_bis &&
    a.abgang_voraussichtlich === b.abgang_voraussichtlich &&
    a.abgang_art === b.abgang_art &&
    a.abgang_sicherheit === b.abgang_sicherheit
  );
}

/** Karte mit Überschrift; `leer` erscheint anstelle des Inhalts, wenn nichts eingetragen ist. */
function BlattKarte({ titel, leer, children }: { titel: ReactNode; leer: string | false; children: ReactNode }) {
  return (
    <div className="print-break-inside-avoid min-w-0 rounded-lg border border-slate-200 bg-white p-4">
      <h3 className="text-sm font-semibold uppercase tracking-wide text-slate-500">{titel}</h3>
      {leer ? <p className="mt-2 text-sm text-slate-500">{leer}</p> : children}
    </div>
  );
}

export function PersonenblattClient({
  blatt,
  abgangsvorschau,
  initialVereinbarungen = [],
  aufgabenOptionen = [],
  schuleName,
  uebungsdatenAktiv,
  varianteBezeichnung,
  druckDatum,
  schreibgeschuetzt,
}: {
  blatt: PersonenblattDaten;
  abgangsvorschau: AbgangsvorschauAnsicht;
  initialVereinbarungen?: VereinbarungDetailRec[];
  aufgabenOptionen?: Array<{ aufgabe_id: string; bezeichnung: string; art: string }>;
  schuleName: string;
  uebungsdatenAktiv: boolean;
  varianteBezeichnung: string | null;
  druckDatum: string;
  schreibgeschuetzt: boolean;
}) {
  const router = useRouter();
  const [editOpen, setEditOpen] = useState(false);
  const [showAbgangSim, setShowAbgangSim] = useState(false);

  const [gespeichertPlanung, setGespeichertPlanung] = useState<PlanungWerte>(() => planungAusPerson(blatt.person));
  const gespeichertPlanungRef = useRef(gespeichertPlanung);
  gespeichertPlanungRef.current = gespeichertPlanung;

  useEffect(() => {
    const ausBlatt = planungAusPerson(blatt.person);
    setGespeichertPlanung((alt) => (planungGleich(alt, ausBlatt) ? alt : ausBlatt));
  }, [
    blatt.person.befristet_bis,
    blatt.person.abgang_voraussichtlich,
    blatt.person.abgang_art,
    blatt.person.abgang_sicherheit,
  ]);

  const planung = useFormular(() => planungAusPerson(blatt.person));
  const { busy: saving, msg, setMsg, sende } = useAktion();
  const schliesseMeldung = useCallback(() => setMsg(null), [setMsg]);

  const planungOffen = editOpen && !schreibgeschuetzt && !planungGleich(planung.werte, gespeichertPlanung);
  useUngespeichert(planungOffen);

  const aktionLaeuftRef = useRef(false);
  const schreibgeschuetztRef = useRef(schreibgeschuetzt);
  schreibgeschuetztRef.current = schreibgeschuetzt;
  const planungOffenRef = useRef(planungOffen);
  planungOffenRef.current = planungOffen;

  const rueckmeldung = useMemo(
    () =>
      msg
        ? {
            ...msg,
            rueckgaengig: !schreibgeschuetzt && !saving ? msg.rueckgaengig : undefined,
          }
        : null,
    [msg, schreibgeschuetzt, saving],
  );

  function schliessePlanungFormular() {
    if (!darfVerwerfen(planungOffen)) return;
    planung.setze(gespeichertPlanungRef.current);
    setEditOpen(false);
  }

  async function handleSavePlanung(e: React.FormEvent) {
    e.preventDefault();
    if (schreibgeschuetztRef.current || aktionLaeuftRef.current) return;
    const neu = planungZuApi(planung.werte);
    const neuForm = planungAusApi(neu);
    const vorher = planungZuApi(gespeichertPlanungRef.current);
    const vorherForm = planungAusApi(vorher);
    const geaendert = JSON.stringify(neu) !== JSON.stringify(vorher);
    const url = `/api/personen/${encodeURIComponent(blatt.person.person_id)}`;

    aktionLaeuftRef.current = true;
    try {
      await sende(url, neu, {
        method: "PATCH",
        fallback: "Speichern fehlgeschlagen.",
        erfolg: "Planungsdaten (Befristung / Abgang) gespeichert.",
        rueckgaengig: () =>
          geaendert && !schreibgeschuetztRef.current
            ? async () => {
                if (schreibgeschuetztRef.current || aktionLaeuftRef.current) return;
                if (!darfVerwerfen(planungOffenRef.current)) return;
                aktionLaeuftRef.current = true;
                try {
                  await sende(url, vorher, {
                    method: "PATCH",
                    fallback: "Vorherige Befristungs- und Abgangsdaten konnten nicht wiederhergestellt werden.",
                    erfolg: "Vorherige Befristungs- und Abgangsdaten wiederhergestellt.",
                    danach: () => {
                      gespeichertPlanungRef.current = vorherForm;
                      setGespeichertPlanung(vorherForm);
                      planung.setze(vorherForm);
                      router.refresh();
                    },
                  });
                } finally {
                  aktionLaeuftRef.current = false;
                }
              }
            : null,
        danach: () => {
          gespeichertPlanungRef.current = neuForm;
          setGespeichertPlanung(neuForm);
          planung.setze(neuForm);
          setEditOpen(false);
          router.refresh();
        },
      });
    } finally {
      aktionLaeuftRef.current = false;
    }
  }

  const kr = blatt.kopfrechnung;

  return (
    <div className="space-y-6">
      {/* Druckkopf (nur im Ausdruck sichtbar, P2-3: inkl. Entwurf-/Varianten- & Übungsdaten-Hinweis) */}
      <div className="hidden print-only border-b-2 border-slate-900 pb-3 mb-4">
        {uebungsdatenAktiv && (
          <div className="mb-2 border border-slate-900 px-2 py-1 text-center text-xs font-bold uppercase tracking-wider">
            ÜBUNGS- / TESTDATEN ({schuleName}) – KEIN PRODUKTIVBESTAND
          </div>
        )}
        {(blatt.planstand.art === "Planung" || varianteBezeichnung) && (
          <div className="mb-2 border border-dashed border-slate-700 px-2 py-1 text-center text-xs font-bold uppercase tracking-wider">
            {varianteBezeichnung
              ? `ENTWURF – ARBEITSVARIANTE „${varianteBezeichnung}“ (ZÄHLT NOCH NICHT)`
              : "ENTWURF – PLANUNGSSTAND (NOCH NICHT GÜLTIG)"}
          </div>
        )}
        <div className="flex items-baseline justify-between">
          <div className="text-lg font-bold">
            Personenblatt (Schutzklasse 1 – Tatsachenteil zur stillen Kontrolle)
          </div>
          <div className="text-xs font-mono">
            {schuleName} · Stand {formatiereDatumDe(druckDatum)}
          </div>
        </div>
        <div className="mt-1 text-sm">
          Planstand: <strong>{blatt.planstand.halbjahr}</strong> ({blatt.planstand.art},{" "}
          {formatiereZeitraumDe(blatt.planstand.gilt_ab, blatt.planstand.gilt_bis)})
        </div>
      </div>

      {/* Aktionsleiste (nicht im Druck) */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3">
        <div className="text-xs text-slate-600">
          Schutzklasse 1 (Verwaltungs- und Einsatzdaten · ohne Gründe für Ermäßigungen/Abwesenheiten)
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAbgangSim((prev) => !prev)}
            className={umschalter(showAbgangSim, "px-3 py-1.5 text-xs font-medium", "bg-amber-800 text-white")}
          >
            {showAbgangSim ? "Abgangsvorschau ausblenden" : "Abgangsvorschau simulieren"}
          </button>
          {blatt.person.personalgruppe === "Lehrkraft" && !blatt.person.ist_platzhalter && (
            <Link
              href={`/varianten/ausfall?plan=${encodeURIComponent(blatt.planstand.plan_id)}&person=${encodeURIComponent(blatt.person.person_id)}`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Ausfall durchrechnen
            </Link>
          )}
          {!schreibgeschuetzt && (
            <Knopf
              disabled={saving}
              onClick={() => {
                if (editOpen) {
                  schliessePlanungFormular();
                } else {
                  planung.setze(gespeichertPlanungRef.current);
                  setEditOpen(true);
                }
              }}
            >
              {editOpen ? "Bearbeitung schließen" : "Befristung / Abgang bearbeiten"}
            </Knopf>
          )}
          <Knopf art="dunkel" onClick={() => window.print()}>Personenblatt drucken (stille Kontrolle)</Knopf>
        </div>
      </div>

      <Rueckmeldung msg={rueckmeldung} onSchliessen={schliesseMeldung} />

      {/* Bearbeitungsformular Befristung / Abgang (nicht im Druck) */}
      {editOpen && !schreibgeschuetzt && (
        <form
          onSubmit={handleSavePlanung}
          className="no-print rounded-lg border border-blue-200 bg-blue-50/50 p-4 space-y-3"
        >
          <h2 className="text-sm font-semibold text-slate-900">
            Befristung & voraussichtlichen Abgang pflegen (Schutzklasse 1)
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <TextFeld
              label="Befristet bis"
              {...FELD}
              type="date"
              {...planung.feld("befristet_bis")}
              className={DATUM}
            />
            <TextFeld
              label="Voraussichtlicher Abgang"
              {...FELD}
              type="date"
              {...planung.feld("abgang_voraussichtlich")}
              className={DATUM}
            />
            <AuswahlFeld
              label="Abgangssicherheit"
              {...FELD}
              leer="– keine –"
              optionen={["feststehend", "angekündigt", "rechnerisch"]}
              {...planung.feld("abgang_sicherheit")}
              className={LISTE}
            />
            <AuswahlFeld
              label="Abgangsart (sachlich)"
              {...FELD}
              leer="– keine Angabe –"
              optionen={ABGANGSARTEN}
              {...planung.feld("abgang_art")}
              className={LISTE}
            />
          </div>
          <div className="flex items-center gap-2">
            <Knopf
              art="dunkel"
              mass="px-3.5 py-1.5 text-xs font-medium"
              zusatz="disabled:opacity-50"
              type="submit"
              disabled={saving}
            >
              {saving ? "Speichere…" : "Änderungen speichern"}
            </Knopf>
            <Knopf disabled={saving} onClick={schliessePlanungFormular}>Abbrechen</Knopf>
          </div>
        </form>
      )}

      {/* Abgangsvorschau-Simulation (nicht im Druck) */}
      {showAbgangSim && (
        <div className="no-print rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3">
          <h2 className="text-sm font-semibold text-amber-950">
            Simulation: Abgangsvorschau für {blatt.person.kuerzel} ({blatt.person.name})
          </h2>
          <div className="grid gap-4 md:grid-cols-2 text-xs">
            <div>
              <h3 className="font-semibold uppercase tracking-wide text-amber-900">
                Wegfallender Unterricht
              </h3>
              {abgangsvorschau.unterricht.length === 0 ? (
                <p className="mt-1 text-slate-600">Kein Unterricht im Planstand.</p>
              ) : (
                <ul className="mt-1.5 divide-y divide-amber-200 rounded border border-amber-200 bg-white">
                  {abgangsvorschau.unterricht.map((u) => (
                    <li key={u.aufgabe_id} className="flex justify-between px-3 py-2">
                      <span className="font-medium text-slate-900">{u.bezeichnung}</span>
                      <span className="font-mono font-semibold text-red-800">
                        −{formatHours(u.stunden_ch)} Std.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <h3 className="font-semibold uppercase tracking-wide text-amber-900">
                Betroffene Sonderaufgaben ({abgangsvorschau.aufgaben.length})
              </h3>
              {abgangsvorschau.aufgaben.length === 0 ? (
                <p className="mt-1 text-slate-600">Keine Sonderaufgaben im Planstand.</p>
              ) : (
                <ul className="mt-1.5 space-y-2">
                  {abgangsvorschau.aufgaben.map((a) => (
                    <li
                      key={a.aufgabe_id}
                      className={`rounded border p-2.5 ${
                        a.einzelabhaengig_ohne_reserve
                          ? "border-red-300 bg-red-50"
                          : "border-amber-200 bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">{a.bezeichnung}</span>
                        {a.einzelabhaengig_ohne_reserve ? (
                          <span className="rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-semibold text-red-900">
                            ▲ Einzelabhängig ohne Reserve
                          </span>
                        ) : (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                            Reserve / weitere Träger
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-slate-700">
                        Weitere Träger:{" "}
                        <strong>{a.weitere_traeger_labels.join(", ") || "keine"}</strong> · Reserve:{" "}
                        <strong>{a.qualifizierte_reserve_labels.join(", ") || "keine"}</strong>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Zone 1: Kopf & Kopfrechnung */}
      <div className="print-break-inside-avoid rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-sm font-bold text-slate-900">
                {blatt.person.kuerzel}
              </span>
              <h2 className="text-xl font-semibold text-slate-900">
                {nameVorname(blatt.person)}
              </h2>
              {blatt.person.ist_platzhalter && (
                <span className="rounded bg-purple-100 px-2 py-0.5 text-xs font-semibold text-purple-900">
                  Platzhalter-Stelle
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-slate-600">
              {blatt.person.personalgruppe} · Dienstherr: {blatt.person.dienstherr}
              {blatt.person.status ? ` · Status: ${blatt.person.status}` : ""}
              {blatt.person.amt ? ` · Amt: ${blatt.person.amt}` : ""}
            </p>
          </div>
          <div className="text-right text-xs text-slate-600">
            {gespeichertPlanung.befristet_bis && (
              <div>
                Befristet bis: <strong className="font-mono">{formatiereDatumDe(gespeichertPlanung.befristet_bis)}</strong>
              </div>
            )}
            {gespeichertPlanung.abgang_voraussichtlich && gespeichertPlanung.abgang_sicherheit !== "rechnerisch" && (
              <div className="no-print">
                Abgang ({gespeichertPlanung.abgang_sicherheit}):{" "}
                <strong className="font-mono">{formatiereDatumDe(gespeichertPlanung.abgang_voraussichtlich)}</strong>
                {gespeichertPlanung.abgang_art ? ` (${gespeichertPlanung.abgang_art})` : ""}
              </div>
            )}
          </div>
        </div>

        {kr && (
          <div className="rounded border border-slate-200 bg-slate-50 p-3.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Sichtbare Kopfrechnung ({kr.einheit}, Stand {blatt.planstand.halbjahr})
            </div>
            {kr.einheit === "Unterrichtsstunden" ? (
              <div className="mt-2 flex flex-wrap items-baseline justify-between gap-3">
                <div className="font-mono text-sm text-slate-900">
                  {formatHours(kr.umfang_ch)} Pflicht
                  {kopfrechnungText(kr, true)} ={" "}
                  <strong>{formatHours(kr.unterrichtssoll_ch)} Std. Unterrichtssoll</strong>
                </div>
                <div className="font-mono text-sm">
                  Ist: <strong>{formatHours(kr.unterricht_ist_ch + kr.doppelbesetzung_ch)} Std.</strong> ·
                  Saldo:{" "}
                  <strong className={saldoFarbe(kr.saldo_ch)}>{formatHours(kr.saldo_ch, true)} Std.</strong>
                </div>
              </div>
            ) : (
              <div className="mt-1 font-mono text-sm text-slate-900">
                Beschäftigungsumfang: <strong>{formatHours(kr.umfang_ch)} Zeitstunden</strong>
              </div>
            )}

            {blatt.kapazitaeten.length > 1 && (
              <div className="mt-3 border-t border-slate-200 pt-2 text-xs text-slate-700">
                <strong>Zeitscheiben im Halbjahr (Wechsel):</strong>
                <ul className="mt-1 space-y-0.5 font-mono">
                  {blatt.kapazitaeten.map((k) => (
                    <li key={`${k.plan_id}-${k.gilt_ab}`}>
                      {formatiereZeitraumDe(k.gilt_ab, k.gilt_bis)}: Umfang {formatHours(k.umfang_ch)} Std., Erm.{" "}
                      {formatHours(k.ermaessigung_ch)}, Abw. {formatHours(k.abwesenheit_ch)}, Status:{" "}
                      {k.einsatzstatus}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Zone 2: Aktueller Unterricht & Aufgaben */}
      <div className="grid gap-4 lg:grid-cols-2">
        <BlattKarte
          titel={<>Unterrichtseinsatz ({blatt.unterricht.length} Lerngruppen)</>}
          leer={blatt.unterricht.length === 0 && "Kein Unterrichtseinsatz im gewählten Planstand."}
        >
          <div className="overflow-x-auto max-w-full print:overflow-visible">
            <Tabelle
              kopf={["Fach / Gruppe", "Stufe", "Zeitraum / Status", "Qualifikation", ["Deputat", "text-right"]]}
              {...TABELLE}
            >
              {blatt.unterricht.map((u) => {
                const istSpaetererWechsel = !u.wirksam_zum_beginn && u.gilt_ab > blatt.planstand.gilt_ab;
                const istVerdraengt = !u.wirksam_zum_beginn && !istSpaetererWechsel;
                return (
                  <tr
                    key={`${u.lerngruppe_id}-${u.ebene}-${u.gilt_ab}`}
                    className={
                      istVerdraengt
                        ? "no-print bg-slate-50/80 text-slate-500"
                        : istSpaetererWechsel
                          ? "bg-blue-50/40"
                          : ""
                    }
                  >
                    <td className="px-2 py-1.5 font-medium text-slate-900">
                      {u.fach_kuerzel} · {u.bezeichnung}
                      {u.doppelbesetzung && <span className="ml-1 text-slate-500">(Doppelbes.)</span>}
                      {istSpaetererWechsel && (
                        <span className="ml-1.5 rounded bg-blue-100 px-1 py-0.5 text-[10px] font-medium text-blue-900">
                          ab {formatiereDatumDe(u.gilt_ab)}
                        </span>
                      )}
                      {istVerdraengt && (
                        <span className="ml-1.5 rounded bg-slate-200 px-1 py-0.5 text-[10px] font-medium text-slate-700">
                          verdrängt ({u.ebene})
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-slate-600">{u.stufe}</td>
                    <td className="px-2 py-1.5 font-mono text-slate-600">
                      {formatiereZeitraumDe(u.gilt_ab, u.gilt_bis)}
                      <div className="no-print font-sans text-[10px] text-slate-400">{u.ebene}</div>
                    </td>
                    <td className="px-2 py-1.5">
                      <span
                        className={
                          u.rang === "fachfremd"
                            ? "font-semibold text-amber-900"
                            : "text-slate-600"
                        }
                      >
                        {u.rang}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono font-semibold text-slate-900">
                      {formatHours(u.deputat_stunden_ch)}
                    </td>
                  </tr>
                );
              })}
            </Tabelle>
          </div>
        </BlattKarte>

        <BlattKarte
          titel={<>Aufgaben & Funktionen ({blatt.aufgaben.length})</>}
          leer={blatt.aufgaben.length === 0 && "Keine weiteren Aufgaben im gewählten Planstand."}
        >
          <div className="overflow-x-auto max-w-full print:overflow-visible">
            <Tabelle
              kopf={["Aufgabe", "Rolle / Detail", ["Anrechnung", "text-right"]]}
              {...TABELLE}
            >
              {blatt.aufgaben.map((a) => (
                <tr key={a.einsatz_id}>
                  <td className="px-2 py-1.5 font-medium text-slate-900">
                    {a.bezeichnung}
                    {a.gvp_bereich && (
                      <div className="text-[11px] font-normal text-slate-500">{a.gvp_bereich}</div>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-slate-600">
                    {a.rolle}
                    {a.detail ? ` (${a.detail})` : ""}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono text-slate-900">
                    {a.anrechnungsstunden_ch > 0
                      ? `${formatHours(a.anrechnungsstunden_ch)} (${a.anrechnung_aus ?? "Topf"})`
                      : "–"}
                  </td>
                </tr>
              ))}
            </Tabelle>
          </div>
        </BlattKarte>
      </div>

      {/* Zone 3: Formale Qualifikationen & Nachweise (Klasse 1) */}
      <BlattKarte
        titel={<>Formale Qualifikationen & Pflichtnachweise ({blatt.qualifikationen.length})</>}
        leer={blatt.qualifikationen.length === 0 && "Keine formalen Qualifikationen eingetragen."}
      >
        <div className="overflow-x-auto max-w-full print:overflow-visible">
          <Tabelle
            kopf={["Bezeichnung", "Art", "Stufe", "Nachweis", "Gültig bis"]}
            {...TABELLE}
          >
            {blatt.qualifikationen.map((q, i) => (
              <tr key={`${q.qualifikation_id}-${i}`}>
                <td className="px-2 py-1.5 font-medium text-slate-900">{q.bezeichnung}</td>
                <td className="px-2 py-1.5 text-slate-600">{q.art}</td>
                <td className="px-2 py-1.5 text-slate-600">{q.stufe ?? "–"}</td>
                <td className="px-2 py-1.5 text-slate-600">{q.nachweis}</td>
                <td className="px-2 py-1.5 font-mono">
                  {q.gueltig_bis ? (
                    <span
                      className={
                        q.status === "abgelaufen"
                          ? "font-semibold text-red-800"
                          : q.status === "bald_ablaufend"
                            ? "font-semibold text-amber-900"
                            : "text-slate-700"
                      }
                    >
                      {formatiereDatumDe(q.gueltig_bis)}
                    </span>
                  ) : (
                    "unbefristet"
                  )}
                </td>
              </tr>
            ))}
          </Tabelle>
        </div>
      </BlattKarte>

      {/* Einsatzgeschichte (einklappbar, im Druck ausgeblendet) */}
      {blatt.geschichte.length > 1 && (
        <details className="no-print rounded-lg border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-slate-800">
            Einsatzgeschichte über alle Planstände ({blatt.geschichte.length} Halbjahre)
          </summary>
          <div className="mt-3 divide-y divide-slate-100 text-xs">
            {blatt.geschichte.map((g) => (
              <div key={g.plan_id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                <div>
                  <strong className="font-mono text-slate-900">{g.halbjahr}</strong>{" "}
                  <span className="text-slate-500">({g.art})</span>
                  {g.einsatz_je_fach.length > 0 && (
                    <span className="ml-2 text-slate-700">
                      Unterricht:{" "}
                      {g.einsatz_je_fach.map((e) => `${e.kuerzel} ${formatHours(e.stunden_ch)}`).join(" · ")}
                    </span>
                  )}
                  {g.aufgaben.length > 0 && (
                    <span className="ml-2 text-slate-600">
                      · Aufgaben: {g.aufgaben.map((a) => a.bezeichnung).join(", ")}
                    </span>
                  )}
                </div>
                <span className="font-mono font-semibold text-slate-900">
                  {formatHours(g.unterricht_ist_ch)} Std.
                </span>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Zone 4: Rückmeldungen, Selbstauskunft (Kl. 2, nur lesend) & Vereinbarungen (Kl. 3) – nie im Klasse-1-Druck */}
      <PersonenblattStufe4Panel
        personId={blatt.person.person_id}
        planId={blatt.planstand.plan_id}
        selbstauskunftAktiv={Boolean(blatt.selbstauskunft_aktiv)}
        wuensche={blatt.wuensche ?? []}
        selbstQualifikationen={blatt.selbst_qualifikationen ?? []}
        rueckmeldungen={blatt.rueckmeldungen ?? []}
        initialVereinbarungen={initialVereinbarungen}
        aufgabenOptionen={aufgabenOptionen}
        schreibgeschuetzt={schreibgeschuetzt}
        heute={druckDatum}
      />

      {/* Rückmeldezeile nur im Ausdruck für die stille Kontrolle */}
      <div className="hidden print-only mt-6 border-t border-slate-400 pt-3 text-xs text-slate-700">
        <p>
          <strong>Hinweis zur stillen Kontrolle:</strong> Bitte prüfen Sie Ihre Unterrichtsstunden, Aufgaben
          und Qualifikationen. Bei Unstimmigkeiten geben Sie der Schulleitung bitte eine kurze sachliche
          Rückmeldung – bitte tragen Sie keine Gründe für Ermäßigungen oder Abwesenheiten ein.
        </p>
      </div>
    </div>
  );
}
