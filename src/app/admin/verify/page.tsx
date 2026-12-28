import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Mfa } from "@/components/mfa";
import { AuthCard, DemoBanner } from "@/components/site";
import { TextLink } from "@/components/ui";
import { db } from "@/server/db";
import { currentUser, sandboxOn } from "@/server/page";

export const metadata: Metadata = { title: "Two-step verification", robots: { index: false } };
export default async function Verify() {
  const u = await currentUser();
  if (u?.kind !== "STAFF") redirect("/admin/login");
  if (u.mfaPassed) redirect("/admin");
  const { mfaEnabled } = await db.user.findUniqueOrThrow({ where: { id: u.id }, select: { mfaEnabled: true } });
  return <div className="min-h-dvh bg-mist"><DemoBanner /><main id="main"><AuthCard title="Two-step verification" intro={mfaEnabled ? "Enter the code from your authenticator app." : undefined} footer={sandboxOn() && mfaEnabled ? <>Testing? <TextLink href="/sandbox">See the current codes</TextLink></> : undefined}><Mfa enrolled={mfaEnabled} /></AuthCard></main></div>;
}
