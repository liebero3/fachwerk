import { headers } from "next/headers";
import { redirect } from "next/navigation";
import type { NextResponse } from "next/server";
import { user } from "@fachwerk/schema";
import { auth } from "./auth";
import { getKernConnection } from "./db";
import { fehlerAntwort } from "./http";

export function isTwoFactorRequired(): boolean {
  // Standardmäßig verpflichtend für die Schulleitung; nur explizit per FACHWERK_REQUIRE_2FA=0 im Test abschaltbar
  return process.env.FACHWERK_REQUIRE_2FA !== "0";
}

export function isUebungsmodusEnabled(): boolean {
  return process.env.FACHWERK_UEBUNGSMODUS === "1";
}

export function hasAnyUser(): boolean {
  const { db } = getKernConnection();
  return db.select({ id: user.id }).from(user).limit(1).all().length > 0;
}

export async function getSession() {
  const hdrs = await headers();
  return auth.api.getSession({ headers: hdrs });
}

type Rolle = "schulleitung" | "sekretariat";
type Ablehnung = "anmeldung" | "rolle" | "zweifaktor";
interface WaechterOptionen {
  allowWithoutTwoFactor?: boolean;
}

/** Gemeinsame Prüfung aller Wächter: Sitzung, dann Rolle, dann 2FA-Pflicht. */
async function pruefeSitzung(rollen: readonly Rolle[], options?: WaechterOptionen) {
  const abgelehnt = (grund: Ablehnung, rolle?: string) => ({ ok: false as const, grund, rolle });
  const session = await getSession();
  if (!session) return abgelehnt("anmeldung");
  const u = session.user as typeof session.user & { role?: string; twoFactorEnabled?: boolean | null };
  if (!rollen.some((r) => r === u.role)) return abgelehnt("rolle", u.role);
  if (!options?.allowWithoutTwoFactor && isTwoFactorRequired() && !u.twoFactorEnabled) return abgelehnt("zweifaktor");
  return { ok: true as const, session };
}

async function waechterSeite(rollen: readonly Rolle[], options?: WaechterOptionen) {
  const res = await pruefeSitzung(rollen, options);
  if (res.ok) return res.session;
  if (res.grund === "anmeldung") redirect("/login");
  if (res.grund === "zweifaktor") redirect("/system?setup2fa=1");
  redirect(res.rolle === "sekretariat" ? "/sekretariat" : "/login?error=forbidden");
}

const API_ABLEHNUNG: Record<Ablehnung, () => NextResponse> = {
  anmeldung: () => fehlerAntwort("Nicht angemeldet.", 401),
  rolle: () => fehlerAntwort("Unzureichende Rolle.", 403),
  zweifaktor: () =>
    fehlerAntwort("Zwei-Faktor-Anmeldung (TOTP) muss zuerst unter /system aktiviert werden.", 403, {
      code: "2FA_REQUIRED",
    }),
};

async function waechterApi(rollen: readonly Rolle[], options?: WaechterOptionen) {
  const res = await pruefeSitzung(rollen, options);
  return res.ok ? res : { ok: false as const, response: API_ABLEHNUNG[res.grund]() };
}

const NUR_SCHULLEITUNG = ["schulleitung"] as const;
const AUCH_SEKRETARIAT = ["schulleitung", "sekretariat"] as const;

/**
 * Verbindlicher Wächter für JEDE Server-Seite (auch bei RSC-Direktnavigation ohne Layout-Rerender!).
 */
export async function requireSchulleitung(options?: WaechterOptionen) {
  return waechterSeite(NUR_SCHULLEITUNG, options);
}

/**
 * Wächter für Bereiche, die Schulleitung ODER Sekretariat nutzen dürfen (/sekretariat, Layout, 2FA-Setup).
 */
export async function requireSekretariatOderSchulleitung(options?: WaechterOptionen) {
  return waechterSeite(AUCH_SEKRETARIAT, options);
}

/**
 * Verbindlicher Wächter für JEDE Schulleitungs-API-Route (prüft Sitzung, Rolle und 2FA-Pflicht).
 */
export async function requireSchulleitungApi(options?: WaechterOptionen) {
  return waechterApi(NUR_SCHULLEITUNG, options);
}

/**
 * Wächter für Sekretariats-API-Routen (Schulleitung oder Sekretariat, immer mit 2FA-Pflicht).
 */
export async function requireSekretariatOderSchulleitungApi(options?: WaechterOptionen) {
  return waechterApi(AUCH_SEKRETARIAT, options);
}
