import type { Metadata } from "next";
import { ComplaintForm } from "@/components/complaint-form";
import { Card, CardTitle, PageHeader, Status, Table, TextLink } from "@/components/ui";
import { showDate } from "@/lib/format";
import { COMPLAINT_CATEGORIES } from "@/lib/schemas";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";

export const metadata: Metadata = { title: "Complaints" };
export default async function Complaints() {
  const { customer: c } = await requireCustomer();
  const rows = await db.complaint.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" }, take: 50 });
  return (
    <div className="space-y-6">
      <PageHeader title="Complaints">Tell us what went wrong and we will put it right. Read <TextLink href="/complaints-policy">how we handle complaints</TextLink>.</PageHeader>
      {rows.length > 0 && <Card><CardTitle>Your complaints</CardTitle><Table caption="Your complaints" rows={rows} columns={[{ label: "Reference", cell: (r) => <TextLink href={`/dashboard/complaints/${r.id}`}>{r.reference}</TextLink> }, { label: "About", cell: (r) => COMPLAINT_CATEGORIES[r.category as keyof typeof COMPLAINT_CATEGORIES] }, { label: "Made on", cell: (r) => showDate(r.createdAt) }, { label: "We aim to respond by", cell: (r) => showDate(r.dueAt) }, { label: "Status", cell: (r) => <Status value={r.status} /> }]} /></Card>}
      <Card><CardTitle>Make a complaint</CardTitle><ComplaintForm /></Card>
    </div>
  );
}
