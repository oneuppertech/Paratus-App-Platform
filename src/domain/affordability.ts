import { EMPLOYMENT_STATUS, termMonths, type EmploymentStatus, type ProductConfig, type RepaymentFrequency } from "./config";
import { applyBps, formatNaira, ratioBps, sum, type Kobo } from "./money";
import { maxAffordablePrincipal, priceLoan, type PricedLoan } from "./pricing";

export interface Obligation { lenderName: string; repayment: Kobo; frequency: RepaymentFrequency; status?: string }

/** Converts any repayment pattern to what it costs in a month. A single payment counts in full. */
export function monthlyEquivalent(repayment: Kobo, frequency: RepaymentFrequency): Kobo {
  const factor = { MONTHLY: 1, ONE_OFF: 1, BIWEEKLY: 26 / 12, WEEKLY: 52 / 12, QUARTERLY: 1 / 3 }[frequency];
  return Math.ceil(repayment * factor);
}

export const totalMonthlyDebt = (obligations: Obligation[]): Kobo =>
  sum(obligations.filter((o) => o.status !== "SETTLED").map((o) => monthlyEquivalent(o.repayment, o.frequency)));

export type AffordabilityStatus = "WITHIN_THRESHOLD" | "LIMITED_AFFORDABILITY" | "OUTSIDE_THRESHOLD" | "PRODUCT_CRITERIA_NOT_MET";

export interface AffordabilityInput {
  salary: Kobo;
  otherIncome: Kobo;
  /** Monthly repayments to every lender, including Paratus, already de-duplicated. */
  existingMonthlyDebt: Kobo;
  employmentStatus: EmploymentStatus;
  requested: Kobo;
  term: string;
  product: ProductConfig;
  /** Company-wide ceiling. The lower of this and the product limit applies. */
  policyMaxDtiBps: number;
}

export interface AffordabilityResult {
  status: AffordabilityStatus;
  eligibleIncome: Kobo;
  maxDtiBps: number;
  maxMonthlyDebt: Kobo;
  existingMonthlyDebt: Kobo;
  availableCapacity: Kobo;
  currentDtiBps: number;
  /** DTI if the requested amount were granted in full. */
  requestedDtiBps: number;
  /** DTI at the indicative amount. */
  projectedDtiBps: number;
  principalBeforePricing: Kobo;
  maxPrincipal: Kobo;
  indicativeAmount: Kobo;
  priced: PricedLoan | null;
  requestedPriced: PricedLoan;
  criteriaFailures: string[];
}

export function assessAffordability(i: AffordabilityInput): AffordabilityResult {
  const { product } = i;
  if (!product.terms.includes(i.term)) throw new RangeError("This product does not offer that repayment duration");
  const eligibleIncome = i.salary + (product.includeOtherIncome ? applyBps(i.otherIncome, product.otherIncomeWeightBps) : 0);
  const maxDtiBps = Math.min(product.maxDtiBps, i.policyMaxDtiBps);
  // Round the ceiling down so the projected ratio can never exceed policy by a rounding kobo.
  const maxMonthlyDebt = Math.floor((eligibleIncome * maxDtiBps) / 10_000);
  const availableCapacity = Math.max(0, maxMonthlyDebt - i.existingMonthlyDebt);
  const found = maxAffordablePrincipal(product, i.term, availableCapacity, product.maxAmountKobo, product.stepKobo);
  const maxPrincipal = found >= product.minAmountKobo ? found : 0;
  const requestedPriced = priceLoan(product, i.requested, i.term);

  const criteriaFailures: string[] = [];
  if (!product.allowedEmployment.includes(i.employmentStatus))
    criteriaFailures.push(`This product is not currently available for: ${EMPLOYMENT_STATUS[i.employmentStatus]}.`);
  if (i.salary < product.minSalaryKobo)
    criteriaFailures.push(`This product needs a net monthly salary of at least ${formatNaira(product.minSalaryKobo)}.`);
  if (i.requested < product.minAmountKobo) criteriaFailures.push(`The smallest amount available is ${formatNaira(product.minAmountKobo)}.`);

  const indicativeAmount = Math.min(i.requested, maxPrincipal);
  const status: AffordabilityStatus =
    maxPrincipal === 0 ? "OUTSIDE_THRESHOLD"
    : criteriaFailures.length ? "PRODUCT_CRITERIA_NOT_MET"
    : i.requested <= maxPrincipal ? "WITHIN_THRESHOLD"
    : "LIMITED_AFFORDABILITY";
  const priced = indicativeAmount > 0 && !criteriaFailures.length ? priceLoan(product, indicativeAmount, i.term) : null;

  return {
    status, eligibleIncome, maxDtiBps, maxMonthlyDebt, existingMonthlyDebt: i.existingMonthlyDebt, availableCapacity,
    currentDtiBps: ratioBps(i.existingMonthlyDebt, eligibleIncome),
    requestedDtiBps: ratioBps(i.existingMonthlyDebt + requestedPriced.monthlyCommitment, eligibleIncome),
    projectedDtiBps: ratioBps(i.existingMonthlyDebt + (priced?.monthlyCommitment ?? 0), eligibleIncome),
    principalBeforePricing: Math.floor(availableCapacity * (product.repayment === "BULLET" ? 1 : Math.max(1, termMonths(i.term)))),
    maxPrincipal, indicativeAmount, priced, requestedPriced, criteriaFailures,
  };
}
