import { redirect } from "next/navigation";
import { getSession, hasAnyUser } from "@/lib/session";
import { LoginForm } from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getSession();
  if (session) {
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
        <p className="mt-2 text-sm text-slate-600">
          {erststart
            ? "Es existiert noch kein Konto in dieser Datenbank. Legen Sie das erste Schulleitungs-Konto an (2FA/TOTP lässt sich anschließend unter System aktivieren)."
            : "Melden Sie sich mit Ihrem lokalen Verwaltungskonto an."}
        </p>
        <LoginForm erststart={erststart} />
      </div>
    </main>
  );
}
