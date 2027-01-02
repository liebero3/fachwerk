"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { UvWorkspaceDaten } from "@fachwerk/fach";
import { Rueckmeldung } from "@/components/Rueckmeldung";
import { Knopf } from "@/components/ui-formular";
import { darfVerwerfen, useUngespeichert } from "@/lib/ungespeichert";
import { Schritt1Ausgangslage } from "./Schritt1Ausgangslage";
import { Schritt2Vorbelegung } from "./Schritt2Vorbelegung";
import { Schritt3Vorlagen, Schritt4Ruecklaeufe } from "./Schritt3Und4Vorlagen";
import { ABGLEICH_SICHTEN, Schritt5Abgleich } from "./Schritt5Abgleich";
import { Schritt6AbschlussExport } from "./Schritt6AbschlussExport";
import { LerngruppenSchublade, UvPersonenSchublade } from "./UvSchubladen";
import { useAktion, UvProvider, type Melde, type UvEntwuerfe } from "./uv-bausteine";

const SCHRITTE = [
  { nr: 1, titel: "Ausgangslage" },
  { nr: 2, titel: "Lerngruppen & 📌" },
  { nr: 3, titel: "Vorlagen" },
  { nr: 4, titel: "Rückläufe" },
  { nr: 5, titel: "Abgleich (4 Sichten)" },
  { nr: 6, titel: "Abschluss & Export" },
] as const;

const FORMULARE = {
  sicherung: {
    titel: () => "Sicherungspunkt mit Namen (Kopie der Datenbank):",
    minLength: 2,
    placeholder: "z. B. vor Gespräch mit Fachschaft Mathematik",
    knopf: "Jetzt sichern",
    rahmen: "border-slate-300 bg-slate-50",
    text: "text-slate-800",
    feld: "flex-1 min-w-60 rounded border border-slate-300 bg-white px-2.5 py-1",
    flaeche: "bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-slate-800",
  },
  variante: {
    titel: () => "Neue Variante ab dem aktuellen Stand:",
    minLength: 2,
    placeholder: "z. B. Entlastung Chemie / Variante B",
    knopf: "Variante anlegen & öffnen",
    rahmen: "border-purple-300 bg-purple-50",
    text: "text-purple-950",
    feld: "flex-1 min-w-60 rounded border border-purple-300 bg-white px-2.5 py-1",
    flaeche: "bg-purple-800 px-3 py-1 font-semibold text-white hover:bg-purple-900",
  },
  jahr: {
    titel: (halbjahr: string) => `Neues Planungs-Jahrespaar (1. & 2. HJ) aus ${halbjahr} ableiten:`,
    minLength: undefined,
    placeholder: "z. B. 2028/29",
    knopf: "Anlegen",
    rahmen: "border-blue-300 bg-blue-50",
    text: "text-blue-950",
    feld: "w-32 rounded border border-blue-300 bg-white px-2.5 py-1 font-mono",
    flaeche: "bg-blue-800 px-3 py-1 font-semibold text-white hover:bg-blue-900",
  },
};

/** Aufklappbares Formular mit einem Textfeld; die Eingabe bleibt erhalten, bis `onSenden` Erfolg meldet. */
function Kurzformular({
  art,
  offen,
  halbjahr,
  busy,
  onSenden,
}: {
  art: keyof typeof FORMULARE;
  offen: boolean;
  halbjahr: string;
  busy: boolean;
  onSenden: (eingabe: string) => Promise<boolean>;
}) {
  const [eingabe, setEingabe] = useState("");
  if (!offen) return null;
  const f = FORMULARE[art];
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (eingabe.trim() && (await onSenden(eingabe.trim()))) setEingabe("");
      }}
      className={`flex flex-wrap items-center gap-2 rounded-lg border ${f.rahmen} p-3 text-xs`}
    >
      <span className={`font-semibold ${f.text}`}>{f.titel(halbjahr)}</span>
      <input
        type="text"
        required
        minLength={f.minLength}
        value={eingabe}
        onChange={(e) => setEingabe(e.target.value)}
        aria-label={f.titel(halbjahr)}
        placeholder={f.placeholder}
        className={f.feld}
      />
      <button type="submit" disabled={busy} className={`rounded ${f.flaeche}`}>
        {f.knopf}
      </button>
    </form>
  );
}

