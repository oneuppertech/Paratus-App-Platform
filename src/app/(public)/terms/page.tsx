import type { Metadata } from "next";
import { Prose } from "@/components/site";
import { Alert, TextLink } from "@/components/ui";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Terms and conditions" };
export default async function Terms() {
  const c = await getSetting("company");
  return (
    <Prose title="Terms and conditions" intro="The terms for using the Paratus website and account." updated="Draft version 1.0">
      <Alert tone="warn" title="Draft for legal review">This wording needs approval by Paratus's lawyers before launch.</Alert>
      <h2>About us</h2><p>This service is provided by {c.legalName}. Registration number: {c.registrationNumber}. Address: {c.businessAddress}. Lending licence: {c.lendingLicence}.</p>
      <h2>Using the service</h2><p>You must be at least 18, apply for yourself and give accurate information. Tell us if your details change. Keep your password and verification codes private: we will never ask you for them.</p>
      <h2>Estimates and offers</h2><p>Calculator results are indicative. Only a loan offer in your account, which you accept, forms a loan agreement. Each loan is governed by its own signed agreement, whose price does not change after you sign.</p>
      <h2>Checks</h2><p>We verify your identity and, with your consent, use credit bureaus and your bank transactions to assess an application.</p>
      <h2>Repayment</h2><p>Repayment dates and amounts are in your agreement. You may repay early at any time. If you miss a payment we will contact you, consider reasonable arrangements and may report the missed payment to a credit bureau. No late payment charge applies under our current agreements.</p>
      <h2>Suspending an account</h2><p>We may pause an account where we need to complete checks or protect it from misuse.</p>
      <h2>Complaints</h2><p>See <TextLink href="/complaints-policy">how to make a complaint</TextLink>.</p>
      <h2>Governing law</h2><p>[Governing law and dispute resolution to be confirmed by Paratus legal]</p>
    </Prose>
  );
}
