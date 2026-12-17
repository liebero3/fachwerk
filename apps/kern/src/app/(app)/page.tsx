import Link from "next/link";
import {
  berechneAufgabenGvpWorkspace,
  berechneLagebild,
  berechneUvWorkspace,
  bereinigeVerfalleneWuensche,
  ladePlanAbzugAusDb,
  lokalesDatumDe,
} from "@fachwerk/fach";
import { formatHours } from "@fachwerk/schema/client";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

function jahreslaufHinweis(planHalbjahr?: string): { phase: string; hinweis: string } {
  const monat = new Date().getMonth() + 1;
  if (monat >= 2 && monat <= 4) {
    return {
      phase: "Frühjahr – Ausgangslage & Fachkontrolle",
      hinweis:
        "Abgänge und Befristungen prüfen, Stundentafel und Mehrjahresvorschau für die kommende Unterrichtsverteilung kontrollieren.",
    };
  }
  if (monat >= 5 && monat <= 7) {
    return {
      phase: "Frühsommer – Unterrichtsverteilung & Übergaben",
      hinweis:
        "Fächer und Salden abgleichen, Varianten durchspielen und Übergaben für ausscheidende Lehrkräfte sichern.",
    };
  }
  if (monat >= 8 && monat <= 10) {
    return {
      phase: "Schuljahresbeginn – Ist-Abgleich & stille Kontrolle",
      hinweis:
        "Aktuelles SVWS-Importpaket einlesen, Summenprobe prüfen und Personenblätter (Kl. 1) zur stillen Kontrolle drucken.",
    };
  }
  return {
    phase: `Jahreswechsel / Planung (${planHalbjahr ?? "aktuell"})`,
    hinweis:
      "Halbjahreswechsel (z. B. 1. November / 1. Februar), Befristungen, Fachbilanz und Mehrjahresvorschau im Blick behalten.",
  };
}

