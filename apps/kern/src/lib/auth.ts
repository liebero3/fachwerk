import crypto from "node:crypto";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { genericOAuth, twoFactor } from "better-auth/plugins";
import * as schema from "@fachwerk/schema";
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
