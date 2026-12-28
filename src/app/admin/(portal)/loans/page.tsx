import type { Metadata } from "next";
import { Filters, Pick, qs, Search as Field } from "@/components/filters";
import { Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import type { LoanStatus } from "@/generated/prisma/enums";
import { formatNaira } from "@/domain/money";
import { showDate } from "@/lib/format";
import { statusMeta } from "@/lib/status";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";
import { customerSearch } from "@/server/services/search";

export const metadata: Metadata = { title: "Loans" };
const STATUS = ["PENDING_DISBURSEMENT", "ACTIVE", "OVERDUE", "RESTRUCTURED", "SETTLED", "CLOSED", "WRITTEN_OFF"];
export default async function Loans({ searchParams }: { searchParams: Search }) {
  await requireAdmin("loans.view");
  const p = await searchParams, q = one(p.q), s = one(p.status), page = pageNo(p.page), status = STATUS.includes(s ?? "") ? (s as LoanStatus) : undefined;
  const where = { ...(status ? { status } : {}), ...(q ? { customer: customerSearch(q) } : {}) };
  const [rows, total] = await Promise.all([db.loan.findMany({ where, include: { customer: true }, orderBy: { createdAt: "desc" }, take: 25, skip: (page - 1) * 25 }), db.loan.count({ where })]);
  return <><PageHeader title="Loans" /><Filters reset="/admin/loans"><Field value={q} label="Customer or reference" /><Pick name="status" label="Status" value={status} options={STATUS.map((x) => ({ value: x, label: statusMeta(x).label }))} /></Filters><Card><Table caption="Loans" empty="No loans match" rows={rows} columns={[{ label: "Loan", cell: (l) => <TextLink href={`/admin/loans/${l.id}`}>{l.reference}</TextLink> }, { label: "Customer", cell: (l) => `${l.customer.firstName} ${l.customer.lastName}` }, { label: "Principal", right: true, cell: (l) => formatNaira(l.principalKobo) }, { label: "Outstanding", right: true, cell: (l) => formatNaira(l.outstandingPrincipalKobo + l.outstandingInterestKobo + l.outstandingFeesKobo) }, { label: "Days late", right: true, cell: (l) => l.daysPastDue }, { label: "Paid out", cell: (l) => l.disbursedAt ? showDate(l.disbursedAt) : "" }, { label: "Matures", cell: (l) => l.maturityDate ? showDate(l.maturityDate) : "" }, { label: "Status", cell: (l) => <Status value={l.status} /> }]} /><Pager page={page} total={total} size={25} href={(n) => qs("/admin/loans", { q, status, page: n })} /></Card></>;
}
