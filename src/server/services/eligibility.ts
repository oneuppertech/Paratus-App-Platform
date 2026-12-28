import { assessAffordability, totalMonthlyDebt } from "@/domain/affordability";
import { termLabel } from "@/domain/config";
import { isValidDate, lagosToday } from "@/domain/dates";
import { naira, toNaira } from "@/domain/money";
import { buildSchedule } from "@/domain/pricing";
import type { EligibilityRequest } from "@/lib/schemas";
import { db, json } from "../db";
import { badRequest } from "../errors";
import { getHolidays, getPolicy } from "../settings";
import { activeProducts, productByCode } from "./catalog";

export const DISCLAIMER = "This assessment is indicative only and is based on information you provide. It does not constitute a loan approval or binding offer. Your final eligibility is subject to identity verification, income validation, credit bureau checks, affordability assessment and Paratus's credit policy.";
const MESSAGE = {
  WITHIN_THRESHOLD: "Your requested amount is within our indicative affordability threshold, subject to verification and credit assessment.",
  LIMITED_AFFORDABILITY: "You may qualify for a lower loan amount, subject to verification and credit assessment.",
  OUTSIDE_THRESHOLD: "Based on the information provided, your current repayment commitments exceed Paratus's affordability policy.",
  PRODUCT_CRITERIA_NOT_MET: "This product may not be suitable based on the information provided. You can review your details or look at other products.",
};

/** The public calculator. Creates no account and makes no bureau enquiry; the stored run holds no lender names. */
export async function calculateEligibility(r: EligibilityRequest) {
  const [product, policy, holidays, products] = await Promise.all([productByCode(r.product_code), getPolicy(), getHolidays(), activeProducts()]);
  const term = r.repayment_duration ?? (r.repayment_duration_months ? `${r.repayment_duration_months}M` : product.config.terms[0]);
  if (!product.config.terms.includes(term)) throw badRequest("Choose a repayment duration this product offers.", { repayment_duration: `Available: ${product.config.terms.map(termLabel).join(", ")}` });
  const existingMonthlyDebt = totalMonthlyDebt(r.existing_obligations.map((o) => ({ lenderName: o.lender_name, repayment: naira(o.monthly_repayment), frequency: o.repayment_frequency, status: o.loan_status })));
  const base = { salary: naira(r.monthly_net_salary), otherIncome: naira(r.other_eligible_monthly_income), existingMonthlyDebt, employmentStatus: r.employment_status, requested: naira(r.requested_loan_amount), policyMaxDtiBps: policy.config.maxDtiBps };
  const a = assessAffordability({ ...base, term, product: product.config });

  const today = lagosToday();
  const first = r.preferred_repayment_date && isValidDate(r.preferred_repayment_date) && r.preferred_repayment_date > today ? r.preferred_repayment_date : null;
  const schedule = a.priced ? buildSchedule(product.config, a.priced, term, { startDate: today, firstDueDate: first, convention: policy.config.dueDateConvention, holidays }) : [];
  const alternatives = a.status === "WITHIN_THRESHOLD" ? [] : products
    .filter((p) => p.id !== product.id && !p.config.returningCustomersOnly && !p.config.approvedEmployersOnly)
    .flatMap((p) => {
      const best = p.config.terms.map((t) => ({ t, r: assessAffordability({ ...base, term: t, product: p.config }) })).filter((x) => x.r.priced).sort((x, y) => y.r.indicativeAmount - x.r.indicativeAmount)[0];
      return best && best.r.indicativeAmount > a.indicativeAmount ? [{ product_code: p.code, product_name: p.name, repayment_duration: best.t, indicative_amount: toNaira(best.r.indicativeAmount) }] : [];
    }).slice(0, 3);

  const result = {
    assessment_type: "INDICATIVE" as const, currency: "NGN" as const, product_code: product.code, product_name: product.name, repayment_duration: term,
    monthly_income: toNaira(a.eligibleIncome), maximum_dti_percentage: a.maxDtiBps / 100, maximum_monthly_debt_commitment: toNaira(a.maxMonthlyDebt),
    existing_monthly_debt: toNaira(existingMonthlyDebt), current_dti_percentage: a.currentDtiBps / 100, requested_dti_percentage: a.requestedDtiBps / 100, projected_dti_percentage: a.projectedDtiBps / 100,
    available_monthly_repayment_capacity: toNaira(a.availableCapacity), estimated_maximum_principal_before_pricing: toNaira(a.principalBeforePricing),
    estimated_maximum_principal: toNaira(a.maxPrincipal), requested_loan_amount: r.requested_loan_amount, indicative_amount: toNaira(a.priced ? a.indicativeAmount : 0),
    estimated_interest: toNaira(a.priced?.interest ?? 0), fees: (a.priced?.fees ?? []).map((f) => ({ label: f.label, amount: toNaira(f.amount), deducted_from_disbursement: f.timing === "DEDUCTED" })),
    estimated_net_disbursement: toNaira(a.priced?.netDisbursement ?? 0), total_estimated_repayment: toNaira(a.priced?.totalRepayable ?? 0), estimated_monthly_repayment: toNaira(a.priced?.monthlyCommitment ?? 0),
    estimated_schedule: schedule.map((s) => ({ number: s.number, due_date: s.dueDate, amount: toNaira(s.total) })),
    eligibility_status: a.status, criteria_notes: a.criteriaFailures, alternatives, final_loan_approval: false as const, message: MESSAGE[a.status], disclaimer: DISCLAIMER,
  };
  const saved = await db.eligibilityCalculation.create({
    data: { productCode: product.code, status: a.status, result: json({ indicative_amount: result.indicative_amount, repayment_duration: term }), input: json({ ...r, existing_obligations: r.existing_obligations.map(({ lender_name: _, ...o }) => o) }) },
  });
  return { calculation_id: saved.id, ...result };
}
export type EligibilityResult = Awaited<ReturnType<typeof calculateEligibility>>;

export async function eligibilityConfiguration() {
  const [products, policy] = await Promise.all([activeProducts(), getPolicy()]);
  return { max_dti_percentage: policy.config.maxDtiBps / 100, products: products.map((p) => ({ code: p.code, name: p.name, description: p.description, config: p.config })) };
}
export type EligibilityConfiguration = Awaited<ReturnType<typeof eligibilityConfiguration>>;
