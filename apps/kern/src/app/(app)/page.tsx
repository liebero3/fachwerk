import { redirect } from "next/navigation";
import { planstand } from "@fachwerk/schema";
import { getKernConnection } from "@/lib/db";
import { requireSchulleitung } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function AppHomePage() {
  await requireSchulleitung();
  const { db } = getKernConnection();
  const first = db.select({ plan_id: planstand.plan_id }).from(planstand).limit(1).all()[0];
  if (!first) {
    redirect("/import");
  }
  redirect("/kollegium");
}
