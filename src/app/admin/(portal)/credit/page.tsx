import type { Metadata } from "next";
import { Card, CardTitle, LinkButton, PageHeader, Stat, Status, Table, TextLink } from "@/components/ui";
import { formatNaira, formatPercent } from "@/domain/money";
import { showTime } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";

export const metadata: Metadata = { title: "Credit assessment" };
export default async function Credit() {
  const u = await requireAdmin("applications.view");
  const [queue, info, offers, limits] = await Promise.all([
    db.loanApplication.findMany({ where: { status: "MANUAL_REVIEW" }, include: { customer: true, product: true, assessments: { orderBy: { createdAt: "desc" }, take: 1 } }, orderBy: { submittedAt: "asc" }, take: 100 }), db.loanApplication.count({ where: { status: "INFORMATION_REQUIRED" } }), db.loanApplication.count({ where: { status: "OFFER_ISSUED" } }),
    db.approvalAuthority.findMany({ where: { role: { users: { some: { userId: u.id } } } } }),
  ]);
  const limit = Math.max(-1, ...limits.map((l) => l.maxAmountKobo ?? -1));
  return (
    <div className="space-y-6">
      <PageHeader title="Credit assessment" action={<LinkButton href="/admin/credit/applications" variant="secondary">All applications</LinkButton>} />
      <dl className="tnum grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Waiting for a decision" value={queue.length} /><Stat label="Waiting for the customer" value={info} /><Stat label="Offers open" value={offers} /><Stat label="Your approval limit" value={u.permissions.has("credit.decide") ? limit < 0 ? "Not confirmed" : formatNaira(limit) : "Recommend only"} /></dl>
      <Card><CardTitle note="Oldest first">Applications to review</CardTitle><Table caption="Applications to review" empty="Nothing is waiting for a decision" rows={queue} columns={[{ label: "Application", cell: (a) => <TextLink href={`/admin/credit/applications/${a.id}`}>{a.reference}</TextLink> }, { label: "Customer", cell: (a) => `${a.customer.firstName} ${a.customer.lastName}` }, { label: "Product", cell: (a) => a.product.name }, { label: "Requested", right: true, cell: (a) => formatNaira(a.requestedKobo) }, { label: "DTI", right: true, cell: (a) => a.assessments[0] ? formatPercent(a.assessments[0].projectedDtiBps) : "" }, { label: "Score", right: true, cell: (a) => a.assessments[0]?.score ?? "" }, { label: "Engine result", cell: (a) => a.assessments[0] ? <Status value={a.assessments[0].outcome} /> : "" }, { label: "Main reason", cell: (a) => words(a.assessments[0]?.reasonCodes[0] ?? "") }, { label: "Submitted", cell: (a) => a.submittedAt ? showTime(a.submittedAt) : "" }]} /></Card>
    </div>
  );
}
