"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { lokalesDatumAusZeitstempelDe } from "@fachwerk/portal-paket/client";
import { formatHours } from "@fachwerk/schema/client";
import type { PersonenblattDaten, VereinbarungDetailRec } from "@fachwerk/fach";
import { Meldung } from "@/components/ui";
import { AuswahlFeld, Knopf, Marke, TextBereich, TextFeld, type Farbe } from "@/components/ui-formular";
import { formatiereDatumDe } from "@/lib/anzeige";
import { useAktion, useFormular } from "@/lib/formular";

const UNTERSTUETZUNG_OPTIONEN = [
  "Einarbeitung im Tandem",
  "Fortbildung",
  "Entlastung",
  "erweiterte Verantwortung",
  "Klärung",
] as const;

const VEREINBARUNG_STATUS = ["offen", "erreicht", "beendet"];

const RUECKMELDUNG_STATUS: Record<string, [Farbe, string]> = {
  offen: ["gelb", "Offen"],
  im_svws_berichtigen: ["blau", "Wird im SVWS berichtigt"],
  im_werkzeug_berichtigt: ["gruen", "Im Werkzeug berichtigt"],
};
const ANGABE_STIMMT: [Farbe, string] = ["dunkelgrau", "Angabe stimmt"];

const FELD = { rahmen: "block min-w-0 space-y-1", beschriftung: "block font-medium text-slate-700" };
const DATUM = { ...FELD, type: "date", className: "w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 font-mono" };
const LISTE = "w-full min-w-0 max-w-full rounded border border-slate-300 px-2 py-1.5";
const ANTWORT = "w-full min-w-0 max-w-full rounded border border-slate-300 bg-white px-2 py-1";

