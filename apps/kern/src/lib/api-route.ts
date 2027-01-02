import { NextResponse } from "next/server";
import type { z } from "zod";
import type { FachwerkConnection } from "@fachwerk/schema";
import { getKernConnection } from "./db";
import { assertSameOrigin, fachErrorResponse, fehlerAntwort, readLimitedBody } from "./http";
import { requireSchulleitungApi } from "./session";

type Waechter = typeof requireSchulleitungApi;
type Sitzung = Extract<Awaited<ReturnType<Waechter>>, { ok: true }>["session"];
type Ergebnis = object | void;
type Handler<P> = (req: Request, context: { params: Promise<P> }) => Promise<Response>;
type Abgewiesen = { ok: false; response: NextResponse };

/** Schritte 1 und 2 der Sicherheitskette: Herkunft, dann Sitzung, Rolle und 2FA. Gilt für jede schreibende Route. */
export async function pruefeSchreibzugriff(req: Request, waechter: Waechter = requireSchulleitungApi) {
  const originErr = assertSameOrigin(req);
  if (originErr) return { ok: false as const, response: originErr };
  return waechter();
}

interface AnfrageOptionen<T> {
  /** Obergrenze des Request-Bodys (413 bei Überschreitung). */
  maxBytes: number;
  schema: z.ZodType<T, z.ZodTypeDef, unknown>;
  /** Meldung oder vollständiger Fehlerkörper, wenn das Schema nicht passt. */
  schemaFehler: string | ((err: z.ZodError) => { error: string; details?: unknown });
  jsonFehler?: string;
  /** `null`, Arrays und einfache Werte vor der Schemaprüfung mit eigener Meldung abweisen. */
  nurObjekt?: boolean;
  /** Prüfung der rohen Bytes vor dem Parsen; ein zurückgegebener Text wird zur 400-Antwort. */
  pruefeBytes?: (bytes: Uint8Array) => string | null;
  /** Rollenwächter; ohne Angabe nur die Schulleitung. */
  waechter?: Waechter;
}

export interface SchreibKontext<T, P = unknown> extends Anfrage<T> {
  conn: FachwerkConnection;
  params: P;
}

interface Anfrage<T> {
  data: T;
  session: Sitzung;
  /** Kennung für das Änderungsprotokoll. */
  benutzer: string;
}

/**
 * Sicherheitskette aller schreibenden Routen mit JSON-Body, in fester Reihenfolge:
 * Herkunft → Sitzung/Rolle/2FA → begrenzter Body → JSON → Schema.
 */
export async function leseSchreibanfrage<T>(
  req: Request,
  opt: AnfrageOptionen<T>,
): Promise<({ ok: true } & Anfrage<T>) | Abgewiesen> {
  const abweisen = (error: string): Abgewiesen => ({ ok: false, response: fehlerAntwort(error) });

  const zugriff = await pruefeSchreibzugriff(req, opt.waechter);
  if (!zugriff.ok) return zugriff;

  const bodyRes = await readLimitedBody(req, opt.maxBytes);
  if (!bodyRes.ok) return bodyRes;
  const byteFehler = opt.pruefeBytes?.(bodyRes.bytes);
  if (byteFehler) return abweisen(byteFehler);

  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bodyRes.bytes));
  } catch {
    return abweisen(opt.jsonFehler ?? "Ungültiger JSON-Body.");
  }
  if (opt.nurObjekt && !istJsonObjekt(raw)) return abweisen("JSON-Objekt erwartet.");

  const parsed = opt.schema.safeParse(raw);
  if (!parsed.success) {
    if (typeof opt.schemaFehler === "string") return abweisen(opt.schemaFehler);
    return { ok: false, response: NextResponse.json(opt.schemaFehler(parsed.error), { status: 400 }) };
  }
  const { session } = zugriff;
  return { ok: true, data: parsed.data, session, benutzer: session.user.email || session.user.name };
}

export function istJsonObjekt(wert: unknown): wert is Record<string, unknown> {
  return Boolean(wert) && typeof wert === "object" && !Array.isArray(wert);
}

/** Fehlerkörper mit der ersten Schemameldung bzw. mit den ersten fünf Einzelheiten. */
export const ersteMeldung = (ersatz: string) => (err: z.ZodError) => ({ error: err.issues[0]?.message || ersatz });
export const mitDetails = (error: string) => (err: z.ZodError) => ({ error, details: err.issues.slice(0, 5) });

/** Fachobjekte werden als `{ ok: true, ...ergebnis }` gesendet, fertige Antworten unverändert. */
function alsAntwort(ergebnis: Ergebnis, init?: ResponseInit): Response {
  return ergebnis instanceof Response ? ergebnis : NextResponse.json({ ok: true, ...ergebnis }, init);
}

/** Baut eine schreibende Route: Sicherheitskette, Aktion, einheitliche Fehlerantwort. */
export function schreibRoute<T, P = unknown>(
  opt: AnfrageOptionen<T> & { fehler: string; antwort?: ResponseInit },
  aktion: (k: SchreibKontext<T, P>) => Ergebnis | Promise<Ergebnis>,
): Handler<P> {
  return async (req, context) => {
    const anfrage = await leseSchreibanfrage(req, opt);
    if (!anfrage.ok) return anfrage.response;
    try {
      const params = await context.params;
      return alsAntwort(await aktion({ ...anfrage, conn: getKernConnection(), params }), opt.antwort);
    } catch (err) {
      return fachErrorResponse(err, opt.fehler);
    }
  };
}

/** Baut eine lesende Route hinter dem Rollenwächter; ohne `fehler` bleiben unerwartete Ausnahmen unbehandelt. */
export function leseRoute<P = unknown>(
  opt: { fehler?: string; antwort?: ResponseInit; waechter?: Waechter },
  aktion: (k: {
    conn: FachwerkConnection;
    query: URLSearchParams;
    session: Sitzung;
    params: P;
  }) => Ergebnis | Promise<Ergebnis>,
): Handler<P> {
  return async (req, context) => {
    const zugriff = await (opt.waechter ?? requireSchulleitungApi)();
    if (!zugriff.ok) return zugriff.response;
    try {
      const query = new URL(req.url).searchParams;
      const params = await context.params;
      return alsAntwort(
        await aktion({ conn: getKernConnection(), query, session: zugriff.session, params }),
        opt.antwort,
      );
    } catch (err) {
      if (!opt.fehler) throw err;
      return fachErrorResponse(err, opt.fehler);
    }
  };
}
