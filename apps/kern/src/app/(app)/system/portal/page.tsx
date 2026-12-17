import Link from "next/link";
import { ladePortalStatus } from "@fachwerk/fach";
import { getKernConnection } from "@/lib/db";
import { requireSchulleitung } from "@/lib/session";
import { PortalSteuerungClient } from "./PortalSteuerungClient";

export const dynamic = "force-dynamic";

export default async function SystemPortalPage() {
  await requireSchulleitung();
  const conn = getKernConnection();
  const status = await ladePortalStatus(conn);

  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">
            Lehrkräfte-Portal, OIDC & verschlüsselter Paketaustausch
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Baustein 3 (ausgelagerter Eingabeteil nach dem Muster des externen Notenmanagers): Ende-zu-Ende-signierter
            und -verschlüsselter Austausch (<code>jose</code> JWE+JWS) mit Quittungs- und Replay-Schutz, wahlweise als
            Dateiaustausch oder per direktem HTTPS-Abgleich.
          </p>
        </div>
        <Link
          href="/system"
          className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          ← Zurück zu System
        </Link>
      </div>

      <PortalSteuerungClient initialStatus={status} />
    </section>
  );
}
