"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { KEINE_VERBINDUNG, sendeJson } from "@/lib/api-client";
import { anmeldeFehler, authClient } from "@/lib/auth-client";
import { useDialog } from "@/lib/dialog";
import { darfVerwerfen } from "@/lib/ungespeichert";

interface ShellPlanOption {
  plan_id: string;
  halbjahr: string;
  art: string;
  partner_plan_id: string | null;
  bezeichnung: string;
}

interface ShellVarianteOption {
  plan_id: string;
  basis_plan_id: string | null;
  halbjahr: string;
  bezeichnung: string;
}

interface ShellProps {
  schuleName: string;
  uebungsdatenAktiv: boolean;
  userName: string;
  userRole?: string;
  plaene: ShellPlanOption[];
  varianten: ShellVarianteOption[];
  aktiverPlanId: string | null;
}

interface SearchHit {
  typ: "person" | "fach" | "aufgabe" | "lerngruppe";
  titel: string;
  untertitel: string;
  href: string;
}

const TREFFER_TEXT = { person: "Person", fach: "Fach", aufgabe: "Aufgabe", lerngruppe: "Lerngruppe" };

const PLANART: Record<string, { text: string; farbe: string }> = {
  gültig: { text: "Gültig", farbe: "bg-emerald-100 text-emerald-900" },
  Planung: { text: "Planung", farbe: "bg-blue-100 text-blue-900" },
};
const ABGESCHLOSSEN = { text: "Abgeschlossen", farbe: "bg-slate-200 text-slate-800" };

const NAV_SEKRETARIAT = [
  ["/sekretariat", "Sekretariat"],
  ["/system", "System (2FA)"],
] as const;
const NAV_SCHULLEITUNG = [
  ["/", "Lagebild"],
  ["/uv", "Unterrichtsverteilung"],
  ["/faecher", "Fächer & Vorschau"],
  ["/aufgaben", "Aufgaben & GVP"],
  ["/kollegium", "Kollegium"],
  ["/sekretariat", "Sekretariat"],
  ["/import", "SVWS-Import"],
  ["/system", "System"],
] as const;

function schuljahrOf(halbjahr: string): string {
  return halbjahr.replace(/-[12]$/, "");
}

function hjOf(halbjahr: string): "1" | "2" | null {
  if (halbjahr.endsWith("-1")) return "1";
  if (halbjahr.endsWith("-2")) return "2";
  return null;
}

