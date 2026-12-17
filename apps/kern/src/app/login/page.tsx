import { redirect } from "next/navigation";
import { getSession, hasAnyUser } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getSession();
  const sp = await searchParams;
  if (session && sp.error !== "forbidden") {
    redirect("/");
  }
  const erststart = !hasAnyUser();
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
      <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Fachwerk · Verwaltungsnetz (H2)
        </p>
        <h1 className="mt-1 text-xl font-semibold text-slate-900">
          {erststart ? "Erststart: Leitungskonto anlegen" : "Anmelden"}
        </h1>
        {sp.error === "forbidden" && (
          <div role="alert" className="mt-3 rounded border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            Das angemeldete Konto besitzt keine Schulleitungs-Berechtigung.
          </div>
        )}
        <p className="mt-2 text-sm text-slate-600">
          {erststart
            ? "Es existiert noch kein Konto in dieser Datenbank. Legen Sie das erste Schulleitungs-Konto an; direkt im Anschluss richten Sie die verpflichtende Zwei-Faktor-Anmeldung (TOTP) ein."
            : "Melden Sie sich mit Ihrem lokalen Verwaltungskonto an."}
        </p>
        <LoginForm erststart={erststart} />
      </div>
    </main>
  );
}
