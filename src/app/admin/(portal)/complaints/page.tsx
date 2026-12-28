import type { Metadata } from "next";
import { qs, Tabs } from "@/components/filters";
import { ActionDialog } from "@/components/form";
import { Badge, Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import { showDate, showTime } from "@/lib/format";
import { COMPLAINT_CATEGORIES } from "@/lib/schemas";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";

export const metadata: Metadata = { title: "Complaints and support" };
export default async function Complaints({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("complaints.view");
  const p = await searchParams, tab = one(p.tab) ?? "open", page = pageNo(p.page), skip = (page - 1) * 25;
  const done = { status: { in: ["RESOLVED", "CLOSED"] } }, live = { status: { notIn: ["RESOLVED", "CLOSED"] } };
  const [open, closed, tickets] = await Promise.all([db.complaint.count({ where: live }), db.complaint.count({ where: done }), db.supportTicket.count({ where: { status: "OPEN" } })]);
  const now = new Date();
  return (
    <>
      <PageHeader title="Complaints and support" /><Tabs label="Work queues" items={[{ href: "/admin/complaints", label: "Open complaints", on: tab === "open", count: open }, { href: "/admin/complaints?tab=closed", label: "Resolved", on: tab === "closed", count: closed }, { href: "/admin/complaints?tab=tickets", label: "Support messages", on: tab === "tickets", count: tickets }]} />
      <Card>{tab === "tickets" ? <><Table caption="Support messages" empty="No support messages" rows={await db.supportTicket.findMany({ include: { customer: true }, orderBy: [{ status: "desc" }, { createdAt: "asc" }], take: 25, skip })} columns={[{ label: "From", cell: (t) => t.customer ? <TextLink href={`/admin/customers/${t.customerId}`}>{t.name}</TextLink> : `${t.name} (website)` }, { label: "Message", cell: (t) => <div className="max-w-md whitespace-normal"><p className="font-medium text-ink">{t.subject}</p><p className="text-sm">{t.body}</p>{t.reply && <p className="mt-1 text-sm text-good">Replied: {t.reply}</p>}</div> }, { label: "Received", cell: (t) => showTime(t.createdAt) }, { label: "Status", cell: (t) => <Status value={t.status} /> }, { label: "", cell: (t) => t.status === "OPEN" && u.permissions.has("complaints.manage") && <ActionDialog trigger="Reply" title={`Reply to ${t.name}`} intro={t.body} look={{ variant: "secondary", size: "sm" }} action={`/admin/tickets/${t.id}`} submit="Send reply" success="Sent" fields={[{ name: "reply", label: "Reply", type: "textarea", rows: 5 }]} /> }]} /><Pager page={page} total={await db.supportTicket.count()} size={25} href={(n) => qs("/admin/complaints", { tab, page: n })} /></>
        : <><Table caption="Complaints" empty={tab === "closed" ? "No resolved complaints" : "No open complaints"} rows={await db.complaint.findMany({ where: tab === "closed" ? done : live, include: { customer: true }, orderBy: { dueAt: tab === "closed" ? "desc" : "asc" }, take: 25, skip })} columns={[{ label: "Complaint", cell: (r) => <TextLink href={`/admin/complaints/${r.id}`}>{r.reference}</TextLink> }, { label: "Customer", cell: (r) => `${r.customer.firstName} ${r.customer.lastName}` }, { label: "About", cell: (r) => COMPLAINT_CATEGORIES[r.category as keyof typeof COMPLAINT_CATEGORIES] }, { label: "Priority", cell: (r) => <Status value={r.priority} /> }, { label: "Handler", cell: (r) => r.assignedToName ?? "Unassigned" }, { label: "Respond by", cell: (r) => <span className="flex items-center gap-2">{showDate(r.dueAt)}{tab !== "closed" && r.dueAt < now && <Badge tone="bad">Late</Badge>}</span> }, { label: "Status", cell: (r) => <Status value={r.status} /> }]} /><Pager page={page} total={tab === "closed" ? closed : open} size={25} href={(n) => qs("/admin/complaints", { tab, page: n })} /></>}</Card>
    </>
  );
}
