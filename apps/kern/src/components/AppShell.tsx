"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";

export interface ShellPlanOption {
  plan_id: string;
  halbjahr: string;
  art: string;
  bezeichnung: string;
}

function AppShellHeader({
  schuleName,
  uebungsdatenAktiv,
  userName,
  plaene,
  aktiverPlanId,
}: {
  schuleName: string;
  uebungsdatenAktiv: boolean;
  userName: string;
  plaene: ShellPlanOption[];
  aktiverPlanId: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const currentPlan = searchParams.get("plan") || aktiverPlanId || "";
  const activeMeta = plaene.find((p) => p.plan_id === currentPlan);

  function withPlan(href: string) {
    return currentPlan ? `${href}?plan=${encodeURIComponent(currentPlan)}` : href;
  }

  function handlePlanChange(nextPlan: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (nextPlan) params.set("plan", nextPlan);
    else params.delete("plan");
    router.push(`${pathname}?${params.toString()}`);
  }

  async function handleSignOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  const nav = [
    { href: "/kollegium", label: "Kollegium" },
    { href: "/faecher", label: "Fachbilanz" },
    { href: "/import", label: "SVWS-Import" },
    { href: "/system", label: "System & Sicherung" },
  ];

  return (
    <>
      {uebungsdatenAktiv && (
        <div
          role="status"
          className="border-b border-amber-300 bg-amber-100 px-4 py-1.5 text-center text-xs font-medium text-amber-950"
        >
          Übungs- / Testdaten aktiv ({schuleName}) – kein Produktivbestand
        </div>
      )}

      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-4">
            <Link href={withPlan("/kollegium")} className="text-base font-bold tracking-tight text-slate-900">
              Fachwerk
            </Link>
            <nav aria-label="Hauptnavigation" className="flex items-center gap-1">
              {nav.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={withPlan(item.href)}
                    className={`rounded px-3 py-1.5 text-sm font-medium ${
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

          <div className="flex flex-wrap items-center gap-3">
            {plaene.length > 0 && (
              <div className="flex items-center gap-2 text-sm">
                <label htmlFor="plan-select" className="text-xs font-medium text-slate-500">
                  Zeitraum / Stand:
                </label>
                <select
                  id="plan-select"
                  value={currentPlan}
                  onChange={(e) => handlePlanChange(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 text-sm font-medium text-slate-900"
                >
                  {plaene.map((p) => (
                    <option key={p.plan_id} value={p.plan_id}>
                      {p.halbjahr} ({p.art})
                    </option>
                  ))}
                </select>
                {activeMeta && (
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-semibold ${
                      activeMeta.art === "gültig"
                        ? "bg-emerald-100 text-emerald-900"
                        : activeMeta.art === "Planung"
                          ? "bg-blue-100 text-blue-900"
                          : "bg-slate-200 text-slate-800"
                    }`}
                  >
                    {activeMeta.art === "gültig"
                      ? "Gültig (SVWS-Felder gesperrt)"
                      : activeMeta.art}
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center gap-2 border-l border-slate-200 pl-3 text-xs text-slate-600">
              <span>{userName}</span>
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
      </header>
    </>
  );
}

export function AppShell({
  schuleName,
  uebungsdatenAktiv,
  userName,
  plaene,
  aktiverPlanId,
  children,
}: {
  schuleName: string;
  uebungsdatenAktiv: boolean;
  userName: string;
  plaene: ShellPlanOption[];
  aktiverPlanId: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen flex flex-col">
      <Suspense fallback={<div className="h-14 border-b border-slate-200 bg-white" />}>
        <AppShellHeader
          schuleName={schuleName}
          uebungsdatenAktiv={uebungsdatenAktiv}
          userName={userName}
          plaene={plaene}
          aktiverPlanId={aktiverPlanId}
        />
      </Suspense>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
