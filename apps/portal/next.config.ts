import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  outputFileTracingExcludes: {
    "/**": [
      "apps/kern/**",
      "apps/extraktor/**",
      "packages/fach/**",
      "packages/svws/**",
      "musterschule/**",
      "../../musterschule/**",
      "**/*.sqlite",
      "**/*.sqlite-wal",
      "**/*.sqlite-shm",
    ],
  },
  serverExternalPackages: ["better-sqlite3"],
  transpilePackages: ["@fachwerk/portal-paket"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
            // Hinweis (P2-20): Next.js App Router benötigt für Hydration inline-Skripte, solange keine Middleware-Nonces gesetzt sind.
            // HSTS (Strict-Transport-Security) wird am vorgelagerten HTTPS-Reverse-Proxy (Caddy/Nginx) gesetzt.
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
};

export default nextConfig;
