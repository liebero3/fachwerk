import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PREFIXES = ["/login", "/api/auth", "/api/health", "/_next", "/favicon.ico"];

/**
 * Grobfilter für fehlende Sitzungs-Cookies (inkl. RSC-Navigationsanfragen).
 * Ersetzt NICHT die vollständige serverseitige Sitzungs-, Rollen- und 2FA-Prüfung
 * in jeder einzelnen Seite und API-Route (`requireSchulleitung`).
 */
export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return NextResponse.next();
  }

  const hasCookie =
    req.cookies.has("better-auth.session_token") ||
    req.cookies.has("__Secure-better-auth.session_token");

  if (!hasCookie) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
    }
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  // /api/import/* prüft Origin, Sitzung, Rolle, 2FA und gestreamtes 20-MiB-Limit direkt in der Route
  // (vermeidet das 10-MB-Middleware-Body-Limit von Next.js 15).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/import/).*)"],
};
