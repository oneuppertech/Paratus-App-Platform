import { termDays, termMonths, type FeeConfig, type ProductConfig } from "./config";
import { addDays, addMonths, adjustDueDate, daysBetween, type DueDateConvention, type IsoDate } from "./dates";
import { applyBps, assertKobo, sum, type Kobo } from "./money";

export type PricingTerms = Pick<ProductConfig, "repayment" | "interestModel" | "ratePercent" | "fees">;
export interface PricedPeriod { number: number; principal: Kobo; interest: Kobo; fees: Kobo; total: Kobo }
export interface PricedLoan {
  principal: Kobo;
  periods: PricedPeriod[];
  interest: Kobo;
  fees: { code: string; label: string; amount: Kobo; timing: FeeConfig["timing"] }[];
  feesDeducted: Kobo;
  feesWithRepayment: Kobo;
  /** Everything the customer pays back after disbursement. */
  totalRepayable: Kobo;
  /** What reaches the customer's account. */
  netDisbursement: Kobo;
  /** Interest plus every fee, whenever collected. */
  totalCost: Kobo;
  /** Repayment falling due in the heaviest month: the figure affordability is tested on. */
  monthlyCommitment: Kobo;
}

export function periodCount(repayment: ProductConfig["repayment"], term: string): number {
  const days = termDays(term);
  if (repayment === "BULLET") return 1;
  if (repayment === "WEEKLY") return Math.max(1, Math.floor((term.endsWith("M") ? termMonths(term) * (52 / 12) * 7 : days) / 7));
  if (repayment === "BIWEEKLY") return Math.max(1, Math.floor((term.endsWith("M") ? termMonths(term) * (26 / 12) * 14 : days) / 14));
  return Math.max(1, Math.round(days / 30));
}

const PERIOD_DAYS = { MONTHLY: 30, BIWEEKLY: 14, WEEKLY: 7 } as const;

/** Standard amortising payment: P·r(1+r)^n / ((1+r)^n − 1). */
export function amortisedPayment(principal: Kobo, periodicRate: number, n: number): Kobo {
  if (periodicRate === 0) return Math.ceil(principal / n);
  const growth = (1 + periodicRate) ** n;
  return Math.round((principal * periodicRate * growth) / (growth - 1));
}

function feeAmount(fee: FeeConfig, principal: Kobo): Kobo {
  const raw = fee.type === "FIXED" ? fee.value : applyBps(principal, fee.value);
  return fee.capKobo === null ? raw : Math.min(raw, fee.capKobo);
}

/** Splits an amount into n parts differing by at most one kobo. */
function split(amount: Kobo, n: number): Kobo[] {
  const base = Math.floor(amount / n);
  const extra = amount - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < extra ? 1 : 0));
}

export function priceLoan(terms: PricingTerms, principal: Kobo, term: string): PricedLoan {
  assertKobo(principal, "principal");
  if (principal < 0) throw new RangeError("principal must not be negative");
  const n = periodCount(terms.repayment, term);
  const rate = terms.interestModel === "ZERO" ? 0 : terms.ratePercent / 100;
  let principals: Kobo[];
  let interests: Kobo[];

  if (terms.repayment === "BULLET") {
    // One payment at maturity: simple interest over the term, never an amortisation formula.
    const units = terms.interestModel === "DAILY" ? termDays(term) : termMonths(term);
    principals = [principal];
    interests = [Math.round(principal * rate * units)];
  } else if (terms.interestModel === "FLAT") {
    principals = split(principal, n);
    interests = split(Math.round(principal * rate * termMonths(term)), n);
  } else {
    const days = PERIOD_DAYS[terms.repayment];
    const r = terms.interestModel === "DAILY" ? rate * days : (rate * days) / 30;
    const payment = amortisedPayment(principal, r, n);
    principals = [];
    interests = [];
    let balance = principal;
    for (let i = 0; i < n; i++) {
      const interest = Math.round(balance * r);
      // The last instalment clears whatever rounding left behind.
      const part = i === n - 1 ? balance : Math.min(balance, payment - interest);
      principals.push(part);
      interests.push(interest);
      balance -= part;
    }
  }

  const fees = terms.fees.map((f) => ({ code: f.code, label: f.label, amount: feeAmount(f, principal), timing: f.timing }));
  const feesDeducted = sum(fees.filter((f) => f.timing === "DEDUCTED").map((f) => f.amount));
  const feesWithRepayment = sum(fees.filter((f) => f.timing === "WITH_REPAYMENT").map((f) => f.amount));
  const feeParts = split(feesWithRepayment, n);
  const periods = principals.map((p, i) => ({
    number: i + 1, principal: p, interest: interests[i], fees: feeParts[i], total: p + interests[i] + feeParts[i],
  }));
  const interest = sum(interests);
  const totalRepayable = principal + interest + feesWithRepayment;
  const heaviest = Math.max(...periods.map((p) => p.total));
  const perMonth = { BULLET: 1, MONTHLY: 1, BIWEEKLY: 26 / 12, WEEKLY: 52 / 12 }[terms.repayment];

  return {
    principal, periods, interest, fees, feesDeducted, feesWithRepayment, totalRepayable,
    netDisbursement: principal - feesDeducted,
    totalCost: interest + feesDeducted + feesWithRepayment,
    monthlyCommitment: Math.min(totalRepayable, Math.ceil(heaviest * perMonth)),
  };
}

