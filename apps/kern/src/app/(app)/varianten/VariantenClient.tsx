"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { HalbjahrDiffDaten, VarianteVergleichDaten } from "@fachwerk/fach";
import { Meldung, Tabelle, type Statusmeldung } from "@/components/ui";
import { Auswahl, Knopf } from "@/components/ui-formular";
import { ersetzeIsoDatenDe, formatiereDatumDe, formatiereZeitraumDe, mitKomma } from "@/lib/anzeige";
import { sendeJson } from "@/lib/api-client";
import { rechts } from "../uv/uv-bausteine";

interface VarianteOption {
  plan_id: string;
  bezeichnung: string;
  anzahl_deltas: number;
}

interface LerngruppeOption {
  lerngruppe_id: string;
  label: string;
  wochenstunden_ch: number;
  aktuell_person_id: string | null;
  aktuell_person_kuerzel: string | null;
  aktuell_gilt_ab: string;
  aktuell_gilt_bis: string;
}

interface PersonOption {
  person_id: string;
  kuerzel: string;
  name: string;
}

const DIFF_TITEL = "text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5";
const DIFF_NAME = "px-2 py-1.5 font-medium text-slate-900";
const DIFF_ZAHL = "px-2 py-1.5 text-right font-mono";

function Konfliktpunkte({ titel, farbe, punkte }: { titel: string; farbe: string; punkte: { text: string }[] }) {
  return (
    <div>
      <span className={`font-semibold ${farbe}`}>
        {titel} ({punkte.length}):
      </span>
      {punkte.length === 0 ? (
        <span className="ml-1 text-slate-500">keine</span>
      ) : (
        <ul className={`mt-1 list-disc pl-5 ${farbe}`}>
          {punkte.map((k, i) => (
            <li key={i}>{ersetzeIsoDatenDe(mitKomma(k.text))}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HalbjahrDiffBox({ titel, diff }: { titel: string; diff: HalbjahrDiffDaten }) {
  const { betroffene_personen, betroffene_faecher, geloeste_konflikte, neue_konflikte } = diff;
  const hatAenderungen = [betroffene_personen, betroffene_faecher, geloeste_konflikte, neue_konflikte].some(
    (liste) => liste.length > 0,
  );

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <h3 className="text-sm font-semibold text-slate-900">
          {titel} ({diff.halbjahr})
        </h3>
        <span className="text-xs text-slate-500">
          {betroffene_personen.length} Personen · {betroffene_faecher.length} Fach-Stufen ·{" "}
          {geloeste_konflikte.length} gelöst / {neue_konflikte.length} neu
        </span>
      </div>

      {!hatAenderungen ? (
        <p className="text-xs text-slate-500">Keine Auswirkung in diesem Halbjahr.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="min-w-0">
            <h4 className={DIFF_TITEL}>Lehrkräfte ({betroffene_personen.length})</h4>
            {betroffene_personen.length === 0 ? (
              <p className="text-xs text-slate-500">Keine geänderten Deputatssalden.</p>
            ) : (
              <div className="overflow-x-auto">
                <Tabelle
                  zelle="px-2 py-1.5"
                  kopf={["Person", ...rechts("Soll", "Ist alt → neu", "Saldo alt → neu")]}
                >
                  {betroffene_personen.map((p) => (
                    <tr key={p.person_id}>
                      <td className={DIFF_NAME}>
                        <span className="font-mono font-semibold">{p.kuerzel}</span> {p.name}
                      </td>
                      <td className={DIFF_ZAHL}>{formatHours(p.soll_ch)}</td>
                      <td className={DIFF_ZAHL}>
                        {formatHours(p.alt_ist_ch)} → <strong>{formatHours(p.neu_ist_ch)}</strong>
                      </td>
                      <td className={DIFF_ZAHL}>
                        {formatHours(p.alt_saldo_ch, true)} →{" "}
                        <strong
                          className={
                            Math.abs(p.neu_saldo_ch) < Math.abs(p.alt_saldo_ch) ? "text-emerald-800" : "text-amber-900"
                          }
                        >
                          {formatHours(p.neu_saldo_ch, true)}
                        </strong>
                      </td>
                    </tr>
                  ))}
                </Tabelle>
              </div>
            )}
          </div>

          <div className="min-w-0 space-y-3">
            {betroffene_faecher.length > 0 && (
              <div>
                <h4 className={DIFF_TITEL}>Fächer ({betroffene_faecher.length})</h4>
                <div className="overflow-x-auto">
                  <Tabelle
                    zelle="px-2 py-1.5"
                    kopf={["Fach / Stufe", ...rechts("Ist alt → neu", "Fachfremd", "Unbesetzt")]}
                  >
                    {betroffene_faecher.map((f) => (
                      <tr key={f.aufgabe_id}>
                        <td className={DIFF_NAME}>{f.fach_bezeichnung} ({f.stufe})</td>
                        {[
                          [f.alt_ist_ch, f.neu_ist_ch],
                          [f.alt_fachfremd_ch, f.neu_fachfremd_ch],
                          [f.alt_unbesetzt_ch, f.neu_unbesetzt_ch],
                        ].map(([alt = 0, neu = 0], i) => (
                          <td key={i} className={DIFF_ZAHL}>{formatHours(alt)} → {formatHours(neu)}</td>
                        ))}
                      </tr>
                    ))}
                  </Tabelle>
                </div>
              </div>
            )}

            <div className="space-y-2 text-xs">
              <Konfliktpunkte titel="Gelöste Punkte" farbe="text-emerald-900" punkte={geloeste_konflikte} />
              <Konfliktpunkte titel="Neu entstandene Punkte" farbe="text-amber-950" punkte={neue_konflikte} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function VariantenClient({
  planId,
  planHalbjahr,
  basisVersion,
  planRange,
  hj1Range,
  hj2Range,
  anlegenGesperrtHinweis = null,
  varianten,
  vergleich,
  lerngruppen,
  personen,
}: {
  planId: string;
  planHalbjahr: string;
  basisVersion: number;
  planRange: { ab: string; bis: string };
  hj1Range: { ab: string; bis: string } | null;
  hj2Range: { ab: string; bis: string } | null;
  anlegenGesperrtHinweis?: string | null;
  varianten: VarianteOption[];
  vergleich: VarianteVergleichDaten | null;
  lerngruppen: LerngruppeOption[];
  personen: PersonOption[];
}) {
  const router = useRouter();
  const [neuName, setNeuName] = useState("");
  const [umbesetzung, setUmbesetzung] = useState({
    lgId: lerngruppen[0]?.lerngruppe_id ?? "",
    personId: personen[0]?.person_id ?? "",
    // P0-1: Standard-Zeitraum = tatsächlicher Zeitraum der Zuteilung (Ganzjahr bei gilt_in='beide')
    zeitraum: "zuteilung" as "zuteilung" | "hj1" | "hj2",
    begruendung: "",
  });
  const setze = (teil: Partial<typeof umbesetzung>) => setUmbesetzung((prev) => ({ ...prev, ...teil }));
  const [confirmBasisGeaendert, setConfirmBasisGeaendert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Statusmeldung | null>(null);

  // Beim Wechsel auf eine andere Variante nur die variantenbezogenen Eingaben zurücksetzen (Meldung nach Übernahme/Verwerfen bleibt sichtbar)
  const varianteKey = vergleich?.variante_plan_id ?? null;
  const vorigeVarianteRef = useRef(varianteKey);
  useEffect(() => {
    if (vorigeVarianteRef.current === varianteKey) return;
    vorigeVarianteRef.current = varianteKey;
    setConfirmBasisGeaendert(false);
    setUmbesetzung({
      lgId: lerngruppen[0]?.lerngruppe_id ?? "",
      personId: personen[0]?.person_id ?? "",
      zeitraum: "zuteilung",
      begruendung: "",
    });
  }, [varianteKey, lerngruppen, personen]);

  const selectedLg = lerngruppen.find((l) => l.lerngruppe_id === umbesetzung.lgId);
  const zuteilungRange = selectedLg
    ? { ab: selectedLg.aktuell_gilt_ab, bis: selectedLg.aktuell_gilt_bis }
    : (hj1Range ?? hj2Range ?? planRange);
  const activeRange = {
    zuteilung: zuteilungRange,
    hj1: hj1Range ?? zuteilungRange,
    hj2: hj2Range ?? zuteilungRange,
  }[umbesetzung.zeitraum];
  const planUrl = `/varianten?plan=${encodeURIComponent(planId)}`;

  /** Schreibt an die Varianten-API; `pfad` ist leer (Anlegen) oder „/<Variante>“. */
  async function sende<T>(pfad: string, body: object, fallback: string, nachErfolg?: (daten: T) => void) {
    setMsg(null);
    setBusy(true);
    const r = await sendeJson<T>(`/api/varianten${pfad}`, body, { fallback });
    setBusy(false);
    if (!r.ok) {
      setMsg({ type: "err", text: r.error });
      return;
    }
    nachErfolg?.(r.data);
    router.refresh();
  }
  const variantePfad = vergleich ? `/${encodeURIComponent(vergleich.variante_plan_id)}` : "";

  function handleCreateVariante(e: React.FormEvent) {
    e.preventDefault();
    void sende<{ variante_plan_id: string }>(
      "",
      { basis_plan_id: planId, bezeichnung: neuName },
      "Variante konnte nicht angelegt werden.",
      (daten) => {
        setNeuName("");
        router.push(`${planUrl}&variante=${encodeURIComponent(daten.variante_plan_id)}`);
      },
    );
  }

  function handleAddDelta(e: React.FormEvent) {
    e.preventDefault();
    if (!vergleich || !selectedLg || !umbesetzung.personId) return;
    void sende(
      variantePfad,
      {
        aktion: "delta_hinzufuegen",
        lerngruppe_id: selectedLg.lerngruppe_id,
        person_id: umbesetzung.personId,
        ersetzt_person_id: selectedLg.aktuell_person_id,
        gilt_ab: activeRange.ab,
        gilt_bis: activeRange.bis,
        wochenstunden_ch: selectedLg.wochenstunden_ch,
        deputat_stunden_ch: selectedLg.wochenstunden_ch,
        begruendung: umbesetzung.begruendung.trim() || null,
      },
      "Änderung konnte nicht gespeichert werden.",
      () => {
        setze({ begruendung: "" });
        setMsg({
          type: "ok",
          text: `Änderung (${formatiereZeitraumDe(activeRange.ab, activeRange.bis)}) zur Variante hinzugefügt.`,
        });
      },
    );
  }

  function handleApplyVariante() {
    if (!vergleich || vergleich.hauptplan_konflikte_anzahl > 0) return;
    if (
      !window.confirm(
        `Alle ${vergleich.deltas.length} Änderungen aus „${vergleich.variante_bezeichnung}“ in den Hauptplan ${planHalbjahr} übernehmen? Vorher wird automatisch eine Sicherung angelegt.`,
      )
    ) {
      return;
    }
    void sende<{ angewandte_deltas: number; backup_datei: string }>(
      variantePfad,
      {
        aktion: "uebernehmen",
        erwartete_basis_version: basisVersion,
        bestaetige_basis_aenderung: confirmBasisGeaendert,
      },
      "Übernahme fehlgeschlagen.",
      (daten) => {
        setMsg({
          type: "ok",
          text: `${daten.angewandte_deltas} Änderungen in den Hauptplan übernommen (Sicherung vorab: ${daten.backup_datei}).`,
        });
        router.push(planUrl);
      },
    );
  }

  function handleDiscardVariante() {
    if (!vergleich) return;
    if (!window.confirm(`Variante „${vergleich.variante_bezeichnung}“ unwiderruflich verwerfen?`)) return;
    void sende(variantePfad, { aktion: "verwerfen" }, "Verwerfen fehlgeschlagen.", () => {
      setMsg({ type: "ok", text: `Variante „${vergleich.variante_bezeichnung}“ verworfen.` });
      router.push(planUrl);
    });
  }

  return (
    <div className="space-y-5">
      <Meldung msg={msg} />

      {/* Varianten-Auswahl & Neue Variante anlegen */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Arbeitsvarianten für {planHalbjahr} ({varianten.length})
          </h2>
          {varianten.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">
              Noch keine Arbeitsvariante vorhanden. Legen Sie rechts eine Variante an, um Umbesetzungen
              gefahrlos gegen den Hauptplan zu vergleichen.
            </p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-xs">
              {varianten.map((v) => {
                const active = vergleich?.variante_plan_id === v.plan_id;
                return (
                  <li key={v.plan_id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <span className="font-semibold text-slate-900">{v.bezeichnung}</span>
                      <span className="ml-2 text-slate-500">({v.anzahl_deltas} Änderungen)</span>
                    </div>
                    <Link
                      href={`${planUrl}&variante=${encodeURIComponent(v.plan_id)}`}
                      className={`rounded px-2.5 py-1 font-medium ${
                        active
                          ? "bg-purple-800 text-white"
                          : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {active ? "Ausgewählt" : "Vergleichen"}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {anlegenGesperrtHinweis ? (
          <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-2 text-xs text-amber-950">
            <h2 className="text-sm font-semibold">Neue Variante nicht möglich</h2>
            <p>{anlegenGesperrtHinweis}</p>
          </div>
        ) : (
          <form onSubmit={handleCreateVariante} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900">Neue Variante anlegen</h2>
            <p className="text-xs text-slate-600">
              Eine Variante speichert ausschließlich Abweichungen vom Hauptplan und verändert diesen erst bei
              ausdrücklicher Übernahme.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                required
                minLength={2}
                value={neuName}
                onChange={(e) => setNeuName(e.target.value)}
                placeholder="z. B. Entlastung Chemie / Alternative Q1"
                aria-label="Name der neuen Variante"
                className="flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Anlegen
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Aktiver Variantenvergleich */}
      {!vergleich && varianten.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
          Wählen Sie oben eine Arbeitsvariante über „Vergleichen“ aus (oder im Stand-Wähler der Kopfzeile),
          um den Vergleich mit dem Hauptplan zu öffnen.
        </div>
      )}

      {vergleich && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-purple-300 bg-purple-50 p-4">
            <div>
              <h2 className="text-base font-semibold text-purple-950">
                Vergleich: „{vergleich.variante_bezeichnung}“ gegen Hauptplan {vergleich.basis_halbjahr}
                {vergleich.partner_vergleich ? ` & ${vergleich.partner_vergleich.halbjahr}` : ""}
              </h2>
              <p className="mt-0.5 text-xs text-purple-900">
                {vergleich.deltas.length} Änderungen · Vergleich und Übernahme nutzen dieselbe Rechenlogik
                inkl. zeitlicher Teilung bei Halbjahreswechseln.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Knopf
                disabled={
                  busy ||
                  vergleich.deltas.length === 0 ||
                  vergleich.hauptplan_konflikte_anzahl > 0 ||
                  (vergleich.basis_geaendert_seit_erstellung && !confirmBasisGeaendert)
                }
                onClick={handleApplyVariante}
                className="rounded bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                Änderungen in Hauptplan übernehmen
              </Knopf>
              <Knopf
                disabled={busy}
                onClick={handleDiscardVariante}
                className="rounded border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                Variante verwerfen
              </Knopf>
            </div>
          </div>

          {vergleich.basis_geaendert_seit_erstellung && (
            <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-2">
              <p>
                <strong>Hauptplan seit dem Anlegen der Variante geändert:</strong> Die Variante wurde auf
                Hauptplan-Version {vergleich.basis_erstellt_version} erstellt; aktueller Stand ist Version{" "}
                {vergleich.basis_aktuell_version}. Bitte prüfen Sie den aktuellen Vergleich vor der Übernahme.
              </p>
              <label className="inline-flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={confirmBasisGeaendert}
                  onChange={(e) => setConfirmBasisGeaendert(e.target.checked)}
                />
                <span>Vergleich gegen aktuellen Hauptplan geprüft – Übernahme trotzdem freigeben</span>
              </label>
            </div>
          )}

          {vergleich.hauptplan_konflikte_anzahl > 0 && (
            <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-950">
              <strong>Übernahme gesperrt – Konflikt mit Hauptplan ({vergleich.hauptplan_konflikte_anzahl}):</strong>{" "}
              Mindestens eine Änderung passt nicht mehr zum aktuellen Hauptplan (z. B. weil die ersetzte
              Lehrkraft dort inzwischen geändert wurde). Bitte die markierte Zeile entfernen und neu anlegen.
            </div>
          )}

          {/* 1. Gespeicherte Deltas + Test-Änderung hinzufügen */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Enthaltene Änderungen ({vergleich.deltas.length})
            </h3>
            {vergleich.deltas.length === 0 ? (
              <p className="text-xs text-slate-500">Diese Variante enthält noch keine Änderungen.</p>
            ) : (
              <div className="overflow-x-auto">
                <Tabelle
                  zelle="px-2.5 py-2"
                  kopf={[
                    "Lerngruppe",
                    "Umbesetzung",
                    "Zeitraum",
                    ...rechts("Deputat"),
                    "Begründung / Status",
                    ...rechts("Aktion"),
                  ]}
                >
                  {vergleich.deltas.map((d) => (
                    <tr key={d.aenderung_id} className={d.hauptplan_konflikt ? "bg-red-50" : ""}>
                      <td className="px-2.5 py-2 font-medium text-slate-900">
                        <span className="font-mono text-slate-500 mr-1.5">{d.fach_kuerzel}</span>
                        {d.lerngruppe_bezeichnung}
                      </td>
                      <td className="px-2.5 py-2 font-mono">
                        {d.alt_person_kuerzel ?? "unbesetzt"} → <strong>{d.neu_person_kuerzel ?? "unbesetzt"}</strong>
                      </td>
                      <td className="px-2.5 py-2 font-mono text-slate-600">
                        {formatiereZeitraumDe(d.gilt_ab, d.gilt_bis)}
                      </td>
                      <td className="px-2.5 py-2 text-right font-mono">
                        {formatHours(d.deputat_stunden_ch)} Std.
                      </td>
                      <td className="px-2.5 py-2 text-slate-600">
                        {d.hauptplan_konflikt ? (
                          <span className="font-semibold text-red-900">
                            {d.konflikt_text ? ersetzeIsoDatenDe(mitKomma(d.konflikt_text)) : ""}
                          </span>
                        ) : (
                          (d.begruendung ?? "–")
                        )}
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        <Knopf
                          disabled={busy}
                          onClick={() =>
                            void sende(
                              variantePfad,
                              { aktion: "delta_entfernen", aenderung_id: d.aenderung_id },
                              "Entfernen fehlgeschlagen.",
                            )
                          }
                          className="text-red-700 hover:underline"
                        >
                          Entfernen
                        </Knopf>
                      </td>
                    </tr>
                  ))}
                </Tabelle>
              </div>
            )}

            {/* Neue Umbesetzung in dieser Variante testen */}
            {lerngruppen.length > 0 && personen.length > 0 && (
              <form onSubmit={handleAddDelta} className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">
                  Umbesetzung in dieser Variante durchspielen:
                </div>
                <div className="grid gap-2 md:grid-cols-4 text-xs">
                  <Auswahl
                    aria-label="Lerngruppe"
                    value={umbesetzung.lgId}
                    onChange={(e) => setze({ lgId: e.target.value })}
                    optionen={lerngruppen.map(
                      (l) =>
                        [
                          l.lerngruppe_id,
                          `${l.label} (${formatHours(l.wochenstunden_ch)} Std., aktuell: ${l.aktuell_person_kuerzel ?? "unbesetzt"})`,
                        ] as const,
                    )}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 md:col-span-2"
                  />
                  <Auswahl
                    aria-label="Neue Lehrkraft"
                    value={umbesetzung.personId}
                    onChange={(e) => setze({ personId: e.target.value })}
                    optionen={personen.map((p) => [p.person_id, `${p.kuerzel} – ${p.name}`] as const)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                  <Auswahl
                    aria-label="Geltungszeitraum der Umbesetzung"
                    value={umbesetzung.zeitraum}
                    onChange={(e) => setze({ zeitraum: e.target.value as "zuteilung" | "hj1" | "hj2" })}
                    optionen={[
                      [
                        "zuteilung",
                        `Gesamte Zuteilung (${formatiereZeitraumDe(selectedLg?.aktuell_gilt_ab, selectedLg?.aktuell_gilt_bis)})`,
                      ] as const,
                      ...(hj1Range
                        ? [["hj1", `Nur 1. HJ (${formatiereZeitraumDe(hj1Range.ab, hj1Range.bis)})`] as const]
                        : []),
                      ...(hj2Range
                        ? [["hj2", `Nur 2. HJ / Wechsel ab ${formatiereDatumDe(hj2Range.ab)}`] as const]
                        : []),
                    ]}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="text"
                    value={umbesetzung.begruendung}
                    onChange={(e) => setze({ begruendung: e.target.value })}
                    placeholder="Kurzbegründung (optional)"
                    aria-label="Kurzbegründung"
                    className="flex-1 min-w-52 rounded border border-slate-300 px-2.5 py-1.5"
                  />
                  <span className="font-mono text-[11px] text-slate-500">
                    Zeitraum: {formatiereZeitraumDe(activeRange.ab, activeRange.bis)}
                  </span>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded border border-purple-300 bg-purple-50 px-3 py-1.5 text-xs font-medium text-purple-950 hover:bg-purple-100 disabled:opacity-50"
                  >
                    Änderung in Variante testen
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* 2. Auswirkung auf Basis-Halbjahr */}
          <HalbjahrDiffBox titel="Auswirkung Basis-Halbjahr" diff={vergleich} />

          {/* 3. Auswirkung auf Partner-Halbjahr im Jahrespaar (P0-1) */}
          {vergleich.partner_vergleich && (
            <HalbjahrDiffBox titel="Auswirkung Partner-Halbjahr (Jahrespaar)" diff={vergleich.partner_vergleich} />
          )}
        </div>
      )}
    </div>
  );
}
