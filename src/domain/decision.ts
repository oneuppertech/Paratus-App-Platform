import type { AffordabilityResult } from "./affordability";
import { EMPLOYMENT_STATUS, type CreditPolicy, type EmploymentStatus, type ProductConfig } from "./config";
import { formatNaira, formatPercent, type Kobo } from "./money";
import type { Reconciliation } from "./obligations";
import type { StatementAnalysis } from "./statement";

export const ENGINE_VERSION = "rules-1.0.0";

export interface DecisionInput {
  policy: CreditPolicy;
  product: ProductConfig;
  affordability: AffordabilityResult;
  reconciliation: Reconciliation;
  requested: Kobo;
  age: number;
  employmentStatus: EmploymentStatus;
  employmentMonths: number;
  employerApproved: boolean;
  verifiedSalary: Kobo;
  declaredSalary: Kobo;
  statement: StatementAnalysis | null;
  bureau: { score: number | null; overdueCount: number; defaultCount: number; worstDaysPastDue: number } | null;
  identityVerified: boolean;
  phoneVerified: boolean;
  accountRestricted: boolean;
  complianceHold: boolean;
  openRiskWeight: number;
  riskHoldWeight: number;
  activeParatusLoans: number;
  guarantorAccepted?: boolean;
  paratusHistory: { settled: number; everLate: boolean; writtenOff: boolean };
}