/**
 * Largest principal, in steps, whose heaviest month fits the capacity.
 * Searches the real pricing function, so it holds for every interest model and fee cap.
 */
export function maxAffordablePrincipal(terms: PricingTerms, term: string, capacity: Kobo, ceiling: Kobo, step: Kobo): Kobo {
  if (capacity <= 0) return 0;
  let lo = 0;
  let hi = Math.floor(ceiling / step);
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (priceLoan(terms, mid * step, term).monthlyCommitment <= capacity) lo = mid;
    else hi = mid - 1;
  }
  return lo * step;
}

export interface ScheduledInstalment extends PricedPeriod { periodStart: IsoDate; dueDate: IsoDate }

export interface ScheduleOptions {
  startDate: IsoDate;
  /** First instalment date for instalment products, normally the next salary date. */
  firstDueDate?: IsoDate | null;
  convention: DueDateConvention;
  holidays?: ReadonlySet<IsoDate>;
}

export const FIRST_DUE_MIN_DAYS = 7;
export const FIRST_DUE_MAX_DAYS = 45;

export function buildSchedule(terms: PricingTerms, priced: PricedLoan, term: string, o: ScheduleOptions): ScheduledInstalment[] {
  const nominal = (i: number): IsoDate => {
    if (terms.repayment === "BULLET") return term.endsWith("M") ? addMonths(o.startDate, Number(term.slice(0, -1))) : addDays(o.startDate, termDays(term));
    if (terms.repayment === "MONTHLY") return o.firstDueDate ? addMonths(o.firstDueDate, i) : addMonths(o.startDate, i + 1);
    const days = PERIOD_DAYS[terms.repayment];
    return o.firstDueDate ? addDays(o.firstDueDate, i * days) : addDays(o.startDate, (i + 1) * days);
  };
  let previous = o.startDate;
  return priced.periods.map((p, i) => {
    const dueDate = adjustDueDate(nominal(i), o.convention, o.holidays);
    const row = { ...p, periodStart: previous, dueDate };
    previous = dueDate;
    return row;
  });
}

/**
 * Effective annual cost of credit in basis points: the yearly rate that discounts every
 * repayment back to the cash the customer actually received. Null when it is not meaningful.
 */
export function effectiveAnnualRateBps(net: Kobo, startDate: IsoDate, schedule: ScheduledInstalment[]): number | null {
  if (net <= 0) return null;
  const flows = schedule.map((s) => ({ t: daysBetween(startDate, s.dueDate) / 365, amount: s.total }));
  const pv = (rate: number) => sum(flows.map((f) => f.amount / (1 + rate) ** f.t));
  if (pv(0) <= net) return 0;
  let lo = 0;
  let hi = 1000;
  if (pv(hi) > net) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (pv(mid) > net) lo = mid;
    else hi = mid;
  }
  return Math.round(lo * 10_000);
}
