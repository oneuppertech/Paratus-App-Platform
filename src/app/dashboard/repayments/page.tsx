import type { Metadata } from "next";
import { Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { showTime } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { pageNo, requireCustomer, type Search } from "@/server/page";

export const metadata: Metadata = { title: "Repayment history" };
export default async function Repayments({ searchParams }: { searchParams: Search }) {
  const { customer: c } = await requireCustomer();
  const page = pageNo((await searchParams).page);
  const [rows, total] = await Promise.all([db.payment.findMany({ where: { customerId: c.id }, include: { loan: true }, orderBy: { createdAt: "desc" }, skip: (page - 1) * 20, take: 20 }), db.payment.count({ where: { customerId: c.id } })]);
  return <><PageHeader title="Repayment history" /><Card><Table caption="Payments" empty="You have not made any payments yet" rows={rows} columns={[{ label: "Date", cell: (p) => showTime(p.confirmedAt ?? p.createdAt) }, { label: "Reference", cell: (p) => p.reference }, { label: "Loan", cell: (p) => <TextLink href={`/dashboard/loans/${p.loanId}`}>{p.loan.reference}</TextLink> }, { label: "Method", cell: (p) => words(p.method) }, { label: "Amount", right: true, cell: (p) => <span className="font-medium text-ink">{formatNaira(p.amountKobo)}</span> }, { label: "Status", cell: (p) => <Status value={p.status} /> }]} />{total > 0 && <Pager page={page} total={total} size={20} href={(n) => `/dashboard/repayments?page=${n}`} />}</Card></>;
}
