import crypto from "node:crypto";
import { cookies, headers } from "next/headers";
import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { genericOAuth } from "better-auth/plugins";
import { getPortalDb, withPortalTransaction } from "./db";
import { istDemoLoginErlaubt } from "./portal-store";

export const PORTAL_SESSION_COOKIE = "fachwerk_portal_session";

export interface OidcProviderInfo {
  providerId: string;
  label: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
}

declare global {
  var __fachwerkPortalSecret: string | undefined;
}

function resolvePortalSecret(): string {
  const configured = process.env.BETTER_AUTH_SECRET?.trim() ?? process.env.FACHWERK_PORTAL_SECRET?.trim() ?? "";
  if (configured.length >= 32) return configured;
  const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !isBuildPhase) {
    throw new Error(
      "BETTER_AUTH_SECRET / FACHWERK_PORTAL_SECRET fehlt oder ist kürzer als 32 Zeichen (Portal-Start verweigert).",
    );
  }
  if (!globalThis.__fachwerkPortalSecret) {
    globalThis.__fachwerkPortalSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.__fachwerkPortalSecret;
}

/** Liest einen oder mehrere konfigurierte OIDC-Provider (Keycloak, Logineo NRW, IServ, Entra ID) aus Env. */
export function getConfiguredOidcProviders(): OidcProviderInfo[] {
  const list: OidcProviderInfo[] = [];

  const multiJson = process.env.FACHWERK_PORTAL_OIDC_PROVIDERS_JSON?.trim();
  if (multiJson) {
    try {
      const parsed = JSON.parse(multiJson) as Array<Partial<OidcProviderInfo>>;
      for (const item of parsed) {
        if (item.providerId && item.issuer && item.clientId && item.clientSecret) {
          list.push({
            providerId: item.providerId,
            label: item.label || item.providerId,
            issuer: item.issuer.replace(/\/$/, ""),
            clientId: item.clientId,
            clientSecret: item.clientSecret,
          });
        }
      }
    } catch {
      // Ungültiges JSON ignorieren
    }
  }

  const issuer = process.env.FACHWERK_PORTAL_OIDC_ISSUER?.trim();
  const clientId = process.env.FACHWERK_PORTAL_OIDC_CLIENT_ID?.trim();
  const clientSecret = process.env.FACHWERK_PORTAL_OIDC_CLIENT_SECRET?.trim();
  if (issuer && clientId && clientSecret) {
    const providerId = process.env.FACHWERK_PORTAL_OIDC_PROVIDER_ID?.trim() || "keycloak";
    if (!list.some((p) => p.providerId === providerId)) {
      list.push({
        providerId,
        label: process.env.FACHWERK_PORTAL_OIDC_LABEL?.trim() || "Schul-Anmeldung (OIDC / Keycloak)",
        issuer: issuer.replace(/\/$/, ""),
        clientId,
        clientSecret,
      });
    }
  }

  return list;
}

function buildPortalAuth() {
  const providers = getConfiguredOidcProviders();
  const plugins: Parameters<typeof betterAuth>[0]["plugins"] = [nextCookies()];
  if (providers.length > 0) {
    plugins.push(
      genericOAuth({
        config: providers.map((p) => ({
          providerId: p.providerId,
          discoveryUrl: `${p.issuer}/.well-known/openid-configuration`,
          clientId: p.clientId,
          clientSecret: p.clientSecret,
          scopes: ["openid", "profile", "email"],
        })),
      }),
    );
  }
  return betterAuth({
    appName: "Fachwerk Lehrkräfte-Portal",
    baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3001",
    secret: resolvePortalSecret(),
    database: getPortalDb(),
    emailAndPassword: { enabled: false },
    // P1-5: Konto-Verknüpfung zwischen verschiedenen OIDC-Providern strikt deaktivieren!
    account: {
      accountLinking: {
        enabled: false,
      },
    },
    plugins,
  });
}

export const portalAuth = buildPortalAuth();

function signSessionId(sid: string): string {
  const mac = crypto.createHmac("sha256", resolvePortalSecret()).update(sid).digest("base64url");
  return `${sid}.${mac}`;
}

function verifySignedSessionId(cookieVal: string | undefined): string | null {
  if (!cookieVal) return null;
  const idx = cookieVal.lastIndexOf(".");
  if (idx <= 0) return null;
  const sid = cookieVal.slice(0, idx);
  const sig = cookieVal.slice(idx + 1);
  const expected = crypto.createHmac("sha256", resolvePortalSecret()).update(sid).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return sid;
}

