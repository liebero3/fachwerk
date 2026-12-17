import { redirect } from "next/navigation";
import { getActivePortalSession, getConfiguredOidcProviders } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import { istDemoLoginErlaubt, ladeOderInitialisierePortalConfig, listeDemoPersonen } from "@/lib/portal-store";
import { LoginClient } from "./LoginClient";

export const dynamic = "force-dynamic";

export default async function PortalLoginPage() {
  const session = await getActivePortalSession();
  if (session) {
    if (session.person_id) redirect("/");
    redirect("/koppeln");
  }

  const db = getPortalDb();
  const cfg = await ladeOderInitialisierePortalConfig(db);
  const demoAktiv = istDemoLoginErlaubt(db);
  const demoPersonen = demoAktiv ? listeDemoPersonen(db) : [];
  const oidcProviders = getConfiguredOidcProviders().map((p) => ({
    providerId: p.providerId,
    label: p.label,
  }));

  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10">
      <LoginClient
        schulname={cfg.schulname}
        stand={cfg.stand}
        hatDaten={cfg.letzte_hin_nr >= 1}
        oidcProviders={oidcProviders}
        demoAktiv={demoAktiv}
        demoPersonen={demoPersonen}
      />
    </main>
  );
}
