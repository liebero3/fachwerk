import type { ReactNode } from "react";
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
import { KontextHinweis } from "@/components/ui-formular";
import { ersetzeIsoDatenDe, formatiereDatumDe, mitKomma } from "@/lib/anzeige";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { AMPEL } from "./faecher/ampel";

export const dynamic = "force-dynamic";

function jahreslaufHinweis(heuteIso: string, planHalbjahr?: string): { phase: string; hinweis: string } {
  const monat = Number.parseInt(heuteIso.slice(5, 7), 10);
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
        "Aktuelles SVWS-Importpaket einlesen, Summenprobe prüfen und Personenblätter zur stillen Kontrolle drucken.",
    };
  }
  return {
    phase: `Jahreswechsel / Planung (${planHalbjahr ?? "aktuell"})`,
    hinweis:
      "Halbjahreswechsel (z. B. 1. November / 1. Februar), Befristungen, Fachbilanz und Mehrjahresvorschau im Blick behalten.",
  };
}

const UEBERSCHRIFT = "text-base font-semibold text-slate-900";
const KASTEN = "min-w-0 rounded-lg border border-slate-200 bg-white p-4";
const BESTANDSWERT = "font-mono font-semibold text-slate-900";

const DRINGLICHKEIT_FARBE = {
  hoch: "bg-red-100 text-red-900",
  mittel: "bg-amber-100 text-amber-950",
  info: "bg-slate-100 text-slate-700",
};

const KATEGORIE_TEXT = {
  befristung: "Befristung",
  abgang: "Abgang",
  wechsel_im_halbjahr: "Wechsel HJ",
  wahlamt: "Wahlamt",
  besetzungsvorgang: "Vorgang",
  rueckmeldung: "Rückmeldung",
  vereinbarung: "Vereinbarung",
  nachweis: "Nachweis",
};

const CHECKLISTEN_FARBE = {
  erledigt: { rahmen: "border-emerald-200 bg-emerald-50/50", nummer: "bg-emerald-700 text-white" },
  spaeter: { rahmen: "border-slate-200 bg-slate-50 text-slate-500", nummer: "bg-slate-300 text-slate-700" },
  offen: { rahmen: "border-amber-200 bg-amber-50/50", nummer: "bg-amber-600 text-white" },
};

function Bestandszeile({
  titel,
  klasse = BESTANDSWERT,
  children,
}: {
  titel: string;
  klasse?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between py-2">
      <dt className="text-slate-600">{titel}</dt>
      <dd className={klasse}>{children}</dd>
    </div>
  );
}

/** Zahl der Einträge, die ohne Aufklappen sichtbar sind. */
const SOFORT_SICHTBAR = 6;

/** Liste, deren erste Einträge sichtbar sind; der Rest lässt sich aufklappen. */
function Liste({ children }: { children: ReactNode[] }) {
  const rest = children.slice(SOFORT_SICHTBAR);
  return (
    <div className="mt-2">
      <ul className="divide-y divide-slate-100">{children.slice(0, SOFORT_SICHTBAR)}</ul>
      {rest.length > 0 && (
        <details className="border-t border-slate-100 pt-2">
          <summary className="cursor-pointer text-xs font-medium text-blue-800 hover:underline">
            {rest.length} weitere anzeigen
          </summary>
          <ul className="divide-y divide-slate-100">{rest}</ul>
        </details>
      )}
    </div>
  );
}

/** Zähler im Geschäftsverteilungsplan; auffällig gefärbt, sobald er über 0 liegt. */
function GvpMarke({
  href,
  text,
  anzahl,
  auffaellig = "bg-amber-100 text-amber-950 hover:bg-amber-200",
}: {
  href: string;
  text: string;
  anzahl: number;
  auffaellig?: string;
}) {
  const farbe = anzahl > 0 ? auffaellig : "bg-slate-100 text-slate-600";
  return (
    <Link href={href} className={`rounded px-2 py-1 font-medium ${farbe}`}>
      {`${text}: ${anzahl}`}
    </Link>
  );
}

