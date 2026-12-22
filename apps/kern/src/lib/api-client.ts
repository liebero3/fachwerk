export type ApiErgebnis<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: string; code?: string; data: Partial<T> };

export const KEINE_VERBINDUNG = "Keine Verbindung zum Fachwerk-Server. Bitte die Verbindung prüfen und erneut versuchen.";

/** Sendet JSON an eine Kern-API (bei `GET` ohne Inhalt); Fachfehler und Netzwerkfehler kommen einheitlich als `{ ok: false, error }` zurück. */
export async function sendeJson<T = Record<string, unknown>>(
  url: string,
  body: unknown,
  opts: { method?: "GET" | "POST" | "PATCH" | "DELETE"; fallback?: string; signal?: AbortSignal } = {},
): Promise<ApiErgebnis<T>> {
  try {
    const res = await fetch(url, {
      ...(opts.method === "GET"
        ? {}
        : {
            method: opts.method ?? "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
      signal: opts.signal,
    });
    const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; error?: string; code?: string };
    if (res.ok && data.ok !== false) return { ok: true, status: res.status, data };
    return {
      ok: false,
      status: res.status,
      error: data.error || opts.fallback || "Aktion fehlgeschlagen.",
      code: data.code,
      data,
    };
  } catch {
    return { ok: false, status: 0, error: KEINE_VERBINDUNG, data: {} };
  }
}