export function UvWorkspaceClient({
  ws,
  alleFaecher,
  varianteId,
  planungsPlaene,
}: {
  ws: UvWorkspaceDaten;
  alleFaecher: Array<{ fach_id: string; kuerzel: string; bezeichnung: string }>;
  varianteId: string | null;
  planungsPlaene: Array<{ plan_id: string; halbjahr: string }>;
}) {
  const router = useRouter();
  const adresse = useSearchParams();

  // Schritt, Sicht und Fach stehen in der Adresse: Neuladen, Lesezeichen und „Zurück“ führen an dieselbe Stelle
  const schrittNr = Number(adresse.get("schritt"));
  const schritt = SCHRITTE.some((s) => s.nr === schrittNr) ? schrittNr : adresse.has("lg") || ws.ist_planung ? 5 : 1;
  const sicht = ABGLEICH_SICHTEN.find((s) => s === adresse.get("sicht")) ?? "konflikte";
  const fachId =
    ws.faecher.find((f) => f.fach_id === adresse.get("fach"))?.fach_id ?? ws.faecher[0]?.fach_id ?? "";

  const setzeAdresse = useCallback((teil: Record<string, string | null>, neuerEintrag = false) => {
    const params = new URLSearchParams(window.location.search);
    for (const [name, wert] of Object.entries(teil)) {
      if (wert === null) params.delete(name);
      else params.set(name, wert);
    }
    const qs = params.toString();
    const ziel = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (neuerEintrag) window.history.pushState(null, "", ziel);
    else window.history.replaceState(null, "", ziel);
  }, []);

  // Höchstens eine Schublade ist offen; `rueckwegId` führt aus einer Lerngruppe zurück zur Person
  const [schublade, setSchublade] = useState<{ lgId?: string | null; personId?: string; rueckwegId?: string }>({});
  const gesuchteLg = adresse.get("lg");
  useEffect(() => {
    if (gesuchteLg) setSchublade({ lgId: gesuchteLg });
  }, [gesuchteLg]);
  const oeffne = (neu: typeof schublade) => {
    setSchublade(neu);
    if (gesuchteLg) setzeAdresse({ lg: null });
  };

  const kannSchreiben = ws.ist_planung && !ws.ist_variante;
  const planId = ws.plan.plan_id;
  const propVersion = ws.plan.version ?? 1;
  const hatRueckgaengig = ws.hat_rueckgaengig;

  // Laufende Planstand-Version zentral über alle Schritte/Schubladen halten, damit optimistische Sperren
  // auch vor Abschluss von router.refresh() oder nach Schrittwechsel aktuell bleiben.
  const planVersionRef = useRef({ planId, version: propVersion });
  useEffect(() => {
    if (planVersionRef.current.planId !== planId) {
      planVersionRef.current = { planId, version: propVersion };
    } else if (propVersion > planVersionRef.current.version) {
      planVersionRef.current.version = propVersion;
    }
  }, [planId, propVersion]);

  const aktuellePlanVersion = useCallback((): number => {
    if (planVersionRef.current.planId !== planId) {
      planVersionRef.current = { planId, version: propVersion };
    }
    return Math.max(planVersionRef.current.version, propVersion);
  }, [planId, propVersion]);

  const [entwuerfe, setEntwuerfe] = useState<UvEntwuerfe>({ raster: {}, kuerzel: {} });
  // Entwürfe für bereits abgeschlossene Fächer (oder im Schreibschutz) gelten nicht mehr als offen
  const entwuerfeAktiv = useMemo<UvEntwuerfe>(() => {
    if (!kannSchreiben) return { raster: {}, kuerzel: {} };
    const gesperrteFaecher = new Set(ws.faecher.filter((f) => f.status === "entschieden").map((f) => f.fach_id));
    const gesperrteLgs = new Set(
      ws.lerngruppen.filter((l) => gesperrteFaecher.has(l.fach_id)).map((l) => l.lerngruppe_id),
    );
    const filter = <T,>(obj: Record<string, T>) =>
      Object.fromEntries(Object.entries(obj).filter(([id]) => !gesperrteLgs.has(id)));
    return { raster: filter(entwuerfe.raster), kuerzel: filter(entwuerfe.kuerzel) };
  }, [kannSchreiben, entwuerfe, ws.faecher, ws.lerngruppen]);
  useUngespeichert(Object.values(entwuerfeAktiv).some((art) => Object.keys(art).length > 0));
  const schubladeUngespeichertRef = useRef(false);
  const setzeSchubladeUngespeichert = useCallback((wert: boolean) => {
    schubladeUngespeichertRef.current = wert;
  }, []);
  const schritt5NotizOffenRef = useRef(false);
  const setzeSchritt5NotizOffen = useCallback((wert: boolean) => {
    schritt5NotizOffenRef.current = wert;
  }, []);
  const setzeEntwuerfe = useCallback(
    <A extends keyof UvEntwuerfe>(art: A, teil: Record<string, UvEntwuerfe[A][string] | null> | null) =>
      setEntwuerfe((alt) => ({
        ...alt,
        [art]:
          teil === null
            ? {}
            : Object.fromEntries(Object.entries({ ...alt[art], ...teil }).filter(([, wert]) => wert !== null)),
      })),
    [],
  );

  // Aktionsleiste: Rückmeldung, Sicherungspunkt, Variante anlegen, neues Planungsjahr
  const [msg, setMsg] = useState<Parameters<Melde>[0]>(null);
  const schliesseMeldung = useCallback(() => setMsg(null), []);
  const aktion = useAktion(setMsg, {
    onAntwort: (url, body, daten) => {
      if (url !== "/api/uv") return;
      const bodyPlanId =
        body && typeof body === "object" && "plan_id" in body ? (body as { plan_id?: unknown }).plan_id : undefined;
      if (bodyPlanId !== planVersionRef.current.planId) return;
      const version =
        daten && typeof daten === "object" && "version" in daten ? (daten as { version?: unknown }).version : undefined;
      if (typeof version === "number" && Number.isInteger(version) && version >= 1) {
        planVersionRef.current.version = Math.max(planVersionRef.current.version, version);
      }
    },
    onKonflikt: (url, body, code) => {
      if (url !== "/api/uv" || code !== "VERSION_KONFLIKT") return;
      const bodyPlanId =
        body && typeof body === "object" && "plan_id" in body ? (body as { plan_id?: unknown }).plan_id : undefined;
      if (bodyPlanId === planVersionRef.current.planId) {
        planVersionRef.current = { planId, version: propVersion };
      }
    },
  });
  const { busy: busyGlobal, istBusyJetzt, sende } = aktion;
  const [offen, setOffen] = useState({ sicherung: false, variante: false, jahr: false });
  const klappe = (art: keyof typeof offen) => setOffen((alt) => ({ ...alt, [art]: !alt[art] }));

  const handleUndo = useCallback(async () => {
    if (!kannSchreiben || !hatRueckgaengig || istBusyJetzt()) return;
    const hatKuerzelEntwuerfe = Object.keys(entwuerfeAktiv.kuerzel).length > 0;
    const hatSchubladeEntwurf = schubladeUngespeichertRef.current;
    const hatSchritt5Notiz = schritt5NotizOffenRef.current;
    if ((hatKuerzelEntwuerfe || hatSchubladeEntwurf || hatSchritt5Notiz) && !darfVerwerfen(true)) return;
    const ok = await sende("/api/uv", { aktion: "rueckgaengig", plan_id: planId }, {
      fehler: "Rückgängig fehlgeschlagen.",
      erfolg: "Letzte Änderung zurückgenommen.",
    });
    if (ok && hatKuerzelEntwuerfe) setzeEntwuerfe("kuerzel", null);
  }, [kannSchreiben, hatRueckgaengig, istBusyJetzt, entwuerfeAktiv.kuerzel, sende, planId, setzeEntwuerfe]);

  const rueckmeldung = useMemo(
    () =>
      msg
        ? {
            ...msg,
            rueckgaengig:
              msg.umkehrbar && kannSchreiben && hatRueckgaengig && !busyGlobal ? handleUndo : undefined,
          }
        : null,
    [msg, kannSchreiben, hatRueckgaengig, busyGlobal, handleUndo],
  );

  // Globales Strg+Z für die letzte UV-Handlung (nur außerhalb von Textfeldern)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (kannSchreiben && hatRueckgaengig) {
          e.preventDefault();
          void handleUndo();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [kannSchreiben, hatRueckgaengig, handleUndo]);

  /** Aktionen der drei Kurzformulare; `true` leert die Eingabe und klappt das Formular zu. */
  const anlegen = {
    async sicherung(bezeichnung: string) {
      const daten = await sende<{ backup_datei: string }>(
        "/api/uv",
        { aktion: "sicherungspunkt", plan_id: planId, bezeichnung },
        { fehler: "Sicherungspunkt fehlgeschlagen." },
      );
      if (daten) setMsg({ type: "ok", text: `Sicherungspunkt angelegt (${daten.backup_datei}).` });
      return daten !== null;
    },
    async variante(bezeichnung: string) {
      if (!darfVerwerfen()) return false;
      const daten = await sende<{ variante_plan_id: string }>(
        "/api/varianten",
        { basis_plan_id: planId, bezeichnung },
        { fehler: "Variante konnte nicht angelegt werden." },
      );
      if (!daten) return false;
      router.push(
        `/varianten?plan=${encodeURIComponent(planId)}&variante=${encodeURIComponent(daten.variante_plan_id)}`,
      );
      router.refresh();
      return true;
    },
    async jahr(zielSchuljahr: string) {
      if (!darfVerwerfen()) return false;
      const daten = await sende<{ plan_hj1_id: string }>(
        "/api/uv",
        { aktion: "planungsjahr_anlegen", quell_plan_id: planId, ziel_schuljahr: zielSchuljahr },
        { fehler: "Planungs-Jahrespaar konnte nicht angelegt werden." },
      );
      if (!daten) return false;
      router.push(`/uv?plan=${encodeURIComponent(daten.plan_hj1_id)}&schritt=1`);
      router.refresh();
      return true;
    },
  };

  const findePerson = (id?: string) => ws.lehrkraefte.find((p) => p.person_id === id) ?? null;
  const varianteMoeglich = kannSchreiben && (!ws.partner || ws.partner.art === "Planung");
  const activeLg = ws.lerngruppen.find((l) => l.lerngruppe_id === schublade.lgId) ?? null;
  const activePerson = findePerson(schublade.personId);
  const rueckwegPerson = findePerson(schublade.rueckwegId);

  const kontext = {
    ws,
    varianteId,
    kannSchreiben,
    fachId,
    setFachId: (fach: string) => setzeAdresse({ fach }),
    oeffnePerson: (personId: string) => oeffne({ personId }),
    oeffneLerngruppe: (lgId: string) => oeffne({ lgId }),
    melde: setMsg,
    aktion,
    entwuerfe: entwuerfeAktiv,
    setzeEntwuerfe,
    setzeSchubladeUngespeichert,
    aktuellePlanVersion,
  };

  return (
    <div className="space-y-4">
      {/* Kopfzeile mit Status & Aktionsknöpfen (Rückgängig, Sicherungspunkt, Variante) */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Unterrichtsverteilung</h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Schuljahr <strong>{ws.schuljahr}</strong> (aktives Halbjahr <strong>{ws.plan.halbjahr}</strong>, Status{" "}
            <strong>{ws.plan.art}</strong>) ·{" "}
            <span className={ws.konflikt_zaehler.blocker_offen > 0 ? "font-semibold text-red-800" : "text-emerald-800"}>
              🔴 {ws.konflikt_zaehler.blocker_offen} Blocker
            </span>{" "}
            · 🟠 {ws.konflikt_zaehler.entscheiden_offen} zu entscheiden · 🟡 {ws.konflikt_zaehler.hinweis_offen}{" "}
            Hinweise
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {kannSchreiben && (
            <>
              <Knopf
                disabled={busyGlobal || !ws.hat_rueckgaengig}
                onClick={() => void handleUndo()}
                title="Letzte UV-Änderung rückgängig machen (Strg+Z)"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                ↶ Rückgängig (Strg+Z)
              </Knopf>
              <Knopf
                onClick={() => klappe("sicherung")}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Sicherungspunkt…
              </Knopf>
              {varianteMoeglich ? (
                <Knopf
                  onClick={() => klappe("variante")}
                  className="rounded border border-purple-300 bg-purple-50 px-2.5 py-1.5 font-medium text-purple-950 hover:bg-purple-100"
                >
                  Ab hier als Variante testen
                </Knopf>
              ) : (
                <span
                  title={`Partner-Planstand ${ws.partner?.halbjahr ?? ""} hat bereits Status „${ws.partner?.art ?? ""}“ – Varianten erfordern ein vollständig offenes Planungs-Jahrespaar.`}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-500"
                >
                  Varianten nur bei offenem Jahrespaar
                </span>
              )}
            </>
          )}
          <Link
            href={`/varianten/ausfall?plan=${encodeURIComponent(ws.plan.plan_id)}`}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            Ausfall durchrechnen
          </Link>
          <Knopf
            onClick={() => klappe("jahr")}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            + Neues Planjahr
          </Knopf>
        </div>
      </div>

      {/* Hinweis, wenn aktueller Plan kein Planungs-Stand ist */}
      {!ws.ist_planung && (
        <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950 flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>Lesemodus ({ws.plan.art}):</strong> Der gewählte Planstand <strong>{ws.plan.halbjahr}</strong>{" "}
            ist kein Planungs-Stand. Sichten und Auswertungen sind lesbar; für die Bearbeitung der
            Unterrichtsverteilung bitte in einen Planungs-Planstand wechseln oder ein neues Planjahr anlegen.
          </div>
          {planungsPlaene.length > 0 && (
            <Link
              href={`/uv?plan=${encodeURIComponent(planungsPlaene[0]!.plan_id)}&schritt=${schritt}`}
              className="rounded bg-blue-800 px-3 py-1 font-semibold text-white hover:bg-blue-900"
            >
              Zur Planung {planungsPlaene[0]!.halbjahr} wechseln →
            </Link>
          )}
        </div>
      )}

      {/* Inline-Formulare für Sicherungspunkt, Variante und Neues Planjahr */}
      {(["sicherung", "variante", "jahr"] as const).map((art) => (
        <Kurzformular
          key={art}
          art={art}
          offen={offen[art] && (art !== "variante" || varianteMoeglich)}
          halbjahr={ws.plan.halbjahr}
          busy={busyGlobal}
          onSenden={async (eingabe) => {
            const ok = await anlegen[art](eingabe);
            if (ok) setOffen((alt) => ({ ...alt, [art]: false }));
            return ok;
          }}
        />
      ))}

      <Rueckmeldung msg={rueckmeldung} onSchliessen={schliesseMeldung} />

      {/* 6-Schritte-Stepper (jederzeit frei anspringbar!) */}
      <nav aria-label="Unterrichtsverteilung 6 Schritte" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
        {SCHRITTE.map((s) => {
          const active = schritt === s.nr;
          return (
            <button
              key={s.nr}
              type="button"
              aria-current={active ? "step" : undefined}
              onClick={() => {
                if (!active && schritt5NotizOffenRef.current && !darfVerwerfen(true)) return;
                setzeAdresse({ schritt: String(s.nr) }, !active);
              }}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                active
                  ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <div className={`text-[10px] font-semibold uppercase ${active ? "text-slate-300" : "text-slate-500"}`}>
                Schritt {s.nr}
              </div>
              <div className="mt-0.5 font-semibold">{s.titel}</div>
            </button>
          );
        })}
      </nav>

      <UvProvider value={kontext}>
        {schritt === 1 && <Schritt1Ausgangslage alleFaecher={alleFaecher} />}
        {schritt === 2 && <Schritt2Vorbelegung />}
        {schritt === 3 && (
          <Schritt3Vorlagen onRuecklauf={(fach) => setzeAdresse({ fach, schritt: "4" }, true)} />
        )}
        {schritt === 4 && <Schritt4Ruecklaeufe />}
        {schritt === 5 && (
          <Schritt5Abgleich
            activeSicht={sicht}
            onChangeSicht={(neu) => setzeAdresse({ schritt: "5", sicht: neu }, neu !== sicht)}
            onNotizOffen={setzeSchritt5NotizOffen}
          />
        )}
        {schritt === 6 && <Schritt6AbschlussExport />}

        {/* Schublade der Lerngruppe (Ort jeder Entscheidung) */}
        {activeLg && (
          <LerngruppenSchublade key={activeLg.lerngruppe_id} lg={activeLg} rueckwegPerson={rueckwegPerson} onClose={() => oeffne({})} />
        )}

        {/* Schublade der Person (Kontrolle + Durchklick zu Lerngruppen-Schublade mit Rückweg!) */}
        {activePerson && (
          <UvPersonenSchublade
            person={activePerson}
            onOpenLerngruppe={(lgId) => oeffne({ lgId, rueckwegId: activePerson.person_id })}
            onClose={() => oeffne({})}
          />
        )}
      </UvProvider>
    </div>
  );
}