function AppShellHeader({
  schuleName,
  uebungsdatenAktiv,
  userName,
  userRole = "schulleitung",
  plaene,
  varianten,
  aktiverPlanId,
}: ShellProps) {
  const istSekretariat = userRole === "sekretariat";
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();

  const currentPlan = searchParams.get("plan") || aktiverPlanId || "";
  const standardMeta = plaene.find((p) => p.plan_id === aktiverPlanId) ?? plaene.find((p) => p.art === "gültig") ?? plaene[0];
  const activeMeta = plaene.find((p) => p.plan_id === currentPlan) ?? standardMeta;
  const effectivePlanId = activeMeta?.plan_id ?? "";

  const planVarianten = useMemo(
    () =>
      activeMeta?.art === "Planung"
        ? varianten.filter((v) => v.basis_plan_id === effectivePlanId)
        : [],
    [varianten, activeMeta, effectivePlanId],
  );

  const requestedVariante = searchParams.get("variante") || "";
  const activeVariante = planVarianten.find((v) => v.plan_id === requestedVariante) ?? null;

  // Schuljahre gruppieren
  const schuljahre = useMemo(() => {
    const map = new Map<string, { schuljahr: string } & Partial<Record<"1" | "2" | "fallback", ShellPlanOption>>>();
    for (const p of plaene) {
      const schuljahr = schuljahrOf(p.halbjahr);
      map.set(schuljahr, { schuljahr, ...map.get(schuljahr), [hjOf(p.halbjahr) ?? "fallback"]: p });
    }
    return [...map.values()];
  }, [plaene]);

  const activeSj = activeMeta ? schuljahrOf(activeMeta.halbjahr) : "";
  const activeHj = activeMeta ? hjOf(activeMeta.halbjahr) : null;
  const activeSjGroup = schuljahre.find((s) => s.schuljahr === activeSj);

  /** Gewählter Planstand und gewählte Variante als URL-Parameter. */
  const kontextParams = useCallback(() => {
    const params = new URLSearchParams();
    if (effectivePlanId) params.set("plan", effectivePlanId);
    if (activeVariante) params.set("variante", activeVariante.plan_id);
    return params;
  }, [effectivePlanId, activeVariante]);

  // Globale Schnellsuche (Strg+K)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [geladenQuery, setGeladenQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [gewaehlt, setGewaehlt] = useState(0);
  const [meldetAb, setMeldetAb] = useState(false);
  const [abmeldeFehler, setAbmeldeFehler] = useState<string | null>(null);
  const trefferRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const headerRef = useRef<HTMLElement>(null);
  const suchdialog = useDialog(searchOpen, () => setSearchOpen(false));
  const suchbegriff = searchQuery.trim();
  const sucheLaeuft = Boolean(suchbegriff) && (searchLoading || suchbegriff !== geladenQuery);

  // Höhe der haftenden Kopfzeile (inkl. Varianten-/Archiv-Leiste) für mitlaufende Elemente bereitstellen
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const aktualisiere = () =>
      document.documentElement.style.setProperty("--kopf-hoehe", `${Math.ceil(el.getBoundingClientRect().height)}px`);
    aktualisiere();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(aktualisiere);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--kopf-hoehe");
    };
  }, []);

  useEffect(() => {
    if (istSekretariat) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [istSekretariat]);

  useEffect(() => {
    if (searchOpen) return;
    setSearchQuery("");
    setGeladenQuery("");
    setSearchHits([]);
    setSearchLoading(false);
    setSearchError(null);
    setGewaehlt(0);
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    setSearchError(null);
    if (!suchbegriff) {
      setSearchHits([]);
      setGeladenQuery("");
      setSearchLoading(false);
      return;
    }
    setSearchLoading(true);
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      const params = kontextParams();
      params.set("q", suchbegriff);
      const r = await sendeJson<{ treffer?: SearchHit[] }>(`/api/suche?${params}`, null, {
        method: "GET",
        signal: ctrl.signal,
        fallback: "Die Suche ist fehlgeschlagen.",
      });
      // Eine abgelöste Anfrage darf die Anzeige der neueren nicht verändern
      if (ctrl.signal.aborted) return;
      setSearchHits(r.data.treffer ?? []);
      setSearchError(r.ok ? null : r.error);
      setGeladenQuery(suchbegriff);
      setGewaehlt(0);
      setSearchLoading(false);
    }, 150);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchOpen, suchbegriff, kontextParams]);

  /** Pfeiltasten wählen einen Treffer, Enter öffnet ihn; der Fokus bleibt im Suchfeld. */
  function handleSuchtaste(e: React.KeyboardEvent) {
    if (e.key === "Enter" && sucheLaeuft) {
      e.preventDefault();
      return;
    }
    const richtung = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (suchhinweis || sucheLaeuft || (!richtung && e.key !== "Enter")) return;
    e.preventDefault();
    if (!richtung) {
      trefferRefs.current[gewaehlt]?.click();
      return;
    }
    const neu = (gewaehlt + richtung + searchHits.length) % searchHits.length;
    setGewaehlt(neu);
    trefferRefs.current[neu]?.scrollIntoView({ block: "nearest" });
  }

  function withContext(href: string) {
    const qs = kontextParams().toString();
    return qs ? `${href}?${qs}` : href;
  }

  function navigateWithPlan(nextPlanId: string, nextVarianteId?: string) {
    if (!darfVerwerfen()) return;
    const params = new URLSearchParams(searchParams.toString());
    for (const [name, wert] of [["plan", nextPlanId], ["variante", nextVarianteId]] as const) {
      if (wert) params.set(name, wert);
      else params.delete(name);
    }
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  function handleSchuljahrChange(sj: string) {
    const grp = schuljahre.find((s) => s.schuljahr === sj);
    const target = grp?.[activeHj ?? "1"] ?? grp?.["1"] ?? grp?.["2"] ?? grp?.fallback;
    if (target) navigateWithPlan(target.plan_id);
  }

  function handleHjSwitch(hj: "1" | "2") {
    const target = activeSjGroup?.[hj];
    if (target && target.plan_id !== effectivePlanId) navigateWithPlan(target.plan_id);
  }

  async function handleSignOut() {
    if (meldetAb || !darfVerwerfen()) return;
    setAbmeldeFehler(null);
    setMeldetAb(true);
    try {
      const res = await authClient.signOut();
      if (res?.error) {
        setAbmeldeFehler(anmeldeFehler(res.error, "Abmelden fehlgeschlagen."));
        return;
      }
      router.push("/login");
      router.refresh();
    } catch {
      setAbmeldeFehler(KEINE_VERBINDUNG);
    } finally {
      setMeldetAb(false);
    }
  }

  const variantenHref =
    `/varianten?plan=${encodeURIComponent(effectivePlanId)}` +
    (activeVariante ? `&variante=${encodeURIComponent(activeVariante.plan_id)}` : "");
  const planart = PLANART[activeMeta?.art ?? ""] ?? ABGESCHLOSSEN;
  const suchhinweis = !suchbegriff
    ? "Tippen Sie ein Kürzel (z. B. HOF), einen Namen oder ein Fach (z. B. Chemie)."
    : sucheLaeuft
      ? "Suche läuft…"
      : searchError ?? (searchHits.length === 0
        ? "Keine Treffer."
        : null);

  const aufVarianten = pathname.startsWith("/varianten");

  return (
    <>
      <a
        href="#inhalt"
        className="no-print sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-50 focus:rounded focus:bg-slate-900 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Zum Inhalt springen
      </a>
      {uebungsdatenAktiv && (
        <div
          role="status"
          className="no-print border-b border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-950"
        >
          Übungs- / Testdaten aktiv ({schuleName}) – kein Produktivbestand
        </div>
      )}

      <header ref={headerRef} className="no-print sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5">
            <Link href={withContext("/")} className="text-base font-bold tracking-tight text-slate-900">
              Fachwerk
            </Link>
            <nav aria-label="Hauptnavigation" className="flex flex-wrap items-center gap-1">
              {(istSekretariat ? NAV_SEKRETARIAT : NAV_SCHULLEITUNG).map(([href, label]) => {
                const aktiv = href === "/" ? pathname === "/" : pathname.startsWith(href);
                return (
                  <Link
                    key={href}
                    href={withContext(href)}
                    aria-current={aktiv ? "page" : undefined}
                    className={`rounded px-2.5 py-1.5 text-sm font-medium ${
                      aktiv ? "bg-slate-900 text-white" : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
            {plaene.length > 0 && activeMeta && (
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-sm">
                {/* Wähler 1: Zeitraum (Schuljahr + [1. HJ] / [2. HJ]) */}
                <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1">
                  <label htmlFor="sj-select" className="text-[11px] font-medium text-slate-500">
                    Zeitraum:
                  </label>
                  <select
                    id="sj-select"
                    value={activeSj}
                    onChange={(e) => handleSchuljahrChange(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold text-slate-900"
                  >
                    {schuljahre.map((s) => (
                      <option key={s.schuljahr} value={s.schuljahr}>
                        {s.schuljahr}
                      </option>
                    ))}
                  </select>
                  <div className="inline-flex rounded border border-slate-300 bg-white p-0.5 text-xs" role="group" aria-label="Halbjahr">
                    {(["1", "2"] as const).map((hj) => (
                      <button
                        key={hj}
                        type="button"
                        aria-pressed={activeHj === hj}
                        disabled={!activeSjGroup?.[hj]}
                        onClick={() => handleHjSwitch(hj)}
                        className={`rounded px-2 py-1 font-medium ${
                          activeHj === hj
                            ? "bg-slate-900 text-white"
                            : "text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                        }`}
                      >
                        {hj}. HJ
                      </button>
                    ))}
                  </div>
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${planart.farbe}`}>
                    {planart.text}
                  </span>
                </div>

                {/* Wähler 2: Stand (Hauptplan vs. Variante, nur bei Planung und Schulleitung) */}
                {!istSekretariat && (activeMeta.art === "Planung" || aufVarianten) && (
                  <div className="flex max-w-full flex-wrap items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1">
                    {activeMeta.art === "Planung" && (
                      <>
                        <label htmlFor="stand-select" className="text-[11px] font-medium text-slate-500">
                          Stand:
                        </label>
                        <select
                          id="stand-select"
                          value={activeVariante?.plan_id ?? ""}
                          onChange={(e) => navigateWithPlan(effectivePlanId, e.target.value)}
                          title={activeVariante ? `Variante: ${activeVariante.bezeichnung}` : "Hauptplan"}
                          className="max-w-44 truncate rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900"
                        >
                          <option value="">Hauptplan</option>
                          {planVarianten.map((v) => (
                            <option key={v.plan_id} value={v.plan_id}>
                              Variante: {v.bezeichnung}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    <Link
                      href={variantenHref}
                      aria-current={aufVarianten ? "page" : undefined}
                      className={`rounded border px-2 py-1 text-xs font-medium ${
                        aufVarianten
                          ? "border-purple-800 bg-purple-800 text-white"
                          : "border-purple-200 bg-white text-purple-900 hover:bg-purple-50"
                      }`}
                      title="Varianten anlegen oder vergleichen"
                    >
                      Varianten
                    </Link>
                  </div>
                )}
              </div>
            )}

            {!istSekretariat && (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                title="Schnellsuche (Strg+K)"
                className="flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
              >
                <span>Suche</span>
                <kbd className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-500">
                  Strg+K
                </kbd>
              </button>
            )}

            <div className="flex items-center gap-2 border-l border-slate-200 pl-2.5 text-xs text-slate-600">
              <span className="hidden sm:inline">{userName}</span>
              <button
                type="button"
                disabled={meldetAb}
                onClick={handleSignOut}
                className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                Abmelden
              </button>
            </div>
          </div>
        </div>

        {/* Durchgehende Varianten-Aktionsleiste (UI/UX-Konzept Prinzip 2) */}
        {activeVariante && (
          <div
            role="region"
            aria-label="Aktive Arbeitsvariante"
            className="border-t border-purple-200 bg-purple-50 px-4 py-2 text-xs text-purple-950"
          >
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
              <div>
                <strong>Arbeitsvariante „{activeVariante.bezeichnung}“</strong> – zählt noch nicht für den
                Hauptplan ({activeMeta?.halbjahr}). Stammdaten bleiben vom Hauptplan getrennt.
              </div>
              <div className="flex items-center gap-2">
                <Link
                  href={variantenHref}
                  className="rounded bg-purple-800 px-2.5 py-1 font-medium text-white hover:bg-purple-900"
                >
                  Mit Hauptplan vergleichen & übernehmen
                </Link>
                <button
                  type="button"
                  onClick={() => navigateWithPlan(effectivePlanId)}
                  className="rounded border border-purple-300 bg-white px-2.5 py-1 font-medium text-purple-900 hover:bg-purple-100"
                >
                  Zurück zum Hauptplan
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Archiv-Hinweiszeile für abgeschlossene Planstände */}
        {activeMeta?.art === "abgeschlossen" && (
          <div
            role="status"
            className="border-t border-slate-300 bg-slate-100 px-4 py-1.5 text-center text-xs font-medium text-slate-700"
          >
            Archiv-Planstand ({activeMeta.halbjahr}) – abgeschlossen und schreibgeschützt
          </div>
        )}
        {abmeldeFehler && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 border-t border-red-300 bg-red-50 px-4 py-1.5 text-xs text-red-900"
          >
            <span>{abmeldeFehler}</span>
            <button
              type="button"
              onClick={() => setAbmeldeFehler(null)}
              aria-label="Fehlermeldung schließen"
              className="rounded px-1.5 py-0.5 text-red-900 hover:bg-red-100"
            >
              ×
            </button>
          </div>
        )}
      </header>

      {/* Schnellsuche-Dialog (Strg+K) */}
      {searchOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 px-4 pt-20"
          onClick={() => setSearchOpen(false)}
        >
          <div
            ref={(el) => {
              suchdialog.current = el;
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Schnellsuche"
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-slate-200 px-3 py-2.5">
              <input
                data-autofokus
                type="search"
                role="combobox"
                aria-label="Kürzel, Name, Fach oder Aufgabe suchen"
                aria-expanded={!suchhinweis}
                aria-controls={suchhinweis ? undefined : "suchtreffer"}
                aria-activedescendant={suchhinweis ? undefined : `suchtreffer-${gewaehlt}`}
                onKeyDown={handleSuchtaste}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Kürzel, Name, Fach oder Aufgabe suchen…"
                className="w-full bg-transparent text-sm text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="ml-2 rounded border border-slate-300 px-2 py-1 text-xs text-slate-600 hover:bg-slate-100"
              >
                Schließen
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {suchhinweis ? (
                <p
                  role={searchError ? "alert" : "status"}
                  className={`px-2 py-4 text-center text-xs ${searchError ? "text-red-900" : "text-slate-600"}`}
                >
                  {suchhinweis}
                </p>
              ) : (
                <ul id="suchtreffer" role="listbox" aria-label="Treffer" className="divide-y divide-slate-100">
                  {searchHits.map((hit, idx) => (
                    <li key={`${hit.typ}-${idx}`} role="presentation">
                      <Link
                        ref={(el) => {
                          trefferRefs.current[idx] = el;
                        }}
                        id={`suchtreffer-${idx}`}
                        role="option"
                        aria-selected={idx === gewaehlt}
                        tabIndex={-1}
                        href={hit.href}
                        onClick={() => setSearchOpen(false)}
                        onMouseMove={() => setGewaehlt(idx)}
                        className={`flex items-center justify-between rounded px-2.5 py-2 text-sm ${
                          idx === gewaehlt ? "bg-blue-100" : ""
                        }`}
                      >
                        <div>
                          <div className="font-medium text-slate-900">{hit.titel}</div>
                          <div className="text-xs text-slate-600">{hit.untertitel}</div>
                        </div>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                          {TREFFER_TEXT[hit.typ]}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!suchhinweis && (
              <p className="border-t border-slate-200 px-3 py-1.5 text-[11px] text-slate-600">
                ↑ ↓ wählen · Enter öffnen · Esc schließen
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** Hinweis, wenn der angefragte Planstand oder die Variante nicht wie gewünscht geöffnet werden konnte. */
export function Kontexthinweis({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
      {text}
    </div>
  );
}

export function AppShell({ children, ...kopf }: ShellProps & { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col">
      <Suspense fallback={<div className="h-14 border-b border-slate-200 bg-white no-print" />}>
        <AppShellHeader {...kopf} />
      </Suspense>
      <main id="inhalt" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-4 py-6 outline-none">{children}</main>
    </div>
  );
}
