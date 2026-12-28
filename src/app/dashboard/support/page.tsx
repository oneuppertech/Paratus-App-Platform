import type { Metadata } from "next";
import { ActionForm } from "@/components/form";
import { Card, CardTitle, Empty, PageHeader, Status, TextLink } from "@/components/ui";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Support" };
export default async function Support() {
  const { customer: c } = await requireCustomer();
  const [tickets, co] = await Promise.all([db.supportTicket.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" }, take: 30 }), getSetting("company")]);
  return (
    <div className="space-y-6">
      <PageHeader title="Support">Call <a className="font-medium text-brand" href={`tel:${co.supportPhone}`}>{co.supportPhone}</a>, email <a className="font-medium text-brand" href={`mailto:${co.supportEmail}`}>{co.supportEmail}</a> or write to us here. To raise a complaint, go to <TextLink href="/dashboard/complaints">Complaints</TextLink>.</PageHeader>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card><CardTitle>Send a message</CardTitle><ActionForm action="/support/tickets" schema="ticketSchema" submit="Send message" resetAfter success="Sent. You will see our reply on this page." fields={[{ name: "subject", label: "Subject" }, { name: "body", label: "Message", type: "textarea" }]} /></Card>
        <Card><CardTitle>Your messages</CardTitle>{tickets.length ? <ul className="divide-y divide-line">{tickets.map((t) => <li key={t.id} className="py-4 first:pt-0"><p className="flex items-start justify-between gap-3 font-medium text-ink">{t.subject}<Status value={t.status} /></p><p className="mt-1 whitespace-pre-wrap text-[15px]">{t.body}</p><p className="mt-1 text-sm text-muted">{t.reference}, {showTime(t.createdAt)}</p>{t.reply && <div className="mt-3 rounded-xl bg-mist p-3.5 text-[15px]"><p className="font-medium text-ink">Our reply</p><p className="whitespace-pre-wrap">{t.reply}</p></div>}</li>)}</ul> : <Empty title="No messages yet" />}</Card>
      </div>
    </div>
  );
}
