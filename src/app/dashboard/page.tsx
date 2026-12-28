import { ArrowRight } from "lucide-react";
import { Alert, Card, CardTitle, Empty, LinkButton, PageHeader, Stat, Status, TextLink } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { showDate } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";
import { customerOverview } from "@/server/services/overview";

export default async function Overview() {
  const { customer: c } = await requireCustomer();
  const [o, apps, notes] = await Promise.all([
    customerOverview(c), db.loanApplication.findMany({ where: { customerId: c.id, status: { notIn: ["DISBURSED", "CLOSED", "CANCELLED", "EXPIRED", "OFFER_DECLINED", "DECLINED"] } }, include: { product: true }, orderBy: { createdAt: "desc" }, take: 3 }),
    db.notification.findMany({ where: { customerId: c.id, channel: "IN_APP" }, orderBy: { createdAt: "desc" }, take: 4 }),
  ]);
  const verified = Boolean(c.verifiedBvnHash && c.verifiedNinHash && c.phoneVerificationStatus === "VERIFIED");
  const late = o.overdue.reduce((t, x) => t + x.amount, 0);
  return (
    <div className="space-y-6">
      <PageHeader title={`Hello, ${c.firstName}`} action={o.live.length ? <LinkButton href="/dashboard/pay">Make Payment</LinkButton> : <LinkButton href="/dashboard/apply">Apply for Loan</LinkButton>} />
      {late > 0 && <Alert tone="bad" title={`${formatNaira(late)} is overdue`}>Please pay as soon as you can. If that is difficult, <TextLink href="/dashboard/support">talk to us</TextLink> about an arrangement.</Alert>}
      {apps.map((a) => <Card key={a.id} className="flex flex-wrap items-center justify-between gap-4"><div><p className="flex flex-wrap items-center gap-3 font-semibold text-ink">{a.product.name}, {formatNaira(a.requestedKobo)}<Status value={a.status} /></p><p className="mt-1 text-[15px]">{a.status === "OFFER_ISSUED" ? "Your offer is ready to read and accept." : a.status === "INFORMATION_REQUIRED" ? "We need something from you to continue." : a.status === "DRAFT" ? "This application has not been submitted." : "We will let you know as soon as this moves on."}</p></div><LinkButton href={`/dashboard/applications/${a.id}`} variant={["OFFER_ISSUED", "INFORMATION_REQUIRED", "DRAFT"].includes(a.status) ? "primary" : "secondary"}>{a.status === "OFFER_ISSUED" ? "View my offer" : "View application"}<ArrowRight aria-hidden className="size-4" /></LinkButton></Card>)}
      <dl className="tnum grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Total Active Loan Balance" value={formatNaira(o.outstandingKobo)} href="/dashboard/loans" />
        <Stat label="Next Repayment Amount" value={o.next ? formatNaira(o.next.amount) : "None due"} href={o.next ? `/dashboard/pay?loan=${o.next.loanId}` : undefined} />
        <Stat label="Next Repayment Date" value={o.next ? showDate(o.next.due) : "None due"} />
        <Stat label="Available Eligible Loan Amount" value={o.eligible ? `Up to ${formatNaira(o.eligible)}` : "Not available"} note={o.eligible ? "Indicative, before a full assessment" : o.incomeVerified ? "Repay your current loan to borrow again" : "Add a statement or payslip so that we can confirm your income"} href={o.eligible ? "/dashboard/apply" : o.incomeVerified ? undefined : "/dashboard/documents"} />
        <Stat label="Total Amount Repaid" value={formatNaira(o.repaidKobo)} href="/dashboard/repayments" />
        <Stat label="Active Loan Count" value={o.live.length} />
      </dl>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardTitle>Account Verification Status</CardTitle><ul className="space-y-3">{([["BVN and NIN", verified], ["Phone number", c.phoneVerificationStatus === "VERIFIED"], ["Email address", Boolean(c.emailVerifiedAt)], ["Income", o.incomeVerified]] as const).map(([k, ok]) => <li key={k} className="flex items-center justify-between"><span>{k}</span><Status value={ok ? "VERIFIED" : "PENDING"} /></li>)}</ul></Card>
        <Card><CardTitle action={<TextLink href="/dashboard/notifications">See all</TextLink>}>Latest updates</CardTitle>{notes.length ? <ul className="divide-y divide-line">{notes.map((n) => <li key={n.id} className="py-3 first:pt-0"><p className="font-medium text-ink">{n.subject}</p><p className="text-sm text-muted">{showDate(n.createdAt)}</p></li>)}</ul> : <Empty title="No updates yet" />}</Card>
      </div>
    </div>
  );
}
