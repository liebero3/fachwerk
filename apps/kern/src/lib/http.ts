import { NextResponse } from "next/server";
import { Fachfehler } from "@fachwerk/fach";

/** Antwort `{ error, ...weitere }` mit Statuscode. */
export function fehlerAntwort(error: string, status = 400, weitere: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ error, ...weitere }, { status });
}

/** Wandelt Fachfehler sauber in HTTP-Antworten um und verbirgt rohe DB-/Systemfehler (P2-5). */
export function fachErrorResponse(err: unknown, fallbackMessage: string): NextResponse {
  if (err instanceof Fachfehler) {
    return fehlerAntwort(err.message, err.status, {
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
  }
  console.error("[fachwerk-api]", err);
  return fehlerAntwort(fallbackMessage, 500);
}

export const MAX_IMPORT_BODY_BYTES = 20 * 1024 * 1024; // 20 MiB

/** Prüft Origin/Referer gegen BETTER_AUTH_URL (Schutz vor Cross-Origin- und Same-Site-CSRF). */
export function assertSameOrigin(req: Request): NextResponse | null {
  const expectedBase = process.env.BETTER_AUTH_URL || "http://localhost:3000";
  let expectedOrigin: string;
  try {
    expectedOrigin = new URL(expectedBase).origin;
  } catch {
    return fehlerAntwort("Ungültige Server-Konfiguration (BETTER_AUTH_URL).", 500);
  }

  const origin = req.headers.get("origin");
  if (origin) {
    if (origin !== expectedOrigin) {
      return fehlerAntwort("Unzulässige Herkunft (Origin-Prüfung fehlgeschlagen).", 403);
    }
    return null;
  }

  const referer = req.headers.get("referer");
  if (referer) {
    try {
      if (new URL(referer).origin !== expectedOrigin) {
        return fehlerAntwort("Unzulässiger Referer.", 403);
      }
      return null;
    } catch {
      return fehlerAntwort("Ungültiger Referer.", 403);
    }
  }

  // Bei Fetch/XHR-POST ohne Origin-Header nur erlauben, wenn explizit kein Browser-Cross-Site (Sec-Fetch-Site)
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return fehlerAntwort("Cross-Site-Anfrage abgewiesen.", 403);
  }
  return null;
}

/** Liest einen Datenstrom bis zur Obergrenze; bei Überschreitung wird abgebrochen und `null` geliefert. */
export async function leseStrom(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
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
  return out;
}

function formatiereLimit(maxBytes: number): string {
  if (maxBytes >= 1024 * 1024) {
    const mib = maxBytes / (1024 * 1024);
    return Number.isInteger(mib) ? `${mib} MiB` : `${mib.toFixed(1).replace(".", ",")} MiB`;
  }
  if (maxBytes >= 1024) {
    return `${Math.round(maxBytes / 1024)} KiB`;
  }
  return `${maxBytes} B`;
}

/** Liest einen Request-Body gestreamt mit harter Obergrenze gegen DoS/OOM. */
export async function readLimitedBody(
  req: Request,
  maxBytes = MAX_IMPORT_BODY_BYTES,
): Promise<{ ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; response: NextResponse }> {
  const laenge = Number.parseInt(req.headers.get("content-length") ?? "", 10);
  const zuGross = Number.isFinite(laenge) && laenge > maxBytes;
  const bytes = zuGross ? null : req.body ? await leseStrom(req.body, maxBytes) : new Uint8Array(0);
  if (bytes) return { ok: true, bytes };
  return { ok: false, response: fehlerAntwort(`Anfrage überschreitet das Limit von ${formatiereLimit(maxBytes)}.`, 413) };
}
