import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { ActionButton, ActionForm } from "@/components/form";
import { Upload } from "@/components/onboarding";
import { Alert, Card, CardTitle, Details, LinkButton, PageHeader, Status, Table, TextLink } from "@/components/ui";
import { LOAN_PURPOSES, productConfigSchema, termLabel } from "@/domain/config";
import { formatNaira, formatPercent } from "@/domain/money";
import { nextStates } from "@/domain/state-machine";
import { showDate, showTime } from "@/lib/format";
import { RELATIONSHIPS } from "@/lib/schemas";
import { statusMeta } from "@/lib/status";
import { dtoApplication } from "@/server/api/dto";
import { requireCustomer } from "@/server/page";
import { ownApplication } from "@/server/services/applications";
import { DOCUMENT_CATEGORIES } from "@/server/services/documents";

export const metadata: Metadata = { title: "My application" };
export default async function Application({ params }: { params: Promise<{ id: string }> }) {
  const { customer: c } = await requireCustomer();
  const raw = await ownApplication(c, (await params).id).catch(() => null);
  if (!raw) notFound();
  const a = dtoApplication(raw);
  const offer = a.offers.find((o) => o.status === "ISSUED" && o.expiresAt > new Date());
  const fees = (offer?.fees ?? []) as { label: string; amount: number; timing: string }[];
  const schedule = (offer?.schedule ?? []) as { number: number; dueDate: string; principal: number; interest: number; fees: number; total: number }[];
  const needsGuarantor = productConfigSchema.parse(raw.productVersion.config).requireGuarantor;
  const working = ["SUBMITTED", "CREDIT_ASSESSMENT", "OFFER_ACCEPTED", "DISBURSEMENT_PENDING"].includes(a.status);
  return (
    <div className="space-y-6">
      {working && <AutoRefresh />}
      <PageHeader title={`${a.product}, ${formatNaira(a.requestedKobo)}`} back={{ href: "/dashboard", label: "Overview" }} action={<Status value={a.status} />}>Application {a.reference}</PageHeader>
      {a.status === "DRAFT" && <Card className="space-y-4"><p>This application has been saved but not submitted.</p><ActionButton action={`/loan-applications/${a.id}/submit`} size="lg">Submit application</ActionButton></Card>}
      {["SUBMITTED", "CREDIT_ASSESSMENT"].includes(a.status) && <Alert tone="info" title="We are assessing your application">This usually takes a few seconds. This page updates by itself.</Alert>}
      {a.status === "MANUAL_REVIEW" && <Alert tone="info" title="A member of our team is reviewing your application">We will send you a message as soon as there is a decision. You do not need to do anything now.</Alert>}
      {a.status === "DECLINED" && <Card className="space-y-4"><CardTitle>We cannot offer you this loan right now</CardTitle><p>The main reasons were:</p><ul className="list-disc space-y-1.5 pl-5">{a.declineReasons.map((r) => <li key={r}>{r}</li>)}</ul><p>You can ask us to look again, or correct anything you think is wrong, by <TextLink href="/dashboard/support">contacting support</TextLink>.</p></Card>}
      {a.status === "INFORMATION_REQUIRED" && (
        <Card className="space-y-5"><CardTitle>We need something from you</CardTitle><p className="text-ink">{a.informationRequest}</p>
          {needsGuarantor && <><h3 className="font-semibold">Invite a guarantor</h3><p>They will get an email explaining the obligation and must agree themselves. They cannot see your financial details.</p>{a.guarantors.length > 0 && <ul className="space-y-2">{a.guarantors.map((g) => <li key={g.fullName} className="flex justify-between"><span>{g.fullName}</span><Status value={g.status} /></li>)}</ul>}<ActionForm action={`/loan-applications/${a.id}/guarantors`} schema="guarantorSchema" submit="Send invitation" submitLook={{ variant: "secondary" }} resetAfter success="Invitation sent." fields={[{ name: "fullName", label: "Full name", half: true }, { name: "relationship", label: "Relationship", type: "select", options: Object.entries(RELATIONSHIPS).map(([value, label]) => ({ value, label })), half: true }, { name: "email", label: "Email address", type: "email", half: true }, { name: "phone", label: "Phone number", type: "tel", half: true }]} /></>}
          <Upload categories={Object.entries(DOCUMENT_CATEGORIES).filter(([k]) => k !== "COMPLAINT_EVIDENCE").map(([value, label]) => ({ value, label }))} />
          <ActionButton action={`/loan-applications/${a.id}/respond`}>I have provided this</ActionButton>
        </Card>
      )}
      {offer && (
        <Card>
          <CardTitle note={`Open until ${showTime(offer.expiresAt)}`}>Your loan offer</CardTitle>
          {offer.principalKobo < a.requestedKobo && <Alert tone="warn" className="mb-5">You asked for {formatNaira(a.requestedKobo)}. We have offered the most that keeps your repayments affordable.</Alert>}
          <div className="tnum grid gap-x-10 lg:grid-cols-2">
            <div><p>You borrow</p><p className="text-4xl font-semibold tracking-tight text-ink">{formatNaira(offer.principalKobo)}</p><p className="mt-1">over {termLabel(offer.termKey)}</p></div>
            <dl className="mt-5 text-[15px] lg:mt-0">{([["Interest", formatNaira(offer.interestKobo)], ...fees.map((f) => [f.label + (f.timing === "DEDUCTED" ? ", taken from the payout" : ""), formatNaira(f.amount)]), ["You receive", formatNaira(offer.netDisbursementKobo)], ["Total you repay", formatNaira(offer.totalRepayableKobo)], ...(offer.aprBps ? [["Yearly cost of credit, all in", formatPercent(offer.aprBps)]] : []), ["Paid into", a.account ? `${a.account.bank}, ending ${a.account.last4}` : ""]] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b border-line py-2.5"><dt>{k}</dt><dd className="font-medium text-ink">{v}</dd></div>)}</dl>
          </div>
          <h3 className="mb-1 mt-6 font-semibold">Repayment schedule</h3>
          <Table caption="Repayment schedule" rows={schedule.map((s) => ({ ...s, id: s.number }))} columns={[{ label: "Payment", cell: (s) => s.number }, { label: "Due", cell: (s) => showDate(s.dueDate) }, { label: "Principal", right: true, cell: (s) => formatNaira(s.principal) }, { label: "Interest", right: true, cell: (s) => formatNaira(s.interest) }, { label: "Total", right: true, cell: (s) => <strong className="font-semibold text-ink">{formatNaira(s.total)}</strong> }]} />
          <div className="mt-6 rounded-xl bg-mist p-4 text-[15px]"><p className="font-semibold text-ink">Before you accept</p><ul className="mt-1.5 list-disc space-y-1 pl-5"><li>You can repay early, in part or in full, with no extra charge.</li><li>There is no late payment charge, but missed payments can be reported to credit bureaus.</li><li>Accepting signs your loan agreement electronically. You can download it straight away.</li></ul></div>
          <div className="mt-5"><ActionForm action={`/loan-offers/${offer.id}/accept`} submit="Accept offer" submitLook={{ size: "lg" }} fields={[{ name: "acceptTerms", label: "I have read these terms and accept the loan agreement", type: "check" }, { name: "confirmAccount", label: `Pay the loan into my account ending ${a.account?.last4 ?? ""}`, type: "check" }]} /></div>
          <div className="mt-4 flex flex-wrap gap-3 border-t border-line pt-4"><ActionButton action={`/loan-offers/${offer.id}/request-review`} variant="secondary" confirm="Ask for a review? This offer will close while we look at it again.">Request Review</ActionButton><ActionButton action={`/loan-offers/${offer.id}/decline`} variant="ghost" confirm="Decline this offer?">Decline</ActionButton></div>
        </Card>
      )}
      {a.loanId && <Card className="space-y-4">{["OFFER_ACCEPTED", "DISBURSEMENT_PENDING"].includes(a.status) ? <p>Your agreement is signed. We are arranging your payout and will message you when it arrives.</p> : a.status === "DISBURSEMENT_FAILED" ? <Alert tone="warn" title="Your payout did not go through">You have not been charged. Our team is looking into it and will try again or contact you.</Alert> : <p>This application became a loan.</p>}<LinkButton href={`/dashboard/loans/${a.loanId}`}>View my loan</LinkButton></Card>}
      <Card><CardTitle>Details</CardTitle><Details columns={3} items={[["Amount requested", formatNaira(a.requestedKobo)], ["Repay over", termLabel(a.termKey)], ["Purpose", LOAN_PURPOSES[a.purpose as keyof typeof LOAN_PURPOSES] ?? a.purpose], ["Pay into", a.account ? `${a.account.bank}, ending ${a.account.last4}` : null], ["Submitted", a.submittedAt ? showTime(a.submittedAt) : null]]} />
        <h3 className="mb-2 mt-6 font-semibold">Progress</h3><ol className="space-y-2 border-l-2 border-line pl-4 text-[15px]">{a.history.map((h, i) => <li key={i} className="flex flex-wrap justify-between gap-x-4"><span className="text-ink">{statusMeta(h.status).label}</span><time className="text-muted">{showTime(h.at)}</time></li>)}</ol>
        {nextStates("application", raw.status).includes("CANCELLED") && <div className="mt-6 border-t border-line pt-4"><ActionButton action={`/loan-applications/${a.id}/cancel`} variant="ghost" confirm="Cancel this application?">Cancel application</ActionButton></div>}
      </Card>
    </div>
  );
}
