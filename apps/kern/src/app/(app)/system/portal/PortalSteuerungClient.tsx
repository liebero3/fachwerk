"use client";

import { useState, type ReactNode } from "react";
import type { PortalRueckImportErgebnis, PortalStatusAnsicht } from "@fachwerk/fach";
import { Meldung, Tabelle } from "@/components/ui";
import { Knopf, Marke, TextBereich, TextFeld } from "@/components/ui-formular";
import { formatiereDatumDe, formatiereZeitpunktBerlin } from "@/lib/anzeige";
import { sendeJson } from "@/lib/api-client";
import { useAktion } from "@/lib/formular";

type Schluessel = PortalStatusAnsicht["kern_public_keys"];
type SchluesselVorschau = Schluessel & { portal_url: string };

interface MitStatus {
  status: PortalStatusAnsicht;
}

const PORTAL_FELD = {
  rahmen: "block space-y-1",
  className: "w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono",
};
const KASTEN = "min-w-0 rounded-lg border border-slate-200 bg-white p-5 space-y-3";

/** Schlüsselbündel in der Form, die Kern und Portal austauschen; ohne Schlüssel leer. */
const buendelText = (keys: Schluessel | null) =>
  keys ? JSON.stringify({ sign_pub_jwk: keys.sign_pub_jwk, enc_pub_jwk: keys.enc_pub_jwk }, null, 2) : "";

const fehlerText = (err: unknown, ersatz: string) => (err instanceof Error ? err.message : ersatz);

