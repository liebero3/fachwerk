import { getPortalDb } from "@/lib/db";
import { holePortalPublicKeys, ladeOderInitialisierePortalConfig } from "@/lib/portal-store";
import { AdminExchangeClient } from "./AdminExchangeClient";

export const dynamic = "force-dynamic";

export default async function PortalAdminPage() {
  const db = getPortalDb();
  const cfg = await ladeOderInitialisierePortalConfig(db);
  const pubKeys = await holePortalPublicKeys(db);

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 space-y-6">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Fachwerk Lehrkräfte-Portal · Verwaltung
        </div>
        <h1 className="mt-1 text-2xl font-semibold text-slate-900">
          Schlüsselkopplung &amp; manueller Dateiaustausch
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Für den Betrieb ohne direkte Netzverbindung zum Kern: Hier werden die öffentlichen Schlüssel ausgetauscht
          sowie verschlüsselte Hin- und Rück-Pakete manuell übertragen. Alle Schreibaktionen erfordern das konfigurierte{" "}
          <code>FACHWERK_PORTAL_SYNC_TOKEN</code>.
        </p>
      </div>

      <AdminExchangeClient
        portalPublicKeys={pubKeys}
        hatKernKeys={Boolean(cfg.kern_sign_pub_jwk_json && cfg.kern_enc_pub_jwk_json)}
        letzteHinNr={cfg.letzte_hin_nr}
        letzteRueckNr={cfg.letzte_rueck_nr}
        stand={cfg.stand}
      />
    </main>
  );
}
