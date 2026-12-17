import { redirect } from "next/navigation";
import { getActivePortalSession } from "@/lib/auth";
import { KoppelnClient } from "./KoppelnClient";

export const dynamic = "force-dynamic";

export default async function KoppelnPage() {
  const session = await getActivePortalSession();
  if (!session) redirect("/login");
  if (session.person_id) redirect("/");

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-10">
      <KoppelnClient anzeigename={session.anzeigename} />
    </main>
  );
}