function ladeHerunter(inhalt: unknown, dateiname: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(inhalt, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = dateiname;
  a.click();
  URL.revokeObjectURL(url);
}

function Kachel({ titel, farbe, wert, text }: { titel: string; farbe: string; wert: ReactNode; text: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3.5">
      <div className="text-slate-500 uppercase tracking-wide font-semibold">{titel}</div>
      <div className={`mt-1 ${farbe}`}>{wert}</div>
      <div className="mt-0.5 text-slate-600">{text}</div>
    </div>
  );
}

export function PortalSteuerungClient({ initialStatus }: { initialStatus: PortalStatusAnsicht }) {
  const [status, setStatus] = useState<PortalStatusAnsicht>(initialStatus);
  const [portalUrl, setPortalUrl] = useState(initialStatus.portal_url ?? "");
  const [syncToken, setSyncToken] = useState("");
  const [portalKeysJson, setPortalKeysJson] = useState(buendelText(initialStatus.portal_public_keys));
  const [rotationBestaetigt, setRotationBestaetigt] = useState(false);
  const [keyVorschau, setKeyVorschau] = useState<SchluesselVorschau | null>(null);

  const { busy, msg, setMsg, sende } = useAktion();
  const [warnungen, setWarnungen] = useState<string[]>([]);

  const [suche, setSuche] = useState("");
  const [erzeugterCode, setErzeugterCode] = useState<{ kuerzel: string; code: string; gueltig_bis: string } | null>(
    null,
  );

  const kernBundleText = buendelText(status.kern_public_keys);

  function postPortal<T>(
    body: Record<string, unknown>,
    opt: { erfolg?: string | ((res: T) => string); danach: (res: T) => void | Promise<void> },
  ) {
    return sende<T>("/api/portal", body, opt);
  }

  function zeigeFehler(text: string) {
    setMsg({ type: "err", text });
  }

  function handleFetchKeyVorschau() {
    setWarnungen([]);
    return postPortal<{ vorschau: SchluesselVorschau }>(
      { aktion: "public_keys_vorschau", portal_url: portalUrl.trim() },
      {
        erfolg:
          "Portal-Schlüssel als Vorschau geladen. Bitte Fingerabdrücke mit /admin im Portal vergleichen und erst danach bestätigen.",
        danach: (res) => setKeyVorschau(res.vorschau),
      },
    );
  }

  function speichereKonfig(portalUrlNeu: string | null, schluessel: Record<string, unknown>, erfolg: string) {
    return postPortal<MitStatus>(
      {
        aktion: "konfig_speichern",
        portal_url: portalUrlNeu,
        ...(syncToken.trim() ? { sync_token: syncToken.trim() } : {}),
        ...schluessel,
      },
      {
        erfolg,
        danach: ({ status: next }) => {
          setStatus(next);
          if (next.portal_public_keys) setPortalKeysJson(buendelText(next.portal_public_keys));
          setRotationBestaetigt(false);
          setSyncToken("");
        },
      },
    );
  }

  async function handleConfirmKeyVorschau() {
    if (!keyVorschau) return;
    setWarnungen([]);
    const ok = await speichereKonfig(
      keyVorschau.portal_url,
      {
        portal_sign_pub_jwk: keyVorschau.sign_pub_jwk,
        portal_enc_pub_jwk: keyVorschau.enc_pub_jwk,
        erwarteter_sign_fingerabdruck: keyVorschau.sign_fingerabdruck,
        erwarteter_enc_fingerabdruck: keyVorschau.enc_fingerabdruck,
        schluessel_rotation_bestaetigt: rotationBestaetigt,
      },
      "Bestätigte Portal-Schlüssel gespeichert und Kanal-ID eingerichtet.",
    );
    if (ok) setKeyVorschau(null);
  }

  async function handleSaveKonfig() {
    setWarnungen([]);
    let schluessel: Record<string, unknown> = {};
    if (portalKeysJson.trim()) {
      try {
        const parsed = JSON.parse(portalKeysJson) as Partial<Schluessel>;
        if (!parsed.sign_pub_jwk || !parsed.enc_pub_jwk) {
          throw new Error("Das Schlüsselbündel muss sign_pub_jwk und enc_pub_jwk enthalten.");
        }
        schluessel = {
          portal_sign_pub_jwk: parsed.sign_pub_jwk,
          portal_enc_pub_jwk: parsed.enc_pub_jwk,
          schluessel_rotation_bestaetigt: rotationBestaetigt,
        };
      } catch (err) {
        return zeigeFehler(fehlerText(err, "Speichern fehlgeschlagen."));
      }
    }
    await speichereKonfig(portalUrl.trim() || null, schluessel, "Portal-Verbindung gespeichert.");
  }

  function handleDirectSync() {
    setWarnungen([]);
    return postPortal<
      MitStatus & {
        import_ergebnis?: PortalRueckImportErgebnis | null;
        portal_quarantaene_anzahl?: number;
        portal_weitere_offen?: boolean;
        hin_paket_nr: number;
        personen_anzahl: number;
      }
    >(
      { aktion: "sync_mit_portal" },
      {
        erfolg: (res) => {
          const imp = res.import_ergebnis;
          const impInfo = imp
            ? ` · Rücklauf Nr. ${imp.paket_nr} übernommen (${imp.wuensche_gesetzt} Wünsche gesetzt, ${imp.wuensche_geloescht} gelöscht, ${imp.rueckmeldungen_neu} Rückmeldungen, ${imp.vereinbarungen_bestaetigt} Vereinbarungs-Bestätigungen, ${imp.oidc_kopplungen} OIDC-Kopplungen)`
            : " · keine neuen Rückläufe vorhanden";
          return `Abgleich erfolgreich: Hin-Paket Nr. ${res.hin_paket_nr} (${res.personen_anzahl} Personen) ans Portal übertragen${impInfo}.`;
        },
        danach: (res) => {
          setStatus(res.status);
          const quarantaene = res.portal_quarantaene_anzahl ?? 0;
          setWarnungen([
            ...(res.import_ergebnis?.warnungen ?? []),
            ...(quarantaene > 0
              ? [
                  `Im Portal wurden ${quarantaene} fehlerhafte Einzelmutationen in Quarantäne isoliert und nicht übertragen.`,
                ]
              : []),
            ...(res.portal_weitere_offen
              ? [
                  "Im Portal liegen weitere offene Änderungen vor (Paketaufteilung) – bitte den Abgleich nochmals auslösen.",
                ]
              : []),
          ]);
        },
      },
    );
  }

  function handleExportDatei() {
    setWarnungen([]);
    return postPortal<MitStatus & { umschlag: unknown; paket_nr: number; stand: string; personen_anzahl: number }>(
      { aktion: "hin_paket_exportieren" },
      {
        erfolg: (res) =>
          `Verschlüsseltes Hin-Paket Nr. ${res.paket_nr} (${res.personen_anzahl} Personen) erzeugt und heruntergeladen.`,
        danach: (res) => {
          setStatus(res.status);
          ladeHerunter(res.umschlag, `fachwerk-hin-paket-nr${res.paket_nr}-${res.stand}.json`);
        },
      },
    );
  }

  async function handleImportDatei(file: File | null) {
    if (!file) return;
    setWarnungen([]);
    let umschlag: unknown;
    try {
      umschlag = JSON.parse(await file.text());
    } catch (err) {
      return zeigeFehler(fehlerText(err, "Import fehlgeschlagen."));
    }
    await postPortal<MitStatus & { import_ergebnis: PortalRueckImportErgebnis }>(
      { aktion: "rueck_paket_importieren", umschlag },
      {
        erfolg: ({ import_ergebnis: imp }) =>
          `Rück-Paket Nr. ${imp.paket_nr} verifiziert und übernommen: ${imp.wuensche_gesetzt} Wünsche gesetzt, ${imp.wuensche_geloescht} endgültig gelöscht, ${imp.qualifikationen_gesetzt} Selbstauskunft-Kenntnisse, ${imp.rueckmeldungen_neu} Rückmeldungen, ${imp.vereinbarungen_bestaetigt} Vereinbarungs-Bestätigungen, ${imp.oidc_kopplungen} OIDC-Kopplungen.`,
        danach: (res) => {
          setStatus(res.status);
          setWarnungen(res.import_ergebnis.warnungen);
        },
      },
    );
  }

  function handleGenerateCode(personId: string) {
    return postPortal<{ kopplungscode: NonNullable<typeof erzeugterCode> }>(
      { aktion: "kopplungscode_erzeugen", person_id: personId, gueltig_tage: 30 },
      {
        danach: async (res) => {
          setErzeugterCode(res.kopplungscode);
          const r = await sendeJson<Partial<MitStatus>>("/api/portal", undefined, {
            method: "GET",
            fallback: "Portal-Status konnte nicht aktualisiert werden.",
          });
          if (!r.ok) throw new Error(r.error);
          if (r.data.status) setStatus(r.data.status);
        },
      },
    );
  }

  function handleUnbindOidc(personId: string) {
    return postPortal<MitStatus>(
      { aktion: "oidc_entkoppeln", person_id: personId },
      { erfolg: "OIDC-Zuordnung entfernt.", danach: (res) => setStatus(res.status) },
    );
  }

  const gefiltertePersonen = status.personen_kopplung.filter((p) => {
    const q = suche.trim().toLowerCase();
    if (!q) return true;
    return [p.kuerzel, p.name, p.vorname].some((t) => t.toLowerCase().includes(q));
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
        <Kachel
          titel="Paketstände"
          farbe="font-mono text-sm font-bold text-slate-900"
          wert={`Hin #${status.letzte_hin_nr} · Rück #${status.letzte_rueck_nr}`}
          text={
            status.letzter_export_am
              ? `Export ${formatiereZeitpunktBerlin(status.letzter_export_am)}`
              : "Noch kein Export"
          }
        />
        <Kachel
          titel="Selbstauskunft (Kl. 2)"
          farbe={`text-sm font-bold ${status.selbstauskunft_aktiv ? "text-emerald-800" : "text-slate-700"}`}
          wert={status.selbstauskunft_aktiv ? "Aktiv (D2 freigeschaltet)" : "Aus (Standard vor D2)"}
          text={status.uebungsdaten_aktiv ? "Übungs-/Demodaten aktiv" : "Produktivdaten (Demo-Login gesperrt)"}
        />
        <Kachel
          titel="Offene Rückmeldungen"
          farbe={`font-mono text-sm font-bold ${status.offene_rueckmeldungen > 0 ? "text-amber-900" : "text-slate-900"}`}
          wert={status.offene_rueckmeldungen}
          text="erscheinen im Lagebild & Personenblatt"
        />
      </div>

      <Meldung msg={msg} />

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
        <div className={KASTEN}>
          <h2 className="text-base font-semibold text-slate-900">1. Direkter HTTPS-Abgleich (optional / Demo)</h2>
          <p className="text-xs text-slate-600">
            Holt zuerst neue signierte &amp; verschlüsselte Rückläufe vom Portal ab, übernimmt sie nach automatischer
            Sicherung und sendet anschließend den aktuellen Stand samt Quittung zurück. Der Kern bleibt selbst von außen nicht erreichbar.
          </p>
          <Knopf
            art="blau"
            mass="px-4 py-2 text-xs font-semibold"
            zusatz="disabled:opacity-50"
            disabled={busy || !status.konfiguriert || !status.portal_url}
            onClick={handleDirectSync}
          >
            {busy ? "Gleiche ab…" : "Jetzt mit Portal abgleichen (Rückläufe holen & Stand senden)"}
          </Knopf>
          {!status.portal_url && (
            <p className="text-[11px] text-slate-500">
              Hinweis: Unten eine Portal-URL eintragen, um den 1-Klick-Abgleich zu aktivieren.
            </p>
          )}
        </div>

        <div className={KASTEN}>
          <h2 className="text-base font-semibold text-slate-900">2. Manueller Dateiaustausch (ohne Netzöffnung)</h2>
          <p className="text-xs text-slate-600">
            Standard für streng abgeschirmte Verwaltungsnetze: JWE+JWS-Paket herunterladen und im Portal unter{" "}
            <code>/admin</code> einspielen bzw. exportiertes Rück-Paket hier einlesen.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Knopf
              art="dunkel"
              mass="px-3.5 py-2 text-xs font-medium"
              zusatz="disabled:opacity-50"
              disabled={busy || !status.konfiguriert}
              onClick={handleExportDatei}
            >
              Hin-Paket (.json) exportieren
            </Knopf>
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
        <div className={KASTEN}>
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
          <Knopf
            onClick={() => {
              void navigator.clipboard?.writeText(kernBundleText);
              setMsg({ type: "ok", text: "Öffentliche Kern-Schlüssel in die Zwischenablage kopiert." });
            }}
          >
            Kern-Public-Keys kopieren
          </Knopf>
        </div>

        <div className={KASTEN}>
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
            <TextFeld
              label="Portal-URL (HTTPS, optional für direkten Abgleich)"
              type="url"
              value={portalUrl}
              onChange={(e) => setPortalUrl(e.target.value)}
              placeholder="https://portal.schule.example"
              {...PORTAL_FELD}
            />
            <TextFeld
              label={`Sync-Token (mind. 32 Zeichen; aktuell: ${status.hat_sync_token ? "gesetzt" : "leer"})`}
              type="password"
              value={syncToken}
              onChange={(e) => setSyncToken(e.target.value)}
              placeholder="Leer lassen, um bestehendes Token beizubehalten"
              {...PORTAL_FELD}
            />
            <TextBereich
              label="Öffentliche Schlüssel des Portals (JSON)"
              rahmen="block space-y-1"
              rows={5}
              value={portalKeysJson}
              onChange={(e) => setPortalKeysJson(e.target.value)}
              placeholder='{"sign_pub_jwk": {...}, "enc_pub_jwk": {...}}'
              className="w-full rounded border border-slate-300 p-2 font-mono text-[11px]"
            />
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
                {(
                  [
                    ["Signatur (Ed25519)", keyVorschau.sign_fingerabdruck_kurz, keyVorschau.sign_fingerabdruck],
                    ["Verschlüsselung (P-256)", keyVorschau.enc_fingerabdruck_kurz, keyVorschau.enc_fingerabdruck],
                  ] as const
                ).map(([name, kurz, lang]) => (
                  <div key={name}>
                    {name}: <strong>{kurz}</strong>
                    <div className="break-all text-[10px] text-slate-600">{lang}</div>
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Knopf
                  art="blau"
                  mass="px-3 py-1.5 font-semibold"
                  zusatz="disabled:opacity-50"
                  disabled={busy}
                  onClick={handleConfirmKeyVorschau}
                >
                  Fingerabdrücke stimmen überein – jetzt koppeln
                </Knopf>
                <Knopf mass="px-3 py-1.5 font-medium" disabled={busy} onClick={() => setKeyVorschau(null)}>
                  Abbrechen
                </Knopf>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Knopf
              art="dunkel"
              mass="px-3.5 py-1.5 text-xs font-medium"
              zusatz="disabled:opacity-50"
              disabled={busy}
              onClick={handleSaveKonfig}
            >
              Speichern
            </Knopf>
            <Knopf
              disabled={busy || !portalUrl.trim()}
              onClick={handleFetchKeyVorschau}
              className="rounded border border-blue-300 bg-blue-50 px-3.5 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-100 disabled:opacity-50"
            >
              1. Schlüssel &amp; Fingerabdrücke vom Portal abrufen (Vorschau)
            </Knopf>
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
              Gültig bis {formatiereDatumDe(erzeugterCode.gueltig_bis)}. Nach dem Erzeugen bitte ein neues Hin-Paket ans
              Portal übertragen, damit das Portal den Hash des Codes kennt.
            </div>
          </div>
        )}

        <div className="max-h-80 overflow-auto rounded border border-slate-200">
          <Tabelle
            kopf={["Kürzel", "Name", "OIDC-Status", "Offene Codes", ["Aktion", "text-right"]]}
            kopfClassName="sticky top-0 bg-slate-50 text-slate-600"
          >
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
                  {p.offene_codes > 0
                    ? `${p.offene_codes} (bis ${formatiereDatumDe(p.naechster_code_gueltig_bis)})`
                    : "–"}
                </td>
                <td className="px-3 py-1.5 text-right space-x-2">
                  <Knopf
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
                  </Knopf>
                  {p.oidc_gekoppelt && (
                    <Knopf
                      art="rot"
                      mass="px-2 py-0.5 text-[11px] font-medium"
                      disabled={busy}
                      onClick={() => handleUnbindOidc(p.person_id)}
                    >
                      Entkoppeln
                    </Knopf>
                  )}
                </td>
              </tr>
            ))}
          </Tabelle>
        </div>
      </div>

      {/* Paket-Protokoll (nur Metadaten, kein Klartext) */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-2">
        <h2 className="text-base font-semibold text-slate-900">Übertragungsprotokoll (ohne vertrauliche Inhalte)</h2>
        {status.paket_log.length === 0 ? (
          <p className="text-xs text-slate-500">Noch keine Pakete übertragen.</p>
        ) : (
          <div className="overflow-x-auto max-w-full">
            <Tabelle
              kopf={["Zeitpunkt", "Richtung", "Nr.", "Personen", "Weg", "SHA-256 (Präfix)"]}
              zelle="px-2 py-1.5"
            >
              {status.paket_log.map((l) => (
                <tr key={l.eintrag_id}>
                  <td className="px-2 py-1.5 font-mono text-slate-700">
                    {formatiereZeitpunktBerlin(l.zeitpunkt, { mitSekunden: true, mitUhr: false })}
                  </td>
                  <td className="px-2 py-1.5">
                    <Marke farbe={l.richtung === "hin" ? "blau" : "gruen"}>
                      {l.richtung === "hin" ? "Kern → Portal" : "Portal → Kern"}
                    </Marke>
                  </td>
                  <td className="px-2 py-1.5 font-mono">#{l.paket_nr}</td>
                  <td className="px-2 py-1.5 font-mono">{l.personen_anzahl}</td>
                  <td className="px-2 py-1.5 text-slate-600">{l.uebertragungsweg}</td>
                  <td className="px-2 py-1.5 font-mono text-slate-500">{l.paket_sha256.slice(0, 14)}…</td>
                </tr>
              ))}
            </Tabelle>
          </div>
        )}
      </div>
    </div>
  );
}