export type RuleAction = "DECLINE" | "REVIEW" | "COMPLIANCE";
export interface RuleResult { code: string; label: string; passed: boolean; action: RuleAction; detail: string }
export type Outcome = "APPROVE" | "CONDITIONAL_APPROVAL" | "MANUAL_REVIEW" | "DECLINE" | "REFER_TO_COMPLIANCE";
export interface ScoreLine { category: string; score: number; max: number; note: string }
export interface Decision {
  outcome: Outcome;
  score: number;
  band: "LOW" | "STANDARD" | "ELEVATED" | "HIGH";
  breakdown: ScoreLine[];
  rules: RuleResult[];
  reasonCodes: string[];
  recommended: Kobo;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Transparent points-based framework. A starting proposal, not a statistically validated model. */
export function scoreApplication(i: DecisionInput): ScoreLine[] {
  const { weights: w, minSalaryCredits } = i.policy;
  const s = i.statement;
  const line = (category: string, max: number, fraction: number, note: string): ScoreLine => ({ category, max, score: Math.round(clamp(fraction) * max), note });

  const income = s ? 0.6 * clamp(s.salaryMonths / minSalaryCredits) + 0.4 * clamp(1 - s.salaryVolatilityBps / 3000) : 0.3;
  const used = i.affordability.maxDtiBps ? i.affordability.projectedDtiBps / i.affordability.maxDtiBps : 1;
  const afford = i.affordability.maxPrincipal === 0 ? 0 : used <= 0.4 ? 1 : 1 - (used - 0.4) * 0.8;
  const b = i.bureau;
  const bureau = !b ? 0 : (b.score === null ? 0.5 : clamp((b.score - 400) / 350)) - b.overdueCount * 0.2 - b.defaultCount * 0.5;
  const tenure = i.employmentMonths >= 24 ? 1 : i.employmentMonths >= 12 ? 0.85 : i.employmentMonths >= 6 ? 0.6 : 0.3;
  const employment = tenure - (i.employmentStatus === "CONTRACT" ? 0.1 : 0);
  const behaviour = s ? 1 - s.returnedDebits * 0.25 - s.negativeBalanceDays * 0.05 : 0.3;
  const h = i.paratusHistory;
  const history = h.writtenOff ? 0 : h.settled === 0 ? 0.5 : h.everLate ? 0.6 : 1;

  return [
    line("Income stability", w.incomeStability, income, s ? `${s.salaryMonths} salary months seen` : "No statement evidence"),
    line("Affordability", w.affordability, afford, `Projected DTI ${formatPercent(i.affordability.projectedDtiBps)}`),
    line("Credit bureau performance", w.bureau, bureau, b ? `Bureau score ${b.score ?? "not available"}, ${b.overdueCount} overdue` : "No report"),
    line("Employment stability", w.employment, employment, `${i.employmentMonths} months in role`),
    line("Bank transaction behaviour", w.bankBehaviour, behaviour, s ? `${s.returnedDebits} returned debits` : "No statement evidence"),
    line("Paratus repayment history", w.repaymentHistory, history, h.settled ? `${h.settled} settled loans` : "New customer, neutral score"),
  ];
}

export function evaluateRules(i: DecisionInput): RuleResult[] {
  const { policy: p, product: c, affordability: a, reconciliation: r, bureau: b } = i;
  const rule = (code: string, label: string, passed: boolean, action: RuleAction, detail: string): RuleResult => ({ code, label, passed, action, detail });
  const variance = i.declaredSalary > 0 ? ((i.declaredSalary - i.verifiedSalary) / i.declaredSalary) * 10_000 : 0;
  return [
    rule("KYC_INCOMPLETE", "Identity and phone verified", i.identityVerified && i.phoneVerified, "COMPLIANCE", "BVN, NIN and phone must all be verified"),
    rule("COMPLIANCE_HOLD", "No open compliance hold", !i.complianceHold, "COMPLIANCE", i.complianceHold ? "Screening or a case is outstanding" : "Nothing outstanding"),
    rule("ACCOUNT_RESTRICTED", "Account not restricted", !i.accountRestricted, "COMPLIANCE", i.accountRestricted ? "The account is restricted" : "In good standing"),
    rule("FRAUD_INDICATORS", "Combined risk indicators below hold level", i.openRiskWeight < i.riskHoldWeight, "COMPLIANCE", `Weight ${i.openRiskWeight} of ${i.riskHoldWeight}`),
    rule("AGE_OUT_OF_RANGE", "Age within product limits", i.age >= Math.max(c.minAge, p.minAge) && i.age <= c.maxAge, "DECLINE", `Age ${i.age}`),
    rule("EMPLOYMENT_TYPE", "Employment type accepted", c.allowedEmployment.includes(i.employmentStatus), "DECLINE", EMPLOYMENT_STATUS[i.employmentStatus]),
    rule("EMPLOYMENT_TENURE", "Minimum time in employment", i.employmentMonths >= c.minEmploymentMonths, "DECLINE", `${i.employmentMonths} of ${c.minEmploymentMonths} months`),
    rule("EMPLOYER_NOT_APPROVED", "Employer on approved list", !c.approvedEmployersOnly || i.employerApproved, "DECLINE", c.approvedEmployersOnly ? "Required for this product" : "Not required"),
    rule("INCOME_UNVERIFIED", "Income verified", i.verifiedSalary > 0, "REVIEW", `Verified ${formatNaira(i.verifiedSalary)}`),
    rule("INCOME_TOO_LOW", "Verified salary meets minimum", i.verifiedSalary === 0 || i.verifiedSalary >= c.minSalaryKobo, "DECLINE", i.verifiedSalary === 0 ? "Checked once income is verified" : `Minimum ${formatNaira(c.minSalaryKobo)}`),
    rule("INCOME_VARIANCE", "Declared salary consistent with evidence", variance <= p.incomeVarianceBps, "REVIEW", `Declared ${formatNaira(i.declaredSalary)}, verified ${formatNaira(i.verifiedSalary)}`),
    // Without verified income the ratio cannot be tested, so INCOME_UNVERIFIED carries that case.
    rule("DTI_EXCEEDED", "Debt-to-income within policy", i.verifiedSalary === 0 || (a.maxPrincipal > 0 && a.projectedDtiBps <= a.maxDtiBps), "DECLINE", i.verifiedSalary === 0 ? "Checked once income is verified" : `Current ${formatPercent(a.currentDtiBps)}, limit ${formatPercent(a.maxDtiBps)}`),
    rule("BUREAU_MISSING", "Credit bureau report available", !c.requireBureau || b !== null, "REVIEW", b ? "Report received" : "No report"),
    rule("BUREAU_SCORE_LOW", "Bureau score meets minimum", c.minBureauScore === null || !b || b.score === null || b.score >= c.minBureauScore, "DECLINE", `Score ${b?.score ?? "not available"}, minimum ${c.minBureauScore ?? "none"}`),
    rule("SERIOUS_DELINQUENCY", "No serious delinquency", !b || (b.defaultCount === 0 && b.worstDaysPastDue <= p.maxFacilityDaysPastDue), "DECLINE", b ? `${b.defaultCount} defaults, worst ${b.worstDaysPastDue} days past due` : "No report"),
    rule("OVERDUE_FACILITIES", "Overdue facilities within limit", !b || b.overdueCount <= p.maxOverdueFacilities, "DECLINE", `${b?.overdueCount ?? 0} of ${p.maxOverdueFacilities} allowed`),
    rule("MAX_ACTIVE_LOANS", "Active Paratus loans within limit", i.activeParatusLoans < p.maxActiveLoans, "DECLINE", `${i.activeParatusLoans} active, limit ${p.maxActiveLoans}`),
    rule("RETURNING_ONLY", "Returning-customer requirement", !c.returningCustomersOnly || i.paratusHistory.settled > 0, "DECLINE", `${i.paratusHistory.settled} settled loans`),
    rule("UNDECLARED_DEBT", "No material undeclared debt", r.status !== "UNDECLARED_OBLIGATION_IDENTIFIED", "REVIEW", `Undeclared ${formatNaira(r.undeclaredMonthly)} a month, included in DTI`),
    rule("STATEMENT_MISSING", "Bank statement evidence", !c.requireStatement || i.statement !== null, "REVIEW", i.statement ? `${i.statement.from} to ${i.statement.to}` : "No statement"),
    rule("SALARY_HISTORY_SHORT", "Enough salary credits", !i.statement || i.statement.salaryMonths >= p.minSalaryCredits, "REVIEW", `${i.statement?.salaryMonths ?? 0} of ${p.minSalaryCredits}`),
    rule("PRODUCT_MANUAL", "Product allows automated approval", !c.manualApproval, "REVIEW", c.manualApproval ? "Product requires an underwriter" : "Automated"),
    rule("ABOVE_AUTO_LIMIT", "Within automated approval limit", Math.min(i.requested, a.maxPrincipal) <= p.autoApproveLimitKobo, "REVIEW", `Limit ${formatNaira(p.autoApproveLimitKobo)}`),
  ];
}

/** Hard failures always win: no score can rescue failed KYC or an unaffordable loan. */
export function decide(i: DecisionInput): Decision {
  const breakdown = scoreApplication(i);
  const rules = evaluateRules(i);
  const score = breakdown.reduce((t, l) => t + l.score, 0);
  const band = score >= 80 ? "LOW" : score >= 65 ? "STANDARD" : score >= 50 ? "ELEVATED" : "HIGH";
  const failed = rules.filter((r) => !r.passed);
  const has = (action: RuleAction) => failed.some((r) => r.action === action);
  const reduced = i.requested > i.affordability.maxPrincipal;
  const recommended = Math.min(i.requested, i.affordability.maxPrincipal);
  const codes = failed.map((r) => r.code);

  if (has("COMPLIANCE")) return { outcome: "REFER_TO_COMPLIANCE", score, band, breakdown, rules, reasonCodes: codes, recommended: 0 };
  if (has("DECLINE")) return { outcome: "DECLINE", score, band, breakdown, rules, reasonCodes: codes, recommended: 0 };
  if (has("REVIEW")) return { outcome: "MANUAL_REVIEW", score, band, breakdown, rules, reasonCodes: codes, recommended };
  if (score < i.policy.manualReviewMinScore) return { outcome: "DECLINE", score, band, breakdown, rules, reasonCodes: ["SCORE_BELOW_MINIMUM"], recommended: 0 };
  if (score < i.policy.autoApproveMinScore) return { outcome: "MANUAL_REVIEW", score, band, breakdown, rules, reasonCodes: ["SCORE_REVIEW_BAND"], recommended };
  if (i.product.requireGuarantor && !i.guarantorAccepted)
    return { outcome: "CONDITIONAL_APPROVAL", score, band, breakdown, rules, reasonCodes: ["GUARANTOR_REQUIRED"], recommended };
  return { outcome: "APPROVE", score, band, breakdown, rules, reasonCodes: [reduced ? "APPROVED_REDUCED_AMOUNT" : "POLICY_PASSED"], recommended };
}

/** Plain-language reasons safe to show a customer. Anything not listed gets the general message. */
const CUSTOMER_REASONS: Record<string, string> = {
  AGE_OUT_OF_RANGE: "You are outside the age range for this product.",
  EMPLOYMENT_TYPE: "This product is not available for your employment type.",
  EMPLOYMENT_TENURE: "You have not been in your current job long enough for this product.",
  EMPLOYER_NOT_APPROVED: "This product is only open to staff of participating employers.",
  INCOME_TOO_LOW: "Your verified salary is below the minimum for this product.",
  DTI_EXCEEDED: "Your existing repayments, together with this loan, would be more than our affordability limit.",
  BUREAU_SCORE_LOW: "Information in your credit report did not meet our lending criteria.",
  SERIOUS_DELINQUENCY: "Your credit report shows accounts that are significantly behind.",
  OVERDUE_FACILITIES: "Your credit report shows accounts that are behind on payments.",
  MAX_ACTIVE_LOANS: "You already have the maximum number of active Paratus loans.",
  RETURNING_ONLY: "This product is only for customers who have repaid a Paratus loan.",
};
export function customerReasons(codes: string[]): string[] {
  const known = codes.map((c) => CUSTOMER_REASONS[c]).filter(Boolean);
  return known.length ? known : ["Your application did not meet our lending criteria at this time."];
}
