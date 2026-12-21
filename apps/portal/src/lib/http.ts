import crypto from "node:crypto";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { PortalFehler } from "./portal-store";

// In-Memory-Sliding-Window-Ratenbegrenzung gegen Brute-Force auf /api/koppeln und /api/sync/* (P1-4, P1-6)
const rateBuckets = new Map<string, number[]>();

export function pruefeRateLimit(key: string, maxVersuche: number, fensterMs: number): NextResponse | null {
  const jetzt = Date.now();
  const cutoff = jetzt - fensterMs;
  const arr = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  if (arr.length >= maxVersuche) {
    return NextResponse.json(
      { error: "Zu viele Fehlversuche. Bitte später erneut versuchen.", code: "RATE_LIMIT" },
      { status: 429 },
    );
  }
  return null;
}

export function verbucheFehlversuch(key: string, fensterMs: number): void {
  const jetzt = Date.now();
  const cutoff = jetzt - fensterMs;
  const arr = (rateBuckets.get(key) ?? []).filter((ts) => ts > cutoff);
  arr.push(jetzt);
  rateBuckets.set(key, arr);
}

/**
 * N-3: Übernimmt eine Client-IP NUR, wenn ausdrücklich ein vertrauenswürdiger Reverse-Proxy
 * (`FACHWERK_TRUST_PROXY=1`) konfiguriert ist – und liest dann den vom Proxy rechts angehängten Hop.
 * Ohne vertrauenswürdigen Proxy liefert die Funktion `null` (keine fälschbare XFF- oder gemeinsame "lokal"-Sperre).
 */
export function clientKeyAusRequest(req: Request, praefix: string): string | null {
  const trustProxy = (process.env.FACHWERK_TRUST_PROXY ?? "").trim().toLowerCase();
  if (trustProxy !== "1" && trustProxy !== "true") {
    return null;
  }
  const rawXff = req.headers.get("x-forwarded-for");
  if (!rawXff) return null;
  const parts = rawXff
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const clientIp = parts[parts.length - 1];
  return clientIp ? `${praefix}:${clientIp}` : null;
}

/** P2-19: Prüft Same-Origin (Origin gegen konfigurierten Host + Sec-Fetch-Site). */
export function assertSameOrigin(req: Request): NextResponse | null {
  const secFetchSite = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (secFetchSite === "cross-site") {
    return NextResponse.json({ error: "Cross-Site-Anfrage abgelehnt." }, { status: 403 });
  }
  const origin = req.headers.get("origin");
  if (!origin) return null;

  const allowedHosts = new Set<string>();
  const rawBase = process.env.BETTER_AUTH_URL?.trim();
  if (rawBase) {
    try {
      allowedHosts.add(new URL(rawBase).host);
    } catch {
      // ignorieren
    }
  }
  const reqHost = req.headers.get("host");
  if (reqHost) allowedHosts.add(reqHost);

  try {
    const o = new URL(origin);
    if (!allowedHosts.has(o.host)) {
      return NextResponse.json({ error: "Cross-Origin-Anfrage abgelehnt." }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: "Ungültiger Origin-Header." }, { status: 403 });
  }
  return null;
}

async function readLimitedBody(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; response: NextResponse }> {
  const zuGross = () => ({
    ok: false as const,
    response: NextResponse.json({ error: `Anfrage überschreitet das Limit von ${maxBytes} Bytes.` }, { status: 413 }),
  });
  const cl = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(cl) && cl > maxBytes) return zuGross();
  const reader = req.body?.getReader();
  if (!reader) {
    return { ok: true, bytes: new Uint8Array() };
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return zuGross();
    }
    chunks.push(value);
  }
  return { ok: true, bytes: Buffer.concat(chunks) };
}

/**
 * Gemeinsame Kette aller POST-Routen mit Body: Limit → JSON → Zod. Origin-, Token-, Sitzungs- und Ratenprüfung
 * laufen davor in der Route. `beiSchemafehler` zählt z. B. Fehlversuche mit.
 */
export async function leseJson<S extends z.ZodTypeAny>(
  req: Request,
  maxBytes: number,
  schema: S,
  schemafehler: string,
  beiSchemafehler?: () => void,
): Promise<{ ok: true; data: z.output<S> } | { ok: false; response: NextResponse }> {
  const body = await readLimitedBody(req, maxBytes);
  if (!body.ok) return body;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(body.bytes));
  } catch {
    return { ok: false, response: NextResponse.json({ error: "Ungültiger JSON-Body." }, { status: 400 }) };
  }
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, data: parsed.data };
  beiSchemafehler?.();
  return { ok: false, response: NextResponse.json({ error: schemafehler }, { status: 400 }) };
}

/**
 * P1-6 & N-3: Prüft das Transport-Secret für /api/sync/* und /api/admin/* (constant-time,
 * Mindestlänge >= 32 Zeichen in Produktion).
 * Wichtig (N-3): Das Token wird ZUERST konstantzeitig geprüft – ein gültiges Token wird niemals
 * durch unauthentisierte Fehlversuche Dritter ausgesperrt (kein DoS via 429).
 */
export function assertSyncAuth(req: Request): NextResponse | null {
  const expected = process.env.FACHWERK_PORTAL_SYNC_TOKEN?.trim() ?? "";
  if (expected.length < 32) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "FACHWERK_PORTAL_SYNC_TOKEN fehlt oder ist kürzer als 32 Zeichen; Sync-/Admin-Endpunkte sind gesperrt." },
        { status: 503 },
      );
    }
    if (!expected) return null;
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    console.warn("[fachwerk-portal] Sync-/Admin-Anfrage ohne Bearer-Token abgelehnt.");
    return NextResponse.json({ error: "Sync-Authentisierung erforderlich." }, { status: 401 });
  }
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    console.warn("[fachwerk-portal] Sync-/Admin-Anfrage mit ungültigem Bearer-Token abgelehnt.");
    return NextResponse.json({ error: "Ungültiges Sync-Token." }, { status: 401 });
  }
  return null;
}

/** P2-17: Gibt bei unerwarteten Fehlern niemals interne Details (z. B. SQLite-Meldungen) nach außen. */
export function portalErrorResponse(err: unknown, fallback: string): NextResponse {
  if (err instanceof PortalFehler) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  console.error("[fachwerk-portal] Unerwarteter Fehler:", err);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
