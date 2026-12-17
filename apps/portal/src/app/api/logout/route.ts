import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { destroyPortalSessionByCookie, PORTAL_SESSION_COOKIE } from "@/lib/auth";
import { assertSameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const originErr = assertSameOrigin(req);
  if (originErr) return originErr;

  const cookieStore = await cookies();
  destroyPortalSessionByCookie(cookieStore.get(PORTAL_SESSION_COOKIE)?.value);

  const res = NextResponse.json({ ok: true });
  res.cookies.set(PORTAL_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return res;
}
