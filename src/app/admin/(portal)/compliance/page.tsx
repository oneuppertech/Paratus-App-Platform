import type { Metadata } from "next";
import { ActionDialog } from "@/components/form";
import { Card, CardTitle, LinkButton, PageHeader, Stat, Status, Table, TextLink } from "@/components/ui";
import { showDate, showTime } from "@/lib/format";
import { DATA_REQUESTS } from "@/lib/schemas";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";
import { CASE_TYPES } from "@/server/services/compliance";

export const metadata: Metadata = { title: "Compliance" };
export default async function Compliance() {
  const u = await requireAdmin("compliance.view");
  const day = new Date(Date.now() - 30 * 86_400_000);
  const open = { status: { not: "CLOSED" } };
  const [kyc, partial, bvn, nin, otp, dup, screens, sanctions, pep, cases, edd, sar, restricted, dsr, failures, old] = await Promise.all([
    db.customer.count({ where: { kycStatus: { in: ["PENDING", "NOT_STARTED", "UNDER_REVIEW"] } } }), db.customer.count({ where: { kycStatus: "PARTIALLY_VERIFIED" } }), db.identityVerification.count({ where: { kind: "BVN", outcome: { not: "MATCH" }, createdAt: { gt: day } } }), db.identityVerification.count({ where: { kind: "NIN", outcome: { not: "MATCH" }, createdAt: { gt: day } } }),
    db.otpSession.count({ where: { status: "LOCKED", createdAt: { gt: day } } }), db.riskAlert.count({ where: { rule: { in: ["duplicateBvn", "duplicateNin"] }, status: "OPEN" } }), db.screening.count({ where: { result: { not: "CLEAR" }, disposition: null } }), db.complianceCase.count({ where: { type: "SANCTIONS", ...open } }), db.complianceCase.count({ where: { type: "PEP", ...open } }), db.complianceCase.count({ where: open }),
    db.complianceCase.count({ where: { type: "EDD", ...open } }), db.complianceCase.count({ where: { type: "SUSPICIOUS_ACTIVITY", ...open } }), db.customer.count({ where: { accountStatus: "RESTRICTED" } }), db.dataRequest.findMany({ where: { status: "RECEIVED" }, include: { customer: true }, orderBy: { dueAt: "asc" }, take: 50 }), db.identityVerification.findMany({ where: { outcome: { not: "MATCH" } }, include: { customer: true }, orderBy: { createdAt: "desc" }, take: 12 }),
    db.complianceCase.findMany({ where: open, include: { customer: true }, orderBy: [{ priority: "asc" }, { createdAt: "asc" }], take: 8 }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="Compliance" action={<LinkButton href="/admin/compliance/cases">All cases</LinkButton>}>Confidential. Case and screening details must never be shared with customers.</PageHeader>
      <dl className="tnum grid grid-cols-2 gap-3 lg:grid-cols-4">{([["Pending KYC", kyc], ["Partly verified", partial], ["BVN failures", bvn, "Last 30 days"], ["NIN failures", nin, "Last 30 days"], ["Locked phone checks", otp, "Last 30 days"], ["Duplicate identities", dup, "Open"], ["Screening to review", screens], ["Sanctions cases", sanctions, "Open"], ["PEP cases", pep, "Open"], ["Enhanced due diligence", edd, "Open"], ["Suspicious activity", sar, "Open"], ["Restricted accounts", restricted], ["Open cases", cases], ["Privacy requests", dsr.length, "Waiting"]] as [string, number, string?][]).map(([l, v, n]) => <Stat key={l} label={l} value={v} note={n} href={l === "Restricted accounts" ? "/admin/customers?status=RESTRICTED" : l === "Open cases" ? "/admin/compliance/cases" : undefined} />)}</dl>
      <Card><CardTitle>Cases to work on</CardTitle><Table caption="Open cases" empty="No open cases" rows={old} columns={[{ label: "Case", cell: (r) => <TextLink href={`/admin/compliance/cases/${r.id}`}>{r.reference}</TextLink> }, { label: "Type", cell: (r) => CASE_TYPES[r.type as keyof typeof CASE_TYPES] }, { label: "Customer", cell: (r) => `${r.customer.firstName} ${r.customer.lastName}` }, { label: "Priority", cell: (r) => <Status value={r.priority} /> }, { label: "Opened", cell: (r) => showDate(r.createdAt) }, { label: "Status", cell: (r) => <Status value={r.status} /> }]} /></Card>
      <Card><CardTitle>Recent failed identity checks</CardTitle><Table caption="Failed identity checks" empty="None" rows={failures} columns={[{ label: "When", cell: (r) => showTime(r.createdAt) }, { label: "Customer", cell: (r) => <TextLink href={`/admin/customers/${r.customerId}`}>{r.customer.reference}</TextLink> }, { label: "Check", cell: (r) => r.kind }, { label: "Outcome", cell: (r) => words(r.outcome) }, { label: "Fields that differed", cell: (r) => Object.entries((r.fieldResults ?? {}) as Record<string, unknown>).filter(([, v]) => v === false || v === "MISMATCH" || v === "NO_MATCH").map(([k]) => words(k.replace(/([A-Z])/g, "_$1"))).join(", ") || "Not available" }]} /></Card>
      <Card><CardTitle note="Answer before the due date.">Privacy requests</CardTitle><Table caption="Privacy requests" empty="No requests waiting" rows={dsr} columns={[{ label: "Reference", cell: (r) => r.reference }, { label: "Request", cell: (r) => DATA_REQUESTS[r.type as keyof typeof DATA_REQUESTS] }, { label: "Customer", cell: (r) => <TextLink href={`/admin/customers/${r.customerId}`}>{r.customer.reference}</TextLink> }, { label: "Details", cell: (r) => <span className="block max-w-xs whitespace-normal">{r.detail}</span> }, { label: "Due", cell: (r) => showDate(r.dueAt) }, { label: "", cell: (r) => u.permissions.has("compliance.manage") && <ActionDialog trigger="Answer" title={`Answer ${r.reference}`} look={{ variant: "secondary", size: "sm" }} action={`/admin/data-requests/${r.id}`} submit="Send answer" fields={[{ name: "status", label: "Outcome", type: "select", options: [{ value: "COMPLETED", label: "Completed" }, { value: "REFUSED", label: "Refused, with reasons" }] }, { name: "response", label: "Answer to the customer", type: "textarea" }]} /> }]} /></Card>
    </div>
  );
}
