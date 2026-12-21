"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { UvWorkspaceDaten } from "@fachwerk/fach";
import { Fehlermeldung } from "@/components/ui";
import { Schritt1Ausgangslage } from "./Schritt1Ausgangslage";
import { Schritt2Vorbelegung } from "./Schritt2Vorbelegung";
import { Schritt3Vorlagen, Schritt4Ruecklaeufe } from "./Schritt3Und4Vorlagen";
import { Schritt5Abgleich, type AbgleichSicht } from "./Schritt5Abgleich";
import { Schritt6AbschlussExport } from "./Schritt6AbschlussExport";
import { LerngruppenSchublade, UvPersonenSchublade } from "./UvSchubladen";
import { useAktion } from "./uv-bausteine";

const SCHRITTE = [
  { nr: 1, titel: "Ausgangslage" },
  { nr: 2, titel: "Lerngruppen & 📌" },
  { nr: 3, titel: "Vorlagen" },
  { nr: 4, titel: "Rückläufe" },
  { nr: 5, titel: "Abgleich (4 Sichten)" },
  { nr: 6, titel: "Abschluss & Export" },
] as const;

const FORMULAR_FARBEN = {
  slate: {
    rahmen: "border-slate-300 bg-slate-50",
    text: "text-slate-800",
    feld: "flex-1 min-w-60 rounded border border-slate-300 bg-white px-2.5 py-1",
    knopf: "bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-slate-800",
  },
  purple: {
    rahmen: "border-purple-300 bg-purple-50",
    text: "text-purple-950",
    feld: "flex-1 min-w-60 rounded border border-purple-300 bg-white px-2.5 py-1",
    knopf: "bg-purple-800 px-3 py-1 font-semibold text-white hover:bg-purple-900",
  },
  blue: {
    rahmen: "border-blue-300 bg-blue-50",
    text: "text-blue-950",
    feld: "w-32 rounded border border-blue-300 bg-white px-2.5 py-1 font-mono",
    knopf: "bg-blue-800 px-3 py-1 font-semibold text-white hover:bg-blue-900",
  },
};

/** Aufklappbares Formular mit einem Textfeld; die Eingabe bleibt erhalten, bis `onSenden` Erfolg meldet. */
function Kurzformular({
  farbe,
  titel,
  minLength,
  placeholder,
  knopf,
  offen,
  busy,
  onSenden,
}: {
  farbe: keyof typeof FORMULAR_FARBEN;
  titel: string;
  minLength?: number;
  placeholder: string;
  knopf: string;
  offen: boolean;
  busy: boolean;
  onSenden: (eingabe: string) => Promise<boolean>;
}) {
  const [eingabe, setEingabe] = useState("");
  if (!offen) return null;
  const f = FORMULAR_FARBEN[farbe];
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (eingabe.trim() && (await onSenden(eingabe.trim()))) setEingabe("");
      }}
      className={`flex flex-wrap items-center gap-2 rounded-lg border ${f.rahmen} p-3 text-xs`}
    >
      <span className={`font-semibold ${f.text}`}>{titel}</span>
      <input
        type="text"
        required
        minLength={minLength}
        value={eingabe}
        onChange={(e) => setEingabe(e.target.value)}
        placeholder={placeholder}
        className={f.feld}
      />
      <button type="submit" disabled={busy} className={`rounded ${f.knopf}`}>
        {knopf}
      </button>
    </form>
  );
}

