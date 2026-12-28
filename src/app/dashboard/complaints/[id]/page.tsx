import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/form";
import { Alert, Card, CardTitle, Details, PageHeader, Status } from "@/components/ui";
import { showDate, showTime } from "@/lib/format";
import { COMPLAINT_CATEGORIES } from "@/lib/schemas";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";

export const metadata: Metadata = { title: "Complaint" };
export default async function ComplaintPage({ params }: { params: Promise<{ id: string }> }) {
  const { customer: c } = await requireCustomer();
  const r = await db.complaint.findFirst({ where: { id: (await params).id, customerId: c.id }, include: { events: { where: { internal: false }, orderBy: { createdAt: "asc" } } } });
  if (!r) notFound();
  const closed = ["RESOLVED", "CLOSED"].includes(r.status);
  return (
    <div className="space-y-6">
      <PageHeader title={COMPLAINT_CATEGORIES[r.category as keyof typeof COMPLAINT_CATEGORIES] ?? "Complaint"} back={{ href: "/dashboard/complaints", label: "Complaints" }} action={<Status value={r.status} />}>{r.reference}</PageHeader>
      {r.resolution && <Alert tone="good" title="Our response">{r.resolution}</Alert>}
      <Card><Details items={[["Made on", showTime(r.createdAt)], ["We aim to respond by", showDate(r.dueAt)]]} /><h2 className="mb-1 mt-5 font-semibold">What you told us</h2><p className="whitespace-pre-wrap">{r.description}</p></Card>
      <Card><CardTitle>Updates</CardTitle>{r.events.length ? <ol className="space-y-4">{r.events.map((e) => <li key={e.id} className="rounded-xl bg-mist p-4"><p className="flex flex-wrap justify-between gap-x-4 text-sm text-muted"><span className="font-medium text-ink">{e.type === "CUSTOMER_MESSAGE" || e.type === "REOPENED" ? "You" : "Paratus"}</span><time>{showTime(e.createdAt)}</time></p><p className="mt-1 whitespace-pre-wrap">{e.body}</p></li>)}</ol> : <p>No updates yet.</p>}
        <div className="mt-6 border-t border-line pt-5"><ActionForm key={r.status} action={`/complaints/${r.id}/messages`} extra={{ action: closed ? "REOPEN" : "COMMENT" }} submit={closed ? "Reopen complaint" : "Add message"} submitLook={{ variant: "secondary" }} resetAfter success="Sent." fields={[{ name: "body", label: closed ? "Not happy with the outcome? Tell us why" : "Add a message", type: "textarea" }]} /></div>
      </Card>
    </div>
  );
}
