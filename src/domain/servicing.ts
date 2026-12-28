import type { AllocationComponent } from "./config";
import { daysBetween, type IsoDate } from "./dates";
import { sum, type Kobo } from "./money";

export interface InstalmentState {
  id: string;
  number: number;
  periodStart: IsoDate;
  dueDate: IsoDate;
  principalKobo: Kobo;
  interestKobo: Kobo;
  feesKobo: Kobo;
  principalPaidKobo: Kobo;
  interestPaidKobo: Kobo;
  feesPaidKobo: Kobo;
}
export interface Allocation { instalmentId: string; component: AllocationComponent; amount: Kobo }

const fields = {
  FEES: ["feesKobo", "feesPaidKobo"],
  INTEREST: ["interestKobo", "interestPaidKobo"],
  PRINCIPAL: ["principalKobo", "principalPaidKobo"],
} as const;

export const unpaid = (i: InstalmentState, c: AllocationComponent): Kobo => i[fields[c][0]] - i[fields[c][1]];
export const instalmentBalance = (i: InstalmentState): Kobo => unpaid(i, "FEES") + unpaid(i, "INTEREST") + unpaid(i, "PRINCIPAL");
export const paidField = (c: AllocationComponent) => fields[c][1];

/** Oldest instalment first, then the configured waterfall inside it. Anything left over is returned, never lost. */
export function allocatePayment(amount: Kobo, instalments: InstalmentState[], order: readonly AllocationComponent[]): { allocations: Allocation[]; remainder: Kobo } {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new RangeError("Payment must be a positive amount");
  const allocations: Allocation[] = [];
  let left = amount;
  for (const inst of [...instalments].sort((a, b) => a.number - b.number)) {
    for (const component of order) {
      const take = Math.min(left, unpaid(inst, component));
      if (take <= 0) continue;
      allocations.push({ instalmentId: inst.id, component, amount: take });
      left -= take;
    }
    if (left === 0) break;
  }
  return { allocations, remainder: left };
}

/** Interest earned to date: all of it for periods that have ended, pro rata by day for the current one. */
export function accruedInterest(i: InstalmentState, asOf: IsoDate): Kobo {
  if (asOf >= i.dueDate) return i.interestKobo;
  if (asOf <= i.periodStart) return 0;
  return Math.round((i.interestKobo * daysBetween(i.periodStart, asOf)) / daysBetween(i.periodStart, i.dueDate));
}

export interface SettlementQuote { principal: Kobo; interest: Kobo; fees: Kobo; total: Kobo; interestSaved: Kobo; perInstalmentInterest: Record<string, Kobo> }

export function settlementQuote(instalments: InstalmentState[], asOf: IsoDate, rule: "PRO_RATA" | "FULL_INTEREST"): SettlementQuote {
  const perInstalmentInterest: Record<string, Kobo> = {};
  for (const i of instalments) {
    const earned = rule === "FULL_INTEREST" ? i.interestKobo : accruedInterest(i, asOf);
    perInstalmentInterest[i.id] = Math.max(earned, i.interestPaidKobo);
  }
  const principal = sum(instalments.map((i) => unpaid(i, "PRINCIPAL")));
  const fees = sum(instalments.map((i) => unpaid(i, "FEES")));
  const interest = sum(instalments.map((i) => perInstalmentInterest[i.id] - i.interestPaidKobo));
  const contractual = sum(instalments.map((i) => unpaid(i, "INTEREST")));
  return { principal, interest, fees, total: principal + interest + fees, interestSaved: contractual - interest, perInstalmentInterest };
}

export function instalmentStatus(i: InstalmentState, today: IsoDate): "PAID" | "PARTIALLY_PAID" | "OVERDUE" | "DUE_TODAY" | "UPCOMING" {
  if (instalmentBalance(i) === 0) return "PAID";
  if (i.dueDate < today) return "OVERDUE";
  if (i.dueDate === today) return "DUE_TODAY";
  return i.principalPaidKobo + i.interestPaidKobo + i.feesPaidKobo > 0 ? "PARTIALLY_PAID" : "UPCOMING";
}

export interface LoanPosition { principal: Kobo; interest: Kobo; fees: Kobo; accrued: Kobo; overdue: Kobo; daysPastDue: number; next: InstalmentState | null }

export function loanPosition(instalments: InstalmentState[], today: IsoDate): LoanPosition {
  const open = [...instalments].sort((a, b) => a.number - b.number).filter((i) => instalmentBalance(i) > 0);
  const late = open.filter((i) => i.dueDate < today);
  return {
    principal: sum(open.map((i) => unpaid(i, "PRINCIPAL"))),
    interest: sum(open.map((i) => unpaid(i, "INTEREST"))),
    fees: sum(open.map((i) => unpaid(i, "FEES"))),
    accrued: sum(open.map((i) => Math.max(0, accruedInterest(i, today) - i.interestPaidKobo))),
    overdue: sum(late.map(instalmentBalance)),
    daysPastDue: late.length ? daysBetween(late[0].dueDate, today) : 0,
    next: open[0] ?? null,
  };
}

/** "1–7", "8–14" … "Above 90" from configured upper bounds. */
export function arrearsBand(daysPastDue: number, bands: readonly number[]): string {
  if (daysPastDue <= 0) return "Current";
  let from = 1;
  for (const to of bands) {
    if (daysPastDue <= to) return `${from}–${to} days`;
    from = to + 1;
  }
  return `Above ${bands.at(-1)} days`;
}
export const arrearsBandLabels = (bands: readonly number[]): string[] => [...bands.map((b) => arrearsBand(b, bands)), arrearsBand(bands.at(-1)! + 1, bands)];
