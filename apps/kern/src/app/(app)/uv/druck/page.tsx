import Link from "next/link";
import {
  berechneFachschaftsVorlageDaten,
  berechneUvWorkspace,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
  type UvLerngruppeZeile,
} from "@fachwerk/fach";
import { formatHours } from "@fachwerk/schema/client";
import { formatiereDatumDe, formatiereZeitraumDe } from "@/lib/anzeige";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { PrintButton } from "./PrintButton";

export const dynamic = "force-dynamic";

const Z = "border border-slate-300 px-2 py-1.5";
const ZE = "border border-slate-200 px-2 py-1";

/** Drucktabelle mit durchgehenden Rahmen; rechtsbündige Spalten stehen in `rechts`. */
function Drucktabelle({
  kopf,
  rechts,
  zelle = Z,
  kopfzeile = "bg-slate-100 text-slate-700",
  children,
}: {
  kopf: string[];
  rechts: string;
  zelle?: string;
  kopfzeile?: string;
  children: React.ReactNode;
}) {
  return (
    <table className="min-w-full border-collapse text-xs">
      <thead>
        <tr className={kopfzeile}>
          {kopf.map((k) => (
            <th key={k} className={`${zelle} ${k === rechts ? "text-right" : "text-left"}`}>
              {k}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export default async function UvDruckPage({
  searchParams,
}: {
  searchParams: Promise<{ [name in "typ" | "plan" | "variante" | "fach"]?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const typ = sp.typ ?? "einsatzmitteilung";
  const conn = getKernConnection();
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.planId) {
    return <p className="text-sm text-slate-600">Kein Planstand vorhanden.</p>;
  }

  const heute = lokalesDatumDe();
  const heuteAnzeige = formatiereDatumDe(heute);
  const ws = berechneUvWorkspace(abzug, ctx.planId, heute, {
    zuteilungenOverride: ctx.zuteilungenOverride,
    varianteBezeichnung: ctx.variante?.bezeichnung ?? null,
  });
  if (!ws) {
    return <p className="text-sm text-slate-600">Planstand nicht gefunden.</p>;
  }

  const einstellung = abzug.schule_einstellung;
  const schulname = einstellung?.schulname ?? "Fachwerk";
  const uebung = Boolean(einstellung?.uebungsdaten_aktiv);
  const istEntwurf = ws.plan.art === "Planung" || ws.ist_variante;

  const wasserzeichen = [
    istEntwurf ? (ws.ist_variante ? `ENTWURF · VARIANTE „${ws.variante_bezeichnung}“` : "ENTWURF (PLANUNG)") : null,
    uebung ? "ÜBUNGSDATEN – KEIN PRODUKTIVBESTAND" : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const kopfleiste = (schritt: number, text: string) => (
    <>
      <div className="no-print flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <Link
          href={`/uv?plan=${encodeURIComponent(ws.plan.plan_id)}&schritt=${schritt}`}
          className="text-xs text-blue-700 hover:underline"
        >
          ← {text}
        </Link>
        <PrintButton />
      </div>
      {wasserzeichen && (
        <div className="rounded border border-amber-400 bg-amber-50 px-3 py-1.5 text-center text-xs font-semibold text-amber-950">
          {wasserzeichen}
        </div>
      )}
    </>
  );

  // 1. Fachschaftsvorlage (OHNE Stunden in anderen Fächern!)
  if (typ === "vorlage" && sp.fach) {
    const daten = berechneFachschaftsVorlageDaten(abzug, ctx.planId, sp.fach);
    return (
      <section className="space-y-4">
        {kopfleiste(3, "Zurück zur Unterrichtsverteilung")}
        <div className="border-b border-slate-300 pb-2">
          <h1 className="text-lg font-bold text-slate-900">
            Fachschaftsvorlage: {daten.fach.bezeichnung} ({daten.fach.kuerzel}) – Schuljahr {daten.schuljahr}
          </h1>
          <p className="text-xs text-slate-600">
            {schulname} · Stand {heuteAnzeige} · 📌-Vorbelegungen der Schulleitung bitte nicht überschreiben
            (abweichende Hinweise in „Bemerkung“ eintragen). Stunden in anderen Fächern sind bewusst ausgeblendet.
          </p>
        </div>

        <Drucktabelle
          rechts="Std."
          kopf={[
            "Jg.",
            "Klasse / Kurs",
            "Kursart",
            "Std.",
            "HJ",
            "Vorjahr",
            "📌 Vorbelegung",
            "Vorschlag (Kürzel)",
            "Bemerkung",
          ]}
        >
          {daten.lerngruppen.map((lg) => (
            <tr key={lg.lerngruppe_id}>
              <td className={`${Z} font-mono`}>{lg.jahrgang}</td>
              <td className={`${Z} font-medium`}>{lg.bezeichnung}</td>
              <td className={Z}>{lg.kursart}</td>
              <td className={`${Z} text-right font-mono`}>{formatHours(lg.wochenstunden_ch)}</td>
              <td className={Z}>{lg.gilt_in}</td>
              <td className={`${Z} font-mono`}>{lg.vorgaenger_kuerzel ?? "–"}</td>
              <td className={`${Z} font-mono font-semibold`}>
                {lg.vorbelegung_kuerzel ? `📌 ${lg.vorbelegung_kuerzel}` : ""}
              </td>
              <td className={`${Z} font-mono min-w-24`}>{lg.vorschlag_kuerzel ?? ""}</td>
              <td className={`${Z} min-w-36`}>{lg.vorschlag_bemerkung ?? ""}</td>
            </tr>
          ))}
        </Drucktabelle>

        <div className="pt-2">
          <h2 className="text-sm font-semibold text-slate-900 mb-1.5">
            Qualifizierte Lehrkräfte im Fach {daten.fach.bezeichnung} (ohne Stunden in anderen Fächern)
          </h2>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 text-xs">
            {daten.qualifizierte_lehrkraefte.map((lk) => (
              <div key={lk.person_id} className="rounded border border-slate-200 px-2 py-1">
                <strong className="font-mono">{lk.kuerzel}</strong> – {lk.name}
                <div className="text-[10px] text-slate-500">
                  SI: {lk.rang_sek1 ?? "–"} · SII: {lk.rang_sek2 ?? "–"}
                  {lk.ist_platzhalter ? " · Platzhalter (N. N.)" : ""}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  // 2. Rückmeldeblatt je Fachschaft (Schritt 6)
  if (typ === "rueckmeldung" && sp.fach) {
    const f = ws.faecher.find((x) => x.fach_id === sp.fach);
    const lgs = ws.lerngruppen.filter((l) => l.fach_id === sp.fach);
    return (
      <section className="space-y-4">
        {kopfleiste(6, "Zurück zu Schritt 6")}
        <div className="border-b border-slate-300 pb-2">
          <h1 className="text-lg font-bold text-slate-900">
            Rückmeldeblatt Fachschaft {f?.bezeichnung ?? sp.fach} – Schuljahr {ws.schuljahr}
          </h1>
          <p className="text-xs text-slate-600">
            {schulname} · Planstand {ws.plan.halbjahr} · Stand {heuteAnzeige}
          </p>
        </div>
        <Drucktabelle
          rechts="Std."
          kopf={[
            "Jg.",
            "Klasse / Kurs",
            "Std.",
            "HJ",
            "Vorschlag (FS)",
            "Entscheidung (SL)",
            "Kurzbegründung bei Abweichung",
          ]}
        >
          {lgs.map((l) => {
            const abweichung =
              l.vorschlag && l.wirksam && l.vorschlag.person_id !== l.wirksam.person_id;
            return (
              <tr key={l.lerngruppe_id} className={abweichung ? "bg-amber-50/50" : ""}>
                <td className={`${Z} font-mono`}>{l.jahrgang}</td>
                <td className={`${Z} font-medium`}>{l.bezeichnung}</td>
                <td className={`${Z} text-right font-mono`}>{formatHours(l.wochenstunden_ch)}</td>
                <td className={Z}>{l.gilt_in}</td>
                <td className={`${Z} font-mono`}>{l.vorschlag?.person_kuerzel ?? "–"}</td>
                <td className={`${Z} font-mono font-semibold`}>{l.wirksam?.person_kuerzel ?? "unbesetzt"}</td>
                <td className={Z}>
                  {l.entscheidung?.bemerkung ?? (abweichung ? "Abweichung im fächerübergreifenden Abgleich" : "–")}
                </td>
              </tr>
            );
          })}
        </Drucktabelle>
      </section>
    );
  }

  // 3. Übersicht je Klasse
  if (typ === "klassenuebersicht") {
    const klAufgabeIds = new Set(abzug.aufgaben.filter((a) => a.art === "Klassenleitung").map((a) => a.aufgabe_id));
    const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
    const klLeitungByKlasse = new Map<string, string[]>();
    for (const e of abzug.einsaetze) {
      if (e.plan_id === ws.plan.plan_id && klAufgabeIds.has(e.aufgabe_id)) {
        const krz = personById.get(e.person_id)?.kuerzel ?? e.person_id;
        const list = klLeitungByKlasse.get(e.detail) ?? [];
        list.push(`${krz} (${e.rolle})`);
        klLeitungByKlasse.set(e.detail, list);
      }
    }

    return (
      <section className="space-y-6">
        {kopfleiste(6, "Zurück zu Schritt 6")}
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Klassenübersichten – {schulname} ({ws.schuljahr}, {ws.plan.halbjahr})
          </h1>
          <p className="text-xs text-slate-600">Stand {heuteAnzeige}</p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {ws.tafel.klassen.map((kl) => {
            const lgs = ws.lerngruppen.filter(
              (l) => l.ist_klassenverband && (l.klassen_kuerzel || l.bezeichnung) === kl,
            );
            const klLeitung = klLeitungByKlasse.get(kl) ?? [];
            return (
              <div key={kl} className="break-inside-avoid rounded border border-slate-300 bg-white p-3 space-y-2">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1">
                  <h2 className="font-mono text-sm font-bold text-slate-900">Klasse {kl}</h2>
                  <span className="text-xs text-slate-600">
                    KL: <strong>{klLeitung.join(", ") || "–"}</strong>
                  </span>
                </div>
                <table className="min-w-full text-xs">
                  <tbody>
                    {lgs.map((l) => (
                      <tr key={l.lerngruppe_id} className="border-b border-slate-100 last:border-0">
                        <td className="py-1 font-medium text-slate-900">
                          {l.fach_bezeichnung} ({l.fach_kuerzel})
                        </td>
                        <td className="py-1 text-right font-mono text-slate-600">
                          {formatHours(l.wochenstunden_ch)} Std. ({l.gilt_in})
                        </td>
                        <td className="py-1 pl-3 text-right font-mono font-semibold text-slate-900">
                          {l.hat_zeitwechsel
                            ? l.zeitscheiben
                                .map((z) => `${z.person_kuerzel} (${formatiereZeitraumDe(z.gilt_ab, z.gilt_bis)})`)
                                .join(" → ")
                            : (l.wirksam?.person_kuerzel ?? "unbesetzt")}
                          {l.doppelbesetzungen.length > 0 && (
                            <span className="ml-1.5 font-normal text-slate-600">
                              +{" "}
                              {l.doppelbesetzungen
                                .map((d) => {
                                  const zeit =
                                    d.gilt_ab > ws.paar_ab || d.gilt_bis < ws.paar_bis
                                      ? ` ${formatiereZeitraumDe(d.gilt_ab, d.gilt_bis)}`
                                      : "";
                                  return `${d.person_kuerzel}${zeit}`;
                                })
                                .join(", ")}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  // 4. Einsatzmitteilung je Lehrkraft (Standard)
  return (
    <section className="space-y-6">
      {kopfleiste(6, "Zurück zu Schritt 6")}
      <div>
        <h1 className="text-lg font-bold text-slate-900">
          Einsatzmitteilungen – {schulname} ({ws.schuljahr})
        </h1>
        <p className="text-xs text-slate-600">
          Planstand {ws.plan.halbjahr} · Stand {heuteAnzeige} · Ohne Geburtsdaten, ohne Wünsche
        </p>
      </div>

      <div className="space-y-4">
        {ws.lehrkraefte.map((lk) => {
          // P1-9: Alle Zeitscheiben (inkl. unterjähriger Wechsel ab Datum) und Doppelbesetzungen je Person sammeln
          const einsatzZeilen = ws.lerngruppen.flatMap((l) => {
            const zeile = (z: UvLerngruppeZeile["zeitscheiben"][number], istDoppel: boolean) => ({
              key: `${l.lerngruppe_id}:${istDoppel ? "D" : "H"}:${z.gilt_ab}`,
              l,
              zeitraumHinweis:
                (!istDoppel && l.hat_zeitwechsel) || z.gilt_ab > ws.paar_ab || z.gilt_bis < ws.paar_bis
                  ? formatiereZeitraumDe(z.gilt_ab, z.gilt_bis)
                  : null,
              deputat_stunden_ch: z.deputat_stunden_ch,
              istDoppel,
            });
            return [
              ...l.zeitscheiben.filter((z) => z.person_id === lk.person_id).map((z) => zeile(z, false)),
              ...l.doppelbesetzungen.filter((d) => d.person_id === lk.person_id).map((d) => zeile(d, true)),
            ];
          });
          return (
            <div key={lk.person_id} className="break-inside-avoid rounded border border-slate-300 bg-white p-4 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-1.5">
                <h2 className="text-sm font-bold text-slate-900">
                  <span className="font-mono">{lk.kuerzel}</span> · {lk.name}
                  {lk.vorname ? `, ${lk.vorname}` : ""}
                  {lk.ist_platzhalter ? " (Platzhalter N. N.)" : ""}
                </h2>
                <span className="font-mono text-xs text-slate-700">
                  Soll {formatHours(lk.soll_ch)} · Ist 1. HJ {formatHours(lk.ist_hj1_ch)} · Ist 2. HJ{" "}
                  {formatHours(lk.ist_hj2_ch)} · Saldo {formatHours(lk.saldo_aktiv_ch, true)} Std.
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-600">
                Kopfrechnung: {formatHours(lk.umfang_ch)} − {formatHours(lk.ermaessigung_ch)} Erm. −{" "}
                {formatHours(lk.abwesenheit_ch)} Abw. − {formatHours(lk.andere_schule_ch)} ext. +{" "}
                {formatHours(lk.mehrleistung_ch)} Mehrl. − {formatHours(lk.anrechnung_ch)} Anr. ={" "}
                {formatHours(lk.soll_ch)} Std.
              </div>
              {einsatzZeilen.length === 0 ? (
                <p className="text-xs text-slate-500">Keine Unterrichtszuteilungen im Planjahr.</p>
              ) : (
                <Drucktabelle
                  rechts="Deputat"
                  zelle={ZE}
                  kopfzeile="bg-slate-50 text-slate-600"
                  kopf={["Fach", "Klasse / Kurs", "Jg.", "Zeitraum", "Deputat"]}
                >
                  {einsatzZeilen.map((z) => (
                    <tr key={z.key}>
                      <td className={`${ZE} font-mono font-semibold`}>{z.l.fach_kuerzel}</td>
                      <td className={ZE}>
                        {z.l.bezeichnung}
                        {z.istDoppel ? " (Doppelbesetzung)" : ""}
                      </td>
                      <td className={`${ZE} font-mono`}>{z.l.jahrgang}</td>
                      <td className={ZE}>
                        {z.l.gilt_in}
                        {z.zeitraumHinweis ? (
                          <span className="ml-1.5 font-mono text-[11px] text-slate-600">
                            ({z.zeitraumHinweis})
                          </span>
                        ) : null}
                      </td>
                      <td className={`${ZE} text-right font-mono`}>{formatHours(z.deputat_stunden_ch)} Std.</td>
                    </tr>
                  ))}
                </Drucktabelle>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
