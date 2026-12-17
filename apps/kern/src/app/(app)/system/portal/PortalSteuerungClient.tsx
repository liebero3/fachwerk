"use client";

import { useState } from "react";
import type { PortalStatusAnsicht } from "@fachwerk/fach";

export function PortalSteuerungClient({ initialStatus }: { initialStatus: PortalStatusAnsicht }) {
  const [status, setStatus] = useState<PortalStatusAnsicht>(initialStatus);
  const [portalUrl, setPortalUrl] = useState(initialStatus.portal_url ?? "");
  const [syncToken, setSyncToken] = useState("");
  const [portalKeysJson, setPortalKeysJson] = useState(
    initialStatus.portal_public_keys
      ? JSON.stringify(
          {
            sign_pub_jwk: initialStatus.portal_public_keys.sign_pub_jwk,
            enc_pub_jwk: initialStatus.portal_public_keys.enc_pub_jwk,
          },
          null,
          2,
        )
      : "",
  );
  const [rotationBestaetigt, setRotationBestaetigt] = useState(false);
  const [keyVorschau, setKeyVorschau] = useState<{
    portal_url: string;
    sign_pub_jwk: Record<string, unknown>;
    enc_pub_jwk: Record<string, unknown>;
    sign_fingerabdruck: string;
    enc_fingerabdruck: string;
    sign_fingerabdruck_kurz: string;
    enc_fingerabdruck_kurz: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [warnungen, setWarnungen] = useState<string[]>([]);

  const [suche, setSuche] = useState("");
  const [erzeugterCode, setErzeugterCode] = useState<{
    kuerzel: string;
    code: string;
    gueltig_bis: string;
  } | null>(null);

  const kernBundleText = JSON.stringify(
    {
      sign_pub_jwk: status.kern_public_keys.sign_pub_jwk,
      enc_pub_jwk: status.kern_public_keys.enc_pub_jwk,
    },
    null,
    2,
  );

  async function postPortal(body: Record<string, unknown>) {
    const res = await fetch("/api/portal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok || !json.ok) {
      throw new Error(String(json.error ?? "Aktion fehlgeschlagen."));
    }
    return json;
  }

  async function handleFetchKeyVorschau() {
    setBusy(true);
    setMsg(null);
    setWarnungen([]);
    try {
      const res = await postPortal({
        aktion: "public_keys_vorschau",
        portal_url: portalUrl.trim(),
      });
      setKeyVorschau(
        res.vorschau as {
          portal_url: string;
          sign_pub_jwk: Record<string, unknown>;
          enc_pub_jwk: Record<string, unknown>;
          sign_fingerabdruck: string;
          enc_fingerabdruck: string;
          sign_fingerabdruck_kurz: string;
          enc_fingerabdruck_kurz: string;
        },
      );
      setMsg({
        type: "ok",
        text: "Portal-Schlüssel als Vorschau geladen. Bitte Fingerabdrücke mit /admin im Portal vergleichen und erst danach bestätigen.",
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Vorschau fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmKeyVorschau() {
    if (!keyVorschau) return;
    setBusy(true);
    setMsg(null);
    setWarnungen([]);
    try {
      const res = await postPortal({
        aktion: "konfig_speichern",
        portal_url: keyVorschau.portal_url,
        ...(syncToken.trim() ? { sync_token: syncToken.trim() } : {}),
        portal_sign_pub_jwk: keyVorschau.sign_pub_jwk,
        portal_enc_pub_jwk: keyVorschau.enc_pub_jwk,
        erwarteter_sign_fingerabdruck: keyVorschau.sign_fingerabdruck,
        erwarteter_enc_fingerabdruck: keyVorschau.enc_fingerabdruck,
        schluessel_rotation_bestaetigt: rotationBestaetigt,
      });
      const next = res.status as PortalStatusAnsicht;
      setStatus(next);
      if (next.portal_public_keys) {
        setPortalKeysJson(
          JSON.stringify(
            {
              sign_pub_jwk: next.portal_public_keys.sign_pub_jwk,
              enc_pub_jwk: next.portal_public_keys.enc_pub_jwk,
            },
            null,
            2,
          ),
        );
      }
      setKeyVorschau(null);
      setRotationBestaetigt(false);
      setSyncToken("");
      setMsg({
        type: "ok",
        text: "Bestätigte Portal-Schlüssel gespeichert und Kanal-ID eingerichtet.",
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Speichern fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveKonfig() {
    setBusy(true);
    setMsg(null);
    setWarnungen([]);
    try {
      let signPub: Record<string, unknown> | undefined;
      let encPub: Record<string, unknown> | undefined;
      if (portalKeysJson.trim()) {
        const parsed = JSON.parse(portalKeysJson) as {
          sign_pub_jwk?: Record<string, unknown>;
          enc_pub_jwk?: Record<string, unknown>;
        };
        if (!parsed.sign_pub_jwk || !parsed.enc_pub_jwk) {
          throw new Error("Das Schlüsselbündel muss sign_pub_jwk und enc_pub_jwk enthalten.");
        }
        signPub = parsed.sign_pub_jwk;
        encPub = parsed.enc_pub_jwk;
      }

      const res = await postPortal({
        aktion: "konfig_speichern",
        portal_url: portalUrl.trim() || null,
        ...(syncToken.trim() ? { sync_token: syncToken.trim() } : {}),
        ...(signPub && encPub
          ? {
              portal_sign_pub_jwk: signPub,
              portal_enc_pub_jwk: encPub,
              schluessel_rotation_bestaetigt: rotationBestaetigt,
            }
          : {}),
      });
      const next = res.status as PortalStatusAnsicht;
      setStatus(next);
      if (next.portal_public_keys) {
        setPortalKeysJson(
          JSON.stringify(
            {
              sign_pub_jwk: next.portal_public_keys.sign_pub_jwk,
              enc_pub_jwk: next.portal_public_keys.enc_pub_jwk,
            },
            null,
            2,
          ),
        );
      }
      setRotationBestaetigt(false);
      setSyncToken("");
      setMsg({
        type: "ok",
        text: "Portal-Verbindung gespeichert.",
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Speichern fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleDirectSync() {
    setBusy(true);
    setMsg(null);
    setWarnungen([]);
    try {
      const res = await postPortal({ aktion: "sync_mit_portal" });
      const next = res.status as PortalStatusAnsicht;
      setStatus(next);
      const imp = res.import_ergebnis as
        | {
            paket_nr: number;
            wuensche_gesetzt: number;
            wuensche_geloescht: number;
            qualifikationen_gesetzt: number;
            rueckmeldungen_neu: number;
            vereinbarungen_bestaetigt: number;
            oidc_kopplungen: number;
            warnungen: string[];
          }
        | null
        | undefined;
      const alleWarnungen = [...(imp?.warnungen ?? [])];
      if (typeof res.portal_quarantaene_anzahl === "number" && res.portal_quarantaene_anzahl > 0) {
        alleWarnungen.push(
          `Im Portal wurden ${res.portal_quarantaene_anzahl} fehlerhafte Einzelmutationen in Quarantäne isoliert und nicht übertragen.`,
        );
      }
      if (res.portal_weitere_offen === true) {
        alleWarnungen.push(
          "Im Portal liegen weitere offene Änderungen vor (Paketaufteilung) – bitte den Abgleich nochmals auslösen.",
        );
      }
      if (alleWarnungen.length > 0) setWarnungen(alleWarnungen);
      const impInfo = imp
        ? ` · Rücklauf Nr. ${imp.paket_nr} übernommen (${imp.wuensche_gesetzt} Wünsche gesetzt, ${imp.wuensche_geloescht} gelöscht, ${imp.rueckmeldungen_neu} Rückmeldungen, ${imp.vereinbarungen_bestaetigt} Vereinbarungs-Bestätigungen, ${imp.oidc_kopplungen} OIDC-Kopplungen)`
        : " · keine neuen Rückläufe vorhanden";
      setMsg({
        type: "ok",
        text: `Abgleich erfolgreich: Hin-Paket Nr. ${String(res.hin_paket_nr)} (${String(res.personen_anzahl)} Personen) ans Portal übertragen${impInfo}.`,
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Direkter Abgleich fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleExportDatei() {
    setBusy(true);
    setMsg(null);
    setWarnungen([]);
    try {
      const res = await postPortal({ aktion: "hin_paket_exportieren" });
      const next = res.status as PortalStatusAnsicht;
      setStatus(next);
      const blob = new Blob([JSON.stringify(res.umschlag, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `fachwerk-hin-paket-nr${String(res.paket_nr)}-${String(res.stand)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setMsg({
        type: "ok",
        text: `Verschlüsseltes Hin-Paket Nr. ${String(res.paket_nr)} (${String(res.personen_anzahl)} Personen) erzeugt und heruntergeladen.`,
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Export fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleImportDatei(file: File | null) {
    if (!file) return;
    setBusy(true);
    setMsg(null);
    setWarnungen([]);
    try {
      const text = await file.text();
      const umschlag = JSON.parse(text) as unknown;
      const res = await postPortal({ aktion: "rueck_paket_importieren", umschlag });
      const next = res.status as PortalStatusAnsicht;
      setStatus(next);
      const imp = res.import_ergebnis as {
        paket_nr: number;
        wuensche_gesetzt: number;
        wuensche_geloescht: number;
        qualifikationen_gesetzt: number;
        rueckmeldungen_neu: number;
        vereinbarungen_bestaetigt: number;
        oidc_kopplungen: number;
        warnungen: string[];
      };
      if (imp.warnungen.length > 0) setWarnungen(imp.warnungen);
      setMsg({
        type: "ok",
        text: `Rück-Paket Nr. ${imp.paket_nr} verifiziert und übernommen: ${imp.wuensche_gesetzt} Wünsche gesetzt, ${imp.wuensche_geloescht} endgültig gelöscht, ${imp.qualifikationen_gesetzt} Selbstauskunft-Kenntnisse, ${imp.rueckmeldungen_neu} Rückmeldungen, ${imp.vereinbarungen_bestaetigt} Vereinbarungs-Bestätigungen, ${imp.oidc_kopplungen} OIDC-Kopplungen.`,
      });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Import fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateCode(personId: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await postPortal({ aktion: "kopplungscode_erzeugen", person_id: personId, gueltig_tage: 30 });
      const kc = res.kopplungscode as { kuerzel: string; code: string; gueltig_bis: string };
      setErzeugterCode(kc);
      const refresh = await fetch("/api/portal");
      const rj = (await refresh.json()) as { status?: PortalStatusAnsicht };
      if (rj.status) setStatus(rj.status);
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Code-Erzeugung fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  async function handleUnbindOidc(personId: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await postPortal({ aktion: "oidc_entkoppeln", person_id: personId });
      setStatus(res.status as PortalStatusAnsicht);
      setMsg({ type: "ok", text: "OIDC-Zuordnung entfernt." });
    } catch (err) {
      setMsg({ type: "err", text: err instanceof Error ? err.message : "Entkopplung fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  }

  const gefiltertePersonen = status.personen_kopplung.filter((p) => {
    const q = suche.trim().toLowerCase();
    if (!q) return true;
    return (
      p.kuerzel.toLowerCase().includes(q) ||
      p.name.toLowerCase().includes(q) ||
      p.vorname.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Statusleiste */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-slate-500 uppercase tracking-wide font-semibold">Kopplung</div>
          <div className={`mt-1 text-sm font-bold ${status.konfiguriert ? "text-emerald-800" : "text-amber-800"}`}>
            {status.konfiguriert ? "Schlüssel gekoppelt" : "Noch nicht gekoppelt"}
          </div>
          <div className="mt-0.5 text-slate-600 truncate">{status.portal_url ?? "Nur Dateiaustausch"}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-slate-500 uppercase tracking-wide font-semibold">Paketstände</div>
          <div className="mt-1 font-mono text-sm font-bold text-slate-900">
            Hin #{status.letzte_hin_nr} · Rück #{status.letzte_rueck_nr}
          </div>
          <div className="mt-0.5 text-slate-600">
            {status.letzter_export_am ? `Export ${status.letzter_export_am.slice(0, 16).replace("T", " ")}` : "Noch kein Export"}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-slate-500 uppercase tracking-wide font-semibold">Selbstauskunft (Kl. 2)</div>
          <div className={`mt-1 text-sm font-bold ${status.selbstauskunft_aktiv ? "text-emerald-800" : "text-slate-700"}`}>
            {status.selbstauskunft_aktiv ? "Aktiv (D2 freigeschaltet)" : "Aus (Standard vor D2)"}
          </div>
          <div className="mt-0.5 text-slate-600">
            {status.uebungsdaten_aktiv ? "Übungs-/Demodaten aktiv" : "Produktivdaten (Demo-Login gesperrt)"}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-slate-500 uppercase tracking-wide font-semibold">Offene Rückmeldungen</div>
          <div className={`mt-1 font-mono text-sm font-bold ${status.offene_rueckmeldungen > 0 ? "text-amber-900" : "text-slate-900"}`}>
            {status.offene_rueckmeldungen}
          </div>
          <div className="mt-0.5 text-slate-600">erscheinen im Lagebild & Personenblatt</div>
        </div>
      </div>

      {msg && (
        <div
          role={msg.type === "err" ? "alert" : "status"}
          className={`rounded-lg border px-4 py-3 text-sm ${
            msg.type === "err"
              ? "border-red-300 bg-red-50 text-red-900"
              : "border-emerald-300 bg-emerald-50 text-emerald-900"
          }`}
        >
          {msg.text}
        </div>
      )}

      {warnungen.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 space-y-1">
          <div className="font-semibold">Hinweise aus der Übernahme:</div>
          <ul className="list-disc pl-5 space-y-0.5">
            {warnungen.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Paketaustausch: 1-Klick-Abgleich + Manueller Dateiaustausch */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">1. Direkter HTTPS-Abgleich (optional / Demo)</h2>
          <p className="text-xs text-slate-600">
            Holt zuerst neue signierte &amp; verschlüsselte Rückläufe vom Portal ab, übernimmt sie nach automatischer{" "}
            <code>VACUUM INTO</code>-Sicherung und sendet anschließend den aktuellen Stand samt Quittung zurück. Der Kern
            bleibt selbst von außen nicht erreichbar.
          </p>
          <button
            type="button"
            disabled={busy || !status.konfiguriert || !status.portal_url}
            onClick={handleDirectSync}
            className="rounded bg-blue-800 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
          >
            {busy ? "Gleiche ab…" : "Jetzt mit Portal abgleichen (Rückläufe holen & Stand senden)"}
          </button>
          {!status.portal_url && (
            <p className="text-[11px] text-slate-500">
              Hinweis: Unten eine Portal-URL eintragen, um den 1-Klick-Abgleich zu aktivieren.
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">2. Manueller Dateiaustausch (ohne Netzöffnung)</h2>
          <p className="text-xs text-slate-600">
            Standard für streng abgeschirmte Verwaltungsnetze: JWE+JWS-Paket herunterladen und im Portal unter{" "}
            <code>/admin</code> einspielen bzw. exportiertes Rück-Paket hier einlesen.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy || !status.konfiguriert}
              onClick={handleExportDatei}
              className="rounded bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Hin-Paket (.json) exportieren
            </button>
            <label className="cursor-pointer rounded border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50">
              Rück-Paket (.json) einlesen…
              <input
                type="file"
                accept=".json,application/json"
                disabled={busy || !status.konfiguriert}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  void handleImportDatei(f);
                  e.target.value = "";
                }}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Schlüssel- & Verbindungskonfiguration */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Öffentliche Schlüssel dieses Kerns</h2>
          <p className="text-xs text-slate-600">
            Diese öffentlichen Schlüssel (Ed25519 + P-256, ohne private Anteile) werden im Portal hinterlegt, damit das
            Portal nur authentische Pakete dieses Kerns akzeptiert.
          </p>
          <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-[11px] font-mono space-y-1">
            <div>
              Signatur-Fingerabdruck: <strong>{status.kern_public_keys.sign_fingerabdruck_kurz}</strong>
            </div>
            <div>
              Verschlüsselungs-Fingerabdruck: <strong>{status.kern_public_keys.enc_fingerabdruck_kurz}</strong>
            </div>
            {status.kanal_id && (
              <div className="text-slate-600">
                Aktive Kanal-ID: <strong>{status.kanal_id.slice(0, 16)}…</strong>
              </div>
            )}
          </div>
          <textarea
            readOnly
            rows={9}
            value={kernBundleText}
            className="w-full rounded border border-slate-200 bg-slate-50 p-2 font-mono text-[11px] text-slate-800"
          />
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(kernBundleText);
              setMsg({ type: "ok", text: "Öffentliche Kern-Schlüssel in die Zwischenablage kopiert." });
            }}
            className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Kern-Public-Keys kopieren
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
          <h2 className="text-base font-semibold text-slate-900">Portal-Verbindung &amp; Portal-Public-Keys</h2>
          {status.portal_public_keys && (
            <div className="rounded border border-emerald-200 bg-emerald-50/50 p-2.5 text-[11px] font-mono text-emerald-950 space-y-0.5">
              <div className="font-sans font-semibold">Aktuell gekoppelte Portal-Fingerabdrücke:</div>
              <div>
                Signatur: <strong>{status.portal_public_keys.sign_fingerabdruck_kurz}</strong> · Verschlüsselung:{" "}
                <strong>{status.portal_public_keys.enc_fingerabdruck_kurz}</strong>
              </div>
            </div>
          )}
          <div className="space-y-2.5 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Portal-URL (HTTPS, optional für direkten Abgleich)</span>
              <input
                type="url"
                value={portalUrl}
                onChange={(e) => setPortalUrl(e.target.value)}
                placeholder="https://portal.schule.example"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">
                Sync-Token (mind. 32 Zeichen; aktuell: {status.hat_sync_token ? "gesetzt" : "leer"})
              </span>
              <input
                type="password"
                value={syncToken}
                onChange={(e) => setSyncToken(e.target.value)}
                placeholder="Leer lassen, um bestehendes Token beizubehalten"
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
              />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-slate-700">Öffentliche Schlüssel des Portals (JSON)</span>
              <textarea
                rows={5}
                value={portalKeysJson}
                onChange={(e) => setPortalKeysJson(e.target.value)}
                placeholder='{"sign_pub_jwk": {...}, "enc_pub_jwk": {...}}'
                className="w-full rounded border border-slate-300 p-2 font-mono text-[11px]"
              />
            </label>
            {status.konfiguriert && (
              <label className="flex items-start gap-2 rounded border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-950">
                <input
                  type="checkbox"
                  checked={rotationBestaetigt}
                  onChange={(e) => setRotationBestaetigt(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  Schlüsselwechsel ausdrücklich bestätigen (nur ankreuzen, wenn die Portal-Schlüssel tatsächlich
                  gewechselt werden; startet einen neuen Kanal und setzt Paketzähler auf 0 zurück).
                </span>
              </label>
            )}
          </div>

          {keyVorschau && (
            <div className="rounded-lg border-2 border-blue-400 bg-blue-50 p-3 text-xs space-y-2">
              <div className="font-semibold text-blue-950">
                Schritt 2: Bitte Fingerabdrücke mit der Portal-Anzeige unter <code>/admin</code> vergleichen!
              </div>
              <div className="font-mono text-[11px] space-y-1">
                <div>
                  Signatur (Ed25519): <strong>{keyVorschau.sign_fingerabdruck_kurz}</strong>
                  <div className="break-all text-[10px] text-slate-600">{keyVorschau.sign_fingerabdruck}</div>
                </div>
                <div>
                  Verschlüsselung (P-256): <strong>{keyVorschau.enc_fingerabdruck_kurz}</strong>
                  <div className="break-all text-[10px] text-slate-600">{keyVorschau.enc_fingerabdruck}</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmKeyVorschau}
                  className="rounded bg-blue-800 px-3 py-1.5 font-semibold text-white hover:bg-blue-900 disabled:opacity-50"
                >
                  Fingerabdrücke stimmen überein – jetzt koppeln
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setKeyVorschau(null)}
                  className="rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Abbrechen
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveKonfig}
              className="rounded bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Speichern
            </button>
            <button
              type="button"
              disabled={busy || !portalUrl.trim()}
              onClick={handleFetchKeyVorschau}
              className="rounded border border-blue-300 bg-blue-50 px-3.5 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-100 disabled:opacity-50"
            >
              1. Schlüssel &amp; Fingerabdrücke vom Portal abrufen (Vorschau)
            </button>
          </div>
        </div>
      </div>

      {/* OIDC-Erstkopplung per Einmal-Code */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              OIDC-Erstkopplung per Einmal-Code ({status.personen_kopplung.filter((p) => p.oidc_gekoppelt).length} /{" "}
              {status.personen_kopplung.length} gekoppelt)
            </h2>
            <p className="text-xs text-slate-600">
              Statt fehleranfälligem Klartext-Namensabgleich bindet ein einmaliger Kopplungscode (nur als Hash im
              Hin-Paket) das OIDC-Konto (<code>sub</code>) einer Lehrkraft eindeutig an ihre interne Personen-ID.
            </p>
          </div>
          <input
            type="search"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
            placeholder="Kürzel oder Name filtern…"
            className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
          />
        </div>

        {erzeugterCode && (
          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-xs space-y-1">
            <div className="font-semibold text-emerald-950">
              Einmal-Kopplungscode für {erzeugterCode.kuerzel} (wird nur einmal im Klartext angezeigt!):
            </div>
            <div className="font-mono text-lg font-bold tracking-wider text-slate-900">{erzeugterCode.code}</div>
            <div className="text-slate-700">
              Gültig bis {erzeugterCode.gueltig_bis}. Nach dem Erzeugen bitte ein neues Hin-Paket ans Portal übertragen,
              damit das Portal den Hash des Codes kennt.
            </div>
          </div>
        )}

        <div className="max-h-80 overflow-y-auto rounded border border-slate-200">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2">Kürzel</th>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">OIDC-Status</th>
                <th className="px-3 py-2">Offene Codes</th>
                <th className="px-3 py-2 text-right">Aktion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {gefiltertePersonen.map((p) => (
                <tr key={p.person_id} className="hover:bg-slate-50">
                  <td className="px-3 py-1.5 font-mono font-semibold text-slate-900">{p.kuerzel}</td>
                  <td className="px-3 py-1.5 text-slate-800">
                    {p.name}
                    {p.vorname ? `, ${p.vorname}` : ""}
                  </td>
                  <td className="px-3 py-1.5">
                    {p.oidc_gekoppelt ? (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                        Gekoppelt ({p.oidc_provider ?? "OIDC"})
                      </span>
                    ) : (
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">Noch offen</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-slate-600">
                    {p.offene_codes > 0 ? `${p.offene_codes} (bis ${p.naechster_code_gueltig_bis})` : "–"}
                  </td>
                  <td className="px-3 py-1.5 text-right space-x-2">
                    <button
                      type="button"
                      disabled={busy || p.oidc_gekoppelt}
                      title={
                        p.oidc_gekoppelt
                          ? "Person ist bereits gekoppelt – für Neukopplung zuerst entkoppeln."
                          : "Einmaligen Kopplungscode erzeugen"
                      }
                      onClick={() => handleGenerateCode(p.person_id)}
                      className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Einmal-Code
                    </button>
                    {p.oidc_gekoppelt && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleUnbindOidc(p.person_id)}
                        className="rounded border border-red-200 bg-white px-2 py-0.5 text-[11px] font-medium text-red-800 hover:bg-red-50"
                      >
                        Entkoppeln
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Paket-Protokoll (nur Metadaten, kein Klartext) */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2">
        <h2 className="text-base font-semibold text-slate-900">Übertragungsprotokoll (ohne Schutzklasse-2/3-Klartext)</h2>
        {status.paket_log.length === 0 ? (
          <p className="text-xs text-slate-500">Noch keine Pakete übertragen.</p>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-2 py-1.5">Zeitpunkt</th>
                <th className="px-2 py-1.5">Richtung</th>
                <th className="px-2 py-1.5">Nr.</th>
                <th className="px-2 py-1.5">Personen</th>
                <th className="px-2 py-1.5">Weg</th>
                <th className="px-2 py-1.5">SHA-256 (Präfix)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {status.paket_log.map((l) => (
                <tr key={l.eintrag_id}>
                  <td className="px-2 py-1.5 font-mono text-slate-700">{l.zeitpunkt.slice(0, 19).replace("T", " ")}</td>
                  <td className="px-2 py-1.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        l.richtung === "hin" ? "bg-blue-100 text-blue-900" : "bg-emerald-100 text-emerald-900"
                      }`}
                    >
                      {l.richtung === "hin" ? "Kern → Portal" : "Portal → Kern"}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 font-mono">#{l.paket_nr}</td>
                  <td className="px-2 py-1.5 font-mono">{l.personen_anzahl}</td>
                  <td className="px-2 py-1.5 text-slate-600">{l.uebertragungsweg}</td>
                  <td className="px-2 py-1.5 font-mono text-slate-500">{l.paket_sha256.slice(0, 14)}…</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