export default async function LagebildPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; variante?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const conn = getKernConnection();
  const heute = lokalesDatumDe();
  // P2-10: Verfallene Wünsche unabhängig vom Portal-Rücklauf endgültig bereinigen
  bereinigeVerfalleneWuensche(conn, heute);
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);
  const lagebild = berechneLagebild(abzug, ctx.planId, heute, ctx.zuteilungenOverride, ctx.varianteId);
  const gvpWs = ctx.planId ? berechneAufgabenGvpWorkspace(abzug, ctx.planId, heute) : null;
  const lauf = jahreslaufHinweis(ctx.plan?.halbjahr);

  // Aktiver UV-Fortschritt (UI/UX-Konzept 4.1 Punkt 3): aktiver Planungs-Stand oder erster Planungs-Stand
  const uvPlan =
    ctx.plan?.art === "Planung"
      ? ctx.plan
      : abzug.planstaende
          .filter((p) => p.art === "Planung")
          .sort((a, b) => a.halbjahr.localeCompare(b.halbjahr))[0] ?? null;
  const uvWs = uvPlan
    ? berechneUvWorkspace(abzug, uvPlan.plan_id, heute, {
        zuteilungenOverride: ctx.planId === uvPlan.plan_id ? ctx.zuteilungenOverride : undefined,
        varianteBezeichnung: ctx.planId === uvPlan.plan_id ? ctx.variante?.bezeichnung ?? null : null,
      })
    : null;
  const uvEingelesenOderEntschieden = uvWs
    ? uvWs.faecher.filter((f) => f.status === "eingelesen" || f.status === "entschieden").length
    : 0;
  const uvEntschieden = uvWs ? uvWs.faecher.filter((f) => f.status === "entschieden").length : 0;

  const planQs = new URLSearchParams();
  if (ctx.planId) planQs.set("plan", ctx.planId);
  if (ctx.varianteId) planQs.set("variante", ctx.varianteId);
  const suffix = planQs.toString() ? `?${planQs.toString()}` : "";

  const offeneErststartSchritte = lagebild.checkliste.filter((s) => !s.erledigt && !s.spaetere_stufe);
  const zeigeChecklisteOffen = lagebild.ist_leer || offeneErststartSchritte.length > 0;
  const auffaelligeFaecher = lagebild.fachampel.filter((f) => f.ampel !== "ok");

  return (
    <section className="space-y-6">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Lagebild</h1>
          <p className="mt-1 text-sm text-slate-600">
            {ctx.plan ? (
              <>
                Planstand <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art})
                {ctx.variante ? (
                  <>
                    {" "}
                    · aktive Variante <strong>„{ctx.variante.bezeichnung}“</strong>
                  </>
                ) : null}
                {" · "}Stand {heute}
              </>
            ) : (
              "Noch kein Planstand vorhanden – die Einrichtungs-Checkliste führt durch die ersten Schritte."
            )}
          </p>
        </div>
        {ctx.plan && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              href={`/uv${suffix}`}
              className="rounded bg-blue-800 px-3 py-1.5 font-medium text-white hover:bg-blue-900"
            >
              Unterrichtsverteilung
            </Link>
            <Link
              href={`/system/stundentafel${suffix}`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              Stundentafel ableiten
            </Link>
            <Link
              href={`/faecher${suffix}`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              Fächer & Vorschau
            </Link>
            <Link
              href={`/aufgaben${suffix}`}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              Aufgaben & GVP
            </Link>
            <Link
              href={`/kollegium${suffix}`}
              className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
            >
              Kollegium öffnen
            </Link>
          </div>
        )}
      </div>

      {/* Block 1: Jahreslauf, begonnene Vorgänge & Erststart-Checkliste */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                1. Jahreslauf & begonnene Vorgänge
              </h2>
              <p className="mt-1 text-base font-semibold text-slate-900">{lauf.phase}</p>
              <p className="mt-1 text-sm text-slate-600">{lauf.hinweis}</p>
            </div>
          </div>

          {lagebild.offene_vorgaenge.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Begonnene Vorgänge & aktive Varianten
              </h3>
              <ul className="space-y-2">
                {lagebild.offene_vorgaenge.map((v) => (
                  <li
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/60 px-3 py-2 text-sm"
                  >
                    <div>
                      <span className="font-medium text-slate-900">{v.titel}</span>
                      <div className="text-xs text-slate-600">{v.detail}</div>
                    </div>
                    <Link
                      href={v.href}
                      className="rounded bg-blue-800 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-900"
                    >
                      Öffnen
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Erststart-Checkliste: offen solange Schritte fehlen, sonst dezent aufklappbar */}
          {zeigeChecklisteOffen ? (
            <div className="mt-4 border-t border-slate-100 pt-3">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Einrichtungs-Checkliste
              </h3>
              <ol className="mt-2 space-y-2">
                {lagebild.checkliste.map((s) => (
                  <li
                    key={s.nummer}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm ${
                      s.erledigt
                        ? "border-emerald-200 bg-emerald-50/50"
                        : s.spaetere_stufe
                          ? "border-slate-200 bg-slate-50 text-slate-500"
                          : "border-amber-200 bg-amber-50/50"
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          s.erledigt
                            ? "bg-emerald-700 text-white"
                            : s.spaetere_stufe
                              ? "bg-slate-300 text-slate-700"
                              : "bg-amber-600 text-white"
                        }`}
                      >
                        {s.erledigt ? "✓" : s.nummer}
                      </span>
                      <div>
                        <div className="font-medium text-slate-900">{s.titel}</div>
                        <div className="text-xs text-slate-600">{s.beschreibung}</div>
                      </div>
                    </div>
                    {!s.spaetere_stufe && (
                      <Link
                        href={s.href}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50"
                      >
                        {s.aktion_label}
                      </Link>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <details className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
                Einrichtungs-Checkliste vollständig (Stufe 1 bereit) – anzeigen
              </summary>
              <ul className="mt-2 space-y-1 pl-4">
                {lagebild.checkliste.map((s) => (
                  <li key={s.nummer}>
                    {s.erledigt ? "✓" : "○"} {s.nummer}. {s.titel}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>

        {/* Kompakter Handlungs-Überblick zum Planstand */}
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
            Bestand im Planstand
          </h2>
          {ctx.plan ? (
            <dl className="mt-3 divide-y divide-slate-100 text-sm">
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-600">Lehrkräfte / nichtlehrend</dt>
                <dd className="font-mono font-semibold text-slate-900">
                  {lagebild.kennzahlen.lehrkraefte_aktiv} / {lagebild.kennzahlen.nichtlehrend_aktiv}
                  {lagebild.kennzahlen.platzhalter_aktiv > 0 && (
                    <span className="ml-1 text-xs font-normal text-purple-800">
                      (+{lagebild.kennzahlen.platzhalter_aktiv} N.N.)
                    </span>
                  )}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-600">Unterrichtssoll vs. Ist</dt>
                <dd className="font-mono font-semibold text-slate-900">
                  {formatHours(lagebild.kennzahlen.unterricht_ist_ch)} /{" "}
                  {formatHours(lagebild.kennzahlen.unterrichtssoll_ch)} Std.
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-600">Fachampel (Krit. / Hinw. / OK)</dt>
                <dd className="font-mono text-xs font-semibold">
                  <span className="text-red-800">{lagebild.kennzahlen.faecher_kritisch}</span> /{" "}
                  <span className="text-amber-800">{lagebild.kennzahlen.faecher_hinweis}</span> /{" "}
                  <span className="text-emerald-800">{lagebild.kennzahlen.faecher_ok}</span>
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-600">Fachfremd / Unbesetzt</dt>
                <dd className="font-mono text-xs font-semibold">
                  <span className={lagebild.kennzahlen.fachfremd_ch > 0 ? "text-amber-900" : "text-slate-500"}>
                    {formatHours(lagebild.kennzahlen.fachfremd_ch)} Std.
                  </span>{" "}
                  /{" "}
                  <span className={lagebild.kennzahlen.unbesetzt_ch > 0 ? "text-red-800" : "text-slate-500"}>
                    {formatHours(lagebild.kennzahlen.unbesetzt_ch)} Std.
                  </span>
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-slate-600">Wechsel im Halbjahr / Befristet</dt>
                <dd className="font-mono font-semibold text-slate-900">
                  {lagebild.kennzahlen.wechsel_im_halbjahr} / {lagebild.kennzahlen.befristungen_offen}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="mt-3 text-sm text-slate-500">
              Nach dem ersten Import erscheinen hier Kapazität, Fachampel und Fristen.
            </p>
          )}
        </div>
      </div>

      {/* Aktiver UV-Fortschritt (UI/UX-Konzept 4.1 Punkt 3) */}
      {uvWs && uvPlan && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs font-semibold uppercase tracking-wide text-blue-900">
              Aktiver UV-Fortschritt – Planung {uvPlan.halbjahr}
            </div>
            <div className="text-sm text-slate-900">
              <strong>
                {uvEingelesenOderEntschieden} von {uvWs.faecher.length}
              </strong>{" "}
              Fächern eingelesen ({uvEntschieden} entschieden) ·{" "}
              <span className={uvWs.konflikt_zaehler.blocker_offen > 0 ? "font-semibold text-red-800" : "text-emerald-800"}>
                🔴 {uvWs.konflikt_zaehler.blocker_offen} Blocker
              </span>{" "}
              ·{" "}
              <span className={uvWs.konflikt_zaehler.entscheiden_offen > 0 ? "font-semibold text-amber-900" : "text-slate-600"}>
                🟠 {uvWs.konflikt_zaehler.entscheiden_offen} zu entscheiden
              </span>{" "}
              · 🟡 {uvWs.konflikt_zaehler.hinweis_offen} Hinweise
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              href={`/uv?plan=${encodeURIComponent(uvPlan.plan_id)}&schritt=4`}
              className="rounded border border-blue-300 bg-white px-3 py-1.5 font-medium text-blue-950 hover:bg-blue-50"
            >
              Rückläufe erfassen
            </Link>
            <Link
              href={`/uv?plan=${encodeURIComponent(uvPlan.plan_id)}&schritt=5`}
              className="rounded bg-blue-800 px-3 py-1.5 font-semibold text-white hover:bg-blue-900"
            >
              Abgleich öffnen →
            </Link>
          </div>
        </div>
      )}

      {/* Block 2 & 3: Nächste Entscheidungen & Fristen + Fachampel (Ausnahmen zuerst) */}
      {ctx.plan && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                2. Nächste Entscheidungen & Fristen ({lagebild.fristen.length})
              </h2>
              <Link href={`/kollegium${suffix}`} className="text-xs font-medium text-blue-700 hover:underline">
                Alle im Kollegium →
              </Link>
            </div>
            {lagebild.fristen.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">
                Keine anstehenden Befristungen, angekündigten Abgänge, Halbjahreswechsel oder ablaufenden
                Nachweise im Betrachtungsfenster.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {lagebild.fristen.slice(0, 12).map((f) => {
                  const badge =
                    f.dringlichkeit === "hoch"
                      ? "bg-red-100 text-red-900"
                      : f.dringlichkeit === "mittel"
                        ? "bg-amber-100 text-amber-950"
                        : "bg-slate-100 text-slate-700";
                  const katLabel =
                    f.kategorie === "befristung"
                      ? "Befristung"
                      : f.kategorie === "abgang"
                        ? "Abgang"
                        : f.kategorie === "wechsel_im_halbjahr"
                          ? "Wechsel HJ"
                          : f.kategorie === "wahlamt"
                            ? "Wahlamt"
                            : f.kategorie === "besetzungsvorgang"
                              ? "Vorgang"
                              : f.kategorie === "rueckmeldung"
                                ? "Rückmeldung"
                                : f.kategorie === "vereinbarung"
                                  ? "Vereinbarung"
                                  : "Nachweis";
                  return (
                    <li key={f.id} className="py-2.5">
                      <Link
                        href={f.href}
                        className="group flex items-start justify-between gap-3 rounded px-1 -mx-1 hover:bg-slate-50"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${badge}`}>
                              {katLabel}
                            </span>
                            <span className="text-sm font-medium text-slate-900 group-hover:underline">
                              {f.titel}
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600">{f.detail}</div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-slate-500">{f.datum}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">
                  3. Fachampel & kritische Aufgaben ({auffaelligeFaecher.length} Fächer auffällig)
                </h2>
                <Link href={`/faecher${suffix}`} className="text-xs font-medium text-blue-700 hover:underline">
                  Alle Fächer →
                </Link>
              </div>
              {gvpWs && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                  {(() => {
                    const mkAufgHref = (extra: Record<string, string>) => {
                      const qs = new URLSearchParams(planQs);
                      for (const [k, v] of Object.entries(extra)) qs.set(k, v);
                      return `/aufgaben?${qs.toString()}`;
                    };
                    return (
                      <>
                        <Link
                          href={mkAufgHref({ filter: "unbesetzt" })}
                          className={`rounded px-2 py-1 font-medium ${
                            gvpWs.zaehler.unbesetzt > 0
                              ? "bg-red-100 text-red-900 hover:bg-red-200"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          Unbesetzt: {gvpWs.zaehler.unbesetzt}
                        </Link>
                        <Link
                          href={mkAufgHref({ filter: "allein" })}
                          className="rounded bg-blue-50 px-2 py-1 font-medium text-blue-900 hover:bg-blue-100"
                        >
                          Allein besetzt: {gvpWs.zaehler.allein_besetzt}
                        </Link>
                        <Link
                          href={mkAufgHref({ filter: "ohne_vertretung" })}
                          className={`rounded px-2 py-1 font-medium ${
                            gvpWs.zaehler.ohne_vertretung > 0
                              ? "bg-amber-100 text-amber-950 hover:bg-amber-200"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          Ohne Vertretung: {gvpWs.zaehler.ohne_vertretung}
                        </Link>
                        <Link
                          href={mkAufgHref({ filter: "ohne_zweite_qual" })}
                          className={`rounded px-2 py-1 font-medium ${
                            gvpWs.zaehler.ohne_zweite_qualifizierte_person > 0
                              ? "bg-amber-100 text-amber-950 hover:bg-amber-200"
                              : "bg-slate-100 text-slate-600"
                          }`}
                        >
                          Ohne 2. qual. Person: {gvpWs.zaehler.ohne_zweite_qualifizierte_person}
                        </Link>
                        {gvpWs.zaehler.schulprogramm_ungedeckt > 0 && (
                          <Link
                            href={mkAufgHref({ tab: "schulprogramm" })}
                            className="rounded bg-red-100 px-2 py-1 font-medium text-red-900 hover:bg-red-200"
                          >
                            SP ungedeckt: {gvpWs.zaehler.schulprogramm_ungedeckt}
                          </Link>
                        )}
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
            {auffaelligeFaecher.length === 0 ? (
              <p className="mt-3 text-sm text-emerald-800">
                Alle Unterrichtsfächer im Planstand {ctx.plan.halbjahr} sind ohne unbesetzte oder fachfremde
                Stunden versorgt.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100">
                {auffaelligeFaecher.slice(0, 12).map((z) => {
                  const fQs = new URLSearchParams(planQs);
                  fQs.set("fach", z.fach_id);
                  const badge =
                    z.ampel === "kritisch"
                      ? { cls: "bg-red-100 text-red-900", label: "▲ Kritisch" }
                      : { cls: "bg-amber-100 text-amber-950", label: "● Hinweis" };
                  return (
                    <li key={z.aufgabe_id} className="py-2.5">
                      <Link
                        href={`/faecher?${fQs.toString()}`}
                        className="group flex items-center justify-between gap-3 rounded px-1 -mx-1 hover:bg-slate-50"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                              {badge.label}
                            </span>
                            <span className="text-sm font-medium text-slate-900 group-hover:underline">
                              {z.fach_bezeichnung} ({z.stufe})
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-600">
                            Ist {formatHours(z.ist_ch)} / Soll {formatHours(z.soll_ch)} Std.
                            {z.unbesetzt_ch > 0 && ` · unbesetzt ${formatHours(z.unbesetzt_ch)} Std.`}
                            {z.fachfremd_ch > 0 && ` · fachfremd ${formatHours(z.fachfremd_ch)} Std.`}
                            {z.unterrichtspraxis_ch > 0 &&
                              ` · Unterrichtspraxis ${formatHours(z.unterrichtspraxis_ch)} Std.`}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono text-xs text-slate-500">
                          Pot. {formatHours(z.fachpotenzial_ch)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
