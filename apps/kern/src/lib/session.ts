import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { user } from "@fachwerk/schema";
import { auth } from "./auth";
import { getKernConnection } from "./db";

export function hasAnyUser(): boolean {
  const { db } = getKernConnection();
  return db.select({ id: user.id }).from(user).limit(1).all().length > 0;
}

export async function getSession() {
  const hdrs = await headers();
  return auth.api.getSession({ headers: hdrs });
}

export async function requireSession() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}
