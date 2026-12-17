"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { WunschRichtung, WunschSichtbarkeit } from "@fachwerk/portal-paket";
import type { MeinPersonenblattAnsicht } from "@/lib/portal-store";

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

export function MeinPersonenblattClient({
  initialBlatt,
  demoAktiv,
  demoPersonen,
}: {
  initialBlatt: MeinPersonenblattAnsicht;
  demoAktiv: boolean;
  demoPersonen: Array<{ person_id: string; kuerzel: string; name: string; vorname: string }>;
}) {
  const router = useRouter();
  const [blatt, setBlatt] = useState<MeinPersonenblattAnsicht>(initialBlatt);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Karte 1: Unstimmigkeit melden
  const [rmOpen, setRmOpen] = useState(false);
  const [rmTyp, setRmTyp] = useState("kapazitaet");
  const [rmBezug, setRmBezug] = useState("Unterrichtssoll");
  const [rmText, setRmText] = useState("");

  // Karte 3: Wunsch anlegen (Privacy by Default: "nur Schulleitung")
  const [wZielTyp, setWZielTyp] = useState<"fach" | "aufgabe" | "lerngruppe" | "qualifikation">("fach");
  const [wZielId, setWZielId] = useState(initialBlatt.kataloge.faecher[0]?.fach_id ?? "");
  const [wRichtung, setWRichtung] = useState<WunschRichtung>("übernehmen");
  const [wStufe, setWStufe] = useState<"" | "Sek I" | "Sek II">("");
  const [wStdVon, setWStdVon] = useState("");
  const [wStdBis, setWStdBis] = useState("");
  const [wText, setWText] = useState("");
  const [wSichtbar, setWSichtbar] = useState<WunschSichtbarkeit>("nur Schulleitung");

  // Karte 3: Selbst gemeldete Kenntnis (Privacy by Default: "nur Schulleitung")
  const [qId, setQId] = useState(initialBlatt.kataloge.qualifikationen[0]?.qualifikation_id ?? "");
  const [qSichtbar, setQSichtbar] = useState<WunschSichtbarkeit>("nur Schulleitung");

  async function postMe(body: Record<string, unknown>, okText: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/me", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; blatt?: MeinPersonenblattAnsicht; error?: string };
      if (!res.ok || !json.ok || !json.blatt) {
        setMsg({ type: "err", text: json.error || "Speichern fehlgeschlagen." });
        return false;
      }
      setBlatt(json.blatt);
      setMsg({ type: "ok", text: okText });
      return true;
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
    await fetch("/api/logout", { method: "POST" });
    await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => {});
    router.push("/login");
    router.refresh();
  }

  async function handleSwitchDemoPerson(nextPersonId: string) {
    if (!nextPersonId || nextPersonId === blatt.person.person_id) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ person_id: nextPersonId }),
      });
      if (!res.ok) return;
      const meRes = await fetch("/api/me");
      const meJson = (await meRes.json()) as { ok?: boolean; blatt?: MeinPersonenblattAnsicht };
      if (meJson.ok && meJson.blatt) {
        setBlatt(meJson.blatt);
        setMsg({
          type: "ok",
          text: `Demo-Ansicht gewechselt zu ${meJson.blatt.person.kuerzel} (${meJson.blatt.person.name}).`,
        });
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleSendRueckmeldung(e: React.FormEvent) {
    e.preventDefault();
    const ok = await postMe(
      {
        aktion: "rueckmeldung_senden",
        bezug_typ: rmTyp,
        bezug_id: rmBezug.trim() || rmTyp,
        text_inhalt: rmText,
      },
      "Rückmeldung gespeichert – wird beim nächsten Abgleich an die Schulleitung übertragen.",
    );
    if (ok) {
      setRmText("");
      setRmOpen(false);
    }
  }

  async function handleSaveWunsch(e: React.FormEvent) {
    e.preventDefault();
    const heute = new Date().toISOString().slice(0, 10);
    const stdVonCh = wStdVon.trim() ? Math.round(Number(wStdVon.replace(",", ".")) * 100) : null;
    const stdBisCh = wStdBis.trim() ? Math.round(Number(wStdBis.replace(",", ".")) * 100) : null;
    const ok = await postMe(
      {
        aktion: "wunsch_speichern",
        daten: {
          fach_id: wZielTyp === "fach" ? wZielId : null,
          aufgabe_id: wZielTyp === "aufgabe" ? wZielId : null,
          lerngruppe_id: wZielTyp === "lerngruppe" ? wZielId : null,
          qualifikation_id: wZielTyp === "qualifikation" ? wZielId : null,
          richtung: wRichtung,
          stufe: wStufe || null,
          stunden_von_ch: Number.isFinite(stdVonCh) ? stdVonCh : null,
          stunden_bis_ch: Number.isFinite(stdBisCh) ? stdBisCh : null,
          text_inhalt: wText.trim() || null,
          erfasst_am: heute,
          verfaellt_am: addTwoYears(heute),
          sichtbar_fuer: wSichtbar,
        },
      },
      "Wunsch gespeichert – wird beim nächsten Abgleich übertragen.",
    );
    if (ok) {
      setWText("");
      setWStdVon("");
      setWStdBis("");
      setWSichtbar("nur Schulleitung");
    }
  }

  async function handleDeleteWunsch(wunschId: string) {
    await postMe(
      { aktion: "wunsch_loeschen", wunsch_id: wunschId },
      "Wunsch zur endgültigen Löschung vorgemerkt (wird beim nächsten Abgleich im Kern vollständig gelöscht).",
    );
  }

  async function handleAddSelbstQual(e: React.FormEvent) {
    e.preventDefault();
    if (!qId) return;
    const ok = await postMe(
      { aktion: "qual_speichern", qualifikation_id: qId, sichtbar_fuer: qSichtbar },
      "Selbst gemeldete Kenntnis gespeichert – wird beim nächsten Abgleich übertragen.",
    );
    if (ok) {
      setQSichtbar("nur Schulleitung");
    }
  }

  async function handleDeleteSelbstQual(id: string) {
    await postMe(
      { aktion: "qual_loeschen", id },
      "Selbst gemeldete Kenntnis entfernt.",
    );
  }

  async function handleConfirmVereinbarung(vereinbarungId: string) {
    await postMe(
      { aktion: "vereinbarung_bestaetigen", vereinbarung_id: vereinbarungId },
      "Bestätigung gespeichert – wird beim nächsten Abgleich an den Kern übertragen.",
    );
  }

  const p = blatt.person;
  const kr = p.kopfrechnung;
  const formaleQuals = p.qualifikationen.filter((q) => q.erfasst_quelle !== "Selbstauskunft");
  const selbstQuals = p.qualifikationen.filter((q) => q.erfasst_quelle === "Selbstauskunft");

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Demo-Leiste (nur im doppelt verriegelten Übungsbetrieb) */}
      {demoAktiv && (
        <div className="border-b-2 border-amber-400 bg-amber-100 px-4 py-2 text-xs text-amber-950">
          <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2">
            <div>
              <strong>ÜBUNGS- &amp; DEMOBETRIEB:</strong> Fiktive Musterschuldaten – Sie testen die echte
              Lehrkräfte-Sicht.
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="demo-person-switch" className="font-medium">
                Demo-Person wechseln:
              </label>
              <select
                id="demo-person-switch"
                disabled={busy}
                value={p.person_id}
                onChange={(e) => handleSwitchDemoPerson(e.target.value)}
                className="rounded border border-amber-400 bg-white px-2 py-1 text-xs font-medium text-slate-900"
              >
                {demoPersonen.map((dp) => (
                  <option key={dp.person_id} value={dp.person_id}>
                    {dp.kuerzel} – {dp.name}
                    {dp.vorname ? `, ${dp.vorname}` : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Reduzierte Kopfzeile (kein Schulleitungsmenü!) */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-blue-800">
              {blatt.schulname} · Mein Personenblatt
            </div>
            <h1 className="text-lg font-semibold text-slate-900">
              <span className="mr-1.5 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-sm">{p.kuerzel}</span>
              {p.name}
              {p.vorname ? `, ${p.vorname}` : ""}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="text-right">
              <div className="text-slate-600">
                Stand der Daten: <strong className="font-mono text-slate-900">{blatt.stand}</strong> ·{" "}
                {blatt.planstand.halbjahr} ({blatt.planstand.art})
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

      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        {/* N-6: Sichtbarer Hinweis für die Lehrkraft, falls eine frühere Eingabe in Quarantäne isoliert wurde */}
        {blatt.quarantaene_anzahl > 0 && (
          <div role="alert" className="rounded-lg border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-950">
            <strong>Hinweis zur Übermittlung:</strong> {blatt.quarantaene_anzahl}{" "}
            {blatt.quarantaene_anzahl === 1 ? "frühere Eingabe konnte" : "frühere Eingaben konnten"} wegen eines
            technischen Formatfehlers nicht an den Kern übermittelt werden (Quarantäne). Bitte prüfen Sie Ihre Angaben
            unten und erfassen Sie fehlende Einträge bei Bedarf neu.
          </div>
        )}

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

        {/* KARTE 1: Daten prüfen & Unstimmigkeit melden */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">1. Daten prüfen &amp; Unstimmigkeit melden</h2>
              <p className="text-xs text-slate-600">
                {p.personalgruppe} · Dienstherr: {p.dienstherr}
                {p.status ? ` · ${p.status}` : ""}
                {p.amt ? ` · ${p.amt}` : ""}
                {p.befristet_bis ? ` · Befristet bis ${p.befristet_bis}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRmOpen((prev) => !prev)}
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
              onSubmit={handleSendRueckmeldung}
              className="rounded-lg border border-blue-200 bg-blue-50/50 p-4 space-y-3 text-xs"
            >
              <div className="font-semibold text-blue-950">Unstimmigkeit an die Schulleitung melden</div>
              <p className="text-[11px] text-slate-700">
                Bitte beschreiben Sie kurz und sachlich, welche Angabe nicht stimmt.{" "}
                <strong>Bitte tragen Sie hier keine Gründe für Ermäßigungen oder Abwesenheiten ein.</strong>
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Betroffener Bereich</span>
                  <select
                    value={rmTyp}
                    onChange={(e) => setRmTyp(e.target.value)}
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="kapazitaet">Stundenumfang / Kapazität</option>
                    <option value="unterricht">Unterrichtseinsatz / Lerngruppe</option>
                    <option value="aufgabe">Aufgabe / Anrechnung</option>
                    <option value="qualifikation">Qualifikation / Nachweis</option>
                    <option value="stammdaten">Stammdaten</option>
                    <option value="sonstiges">Sonstiges</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block font-medium text-slate-700">Stichwort / Bezug</span>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={rmBezug}
                    onChange={(e) => setRmBezug(e.target.value)}
                    placeholder="z. B. Kurs 7a Chemie oder Pflichtstundenzahl"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="block font-medium text-slate-700">Sachlicher Hinweis</span>
                <textarea
                  required
                  minLength={3}
                  maxLength={800}
                  rows={2}
                  value={rmText}
                  onChange={(e) => setRmText(e.target.value)}
                  placeholder="z. B. Meine Anrechnung für die Sammlungsleitung beträgt 2,0 statt 1,0 Stunden."
                  className="w-full rounded border border-slate-300 bg-white p-2"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="rounded bg-blue-800 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
              >
                Meldung speichern
              </button>
            </form>
          )}

          {p.rueckmeldungen.length > 0 && (
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Status Ihrer Meldungen ({p.rueckmeldungen.length})
              </div>
              <ul className="space-y-1.5 text-xs">
                {p.rueckmeldungen.map((r) => {
                  const statusLabel =
                    r.status === "offen"
                      ? "Offen (bei der Schulleitung)"
                      : r.status === "im_svws_berichtigen"
                        ? "Wird im SVWS berichtigt"
                        : r.status === "im_werkzeug_berichtigt"
                          ? "Im Werkzeug berichtigt"
                          : "Angabe stimmt";
                  return (
                    <li key={r.rueckmeldung_id} className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {r.bezug_typ} ({r.bezug_id})
                        </span>
                        <span className="rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-700 border border-slate-200">
                          {statusLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-700">{r.text_inhalt}</p>
                      {r.antwort_text && (
                        <p className="mt-1 text-emerald-900">
                          <strong>Antwort:</strong> {r.antwort_text}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        {/* KARTE 2: Meine Einsätze, Aufgaben & Vereinbarungen */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">2. Meine Einsätze, Aufgaben &amp; Vereinbarungen</h2>

          <div className="grid gap-4 md:grid-cols-2 text-xs">
            <div>
              <h3 className="font-semibold uppercase tracking-wide text-slate-500">
                Unterricht ({p.unterricht.length} Lerngruppen)
              </h3>
              {p.unterricht.length === 0 ? (
                <p className="mt-2 text-slate-500">Kein Unterrichtseinsatz im aktuellen Stand.</p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-100 rounded border border-slate-200">
                  {p.unterricht.map((u, idx) => (
                    <li key={`${u.lerngruppe_id}-${idx}`} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <span className="font-semibold text-slate-900">{u.bezeichnung}</span>{" "}
                        <span className="text-slate-500">
                          ({u.fach_kuerzel} · {u.stufe || u.jahrgang})
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-slate-800">
                        {formatStd(u.deputat_stunden_ch)} Std.
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <h3 className="font-semibold uppercase tracking-wide text-slate-500">
                Aufgaben außerhalb des Unterrichts ({p.aufgaben.length})
              </h3>
              {p.aufgaben.length === 0 ? (
                <p className="mt-2 text-slate-500">Keine Sonderaufgaben eingetragen.</p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-100 rounded border border-slate-200">
                  {p.aufgaben.map((a) => (
                    <li key={a.einsatz_id} className="flex items-center justify-between px-3 py-2">
                      <div>
                        <div className="font-semibold text-slate-900">{a.bezeichnung}</div>
                        <div className="text-[11px] text-slate-500">
                          {a.rolle}
                          {a.endet_am ? ` · endet ${a.endet_am}` : ""}
                        </div>
                      </div>
                      <span className="font-mono font-semibold text-slate-800">
                        {a.anrechnungsstunden_ch > 0 ? `${formatStd(a.anrechnungsstunden_ch)} Std.` : "–"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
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
                      {q.gueltig_bis ? ` · bis ${q.gueltig_bis}` : ""})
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
                          onClick={() => handleConfirmVereinbarung(v.vereinbarung_id)}
                          className="rounded bg-emerald-700 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          Vereinbarung bestätigen
                        </button>
                      )}
                    </div>
                    <p className="text-slate-800">{v.ziel}</p>
                    <div className="text-[11px] text-slate-600">
                      Gespräch: {v.gespraech_am}
                      {v.termin ? ` · Termin: ${v.termin}` : ""}
                      {v.ruecksprache_bis ? ` · Rücksprache-Hinweis bis ${v.ruecksprache_bis}` : ""}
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
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteWunsch(w.wunsch_id)}
                            className="rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-50"
                          >
                            Endgültig löschen
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {selbstQuals.length > 0 && (
                    <ul className="flex flex-wrap gap-2">
                      {selbstQuals.map((q) => (
                        <li
                          key={q.id}
                          className="inline-flex items-center gap-2 rounded border border-amber-200 bg-white px-2.5 py-1"
                        >
                          <span className="font-medium text-slate-900">{q.bezeichnung}</span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteSelbstQual(q.id)}
                            className="text-red-800 hover:underline"
                          >
                            Entfernen
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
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
                            <span className="font-mono">{w.verfaellt_am}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteWunsch(w.wunsch_id)}
                          className="rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-50"
                        >
                          Endgültig löschen
                        </button>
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
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Art des Ziels</span>
                    <select
                      value={wZielTyp}
                      onChange={(e) => {
                        const next = e.target.value as "fach" | "aufgabe" | "lerngruppe" | "qualifikation";
                        setWZielTyp(next);
                        if (next === "fach") setWZielId(blatt.kataloge.faecher[0]?.fach_id ?? "");
                        else if (next === "aufgabe") setWZielId(blatt.kataloge.aufgaben[0]?.aufgabe_id ?? "");
                        else if (next === "lerngruppe") setWZielId(blatt.kataloge.lerngruppen[0]?.lerngruppe_id ?? "");
                        else setWZielId(blatt.kataloge.qualifikationen[0]?.qualifikation_id ?? "");
                      }}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="fach">Unterrichtsfach</option>
                      <option value="aufgabe">Sonderaufgabe / GVP</option>
                      <option value="lerngruppe">Bestimmte Lerngruppe</option>
                      <option value="qualifikation">Fortbildung / Qualifikation</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Ziel</span>
                    <select
                      required
                      value={wZielId}
                      onChange={(e) => setWZielId(e.target.value)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      {wZielTyp === "fach" &&
                        blatt.kataloge.faecher.map((f) => (
                          <option key={f.fach_id} value={f.fach_id}>
                            {f.bezeichnung} ({f.kuerzel})
                          </option>
                        ))}
                      {wZielTyp === "aufgabe" &&
                        blatt.kataloge.aufgaben.map((a) => (
                          <option key={a.aufgabe_id} value={a.aufgabe_id}>
                            {a.bezeichnung}
                          </option>
                        ))}
                      {wZielTyp === "lerngruppe" &&
                        blatt.kataloge.lerngruppen.map((l) => (
                          <option key={l.lerngruppe_id} value={l.lerngruppe_id}>
                            {l.bezeichnung} ({l.fach_kuerzel}, Jg. {l.jahrgang})
                          </option>
                        ))}
                      {wZielTyp === "qualifikation" &&
                        blatt.kataloge.qualifikationen.map((q) => (
                          <option key={q.qualifikation_id} value={q.qualifikation_id}>
                            {q.bezeichnung}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Richtung</span>
                    <select
                      value={wRichtung}
                      onChange={(e) => setWRichtung(e.target.value as WunschRichtung)}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="übernehmen">übernehmen</option>
                      <option value="weiterführen">weiterführen</option>
                      <option value="abgeben">abgeben</option>
                      <option value="fortbilden">fortbilden</option>
                    </select>
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Stufe (optional)</span>
                    <select
                      value={wStufe}
                      onChange={(e) => setWStufe(e.target.value as "" | "Sek I" | "Sek II")}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="">– offen –</option>
                      <option value="Sek I">Sek I</option>
                      <option value="Sek II">Sek II</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Stunden von (optional)</span>
                    <input
                      type="text"
                      value={wStdVon}
                      onChange={(e) => setWStdVon(e.target.value)}
                      placeholder="z. B. 12"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block font-medium text-slate-700">Stunden bis (optional)</span>
                    <input
                      type="text"
                      value={wStdBis}
                      onChange={(e) => setWStdBis(e.target.value)}
                      placeholder="z. B. 18"
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="block font-medium text-slate-700">Kurzer Hinweis (optional)</span>
                  <input
                    type="text"
                    maxLength={500}
                    value={wText}
                    onChange={(e) => setWText(e.target.value)}
                    placeholder="z. B. Gerne wieder einen Grundkurs in der EF."
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                </label>

                {/* Explizite Radio-Auswahl für Sichtbarkeit (Privacy by Default!) */}
                <fieldset className="space-y-1.5">
                  <legend className="font-medium text-slate-700">Wer darf diesen Wunsch sehen?</legend>
                  <div className="flex flex-wrap gap-3">
                    {(
                      [
                        { value: "nur Schulleitung", label: "🔒 Nur Schulleitung (Standard)" },
                        { value: "auch Aufgabenplanung", label: "👥 Auch Aufgabenplanung" },
                        { value: "auch die eigene Fachschaft", label: "📘 Auch die eigene Fachschaft" },
                      ] as const
                    ).map((opt) => (
                      <label
                        key={opt.value}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded border px-2.5 py-1.5 ${
                          wSichtbar === opt.value
                            ? "border-indigo-500 bg-white font-semibold text-indigo-950"
                            : "border-slate-300 bg-white/70 text-slate-700"
                        }`}
                      >
                        <input
                          type="radio"
                          name="sichtbar_fuer"
                          value={opt.value}
                          checked={wSichtbar === opt.value}
                          onChange={() => setWSichtbar(opt.value)}
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <button
                  type="submit"
                  disabled={busy || !wZielId}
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
                {selbstQuals.length > 0 && (
                  <ul className="flex flex-wrap gap-2">
                    {selbstQuals.map((q) => (
                      <li
                        key={q.id}
                        className="inline-flex items-center gap-2 rounded border border-indigo-200 bg-indigo-50/50 px-2.5 py-1"
                      >
                        <span className="font-medium text-slate-900">{q.bezeichnung}</span>
                        {q.sichtbar_fuer && (
                          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-600 border border-indigo-200">
                            {q.sichtbar_fuer}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDeleteSelbstQual(q.id)}
                          className="text-red-800 hover:underline"
                        >
                          Entfernen
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <form onSubmit={handleAddSelbstQual} className="flex flex-wrap items-center gap-2">
                  <select
                    value={qId}
                    onChange={(e) => setQId(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {blatt.kataloge.qualifikationen.map((q) => (
                      <option key={q.qualifikation_id} value={q.qualifikation_id}>
                        {q.bezeichnung} ({q.art})
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Sichtbarkeit der Kenntnis"
                    value={qSichtbar}
                    onChange={(e) => setQSichtbar(e.target.value as WunschSichtbarkeit)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    <option value="nur Schulleitung">🔒 Nur Schulleitung (Standard)</option>
                    <option value="auch Aufgabenplanung">👥 Auch Aufgabenplanung</option>
                    <option value="auch die eigene Fachschaft">📘 Auch die eigene Fachschaft</option>
                  </select>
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
