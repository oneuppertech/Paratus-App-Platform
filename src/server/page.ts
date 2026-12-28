import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import type { Customer } from "@/generated/prisma/client";
import type { Permission } from "@/domain/permissions";
import { COOKIES, clientIp } from "./api/router";
import { securityEvent } from "./audit";
import { db } from "./db";
import { env } from "./env";
import { resolveSession, type SessionUser } from "./services/auth";
import { resolveOnboarding } from "./services/onboarding";

/** Page guards. Layouts do not re-run on navigation, so every protected page calls one of these itself. */
export const currentUser = cache(async (): Promise<SessionUser | null> => resolveSession((await cookies()).get(COOKIES.session)?.value));

export const requireCustomer = cache(async (): Promise<{ user: SessionUser; customer: Customer }> => {
  const user = await currentUser();
  if (user?.kind !== "CUSTOMER" || !user.customerId) redirect("/login");
  const customer = await db.customer.findUniqueOrThrow({ where: { id: user.customerId } });
  if (customer.onboardingStage !== "COMPLETED") redirect("/onboarding");
  return { user, customer };
});
export const onboardingCustomer = cache(async (): Promise<Customer | null> => {
  const user = await currentUser();
  if (user?.kind === "CUSTOMER" && user.customerId) return db.customer.findUnique({ where: { id: user.customerId } });
  return resolveOnboarding((await cookies()).get(COOKIES.onboarding)?.value);
});
export async function requireAdmin(...anyOf: Permission[]): Promise<SessionUser> {
  const user = await currentUser();
  if (user?.kind !== "STAFF") redirect("/admin/login");
  if (!user.mfaPassed) redirect("/admin/verify");
  if (anyOf.length && !anyOf.some((p) => user.permissions.has(p))) {
    const h = await headers();
    await securityEvent("ACCESS_DENIED", { userId: user.id, ip: clientIp(h), subject: "page", detail: { need: anyOf } });
    redirect("/admin/no-access");
  }
  return user;
}
export const isDemo = () => env.APP_ENV !== "production";
export const sandboxOn = () => env.SANDBOX_TOOLS;
export type Search = Promise<Record<string, string | string[] | undefined>>;
export const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v) || undefined;
export const pageNo = (v: string | string[] | undefined): number => Math.min(10_000, Math.max(1, Math.trunc(Number(one(v))) || 1));
