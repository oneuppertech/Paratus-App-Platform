import type { Metadata } from "next";
import { Prose } from "@/components/site";
import { Alert, TextLink } from "@/components/ui";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Privacy notice" };
export default async function Privacy() {
  const c = await getSetting("company");
  return (
    <Prose title="Privacy notice" intro={`How ${c.legalName} uses your personal information.`} updated="Draft version 1.0">
      <Alert tone="warn" title="Draft for legal review">This wording needs approval by Paratus's legal and data protection advisers before launch.</Alert>
      <h2>What we collect</h2><ul><li>Identity details: your name, date of birth, phone number, email address, BVN and NIN.</li><li>Your address, employment, income, expenses and existing loans.</li><li>Bank account details, and up to six months of transactions if you agree to share them.</li><li>Credit reports, if you agree when you complete your application.</li><li>Your device, IP address and sign-in history, to protect your account.</li></ul>
      <h2>What we never ask for</h2><p>We do not ask for access to your contacts, call logs, photos, private messages or social media accounts.</p>
      <h2>Why we use it</h2><ul><li>To confirm who you are and prevent fraud.</li><li>To decide whether a loan is affordable for you.</li><li>To provide your loan, take repayments and keep records the law requires.</li><li>To answer your questions and complaints.</li></ul>
      <h2>Who we share it with</h2><p>Identity verification services, credit bureaus, banks and payment providers that help us deliver your loan, and authorities where the law requires it. We do not sell your information. We do not discuss your loan with your next of kin, relatives, colleagues or friends.</p>
      <h2>How we protect it</h2><p>Your BVN, NIN and bank account number are encrypted when stored and shown only in part. Staff see what their job requires, and access to documents is logged.</p>
      <h2>How long we keep it</h2><p>[Retention periods to be confirmed by Paratus legal]</p>
      <h2>Automated decisions</h2><p>Some applications are decided automatically using your verified income, repayments and credit history. You can ask for a person to look at the decision again.</p>
      <h2>Your rights</h2><p>You can ask for a copy of your data, correct it, object to its use, or ask us to delete or restrict it. Signed-in customers can do this under <TextLink href="/dashboard/privacy">Privacy and Consents</TextLink>. Some records must be kept by law.</p>
      <h2>Contact</h2><p>Data protection contact: {c.privacyOfficer}. Email: {c.supportEmail}. Phone: {c.supportPhone}.</p>
    </Prose>
  );
}
