import { redirect } from "next/navigation";
import { planstand } from "@fachwerk/schema";
import { getKernConnection } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function AppHomePage() {
  const { db } = getKernConnection();
  const first = db.select({ plan_id: planstand.plan_id }).from(planstand).limit(1).all()[0];
  if (!first) {
    redirect("/import");
  }
  redirect("/kollegium");
}
