import type { JWK } from "jose";
import { berechneJwkFingerabdruck, formatiereFingerabdruckKurz } from "@fachwerk/portal-paket";
import { getPortalDb } from "@/lib/db";
import {
  holePortalPublicKeys,
  holeQuarantaeneGesamtAnzahl,
  ladeOderInitialisierePortalConfig,
} from "@/lib/portal-store";
import { AdminExchangeClient } from "./AdminExchangeClient";

export const dynamic = "force-dynamic";

export default async function PortalAdminPage() {
  const db = getPortalDb();
  const cfg = await ladeOderInitialisierePortalConfig(db);
  const pubKeys = await holePortalPublicKeys(db);
  const quarantaeneAnzahl = holeQuarantaeneGesamtAnzahl(db);

  const kernSignFp = cfg.kern_sign_pub_jwk_json
    ? berechneJwkFingerabdruck(JSON.parse(cfg.kern_sign_pub_jwk_json) as JWK)
    : null;
  const kernEncFp = cfg.kern_enc_pub_jwk_json
    ? berechneJwkFingerabdruck(JSON.parse(cfg.kern_enc_pub_jwk_json) as JWK)
    : null;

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
          Für Erstkopplung und Dateiaustausch ohne direkte Netzverbindung zum Kern. Alle Schreibaktionen erfordern das
          konfigurierte <code>FACHWERK_PORTAL_SYNC_TOKEN</code> (mind. 32 Zeichen). Im Produktivbetrieb sollte{" "}
          <code>/admin</code> zusätzlich am Reverse-Proxy auf das interne Verwaltungsnetz beschränkt werden.
        </p>
      </div>

      <AdminExchangeClient
        portalPublicKeys={{ sign_pub_jwk: pubKeys.sign_pub_jwk, enc_pub_jwk: pubKeys.enc_pub_jwk }}
        portalFingerabdruecke={{
          sign: pubKeys.sign_fingerabdruck,
          sign_kurz: pubKeys.sign_fingerabdruck_kurz,
          enc: pubKeys.enc_fingerabdruck,
          enc_kurz: pubKeys.enc_fingerabdruck_kurz,
        }}
        kernFingerabdruecke={
          kernSignFp && kernEncFp
            ? {
                sign: kernSignFp,
                sign_kurz: formatiereFingerabdruckKurz(kernSignFp),
                enc: kernEncFp,
                enc_kurz: formatiereFingerabdruckKurz(kernEncFp),
              }
            : null
        }
        hatKernKeys={Boolean(kernSignFp && kernEncFp)}
        letzteHinNr={cfg.letzte_hin_nr}
        letzteRueckNr={cfg.letzte_rueck_nr}
        quarantaeneAnzahl={quarantaeneAnzahl}
        stand={cfg.stand}
      />
    </main>
  );
}