export function UvWorkspaceClient({
  ws,
  alleFaecher,
  varianteId,
  initialSchritt,
  initialSicht,
  initialFachId,
  initialLgId,
  planungsPlaene,
}: {
  ws: UvWorkspaceDaten;
  alleFaecher: Array<{ fach_id: string; kuerzel: string; bezeichnung: string }>;
  varianteId: string | null;
  initialSchritt: number;
  initialSicht: AbgleichSicht;
  initialFachId: string;
  initialLgId: string | null;
  planungsPlaene: Array<{ plan_id: string; halbjahr: string }>;
}) {
  const router = useRouter();
  const [schritt, setSchritt] = useState<number>(initialSchritt);
  const [sicht, setSicht] = useState<AbgleichSicht>(initialSicht);
  const [selectedFachId, setSelectedFachId] = useState<string>(initialFachId);

  // Höchstens eine Schublade ist offen; `rueckwegId` führt aus einer Lerngruppe zurück zur Person
  const [schublade, setSchublade] = useState<{ lgId?: string | null; personId?: string; rueckwegId?: string }>({
    lgId: initialLgId,
  });
  const oeffnePerson = (personId: string) => setSchublade({ personId });
  const oeffneLerngruppe = (lgId: string) => setSchublade({ lgId });

  // Aktionsleiste: Toast, Benannter Sicherungspunkt, Variante anlegen, neues Planungsjahr
  const [toast, setToast] = useState<string | null>(null);
  const { busy: busyGlobal, err, setErr, sende } = useAktion(setToast);
  const [offen, setOffen] = useState({ sicherung: false, variante: false, jahr: false });
  const klappe = (form: keyof typeof offen, auf?: boolean) => setOffen((alt) => ({ ...alt, [form]: auf ?? !alt[form] }));

  const kannSchreiben = ws.ist_planung && !ws.ist_variante;
  const planId = ws.plan.plan_id;

  function showToast(msg: string) {
    setErr(null);
    setToast(msg);
  }

  async function handleUndo() {
    if (!kannSchreiben || !ws.hat_rueckgaengig || busyGlobal) return;
    await sende("/api/uv", { aktion: "rueckgaengig", plan_id: planId }, {
      fehler: "Rückgängig fehlgeschlagen.",
      erfolg: "Letzte UV-Änderung rückgängig gemacht.",
    });
  }

  // Globales Strg+Z für die letzte UV-Handlung (nur außerhalb von Textfeldern)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        if (kannSchreiben && ws.hat_rueckgaengig) {
          e.preventDefault();
          void handleUndo();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  async function handleCreateSicherungspunkt(bezeichnung: string) {
    const daten = await sende<{ backup_datei: string }>(
      "/api/uv",
      { aktion: "sicherungspunkt", plan_id: planId, bezeichnung },
      { fehler: "Sicherungspunkt fehlgeschlagen." },
    );
    if (!daten) return false;
    klappe("sicherung", false);
    showToast(`Sicherungspunkt angelegt (${daten.backup_datei}).`);
    return true;
  }

  async function handleCreateVarianteQuick(bezeichnung: string) {
    const daten = await sende<{ variante_plan_id: string }>(
      "/api/varianten",
      { basis_plan_id: planId, bezeichnung },
      { fehler: "Variante konnte nicht angelegt werden." },
    );
    if (!daten) return false;
    klappe("variante", false);
    router.push(
      `/varianten?plan=${encodeURIComponent(planId)}&variante=${encodeURIComponent(daten.variante_plan_id)}`,
    );
    router.refresh();
    return true;
  }

  async function handleCreatePlanungsjahr(zielSchuljahr: string) {
    const daten = await sende<{ plan_hj1_id: string }>(
      "/api/uv",
      { aktion: "planungsjahr_anlegen", quell_plan_id: planId, ziel_schuljahr: zielSchuljahr },
      { fehler: "Planungs-Jahrespaar konnte nicht angelegt werden." },
    );
    if (!daten) return false;
    klappe("jahr", false);
    router.push(`/uv?plan=${encodeURIComponent(daten.plan_hj1_id)}&schritt=1`);
    router.refresh();
    return true;
  }

  const findePerson = (id?: string) => ws.lehrkraefte.find((p) => p.person_id === id) ?? null;
  const activeLg = ws.lerngruppen.find((l) => l.lerngruppe_id === schublade.lgId) ?? null;
  const activePerson = findePerson(schublade.personId);
  const rueckwegPerson = findePerson(schublade.rueckwegId);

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
              <button
                type="button"
                disabled={busyGlobal || !ws.hat_rueckgaengig}
                onClick={() => void handleUndo()}
                title="Letzte UV-Änderung rückgängig machen (Strg+Z)"
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                ↶ Rückgängig (Strg+Z)
              </button>
              <button
                type="button"
                onClick={() => klappe("sicherung")}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Sicherungspunkt…
              </button>
              <button
                type="button"
                onClick={() => klappe("variante")}
                className="rounded border border-purple-300 bg-purple-50 px-2.5 py-1.5 font-medium text-purple-950 hover:bg-purple-100"
              >
                Ab hier als Variante testen
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => klappe("jahr")}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            + Neues Planjahr
          </button>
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
      <Kurzformular
        offen={offen.sicherung}
        farbe="slate"
        titel="Benannter Sicherungspunkt (VACUUM INTO):"
        minLength={2}
        placeholder="z. B. vor Gespräch mit Fachschaft Mathematik"
        knopf="Jetzt sichern"
        busy={busyGlobal}
        onSenden={handleCreateSicherungspunkt}
      />
      <Kurzformular
        offen={offen.variante}
        farbe="purple"
        titel="Neue Delta-Variante ab aktuellem Stand:"
        minLength={2}
        placeholder="z. B. Entlastung Chemie / Variante B"
        knopf="Variante anlegen & öffnen"
        busy={busyGlobal}
        onSenden={handleCreateVarianteQuick}
      />
      <Kurzformular
        offen={offen.jahr}
        farbe="blue"
        titel={`Neues Planungs-Jahrespaar (1. & 2. HJ) aus ${ws.plan.halbjahr} ableiten:`}
        placeholder="z. B. 2028/29"
        knopf="Anlegen"
        busy={busyGlobal}
        onSenden={handleCreatePlanungsjahr}
      />

      {toast && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-950 flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="text-emerald-800 hover:underline">
            ×
          </button>
        </div>
      )}

      <Fehlermeldung
        text={err}
        className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs text-red-950"
      />

      {/* 6-Schritte-Stepper (jederzeit frei anspringbar!) */}
      <nav aria-label="Unterrichtsverteilung 6 Schritte" className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
        {SCHRITTE.map((s) => {
          const active = schritt === s.nr;
          return (
            <button
              key={s.nr}
              type="button"
              onClick={() => setSchritt(s.nr)}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                active
                  ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                  : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <div className={`text-[10px] font-semibold uppercase ${active ? "text-slate-300" : "text-slate-400"}`}>
                Schritt {s.nr}
              </div>
              <div className="mt-0.5 font-semibold">{s.titel}</div>
            </button>
          );
        })}
      </nav>

      {/* Aktiver Schritt */}
      {schritt === 1 && (
        <Schritt1Ausgangslage
          ws={ws}
          alleFaecher={alleFaecher}
          kannSchreiben={kannSchreiben}
          onOpenPerson={oeffnePerson}
          onMutateDone={showToast}
        />
      )}

      {schritt === 2 && (
        <Schritt2Vorbelegung
          ws={ws}
          selectedFachId={selectedFachId}
          onSelectFach={setSelectedFachId}
          kannSchreiben={kannSchreiben}
          onOpenLerngruppe={oeffneLerngruppe}
          onMutateDone={showToast}
        />
      )}

      {schritt === 3 && (
        <Schritt3Vorlagen
          ws={ws}
          kannSchreiben={kannSchreiben}
          onSelectFachAndGoStep4={(fid) => {
            setSelectedFachId(fid);
            setSchritt(4);
          }}
          onMutateDone={showToast}
        />
      )}

      {schritt === 4 && (
        <Schritt4Ruecklaeufe
          ws={ws}
          selectedFachId={selectedFachId}
          onSelectFach={setSelectedFachId}
          kannSchreiben={kannSchreiben}
          onMutateDone={showToast}
        />
      )}

      {schritt === 5 && (
        <Schritt5Abgleich
          ws={ws}
          activeSicht={sicht}
          onChangeSicht={setSicht}
          kannSchreiben={kannSchreiben}
          onOpenLerngruppe={oeffneLerngruppe}
          onOpenPerson={oeffnePerson}
          onMutateDone={showToast}
        />
      )}

      {schritt === 6 && (
        <Schritt6AbschlussExport
          ws={ws}
          varianteId={varianteId}
          kannSchreiben={kannSchreiben}
          onMutateDone={showToast}
        />
      )}

      {/* Schublade der Lerngruppe (Ort jeder Entscheidung) */}
      {activeLg && (
        <LerngruppenSchublade
          ws={ws}
          lg={activeLg}
          varianteId={varianteId}
          kannSchreiben={kannSchreiben}
          rueckwegPerson={rueckwegPerson}
          onBackToPerson={() => {
            if (rueckwegPerson) oeffnePerson(rueckwegPerson.person_id);
          }}
          onOpenPerson={oeffnePerson}
          onClose={() => setSchublade({})}
          onMutateDone={showToast}
        />
      )}

      {/* Schublade der Person (Kontrolle + Durchklick zu Lerngruppen-Schublade mit Rückweg!) */}
      {activePerson && (
        <UvPersonenSchublade
          ws={ws}
          person={activePerson}
          varianteId={varianteId}
          onOpenLerngruppe={(lgId) => setSchublade({ lgId, rueckwegId: activePerson.person_id })}
          onClose={() => setSchublade({})}
        />
      )}
    </div>
  );
}
