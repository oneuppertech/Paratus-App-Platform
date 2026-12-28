import type { z } from "zod";
import type { Customer, LoanApplication } from "@/generated/prisma/client";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import { assessAffordability } from "@/domain/affordability";
import { productConfigSchema, termLabel, type EmploymentStatus, type ProductConfig } from "@/domain/config";
import { addDays, ageOn, daysBetween, fromDbDate, lagosToday, monthsBetween, nextMonthlyDay, toDbDate, type IsoDate } from "@/domain/dates";
import { customerReasons, decide, ENGINE_VERSION } from "@/domain/decision";
import { formatNaira, type Kobo } from "@/domain/money";
import { reconcileObligations, type SourcedObligation } from "@/domain/obligations";
import { buildSchedule, effectiveAnnualRateBps, FIRST_DUE_MAX_DAYS, FIRST_DUE_MIN_DAYS, priceLoan } from "@/domain/pricing";
import { assertTransition } from "@/domain/state-machine";
import type { StatementAnalysis } from "@/domain/statement";
import { newRef } from "@/lib/ref";
import type { applicationSchema, guarantorSchema } from "@/lib/schemas";
import { audit, SYSTEM, type Actor } from "../audit";
import { decrypt, encrypt, hashToken, newToken } from "../crypto";
import { db, json, lockApplication, withTx, type Tx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { call } from "../integrations";
import { enqueue } from "../jobs";
import { getHolidays, getPolicy, getSetting } from "../settings";
import { putFile } from "../storage";
import { agreementPdf, AGREEMENT_TEMPLATE_VERSION } from "./agreement";
import type { ClientInfo } from "./auth";
import { productByCode } from "./catalog";
import { hasComplianceHold, openCase, screenCustomer } from "./compliance";
import { storeGenerated } from "./documents";
import { appLink, notify, sendSecretEmail } from "./notify";
import { sandboxDebts } from "./onboarding";
import { openRiskWeight, raiseAlert } from "./risk";

const customerActor = (c: Customer, ip?: string): Actor => ({ id: c.userId ?? c.id, label: `Customer ${c.reference}`, ip });

/** The only way an application changes status: locked, checked against the state machine, recorded. */
export async function setStatus(tx: Tx, id: string, to: ApplicationStatus, actor: Actor, reason?: string): Promise<LoanApplication> {
  await lockApplication(tx, id);
  const app = await tx.loanApplication.findUniqueOrThrow({ where: { id } });
  assertTransition("application", app.status, to);
  await tx.applicationStatusHistory.create({ data: { applicationId: id, fromStatus: app.status, toStatus: to, actorId: actor.id, actorLabel: actor.label, reason } });
  return tx.loanApplication.update({ where: { id }, data: { status: to } });
}

const OPEN: ApplicationStatus[] = ["DRAFT", "SUBMITTED", "CREDIT_ASSESSMENT", "MANUAL_REVIEW", "INFORMATION_REQUIRED", "APPROVED", "OFFER_ISSUED", "OFFER_ACCEPTED", "DISBURSEMENT_PENDING", "DISBURSEMENT_FAILED"];

function assertOnboarded(c: Customer): void {
  if (c.onboardingStage !== "COMPLETED") throw conflict("Please finish setting up your account before applying.", "ONBOARDING_INCOMPLETE");
  if (c.accountStatus === "CLOSED") throw forbidden("This account is closed.");
}

export async function createApplication(c: Customer, i: z.output<typeof applicationSchema>, ip: string): Promise<LoanApplication> {
  assertOnboarded(c);
  const product = await productByCode(i.productCode);
  const { config } = product;
  const errors: Record<string, string> = {};
  if (i.amount < config.minAmountKobo || i.amount > config.maxAmountKobo) errors.amount = `Choose between ${formatNaira(config.minAmountKobo)} and ${formatNaira(config.maxAmountKobo)}`;
  if (i.amount % config.stepKobo !== 0) errors.amount = `Choose a multiple of ${formatNaira(config.stepKobo)}`;
  if (!config.terms.includes(i.term)) errors.term = "Choose a duration this product offers";
  const account = await db.bankAccount.findFirst({ where: { id: i.accountId, customerId: c.id, status: "VERIFIED" } });
  if (!account) errors.accountId = "Choose one of your verified accounts";
  const today = lagosToday();
  if (i.preferredRepaymentDate && config.repayment !== "BULLET") {
    const days = daysBetween(today, i.preferredRepaymentDate);
    if (days < FIRST_DUE_MIN_DAYS || days > FIRST_DUE_MAX_DAYS) errors.preferredRepaymentDate = `Choose a date between ${FIRST_DUE_MIN_DAYS} and ${FIRST_DUE_MAX_DAYS} days from today`;
  }
  if (Object.keys(errors).length) throw badRequest("Please check the highlighted fields.", errors);
  return withTx(async (tx) => {
    await tx.$queryRaw`SELECT id FROM customers WHERE id = ${c.id} FOR UPDATE`;
    if (await tx.loanApplication.findFirst({ where: { customerId: c.id, status: { in: OPEN } } })) throw conflict("You already have an application in progress. Please finish or cancel it first.", "APPLICATION_IN_PROGRESS");
    const app = await tx.loanApplication.create({
      data: {
        reference: newRef("PTA"), customerId: c.id, productId: product.id, productVersionId: product.versionId, requestedKobo: i.amount, termKey: i.term, purpose: i.purpose,
        preferredRepaymentDate: i.preferredRepaymentDate ? toDbDate(i.preferredRepaymentDate) : null, disbursementAccountId: i.accountId, declarationAt: new Date(),
        history: { create: { toStatus: "DRAFT", actorId: c.userId, actorLabel: `Customer ${c.reference}` } },
      },
    });
    await audit(tx, customerActor(c, ip), "application.created", "loan_application", app.id, { product: product.code, amountKobo: i.amount, term: i.term });
    return app;
  });
}

export async function ownApplication(c: Customer, id: string) {
  const app = await db.loanApplication.findFirst({ where: { id, customerId: c.id }, include: { product: true, productVersion: true, offers: { orderBy: { version: "desc" }, include: { agreement: true } }, history: { orderBy: { createdAt: "asc" } }, decisions: { orderBy: { createdAt: "desc" } }, guarantors: true, disbursementAccount: { include: { bank: true } }, loan: { select: { id: true } } } });
  if (!app) throw notFound("That application");
  return app;
}

export async function submitApplication(c: Customer, id: string, ip: string): Promise<LoanApplication> {
  assertOnboarded(c);
  await ownApplication(c, id);
  await withTx(async (tx) => {
    const app = await setStatus(tx, id, "SUBMITTED", customerActor(c, ip));
    await tx.loanApplication.update({ where: { id }, data: { submittedAt: new Date() } });
    const s = await getSetting("risk");
    const week = await tx.loanApplication.count({ where: { customerId: c.id, submittedAt: { gt: new Date(Date.now() - 7 * 86_400_000) } } });
    if (week >= s.velocityPerWeek) await raiseAlert(tx, c.id, "applicationVelocity", { submittedThisWeek: week });
    await notify(tx, c.id, "application.received", { reference: app.reference, amount: formatNaira(app.requestedKobo) });
    // Safety net: if the immediate assessment below is interrupted, the worker finishes it.
    await enqueue(tx, "application.assess", { id }, { runAt: new Date(Date.now() + 60_000), dedupeKey: `assess:${id}` });
    await audit(tx, customerActor(c, ip), "application.submitted", "loan_application", id);
  });
  await runAssessment(id);
  return db.loanApplication.findUniqueOrThrow({ where: { id } });
}

export async function cancelApplication(c: Customer, id: string, ip: string): Promise<void> {
  await ownApplication(c, id);
  await withTx(async (tx) => {
    await setStatus(tx, id, "CANCELLED", customerActor(c, ip), "Cancelled by customer");
    await tx.loan.updateMany({ where: { applicationId: id, status: "PENDING_DISBURSEMENT" }, data: { status: "CANCELLED" } });
    await audit(tx, customerActor(c, ip), "application.cancelled", "loan_application", id);
  });
}

// ── Assessment ──

const BUREAU_FRESH_DAYS = 30;

async function bureauReport(c: Customer, debts: Parameters<typeof sandboxDebts>[0]) {
  const fresh = await db.bureauReport.findFirst({ where: { customerId: c.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, include: { facilities: true } });
  if (fresh) return fresh;
  const consent = await db.consent.findFirst({ where: { customerId: c.id, type: "CREDIT_BUREAU", withdrawnAt: null }, orderBy: { createdAt: "desc" } });
  if (!consent) return null;
  const bvn = decrypt(c.bvnEnc!, "bvn");
  const r = await call("bureau", "report", (p) => p.fetchReport({ bvn, firstName: c.firstName, lastName: c.lastName, dateOfBirth: fromDbDate(c.dateOfBirth), consentReference: consent.id, sandbox: { bvn, debts: sandboxDebts(debts) } })).catch(() => null);
  if (!r) return null;
  return db.bureauReport.create({
    data: {
      customerId: c.id, provider: "bureau", providerRef: r.reference, consentId: consent.id, score: r.score, enquiries90d: r.enquiries90d,
      overdueCount: r.facilities.filter((f) => f.status === "OVERDUE").length, defaultCount: r.facilities.filter((f) => f.status === "DEFAULT").length,
      payloadEnc: encrypt(JSON.stringify(r), "bureau"), expiresAt: new Date(Date.now() + BUREAU_FRESH_DAYS * 86_400_000),
      facilities: { create: r.facilities.map((f) => ({ lenderName: f.lenderName, loanType: f.loanType, outstandingKobo: f.outstanding, repaymentKobo: f.repayment, status: f.status, daysPastDue: f.daysPastDue, openedAt: f.openedAt ? toDbDate(f.openedAt) : null, maturityDate: f.maturityDate ? toDbDate(f.maturityDate) : null })) },
    },
    include: { facilities: true },
  });
}

/** Gathers evidence, reconciles debts and applies the rules. Reads only; the caller saves the result. */
export async function evaluateApplication(id: string) {
  const app = await db.loanApplication.findUniqueOrThrow({ where: { id }, include: { productVersion: true, guarantors: true, customer: true } });
  const c = app.customer;
  const product = productConfigSchema.parse(app.productVersion.config);
  const [{ config: policy, version: policyVersion }, employment, incomes, declared, statementRow, loans, risk, hold, riskSettings] = await Promise.all([
    getPolicy(), db.employment.findFirst({ where: { customerId: c.id, current: true }, include: { employer: true } }), db.incomeRecord.findMany({ where: { customerId: c.id, current: true } }),
    db.externalObligation.findMany({ where: { customerId: c.id, current: true } }), db.statementImport.findFirst({ where: { customerId: c.id, status: "ANALYSED", createdAt: { gt: new Date(Date.now() - 90 * 86_400_000) } }, orderBy: { createdAt: "desc" } }),
    db.loan.findMany({ where: { customerId: c.id }, include: { instalments: { where: { superseded: false } }, productVersion: true } }), openRiskWeight(db, c.id), hasComplianceHold(c.id), getSetting("risk"),
  ]);
  const report = await bureauReport(c, declared);
  const statement = (statementRow?.analysis ?? null) as StatementAnalysis | null;
  const salary = incomes.find((i) => i.kind === "SALARY");
  const other = incomes.find((i) => i.kind === "OTHER");
  // Lending uses evidence only, and never more than the customer claimed. Unverified other income counts as zero.
  const verifiedSalary = salary?.verifiedKobo ? Math.min(salary.verifiedKobo, salary.declaredKobo) : 0;
  const verifiedOther = other?.verifiedKobo ? Math.min(other.verifiedKobo, other.declaredKobo) : 0;

  const obligations: SourcedObligation[] = [
    ...declared.map((o) => ({ source: "DECLARED" as const, lenderName: o.lenderName, loanType: o.loanType, outstanding: o.outstandingKobo, repayment: o.repaymentKobo, frequency: o.frequency as SourcedObligation["frequency"], status: o.status })),
    ...(report?.facilities ?? []).map((f) => ({ source: "BUREAU" as const, lenderName: f.lenderName, loanType: f.loanType, outstanding: f.outstandingKobo, repayment: f.repaymentKobo, frequency: "MONTHLY" as const, status: f.status })),
    ...(statement?.loanDebits ?? []).map((d) => ({ source: "STATEMENT" as const, lenderName: d.lenderName, outstanding: 0, repayment: d.monthly, frequency: "MONTHLY" as const })),
  ];
  const reconciliation = reconcileObligations(obligations, { toleranceBps: policy.reconciliationToleranceBps, materialityKobo: policy.undeclaredMaterialityKobo, bureauAvailable: report !== null });

  const live = loans.filter((l) => ["PENDING_DISBURSEMENT", "ACTIVE", "OVERDUE", "RESTRUCTURED"].includes(l.status));
  const factor = { BULLET: 1, MONTHLY: 1, BIWEEKLY: 26 / 12, WEEKLY: 52 / 12 };
  const internalMonthly = live.reduce((t, l) => {
    const due = l.instalments.map((n) => n.principalKobo + n.interestKobo + n.feesKobo - n.principalPaidKobo - n.interestPaidKobo - n.feesPaidKobo);
    return t + Math.ceil(Math.max(0, ...due) * factor[productConfigSchema.parse(l.productVersion.config).repayment]);
  }, 0);
  const affordability = assessAffordability({
    salary: verifiedSalary, otherIncome: verifiedOther, existingMonthlyDebt: reconciliation.externalMonthly + internalMonthly, employmentStatus: (employment?.status ?? "OTHER") as EmploymentStatus,
    requested: app.requestedKobo, term: app.termKey, product, policyMaxDtiBps: policy.maxDtiBps,
  });
  const today = lagosToday();
  const decision = decide({
    policy, product, affordability, reconciliation, requested: app.requestedKobo, age: ageOn(fromDbDate(c.dateOfBirth), today), employmentStatus: (employment?.status ?? "OTHER") as EmploymentStatus,
    employmentMonths: employment ? monthsBetween(fromDbDate(employment.startDate), today) : 0, employerApproved: employment?.employer?.approved ?? false, verifiedSalary, declaredSalary: salary?.declaredKobo ?? 0, statement,
    bureau: report ? { score: report.score, overdueCount: report.overdueCount, defaultCount: report.defaultCount, worstDaysPastDue: Math.max(0, ...report.facilities.map((f) => f.daysPastDue)) } : null,
    identityVerified: c.verifiedBvnHash !== null && c.verifiedNinHash !== null, phoneVerified: c.phoneVerificationStatus === "VERIFIED", accountRestricted: c.accountStatus !== "ACTIVE", complianceHold: hold,
    openRiskWeight: risk, riskHoldWeight: riskSettings.holdWeight, activeParatusLoans: live.length, guarantorAccepted: app.guarantors.some((g) => g.status === "ACCEPTED"),
    paratusHistory: { settled: loans.filter((l) => l.status === "SETTLED" || l.status === "CLOSED").length, everLate: loans.some((l) => l.instalments.some((n) => n.paidAt && n.paidAt.getTime() > n.dueDate.getTime() + 2 * 86_400_000) || l.status === "OVERDUE"), writtenOff: loans.some((l) => l.status === "WRITTEN_OFF") },
  });
  const row = {
    applicationId: id, engineVersion: ENGINE_VERSION, policyVersion, verifiedSalaryKobo: verifiedSalary, eligibleIncomeKobo: affordability.eligibleIncome, externalDebtKobo: reconciliation.externalMonthly, internalDebtKobo: internalMonthly,
    maxDebtKobo: affordability.maxMonthlyDebt, proposedRepaymentKobo: affordability.priced?.monthlyCommitment ?? affordability.requestedPriced.monthlyCommitment, currentDtiBps: affordability.currentDtiBps, projectedDtiBps: affordability.projectedDtiBps,
    maxEligibleKobo: affordability.maxPrincipal, recommendedKobo: decision.recommended, bureauScore: report?.score ?? null, score: decision.score, scoreBreakdown: json(decision.breakdown), rules: json(decision.rules),
    reconciliation: json(reconciliation.items), reconciliationStatus: reconciliation.status, outcome: decision.outcome, reasonCodes: decision.reasonCodes,
  };
  return { app, product, policy, decision, row };
}

/** Automated assessment. Safe to run twice: only an application waiting for assessment is touched. */
export async function runAssessment(id: string): Promise<void> {
  const started = await withTx(async (tx) => {
    await lockApplication(tx, id);
    const { status } = await tx.loanApplication.findUniqueOrThrow({ where: { id } });
    if (status === "SUBMITTED") await setStatus(tx, id, "CREDIT_ASSESSMENT", SYSTEM);
    return status === "SUBMITTED" || status === "CREDIT_ASSESSMENT";
  });
  if (!started) return;
  const pending = await db.loanApplication.findUniqueOrThrow({ where: { id }, select: { customerId: true } });
  await screenCustomer(pending.customerId);
  const { app, product, decision, row } = await evaluateApplication(id);
  await withTx(async (tx) => {
    await lockApplication(tx, id);
    if ((await tx.loanApplication.findUniqueOrThrow({ where: { id } })).status !== "CREDIT_ASSESSMENT") return;
    const saved = await tx.creditAssessment.create({ data: row });
    await tx.creditDecision.create({ data: { applicationId: id, assessmentId: saved.id, automated: true, outcome: decision.outcome, reasonCode: decision.reasonCodes[0], amountKobo: decision.recommended, decidedByName: `Decision engine ${ENGINE_VERSION}` } });
    if (decision.outcome === "APPROVE") {
      await setStatus(tx, id, "APPROVED", SYSTEM, decision.reasonCodes.join(", "));
      await issueOffer(tx, app, product, decision.recommended, SYSTEM);
    } else if (decision.outcome === "DECLINE") {
      await setStatus(tx, id, "DECLINED", SYSTEM, decision.reasonCodes.join(", "));
      await notify(tx, app.customerId, "application.declined", { reference: app.reference, reasons: customerReasons(decision.reasonCodes).join("\n") });
    } else {
      await setStatus(tx, id, "MANUAL_REVIEW", SYSTEM, decision.reasonCodes.join(", "));
      if (decision.outcome === "CONDITIONAL_APPROVAL") await requestInformation(tx, id, SYSTEM, "This product needs a guarantor. Please add someone who agrees to take on that responsibility.");
      else await notify(tx, app.customerId, "application.review", { reference: app.reference });
      // The customer sees only "under review"; nothing hints at a compliance referral.
      if (decision.outcome === "REFER_TO_COMPLIANCE") await openCase(tx, app.customerId, "OTHER", `Application ${app.reference} referred: ${decision.reasonCodes.join(", ")}`, "HIGH");
    }
    await audit(tx, SYSTEM, "credit.assessed", "loan_application", id, { outcome: decision.outcome, score: decision.score, reasons: decision.reasonCodes, policyVersion: row.policyVersion });
  });
}

async function requestInformation(tx: Tx, id: string, actor: Actor, request: string): Promise<void> {
  const app = await setStatus(tx, id, "INFORMATION_REQUIRED", actor, "Information requested");
  await tx.loanApplication.update({ where: { id }, data: { informationRequest: request } });
  await notify(tx, app.customerId, "application.info", { reference: app.reference, request });
}

export async function respondToRequest(c: Customer, id: string, ip: string): Promise<void> {
  const app = await ownApplication(c, id);
  if (app.status !== "INFORMATION_REQUIRED") throw conflict("There is nothing outstanding on this application.");
  const config = productConfigSchema.parse(app.productVersion.config);
  if (config.requireGuarantor && !app.guarantors.some((g) => g.status === "ACCEPTED")) throw badRequest("Your guarantor needs to accept before we can continue.");
  await withTx(async (tx) => {
    await setStatus(tx, id, "CREDIT_ASSESSMENT", customerActor(c, ip), "Customer responded");
    await tx.loanApplication.update({ where: { id }, data: { informationRequest: null } });
    await enqueue(tx, "application.assess", { id }, { runAt: new Date(Date.now() + 60_000) });
  });
  await runAssessment(id);
}

// ── Staff decisions ──

export const DECISION_REASONS = {
  APPROVE_VERIFIED: "Income and obligations verified", APPROVE_REDUCED: "Approved at an affordable lower amount", APPROVE_EXPLAINED: "Discrepancy explained and evidenced",
  DECLINE_AFFORDABILITY: "Not affordable", DECLINE_CREDIT_HISTORY: "Adverse credit history", DECLINE_INCOME: "Income could not be verified", DECLINE_OTHER: "Outside lending criteria",
  INFO_INCOME: "Income evidence needed", INFO_ADDRESS: "Address evidence needed", INFO_OTHER: "Other information needed", REFER_COMPLIANCE: "Refer to compliance", RECOMMEND: "Analyst recommendation",
} as const;
export type StaffDecision = "APPROVE" | "DECLINE" | "REQUEST_INFORMATION" | "RECOMMEND" | "ESCALATE_COMPLIANCE";

export async function staffDecision(actor: Actor & { id: string }, id: string, i: { decision: StaffDecision; reasonCode: string; note: string; amount?: Kobo; request?: string }): Promise<void> {
  const existing = await db.loanApplication.findUnique({ where: { id } });
  if (!existing) throw notFound("That application");
  if (existing.status !== "MANUAL_REVIEW") throw conflict("This application is not waiting for a decision.");
  const log = (tx: Tx, outcome: string, assessmentId?: string, amount?: Kobo) =>
    tx.creditDecision.create({ data: { applicationId: id, assessmentId, automated: false, outcome, reasonCode: i.reasonCode, note: i.note, amountKobo: amount, decidedById: actor.id, decidedByName: actor.label } });

  if (i.decision === "APPROVE") {
    if (!i.amount) throw badRequest("Enter the amount to approve.", { amount: "Enter an amount" });
    const amount = i.amount;
    const authority = await db.approvalAuthority.findMany({ where: { role: { users: { some: { userId: actor.id } } } } });
    const limit = Math.max(-1, ...authority.map((a) => a.maxAmountKobo ?? -1));
    if (limit < 0) throw forbidden("No approval limit has been confirmed for your role. Ask an administrator to set the delegation matrix.");
    if (amount > limit) throw forbidden(`This is above your approval limit of ${formatNaira(limit)}.`);
    // Always decide on today's facts, not on the assessment made when the application arrived.
    const { app, product, decision, row } = await evaluateApplication(id);
    const blocking = decision.rules.filter((r) => !r.passed && (r.action !== "REVIEW" || r.code === "INCOME_UNVERIFIED"));
    if (blocking.length) throw conflict(`Policy does not allow approval: ${blocking.map((r) => r.label.toLowerCase()).join("; ")} not met.`, "POLICY_BLOCKED");
    if (amount > row.maxEligibleKobo || amount > app.requestedKobo) throw badRequest(`The most that can be approved is ${formatNaira(Math.min(row.maxEligibleKobo, app.requestedKobo))}.`, { amount: "Lower this amount" });
    if (amount < product.minAmountKobo || amount % product.stepKobo) throw badRequest("Enter a valid amount for this product.", { amount: `At least ${formatNaira(product.minAmountKobo)}, in steps of ${formatNaira(product.stepKobo)}` });
    return withTx(async (tx) => {
      const saved = await tx.creditAssessment.create({ data: row });
      await log(tx, "APPROVE", saved.id, amount);
      await setStatus(tx, id, "APPROVED", actor, i.reasonCode);
      await issueOffer(tx, app, product, amount, actor);
      await audit(tx, actor, "credit.approved", "loan_application", id, { reasonCode: i.reasonCode, amountKobo: amount, overriddenFlags: decision.reasonCodes });
    });
  }
  await withTx(async (tx) => {
    await log(tx, i.decision, undefined, i.amount);
    if (i.decision === "DECLINE") {
      const app = await setStatus(tx, id, "DECLINED", actor, i.reasonCode);
      const reasons = { DECLINE_AFFORDABILITY: ["DTI_EXCEEDED"], DECLINE_CREDIT_HISTORY: ["BUREAU_SCORE_LOW"] }[i.reasonCode] ?? [];
      await notify(tx, app.customerId, "application.declined", { reference: app.reference, reasons: customerReasons(reasons).join("\n") });
    } else if (i.decision === "REQUEST_INFORMATION") {
      if (!i.request?.trim()) throw badRequest("Tell the customer what you need.", { request: "Enter what you need from the customer" });
      await requestInformation(tx, id, actor, i.request.trim());
    } else if (i.decision === "ESCALATE_COMPLIANCE") {
      const caseId = await openCase(tx, existing.customerId, "OTHER", `Application ${existing.reference} referred by credit.`, "HIGH");
      await tx.caseNote.create({ data: { caseId, authorId: actor.id, authorName: actor.label, action: "REFERRED", body: i.note } });
    }
    await audit(tx, actor, `credit.${i.decision.toLowerCase()}`, "loan_application", id, { reasonCode: i.reasonCode });
  });
}

/** Records income evidenced by payslip or employer confirmation, then refreshes the assessment. */
export async function verifyIncomeManually(actor: Actor, id: string, i: { amount: Kobo; method: "PAYSLIP_VERIFIED" | "EMPLOYER_VERIFIED"; note: string }): Promise<void> {
  const app = await db.loanApplication.findUnique({ where: { id } });
  if (!app || app.status !== "MANUAL_REVIEW") throw conflict("Income can only be updated while an application is under review.");
  await withTx(async (tx) => {
    await tx.incomeRecord.updateMany({ where: { customerId: app.customerId, current: true, kind: "SALARY" }, data: { verifiedKobo: i.amount, classification: i.method, evidence: i.note } });
    await tx.employment.updateMany({ where: { customerId: app.customerId, current: true }, data: { verificationStatus: "VERIFIED", verificationMethod: i.method } });
    await audit(tx, actor, "credit.income_verified", "loan_application", id, { method: i.method, amountKobo: i.amount });
  });
  await refreshAssessment(actor, id);
}
export async function refreshAssessment(actor: Actor, id: string): Promise<void> {
  const app = await db.loanApplication.findUnique({ where: { id } });
  if (!app || app.status !== "MANUAL_REVIEW") throw conflict("Only an application under review can be reassessed.");
  const { row } = await evaluateApplication(id);
  await withTx(async (tx) => {
    await tx.creditAssessment.create({ data: row });
    await audit(tx, actor, "credit.reassessed", "loan_application", id, { outcome: row.outcome, score: row.score });
  });
}

// ── Offers ──

export async function firstDueDate(tx: Tx, customerId: string, preferred: IsoDate | null, start: IsoDate): Promise<IsoDate> {
  const ok = (d: IsoDate) => daysBetween(start, d) >= FIRST_DUE_MIN_DAYS && daysBetween(start, d) <= FIRST_DUE_MAX_DAYS;
  if (preferred && ok(preferred)) return preferred;
  const e = await tx.employment.findFirst({ where: { customerId, current: true } });
  return nextMonthlyDay(addDays(start, FIRST_DUE_MIN_DAYS - 1), e?.salaryDay ?? 28);
}

async function issueOffer(tx: Tx, app: LoanApplication, product: ProductConfig, principal: Kobo, actor: Actor): Promise<void> {
  const [{ config: policy }, holidays] = await Promise.all([getPolicy(), getHolidays()]);
  const priced = priceLoan(product, principal, app.termKey);
  const start = lagosToday();
  const first = await firstDueDate(tx, app.customerId, app.preferredRepaymentDate ? fromDbDate(app.preferredRepaymentDate) : null, start);
  const schedule = buildSchedule(product, priced, app.termKey, { startDate: start, firstDueDate: first, convention: policy.dueDateConvention, holidays });
  const version = (await tx.loanOffer.count({ where: { applicationId: app.id } })) + 1;
  const expiresAt = new Date(Date.now() + product.offerValidityHours * 3_600_000);
  const offer = await tx.loanOffer.create({
    data: {
      applicationId: app.id, version, principalKobo: principal, interestKobo: priced.interest, feesKobo: priced.feesDeducted + priced.feesWithRepayment, totalRepayableKobo: priced.totalRepayable, netDisbursementKobo: priced.netDisbursement,
      termKey: app.termKey, aprBps: effectiveAnnualRateBps(priced.netDisbursement, start, schedule), fees: json(priced.fees), schedule: json(schedule), expiresAt,
    },
  });
  await setStatus(tx, app.id, "OFFER_ISSUED", actor);
  await enqueue(tx, "offer.expire", { id: offer.id }, { runAt: expiresAt, dedupeKey: `offer:${offer.id}` });
  await notify(tx, app.customerId, "offer.issued", { reference: app.reference, amount: formatNaira(principal), expires: expiresAt.toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) });
}

async function ownLiveOffer(c: Customer, offerId: string) {
  const offer = await db.loanOffer.findFirst({ where: { id: offerId, application: { customerId: c.id } }, include: { application: { include: { disbursementAccount: true, productVersion: true } } } });
  if (!offer) throw notFound("That offer");
  if (offer.status !== "ISSUED") throw conflict("This offer is no longer open.", "OFFER_CLOSED");
  if (offer.expiresAt < new Date()) throw conflict("This offer has expired. You are welcome to apply again.", "OFFER_EXPIRED");
  return offer;
}

export async function acceptOffer(c: Customer, offerId: string, client: ClientInfo): Promise<{ loanId: string }> {
  const offer = await ownLiveOffer(c, offerId);
  const account = offer.application.disbursementAccount;
  if (!account || account.status !== "VERIFIED") throw conflict("Your payout account needs to be verified first.");
  const now = new Date();
  const reference = newRef("PAG");
  const bytes = await agreementPdf({ reference, customer: c, application: offer.application, offer, company: await getSetting("company"), accountLast4: account.last4, accepted: { at: now, ip: client.ip } });
  const storageKey = await putFile(bytes);
  const { autoReleaseMaxKobo } = await getSetting("disbursement");
  return withTx(async (tx) => {
    const claimed = await tx.loanOffer.updateMany({ where: { id: offerId, status: "ISSUED", expiresAt: { gt: now } }, data: { status: "ACCEPTED", respondedAt: now, acceptance: json({ ip: client.ip, userAgent: client.userAgent, customerReference: c.reference, agreementReference: reference, offerVersion: offer.version }) } });
    if (claimed.count !== 1) throw conflict("This offer is no longer open.", "OFFER_CLOSED");
    await setStatus(tx, offer.applicationId, "OFFER_ACCEPTED", customerActor(c, client.ip));
    const doc = await storeGenerated(tx, c.id, `Loan agreement ${reference}.pdf`, bytes, storageKey);
    await tx.loanAgreement.create({ data: { reference, offerId, templateVersion: AGREEMENT_TEMPLATE_VERSION, documentId: doc.id, sha256: doc.sha256, acceptedAt: now } });
    const loan = await tx.loan.create({ data: { reference: newRef("PLN"), applicationId: offer.applicationId, customerId: c.id, productVersionId: offer.application.productVersionId, principalKobo: offer.principalKobo } });
    await setStatus(tx, offer.applicationId, "DISBURSEMENT_PENDING", SYSTEM);
    const auto = offer.netDisbursementKobo <= autoReleaseMaxKobo;
    const d = await tx.disbursement.create({ data: { loanId: loan.id, attempt: 1, idempotencyKey: `${loan.reference}-1`, amountKobo: offer.netDisbursementKobo, bankAccountId: account.id, status: auto ? "QUEUED" : "PENDING" } });
    if (auto) await enqueue(tx, "disbursement.submit", { id: d.id }, { dedupeKey: `disburse:${d.id}` });
    await notify(tx, c.id, "agreement.accepted", { reference });
    await audit(tx, customerActor(c, client.ip), "offer.accepted", "loan_offer", offerId, { agreement: reference, sha256: doc.sha256, autoRelease: auto });
    return { loanId: loan.id };
  });
}

export async function closeOffer(c: Customer, offerId: string, action: "DECLINE" | "REVIEW", ip: string): Promise<void> {
  const offer = await ownLiveOffer(c, offerId);
  await withTx(async (tx) => {
    const claimed = await tx.loanOffer.updateMany({ where: { id: offerId, status: "ISSUED" }, data: { status: action === "DECLINE" ? "DECLINED" : "SUPERSEDED", respondedAt: new Date() } });
    if (claimed.count !== 1) throw conflict("This offer is no longer open.", "OFFER_CLOSED");
    await setStatus(tx, offer.applicationId, action === "DECLINE" ? "OFFER_DECLINED" : "MANUAL_REVIEW", customerActor(c, ip), action === "REVIEW" ? "Customer asked for a review of the offer" : undefined);
    await audit(tx, customerActor(c, ip), action === "DECLINE" ? "offer.declined" : "offer.review_requested", "loan_offer", offerId);
  });
}

export async function expireOffer(offerId: string): Promise<void> {
  await withTx(async (tx) => {
    const claimed = await tx.loanOffer.updateMany({ where: { id: offerId, status: "ISSUED", expiresAt: { lte: new Date() } }, data: { status: "EXPIRED" } });
    if (!claimed.count) return;
    const offer = await tx.loanOffer.findUniqueOrThrow({ where: { id: offerId } });
    const app = await setStatus(tx, offer.applicationId, "EXPIRED", SYSTEM, "Offer expired");
    await notify(tx, app.customerId, "offer.expired", { reference: app.reference });
  });
}

// ── Guarantors: nobody becomes one without agreeing for themselves ──

export async function inviteGuarantor(c: Customer, applicationId: string, i: z.output<typeof guarantorSchema>, ip: string): Promise<void> {
  const app = await ownApplication(c, applicationId);
  if (app.status !== "INFORMATION_REQUIRED" || !productConfigSchema.parse(app.productVersion.config).requireGuarantor) throw conflict("This application does not need a guarantor right now.");
  if (i.phone === c.phone || i.email === c.email) throw badRequest("Your guarantor must be someone else.", { email: "Use your guarantor's own email" });
  if (app.guarantors.filter((g) => g.status !== "DECLINED").length >= 2) throw conflict("You have already invited a guarantor. Please wait for their response.");
  const token = newToken();
  await withTx(async (tx) => {
    await tx.guarantor.create({ data: { ...i, applicationId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 7 * 86_400_000) } });
    await audit(tx, customerActor(c, ip), "guarantor.invited", "loan_application", applicationId);
  });
  await sendSecretEmail(i.email, "guarantor.invite", { customer: `${c.firstName} ${c.lastName}`, guarantor: i.fullName, link: appLink(`/guarantor?token=${token}`) });
}
export async function guarantorInvitation(token: string) {
  const g = await db.guarantor.findUnique({ where: { tokenHash: hashToken(token) }, include: { application: { include: { customer: true, product: true } } } });
  if (!g || g.status !== "INVITED" || g.expiresAt < new Date()) throw notFound("That invitation");
  const { application: a } = g;
  return { id: g.id, guarantor: g.fullName, customer: `${a.customer.firstName} ${a.customer.lastName}`, product: a.product.name, amount: formatNaira(a.requestedKobo), term: termLabel(a.termKey) };
}
export async function respondAsGuarantor(token: string, accept: boolean, client: ClientInfo): Promise<void> {
  const g = await guarantorInvitation(token);
  await withTx(async (tx) => {
    const n = await tx.guarantor.updateMany({ where: { id: g.id, status: "INVITED" }, data: { status: accept ? "ACCEPTED" : "DECLINED", respondedAt: new Date(), acceptance: json({ ip: client.ip, userAgent: client.userAgent, wordingVersion: "draft-1.0" }) } });
    if (n.count !== 1) throw conflict("This invitation has already been answered.");
    await audit(tx, { id: null, label: `Guarantor ${g.guarantor}`, ip: client.ip }, accept ? "guarantor.accepted" : "guarantor.declined", "guarantor", g.id);
  });
}
