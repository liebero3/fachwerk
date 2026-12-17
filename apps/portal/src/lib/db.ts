import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const PORTAL_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS "portal_config" (
  "id" INTEGER PRIMARY KEY NOT NULL,
  "portal_sign_jwk_json" TEXT NOT NULL,
  "portal_enc_jwk_json" TEXT NOT NULL,
  "kern_sign_pub_jwk_json" TEXT,
  "kern_enc_pub_jwk_json" TEXT,
  "schulnummer" TEXT NOT NULL DEFAULT '',
  "schulname" TEXT NOT NULL DEFAULT 'Fachwerk Lehrkräfte-Portal',
  "uebungsdaten_aktiv" INTEGER NOT NULL DEFAULT 0,
  "selbstauskunft_aktiv" INTEGER NOT NULL DEFAULT 0,
  "stand" TEXT,
  "planstand_json" TEXT,
  "kataloge_json" TEXT,
  "letzte_hin_nr" INTEGER NOT NULL DEFAULT 0,
  "letzte_rueck_nr" INTEGER NOT NULL DEFAULT 0,
  "quittierte_ruecklauf_nr" INTEGER NOT NULL DEFAULT 0,
  "aktualisiert_am" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "portal_person_snapshot" (
  "person_id" TEXT PRIMARY KEY NOT NULL,
  "kuerzel" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "vorname" TEXT NOT NULL DEFAULT '',
  "oidc_sub" TEXT,
  "kopplungscode_hashes_json" TEXT NOT NULL DEFAULT '[]',
  "snapshot_json" TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS "ix_portal_person_oidc_sub"
  ON "portal_person_snapshot" ("oidc_sub");

CREATE TABLE IF NOT EXISTS "portal_pending_mutation" (
  "mutation_id" TEXT PRIMARY KEY NOT NULL,
  "person_id" TEXT NOT NULL,
  "typ" TEXT NOT NULL,
  "payload_json" TEXT NOT NULL,
  "erstellt_am" TEXT NOT NULL,
  "gesendet_in_nr" INTEGER,
  "quittiert" INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS "ix_portal_pending_person"
  ON "portal_pending_mutation" ("person_id", "quittiert");

CREATE TABLE IF NOT EXISTS "portal_session" (
  "session_id" TEXT PRIMARY KEY NOT NULL,
  "modus" TEXT NOT NULL,
  "person_id" TEXT,
  "oidc_sub" TEXT,
  "provider_id" TEXT,
  "anzeigename" TEXT NOT NULL,
  "erstellt_am" TEXT NOT NULL,
  "gueltig_bis" TEXT NOT NULL
);

-- Minimale Better-Auth-Tabellen für optionale OIDC-Anmeldung (Keycloak / Logineo / IServ / Entra ID)
CREATE TABLE IF NOT EXISTS "user" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER NOT NULL DEFAULT 0,
  "image" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "session" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL,
  "ipAddress" TEXT,
  "userAgent" TEXT,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS "account" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "accountId" TEXT NOT NULL,
  "providerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "accessToken" TEXT,
  "refreshToken" TEXT,
  "idToken" TEXT,
  "accessTokenExpiresAt" TEXT,
  "refreshTokenExpiresAt" TEXT,
  "scope" TEXT,
  "password" TEXT,
  "createdAt" TEXT NOT NULL,
  "updatedAt" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "verification" (
  "id" TEXT PRIMARY KEY NOT NULL,
  "identifier" TEXT NOT NULL,
  "value" TEXT NOT NULL,
  "expiresAt" TEXT NOT NULL,
  "createdAt" TEXT,
  "updatedAt" TEXT
);
`;

declare global {
  var __fachwerkPortalDb: Database.Database | undefined;
}

export function openPortalDb(dbPath: string): Database.Database {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new Database(dbPath);
  if (dbPath !== ":memory:") {
    try {
      fs.chmodSync(dbPath, 0o600);
    } catch {
      // Tolerieren auf Dateisystemen ohne POSIX-Chmod
    }
  }
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  sqlite.pragma("synchronous = FULL");
  sqlite.exec(PORTAL_SCHEMA_SQL);
  return sqlite;
}

export function getPortalDb(): Database.Database {
  if (!globalThis.__fachwerkPortalDb) {
    const dbPath =
      process.env.FACHWERK_PORTAL_DB_PATH ||
      path.resolve(process.cwd(), "data/portal.sqlite");
    globalThis.__fachwerkPortalDb = openPortalDb(dbPath);
  }
  return globalThis.__fachwerkPortalDb;
}

export function withPortalTransaction<T>(db: Database.Database, fn: () => T): T {
  const tx = db.transaction(fn);
  return tx.immediate();
}
