import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { Fachfehler } from "@fachwerk/fach";

/** Wandelt Fachfehler sauber in HTTP-Antworten um und verbirgt rohe DB-/Systemfehler (P2-5). */
export function fachErrorResponse(err: unknown, fallbackMessage: string): NextResponse {
  if (err instanceof Fachfehler) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
      { status: err.status },
    );
  }
  console.error("[fachwerk-api]", err);
  return NextResponse.json({ error: fallbackMessage }, { status: 500 });
}

export const MAX_IMPORT_BODY_BYTES = 20 * 1024 * 1024; // 20 MiB

/** Prüft Origin/Referer gegen BETTER_AUTH_URL (Schutz vor Cross-Origin- und Same-Site-CSRF). */
export function assertSameOrigin(req: Request): NextResponse | null {
  const expectedBase = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(expectedBase).origin;
  } catch {
    return NextResponse.json({ error: "Ungültige Server-Konfiguration (BETTER_AUTH_URL)." }, { status: 500 });
  }

  const origin = req.headers.get("origin");
  if (origin) {
    if (origin !== expectedOrigin) {
      return NextResponse.json({ error: "Unzulässige Herkunft (Origin-Prüfung fehlgeschlagen)." }, { status: 403 });
    }
    return null;
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      if (new URL(referer).origin !== expectedOrigin) {
        return NextResponse.json({ error: "Unzulässiger Referer." }, { status: 403 });
      }
      return null;
    } catch {
      return NextResponse.json({ error: "Ungültiger Referer." }, { status: 403 });
    }
  }

  // Bei Fetch/XHR-POST ohne Origin-Header nur erlauben, wenn explizit kein Browser-Cross-Site (Sec-Fetch-Site)
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return NextResponse.json({ error: "Cross-Site-Anfrage abgewiesen." }, { status: 403 });
  }
  return null;
}

/** Liest einen Request-Body gestreamt mit harter Obergrenze gegen DoS/OOM. */
export async function readLimitedBody(
  req: Request,
  maxBytes = MAX_IMPORT_BODY_BYTES,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; response: NextResponse }> {
  const cl = req.headers.get("content-length");
  if (cl) {
    const len = Number.parseInt(cl, 10);
    if (Number.isFinite(len) && len > maxBytes) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: `Anfrage überschreitet das Limit von ${Math.round(maxBytes / (1024 * 1024))} MiB.` },
          { status: 413 },
        ),
      };
    }
  }

  if (!req.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }

  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return {
          ok: false,
          response: NextResponse.json(
            { error: `Anfrage überschreitet das Limit von ${Math.round(maxBytes / (1024 * 1024))} MiB.` },
            { status: 413 },
          ),
        };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return { ok: true, bytes: out };
}

/** Prüft die SHA-256-Prüfsumme eines rohen Importpaket-JSON-Objekts serverseitig nach. */
export function verifyImportPaketSha256(rawObj: Record<string, unknown>): boolean {
  const expected = rawObj.paket_sha256;
  if (typeof expected !== "string" || !/^[0-9a-f]{64}$/.test(expected)) {
    return false;
  }
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    if (k !== "paket_sha256") {
      rest[k] = v;
    }
  }
  const computed = crypto.createHash("sha256").update(JSON.stringify(rest), "utf-8").digest("hex");
  return computed === expected;
}