export interface AktivePortalSession {
  modus: "oidc" | "demo";
  person_id: string | null;
  oidc_sub: string | null;
  provider_id: string | null;
  anzeigename: string;
}

export function createDemoSessionCookieValue(person: {
  person_id: string;
  kuerzel: string;
  name: string;
  vorname: string;
}): string {
  const db = getPortalDb();
  const sid = `PS_${crypto.randomBytes(24).toString("hex")}`;
  const jetzt = new Date();
  const ablauf = new Date(jetzt.getTime() + 8 * 60 * 60 * 1000);
  const label = `${person.kuerzel} – ${person.name}${person.vorname ? `, ${person.vorname}` : ""}`;
  withPortalTransaction(db, () => {
    db.prepare(
      `INSERT INTO portal_session (session_id, modus, person_id, oidc_sub, provider_id, anzeigename, erstellt_am, gueltig_bis)
       VALUES (?, 'demo', ?, NULL, 'demo', ?, ?, ?)`,
    ).run(sid, person.person_id, label, jetzt.toISOString(), ablauf.toISOString());
  });
  return signSessionId(sid);
}

export function destroyPortalSessionByCookie(cookieVal: string | undefined): void {
  const sid = verifySignedSessionId(cookieVal);
  if (!sid) return;
  const db = getPortalDb();
  withPortalTransaction(db, () => {
    db.prepare(`DELETE FROM portal_session WHERE session_id = ?`).run(sid);
  });
}

/**
 * Ermittelt die aktuelle Portal-Sitzung (OIDC via Better Auth ODER doppelt verriegelte Demo-Sitzung).
 * - P1-5: OIDC-Auflösung strikt über das Paar `(providerId, accountId)` ohne E-Mail-/ID-Rückfall!
 * - Demo-Sitzungen werden bei JEDEM Aufruf erneut gegen `istDemoLoginErlaubt(db)` geprüft!
 */
export async function getActivePortalSession(): Promise<AktivePortalSession | null> {
  const db = getPortalDb();

  // 1. Zuerst Better-Auth-OIDC-Sitzung prüfen
  try {
    const ba = await portalAuth.api.getSession({ headers: await headers() });
    if (ba?.user) {
      const accounts = db
        .prepare(`SELECT accountId, providerId FROM "account" WHERE userId = ? ORDER BY updatedAt DESC`)
        .all(ba.user.id) as Array<{ accountId: string; providerId: string }>;
      // P1-5: Nur eindeutiges OIDC-Konto zulassen, KEIN Rückfall auf E-Mail oder user.id!
      if (accounts.length === 1 && accounts[0]?.accountId && accounts[0]?.providerId) {
        const oidcSub = accounts[0].accountId;
        const providerId = accounts[0].providerId;
        const snap = db
          .prepare(`SELECT person_id FROM portal_person_snapshot WHERE oidc_provider = ? AND oidc_sub = ? LIMIT 1`)
          .get(providerId, oidcSub) as { person_id: string } | undefined;
        return {
          modus: "oidc",
          person_id: snap?.person_id ?? null,
          oidc_sub: oidcSub,
          provider_id: providerId,
          anzeigename: ba.user.name || oidcSub,
        };
      }
      return null;
    }
  } catch {
    // Keine Better-Auth-Session
  }

  // 2. Doppelt verriegelte Demo-Sitzung prüfen
  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(PORTAL_SESSION_COOKIE)?.value;
  const sid = verifySignedSessionId(rawCookie);
  if (!sid) return null;

  const row = db
    .prepare(
      `SELECT modus, person_id, oidc_sub, provider_id, anzeigename, gueltig_bis
       FROM portal_session WHERE session_id = ?`,
    )
    .get(sid) as
    | {
        modus: "oidc" | "demo";
        person_id: string | null;
        oidc_sub: string | null;
        provider_id: string | null;
        anzeigename: string;
        gueltig_bis: string;
      }
    | undefined;
  if (!row) return null;
  if (row.gueltig_bis < new Date().toISOString()) {
    db.prepare(`DELETE FROM portal_session WHERE session_id = ?`).run(sid);
    return null;
  }
  if (row.modus === "demo" && !istDemoLoginErlaubt(db)) {
    db.prepare(`DELETE FROM portal_session WHERE session_id = ?`).run(sid);
    return null;
  }

  return {
    modus: row.modus,
    person_id: row.person_id,
    oidc_sub: row.oidc_sub,
    provider_id: row.provider_id,
    anzeigename: row.anzeigename,
  };
}
