import { ImportWizard } from "./ImportWizard";

export const dynamic = "force-dynamic";

export default function ImportPage() {
  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">SVWS-Import & Übungsdaten</h1>
        <p className="mt-1 text-sm text-slate-600">
          Zweistufiger, rein lesender Import: Fachwerk nimmt niemals rohe SVWS-SQLite-Sicherungen
          (inkl. Schüler-Einzeldaten und Passwort-Tabellen) entgegen, sondern ausschließlich schmale
          Importpakete (<code className="rounded bg-slate-100 px-1 py-0.5 text-xs">fachwerk-import.v1.json</code>).
        </p>
      </div>
      <ImportWizard />
    </section>
  );
}