/** Verlinkter Listeneintrag mit Marke, Titel und Erläuterung; `rechts` ist das Datum oder Potenzial. */
function Eintrag({
  href,
  ausrichtung,
  marke,
  farbe,
  titel,
  rechts,
  children,
}: {
  href: string;
  ausrichtung: "items-start" | "items-center";
  marke: string;
  farbe: string;
  titel: string;
  rechts: string;
  children: ReactNode;
}) {
  return (
    <li className="py-2.5">
      <Link
        href={href}
        className={`group flex flex-wrap ${ausrichtung} justify-between gap-x-3 gap-y-1 rounded px-1 -mx-1 hover:bg-slate-50`}
      >
        <div className="min-w-0 grow basis-44 break-words">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${farbe}`}>{marke}</span>
            <span className="min-w-0 break-words text-sm font-medium text-slate-900 group-hover:underline">
              {titel}
            </span>
          </div>
          <div className="mt-0.5 break-words text-xs text-slate-600">{children}</div>
        </div>
        <span className="shrink-0 font-mono text-xs text-slate-500">{rechts}</span>
      </Link>
    </li>
  );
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
  const lauf = jahreslaufHinweis(heute, ctx.plan?.halbjahr);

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
  const uvEntschieden = uvWs?.faecher.filter((f) => f.status === "entschieden").length ?? 0;
  const uvEingelesen = uvWs?.faecher.filter((f) => f.status === "eingelesen").length ?? 0;
  const uvVarianteParam =
    ctx.planId === uvPlan?.plan_id && ctx.varianteId
      ? `&variante=${encodeURIComponent(ctx.varianteId)}`
      : "";

  const planQs = new URLSearchParams();
  if (ctx.planId) planQs.set("plan", ctx.planId);
  if (ctx.varianteId) planQs.set("variante", ctx.varianteId);
  const suffix = planQs.size > 0 ? `?${planQs}` : "";
  /** Link mit Planstand und Variante der Seite sowie einem weiteren Parameter. */
  const linkMit = (pfad: string, name: string, wert: string) => {
    const qs = new URLSearchParams(planQs);
    qs.set(name, wert);
    return `${pfad}?${qs}`;
  };

  const offeneErststartSchritte = lagebild.checkliste.filter((s) => !s.erledigt && !s.spaetere_stufe);
  const zeigeChecklisteOffen = lagebild.ist_leer || offeneErststartSchritte.length > 0;
  const { kennzahlen } = lagebild;
  const auffaelligeFaecher = lagebild.fachampel.filter((f) => f.ampel !== "ok");

  return (
    <section className="space-y-4">
      <KontextHinweis text={ctx.kontextHinweis} />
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
              {" · "}Stand {formatiereDatumDe(heute)}
            </>
          ) : (
            "Noch kein Planstand vorhanden – die Einrichtungs-Checkliste führt durch die ersten Schritte."
          )}
        </p>
      </div>

      {/* Erststart: Solange die Einrichtung läuft, steht sie oben */}
      {zeigeChecklisteOffen && (
        <div className={KASTEN}>
          <h2 className={UEBERSCHRIFT}>Einrichtung</h2>
          <ol className="mt-2 space-y-2">
            {lagebild.checkliste.map((s) => {
              const farbe = CHECKLISTEN_FARBE[s.erledigt ? "erledigt" : s.spaetere_stufe ? "spaeter" : "offen"];
              return (
              <li
                key={s.nummer}
                className={`flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-sm ${farbe.rahmen}`}
              >
                <div className="flex items-start gap-2.5">
                  <span
                    className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold ${farbe.nummer}`}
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
              );
            })}
          </ol>
        </div>
      )}

      {/* Laufende Arbeit: Stand der Unterrichtsverteilung */}
      {uvWs && uvPlan && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/50 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Unterrichtsverteilung {uvPlan.halbjahr}
            </h2>
            <div className="text-sm text-slate-900">
              <strong>
                {uvEingelesen + uvEntschieden} von {uvWs.faecher.length}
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
              href={`/uv?plan=${encodeURIComponent(uvPlan.plan_id)}${uvVarianteParam}&schritt=4`}
              className="rounded border border-blue-300 bg-white px-3 py-1.5 font-medium text-blue-950 hover:bg-blue-50"
            >
              Rückläufe erfassen
            </Link>
            <Link
              href={`/uv?plan=${encodeURIComponent(uvPlan.plan_id)}${uvVarianteParam}&schritt=5`}
              className="rounded bg-blue-800 px-3 py-1.5 font-semibold text-white hover:bg-blue-900"
            >
              Abgleich öffnen →
            </Link>
          </div>
        </div>
      )}

      {/* Was als Nächstes ansteht: Fristen und auffällige Fächer und Aufgaben */}
      {ctx.plan && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className={KASTEN}>
            <h2 className={UEBERSCHRIFT}>Entscheidungen & Fristen ({lagebild.fristen.length})</h2>
            {lagebild.fristen.length === 0 ? (
              <p className="mt-3 text-sm text-slate-600">
                Keine anstehenden Befristungen, angekündigten Abgänge, Halbjahreswechsel oder ablaufenden
                Nachweise im Betrachtungsfenster.
              </p>
            ) : (
              <Liste>
                {lagebild.fristen.map((f) => (
                  <Eintrag
                    key={f.id}
                    href={f.href}
                    ausrichtung="items-start"
                    marke={KATEGORIE_TEXT[f.kategorie]}
                    farbe={DRINGLICHKEIT_FARBE[f.dringlichkeit]}
                    titel={f.titel}
                    rechts={formatiereDatumDe(f.datum)}
                  >
                    {ersetzeIsoDatenDe(f.detail)}
                  </Eintrag>
                ))}
              </Liste>
            )}
          </div>

          <div className={KASTEN}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className={UEBERSCHRIFT}>
                Fächer & Aufgaben ({auffaelligeFaecher.length} {auffaelligeFaecher.length === 1 ? "Fach" : "Fächer"}{" "}
                auffällig)
              </h2>
              <Link href={`/faecher${suffix}`} className="text-xs font-medium text-blue-800 hover:underline">
                Alle Fächer →
              </Link>
            </div>
            {gvpWs && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
                <GvpMarke
                  href={linkMit("/aufgaben", "filter", "unbesetzt")}
                  text="Aufgaben unbesetzt"
                  anzahl={gvpWs.zaehler.unbesetzt}
                  auffaellig="bg-red-100 text-red-900 hover:bg-red-200"
                />
                <Link
                  href={linkMit("/aufgaben", "filter", "allein")}
                  className="rounded bg-blue-50 px-2 py-1 font-medium text-blue-900 hover:bg-blue-100"
                >
                  Allein besetzt: {gvpWs.zaehler.allein_besetzt}
                </Link>
                <GvpMarke
                  href={linkMit("/aufgaben", "filter", "ohne_vertretung")}
                  text="Ohne Vertretung"
                  anzahl={gvpWs.zaehler.ohne_vertretung}
                />
                <GvpMarke
                  href={linkMit("/aufgaben", "filter", "ohne_zweite_qual")}
                  text="Ohne 2. qualifizierte Person"
                  anzahl={gvpWs.zaehler.ohne_zweite_qualifizierte_person}
                />
                {gvpWs.zaehler.schulprogramm_ungedeckt > 0 && (
                  <Link
                    href={linkMit("/aufgaben", "tab", "schulprogramm")}
                    className="rounded bg-red-100 px-2 py-1 font-medium text-red-900 hover:bg-red-200"
                  >
                    Schulprogramm ungedeckt: {gvpWs.zaehler.schulprogramm_ungedeckt}
                  </Link>
                )}
              </div>
            )}
            {auffaelligeFaecher.length === 0 ? (
              <p className="mt-3 text-sm text-emerald-800">
                Alle Unterrichtsfächer im Planstand {ctx.plan.halbjahr} sind ohne unbesetzte oder fachfremde
                Stunden versorgt.
              </p>
            ) : (
              <Liste>
                {auffaelligeFaecher.map((z) => (
                  <Eintrag
                    key={z.aufgabe_id}
                    href={linkMit("/faecher", "fach", z.fach_id)}
                    ausrichtung="items-center"
                    marke={`${AMPEL[z.ampel].zeichen} ${AMPEL[z.ampel].wort}`}
                    farbe={AMPEL[z.ampel].farbe}
                    titel={`${z.fach_bezeichnung} (${z.stufe})`}
                    rechts={`Potenzial ${formatHours(z.fachpotenzial_ch)} Std.`}
                  >
                    Ist {formatHours(z.ist_ch)} / Soll {formatHours(z.soll_ch)} Std.
                    {z.unbesetzt_ch > 0 && ` · unbesetzt ${formatHours(z.unbesetzt_ch)} Std.`}
                    {z.fachfremd_ch > 0 && ` · fachfremd ${formatHours(z.fachfremd_ch)} Std.`}
                    {z.unterrichtspraxis_ch > 0 && ` · Unterrichtspraxis ${formatHours(z.unterrichtspraxis_ch)} Std.`}
                  </Eintrag>
                ))}
              </Liste>
            )}
          </div>
        </div>
      )}

      {/* Einordnung: Jahreslauf und Bestand */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className={`${KASTEN} lg:col-span-2`}>
          <h2 className={UEBERSCHRIFT}>Jahreslauf: {lauf.phase}</h2>
          <p className="mt-1 text-sm text-slate-600">{lauf.hinweis}</p>

          {lagebild.offene_vorgaenge.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
              <h3 className="text-xs font-semibold text-slate-700">Begonnene Vorgänge & aktive Varianten</h3>
              <ul className="space-y-2">
                {lagebild.offene_vorgaenge.map((v) => (
                  <li
                    key={v.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-blue-200 bg-blue-50/60 px-3 py-2 text-sm"
                  >
                    <div className="min-w-0 grow basis-48 break-words">
                      <span className="font-medium text-slate-900">{v.titel}</span>
                      <div className="text-xs text-slate-600">{ersetzeIsoDatenDe(mitKomma(v.detail))}</div>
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

          {!zeigeChecklisteOffen && (
            <details className="mt-4 border-t border-slate-100 pt-3 text-xs text-slate-600">
              <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
                Einrichtung abgeschlossen – Checkliste anzeigen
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

        {ctx.plan && (
          <div className={KASTEN}>
            <h2 className={UEBERSCHRIFT}>Bestand im Planstand</h2>
            <dl className="mt-1 divide-y divide-slate-100 text-sm">
              <Bestandszeile titel="Lehrkräfte / nichtlehrend">
                {kennzahlen.lehrkraefte_aktiv} / {kennzahlen.nichtlehrend_aktiv}
                {kennzahlen.platzhalter_aktiv > 0 && (
                  <span className="ml-1 text-xs font-normal text-purple-800">
                    (+{kennzahlen.platzhalter_aktiv} N.N.)
                  </span>
                )}
              </Bestandszeile>
              <Bestandszeile titel="Unterricht Ist / Soll">
                {formatHours(kennzahlen.unterricht_ist_ch)} / {formatHours(kennzahlen.unterrichtssoll_ch)} Std.
              </Bestandszeile>
              <Bestandszeile titel="Fächer kritisch / Hinweis / versorgt" klasse="font-mono text-xs font-semibold">
                <span className="text-red-800">{kennzahlen.faecher_kritisch}</span> /{" "}
                <span className="text-amber-800">{kennzahlen.faecher_hinweis}</span> /{" "}
                <span className="text-emerald-800">{kennzahlen.faecher_ok}</span>
              </Bestandszeile>
              <Bestandszeile titel="Fachfremd / Unbesetzt" klasse="font-mono text-xs font-semibold">
                <span className={kennzahlen.fachfremd_ch > 0 ? "text-amber-900" : "text-slate-500"}>
                  {formatHours(kennzahlen.fachfremd_ch)} Std.
                </span>{" "}
                /{" "}
                <span className={kennzahlen.unbesetzt_ch > 0 ? "text-red-800" : "text-slate-500"}>
                  {formatHours(kennzahlen.unbesetzt_ch)} Std.
                </span>
              </Bestandszeile>
              <Bestandszeile titel="Wechsel im Halbjahr / Befristet">
                {kennzahlen.wechsel_im_halbjahr} / {kennzahlen.befristungen_offen}
              </Bestandszeile>
            </dl>
          </div>
        )}
      </div>
    </section>
  );
}
