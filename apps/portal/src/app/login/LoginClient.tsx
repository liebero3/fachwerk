"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { DemoPerson } from "@/lib/portal-store";
import { formatiereDatumDe, Meldung, PersonenOptionen, sendeJson, useAktion, vollerName } from "../portal-bausteine";

const SCHNELLWAHL_KUERZEL = ["HOF", "MUE", "NOW", "BRA"];

function passtZuSuche(p: DemoPerson, suche: string): boolean {
  const q = suche.trim().toLowerCase();
  return !q || [p.kuerzel, p.name, p.vorname].some((feld) => feld.toLowerCase().includes(q));
}

export function LoginClient({
  schulname,
  stand,
  hatDaten,
  oidcProviders,
  demoAktiv,
  demoPersonen,
}: {
  schulname: string;
  stand: string | null;
  hatDaten: boolean;
  oidcProviders: Array<{ providerId: string; label: string }>;
  demoAktiv: boolean;
  demoPersonen: DemoPerson[];
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(demoPersonen[0]?.person_id ?? "");
  const [suche, setSuche] = useState("");
  const { busy, msg, starte } = useAktion();

  async function handleOidcLogin(providerId: string) {
    await starte(async () => {
      const fallback = "OIDC-Anmeldung konnte nicht gestartet werden.";
      const { data, fehler } = await sendeJson<{ url?: string }>(
        "/api/auth/sign-in/oauth2",
        { providerId, callbackURL: "/" },
        { fallback, netzfehler: "Verbindung zum Anmeldedienst fehlgeschlagen." },
      );
      if (fehler) return fehler;
      if (!data.url) return { type: "err", text: fallback };
      window.location.href = data.url;
      return null;
    });
  }

  async function handleDemoLogin(personId: string) {
    await starte(async () => {
      const { fehler } = await sendeJson("/api/demo-login", { person_id: personId }, {
        fallback: "Demo-Anmeldung fehlgeschlagen.",
        netzfehler: "Netzwerkfehler bei der Anmeldung.",
      });
      if (fehler) return fehler;
      router.push("/");
      router.refresh();
      return null;
    });
  }

  const schnellwahl = demoPersonen.filter((p) => SCHNELLWAHL_KUERZEL.includes(p.kuerzel));
  const gefiltert = demoPersonen.filter((p) => passtZuSuche(p, suche));

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm space-y-5">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wide text-blue-800">
          Fachwerk · Lehrkräfte-Portal
        </div>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">{schulname}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Hier sehen Sie ausschließlich Ihr eigenes Personenblatt, können Unstimmigkeiten melden, freiwillige Wünsche
          eintragen und gemeinsame Vereinbarungen bestätigen.
        </p>
        {stand && (
          <p className="mt-2 text-xs text-slate-500">
            Aktueller Datenstand im Portal: <strong className="font-mono">{formatiereDatumDe(stand)}</strong>
          </p>
        )}
      </div>

      {!hatDaten && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          Das Portal hat noch kein verschlüsseltes Datenpaket aus dem Fachwerk-Kern erhalten. Bitte zuerst im Kern unter{" "}
          <strong>System → Lehrkräfte-Portal</strong> die Schlüssel koppeln und ein Hin-Paket übertragen (bzw. unter{" "}
          <code>/admin</code> einspielen).
        </div>
      )}

      <Meldung msg={msg} />

      {oidcProviders.length > 0 && (
        <div className="space-y-2.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Anmeldung über Schul-SSO (OIDC)
          </div>
          {oidcProviders.map((p) => (
            <button
              key={p.providerId}
              type="button"
              disabled={busy}
              onClick={() => handleOidcLogin(p.providerId)}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Mit {p.label} anmelden
            </button>
          ))}
        </div>
      )}

      {demoAktiv && demoPersonen.length > 0 && (
        <div className="rounded-lg border-2 border-amber-300 bg-amber-50/70 p-4 space-y-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-wide text-amber-950">
              Übungs- &amp; Demobetrieb (nur fiktive Musterschul-Lehrkräfte)
            </div>
            <p className="mt-0.5 text-xs text-amber-900">
              Dieser 1-Klick-Zugang ist doppelt verriegelt (Demo-Flag + signierte Übungsdaten) und mit echten
              Schuldaten technisch gesperrt. Wählen Sie eine fiktive Lehrkraft, um die Lehrkräfte-Sicht auszuprobieren:
            </p>
          </div>

          {schnellwahl.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-amber-950">Beispiel-Lehrkräfte (Schnellwahl):</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {schnellwahl.map((p) => (
                  <button
                    key={p.person_id}
                    type="button"
                    disabled={busy}
                    onClick={() => handleDemoLogin(p.person_id)}
                    className="min-w-0 break-words rounded border border-amber-400 bg-white px-3 py-2 text-left text-xs hover:bg-amber-100 disabled:opacity-50"
                  >
                    <span className="font-mono font-bold text-slate-900">{p.kuerzel}</span>{" "}
                    <span className="text-slate-700">{vollerName(p)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="border-t border-amber-200 pt-3 space-y-2 text-xs">
            <label htmlFor="demo-person-select" className="block font-medium text-amber-950">
              Oder beliebige der {demoPersonen.length} fiktiven Musterschul-Personen wählen:
            </label>
            <input
              type="search"
              value={suche}
              aria-label="Nach Kürzel oder Name filtern"
              onKeyDown={(e) => {
                if (e.key === "Escape" && suche) {
                  e.preventDefault();
                  setSuche("");
                }
              }}
              onChange={(e) => {
                setSuche(e.target.value);
                const first = demoPersonen.find((p) => passtZuSuche(p, e.target.value));
                if (first) setSelectedId(first.person_id);
              }}
              placeholder="Nach Kürzel oder Name filtern…"
              className="w-full min-w-0 rounded border border-amber-300 bg-white px-2.5 py-1.5"
            />
            <div className="flex flex-wrap gap-2 sm:flex-nowrap">
              <select
                id="demo-person-select"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
                className="min-w-0 max-w-full flex-1 rounded border border-amber-300 bg-white px-2.5 py-1.5"
              >
                <PersonenOptionen personen={gefiltert} />
              </select>
              <button
                type="button"
                disabled={busy || !selectedId}
                onClick={() => handleDemoLogin(selectedId)}
                className="shrink-0 rounded bg-amber-800 px-3.5 py-1.5 font-semibold text-white hover:bg-amber-900 disabled:opacity-50"
              >
                Anmelden
              </button>
            </div>
          </div>
        </div>
      )}

      {oidcProviders.length === 0 && !demoAktiv && (
        <p className="break-words rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Es ist noch kein OIDC-Anbieter (z. B. Keycloak) konfiguriert. Hinterlegen Sie{" "}
          <code className="break-all">FACHWERK_PORTAL_OIDC_ISSUER</code>, <code>CLIENT_ID</code> und{" "}
          <code>CLIENT_SECRET</code> in der Umgebung.
        </p>
      )}
    </div>
  );
}
