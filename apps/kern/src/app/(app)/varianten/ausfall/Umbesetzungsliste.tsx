import { formatHours } from "@fachwerk/schema/client";
import type { AusfallErgebnis, AusfallFolgen } from "@fachwerk/fach";
import { formatiereDatumDe } from "../../../../lib/anzeige";

export const datum = (iso: string) => formatiereDatumDe(iso);

/** Kursbezeichnung ergänzen, wo die Klasse allein nicht eindeutig ist (z. B. klassenübergreifende Gruppen). */
const lerngruppe = (l: { klasse: string; bezeichnung: string }) =>
  l.klasse.includes(l.bezeichnung) ? l.klasse : `${l.klasse} (${l.bezeichnung})`;

/** Druckblatt der ausgewählten Möglichkeit. Am Bildschirm unsichtbar, im Druck der einzige Inhalt. */
export function Umbesetzungsliste({
  ergebnis,
  folgen,
  uebungsdatenAktiv = false,
}: {
  ergebnis: AusfallErgebnis;
  folgen: AusfallFolgen;
  uebungsdatenAktiv?: boolean;
}) {
  const { person } = ergebnis;
  // Eine Zeile je Zeitraum, in der Reihenfolge der Ketten.
  const zeilen = folgen.moeglichkeit.wechsel.flatMap((w) =>
    folgen.aenderungen
      .filter((a) => a.aktion === "set" && a.lerngruppe_id === w.lerngruppe_id)
      .map((a) => ({ w, a })),
  );
  const nichtEingerechnet = ergebnis.lerngruppen.filter((l) => !l.einbezogen);
  const zelle = "border border-slate-400 px-1.5 py-1";
  return (
    <section id="umbesetzungsliste" aria-hidden="true" className="hidden print-only space-y-4 text-xs text-black">
      {uebungsdatenAktiv && (
        <div className="border-2 border-slate-900 bg-amber-50 px-2 py-1 text-center text-xs font-bold uppercase tracking-wider">
          ÜBUNGSDATEN – KEIN PRODUKTIVBESTAND
        </div>
      )}
      <header className="border-b-2 border-slate-900 pb-2">
        <h1 className="text-lg font-bold">
          Umbesetzungsliste: Ausfall {person.kuerzel} – {person.name}
          {person.vorname ? `, ${person.vorname}` : ""}
        </h1>
        <p>
          {datum(ergebnis.gilt_ab)} bis {datum(ergebnis.gilt_bis)} · Planstand {ergebnis.halbjahr} ({ergebnis.plan_art})
          · gedruckt am {new Date().toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" })}
        </p>
        <p className="mt-1 font-semibold">
          Arbeitsstand, keine Entscheidung. Im SVWS von Hand einzutragen; Verfügbarkeit im Stundenraster nicht geprüft.
        </p>
      </header>

      <table className="w-full border-collapse text-left">
        <thead>
          <tr>
            {["Lerngruppe", "Fach", "Stunden", "bisher", "neu", "ab", "bis"].map((t) => (
              <th key={t} className={`${zelle} bg-slate-100`}>
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {zeilen.map(({ w, a }) => (
            <tr key={`${w.lerngruppe_id}|${a.gilt_ab}`} className="print-break-inside-avoid">
              <td className={zelle}>
                {w.stufe > 1 ? `${"\u00a0\u00a0".repeat(w.stufe - 1)}↳ dafür ` : ""}
                {lerngruppe(w)}
              </td>
              <td className={zelle}>{w.fach_kuerzel}</td>
              <td className={`${zelle} text-right`}>{formatHours(a.deputat_stunden_ch)}</td>
              <td className={zelle}>{w.von_kuerzel}</td>
              <td className={`${zelle} font-bold`}>
                {w.nach_kuerzel}
                {w.rang === "Lehrbefähigung" ? "" : ` (${w.rang})`}
              </td>
              <td className={`${zelle} whitespace-nowrap`}>{datum(a.gilt_ab)}</td>
              <td className={`${zelle} whitespace-nowrap`}>{datum(a.gilt_bis)}</td>
            </tr>
          ))}
          {folgen.entfallende_doppelbesetzungen.map((d) => (
            <tr key={`doppel|${d.lerngruppe_id}|${d.gilt_ab}`} className="print-break-inside-avoid">
              <td className={zelle}>{lerngruppe(d)} (Doppelbesetzung)</td>
              <td className={zelle}>{d.fach_kuerzel}</td>
              <td className={`${zelle} text-right`}>{formatHours(d.stunden_ch)}</td>
              <td className={zelle}>{person.kuerzel}</td>
              <td className={zelle}>entfällt (kein Ersatz)</td>
              <td className={`${zelle} whitespace-nowrap`}>{datum(d.gilt_ab)}</td>
              <td className={`${zelle} whitespace-nowrap`}>{datum(d.gilt_bis)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="print-break-inside-avoid">
        <h2 className="font-bold">Offene Lerngruppen</h2>
        {folgen.offene.length + nichtEingerechnet.length === 0 ? (
          <p>keine</p>
        ) : (
          <ul className="list-disc pl-5">
            {folgen.offene.map((o) => (
              <li key={o.lerngruppe_id}>
                {o.fach_kuerzel} {lerngruppe(o)}, {formatHours(o.stunden_ch)} Std.
              </li>
            ))}
            {nichtEingerechnet.map((l) => (
              <li key={l.lerngruppe_id}>
                {l.fach_kuerzel} {lerngruppe(l)}, {formatHours(l.stunden_ch)} Std. (nicht eingerechnet, weiter bei{" "}
                {person.kuerzel} eingetragen)
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="print-break-inside-avoid">
        <h2 className="mb-1 font-bold">Saldo der Beteiligten in Stunden, vorher → nachher</h2>
        <table className="border-collapse text-left">
          <thead>
            <tr>
              <th className={`${zelle} bg-slate-100`}>Person</th>
              {folgen.abschnitte.map((a) => (
                <th key={a.gilt_ab} className={`${zelle} bg-slate-100 text-right`}>
                  {datum(a.gilt_ab)}–{datum(a.gilt_bis)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {folgen.personen.map((p) => (
              <tr key={p.person_id} className="print-break-inside-avoid">
                <td className={zelle}>
                  <strong>{p.kuerzel}</strong> {p.name}
                  {p.faellt_aus ? " (fällt aus)" : ""}
                </td>
                {folgen.abschnitte.map((a, i) => (
                  <td key={a.gilt_ab} className={`${zelle} whitespace-nowrap text-right`}>
                    {formatHours(p.saldo_vorher_ch[i]!, true)} → {formatHours(p.saldo_nachher_ch[i]!, true)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
