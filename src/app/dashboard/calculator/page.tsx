import type { Metadata } from "next";
import { CostCalculator } from "@/components/calculator/cost";
import { PageHeader } from "@/components/ui";
import { requireCustomer } from "@/server/page";
import { eligibilityConfiguration } from "@/server/services/eligibility";

export const metadata: Metadata = { title: "Loan calculator" };
export default async function CalculatorPage() {
  await requireCustomer();
  return <><PageHeader title="Loan calculator">See what an amount and duration would cost.</PageHeader><CostCalculator products={(await eligibilityConfiguration()).products} applyHref="/dashboard/apply" /></>;
}
