import Link from "next/link";
import { notFound } from "next/navigation";
import {
  berechneAbgangsvorschau,
  berechnePersonenblatt,
  bereinigeVerfalleneWuensche,
  ladePlanAbzugAusDb,
  listeVereinbarungenFuerPerson,
  lokalesDatumDe,
} from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { loesePlanKontext } from "@/lib/plan-context";
import { requireSchulleitung } from "@/lib/session";
import { PersonenblattClient } from "./PersonenblattClient";

export const dynamic = "force-dynamic";

export default async function PersonenblattPage({
  params,
  searchParams,
}: {
  params: Promise<{ personId: string }>;
  searchParams: Promise<{ plan?: string; variante?: string }>;
}) {
  await requireSchulleitung();
  const { personId } = await params;
  const sp = await searchParams;
  const conn = getKernConnection();
  const heute = lokalesDatumDe();
  bereinigeVerfalleneWuensche(conn, heute);
  const abzug = ladePlanAbzugAusDb(conn.db);
  const ctx = loesePlanKontext(abzug, sp.plan, sp.variante);

  if (!ctx.plan) {
    notFound();
  }

  const blatt = berechnePersonenblatt(
    abzug,
    ctx.plan.plan_id,
    personId,
    heute,
    ctx.zuteilungenOverride,
  );
  if (!blatt) {
    notFound();
  }

  const rawAv = berechneAbgangsvorschau(abzug, ctx.plan.plan_id, personId, {
    heuteIso: heute,
    nurWennSelbstauskunftAktiv: true,
  });
  const personById = new Map(abzug.personen.map((p) => [p.person_id, p]));
  const selbstauskunftAktiv = abzug.schule_einstellung?.selbstauskunft_aktiv ?? false;
  const vereinbarungen = listeVereinbarungenFuerPerson(conn, personId);
  const aufgabenOptionen = abzug.aufgaben
    .filter((a) => a.aktiv !== false)
    .map((a) => ({ aufgabe_id: a.aufgabe_id, bezeichnung: a.bezeichnung, art: a.art }))
    .sort((a, b) => a.bezeichnung.localeCompare(b.bezeichnung, "de"));

  const abgangsvorschau = {
    unterricht: rawAv.unterricht,
    aufgaben: rawAv.aufgaben.map((a) => ({
      aufgabe_id: a.aufgabe_id,
      bezeichnung: a.bezeichnung,
      rolle: a.rolle,
      anrechnung_ch: a.anrechnung_ch,
      weitere_traeger_labels: a.weitere_traeger.map((id) => {
        const p = personById.get(id);
        return p ? `${p.kuerzel} (${p.name})` : id;
      }),
      qualifizierte_reserve_labels: a.qualifizierte_reserve.map((id) => {
        const p = personById.get(id);
        return p ? `${p.kuerzel} (${p.name})` : id;
      }),
      interessierte_labels: selbstauskunftAktiv
        ? a.interessierte.map((id) => {
            const p = personById.get(id);
            return p ? `${p.kuerzel} (${p.name})` : id;
          })
        : [],
      einzelabhaengig_ohne_reserve: a.einzelabhaengig_ohne_reserve,
    })),
  };

  const backQs = new URLSearchParams({ plan: ctx.plan.plan_id });
  if (ctx.varianteId) backQs.set("variante", ctx.varianteId);

  return (
    <section className="space-y-4">
      {ctx.kontextHinweis && (
        <div role="status" className="no-print rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950">
          {ctx.kontextHinweis}
        </div>
      )}
      <div className="no-print flex items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            Personenblatt: {blatt.person.kuerzel} – {blatt.person.name}
            {blatt.person.vorname ? `, ${blatt.person.vorname}` : ""}
          </h1>
        </div>
        <Link
          href={`/kollegium?${backQs.toString()}`}
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          ← Zurück zum Kollegium
        </Link>
      </div>

      <PersonenblattClient
        blatt={blatt}
        abgangsvorschau={abgangsvorschau}
        initialVereinbarungen={vereinbarungen}
        aufgabenOptionen={aufgabenOptionen}
        schuleName={abzug.schule_einstellung?.schulname ?? "Fachwerk"}
        uebungsdatenAktiv={abzug.schule_einstellung?.uebungsdaten_aktiv ?? false}
        varianteBezeichnung={ctx.variante?.bezeichnung ?? null}
        druckDatum={heute}
        schreibgeschuetzt={ctx.plan.art === "abgeschlossen" || Boolean(ctx.variante)}
      />
    </section>
  );
}
