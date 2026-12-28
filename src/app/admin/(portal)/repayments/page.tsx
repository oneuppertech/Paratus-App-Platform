import type { Metadata } from "next";
import { qs, Tabs } from "@/components/filters";
import { ActionButton, ActionDialog } from "@/components/form";
import { Card, CardTitle, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { showTime } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";

export const metadata: Metadata = { title: "Repayments" };
export default async function Repayments({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("payments.view");
  const p = await searchParams, rec = one(p.tab) === "reconciliation", page = pageNo(p.page), can = u.permissions.has("payments.post");
  const open = await db.reconciliationItem.count({ where: { resolvedAt: null } });
  return (
    <><PageHeader title="Repayments">Manual payments and reversals are proposed from the loan and approved by a second person.</PageHeader>
      <Tabs label="Repayments" items={[{ href: "/admin/repayments", label: "Payments", on: !rec }, { href: "/admin/repayments?tab=reconciliation", label: "Reconciliation", on: rec, count: open }]} />
      {rec ? <Card><CardTitle note="Compares the last 30 days with the payment provider's records." action={can && <ActionButton size="sm" action="/admin/reconciliation/run">Run reconciliation</ActionButton>}>Exceptions</CardTitle><Table caption="Exceptions" empty="Everything matches" rows={await db.reconciliationItem.findMany({ orderBy: [{ resolvedAt: { sort: "asc", nulls: "first" } }, { createdAt: "desc" }], take: 100 })} columns={[{ label: "Reference", cell: (r) => r.reference }, { label: "Record", cell: (r) => words(r.entity) }, { label: "Our status", cell: (r) => <Status value={r.internalStatus} /> }, { label: "Provider status", cell: (r) => r.providerStatus ? words(r.providerStatus) : "" }, { label: "Found", cell: (r) => showTime(r.createdAt) }, { label: "Resolution", cell: (r) => r.resolvedAt ? <span className="block max-w-xs whitespace-normal">{r.note}</span> : can ? <ActionDialog trigger="Resolve" title={`Resolve ${r.reference}`} look={{ size: "sm", variant: "secondary" }} action={`/admin/reconciliation/${r.id}/resolve`} submit="Save" fields={[{ name: "note", label: "What did you find?", type: "textarea" }]} /> : "Open" }]} /></Card>
        : <Card><Table caption="Payments" empty="No payments yet" rows={await db.payment.findMany({ include: { loan: true, customer: true }, orderBy: { createdAt: "desc" }, take: 25, skip: (page - 1) * 25 })} columns={[{ label: "When", cell: (r) => showTime(r.createdAt) }, { label: "Reference", cell: (r) => r.reference }, { label: "Loan", cell: (r) => <TextLink href={`/admin/loans/${r.loanId}`}>{r.loan.reference}</TextLink> }, { label: "Customer", cell: (r) => `${r.customer.firstName} ${r.customer.lastName}` }, { label: "Method", cell: (r) => words(r.method) }, { label: "Amount", right: true, cell: (r) => formatNaira(r.amountKobo) }, { label: "Status", cell: (r) => <Status value={r.status} /> }]} /><Pager page={page} total={await db.payment.count()} size={25} href={(n) => qs("/admin/repayments", { page: n })} /></Card>}
    </>
  );
}
