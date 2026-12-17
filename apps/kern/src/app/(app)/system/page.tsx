import fs from "node:fs";
import path from "node:path";
import Link from "next/link";
import { schule_einstellung } from "@fachwerk/schema";
import { listBenutzerKonten } from "@/lib/auth";
import { getBackupDir, getKernConnection } from "@/lib/db";
import { isTwoFactorRequired, requireSekretariatOderSchulleitung } from "@/lib/session";
import { SystemPanel } from "./SystemPanel";

export const dynamic = "force-dynamic";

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
  const dir = getBackupDir();
  const backups =
    istSchulleitung && !twoFactorPending && fs.existsSync(dir)
      ? fs
          .readdirSync(dir)
          .filter((f) => f.endsWith(".sqlite"))
          .map((name) => {
            const stat = fs.statSync(path.join(dir, name));
            return { name, sizeBytes: stat.size, modifiedAt: stat.mtime.toISOString() };
          })
          .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
      : [];

  const einstRow =
    istSchulleitung && !twoFactorPending
      ? getKernConnection().db.select().from(schule_einstellung).limit(1).all()[0] ?? null
      : null;
  const gvpAnrechnungKollegium = Boolean(einstRow?.gvp_anrechnung_kollegium);
  const selbstauskunftAktiv = Boolean(einstRow?.selbstauskunft_aktiv);
  const probezeitHinweis = Boolean(einstRow?.probezeit_hinweis);

  const benutzerKonten = istSchulleitung && !twoFactorPending ? listBenutzerKonten() : [];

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

      {istSchulleitung && !twoFactorPending ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <Link
            href="/system/stundentafel"
            className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 hover:bg-slate-50"
          >
            <div className="text-sm font-semibold text-slate-900">Stundentafel aus dem Ist ableiten →</div>
            <p className="mt-1 text-xs text-slate-600">
              Erststart-Assistent: schlägt Sek-I-Wochenstunden je Fach und Jahrgang aus dem Klassenverband vor
              und berechnet die Sollbedarfe.
            </p>
          </Link>
          <Link
            href="/system/szenarien"
            className="rounded-lg border border-slate-200 bg-white p-4 hover:border-slate-300 hover:bg-slate-50"
          >
            <div className="text-sm font-semibold text-slate-900">Prognoseszenarien &amp; Übergänge →</div>
            <p className="mt-1 text-xs text-slate-600">
              Eingangsprognosen, Zügigkeitswechsel, Oberstufen-Übergänge und Kurs-Richtgrößen für die
              Mehrjahresvorschau pflegen.
            </p>
          </Link>
          <Link
            href="/system/portal"
            className="rounded-lg border border-blue-200 bg-blue-50/40 p-4 hover:border-blue-300 hover:bg-blue-50"
          >
            <div className="text-sm font-semibold text-blue-950">Lehrkräfte-Portal &amp; OIDC-Austausch →</div>
            <p className="mt-1 text-xs text-slate-600">
              Verschlüsselter Paketaustausch (JWE+JWS), 1-Klick-Abgleich, OIDC-Einmal-Kopplungscodes und
              Rücklauf-Übernahme (Stufe 4).
            </p>
          </Link>
        </div>
      ) : null}

      <SystemPanel
        initialBackups={backups}
        twoFactorEnabled={twoFactorEnabled}
        backupsDisabled={twoFactorPending}
        showSchulleitungCards={istSchulleitung && !twoFactorPending}
        initialGvpAnrechnungKollegium={gvpAnrechnungKollegium}
        initialSelbstauskunftAktiv={selbstauskunftAktiv}
        initialProbezeitHinweis={probezeitHinweis}
        initialKonten={benutzerKonten}
        currentUserId={session.user.id}
      />
    </section>
  );
}