export function PersonenblattStufe4Panel({
  personId,
  planId,
  selbstauskunftAktiv,
  wuensche,
  selbstQualifikationen = [],
  rueckmeldungen,
  initialVereinbarungen,
  aufgabenOptionen,
  schreibgeschuetzt,
  heute,
}: {
  personId: string;
  planId: string;
  selbstauskunftAktiv: boolean;
  wuensche: NonNullable<PersonenblattDaten["wuensche"]>;
  selbstQualifikationen?: NonNullable<PersonenblattDaten["selbst_qualifikationen"]>;
  rueckmeldungen: NonNullable<PersonenblattDaten["rueckmeldungen"]>;
  initialVereinbarungen: VereinbarungDetailRec[];
  aufgabenOptionen: Array<{ aufgabe_id: string; bezeichnung: string; art: string }>;
  schreibgeschuetzt: boolean;
  heute: string;
}) {
  const router = useRouter();
  const [vereinbarungen, setVereinbarungen] = useState<VereinbarungDetailRec[]>(initialVereinbarungen);
  const [formOpen, setFormOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [editVersion, setEditVersion] = useState<number | undefined>(undefined);
  const leereVereinbarung = {
    aufgabe_id: aufgabenOptionen[0]?.aufgabe_id ?? "",
    ziel: "",
    unterstuetzung: UNTERSTUETZUNG_OPTIONEN[0] as string,
    termin: "",
    status: "offen",
    gespraech_am: heute,
    ruecksprache_bis: "",
  };
  const vf = useFormular(leereVereinbarung);

  const [antwortId, setAntwortId] = useState<string | null>(null);
  const antwort = useFormular({ status: "im_svws_berichtigen", antwort_text: "" });

  const { busy, msg, sende } = useAktion();

  function startNewVereinbarung() {
    setEditId(null);
    setEditVersion(undefined);
    vf.setze(leereVereinbarung);
    setFormOpen(true);
  }

  function startEditVereinbarung(v: VereinbarungDetailRec) {
    setEditId(v.vereinbarung_id);
    setEditVersion(v.version);
    vf.setze({
      aufgabe_id: v.aufgabe_id,
      ziel: v.ziel,
      unterstuetzung: v.unterstuetzung,
      termin: v.termin ?? "",
      status: VEREINBARUNG_STATUS.includes(v.status) ? v.status : "offen",
      gespraech_am: v.gespraech_am,
      ruecksprache_bis: v.ruecksprache_bis ?? "",
    });
    setFormOpen(true);
  }

  async function handleSaveVereinbarung(e: React.FormEvent) {
    e.preventDefault();
    await sende<{ bestaetigung_zurueckgesetzt?: boolean; vereinbarungen?: VereinbarungDetailRec[] }>(
      "/api/vereinbarungen",
      {
        ...(editId ? { vereinbarung_id: editId, expected_version: editVersion } : {}),
        person_id: personId,
        ...vf.werte,
        termin: vf.werte.termin.trim() || null,
        ruecksprache_bis: vf.werte.ruecksprache_bis.trim() || null,
      },
      {
        fallback: "Speichern fehlgeschlagen.",
        erfolg: (json) =>
          json.bestaetigung_zurueckgesetzt
            ? "Vereinbarung geändert. Die Bestätigung der Lehrkraft wurde automatisch zurückgesetzt und muss im Portal neu bestätigt werden."
            : "Vereinbarung gespeichert (wartet nach Portal-Abgleich auf Bestätigung der Lehrkraft).",
        danach: (json) => {
          if (json.vereinbarungen) setVereinbarungen(json.vereinbarungen);
          setFormOpen(false);
          router.refresh();
        },
      },
    );
  }

  function handleDeleteVereinbarung(vid: string) {
    return sende("/api/vereinbarungen", { vereinbarung_id: vid }, {
      method: "DELETE",
      fallback: "Löschen fehlgeschlagen.",
      erfolg: "Vereinbarung gelöscht.",
      danach: () => {
        setVereinbarungen((prev) => prev.filter((v) => v.vereinbarung_id !== vid));
        router.refresh();
      },
    });
  }

  async function handleAnswerRueckmeldung(e: React.FormEvent) {
    e.preventDefault();
    if (!antwortId) return;
    await sende<{ svws_berichtigung_id?: string | null }>(
      "/api/rueckmeldungen",
      { rueckmeldung_id: antwortId, ...antwort.werte, plan_id: planId },
      {
        fallback: "Antwort konnte nicht gespeichert werden.",
        erfolg: (json) =>
          json.svws_berichtigung_id
            ? "Rückmeldung beantwortet und automatisch in die Sekretariatsliste „Im SVWS zu berichtigen“ aufgenommen."
            : "Rückmeldung beantwortet (Status wird beim nächsten Portal-Abgleich sichtbar).",
        danach: () => {
          setAntwortId(null);
          antwort.setze({ antwort_text: "" });
          router.refresh();
        },
      },
    );
  }

  return (
    <div className="no-print space-y-6">
      <Meldung msg={msg} />

      {/* Rückmeldungen (4-Stationen-Ablauf, Schutzklasse 1) */}
      <div id="rueckmeldungen" className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="min-w-0 text-sm font-semibold uppercase tracking-wide text-slate-500">
            Rückmeldungen aus dem Lehrkräfte-Portal ({rueckmeldungen.length})
          </h3>
          <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
            Schutzklasse 1 · 4-Stationen-Ablauf
          </span>
        </div>
        {rueckmeldungen.length === 0 ? (
          <p className="text-xs text-slate-500">Keine gemeldeten Unstimmigkeiten für diese Person.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {rueckmeldungen.map((r) => {
              const [farbe, label] = RUECKMELDUNG_STATUS[r.status] ?? ANGABE_STIMMT;
              return (
                <li key={r.rueckmeldung_id} className="py-2.5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 grow basis-48 break-words">
                      <Marke farbe={farbe}>{label}</Marke>{" "}
                      <strong className="text-slate-900">{r.bezug_typ}</strong> ({r.bezug_id}) ·{" "}
                      <span className="font-mono text-slate-500">
                        {formatiereDatumDe(lokalesDatumAusZeitstempelDe(r.erstellt_am))}
                      </span>
                      <p className="mt-1 text-slate-800">{r.text_inhalt}</p>
                      {r.antwort_text && (
                        <p className="mt-1 rounded bg-slate-50 px-2 py-1 text-slate-700">
                          <strong>Antwort Schulleitung:</strong> {r.antwort_text}
                        </p>
                      )}
                    </div>
                    {!schreibgeschuetzt && (
                      <Knopf
                        mass="px-2.5 py-1 text-[11px] font-medium"
                        onClick={() => {
                          setAntwortId(antwortId === r.rueckmeldung_id ? null : r.rueckmeldung_id);
                          antwort.setze({ antwort_text: r.antwort_text ?? "" });
                        }}
                      >
                        {antwortId === r.rueckmeldung_id ? "Schließen" : "Beantworten"}
                      </Knopf>
                    )}
                  </div>

                  {antwortId === r.rueckmeldung_id && (
                    <form onSubmit={handleAnswerRueckmeldung} className="rounded border border-blue-200 bg-blue-50/50 p-3 space-y-2">
                      <div className="grid gap-2 sm:grid-cols-3">
                        <AuswahlFeld
                          label="Entscheidung"
                          {...FELD}
                          optionen={[
                            ["im_svws_berichtigen", "Wird im SVWS berichtigt (→ Sekretariat)"],
                            ["im_werkzeug_berichtigt", "Im Werkzeug berichtigt"],
                            ["bestaetigt", "Angabe stimmt"],
                          ]}
                          {...antwort.feld("status")}
                          className={ANTWORT}
                        />
                        <TextFeld
                          label="Kurze Antwort an die Lehrkraft"
                          rahmen="block min-w-0 space-y-1 sm:col-span-2"
                          beschriftung="block font-medium text-slate-700"
                          type="text"
                          required
                          maxLength={600}
                          {...antwort.feld("antwort_text")}
                          placeholder="z. B. Übernehmen wir mit dem nächsten SVWS-Abgleich."
                          className={ANTWORT}
                        />
                      </div>
                      {antwort.werte.status === "im_svws_berichtigen" && (
                        <p className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
                          <strong>Hinweis (Schutzklasse 1):</strong> Dieser Antworttext erscheint auf der
                          Sekretariatsliste „Im SVWS zu berichtigen“ – bitte nur sachliche Angaben, keine sensiblen
                          Gründe eintragen.
                        </p>
                      )}
                      <Knopf
                        art="blau"
                        mass="px-3 py-1 text-xs font-semibold"
                        zusatz="disabled:opacity-50"
                        type="submit"
                        disabled={busy}
                      >
                        Antwort speichern
                      </Knopf>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Wünsche (Schutzklasse 2 – strikt NUR wenn selbstauskunft_aktiv === true, streng schreibgeschützt für SL!) */}
      {selbstauskunftAktiv && (
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/30 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-indigo-950">
              Selbstauskunft / Wünsche ({wuensche.length})
            </h3>
            <span className="rounded bg-indigo-100 px-2 py-0.5 text-[11px] font-semibold text-indigo-950">
              Schutzklasse 2 · Nur lesend (ausschließlich im Portal durch die Lehrkraft bearbeitbar)
            </span>
          </div>
          {wuensche.length === 0 ? (
            <p className="text-xs text-slate-600">Keine aktiven Wünsche hinterlegt.</p>
          ) : (
            <ul className="divide-y divide-indigo-100 rounded border border-indigo-200 bg-white text-xs">
              {wuensche.map((w) => (
                <li key={w.wunsch_id} className="px-3 py-2.5 flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 grow basis-48 break-words">
                    <div className="font-semibold text-slate-900">
                      {w.richtung}: {w.ziel_label}
                      {w.stufe ? ` (${w.stufe}${w.jahrgang ? ` · Jg. ${w.jahrgang}` : ""})` : ""}
                    </div>
                    {w.text_inhalt && <p className="mt-0.5 text-slate-700">{w.text_inhalt}</p>}
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {w.stunden_von_ch != null || w.stunden_bis_ch != null
                        ? `Umfang: ${w.stunden_von_ch != null ? formatHours(w.stunden_von_ch) : "?"}–${
                            w.stunden_bis_ch != null ? formatHours(w.stunden_bis_ch) : "?"
                          } Std. · `
                        : ""}
                      {w.ab_halbjahr ? `ab ${w.ab_halbjahr} · ` : ""}
                      Verfällt am {formatiereDatumDe(w.verfaellt_am)}
                    </div>
                  </div>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                    Sichtbar: {w.sichtbar_fuer}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {/* P0-1 & P2-32: Selbst gemeldete Kenntnisse getrennt von formalen Pflichtnachweisen (Zone 3) */}
          <div className="border-t border-indigo-200/70 pt-3 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-indigo-950">
              Selbst gemeldete Kenntnisse &amp; Erfahrungen ({selbstQualifikationen.length})
            </h4>
            {selbstQualifikationen.length === 0 ? (
              <p className="text-xs text-slate-600">Keine freiwillig gemeldeten Kenntnisse hinterlegt.</p>
            ) : (
              <ul className="flex flex-wrap gap-2 text-xs">
                {selbstQualifikationen.map((q) => (
                  <li
                    key={q.id}
                    className="rounded border border-indigo-200 bg-white px-2.5 py-1 text-slate-800"
                  >
                    <strong>{q.bezeichnung}</strong>{" "}
                    <span className="text-slate-500">
                      ({q.art} · Sichtbar: {q.sichtbar_fuer})
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Vereinbarungen (Schutzklasse 3 – Zwei-Seiten-Bestätigung) */}
      <div id="vereinbarungen" className="rounded-lg border border-amber-200 bg-amber-50/30 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-amber-950">
              Vereinbarungen ({vereinbarungen.length})
            </h3>
            <p className="text-[11px] text-slate-600">
              Schutzklasse 3 · Nur für Schulleitung &amp; betroffene Lehrkraft sichtbar · Zwei-Seiten-Bestätigung (jede
              inhaltliche Änderung setzt die Lehrkraft-Bestätigung automatisch zurück).
            </p>
          </div>
          {!schreibgeschuetzt && (
            <Knopf art="dunkel" onClick={startNewVereinbarung}>+ Vereinbarung anlegen</Knopf>
          )}
        </div>

        {formOpen && !schreibgeschuetzt && (
          <form onSubmit={handleSaveVereinbarung} className="rounded border border-amber-300 bg-white p-4 space-y-3 text-xs">
            <div className="font-semibold text-slate-900">
              {editId ? "Vereinbarung bearbeiten (Bestätigung wird bei Inhaltsänderung zurückgesetzt)" : "Neue Vereinbarung"}
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <AuswahlFeld
                label="Aufgabe / Bezug"
                {...FELD}
                optionen={aufgabenOptionen.map((a) => [a.aufgabe_id, `${a.bezeichnung} (${a.art})`] as const)}
                required
                {...vf.feld("aufgabe_id")}
                className={LISTE}
              />
              <AuswahlFeld
                label="Unterstützung"
                {...FELD}
                optionen={UNTERSTUETZUNG_OPTIONEN}
                {...vf.feld("unterstuetzung")}
                className={LISTE}
              />
              <AuswahlFeld
                label="Status"
                {...FELD}
                optionen={VEREINBARUNG_STATUS}
                {...vf.feld("status")}
                className={LISTE}
              />
              <TextFeld label="Gesprächsdatum" {...DATUM} required {...vf.feld("gespraech_am")} />
              <TextFeld label="Termin (optional)" {...DATUM} {...vf.feld("termin")} />
              <TextFeld label="Neutraler Hinweis „Rücksprache bis“" {...DATUM} {...vf.feld("ruecksprache_bis")} />
            </div>
            <TextBereich
              label="Ziel (sachliche Beschreibung)"
              rahmen="block min-w-0 space-y-1"
              beschriftung="block font-medium text-slate-700"
              required
              rows={2}
              maxLength={1000}
              {...vf.feld("ziel")}
              className="w-full min-w-0 rounded border border-slate-300 p-2"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Knopf
                art="dunkel"
                mass="px-3.5 py-1.5 text-xs font-medium"
                zusatz="disabled:opacity-50"
                type="submit"
                disabled={busy}
              >
                Speichern
              </Knopf>
              <Knopf onClick={() => setFormOpen(false)}>Abbrechen</Knopf>
            </div>
          </form>
        )}

        {vereinbarungen.length === 0 ? (
          <p className="text-xs text-slate-600">Keine Vereinbarungen hinterlegt.</p>
        ) : (
          <ul className="space-y-2 text-xs">
            {vereinbarungen.map((v) => (
              <li key={v.vereinbarung_id} className="rounded border border-amber-200 bg-white p-3 space-y-1.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 grow basis-48 break-words">
                    <span className="font-semibold text-slate-900">{v.aufgabe_bezeichnung}</span>{" "}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">
                      {v.unterstuetzung}
                    </span>{" "}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-700">{v.status}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {v.von_beiden_bestaetigt ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                        ✓ Von beiden bestätigt
                      </span>
                    ) : (
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-950">
                        Wartet auf Bestätigung im Portal
                      </span>
                    )}
                    {!schreibgeschuetzt && (
                      <>
                        <Knopf mass="px-2 py-0.5 text-[11px]" onClick={() => startEditVereinbarung(v)}>
                          Bearbeiten
                        </Knopf>
                        <Knopf
                          art="rot"
                          mass="px-2 py-0.5 text-[11px]"
                          onClick={() => handleDeleteVereinbarung(v.vereinbarung_id)}
                        >
                          Löschen
                        </Knopf>
                      </>
                    )}
                  </div>
                </div>
                <p className="text-slate-800">{v.ziel}</p>
                <div className="text-[11px] text-slate-500">
                  Gespräch: {formatiereDatumDe(v.gespraech_am)}
                  {v.termin ? ` · Termin: ${formatiereDatumDe(v.termin)}` : ""}
                  {v.ruecksprache_bis
                    ? ` · Rücksprache-Hinweis aktiv bis ${formatiereDatumDe(v.ruecksprache_bis)}`
                    : ""}
                  {v.von_beiden_bestaetigt && (
                    <span>
                      {" · "}
                      {v.herkunft_paket_nr != null
                        ? `Bestätigt über Rück-Paket #${v.herkunft_paket_nr}${
                            v.herkunft_sign_fingerabdruck ? ` (${v.herkunft_sign_fingerabdruck.slice(0, 8)}…)` : ""
                          }`
                        : "Historisch übernommen (vor Portal-Nachweis)"}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
