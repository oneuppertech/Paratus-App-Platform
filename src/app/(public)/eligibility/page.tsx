import type { Metadata } from "next";
import { Calculator } from "@/components/calculator/calculator";
import { TextLink } from "@/components/ui";
import { eligibilityConfiguration } from "@/server/services/eligibility";

export const metadata: Metadata = { title: "Check your eligibility" };
export default async function Eligibility() {
  return (
    <div className="bg-mist"><div className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
      <h1 className="display text-5xl">Check your eligibility</h1>
      <p className="mb-7 mt-3 text-lg">See what you could borrow within our affordability policy. This is not an application and does not touch your credit record.</p>
      <Calculator configuration={await eligibilityConfiguration()} />
      <p className="mt-6">Want to proceed without checking your eligibility? <TextLink href="/register">Skip Calculator &amp; Apply Now</TextLink></p>
    </div></div>
  );
}
