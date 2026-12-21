"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatHours } from "@fachwerk/schema/client";
import type { HalbjahrDiffDaten, VarianteVergleichDaten } from "@fachwerk/fach";

interface VarianteOption {
  plan_id: string;
  bezeichnung: string;
  anzahl_deltas: number;
}

interface LerngruppeOption {
  lerngruppe_id: string;
  label: string;
  wochenstunden_ch: number;
  gilt_in: string;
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

function HalbjahrDiffBox({ titel, diff }: { titel: string; diff: HalbjahrDiffDaten }) {
  const hatAenderungen =
    diff.betroffene_personen.length > 0 ||
    diff.betroffene_faecher.length > 0 ||
    diff.geloeste_konflikte.length > 0 ||
    diff.neue_konflikte.length > 0;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
        <h3 className="text-sm font-semibold text-slate-900">
          {titel} ({diff.halbjahr})
        </h3>
        <span className="text-xs text-slate-500">
          {diff.betroffene_personen.length} Personen · {diff.betroffene_faecher.length} Fach-Stufen ·{" "}
          {diff.geloeste_konflikte.length} gelöst / {diff.neue_konflikte.length} neu
        </span>
      </div>

      {!hatAenderungen ? (
        <p className="text-xs text-slate-500">Keine Auswirkung in diesem Halbjahr.</p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
              Lehrkräfte ({diff.betroffene_personen.length})
            </h4>
            {diff.betroffene_personen.length === 0 ? (
              <p className="text-xs text-slate-500">Keine geänderten Deputatssalden.</p>
            ) : (
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-1.5">Person</th>
                    <th className="px-2 py-1.5 text-right">Soll</th>
                    <th className="px-2 py-1.5 text-right">Ist alt → neu</th>
                    <th className="px-2 py-1.5 text-right">Saldo alt → neu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {diff.betroffene_personen.map((p) => (
                    <tr key={p.person_id}>
                      <td className="px-2 py-1.5 font-medium text-slate-900">
                        <span className="font-mono font-semibold">{p.kuerzel}</span> {p.name}
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">{formatHours(p.soll_ch)}</td>
                      <td className="px-2 py-1.5 text-right font-mono">
                        {formatHours(p.alt_ist_ch)} → <strong>{formatHours(p.neu_ist_ch)}</strong>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono">
                        {formatHours(p.alt_saldo_ch, true)} →{" "}
                        <strong
                          className={
                            Math.abs(p.neu_saldo_ch) < Math.abs(p.alt_saldo_ch)
                              ? "text-emerald-800"
                              : "text-amber-900"
                          }
                        >
                          {formatHours(p.neu_saldo_ch, true)}
                        </strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="space-y-3">
            {diff.betroffene_faecher.length > 0 && (
              <div>
                <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                  Fächer ({diff.betroffene_faecher.length})
                </h4>
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2 py-1.5">Fach / Stufe</th>
                      <th className="px-2 py-1.5 text-right">Ist alt → neu</th>
                      <th className="px-2 py-1.5 text-right">Fachfremd</th>
                      <th className="px-2 py-1.5 text-right">Unbesetzt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {diff.betroffene_faecher.map((f) => (
                      <tr key={f.aufgabe_id}>
                        <td className="px-2 py-1.5 font-medium text-slate-900">
                          {f.fach_bezeichnung} ({f.stufe})
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {formatHours(f.alt_ist_ch)} → {formatHours(f.neu_ist_ch)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {formatHours(f.alt_fachfremd_ch)} → {formatHours(f.neu_fachfremd_ch)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono">
                          {formatHours(f.alt_unbesetzt_ch)} → {formatHours(f.neu_unbesetzt_ch)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="space-y-2 text-xs">
              <div>
                <span className="font-semibold text-emerald-900">
                  Gelöste Punkte ({diff.geloeste_konflikte.length}):
                </span>
                {diff.geloeste_konflikte.length === 0 ? (
                  <span className="ml-1 text-slate-500">keine</span>
                ) : (
                  <ul className="mt-1 list-disc pl-5 text-emerald-900">
                    {diff.geloeste_konflikte.map((k, i) => (
                      <li key={i}>{k.text}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <span className="font-semibold text-amber-950">
                  Neu entstandene Punkte ({diff.neue_konflikte.length}):
                </span>
                {diff.neue_konflikte.length === 0 ? (
                  <span className="ml-1 text-slate-500">keine</span>
                ) : (
                  <ul className="mt-1 list-disc pl-5 text-amber-950">
                    {diff.neue_konflikte.map((k, i) => (
                      <li key={i}>{k.text}</li>
                    ))}
                  </ul>
                )}
              </div>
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
  hj1Range,
  hj2Range,
  varianten,
  vergleich,
  lerngruppen,
  personen,
}: {
  planId: string;
  planHalbjahr: string;
  basisVersion: number;
  hj1Range: { ab: string; bis: string };
  hj2Range: { ab: string; bis: string } | null;
  varianten: VarianteOption[];
  vergleich: VarianteVergleichDaten | null;
  lerngruppen: LerngruppeOption[];
  personen: PersonOption[];
}) {
  const router = useRouter();
  const [neuName, setNeuName] = useState("");
  const [lgId, setLgId] = useState(lerngruppen[0]?.lerngruppe_id ?? "");
  const [neuPersonId, setNeuPersonId] = useState(personen[0]?.person_id ?? "");
  // P0-1: Standard-Zeitraum = tatsächlicher Zeitraum der Zuteilung (Ganzjahr bei gilt_in='beide')
  const [zeitraumModus, setZeitraumModus] = useState<"zuteilung" | "hj1" | "hj2">("zuteilung");
  const [begruendung, setBegruendung] = useState("");
  const [confirmBasisGeaendert, setConfirmBasisGeaendert] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const selectedLg = lerngruppen.find((l) => l.lerngruppe_id === lgId);

  function resolveSelectedRange(): { ab: string; bis: string } {
    if (zeitraumModus === "hj1") return hj1Range;
    if (zeitraumModus === "hj2" && hj2Range) return hj2Range;
    if (selectedLg) return { ab: selectedLg.aktuell_gilt_ab, bis: selectedLg.aktuell_gilt_bis };
    return hj1Range;
  }

  async function handleCreateVariante(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch("/api/varianten", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ basis_plan_id: planId, bezeichnung: neuName }),
      });
      const data = (await res.json()) as { ok?: boolean; variante_plan_id?: string; error?: string };
      if (!res.ok || !data.variante_plan_id) {
        setMsg({ type: "err", text: data.error || "Variante konnte nicht angelegt werden." });
        return;
      }
      setNeuName("");
      router.push(
        `/varianten?plan=${encodeURIComponent(planId)}&variante=${encodeURIComponent(data.variante_plan_id)}`,
      );
      router.refresh();
    } catch {
      setMsg({ type: "err", text: "Netzwerkfehler." });
    } finally {
      setBusy(false);
    }
  }

  async function handleAddDelta(e: React.FormEvent) {
    e.preventDefault();
    if (!vergleich || !selectedLg || !neuPersonId) return;
    const range = resolveSelectedRange();
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/varianten/${encodeURIComponent(vergleich.variante_plan_id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "delta_hinzufuegen",
          lerngruppe_id: selectedLg.lerngruppe_id,
          person_id: neuPersonId,
          ersetzt_person_id: selectedLg.aktuell_person_id,
          gilt_ab: range.ab,
          gilt_bis: range.bis,
          wochenstunden_ch: selectedLg.wochenstunden_ch,
          deputat_stunden_ch: selectedLg.wochenstunden_ch,
          begruendung: begruendung.trim() || null,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Änderung konnte nicht gespeichert werden." });
        return;
      }
      setBegruendung("");
      setMsg({ type: "ok", text: `Delta-Änderung (${range.ab} bis ${range.bis}) zur Variante hinzugefügt.` });
      router.refresh();
    } catch {
      setMsg({ type: "err", text: "Netzwerkfehler." });
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveDelta(aenderungId: string) {
    if (!vergleich) return;
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/varianten/${encodeURIComponent(vergleich.variante_plan_id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aktion: "delta_entfernen", aenderung_id: aenderungId }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setMsg({ type: "err", text: data.error || "Entfernen fehlgeschlagen." });
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyVariante() {
    if (!vergleich || vergleich.hauptplan_konflikte_anzahl > 0) return;
    if (
      !window.confirm(
        `Alle ${vergleich.deltas.length} Änderungen aus „${vergleich.variante_bezeichnung}“ atomar in den Hauptplan ${planHalbjahr} übernehmen? Vorab wird automatisch ein Sicherungspunkt (VACUUM INTO) angelegt.`,
      )
    ) {
      return;
    }
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/varianten/${encodeURIComponent(vergleich.variante_plan_id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "uebernehmen",
          erwartete_basis_version: basisVersion,
          bestaetige_basis_aenderung: confirmBasisGeaendert,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        angewandte_deltas?: number;
        backup_datei?: string;
        error?: string;
      };
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "Übernahme fehlgeschlagen." });
        return;
      }
      setMsg({
        type: "ok",
        text: `${data.angewandte_deltas} Änderungen in den Hauptplan übernommen (Vorab-Backup: ${data.backup_datei}).`,
      });
      router.push(`/varianten?plan=${encodeURIComponent(planId)}`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleDiscardVariante() {
    if (!vergleich) return;
    if (!window.confirm(`Variante „${vergleich.variante_bezeichnung}“ unwiderruflich verwerfen?`)) {
      return;
    }
    setMsg(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/varianten/${encodeURIComponent(vergleich.variante_plan_id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aktion: "verwerfen" }),
      });
      if (!res.ok) {
        const data = (await res.json()) as { error?: string };
        setMsg({ type: "err", text: data.error || "Verwerfen fehlgeschlagen." });
        return;
      }
      router.push(`/varianten?plan=${encodeURIComponent(planId)}`);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const activeRange = resolveSelectedRange();

  return (
    <div className="space-y-5">
      {msg && (
        <div
          role={msg.type === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-3 text-sm ${
            msg.type === "err"
              ? "border-red-300 bg-red-50 text-red-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
          }`}
        >
          {msg.text}
        </div>
      )}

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
                      href={`/varianten?plan=${encodeURIComponent(planId)}&variante=${encodeURIComponent(v.plan_id)}`}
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

        <form onSubmit={handleCreateVariante} className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900">Neue Delta-Variante anlegen</h2>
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
              <button
                type="button"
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
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleDiscardVariante}
                className="rounded border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 disabled:opacity-50"
              >
                Variante verwerfen
              </button>
            </div>
          </div>

          {vergleich.basis_geaendert_seit_erstellung && (
            <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-2">
              <p>
                <strong>Hauptplan seit Varianten-Anlage verändert (R1):</strong> Die Variante wurde auf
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
              Mindestens eine Delta-Zeile passt nicht mehr zum aktuellen Hauptplan (z. B. weil die ersetzte
              Lehrkraft dort inzwischen geändert wurde). Bitte die markierte Zeile entfernen und neu anlegen.
            </div>
          )}

          {/* 1. Gespeicherte Deltas + Test-Änderung hinzufügen */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Enthaltene Delta-Änderungen ({vergleich.deltas.length})
            </h3>
            {vergleich.deltas.length === 0 ? (
              <p className="text-xs text-slate-500">Diese Variante enthält noch keine Änderungen.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2.5 py-2">Lerngruppe</th>
                      <th className="px-2.5 py-2">Umbesetzung</th>
                      <th className="px-2.5 py-2">Zeitraum</th>
                      <th className="px-2.5 py-2 text-right">Deputat</th>
                      <th className="px-2.5 py-2">Begründung / Status</th>
                      <th className="px-2.5 py-2 text-right">Aktion</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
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
                          {d.gilt_ab}–{d.gilt_bis}
                        </td>
                        <td className="px-2.5 py-2 text-right font-mono">
                          {formatHours(d.deputat_stunden_ch)} Std.
                        </td>
                        <td className="px-2.5 py-2 text-slate-600">
                          {d.hauptplan_konflikt ? (
                            <span className="font-semibold text-red-900">{d.konflikt_text}</span>
                          ) : (
                            (d.begruendung ?? "–")
                          )}
                        </td>
                        <td className="px-2.5 py-2 text-right">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRemoveDelta(d.aenderung_id)}
                            className="text-red-700 hover:underline"
                          >
                            Entfernen
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Neue Umbesetzung in dieser Variante testen */}
            {lerngruppen.length > 0 && personen.length > 0 && (
              <form onSubmit={handleAddDelta} className="border-t border-slate-100 pt-3 space-y-2.5">
                <div className="text-xs font-semibold text-slate-700">
                  Umbesetzung in dieser Variante durchspielen:
                </div>
                <div className="grid gap-2 md:grid-cols-4 text-xs">
                  <select
                    value={lgId}
                    onChange={(e) => setLgId(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5 md:col-span-2"
                  >
                    {lerngruppen.map((l) => (
                      <option key={l.lerngruppe_id} value={l.lerngruppe_id}>
                        {l.label} ({formatHours(l.wochenstunden_ch)} Std., aktuell:{" "}
                        {l.aktuell_person_kuerzel ?? "unbesetzt"})
                      </option>
                    ))}
                  </select>
                  <select
                    value={neuPersonId}
                    onChange={(e) => setNeuPersonId(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  >
                    {personen.map((p) => (
                      <option key={p.person_id} value={p.person_id}>
                        {p.kuerzel} – {p.name}
                      </option>
                    ))}
                  </select>
                  <select
                    value={zeitraumModus}
                    onChange={(e) => setZeitraumModus(e.target.value as typeof zeitraumModus)}
                    aria-label="Geltungszeitraum der Umbesetzung"
                    className="rounded border border-slate-300 bg-white px-2 py-1.5"
                  >
                    <option value="zuteilung">
                      Gesamte Zuteilung ({selectedLg?.aktuell_gilt_ab}–{selectedLg?.aktuell_gilt_bis})
                    </option>
                    <option value="hj1">
                      Nur 1. HJ ({hj1Range.ab}–{hj1Range.bis})
                    </option>
                    {hj2Range && (
                      <option value="hj2">
                        Nur 2. HJ / Wechsel ab {hj2Range.ab}
                      </option>
                    )}
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="text"
                    value={begruendung}
                    onChange={(e) => setBegruendung(e.target.value)}
                    placeholder="Kurzbegründung (optional)"
                    className="flex-1 min-w-52 rounded border border-slate-300 px-2.5 py-1.5"
                  />
                  <span className="font-mono text-[11px] text-slate-500">
                    Zeitraum: {activeRange.ab} bis {activeRange.bis}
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
