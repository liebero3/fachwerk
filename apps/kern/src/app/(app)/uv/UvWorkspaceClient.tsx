"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { UvWorkspaceDaten } from "@fachwerk/fach";
import { Schritt1Ausgangslage } from "./Schritt1Ausgangslage";
import { Schritt2Vorbelegung } from "./Schritt2Vorbelegung";
import { Schritt3Vorlagen, Schritt4Ruecklaeufe } from "./Schritt3Und4Vorlagen";
import { Schritt5Abgleich, type AbgleichSicht } from "./Schritt5Abgleich";
import { Schritt6AbschlussExport } from "./Schritt6AbschlussExport";
import { LerngruppenSchublade, UvPersonenSchublade } from "./UvSchubladen";

const SCHRITTE = [
  { nr: 1, titel: "Ausgangslage" },
  { nr: 2, titel: "Lerngruppen & 📌" },
  { nr: 3, titel: "Vorlagen" },
  { nr: 4, titel: "Rückläufe" },
  { nr: 5, titel: "Abgleich (4 Sichten)" },
  { nr: 6, titel: "Abschluss & Export" },
] as const;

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
  planungsPlaene: Array<{ plan_id: string; halbjahr: string; bezeichnung: string }>;
}) {
  const router = useRouter();
  const [schritt, setSchritt] = useState<number>(initialSchritt);
  const [sicht, setSicht] = useState<AbgleichSicht>(initialSicht);
  const [selectedFachId, setSelectedFachId] = useState<string>(initialFachId);

  // Schubladen-Zustand inkl. Rückweg Person -> Lerngruppe -> Person
  const [openLgId, setOpenLgId] = useState<string | null>(initialLgId);
  const [openPersonId, setOpenPersonId] = useState<string | null>(null);
  const [rueckwegPersonId, setRueckwegPersonId] = useState<string | null>(null);

  // Aktionsleiste: Toast, Benannter Sicherungspunkt, Variante anlegen, neues Planungsjahr
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busyGlobal, setBusyGlobal] = useState(false);
  const [showSicherung, setShowSicherung] = useState(false);
  const [sicherungName, setSicherungName] = useState("");
  const [showVariante, setShowVariante] = useState(false);
  const [varianteName, setVarianteName] = useState("");
  const [showNeuesJahr, setShowNeuesJahr] = useState(false);
  const [neuesSchuljahr, setNeuesSchuljahr] = useState("");

  const kannSchreiben = ws.ist_planung && !ws.ist_variante;

  const showToast = useCallback((msg: string) => {
    setErr(null);
    setToast(msg);
  }, []);

  const handleUndo = useCallback(async () => {
    if (!kannSchreiben || !ws.hat_rueckgaengig || busyGlobal) return;
    setErr(null);
    setBusyGlobal(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aktion: "rueckgaengig", plan_id: ws.plan.plan_id }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Rückgängig fehlgeschlagen.");
        return;
      }
      showToast("Letzte UV-Änderung rückgängig gemacht.");
      router.refresh();
    } finally {
      setBusyGlobal(false);
    }
  }, [kannSchreiben, ws.hat_rueckgaengig, ws.plan.plan_id, busyGlobal, showToast, router]);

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
  }, [kannSchreiben, ws.hat_rueckgaengig, handleUndo]);

  async function handleCreateSicherungspunkt(e: React.FormEvent) {
    e.preventDefault();
    if (!sicherungName.trim()) return;
    setErr(null);
    setBusyGlobal(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "sicherungspunkt",
          plan_id: ws.plan.plan_id,
          bezeichnung: sicherungName.trim(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; backup_datei?: string; error?: string };
      if (!res.ok || !json.ok) {
        setErr(json.error || "Sicherungspunkt fehlgeschlagen.");
        return;
      }
      setSicherungName("");
      setShowSicherung(false);
      showToast(`Sicherungspunkt angelegt (${json.backup_datei}).`);
    } finally {
      setBusyGlobal(false);
    }
  }

  async function handleCreateVarianteQuick(e: React.FormEvent) {
    e.preventDefault();
    if (!varianteName.trim()) return;
    setErr(null);
    setBusyGlobal(true);
    try {
      const res = await fetch("/api/varianten", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          basis_plan_id: ws.plan.plan_id,
          bezeichnung: varianteName.trim(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; variante_plan_id?: string; error?: string };
      if (!res.ok || !json.variante_plan_id) {
        setErr(json.error || "Variante konnte nicht angelegt werden.");
        return;
      }
      setVarianteName("");
      setShowVariante(false);
      router.push(
        `/varianten?plan=${encodeURIComponent(ws.plan.plan_id)}&variante=${encodeURIComponent(json.variante_plan_id)}`,
      );
      router.refresh();
    } finally {
      setBusyGlobal(false);
    }
  }

  async function handleCreatePlanungsjahr(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusyGlobal(true);
    try {
      const res = await fetch("/api/uv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          aktion: "planungsjahr_anlegen",
          quell_plan_id: ws.plan.plan_id,
          ziel_schuljahr: neuesSchuljahr.trim(),
        }),
      });
      const json = (await res.json()) as { ok?: boolean; plan_hj1_id?: string; error?: string };
      if (!res.ok || !json.ok || !json.plan_hj1_id) {
        setErr(json.error || "Planungs-Jahrespaar konnte nicht angelegt werden.");
        return;
      }
      setShowNeuesJahr(false);
      setNeuesSchuljahr("");
      router.push(`/uv?plan=${encodeURIComponent(json.plan_hj1_id)}&schritt=1`);
      router.refresh();
    } finally {
      setBusyGlobal(false);
    }
  }

  const activeLg = openLgId ? ws.lerngruppen.find((l) => l.lerngruppe_id === openLgId) ?? null : null;
  const activePerson = openPersonId ? ws.lehrkraefte.find((p) => p.person_id === openPersonId) ?? null : null;
  const rueckwegPerson = rueckwegPersonId
    ? ws.lehrkraefte.find((p) => p.person_id === rueckwegPersonId) ?? null
    : null;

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
                onClick={() => setShowSicherung((v) => !v)}
                className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                Sicherungspunkt…
              </button>
              <button
                type="button"
                onClick={() => setShowVariante((v) => !v)}
                className="rounded border border-purple-300 bg-purple-50 px-2.5 py-1.5 font-medium text-purple-950 hover:bg-purple-100"
              >
                Ab hier als Variante testen
              </button>
            </>
          )}
          <Link
            href={`/varianten/ausfall?plan=${encodeURIComponent(ws.plan.plan_id)}`}
            className="rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
          >
            Ausfall durchrechnen
          </Link>
          <button
            type="button"
            onClick={() => setShowNeuesJahr((v) => !v)}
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
      {showSicherung && (
        <form
          onSubmit={handleCreateSicherungspunkt}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs"
        >
          <span className="font-semibold text-slate-800">Benannter Sicherungspunkt (VACUUM INTO):</span>
          <input
            type="text"
            required
            minLength={2}
            value={sicherungName}
            onChange={(e) => setSicherungName(e.target.value)}
            placeholder="z. B. vor Gespräch mit Fachschaft Mathematik"
            className="flex-1 min-w-60 rounded border border-slate-300 bg-white px-2.5 py-1"
          />
          <button
            type="submit"
            disabled={busyGlobal}
            className="rounded bg-slate-900 px-3 py-1 font-semibold text-white hover:bg-slate-800"
          >
            Jetzt sichern
          </button>
        </form>
      )}

      {showVariante && (
        <form
          onSubmit={handleCreateVarianteQuick}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-purple-300 bg-purple-50 p-3 text-xs"
        >
          <span className="font-semibold text-purple-950">Neue Delta-Variante ab aktuellem Stand:</span>
          <input
            type="text"
            required
            minLength={2}
            value={varianteName}
            onChange={(e) => setVarianteName(e.target.value)}
            placeholder="z. B. Entlastung Chemie / Variante B"
            className="flex-1 min-w-60 rounded border border-purple-300 bg-white px-2.5 py-1"
          />
          <button
            type="submit"
            disabled={busyGlobal}
            className="rounded bg-purple-800 px-3 py-1 font-semibold text-white hover:bg-purple-900"
          >
            Variante anlegen & öffnen
          </button>
        </form>
      )}

      {showNeuesJahr && (
        <form
          onSubmit={handleCreatePlanungsjahr}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-300 bg-blue-50 p-3 text-xs"
        >
          <span className="font-semibold text-blue-950">
            Neues Planungs-Jahrespaar (1. & 2. HJ) aus {ws.plan.halbjahr} ableiten:
          </span>
          <input
            type="text"
            required
            value={neuesSchuljahr}
            onChange={(e) => setNeuesSchuljahr(e.target.value)}
            placeholder="z. B. 2028/29"
            className="w-32 rounded border border-blue-300 bg-white px-2.5 py-1 font-mono"
          />
          <button
            type="submit"
            disabled={busyGlobal}
            className="rounded bg-blue-800 px-3 py-1 font-semibold text-white hover:bg-blue-900"
          >
            Anlegen
          </button>
        </form>
      )}

      {toast && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-950 flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="text-emerald-800 hover:underline">
            ×
          </button>
        </div>
      )}

      {err && (
        <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-xs text-red-950">
          {err}
        </div>
      )}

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
          onOpenPerson={(pid) => {
            setOpenLgId(null);
            setRueckwegPersonId(null);
            setOpenPersonId(pid);
          }}
          onMutateDone={showToast}
        />
      )}

      {schritt === 2 && (
        <Schritt2Vorbelegung
          ws={ws}
          selectedFachId={selectedFachId}
          onSelectFach={setSelectedFachId}
          kannSchreiben={kannSchreiben}
          onOpenLerngruppe={(lgId) => {
            setOpenPersonId(null);
            setRueckwegPersonId(null);
            setOpenLgId(lgId);
          }}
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
          onOpenLerngruppe={(lgId) => {
            setOpenPersonId(null);
            setRueckwegPersonId(null);
            setOpenLgId(lgId);
          }}
          onOpenPerson={(pid) => {
            setOpenLgId(null);
            setRueckwegPersonId(null);
            setOpenPersonId(pid);
          }}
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
            if (rueckwegPersonId) {
              setOpenLgId(null);
              setOpenPersonId(rueckwegPersonId);
              setRueckwegPersonId(null);
            }
          }}
          onOpenPerson={(pid) => {
            setOpenLgId(null);
            setRueckwegPersonId(null);
            setOpenPersonId(pid);
          }}
          onClose={() => {
            setOpenLgId(null);
            setRueckwegPersonId(null);
          }}
          onMutateDone={showToast}
        />
      )}

      {/* Schublade der Person (Kontrolle + Durchklick zu Lerngruppen-Schublade mit Rückweg!) */}
      {activePerson && (
        <UvPersonenSchublade
          ws={ws}
          person={activePerson}
          varianteId={varianteId}
          onOpenLerngruppe={(lgId) => {
            setRueckwegPersonId(activePerson.person_id);
            setOpenPersonId(null);
            setOpenLgId(lgId);
          }}
          onClose={() => {
            setOpenPersonId(null);
            setRueckwegPersonId(null);
          }}
        />
      )}
    </div>
  );
}
