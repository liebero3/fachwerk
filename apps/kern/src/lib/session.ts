import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { user } from "@fachwerk/schema";
import { auth } from "./auth";
import { getKernConnection } from "./db";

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

interface SessionUserExtras {
  role?: string;
  twoFactorEnabled?: boolean | null;
}

/**
 * Verbindlicher Wächter für JEDE Server-Seite (auch bei RSC-Direktnavigation ohne Layout-Rerender!).
 */
export async function requireSchulleitung(options?: { allowWithoutTwoFactor?: boolean }) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  const u = session.user as typeof session.user & SessionUserExtras;
  if (u.role === "sekretariat") {
    redirect("/sekretariat");
  }
  if (u.role !== "schulleitung") {
    redirect("/login?error=forbidden");
  }
  if (!options?.allowWithoutTwoFactor && isTwoFactorRequired() && !u.twoFactorEnabled) {
    redirect("/system?setup2fa=1");
  }
  return session;
}

/**
 * Wächter für Bereiche, die Schulleitung ODER Sekretariat nutzen dürfen (/sekretariat, Layout, 2FA-Setup).
 */
export async function requireSekretariatOderSchulleitung(options?: { allowWithoutTwoFactor?: boolean }) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  const u = session.user as typeof session.user & SessionUserExtras;
  if (u.role !== "schulleitung" && u.role !== "sekretariat") {
    redirect("/login?error=forbidden");
  }
  if (!options?.allowWithoutTwoFactor && isTwoFactorRequired() && !u.twoFactorEnabled) {
    redirect("/system?setup2fa=1");
  }
  return session;
}

/**
 * Verbindlicher Wächter für JEDE Schulleitungs-API-Route (prüft Sitzung, Rolle und 2FA-Pflicht).
 */
export async function requireSchulleitungApi(options?: { allowWithoutTwoFactor?: boolean }) {
  const session = await getSession();
  if (!session) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 }),
    };
  }
  const u = session.user as typeof session.user & SessionUserExtras;
  if (u.role !== "schulleitung") {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Unzureichende Rolle." }, { status: 403 }),
    };
  }
  if (!options?.allowWithoutTwoFactor && isTwoFactorRequired() && !u.twoFactorEnabled) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Zwei-Faktor-Anmeldung (TOTP) muss zuerst unter /system aktiviert werden.", code: "2FA_REQUIRED" },
        { status: 403 },
      ),
    };
  }
  return { ok: true as const, session };
}

/**
 * Wächter für Sekretariats-API-Routen (Schulleitung oder Sekretariat, immer mit 2FA-Pflicht).
 */
export async function requireSekretariatOderSchulleitungApi(options?: { allowWithoutTwoFactor?: boolean }) {
  const session = await getSession();
  if (!session) {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 }),
    };
  }
  const u = session.user as typeof session.user & SessionUserExtras;
  if (u.role !== "schulleitung" && u.role !== "sekretariat") {
    return {
      ok: false as const,
      response: NextResponse.json({ error: "Unzureichende Rolle." }, { status: 403 }),
    };
  }
  if (!options?.allowWithoutTwoFactor && isTwoFactorRequired() && !u.twoFactorEnabled) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: "Zwei-Faktor-Anmeldung (TOTP) muss zuerst unter /system aktiviert werden.", code: "2FA_REQUIRED" },
        { status: 403 },
      ),
    };
  }
  return { ok: true as const, session };
}
