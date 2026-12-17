import { isUebungsmodusEnabled, requireSchulleitung } from "@/lib/session";
import { ImportWizard } from "./ImportWizard";

export const dynamic = "force-dynamic";

export default async function ImportPage() {
  await requireSchulleitung();
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">SVWS-Import</h1>
        <p className="mt-1 text-sm text-slate-600">
          Zweistufiger, rein lesender Import: Der Fachwerk-Kern besitzt keinen Zugriff auf rohe
          SVWS-SQLite-Sicherungen (inkl. Schüler-Einzeldaten und Passwort-Tabellen), sondern verarbeitet
          ausschließlich schmale, prüfsummengesicherte Importpakete (
          <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">fachwerk-import.v1.json</code>).
        </p>
      </div>
      <ImportWizard uebungsmodusAktiv={isUebungsmodusEnabled()} />
    </section>
  );
}
