import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/form";
import { Badge, Card, CardTitle, Details, PageHeader, Status, TextLink } from "@/components/ui";
import { showDate, showTime } from "@/lib/format";
import { COMPLAINT_CATEGORIES } from "@/lib/schemas";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";

export const metadata: Metadata = { title: "Complaint" };
export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireAdmin("complaints.view");
  const r = await db.complaint.findUnique({ where: { id: (await params).id }, include: { customer: true, events: { orderBy: { createdAt: "asc" } } } });
  if (!r) notFound();
  return (
    <div className="space-y-6">
      <PageHeader title={COMPLAINT_CATEGORIES[r.category as keyof typeof COMPLAINT_CATEGORIES]} back={{ href: "/admin/complaints", label: "Complaints" }} action={<Status value={r.status} />}>{r.reference}</PageHeader>
      <Card><Details columns={3} items={[["Customer", u.permissions.has("customers.view") ? <TextLink key="c" href={`/admin/customers/${r.customerId}`}>{r.customer.firstName} {r.customer.lastName}</TextLink> : r.customer.reference], ["Received", showTime(r.createdAt)], ["Respond by", showDate(r.dueAt)], ["Priority", <Status key="p" value={r.priority} />], ["Handler", r.assignedToName], ["Times reopened", r.reopenedCount], ["Evidence", r.documentId && u.permissions.has("customers.view") ? <a key="d" className="text-brand underline" href={`/api/v1/documents/${r.documentId}`}>Download</a> : "None"]]} /><p className="mt-5 whitespace-pre-wrap text-ink">{r.description}</p></Card>
      <Card><CardTitle>History</CardTitle><ol className="space-y-3">{r.events.map((e) => <li key={e.id} className={`rounded-xl p-4 ${e.internal ? "bg-warn-soft" : "bg-mist"}`}><p className="flex flex-wrap items-center justify-between gap-x-4 text-sm text-muted"><span className="font-medium text-ink">{e.authorName}{e.internal && <> <Badge tone="warn">Internal</Badge></>}</span><time>{showTime(e.createdAt)}</time></p><p className="mt-1 whitespace-pre-wrap">{e.body}</p></li>)}</ol></Card>
      {r.status !== "RESOLVED" && u.permissions.has("complaints.manage") && <Card><CardTitle>Update</CardTitle><ActionForm key={r.events.length} action={`/admin/complaints/${r.id}`} submit="Save update" success="Saved." defaults={{ status: "INVESTIGATING" }} fields={[{ name: "status", label: "Status", type: "select", options: [{ value: "INVESTIGATING", label: "Investigating" }, { value: "AWAITING_CUSTOMER", label: "Waiting for the customer" }, { value: "RESOLVED", label: "Resolved" }] }, { name: "body", label: "Message", type: "textarea", hint: "The customer sees this unless you mark it as internal" }, { name: "internal", label: "Internal note, do not show to the customer", type: "check" }]} /></Card>}
    </div>
  );
}
