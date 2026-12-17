import crypto from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { hashPassword } from "better-auth/crypto";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { genericOAuth, twoFactor } from "better-auth/plugins";
import * as schema from "@fachwerk/schema";
import { Fachfehler } from "@fachwerk/fach";
import { getKernConnection } from "./db";

declare global {
  var __fachwerkEphemeralSecret: string | undefined;
}

function resolveAuthSecret(): string {
  const configured = process.env.BETTER_AUTH_SECRET?.trim() ?? "";
  if (configured.length >= 32) {
    return configured;
  }
  // Während `next build` darf der Build ohne Laufzeit-Secret durchlaufen;
  // zur Laufzeit in Produktion erzwingen wir zwingend >= 32 Zeichen!
  const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
  if (process.env.NODE_ENV === "production" && !isBuildPhase) {
    throw new Error(
      "BETTER_AUTH_SECRET fehlt oder ist kürzer als 32 Zeichen. Authentisierung in Produktion aus Sicherheitsgründen verweigert.",
    );
  }
  if (!globalThis.__fachwerkEphemeralSecret) {
    globalThis.__fachwerkEphemeralSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalThis.__fachwerkEphemeralSecret;
}

function buildPlugins() {
  const plugins: Parameters<typeof betterAuth>[0]["plugins"] = [
    twoFactor({
      issuer: "Fachwerk",
    }),
    nextCookies(),
  ];

  const oidcIssuer = process.env.FACHWERK_OIDC_ISSUER;
  const oidcClientId = process.env.FACHWERK_OIDC_CLIENT_ID;
  const oidcClientSecret = process.env.FACHWERK_OIDC_CLIENT_SECRET;
  if (oidcIssuer && oidcClientId && oidcClientSecret) {
    plugins.push(
      genericOAuth({
        config: [
          {
            providerId: process.env.FACHWERK_OIDC_PROVIDER_ID || "schule-oidc",
            discoveryUrl: `${oidcIssuer.replace(/\/$/, "")}/.well-known/openid-configuration`,
            clientId: oidcClientId,
            clientSecret: oidcClientSecret,
            scopes: ["openid", "profile", "email"],
          },
        ],
      }),
    );
  }
  return plugins;
}

export const auth = betterAuth({
  appName: "Fachwerk",
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
  secret: resolveAuthSecret(),
  database: drizzleAdapter(getKernConnection().db, {
    provider: "sqlite",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
      twoFactor: schema.twoFactor,
    },
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 10,
  },
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "schulleitung",
        input: false,
      },
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (newUser) => {
          const { sqlite } = getKernConnection();
          const row = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM "user"`).get() as { cnt: number };
          if (row.cnt > 0) {
            throw new APIError("FORBIDDEN", {
              message: "Die Selbstregistrierung ist nach Anlage des Erstkontos gesperrt.",
            });
          }
          // Rolle immer serverseitig erzwingen (nie aus Benutzereingabe)
          return {
            data: {
              ...newUser,
              role: "schulleitung",
            },
          };
        },
      },
    },
  },
  plugins: buildPlugins(),
});

export interface BenutzerKontoEintrag {
  id: string;
  name: string;
  email: string;
  role: string;
  twoFactorEnabled: boolean;
  createdAt: string;
}

/** Liefert alle lokalen Benutzerkonten ohne Geheimnisse (nur für Schulleitung). */
export function listBenutzerKonten(): BenutzerKontoEintrag[] {
  const { db } = getKernConnection();
  return db
    .select({
      id: schema.user.id,
      name: schema.user.name,
      email: schema.user.email,
      role: schema.user.role,
      twoFactorEnabled: schema.user.twoFactorEnabled,
      createdAt: schema.user.createdAt,
    })
    .from(schema.user)
    .all()
    .map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      twoFactorEnabled: Boolean(u.twoFactorEnabled),
      createdAt: u.createdAt instanceof Date ? u.createdAt.toISOString() : String(u.createdAt),
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Legt ein lokales Benutzerkonto (Sekretariat oder weitere Schulleitung) ausschließlich
 * über die authentisierte Schulleitungs-API an (P1-13).
 * Die öffentliche Selbstregistrierung über Better Auth bleibt dadurch dauerhaft gesperrt,
 * und die aktive Schulleitungs-Session wird nicht überschrieben.
 */
export async function createAccountAsSchulleitung(params: {
  name: string;
  email: string;
  password: string;
  role: "schulleitung" | "sekretariat";
  benutzer_kennung: string;
}): Promise<BenutzerKontoEintrag> {
  const name = params.name.trim();
  const email = params.email.trim().toLowerCase();
  if (!name || name.length > 120) {
    throw new Fachfehler("Name muss zwischen 1 und 120 Zeichen lang sein.", 400);
  }
  if (!email || email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Fachfehler("Bitte eine gültige E-Mail-Adresse angeben.", 400);
  }
  if (params.password.length < 10 || params.password.length > 128) {
    throw new Fachfehler("Das Startpasswort muss zwischen 10 und 128 Zeichen lang sein.", 400);
  }

  const passwordHash = await hashPassword(params.password);
  const conn = getKernConnection();
  const now = new Date();
  const jetztIso = now.toISOString();
  const userId = crypto.randomUUID();
  const accountId = crypto.randomUUID();

  schema.withImmediateTransaction(conn.sqlite, () => {
    const existing = conn.sqlite
      .prepare(`SELECT id FROM "user" WHERE LOWER(email) = ?`)
      .get(email) as { id: string } | undefined;
    if (existing) {
      throw new Fachfehler(`Ein Benutzerkonto mit der E-Mail „${email}“ existiert bereits.`, 409, "KONTO_BEREITS_VORHANDEN");
    }

    conn.db
      .insert(schema.user)
      .values({
        id: userId,
        name,
        email,
        emailVerified: true,
        role: params.role,
        twoFactorEnabled: false,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(schema.account)
      .values({
        id: accountId,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    conn.db
      .insert(schema.aenderungsprotokoll)
      .values({
        log_id: schema.newId("LOG"),
        zeitpunkt: jetztIso,
        benutzer_kennung: params.benutzer_kennung,
        tabelle: "user",
        datensatz_id: userId,
        aktion: "benutzerkonto_erstellt",
        alt_wert_json: null,
        neu_wert_json: JSON.stringify({ email, role: params.role }),
      })
      .run();
  });

  return {
    id: userId,
    name,
    email,
    role: params.role,
    twoFactorEnabled: false,
    createdAt: jetztIso,
  };
}
