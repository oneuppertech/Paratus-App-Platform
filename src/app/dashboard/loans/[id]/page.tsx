import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { Alert, Card, CardTitle, LinkButton, PageHeader, Stat, Status, Table, TextLink } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { showDate, showTime } from "@/lib/format";
import { one, requireCustomer, type Search } from "@/server/page";
import { getOwnLoan } from "@/server/services/loans";

export const metadata: Metadata = { title: "My loan" };
export default async function LoanPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  const { customer: c } = await requireCustomer();
  const l = await getOwnLoan(c, (await params).id).catch(() => null);
  if (!l) notFound();
  const doc = l.application.offers[0]?.agreement?.documentId;
  const live = ["ACTIVE", "OVERDUE", "RESTRUCTURED", "WRITTEN_OFF"].includes(l.status);
  const ref = one((await searchParams).payment);
  const recent = l.payments.find((p) => p.reference === ref);
  const failed = l.status === "PENDING_DISBURSEMENT" && l.disbursements[0]?.status === "FAILED";
  return (
    <div className="space-y-6">
      {(l.status === "PENDING_DISBURSEMENT" || recent?.status === "PENDING") && <AutoRefresh />}
      <PageHeader title={l.application.product.name} back={{ href: "/dashboard/loans", label: "My loans" }} action={<Status value={l.status} />}>{l.reference}</PageHeader>
      {recent && <Alert live tone={recent.status === "SUCCESSFUL" ? "good" : recent.status === "FAILED" ? "bad" : "info"} title={recent.status === "SUCCESSFUL" ? "Payment received" : recent.status === "FAILED" ? "Payment not completed" : "Checking your payment"}>{recent.status === "SUCCESSFUL" ? `${formatNaira(recent.amountKobo)} has been applied to your loan. Reference ${recent.reference}.` : recent.status === "FAILED" ? "Your bank did not complete the payment. Your loan balance has not changed." : "We are confirming with the payment provider. This page updates by itself."}</Alert>}
      {l.status === "PENDING_DISBURSEMENT" && (failed ? <Alert tone="warn" title="Your payout did not go through">You have not been charged. Our team is looking into it.</Alert> : <Alert tone="info" title="Your payout is on its way">Repayment dates are confirmed when the money reaches your account.</Alert>)}
      {l.status !== "PENDING_DISBURSEMENT" && <dl className="tnum grid gap-4 sm:grid-cols-3"><Stat label="Total outstanding" value={formatNaira(l.outstandingPrincipalKobo + l.outstandingInterestKobo + l.outstandingFeesKobo)} /><Stat label="Outstanding principal" value={formatNaira(l.outstandingPrincipalKobo)} note={`of ${formatNaira(l.principalKobo)}`} /><Stat label="Interest due to date" value={formatNaira(l.outstandingInterestKobo)} />{l.creditBalanceKobo > 0 && <Stat label="Credit on your loan" value={formatNaira(l.creditBalanceKobo)} />}</dl>}
      <div className="no-print flex flex-wrap gap-3">{live && <LinkButton href={`/dashboard/pay?loan=${l.id}`}>Make Payment</LinkButton>}{doc && <a href={`/api/v1/documents/${doc}`} className="inline-flex min-h-11 items-center rounded-[10px] border border-[#cfc8c8] bg-white px-5 font-semibold text-ink hover:border-ink">Download agreement</a>}</div>
      <Card><CardTitle>Repayment schedule</CardTitle><Table caption="Repayment schedule" empty="Your schedule appears once the loan is paid out" rows={l.instalments.filter((i) => !i.superseded)} columns={[{ label: "Payment", cell: (i) => i.number }, { label: "Due", cell: (i) => showDate(i.dueDate) }, { label: "Principal", right: true, cell: (i) => formatNaira(i.principalKobo) }, { label: "Interest", right: true, cell: (i) => formatNaira(i.interestKobo) }, { label: "Total", right: true, cell: (i) => formatNaira(i.principalKobo + i.interestKobo + i.feesKobo) }, { label: "Paid", right: true, cell: (i) => formatNaira(i.principalPaidKobo + i.interestPaidKobo + i.feesPaidKobo) }, { label: "Status", cell: (i) => <Status value={i.status} /> }]} /></Card>
      <Card><CardTitle action={<TextLink href="/dashboard/repayments">All repayments</TextLink>}>Loan activity</CardTitle><Table caption="Loan activity" rows={l.transactions} columns={[{ label: "Date", cell: (t) => showTime(t.createdAt) }, { label: "What happened", cell: (t) => t.description }, { label: "Amount", right: true, cell: (t) => formatNaira(t.amountKobo) }]} /></Card>
    </div>
  );
}
