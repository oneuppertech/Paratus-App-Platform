import type { Metadata } from "next";
import { ActionButton, ActionForm } from "@/components/form";
import { Badge, Card, CardTitle, PageHeader, Status, Table, TextLink } from "@/components/ui";
import { showDate } from "@/lib/format";
import { DATA_REQUESTS } from "@/lib/schemas";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";
import { WITHDRAWABLE } from "@/server/services/support";

export const metadata: Metadata = { title: "Privacy and consents" };
export default async function Privacy() {
  const { customer: c } = await requireCustomer();
  const [consents, texts, requests] = await Promise.all([db.consent.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" } }), db.consentVersion.findMany(), db.dataRequest.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" } })]);
  const latest = consents.filter((x, i) => consents.findIndex((y) => y.type === x.type) === i);
  return (
    <div className="space-y-6">
      <PageHeader title="Privacy and consents">Read our <TextLink href="/privacy">privacy notice</TextLink>.</PageHeader>
      <Card><CardTitle>Your consents</CardTitle><ul className="divide-y divide-line">{latest.map((x) => { const t = texts.find((v) => v.type === x.type && v.version === x.version); return <li key={x.id} className="flex flex-wrap items-start justify-between gap-4 py-4 first:pt-0"><div className="max-w-xl"><p className="font-medium text-ink">{t?.title ?? x.type}</p><p className="text-[15px]">{t?.body}</p><p className="mt-1 text-sm text-muted">Version {x.version}, given {showDate(x.createdAt)}</p></div>{x.withdrawnAt ? <Badge>Withdrawn {showDate(x.withdrawnAt)}</Badge> : WITHDRAWABLE.includes(x.type) ? <ActionButton action={`/privacy/consents/${x.id}/withdraw`} variant="secondary" size="sm" confirm="Withdraw this consent? You may need to give it again before your next loan.">Withdraw</ActionButton> : <Badge tone="good">Given</Badge>}</li>; })}</ul></Card>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card><CardTitle>Make a data request</CardTitle><ActionForm action="/privacy/requests" schema="dataRequestSchema" submit="Send request" resetAfter success="We have your request and will reply here." fields={[{ name: "type", label: "What would you like?", type: "select", options: Object.entries(DATA_REQUESTS).map(([value, label]) => ({ value, label })) }, { name: "detail", label: "Details", type: "textarea" }]} /></Card>
        <Card><CardTitle>Download my data</CardTitle><p>A copy of your profile, applications, loans and payments, as a JSON file.</p><a href="/api/v1/privacy/export" download className="mt-4 inline-flex min-h-11 items-center rounded-[10px] border border-[#cfc8c8] bg-white px-5 font-semibold text-ink hover:border-ink">Download my data</a></Card>
      </div>
      {requests.length > 0 && <Card><CardTitle>Your requests</CardTitle><Table caption="Your data requests" rows={requests} columns={[{ label: "Reference", cell: (r) => r.reference }, { label: "Request", cell: (r) => DATA_REQUESTS[r.type as keyof typeof DATA_REQUESTS] }, { label: "Made on", cell: (r) => showDate(r.createdAt) }, { label: "Status", cell: (r) => <Status value={r.status} /> }, { label: "Our reply", cell: (r) => <span className="block max-w-sm whitespace-normal">{r.response}</span> }]} /></Card>}
    </div>
  );
}
