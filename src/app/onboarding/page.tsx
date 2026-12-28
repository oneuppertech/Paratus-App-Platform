import { redirect } from "next/navigation";
import { slugOf } from "@/lib/steps";
import { onboardingCustomer } from "@/server/page";

/** Sends a returning applicant to exactly where they stopped. */
export default async function Onboarding() {
  const c = await onboardingCustomer();
  redirect(!c ? "/onboarding/personal-information" : c.onboardingStage === "COMPLETED" ? "/dashboard" : `/onboarding/${slugOf(c.onboardingStage)}`);
}
