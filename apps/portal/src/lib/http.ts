import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { PortalFehler } from "./portal-store";

export function assertSameOrigin(req: Request): NextResponse | null {
  const origin = req.headers.get("origin");
  if (!origin) return null;
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (!host) return null;
  try {
    const o = new URL(origin);
    if (o.host !== host) {
      return NextResponse.json({ error: "Cross-Origin-Anfrage abgelehnt." }, { status: 403 });
    }
  } catch {
    return NextResponse.json({ error: "Ungültiger Origin-Header." }, { status: 403 });
  }
  return null;
}

export async function readLimitedBody(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; response: NextResponse }> {
  const cl = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(cl) && cl > maxBytes) {
    return {
      ok: false,
      response: NextResponse.json({ error: `Anfrage überschreitet das Limit von ${maxBytes} Bytes.` }, { status: 413 }),
    };
  }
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
      return {
        ok: false,
        response: NextResponse.json({ error: `Anfrage überschreitet das Limit von ${maxBytes} Bytes.` }, { status: 413 }),
      };
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return { ok: true, bytes: out };
}

/** Prüft das konfigurierte Transport-Secret für /api/sync/* und /api/admin/* (constant-time). */
export function assertSyncAuth(req: Request): NextResponse | null {
  const expected = process.env.FACHWERK_PORTAL_SYNC_TOKEN?.trim() ?? "";
  if (!expected) {
    if (process.env.NODE_ENV === "production") {
      return NextResponse.json(
        { error: "FACHWERK_PORTAL_SYNC_TOKEN ist nicht gesetzt; Sync-/Admin-Endpunkte sind gesperrt." },
        { status: 503 },
      );
    }
    return null;
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return NextResponse.json({ error: "Sync-Authentisierung erforderlich." }, { status: 401 });
  }
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return NextResponse.json({ error: "Ungültiges Sync-Token." }, { status: 401 });
  }
  return null;
}

export function portalErrorResponse(err: unknown, fallback: string): NextResponse {
  if (err instanceof PortalFehler) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  const msg = err instanceof Error ? err.message : fallback;
  return NextResponse.json({ error: msg || fallback }, { status: 500 });
}
