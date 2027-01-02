import Link from "next/link";
import {
  erstelleD1D2Statusbericht,
  parseAufbewahrungTageQuery,
  STANDARD_AUFBEWAHRUNG_TAGE,
  type TechnischeSchutzmassnahme,
} from "@fachwerk/fach";
import { PrintButton } from "@/app/(app)/uv/druck/PrintButton";
import { Marke, type Farbe } from "@/components/ui-formular";
import { formatiereGroesse, formatiereZeitpunktBerlin } from "@/lib/anzeige";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { isTwoFactorRequired, requireSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

function statusFarbe(status: TechnischeSchutzmassnahme["status"]): Farbe {
  if (status === "aktiv") return "gruen";
  if (status === "inaktiv") return "rot";
  return "gelb";
}

function parseFristParam(raw: string | undefined): number {
  try {
    return parseAufbewahrungTageQuery(raw) ?? STANDARD_AUFBEWAHRUNG_TAGE;
  } catch {
    return STANDARD_AUFBEWAHRUNG_TAGE;
  }
}

export default async function DatenschutzDruckPage({
  searchParams,
}: {
  searchParams: Promise<{ aufbewahrungTage?: string }>;
}) {
  // Streng geschützt: ausschließlich Schulleitung mit abgeschlossener 2FA!
  await requireSchulleitung();
  const sp = await searchParams;
  const aufbewahrungTage = parseFristParam(sp.aufbewahrungTage);

  const conn = getKernConnection();
  const bericht = erstelleD1D2Statusbericht(conn, {
    backupDir: getBackupDir(),
    aufbewahrungTage,
    twoFactorRequired: isTwoFactorRequired(),
  });

  const d1 = bericht.d1_verwaltungsdaten;
  const d2 = bericht.d2_selbstauskunft_vereinbarungen;
  const spb = bericht.speicherbegrenzung;

  return (
    <section className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <Link href="/system" className="text-xs font-medium text-blue-700 hover:underline">
          ← Zurück zu System
        </Link>
        <PrintButton />
      </div>

      <table className="gvp-print-frame w-full table-fixed border-collapse">
        <thead>
          <tr>
            <td>
              {bericht.schul_rahmen.uebungsdaten_aktiv && (
                <div className="pb-3">
                  <div className="rounded border border-amber-400 bg-amber-50 px-3 py-1 text-center text-xs font-semibold text-amber-950">
                    ÜBUNGSDATEN-MODUS AKTIV – kein Produktivbestand · Stand {bericht.erstellt_am_de}
                  </div>
                </div>
              )}
            </td>
          </tr>
        </thead>
        <tfoot>
          <tr>
            <td>
              <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-slate-400 pt-2 text-[11px] text-slate-700">
                <span>Klartextfreier D1/D2-Statusbericht · Keine Einzelpersonendaten enthalten</span>
                <span>Erstellt am {bericht.erstellt_am_de} (Europe/Berlin)</span>
              </div>
            </td>
          </tr>
        </tfoot>
        <tbody>
          <tr>
            <td>
              <div className="space-y-5">
                <header className="border-b-2 border-slate-800 pb-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Fachwerk · Datenschutz &amp; Mitbestimmung
                  </div>
                  <h1 className="mt-0.5 text-xl font-bold text-slate-900">
                    Datenschutz- &amp; Freigabe-Statusbericht (D1 / D2)
                  </h1>
                  <p className="mt-1 text-xs text-slate-700">
                    Sachstandsübersicht für die Abstimmung mit der Datenschutzbeauftragten und dem Lehrerrat
                  </p>
                  <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-600">
                    <span>
                      Erstellt: <strong>{bericht.erstellt_am_de}</strong> (Europe/Berlin)
                    </span>
                    <span>
                      Betriebsmodus:{" "}
                      <strong>
                        {!bericht.schul_rahmen.eingerichtet
                          ? "Noch nicht eingerichtet"
                          : bericht.schul_rahmen.uebungsdaten_aktiv
                            ? "Übungsdaten"
                            : "Produktivbetrieb"}
                      </strong>
                    </span>
                    <span>
                      Schulform: <strong>{bericht.schul_rahmen.schulform}</strong>
                    </span>
                  </div>
                </header>

                <div className="rounded border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
                  <strong>Ohne Einzelpersonendaten:</strong> {bericht.hinweis_klartextfrei}
                </div>

                {/* 1. Schul-Rahmen */}
                <section className="print-break-inside-avoid space-y-2">
                  <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
                    1. Schul-Rahmen &amp; Benutzerkonten
                  </h2>
                  <div className="grid gap-3 text-xs sm:grid-cols-2">
                    <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">Systemrahmen</div>
                      <div>
                        Übungsdaten-Modus:{" "}
                        <strong>
                          {!bericht.schul_rahmen.eingerichtet
                            ? "Noch nicht eingerichtet"
                            : bericht.schul_rahmen.uebungsdaten_aktiv
                              ? "Ja (aktiv)"
                              : "Nein (Produktivbetrieb)"}
                        </strong>
                      </div>
                      <div>
                        Schulform: <strong>{bericht.schul_rahmen.schulform}</strong>
                      </div>
                      <div>
                        Schuleinstellungen hinterlegt:{" "}
                        <strong>{bericht.schul_rahmen.eingerichtet ? "Ja" : "Nein"}</strong>
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">Aktive Benutzerkonten im Kern (nur Zählung)</div>
                      <div>
                        Gesamt: <strong>{bericht.schul_rahmen.benutzerkonten.gesamt}</strong> (Schulleitung:{" "}
                        <strong>{bericht.schul_rahmen.benutzerkonten.schulleitung}</strong>, Sekretariat:{" "}
                        <strong>{bericht.schul_rahmen.benutzerkonten.sekretariat}</strong>
                        {bericht.schul_rahmen.benutzerkonten.sonstige > 0
                          ? `, Sonstige: ${bericht.schul_rahmen.benutzerkonten.sonstige}`
                          : ""}
                        )
                      </div>
                      <div>
                        Zwei-Faktor-Anmeldung (TOTP):{" "}
                        <strong>{bericht.schul_rahmen.benutzerkonten.mit_2fa}</strong> eingerichtet,{" "}
                        <strong>{bericht.schul_rahmen.benutzerkonten.ohne_2fa}</strong> offen
                      </div>
                    </div>
                  </div>
                </section>

                {/* 2. Schutzklasse 1 (D1) */}
                <section className="print-break-inside-avoid space-y-2">
                  <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
                    2. Schutzklasse 1 (D1 – Verwaltungsdaten)
                  </h2>
                  <div className="overflow-x-auto print:overflow-visible">
                    <table className="w-full border-collapse border border-slate-200 text-left text-xs">
                      <thead className="bg-slate-100 text-slate-700">
                        <tr>
                          <th className="border border-slate-200 px-2.5 py-1.5">D1-Schalter</th>
                          <th className="border border-slate-200 px-2.5 py-1.5">Zustand</th>
                          <th className="border border-slate-200 px-2.5 py-1.5">Bedeutung</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="border border-slate-200 px-2.5 py-1.5 font-mono">geburtsdatum_abgang</td>
                          <td className="border border-slate-200 px-2.5 py-1.5">
                            <Marke farbe={d1.schalter.geburtsdatum_abgang ? "gelb" : "gruen"}>
                              {d1.schalter.geburtsdatum_abgang ? "Aktiv" : "Aus (Standard)"}
                            </Marke>
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-slate-700">
                            Rechnerische Vorbelegung des Altersabgangs aus dem Geburtsdatum
                          </td>
                        </tr>
                        <tr>
                          <td className="border border-slate-200 px-2.5 py-1.5 font-mono">probezeit_hinweis</td>
                          <td className="border border-slate-200 px-2.5 py-1.5">
                            <Marke farbe={d1.schalter.probezeit_hinweis ? "gelb" : "gruen"}>
                              {d1.schalter.probezeit_hinweis ? "Aktiv" : "Aus (Standard)"}
                            </Marke>
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-slate-700">
                            Sachlicher Planungshinweis bei Aufgabenplanung in der Probezeit
                          </td>
                        </tr>
                        <tr>
                          <td className="border border-slate-200 px-2.5 py-1.5 font-mono">gvp_anrechnung_kollegium</td>
                          <td className="border border-slate-200 px-2.5 py-1.5">
                            <Marke farbe={d1.schalter.gvp_anrechnung_kollegium ? "gelb" : "gruen"}>
                              {d1.schalter.gvp_anrechnung_kollegium ? "Aktiv" : "Aus (Standard)"}
                            </Marke>
                          </td>
                          <td className="border border-slate-200 px-2.5 py-1.5 text-slate-700">
                            Voreinstellung für Anrechnungsstunden im Kollegiums-Geschäftsverteilungsplan
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  <div className="grid gap-2 text-xs sm:grid-cols-3">
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Personalbestand (Zählung)</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {d1.zaehlungen.aktive_personen} Personen · {d1.zaehlungen.platzhalter} Platzhalter
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Planstände ({d1.zaehlungen.planstaende.gesamt} gesamt)</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {d1.zaehlungen.planstaende.gueltig} gültig · {d1.zaehlungen.planstaende.planung} Planung ·{" "}
                        {d1.zaehlungen.planstaende.variante} Variante · {d1.zaehlungen.planstaende.abgeschlossen}{" "}
                        abgeschlossen
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Fassungen &amp; offene Klärungen</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {d1.zaehlungen.uv_fassungen} UV · {d1.zaehlungen.gvp_fassungen} GVP ·{" "}
                        {d1.zaehlungen.offene_rueckmeldungen} Rückm. · {d1.zaehlungen.offene_svws_berichtigungen}{" "}
                        SVWS-Bericht.
                      </div>
                    </div>
                  </div>
                </section>

                {/* 3. Schutzklassen 2 & 3 (D2) */}
                <section className="print-break-inside-avoid space-y-2">
                  <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
                    3. Schutzklassen 2 &amp; 3 (D2 – Freiwillige Selbstauskunft &amp; Vereinbarungen)
                  </h2>
                  <div className="grid gap-3 text-xs sm:grid-cols-3">
                    <div className="rounded border border-slate-200 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">D2-Freigabeschalter</div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono">selbstauskunft_aktiv</span>
                        <Marke farbe={d2.schalter.selbstauskunft_aktiv ? "gelb" : "gruen"}>
                          {d2.schalter.selbstauskunft_aktiv ? "Aktiv" : "Aus (Standard)"}
                        </Marke>
                      </div>
                      <div className="text-slate-600">
                        Freiwillige Selbstauskunft &amp; Wünsche im Lehrkräfte-Portal
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">Bestände (Kl. 2 &amp; Kl. 3)</div>
                      <div>
                        Wünsche: <strong>{d2.zaehlungen.wuensche_aktiv}</strong> aktiv,{" "}
                        <strong>{d2.zaehlungen.wuensche_abgelaufen}</strong> abgelaufen ({d2.zaehlungen.wuensche_gesamt}{" "}
                        gesamt)
                      </div>
                      <div>
                        Selbst gemeldete Kenntnisse: <strong>{d2.zaehlungen.freiwillige_kenntnisse}</strong>
                      </div>
                      <div>
                        Vereinbarungen: <strong>{d2.zaehlungen.vereinbarungen_gesamt}</strong> gesamt (
                        <strong>{d2.zaehlungen.vereinbarungen_beidseitig_bestaetigt}</strong> beidseitig bestätigt,{" "}
                        <strong>{d2.zaehlungen.vereinbarungen_offen_bestaetigung}</strong> offen)
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-3 space-y-1">
                      <div className="font-semibold text-slate-900">Lehrkräfte-Portal &amp; OIDC</div>
                      <div>
                        Portal-Kopplung:{" "}
                        <strong>{d2.portal_kopplung.konfiguriert ? "Konfiguriert" : "Nicht eingerichtet"}</strong>
                      </div>
                      <div>
                        Gekoppelte Personen: <strong>{d2.portal_kopplung.gekoppelte_personen}</strong> · offene Codes:{" "}
                        <strong>{d2.portal_kopplung.offene_kopplungscodes}</strong>
                      </div>
                      <div>
                        Ausgetauschte Pakete: <strong>{d2.portal_kopplung.ausgetauschte_pakete}</strong> (Hin:{" "}
                        {d2.portal_kopplung.pakete_hin}, Rück: {d2.portal_kopplung.pakete_rueck})
                      </div>
                    </div>
                  </div>
                </section>

                {/* 4. Speicherbegrenzung / Löschkonzept */}
                <section className="print-break-inside-avoid space-y-2">
                  <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
                    4. Speicherbegrenzung &amp; Löschkonzept (lokale Sicherungspunkte)
                  </h2>
                  <div className="grid gap-2 text-xs sm:grid-cols-4">
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Lokale Sicherungspunkte</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {spb.sicherungen_anzahl} ({formatiereGroesse(spb.gesamt_bytes)})
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Älteste Sicherung</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {formatiereZeitpunktBerlin(spb.aelteste_sicherung)}
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Aufbewahrungsfrist / Schutz</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {spb.aufbewahrung_tage} Tage · {spb.mindest_behalten} neueste geschützt
                      </div>
                    </div>
                    <div className="rounded border border-slate-200 p-2.5">
                      <div className="text-slate-600">Über Frist (löschbar)</div>
                      <div className="mt-0.5 font-semibold text-slate-900">
                        {spb.abgelaufen_anzahl > 0 ? (
                          <Marke farbe="gelb">{spb.abgelaufen_anzahl} abgelaufen</Marke>
                        ) : (
                          <Marke farbe="gruen">0 abgelaufen</Marke>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950">
                    <strong>Hinweis zu Schutzklassen 2 &amp; 3 in Sicherungen:</strong>{" "}
                    {spb.hinweis_kl2_kl3_in_sicherungen}
                  </div>
                </section>

                {/* 5. Technische Schutzmaßnahmen */}
                <section className="print-break-inside-avoid space-y-2">
                  <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
                    5. Technische Schutzmaßnahmen (abgeleiteter Sachstatus)
                  </h2>
                  <div className="overflow-x-auto print:overflow-visible">
                    <table className="w-full border-collapse border border-slate-200 text-left text-xs">
                      <thead className="bg-slate-100 text-slate-700">
                        <tr>
                          <th className="border border-slate-200 px-2.5 py-1.5">Maßnahme</th>
                          <th className="border border-slate-200 px-2.5 py-1.5">Status</th>
                          <th className="border border-slate-200 px-2.5 py-1.5">Sachstand</th>
                        </tr>
                      </thead>
                      <tbody>
                        {bericht.technische_schutzmassnahmen.map((m) => (
                          <tr key={m.id}>
                            <td className="border border-slate-200 px-2.5 py-1.5 font-medium text-slate-900">
                              {m.titel}
                            </td>
                            <td className="border border-slate-200 px-2.5 py-1.5 whitespace-nowrap">
                              <Marke farbe={statusFarbe(m.status)}>{m.statusLabel}</Marke>
                            </td>
                            <td className="border border-slate-200 px-2.5 py-1.5 text-slate-700">{m.detail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                {/* 6. Abstimmungsvermerk */}
                <section className="print-break-inside-avoid space-y-2">
                  <h2 className="border-b border-slate-300 pb-1 text-sm font-bold text-slate-900">
                    6. Abstimmungsvermerk (für Unterlagen D1 / D2)
                  </h2>
                  <div className="grid gap-3 text-xs sm:grid-cols-2">
                    <div className="rounded border border-slate-300 p-3 space-y-4">
                      <div className="font-semibold text-slate-900">Datenschutzbeauftragte / Datenschutzbeauftragter</div>
                      <div className="border-b border-dotted border-slate-400 pt-4 text-[11px] text-slate-500">
                        Datum / Vermerk D1 bzw. D2
                      </div>
                    </div>
                    <div className="rounded border border-slate-300 p-3 space-y-4">
                      <div className="font-semibold text-slate-900">Lehrerrat / Mitbestimmung</div>
                      <div className="border-b border-dotted border-slate-400 pt-4 text-[11px] text-slate-500">
                        Datum / Vermerk D1 bzw. D2
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
