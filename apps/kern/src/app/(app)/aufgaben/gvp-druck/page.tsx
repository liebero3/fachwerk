import Link from "next/link";
import { erzeugeGvpAusgabeDaten, ladePlanAbzugAusDb, lokalesDatumDe, type GvpAusgabeProfil } from "@fachwerk/fach";
import { formatHours } from "@fachwerk/schema/client";
import { PrintButton } from "@/app/(app)/uv/druck/PrintButton";
import { ersetzeIsoDatenDe, formatiereDatumDe } from "@/lib/anzeige";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function GvpDruckPage({
  searchParams,
}: {
  searchParams: Promise<{
    profil?: string;
    plan?: string;
    fassung?: string;
    anrechnung?: string;
  }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const profil: GvpAusgabeProfil =
    sp.profil === "kollegium" || sp.profil === "vollfassung" ? sp.profil : "struktur";

  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan);
  if (!ctx.planId && !sp.fassung) {
    return <p className="text-sm text-slate-600">Kein Planstand vorhanden.</p>;
  }

  const anrechnungAnzeigen =
    sp.anrechnung === "1" ? true : sp.anrechnung === "0" ? false : undefined;

  const ausgabe = erzeugeGvpAusgabeDaten(abzug, ctx.planId ?? "", profil, {
    fassungId: sp.fassung || null,
    anrechnungAnzeigen,
    heuteIso: lokalesDatumDe(),
    conn: db,
  });

  const backHref = `/aufgaben?plan=${encodeURIComponent(ctx.planId ?? "")}&tab=ausgabe`;

  return (
    <section className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <Link href={backHref} className="text-xs font-medium text-blue-700 hover:underline">
          ← Zurück zu Aufgaben & GVP
        </Link>
        <div className="flex items-center gap-2">
          <a
            href={`/api/aufgaben/gvp?profil=${encodeURIComponent(profil)}&plan=${encodeURIComponent(ctx.planId ?? "")}${sp.fassung ? `&fassung=${encodeURIComponent(sp.fassung)}` : ""}${sp.anrechnung ? `&anrechnung=${encodeURIComponent(sp.anrechnung)}` : ""}&format=csv`}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Als CSV herunterladen
          </a>
          <PrintButton />
        </div>
      </div>

      {ctx.kontextHinweis && (
        <div role="status" className="no-print rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}

      {/* P1-9: Rahmen-Tabelle wiederholt Vertraulichkeits-/Entwurf-Kopfzeile & Pflicht-Fußzeile auf JEDER Druckseite */}
      <table className="gvp-print-frame w-full table-fixed border-collapse">
        <thead>
          <tr>
            <td>
              <div className="space-y-1.5 pb-3">
                {ausgabe.vertraulich_hinweis && (
                  <div className="rounded border-2 border-red-700 bg-red-50 px-3 py-1.5 text-center text-xs font-bold tracking-wide text-red-950">
                    {ausgabe.vertraulich_hinweis} · {ausgabe.schulname} · {ausgabe.halbjahr} · Fassung {ausgabe.versionsnummer}
                  </div>
                )}
                {ausgabe.wasserzeichen && (
                  <div className="rounded border border-amber-400 bg-amber-50 px-3 py-1 text-center text-xs font-semibold text-amber-950">
                    {ausgabe.wasserzeichen}
                  </div>
                )}
              </div>
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td>
              <div className="mt-4 border-t border-slate-400 pt-2 text-[11px] text-slate-700 flex flex-wrap justify-between gap-2">
                <span className={ausgabe.vertraulich_hinweis ? "font-semibold text-red-950" : ""}>
                  {ersetzeIsoDatenDe(ausgabe.fusszeile)}
                </span>
                <span>{ausgabe.schulname}</span>
              </div>
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td>
              <div className="space-y-5">
                <header className="print-break-inside-avoid border-b-2 border-slate-800 pb-3">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{ausgabe.schulname}</div>
        <h1 className="mt-0.5 text-xl font-bold text-slate-900">{ausgabe.titel}</h1>
        <p className="mt-1 text-xs text-slate-700">{ausgabe.untertitel}</p>
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
          <span>Planstand: <strong>{ausgabe.halbjahr}</strong></span>
          <span>Fassung: <strong>{ausgabe.versionsnummer}</strong></span>
          <span>Stand: <strong>{formatiereDatumDe(ausgabe.stand)}</strong></span>
          {ausgabe.nachweise?.geprueft_am && (
            <span>Geprüft: <strong>{formatiereDatumDe(ausgabe.nachweise.geprueft_am)}</strong></span>
          )}
          {ausgabe.nachweise?.benehmen_am && (
            <span>Benehmen: <strong>{formatiereDatumDe(ausgabe.nachweise.benehmen_am)}</strong></span>
          )}
          {ausgabe.nachweise?.genehmigung_am && (
            <span>
              Genehmigt: <strong>{formatiereDatumDe(ausgabe.nachweise.genehmigung_am)}</strong>
              {ausgabe.nachweise.aktenzeichen ? ` (${ausgabe.nachweise.aktenzeichen})` : ""}
            </span>
          )}
        </div>
      </header>

      {/* Topf-Zusammenfassung (nur Vollfassung) */}
      {ausgabe.profil === "vollfassung" && ausgabe.toepfe_zusammenfassung && (
        <div className="print-break-inside-avoid rounded border border-slate-300 bg-slate-50 p-3 text-xs">
          <div className="font-semibold text-slate-900">Anrechnungsbilanz (Überblick)</div>
          <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
            <div>
              Anrechnungsstunden Schule:{" "}
              <strong>{formatHours(ausgabe.toepfe_zusammenfassung.vergeben_schule_ch)}</strong> /{" "}
              {formatHours(ausgabe.toepfe_zusammenfassung.anrechnungskontingent_ch)} Std.
            </div>
            <div>
              Leitungszeit:{" "}
              <strong>{formatHours(ausgabe.toepfe_zusammenfassung.vergeben_leitungszeit_ch)}</strong> /{" "}
              {formatHours(ausgabe.toepfe_zusammenfassung.leitungszeit_ch)} Std.
            </div>
            <div>
              Zweckgebunden (ohne Budget):{" "}
              <strong>{formatHours(ausgabe.toepfe_zusammenfassung.vergeben_zweckgebunden_ch)} Std.</strong>
            </div>
          </div>
        </div>
      )}

      {/* Bereiche nach BASS 21-02 Nr. 7 */}
      {ausgabe.bereiche.map((b) => (
        <section key={b.bereich} className="space-y-2">
          <h2 className="print-break-after-avoid border-b border-slate-400 pb-1 text-sm font-bold text-slate-900">
            {b.bereich}
          </h2>
          <div className="overflow-x-auto print:overflow-visible">
            <table className="gvp-print-table min-w-full border-collapse text-xs">
              <colgroup>
                {ausgabe.profil === "struktur" ? (
                  <>
                    <col className="w-[24%]" />
                    <col className="w-[36%]" />
                    <col className="w-[22%]" />
                    <col className="w-[18%]" />
                  </>
                ) : ausgabe.profil === "kollegium" ? (
                  ausgabe.anrechnung_angezeigt ? (
                    <>
                      <col className="w-[24%]" />
                      <col className="w-[36%]" />
                      <col className="w-[31%]" />
                      <col className="w-[9%]" />
                    </>
                  ) : (
                    <>
                      <col className="w-[26%]" />
                      <col className="w-[40%]" />
                      <col className="w-[34%]" />
                    </>
                  )
                ) : (
                  <>
                    <col className="w-[20%]" />
                    <col className="w-[27%]" />
                    <col className="w-[24%]" />
                    <col className="w-[11%]" />
                    <col className="w-[18%]" />
                  </>
                )}
              </colgroup>
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="border border-slate-300 px-2 py-1.5 text-left">Aufgabe / Funktion</th>
                  <th className="border border-slate-300 px-2 py-1.5 text-left">Aufgabenbeschreibung</th>
                  {ausgabe.profil === "struktur" ? (
                    <>
                      <th className="border border-slate-300 px-2 py-1.5 text-left">Status / Anbindung</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-left">Fundstelle</th>
                    </>
                  ) : ausgabe.profil === "kollegium" ? (
                    <>
                      <th className="border border-slate-300 px-2 py-1.5 text-left">Zuständigkeit</th>
                      {ausgabe.anrechnung_angezeigt && (
                        <th className="border border-slate-300 px-2 py-1.5 text-right">Anr.</th>
                      )}
                    </>
                  ) : (
                    <>
                      <th className="border border-slate-300 px-2 py-1.5 text-left">Zuständigkeit / Frist</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-right">Anr. (Topf)</th>
                      <th className="border border-slate-300 px-2 py-1.5 text-left">Fundstelle / NN-Vorgang</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {b.zeilen.map((z) => (
                  <tr key={z.aufgabe_id} className="print-break-inside-avoid align-top">
                    <td className="border border-slate-300 px-2 py-1.5 break-words">
                      <div className="font-semibold text-slate-900">{z.bezeichnung}</div>
                      {z.funktionsart && <div className="text-[11px] text-slate-600">{z.funktionsart}</div>}
                    </td>
                    <td className="border border-slate-300 px-2 py-1.5 break-words text-slate-700">
                      {z.aufgabenbeschreibung || "–"}
                    </td>

                    {ausgabe.profil === "struktur" ? (
                      <>
                        <td className="border border-slate-300 px-2 py-1.5 break-words">
                          <div>{z.besetzungsstatus}</div>
                          {z.uebergeordnete_bezeichnung && (
                            <div className="text-[11px] text-slate-500">↑ {z.uebergeordnete_bezeichnung}</div>
                          )}
                        </td>
                        <td className="border border-slate-300 px-2 py-1.5 break-words text-slate-600">
                          {z.fundstelle || "–"}
                        </td>
                      </>
                    ) : ausgabe.profil === "kollegium" ? (
                      <>
                        <td className="border border-slate-300 px-2 py-1.5 break-words">
                          {z.zustaendige.length === 0 ? (
                            <span className="italic text-slate-500">{z.besetzungsstatus}</span>
                          ) : (
                            <ul className="space-y-0.5">
                              {z.zustaendige.map((t, i) => (
                                <li key={`${t.kuerzel}-${i}`}>
                                  <strong>{t.name}{t.vorname ? `, ${t.vorname}` : ""}</strong> ({t.kuerzel}) –{" "}
                                  {t.rolle}
                                  {t.detail ? ` (${t.detail})` : ""}
                                  {t.beginnt_am && (
                                    <span className="text-slate-500"> · ab {formatiereDatumDe(t.beginnt_am)}</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        {ausgabe.anrechnung_angezeigt && (
                          <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                            {(() => {
                              const sum = z.zustaendige.reduce((s, t) => s + (t.anrechnungsstunden_ch ?? 0), 0);
                              return sum > 0 ? formatHours(sum) : "–";
                            })()}
                          </td>
                        )}
                      </>
                    ) : (
                      <>
                        <td className="border border-slate-300 px-2 py-1.5 break-words">
                          {z.zustaendige.length === 0 ? (
                            <div className="font-medium text-red-900">{z.besetzungsstatus}</div>
                          ) : (
                            <ul className="space-y-0.5">
                              {z.zustaendige.map((t, i) => (
                                <li key={`${t.kuerzel}-${i}`}>
                                  <strong>{t.name}</strong> ({t.kuerzel}) – {t.rolle}
                                  {t.detail ? ` (${t.detail})` : ""}
                                  {t.endet_am && (
                                    <span className="text-slate-600"> · bis {formatiereDatumDe(t.endet_am)}</span>
                                  )}
                                  {t.befristet_bis && (
                                    <span className="text-slate-600"> · Vertr. {formatiereDatumDe(t.befristet_bis)}</span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          )}
                          {z.nn_rueckfall_text && (
                            <div className="mt-0.5 text-[11px] text-slate-600">Rückfall: {z.nn_rueckfall_text}</div>
                          )}
                        </td>
                        <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                          {(() => {
                            const verg = z.zustaendige.reduce((s, t) => s + (t.anrechnungsstunden_ch ?? 0), 0);
                            const vorg = z.anrechnung_vorgesehen_ch ?? 0;
                            if (verg === 0 && vorg === 0) return "–";
                            return (
                              <div>
                                <div>{formatHours(verg)} / {formatHours(vorg)}</div>
                                {z.anrechnung_aus && (
                                  <div className="font-sans text-[10px] text-slate-500">{z.anrechnung_aus}</div>
                                )}
                              </div>
                            );
                          })()}
                        </td>
                        <td className="border border-slate-300 px-2 py-1.5 break-words text-slate-600">
                          <div>{z.fundstelle || "–"}</div>
                          {z.besetzungsvorgang_text && (
                            <div className="mt-0.5 text-[11px] font-medium text-amber-950">
                              {ersetzeIsoDatenDe(z.besetzungsvorgang_text)}
                            </div>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
