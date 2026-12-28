import type { Metadata } from "next";
import { Check, X } from "lucide-react";
import { notFound } from "next/navigation";
import { Gauge } from "@/components/calculator/gauge";
import { DecisionPanel } from "@/components/decision";
import { ActionButton, ActionDialog } from "@/components/form";
import { Alert, Badge, Card, CardTitle, Details, PageHeader, Status, Table, TextLink } from "@/components/ui";
import { LOAN_PURPOSES, LOAN_TYPES, productConfigSchema, termLabel } from "@/domain/config";
import { ageOn, fromDbDate, lagosToday } from "@/domain/dates";
import type { RuleResult, ScoreLine } from "@/domain/decision";
import { formatNaira, formatPercent } from "@/domain/money";
import type { ReconciledItem } from "@/domain/obligations";
import { priceLoan } from "@/domain/pricing";
import type { StatementAnalysis } from "@/domain/statement";
import { showDate, showTime } from "@/lib/format";
import { statusMeta, words } from "@/lib/status";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";
import { DECISION_REASONS } from "@/server/services/applications";

export const metadata: Metadata = { title: "Credit workspace" };
export default async function Workspace({ params }: { params: Promise<{ id: string }> }) {
  const u = await requireAdmin("applications.view");
  const a = await db.loanApplication.findUnique({ where: { id: (await params).id }, include: { customer: { include: { addresses: { where: { current: true } }, employments: { where: { current: true } }, incomes: { where: { current: true } } } }, product: true, productVersion: true, assessments: { orderBy: { createdAt: "desc" }, take: 1 }, decisions: { orderBy: { createdAt: "desc" } }, offers: { orderBy: { version: "desc" } }, history: { orderBy: { createdAt: "asc" } }, guarantors: true, loan: true } });
  if (!a) notFound();
  const c = a.customer, e = c.employments[0], x = a.assessments[0];
  const [bureau, statement, past, limits] = await Promise.all([db.bureauReport.findFirst({ where: { customerId: c.id }, orderBy: { createdAt: "desc" }, include: { facilities: true } }), db.statementImport.findFirst({ where: { customerId: c.id, status: "ANALYSED" }, orderBy: { createdAt: "desc" } }), db.loan.findMany({ where: { customerId: c.id, NOT: { applicationId: a.id } }, orderBy: { createdAt: "desc" } }), db.approvalAuthority.findMany({ where: { role: { users: { some: { userId: u.id } } } } })]);
  const s = statement?.analysis as StatementAnalysis | null | undefined;
  const config = productConfigSchema.parse(a.productVersion.config);
  const priced = config.terms.includes(a.termKey) ? priceLoan(config, x?.recommendedKobo || a.requestedKobo, a.termKey) : null;
  const rules = (x?.rules ?? []) as unknown as RuleResult[], score = (x?.scoreBreakdown ?? []) as unknown as ScoreLine[], recon = (x?.reconciliation ?? []) as unknown as ReconciledItem[];
  const salary = c.incomes.find((i) => i.kind === "SALARY");
  const limit = Math.max(-1, ...limits.map((l) => l.maxAmountKobo ?? -1));
  const review = a.status === "MANUAL_REVIEW";
  // Officers without compliance access see that a referral exists, never its subject.
  const shown = rules.filter((r) => r.action !== "COMPLIANCE" || u.permissions.has("compliance.view"));
  const hidden = rules.some((r) => r.action === "COMPLIANCE" && !r.passed) && !u.permissions.has("compliance.view");
  return (
    <div className="space-y-6">
      <PageHeader title={`${c.firstName} ${c.lastName}, ${formatNaira(a.requestedKobo)}`} back={{ href: "/admin/credit", label: "Credit assessment" }} action={<Status value={a.status} />}>{a.reference}, {a.product.name} over {termLabel(a.termKey)}</PageHeader>
      {hidden && <Alert tone="warn" title="Compliance has a check open">This application cannot be approved until compliance finishes. Do not mention this to the customer.</Alert>}
      <div className="grid items-start gap-6 xl:grid-cols-[1.7fr_1fr]">
        <div className="min-w-0 space-y-6">
          {x && <Card><CardTitle action={<Status value={x.outcome} />} note={`Assessed ${showTime(x.createdAt)}, policy version ${x.policyVersion}`}>Affordability</CardTitle>{x.eligibleIncomeKobo === 0 ? <Alert tone="warn">No income has been verified, so affordability cannot be worked out yet.</Alert> : <Gauge income={x.eligibleIncomeKobo} limitPercent={x.eligibleIncomeKobo ? Math.round((x.maxDebtKobo / x.eligibleIncomeKobo) * 10_000) / 100 : 25} existing={x.externalDebtKobo + x.internalDebtKobo} added={x.proposedRepaymentKobo} />}<div className="mt-5"><Details columns={3} items={[["Verified salary", formatNaira(x.verifiedSalaryKobo)], ["Declared salary", salary ? formatNaira(salary.declaredKobo) : null], ["Income evidence", words(salary?.classification ?? "")], ["Repayments elsewhere", formatNaira(x.externalDebtKobo)], ["Paratus repayments", formatNaira(x.internalDebtKobo)], ["Current DTI", formatPercent(x.currentDtiBps)], ["Projected DTI", formatPercent(x.projectedDtiBps)], ["Most the policy allows", formatNaira(x.maxEligibleKobo)], ["Recommended", formatNaira(x.recommendedKobo)]]} /></div></Card>}
          <Card><CardTitle>Policy rules</CardTitle><ul className="divide-y divide-line">{shown.map((r) => <li key={r.code} className="flex items-start gap-3 py-2.5 text-[15px]">{r.passed ? <Check aria-label="Passed" className="mt-0.5 size-5 shrink-0 text-good" /> : <X aria-label="Not met" className="mt-0.5 size-5 shrink-0 text-brand" />}<span className="flex-1"><span className="font-medium text-ink">{r.label}</span><span className="block text-muted">{r.detail}</span></span>{!r.passed && <Badge tone={r.action === "DECLINE" ? "bad" : "warn"}>{r.action === "DECLINE" ? "Must decline" : r.action === "COMPLIANCE" ? "Compliance" : "Needs review"}</Badge>}</li>)}</ul></Card>
          <Card><CardTitle action={x && <Badge tone={x.reconciliationStatus === "MATCHED" ? "good" : "warn"}>{words(x.reconciliationStatus)}</Badge>} note="Declared, bureau and bank statement evidence, combined. The highest figure is used.">Existing obligations</CardTitle><Table caption="Obligations" empty="No obligations found by any source" rows={recon.map((r, i) => ({ ...r, id: i }))} columns={[{ label: "Lender", cell: (r) => r.lenderName }, { label: "Found in", cell: (r) => r.sources.map((y) => words(y)).join(", ") }, { label: "Monthly", right: true, cell: (r) => formatNaira(r.monthly) }, { label: "Outstanding", right: true, cell: (r) => formatNaira(r.outstanding) }, { label: "Finding", cell: (r) => <Badge tone={r.finding === "MATCHED" ? "good" : r.finding === "UNDECLARED" ? "bad" : "warn"}>{words(r.finding)}</Badge> }]} /></Card>
          <Card><CardTitle note={bureau ? `Obtained ${showTime(bureau.createdAt)}` : undefined}>Credit bureau</CardTitle>{bureau ? <><Details columns={3} items={[["Score", bureau.score ?? "No score"], ["Overdue", bureau.overdueCount], ["Defaults", bureau.defaultCount], ["Enquiries in 90 days", bureau.enquiries90d]]} /><div className="mt-4"><Table caption="Facilities" empty="No facilities on file" rows={bureau.facilities} columns={[{ label: "Lender", cell: (f) => f.lenderName }, { label: "Type", cell: (f) => LOAN_TYPES[f.loanType as keyof typeof LOAN_TYPES] ?? f.loanType }, { label: "Outstanding", right: true, cell: (f) => formatNaira(f.outstandingKobo) }, { label: "Monthly", right: true, cell: (f) => formatNaira(f.repaymentKobo) }, { label: "Days late", right: true, cell: (f) => f.daysPastDue }, { label: "Status", cell: (f) => <Status value={f.status} /> }]} /></div></> : <p>No report is on file.</p>}</Card>
          {s && <Card><CardTitle note={`${showDate(s.from)} to ${showDate(s.to)}`}>Bank statement</CardTitle><Details columns={3} items={[["Salary months found", s.salaryMonths], ["Average salary", formatNaira(s.averageSalary)], ["Salary variation", formatPercent(s.salaryVolatilityBps)], ["Loan repayments", s.loanDebits.map((d) => `${d.lenderName} ${formatNaira(d.monthly)}`).join(", ") || "None"]]} /></Card>}
          <Card><CardTitle action={<TextLink href={`/admin/customers/${c.id}`}>Full record</TextLink>}>Customer</CardTitle><Details columns={3} items={[["Age", ageOn(fromDbDate(c.dateOfBirth), lagosToday())], ["KYC", <Status key="k" value={c.kycStatus} />], ["State", c.addresses[0]?.state], ["Employer", e?.employerName], ["Job title", e?.jobTitle], ["In job since", e ? showDate(e.startDate) : null], ["Purpose", LOAN_PURPOSES[a.purpose as keyof typeof LOAN_PURPOSES]], ["Previous loans", past.length ? past.map((l) => `${l.reference} (${statusMeta(l.status).label.toLowerCase()})`).join(", ") : "None"], ["Guarantors", a.guarantors.map((g) => `${g.fullName}, ${words(g.status).toLowerCase()}`).join("; ") || "None"]]} /></Card>
          <Card><CardTitle>Decisions and history</CardTitle><Table caption="Decisions" empty="No decisions yet" rows={a.decisions} columns={[{ label: "When", cell: (d) => showTime(d.createdAt) }, { label: "By", cell: (d) => d.automated ? "Rules engine" : d.decidedByName }, { label: "Outcome", cell: (d) => words(d.outcome) }, { label: "Reason", cell: (d) => DECISION_REASONS[d.reasonCode as keyof typeof DECISION_REASONS] ?? words(d.reasonCode) }, { label: "Note", cell: (d) => <span className="block max-w-xs whitespace-normal">{d.note}</span> }]} /><ol className="mt-5 space-y-1.5 border-l-2 border-line pl-4 text-sm">{a.history.map((h) => <li key={h.id} className="flex flex-wrap justify-between gap-x-4"><span className="text-ink">{statusMeta(h.toStatus).label}</span><span className="text-muted">{h.actorLabel}, {showTime(h.createdAt)}</span></li>)}</ol></Card>
        </div>
        <div className="space-y-6 xl:sticky xl:top-6">
          <Card><CardTitle>Decision</CardTitle>{review && (u.permissions.has("credit.review") || u.permissions.has("credit.decide")) ? <DecisionPanel key={a.decisions.length} id={a.id} canDecide={u.permissions.has("credit.decide")} limitKobo={limit} maxKobo={Math.min(x?.maxEligibleKobo ?? 0, a.requestedKobo)} recommendedKobo={x?.recommendedKobo ?? 0} reasons={DECISION_REASONS} /> : <p>{review ? "You can view this application but not decide it." : `No decision is needed. Status: ${statusMeta(a.status).label.toLowerCase()}.`}</p>}
            {review && u.permissions.has("credit.review") && <div className="mt-5 flex flex-wrap gap-2 border-t border-line pt-4"><ActionButton action={`/credit-assessment/${a.id}/evaluate`} variant="secondary" size="sm">Reassess</ActionButton><ActionDialog trigger="Record verified income" title="Record verified income" intro="Use a payslip or written employer confirmation. The application is reassessed." look={{ variant: "secondary", size: "sm" }} action={`/credit-assessment/${a.id}/income`} submit="Save and reassess" fields={[{ name: "amount", label: "Verified net monthly salary", type: "money" }, { name: "method", label: "Evidence", type: "select", options: [{ value: "PAYSLIP_VERIFIED", label: "Payslip" }, { value: "EMPLOYER_VERIFIED", label: "Employer confirmation" }] }, { name: "note", label: "What did you check?", type: "textarea" }]} /></div>}
          </Card>
          {priced && <Card><CardTitle note={`At ${formatNaira(priced.principal)} over ${termLabel(a.termKey)}`}>Proposed loan</CardTitle><Details items={[["Interest", formatNaira(priced.interest)], ["Fees", formatNaira(priced.fees.reduce((t, f) => t + f.amount, 0))], ["Payout", formatNaira(priced.netDisbursement)], ["Total to repay", formatNaira(priced.totalRepayable)], ["Monthly commitment", formatNaira(priced.monthlyCommitment)]]} /></Card>}
          {x && <Card><CardTitle action={<span className="tnum text-2xl font-semibold text-ink">{x.score}<span className="text-base font-normal text-muted">/100</span></span>} note="A transparent points framework, not a validated statistical model.">Score</CardTitle><ul className="space-y-3">{score.map((l) => <li key={l.category} className="text-[15px]"><p className="flex justify-between"><span className="text-ink">{l.category}</span><span className="tnum">{l.score}/{l.max}</span></p><div aria-hidden className="mt-1 h-1.5 rounded-full bg-line"><div className="h-full rounded-full bg-ink" style={{ width: `${l.max ? (l.score / l.max) * 100 : 0}%` }} /></div><p className="mt-1 text-sm text-muted">{l.note}</p></li>)}</ul></Card>}
        </div>
      </div>
    </div>
  );
}
