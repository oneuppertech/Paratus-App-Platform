import type { Metadata } from "next";
import { Prose } from "@/components/site";
import { LinkButton } from "@/components/ui";
import { getPolicy } from "@/server/settings";

export const metadata: Metadata = { title: "How it works" };
export default async function HowItWorks() {
  const max = (await getPolicy()).config.maxDtiBps / 100;
  return (
    <Prose title="How it works" intro="From a first estimate to your final repayment.">
      <h2>1. Check what you can afford</h2><p>The calculator compares your loan repayments with your income. Our policy is that all your repayments together, including the new loan, stay within {max}% of your net monthly income. You do not need an account and we do not contact a credit bureau.</p>
      <h2>2. Verify your identity</h2><p>You enter your name, date of birth, phone number, BVN and NIN. We check that they agree with each other, then send a code to the number registered to your BVN. You confirm your email address to continue.</p>
      <h2>3. Tell us about your work and money</h2><p>You add your address, job, income, existing loans and a bank account in your own name. You can stop at any point and pick up later. We ask for a next of kin for emergencies only. They are not a guarantor and we do not contact them about your loan.</p>
      <h2>4. Apply and get a decision</h2><p>We confirm your income from your bank statement or payslip and, with your consent, get a credit report. Some applications are decided automatically and others go to an underwriter. If we decline or offer less, we give the main reasons.</p>
      <h2>5. Read your offer</h2><p>You see the interest, fees, payout, total to repay and every due date. You can accept, decline or ask for a review. Accepting creates a signed agreement you can download.</p>
      <h2>6. Repay your way</h2><p>Pay by card or bank transfer, make part payments, or settle early for less interest. If you expect trouble paying, tell us early.</p>
      <div className="flex flex-wrap gap-3 pt-6"><LinkButton href="/eligibility">Check your eligibility</LinkButton><LinkButton href="/register" variant="secondary">Apply for a Loan</LinkButton></div>
    </Prose>
  );
}
