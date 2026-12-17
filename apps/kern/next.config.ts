import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  outputFileTracingIncludes: {
    "/api/uv/**": [
      "../../node_modules/generator-function/**",
      "../../node_modules/async-function/**",
    ],
  },
  outputFileTracingExcludes: {
    "/**": [
      "apps/kern/data/**",
      "apps/kern/backups/**",
      "musterschule/**",
      "../../musterschule/**",
      "**/*.sqlite",
      "**/*.sqlite-wal",
      "**/*.sqlite-shm",
    ],
  },
  serverExternalPackages: ["better-sqlite3", "exceljs"],
  transpilePackages: ["@fachwerk/schema", "@fachwerk/fach", "@fachwerk/portal-paket"],
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Content-Security-Policy",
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
