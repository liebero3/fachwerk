"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export interface ShellPlanOption {
  plan_id: string;
  halbjahr: string;
  art: string;
  partner_plan_id: string | null;
  bezeichnung: string;
}

export interface ShellVarianteOption {
  plan_id: string;
  basis_plan_id: string;
  halbjahr: string;
  bezeichnung: string;
}

interface SearchHit {
  typ: "person" | "fach" | "aufgabe" | "lerngruppe";
  titel: string;
  untertitel: string;
  href: string;
}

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
  userRole,
  plaene,
  varianten,
  aktiverPlanId,
}: {
  schuleName: string;
  uebungsdatenAktiv: boolean;
  userName: string;
  userRole: string;
  plaene: ShellPlanOption[];
  varianten: ShellVarianteOption[];
  aktiverPlanId: string | null;
}) {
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
    const map = new Map<string, { hj1?: ShellPlanOption; hj2?: ShellPlanOption; fallback?: ShellPlanOption }>();
    for (const p of plaene) {
      const sj = schuljahrOf(p.halbjahr);
      const entry = map.get(sj) ?? {};
      const hj = hjOf(p.halbjahr);
      if (hj === "1") entry.hj1 = p;
      else if (hj === "2") entry.hj2 = p;
      else entry.fallback = p;
      map.set(sj, entry);
    }
    return [...map.entries()].map(([sj, v]) => ({ schuljahr: sj, ...v }));
  }, [plaene]);

  const activeSj = activeMeta ? schuljahrOf(activeMeta.halbjahr) : "";
  const activeHj = activeMeta ? hjOf(activeMeta.halbjahr) : null;
  const activeSjGroup = schuljahre.find((s) => s.schuljahr === activeSj);

  // Globale Schnellsuche (Strg+K)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (istSekretariat) return;
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [istSekretariat]);

  useEffect(() => {
    if (searchOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 20);
    } else {
      setSearchQuery("");
      setSearchHits([]);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits([]);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setSearchLoading(true);
      try {
        const params = new URLSearchParams({ q });
        if (effectivePlanId) params.set("plan", effectivePlanId);
        if (activeVariante) params.set("variante", activeVariante.plan_id);
        const res = await fetch(`/api/suche?${params.toString()}`, { signal: ctrl.signal });
        if (res.ok) {
          const data = (await res.json()) as { treffer?: SearchHit[] };
          setSearchHits(data.treffer ?? []);
        }
      } catch {
        // abgebrochen
      } finally {
        setSearchLoading(false);
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [searchOpen, searchQuery, effectivePlanId, activeVariante]);

  function withContext(href: string) {
    const params = new URLSearchParams();
    if (effectivePlanId) params.set("plan", effectivePlanId);
    if (activeVariante) params.set("variante", activeVariante.plan_id);
    const qs = params.toString();
    return qs ? `${href}?${qs}` : href;
  }

  function navigateWithPlan(nextPlanId: string, nextVarianteId?: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (nextPlanId) params.set("plan", nextPlanId);
    else params.delete("plan");
    if (nextVarianteId) params.set("variante", nextVarianteId);
    else params.delete("variante");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  function handleSchuljahrChange(sj: string) {
    const grp = schuljahre.find((s) => s.schuljahr === sj);
    if (!grp) return;
    const target =
      (activeHj === "2" ? grp.hj2 : grp.hj1) ?? grp.hj1 ?? grp.hj2 ?? grp.fallback;
    if (target) {
      navigateWithPlan(target.plan_id);
    }
  }

  function handleHjSwitch(hj: "1" | "2") {
    if (!activeSjGroup) return;
    const target = hj === "1" ? activeSjGroup.hj1 : activeSjGroup.hj2;
    if (target && target.plan_id !== effectivePlanId) {
      navigateWithPlan(target.plan_id);
    }
  }

  function handleVarianteChange(val: string) {
    navigateWithPlan(effectivePlanId, val || undefined);
  }

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  const nav = istSekretariat
    ? [
        { href: "/sekretariat", label: "Sekretariat", match: (p: string) => p.startsWith("/sekretariat") },
        { href: "/system", label: "System (2FA)", match: (p: string) => p.startsWith("/system") },
      ]
    : [
        { href: "/", label: "Lagebild", match: (p: string) => p === "/" },
        { href: "/uv", label: "Unterrichtsverteilung", match: (p: string) => p.startsWith("/uv") },
        { href: "/faecher", label: "Fächer & Vorschau", match: (p: string) => p.startsWith("/faecher") },
        { href: "/aufgaben", label: "Aufgaben & GVP", match: (p: string) => p.startsWith("/aufgaben") },
        { href: "/kollegium", label: "Kollegium", match: (p: string) => p.startsWith("/kollegium") },
        { href: "/sekretariat", label: "Sekretariat", match: (p: string) => p.startsWith("/sekretariat") },
        { href: "/import", label: "SVWS-Import", match: (p: string) => p.startsWith("/import") },
        { href: "/system", label: "System", match: (p: string) => p.startsWith("/system") },
      ];

  return (
    <div className="no-print">
      {uebungsdatenAktiv && (
        <div
          role="status"
          className="border-b border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-950"
        >
          Übungs- / Testdaten aktiv ({schuleName}) – kein Produktivbestand
        </div>
      )}

      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-4">
            <Link href={withContext("/")} className="text-base font-bold tracking-tight text-slate-900">
              Fachwerk
            </Link>
            <nav aria-label="Hauptnavigation" className="flex flex-wrap items-center gap-1">
              {nav.map((item) => {
                const active = item.match(pathname);
                return (
                  <Link
                    key={item.href}
                    href={withContext(item.href)}
                    className={`rounded px-2.5 py-1.5 text-sm font-medium ${
                      active
                        ? "bg-slate-900 text-white"
                        : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {plaene.length > 0 && activeMeta && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {/* Wähler 1: Zeitraum (Schuljahr + [1. HJ] / [2. HJ]) */}
                <div className="flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1">
                  <label htmlFor="sj-select" className="text-[11px] font-medium text-slate-500">
                    Zeitraum:
                  </label>
                  <select
                    id="sj-select"
                    value={activeSj}
                    onChange={(e) => handleSchuljahrChange(e.target.value)}
                    className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-semibold text-slate-900"
                  >
                    {schuljahre.map((s) => (
                      <option key={s.schuljahr} value={s.schuljahr}>
                        {s.schuljahr}
                      </option>
                    ))}
                  </select>
                  <div className="inline-flex rounded border border-slate-300 bg-white p-0.5 text-xs" role="group" aria-label="Halbjahr">
                    <button
                      type="button"
                      disabled={!activeSjGroup?.hj1}
                      onClick={() => handleHjSwitch("1")}
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        activeHj === "1"
                          ? "bg-slate-900 text-white"
                          : "text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                      }`}
                    >
                      1. HJ
                    </button>
                    <button
                      type="button"
                      disabled={!activeSjGroup?.hj2}
                      onClick={() => handleHjSwitch("2")}
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        activeHj === "2"
                          ? "bg-slate-900 text-white"
                          : "text-slate-700 hover:bg-slate-100 disabled:text-slate-300"
                      }`}
                    >
                      2. HJ
                    </button>
                  </div>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                      activeMeta.art === "gültig"
                        ? "bg-emerald-100 text-emerald-900"
                        : activeMeta.art === "Planung"
                          ? "bg-blue-100 text-blue-900"
                          : "bg-slate-200 text-slate-800"
                    }`}
                  >
                    {activeMeta.art === "gültig"
                      ? "Gültig"
                      : activeMeta.art === "Planung"
                        ? "Planung"
                        : "Abgeschlossen"}
                  </span>
                </div>

                {/* Wähler 2: Stand (Hauptplan vs. Variante, nur bei Planung und Schulleitung) */}
                {!istSekretariat && activeMeta.art === "Planung" && (
                  <div className="flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-1">
                    <label htmlFor="stand-select" className="text-[11px] font-medium text-slate-500">
                      Stand:
                    </label>
                    <select
                      id="stand-select"
                      value={activeVariante?.plan_id ?? ""}
                      onChange={(e) => handleVarianteChange(e.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-900"
                    >
                      <option value="">Hauptplan</option>
                      {planVarianten.map((v) => (
                        <option key={v.plan_id} value={v.plan_id}>
                          Variante: {v.bezeichnung}
                        </option>
                      ))}
                    </select>
                    <Link
                      href={`/varianten?plan=${encodeURIComponent(effectivePlanId)}${activeVariante ? `&variante=${encodeURIComponent(activeVariante.plan_id)}` : ""}`}
                      className="rounded border border-purple-200 bg-white px-1.5 py-0.5 text-[11px] font-medium text-purple-900 hover:bg-purple-50"
                      title="Varianten anlegen oder vergleichen"
                    >
                      ±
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
                onClick={handleSignOut}
                className="rounded border border-slate-300 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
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
                  href={`/varianten?plan=${encodeURIComponent(effectivePlanId)}&variante=${encodeURIComponent(activeVariante.plan_id)}`}
                  className="rounded bg-purple-800 px-2.5 py-1 font-medium text-white hover:bg-purple-900"
                >
                  Mit Hauptplan vergleichen & übernehmen
                </Link>
                <button
                  type="button"
                  onClick={() => handleVarianteChange("")}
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
      </header>

      {/* Schnellsuche-Dialog (Strg+K) */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 px-4 pt-20"
          onClick={() => setSearchOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Globale Schnellsuche"
            className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-slate-200 px-3 py-2.5">
              <input
                ref={searchInputRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Kürzel, Name oder Fach suchen…"
                className="w-full bg-transparent text-sm text-slate-900 outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="ml-2 rounded border border-slate-200 px-1.5 py-0.5 text-xs text-slate-500 hover:bg-slate-100"
              >
                Esc
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {!searchQuery.trim() ? (
                <p className="px-2 py-4 text-center text-xs text-slate-500">
                  Tippen Sie ein Kürzel (z. B. HOF), einen Namen oder ein Fach (z. B. Chemie).
                </p>
              ) : searchLoading ? (
                <p className="px-2 py-4 text-center text-xs text-slate-500">Suche läuft…</p>
              ) : searchHits.length === 0 ? (
                <p className="px-2 py-4 text-center text-xs text-slate-500">Keine Treffer.</p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {searchHits.map((hit, idx) => (
                    <li key={`${hit.typ}-${idx}`}>
                      <Link
                        href={hit.href}
                        onClick={() => setSearchOpen(false)}
                        className="flex items-center justify-between rounded px-2.5 py-2 text-sm hover:bg-slate-100"
                      >
                        <div>
                          <div className="font-medium text-slate-900">{hit.titel}</div>
                          <div className="text-xs text-slate-500">{hit.untertitel}</div>
                        </div>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                          {hit.typ === "person"
                            ? "Person"
                            : hit.typ === "fach"
                              ? "Fach"
                              : hit.typ === "aufgabe"
                                ? "Aufgabe"
                                : "Lerngruppe"}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AppShell({
  schuleName,
  uebungsdatenAktiv,
  userName,
  userRole = "schulleitung",
  plaene,
  varianten,
  aktiverPlanId,
  children,
}: {
  schuleName: string;
  uebungsdatenAktiv: boolean;
  userName: string;
  userRole?: string;
  plaene: ShellPlanOption[];
  varianten: ShellVarianteOption[];
  aktiverPlanId: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col">
      <Suspense fallback={<div className="h-14 border-b border-slate-200 bg-white no-print" />}>
        <AppShellHeader
          schuleName={schuleName}
          uebungsdatenAktiv={uebungsdatenAktiv}
          userName={userName}
          userRole={userRole}
          plaene={plaene}
          varianten={varianten}
          aktiverPlanId={aktiverPlanId}
        />
      </Suspense>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
