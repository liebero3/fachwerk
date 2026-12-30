import Link from "next/link";
import { ermittleJahrespaar, istGueltigesIsoDatum, ladePlanAbzugAusDb } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { AusfallClient } from "./AusfallClient";

export const dynamic = "force-dynamic";

export default async function AusfallPage({
  searchParams,
}: {
  searchParams: Promise<{ plan?: string; variante?: string; person?: string; ab?: string; bis?: string }>;
}) {
  await requireSchulleitung();
  const sp = await searchParams;
  const { db } = getKernConnection();
  const abzug = ladePlanAbzugAusDb(db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);
  const paar = ctx.planId ? ermittleJahrespaar(abzug, ctx.planId) : null;

  if (!ctx.plan || !paar) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h1 className="text-xl font-semibold text-slate-900">Ausfall durchrechnen</h1>
        <p className="mt-2 text-sm text-slate-600">Es ist noch kein Planstand vorhanden.</p>
      </div>
    );
  }

  // Beide Halbjahre nur, solange sie gemeinsam in Planung sind (wie in der Unterrichtsverteilung).
  const gekoppelt = paar.partner?.art === "Planung" && paar.plan.art === "Planung";
  const halbjahre = (gekoppelt ? [paar.plan, paar.partner!] : [paar.plan])
    .map((p) => ({ halbjahr: p.halbjahr, ab: p.gilt_ab, bis: p.gilt_bis }))
    .sort((a, b) => a.ab.localeCompare(b.ab));
  const planung = abzug.planstaende.find((p) => p.art === "Planung");
  const imRahmen = (d: string | undefined) =>
    d && istGueltigesIsoDatum(d) && d >= halbjahre[0]!.ab && d <= halbjahre[halbjahre.length - 1]!.bis;

  const personen = abzug.personen
    .filter((p) => p.personalgruppe === "Lehrkraft" && !p.ist_platzhalter)
    .map((p) => ({
      person_id: p.person_id,
      kuerzel: p.kuerzel,
      name: `${p.name}${p.vorname ? `, ${p.vorname}` : ""}`,
    }))
    .sort((a, b) => a.kuerzel.localeCompare(b.kuerzel, "de"));

  const uebungsdatenAktiv = Boolean(abzug.schule_einstellung?.uebungsdaten_aktiv);

  return (
    <section className="group space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 print:group-has-[#umbesetzungsliste]:hidden">
          {ctx.kontextHinweis}
        </div>
      )}
      {/* Liegt eine Umbesetzungsliste vor, wird nur sie gedruckt. */}
      <div className="flex flex-wrap items-start justify-between gap-3 print:group-has-[#umbesetzungsliste]:hidden">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Ausfall durchrechnen</h1>
          <p className="mt-1 text-sm text-slate-600">
            Für längere Abwesenheiten wie Elternzeit, Krankheit über Wochen oder Abgang · Planstand{" "}
            <strong>{ctx.plan.halbjahr}</strong> ({ctx.plan.art}
            {ctx.variante ? ", gerechnet wird mit dem Hauptplan, nicht mit der Variante" : ""})
          </p>
        </div>
        <Link
          href={`/varianten?plan=${encodeURIComponent(ctx.plan.plan_id)}`}
          className="no-print rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Zu den Varianten
        </Link>
      </div>
      <p role="note" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-950 print:group-has-[#umbesetzungsliste]:hidden">
        <strong>Kein Vertretungsplan.</strong> Fachwerk kennt keinen Stundenplan mit Uhrzeiten. Ob jemand in den
        einzelnen Stunden Zeit hat, wird nicht geprüft.
      </p>

      <AusfallClient
        key={ctx.plan.plan_id}
        planId={ctx.plan.plan_id}
        halbjahre={halbjahre}
        uebungsdatenAktiv={uebungsdatenAktiv}
        planungsLink={
          ctx.plan.art !== "Planung" && planung
            ? { href: `/varianten/ausfall?plan=${encodeURIComponent(planung.plan_id)}`, halbjahr: planung.halbjahr }
            : null
        }
        personen={personen}
        start={{
          person: personen.some((p) => p.person_id === sp.person) ? sp.person! : "",
          ab: imRahmen(sp.ab) ? sp.ab! : ctx.plan.gilt_ab,
          bis: imRahmen(sp.bis) ? sp.bis! : ctx.plan.gilt_bis,
        }}
      />
    </section>
  );
}
