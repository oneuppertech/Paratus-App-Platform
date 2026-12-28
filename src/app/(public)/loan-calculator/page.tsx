import type { Metadata } from "next";
import { CostCalculator } from "@/components/calculator/cost";
import { TextLink } from "@/components/ui";
import { eligibilityConfiguration } from "@/server/services/eligibility";

export const metadata: Metadata = { title: "Loan calculator" };
export default async function LoanCalculator() {
  const { products } = await eligibilityConfiguration();
  return (
    <div className="bg-mist"><div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="display text-5xl">What would a loan cost?</h1>
      <p className="mb-7 mt-3 max-w-2xl text-lg">Compare products, amounts and durations. To see what fits your salary, <TextLink href="/eligibility">check your eligibility</TextLink>.</p>
      <CostCalculator products={products} applyHref="/register" />
    </div></div>
  );
}
