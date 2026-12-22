import Link from "next/link";
import { schule_einstellung } from "@fachwerk/schema";
import { listBenutzerKonten } from "@/lib/auth";
import { getKernConnection, listeSicherungen } from "@/lib/db";
import { isTwoFactorRequired, requireSekretariatOderSchulleitung } from "@/lib/session";
import { SystemPanel } from "./SystemPanel";

export const dynamic = "force-dynamic";

const NEUTRAL = "border-slate-200 bg-white p-4 hover:border-slate-300 hover:bg-slate-50";

/** Weitere Einrichtungsseiten der Schulleitung. */
const BEREICHE = [
  {
    href: "/system/stundentafel",
    titel: "Stundentafel aus dem Ist ableiten",
    text:
      "Erststart-Assistent: schlägt Sek-I-Wochenstunden je Fach und Jahrgang aus dem Klassenverband vor " +
      "und berechnet die Sollbedarfe.",
    farben: NEUTRAL,
    titelFarbe: "text-slate-900",
  },
  {
    href: "/system/szenarien",
    titel: "Prognoseszenarien & Übergänge",
    text:
      "Eingangsprognosen, Zügigkeitswechsel, Oberstufen-Übergänge und Kurs-Richtgrößen für die " +
      "Mehrjahresvorschau pflegen.",
    farben: NEUTRAL,
    titelFarbe: "text-slate-900",
  },
  {
    href: "/system/portal",
    titel: "Lehrkräfte-Portal & OIDC-Austausch",
    text:
      "Verschlüsselter Paketaustausch (JWE+JWS), 1-Klick-Abgleich, OIDC-Einmal-Kopplungscodes und " +
      "Rücklauf-Übernahme (Stufe 4).",
    farben: "border-blue-200 bg-blue-50/40 p-4 hover:border-blue-300 hover:bg-blue-50",
    titelFarbe: "text-blue-950",
  },
];

export default async function SystemPage({
  searchParams,
}: {
  searchParams: Promise<{ setup2fa?: string }>;
}) {
  const session = await requireSekretariatOderSchulleitung({ allowWithoutTwoFactor: true });
  const sp = await searchParams;
  const u = session.user as { role?: string; twoFactorEnabled?: boolean };
  const istSchulleitung = (u.role ?? "schulleitung") === "schulleitung";
  const twoFactorEnabled = Boolean(u.twoFactorEnabled);
  const twoFactorRequired = isTwoFactorRequired();
  const twoFactorPending = twoFactorRequired && !twoFactorEnabled;

  // Keine Backups oder Schuleinstellungen für Sekretariat oder vor 2FA-Abschluss ausliefern!
  const leitungFrei = istSchulleitung && !twoFactorPending;
  const backups = leitungFrei ? listeSicherungen() : [];
  const einstRow = leitungFrei ? getKernConnection().db.select().from(schule_einstellung).limit(1).all()[0] : undefined;
  const benutzerKonten = leitungFrei ? listBenutzerKonten() : [];

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">
          {istSchulleitung ? "System, Sicherung & 2FA (TOTP)" : "Zwei-Faktor-Anmeldung (TOTP)"}
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          {istSchulleitung ? (
            <>
              Konsistente SQLite-Sicherungspunkte via <code>VACUUM INTO</code> (mit Integritäts- und
              Fremdschlüsselprüfung, Dateirecht <code>0600</code>; externe Ablage verschlüsselt z. B. per{" "}
              <code>age</code>/<code>restic</code>), Schuleinstellungen sowie{" "}
              {twoFactorRequired ? "verpflichtende" : "optionale (Testmodus)"} Zwei-Faktor-Anmeldung (TOTP) im
              Verwaltungsnetz.
            </>
          ) : (
            "Einrichtung der Zwei-Faktor-Anmeldung (TOTP) für das Sekretariatskonto."
          )}
        </p>
      </div>

      {twoFactorPending && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <strong>Zwei-Faktor-Anmeldung erforderlich{sp.setup2fa === "1" ? ":" : ""}</strong> Solange TOTP für
          dieses Konto nicht aktiviert ist, sind alle Fachbereiche gesperrt. Bitte schließen Sie die
          TOTP-Aktivierung unten ab.
        </div>
      )}

      {leitungFrei && (
        <div className="grid gap-3 sm:grid-cols-3">
          {BEREICHE.map(({ href, titel, text, farben, titelFarbe }) => (
            <Link key={href} href={href} className={`rounded-lg border ${farben}`}>
              <div className={`text-sm font-semibold ${titelFarbe}`}>{titel} →</div>
              <p className="mt-1 text-xs text-slate-600">{text}</p>
            </Link>
          ))}
        </div>
      )}

      <SystemPanel
        initialBackups={backups}
        twoFactorEnabled={twoFactorEnabled}
        backupsDisabled={twoFactorPending}
        showSchulleitungCards={leitungFrei}
        initialEinstellungen={{
          gvp_anrechnung_kollegium: Boolean(einstRow?.gvp_anrechnung_kollegium),
          selbstauskunft_aktiv: Boolean(einstRow?.selbstauskunft_aktiv),
          probezeit_hinweis: Boolean(einstRow?.probezeit_hinweis),
        }}
        initialKonten={benutzerKonten}
        currentUserId={session.user.id}
      />
    </section>
  );
}
