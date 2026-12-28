import type { Metadata } from "next";
import { PayForm } from "@/components/pay";
import { Card, CardTitle, cn, Details, Empty, LinkButton, PageHeader } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import Link from "next/link";
import { db } from "@/server/db";
import { one, requireCustomer, type Search } from "@/server/page";
import { quoteSettlement } from "@/server/services/loans";
import { lagosToday, fromDbDate } from "@/domain/dates";

export const metadata: Metadata = { title: "Make a payment" };
export default async function Pay({ searchParams }: { searchParams: Search }) {
  const { customer: c } = await requireCustomer();
  const [loans, va] = await Promise.all([db.loan.findMany({ where: { customerId: c.id, status: { in: ["ACTIVE", "OVERDUE", "RESTRUCTURED", "WRITTEN_OFF"] } }, include: { application: { include: { product: true } }, instalments: { where: { superseded: false, status: { not: "PAID" } }, orderBy: { number: "asc" } } }, orderBy: { createdAt: "asc" } }), db.virtualAccount.findFirst({ where: { customerId: c.id } })]);
  const want = one((await searchParams).loan);
  const loan = loans.find((l) => l.id === want) ?? loans[0];
  if (!loan) return <><PageHeader title="Make a payment" /><Empty title="You have nothing to pay" action={<LinkButton href="/dashboard/apply" variant="secondary">See loan products</LinkButton>} /></>;
  const q = await quoteSettlement(loan.id);
  const due = loan.instalments.map((i) => ({ late: fromDbDate(i.dueDate) < lagosToday(), amount: i.principalKobo + i.interestKobo + i.feesKobo - i.principalPaidKobo - i.interestPaidKobo - i.feesPaidKobo }));
  const next = due.find((d) => !d.late)?.amount ?? 0;
  return (
    <>
      <PageHeader title="Make a payment">{loan.application.product.name}, {loan.reference}</PageHeader>
      {loans.length > 1 && <nav aria-label="Choose a loan" className="mb-5 flex flex-wrap gap-2">{loans.map((l) => <Link key={l.id} href={`/dashboard/pay?loan=${l.id}`} aria-current={l.id === loan.id ? "page" : undefined} className={cn("rounded-full border px-4 py-2 text-sm font-medium", l.id === loan.id ? "border-ink bg-ink text-white" : "border-line bg-white text-ink")}>{l.reference}</Link>)}</nav>}
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card><CardTitle>Pay by card</CardTitle><PayForm key={loan.id} loanId={loan.id} nextKobo={Math.min(next, q.total)} overdueKobo={Math.min(q.total, due.filter((d) => d.late).reduce((t, d) => t + d.amount, 0))} settleKobo={q.total} savedKobo={q.interestSaved} /></Card>
        <div className="space-y-6">
          {va && <Card><CardTitle note="This account is yours. Transfers are applied to your loan when they arrive.">Pay by bank transfer</CardTitle><Details columns={1} items={[["Bank", va.bankName], ["Account number", <span key="n" className="tnum text-xl tracking-wider">{va.accountNumber}</span>], ["Account name", va.accountName]]} /></Card>}
          <Card><CardTitle>Settle today</CardTitle><dl className="tnum text-[15px]">{([["Principal", q.principal], ["Interest to today", q.interest], ["Fees", q.fees], ["Total to settle", q.total]] as const).map(([k, v]) => <div key={k} className="flex justify-between border-b border-line py-2.5 last:border-0"><dt>{k}</dt><dd className="font-medium text-ink">{formatNaira(v)}</dd></div>)}</dl></Card>
        </div>
      </div>
    </>
  );
}
