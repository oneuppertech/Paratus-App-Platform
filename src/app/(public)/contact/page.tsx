import type { Metadata } from "next";
import { ActionForm } from "@/components/form";
import { Card, TextLink } from "@/components/ui";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Contact us" };
export default async function Contact() {
  const c = await getSetting("company");
  return (
    <div className="mx-auto grid max-w-5xl gap-10 px-4 py-10 sm:px-6 sm:py-14 lg:grid-cols-[1fr_1.3fr]">
      <div>
        <h1 className="display text-5xl">Contact us</h1>
        <p className="mt-3 text-lg">We are happy to help with an application, a loan or your account.</p>
        <dl className="mt-7 space-y-4"><div><dt className="text-sm text-muted">Phone</dt><dd><a className="text-lg font-medium text-ink" href={`tel:${c.supportPhone}`}>{c.supportPhone}</a></dd></div><div><dt className="text-sm text-muted">Email</dt><dd><a className="text-lg font-medium text-ink" href={`mailto:${c.supportEmail}`}>{c.supportEmail}</a></dd></div><div><dt className="text-sm text-muted">Address</dt><dd className="text-ink">{c.businessAddress}</dd></div></dl>
        <p className="mt-7">Already a customer? <TextLink href="/dashboard/support">Message us from your dashboard</TextLink> so that we can find your account quickly.</p>
      </div>
      <Card><ActionForm action="/contact" schema="contactSchema" submit="Send message" resetAfter success="Thank you. We have your message and will reply by email." fields={[{ name: "name", label: "Your name", autoComplete: "name", half: true }, { name: "email", label: "Email address", type: "email", autoComplete: "email", half: true }, { name: "subject", label: "Subject" }, { name: "body", label: "Message", type: "textarea", hint: "Please do not include your BVN, NIN, password or any verification code" }]} /></Card>
    </div>
  );
}
