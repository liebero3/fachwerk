import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { genericOAuth, twoFactor } from "better-auth/plugins";
import * as schema from "@fachwerk/schema";
import { getKernConnection } from "./db";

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
  secret: process.env.BETTER_AUTH_SECRET || "fachwerk-dev-secret-bitte-im-betrieb-ersetzen-0123456789",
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
      },
    },
  },
  plugins: buildPlugins(),
});
