import { monthlyEquivalent } from "./affordability";
import type { RepaymentFrequency } from "./config";
import { sum, type Kobo } from "./money";

export type ObligationSource = "DECLARED" | "BUREAU" | "STATEMENT";
export interface SourcedObligation {
  source: ObligationSource;
  lenderName: string;
  loanType?: string;
  outstanding: Kobo;
  repayment: Kobo;
  frequency: RepaymentFrequency;
  status?: string;
}
export interface ReconciledItem {
  lenderName: string;
  sources: ObligationSource[];
  /** The figure used for affordability: the highest any source supports. */
  monthly: Kobo;
  outstanding: Kobo;
  finding: "MATCHED" | "DECLARED_ONLY" | "UNDECLARED" | "CONFLICTING";
}
export type ReconciliationStatus = "MATCHED" | "PARTIALLY_MATCHED" | "UNDECLARED_OBLIGATION_IDENTIFIED" | "CONFLICTING_DATA" | "MANUAL_REVIEW_REQUIRED";
export interface Reconciliation {
  status: ReconciliationStatus;
  items: ReconciledItem[];
  externalMonthly: Kobo;
  undeclaredMonthly: Kobo;
}

const NOISE = /\b(BANK|PLC|LTD|LIMITED|MFB|MICROFINANCE|NIGERIA|NIG|LOANS?|FINANCE|COMPANY|CO)\b/g;
export const normaliseLender = (s: string): string =>
  s.toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(NOISE, " ").replace(/\s+/g, " ").trim() || s.toUpperCase().trim();

const isParatus = (name: string) => normaliseLender(name).includes("PARATUS");

/**
 * Merges the same debt seen in several sources so it is counted once. Paratus loans are
 * dropped from every external source because they come from our own ledger.
 */
export function reconcileObligations(all: SourcedObligation[], opts: { toleranceBps: number; materialityKobo: Kobo; bureauAvailable: boolean }): Reconciliation {
  const live = all.filter((o) => o.status !== "SETTLED" && o.status !== "CLOSED" && !isParatus(o.lenderName));
  const monthly = (o: SourcedObligation) => monthlyEquivalent(o.repayment, o.frequency);
  type Group = { key: string; members: SourcedObligation[] };
  const groups: Group[] = [];

  for (const source of ["DECLARED", "BUREAU", "STATEMENT"] as const) {
    for (const o of live.filter((x) => x.source === source)) {
      const key = normaliseLender(o.lenderName);
      // One facility per source per group, so two loans at one lender stay two loans.
      const open = groups.filter((g) => g.key === key && !g.members.some((m) => m.source === source));
      const best = open.sort((a, b) => Math.abs(monthly(a.members[0]) - monthly(o)) - Math.abs(monthly(b.members[0]) - monthly(o)))[0];
      if (best) best.members.push(o);
      else groups.push({ key, members: [o] });
    }
  }

  const items = groups.map(({ members }): ReconciledItem => {
    const amounts = members.map(monthly);
    const top = Math.max(...amounts);
    const declared = members.some((m) => m.source === "DECLARED");
    const spread = top === 0 ? 0 : ((top - Math.min(...amounts)) / top) * 10_000;
    return {
      lenderName: members[0].lenderName,
      sources: members.map((m) => m.source),
      monthly: top,
      outstanding: Math.max(...members.map((m) => m.outstanding)),
      finding: !declared ? "UNDECLARED" : members.length === 1 ? "DECLARED_ONLY" : spread > opts.toleranceBps ? "CONFLICTING" : "MATCHED",
    };
  });

  const undeclaredMonthly = sum(items.filter((i) => i.finding === "UNDECLARED").map((i) => i.monthly));
  const status: ReconciliationStatus =
    !opts.bureauAvailable ? "MANUAL_REVIEW_REQUIRED"
    : undeclaredMonthly > 0 && undeclaredMonthly >= opts.materialityKobo ? "UNDECLARED_OBLIGATION_IDENTIFIED"
    : items.some((i) => i.finding === "CONFLICTING") ? "CONFLICTING_DATA"
    : items.some((i) => i.finding !== "MATCHED") ? "PARTIALLY_MATCHED"
    : "MATCHED";
  return { status, items, externalMonthly: sum(items.map((i) => i.monthly)), undeclaredMonthly };
}
