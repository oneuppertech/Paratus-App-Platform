import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/form";
import { Card, CardTitle, Details, PageHeader, Status, Table, TextLink } from "@/components/ui";
import { showTime } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";
import { CASE_STATUS, CASE_TYPES } from "@/server/services/compliance";

export const metadata: Metadata = { title: "Compliance case" };
export default async function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireAdmin("compliance.view");
  const c = await db.complianceCase.findUnique({ where: { id: (await params).id }, include: { customer: { include: { screenings: { orderBy: { createdAt: "desc" } } } }, notes: { orderBy: { createdAt: "asc" } } } });
  if (!c) notFound();
  const screening = ["SANCTIONS", "PEP"].includes(c.type);
  return (
    <div className="space-y-6">
      <PageHeader title={CASE_TYPES[c.type as keyof typeof CASE_TYPES]} back={{ href: "/admin/compliance/cases", label: "Cases" }} action={<Status value={c.status} />}>{c.reference}. Confidential: do not discuss with the customer.</PageHeader>
      <Card><Details columns={3} items={[["Customer", <TextLink key="c" href={`/admin/customers/${c.customerId}?tab=risk`}>{c.customer.firstName} {c.customer.lastName}, {c.customer.reference}</TextLink>], ["Priority", <Status key="p" value={c.priority} />], ["Opened", showTime(c.createdAt)], ["Closed", c.closedAt ? showTime(c.closedAt) : "Open"], ["Regulatory decision", c.regulatoryDecision ?? "Not recorded"]]} /><p className="mt-5 text-ink">{c.summary}</p></Card>
      {c.customer.screenings.length > 0 && <Card><CardTitle>Screening results</CardTitle><Table caption="Screening results" rows={c.customer.screenings} columns={[{ label: "Screen", cell: (s) => s.kind }, { label: "Result", cell: (s) => <Status value={s.result} /> }, { label: "Outcome", cell: (s) => s.disposition ? words(s.disposition) : "Not reviewed" }, { label: "Provider reference", cell: (s) => s.providerRef }, { label: "When", cell: (s) => showTime(s.createdAt) }]} /></Card>}
      <Card><CardTitle>Case history</CardTitle>{c.notes.length ? <ol className="space-y-3">{c.notes.map((n) => <li key={n.id} className="rounded-xl bg-mist p-4"><p className="flex flex-wrap justify-between gap-x-4 text-sm text-muted"><span className="font-medium text-ink">{n.authorName}, {words(n.action).toLowerCase()}</span><time>{showTime(n.createdAt)}</time></p><p className="mt-1 whitespace-pre-wrap">{n.body}</p></li>)}</ol> : <p>No notes yet.</p>}</Card>
      {c.status !== "CLOSED" && u.permissions.has("compliance.manage") && <Card><CardTitle note={screening ? "Closing a screening case needs an outcome." : undefined}>Update the case</CardTitle><ActionForm key={c.notes.length} action={`/admin/compliance/cases/${c.id}`} submit="Save update" success="Saved." fields={[{ name: "status", label: "Status", type: "select", options: Object.entries(CASE_STATUS).map(([value, label]) => ({ value, label })), half: true }, { name: "disposition", label: "Outcome", type: "select", optional: true, half: true, options: [{ value: "CLEARED", label: "Cleared, not a match" }, { value: "ACCEPTED_WITH_EDD", label: "Accepted with enhanced due diligence" }, { value: "CONFIRMED", label: "Confirmed match" }] }, { name: "note", label: "Note", type: "textarea" }, { name: "regulatoryDecision", label: "Regulatory reporting decision", optional: true, hint: "Record whether a report was considered or made, and by whom" }]} defaults={{ status: c.status === "OPEN" ? "UNDER_REVIEW" : c.status }} /></Card>}
    </div>
  );
}
