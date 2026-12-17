import { redirect } from "next/navigation";
import { getActivePortalSession } from "@/lib/auth";
import { getPortalDb } from "@/lib/db";
import { istDemoLoginErlaubt, ladeMeinPersonenblatt, listeDemoPersonen } from "@/lib/portal-store";
import { MeinPersonenblattClient } from "./MeinPersonenblattClient";

export const dynamic = "force-dynamic";

export default async function PortalHomePage() {
  const session = await getActivePortalSession();
  if (!session) {
    redirect("/login");
  }
  if (!session.person_id) {
    redirect("/koppeln");
  }

  const db = getPortalDb();
  const blatt = ladeMeinPersonenblatt(db, session.person_id);
  if (!blatt) {
    redirect("/login");
  }

  const demoAktiv = session.modus === "demo" && istDemoLoginErlaubt(db);
  const demoPersonen = demoAktiv ? listeDemoPersonen(db) : [];

  return (
    <MeinPersonenblattClient
      initialBlatt={blatt}
      demoAktiv={demoAktiv}
      demoPersonen={demoPersonen}
    />
  );
}
