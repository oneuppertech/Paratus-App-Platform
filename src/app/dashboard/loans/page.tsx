import type { Metadata } from "next";
import { Card, CardTitle, Empty, LinkButton, PageHeader, Status, Table, TextLink } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { showDate } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";

export const metadata: Metadata = { title: "My loans" };
export default async function Loans() {
  const { customer: c } = await requireCustomer();
  const [loans, apps] = await Promise.all([
    db.loan.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" }, include: { application: { include: { product: true, offers: { where: { status: "ACCEPTED" }, include: { agreement: true } } } }, instalments: { where: { superseded: false, status: { not: "PAID" } }, orderBy: { number: "asc" }, take: 1 } } }),
    db.loanApplication.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" }, include: { product: true }, take: 50 }),
  ]);
  return (
    <div className="space-y-6">
      <PageHeader title="My loans" action={<LinkButton href="/dashboard/apply">Apply for Loan</LinkButton>} />
      {!loans.length && <Empty title="You have no loans yet">Loans appear here once you accept an offer.</Empty>}
      {loans.map((l) => {
        const next = l.instalments[0];
        const doc = l.application.offers[0]?.agreement?.documentId;
        const live = ["ACTIVE", "OVERDUE", "RESTRUCTURED"].includes(l.status);
        return (
          <Card key={l.id}>
            <CardTitle action={<Status value={l.status} />} note={l.reference}>{l.application.product.name}</CardTitle>
            <dl className="tnum grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">{([["Principal", formatNaira(l.principalKobo)], ["Outstanding principal", formatNaira(l.outstandingPrincipalKobo)], ["Accrued interest", formatNaira(l.outstandingInterestKobo)], ["Total outstanding", formatNaira(l.outstandingPrincipalKobo + l.outstandingInterestKobo + l.outstandingFeesKobo)], ["Next repayment", live && next ? formatNaira(next.principalKobo + next.interestKobo + next.feesKobo - next.principalPaidKobo - next.interestPaidKobo - next.feesPaidKobo) : "None"], ["Due", live && next ? showDate(next.dueDate) : "None"], ["Maturity date", l.maturityDate ? showDate(l.maturityDate) : "Set at payout"]] as const).map(([k, v]) => <div key={k}><dt className="text-sm text-muted">{k}</dt><dd className="mt-0.5 font-medium text-ink">{v}</dd></div>)}</dl>
            <div className="mt-5 flex flex-wrap gap-3"><LinkButton href={`/dashboard/loans/${l.id}`} variant="secondary">View schedule</LinkButton>{live && <LinkButton href={`/dashboard/pay?loan=${l.id}`}>Make Payment</LinkButton>}{doc && <a href={`/api/v1/documents/${doc}`} className="inline-flex min-h-11 items-center px-3 font-medium text-brand underline underline-offset-3">Download agreement</a>}</div>
          </Card>
        );
      })}
      {apps.length > 0 && <Card><CardTitle>Applications</CardTitle><Table caption="Applications" rows={apps} columns={[{ label: "Reference", cell: (a) => <TextLink href={`/dashboard/applications/${a.id}`}>{a.reference}</TextLink> }, { label: "Product", cell: (a) => a.product.name }, { label: "Amount", right: true, cell: (a) => formatNaira(a.requestedKobo) }, { label: "Started", cell: (a) => showDate(a.createdAt) }, { label: "Status", cell: (a) => <Status value={a.status} /> }]} /></Card>}
    </div>
  );
}
