import type { Customer } from "@/generated/prisma/client";
import { assessAffordability, monthlyEquivalent } from "@/domain/affordability";
import { productConfigSchema, type EmploymentStatus, type RepaymentFrequency } from "@/domain/config";
import { db } from "../db";
import { getPolicy } from "../settings";
import { activeProducts } from "./catalog";

export const LIVE = ["ACTIVE", "OVERDUE", "RESTRUCTURED"] as const;

/** Figures for the customer's home page. The eligible amount uses the lending rules, so it does not promise more than an application could give. */
export async function customerOverview(c: Customer) {
  const [loans, repaid, incomes, employment, debts, products, policy] = await Promise.all([
    db.loan.findMany({ where: { customerId: c.id }, include: { instalments: { where: { superseded: false }, orderBy: { number: "asc" } }, productVersion: true, application: { include: { product: true } } }, orderBy: { createdAt: "desc" } }),
    db.payment.aggregate({ where: { customerId: c.id, status: "SUCCESSFUL" }, _sum: { amountKobo: true } }),
    db.incomeRecord.findMany({ where: { customerId: c.id, current: true } }), db.employment.findFirst({ where: { customerId: c.id, current: true }, include: { employer: true } }),
    db.externalObligation.findMany({ where: { customerId: c.id, current: true, status: { not: "SETTLED" } } }), activeProducts(), getPolicy(),
  ]);
  const live = loans.filter((l) => (LIVE as readonly string[]).includes(l.status));
  const balance = (i: (typeof loans)[number]["instalments"][number]) => i.principalKobo + i.interestKobo + i.feesKobo - i.principalPaidKobo - i.interestPaidKobo - i.feesPaidKobo;
  const open = live.flatMap((l) => l.instalments.filter((i) => balance(i) > 0).map((i) => ({ loanId: l.id, due: i.dueDate, amount: balance(i) }))).sort((a, b) => a.due.getTime() - b.due.getTime());
  const factor = { BULLET: 1, MONTHLY: 1, BIWEEKLY: 26 / 12, WEEKLY: 52 / 12 };
  const own = live.reduce((t, l) => t + Math.ceil(Math.max(0, ...l.instalments.map(balance)) * factor[productConfigSchema.parse(l.productVersion.config).repayment]), 0);
  const external = debts.reduce((t, d) => t + monthlyEquivalent(d.repaymentKobo, d.frequency as RepaymentFrequency), 0);
  const income = (k: string) => { const r = incomes.find((i) => i.kind === k); return r?.verifiedKobo ? Math.min(r.verifiedKobo, r.declaredKobo) : 0; };
  const returning = loans.some((l) => ["SETTLED", "CLOSED"].includes(l.status));
  const blocked = c.accountStatus !== "ACTIVE" || live.length >= policy.config.maxActiveLoans || live.some((l) => l.status === "OVERDUE") || loans.some((l) => l.status === "WRITTEN_OFF");
  const eligible = blocked || !income("SALARY") ? 0 : Math.max(0, ...products.filter((p) => (returning || !p.config.returningCustomersOnly) && (employment?.employer?.approved || !p.config.approvedEmployersOnly)).flatMap((p) => p.config.terms.map((term) => {
    const a = assessAffordability({ salary: income("SALARY"), otherIncome: income("OTHER"), existingMonthlyDebt: own + external, employmentStatus: (employment?.status ?? "OTHER") as EmploymentStatus, requested: p.config.maxAmountKobo, term, product: p.config, policyMaxDtiBps: policy.config.maxDtiBps });
    return a.criteriaFailures.length ? 0 : a.maxPrincipal;
  })));
  return {
    loans, live, next: open[0] ?? null, overdue: open.filter((o) => o.due.getTime() < Date.now() - 86_400_000), incomeVerified: income("SALARY") > 0, eligible, repaidKobo: Number(repaid._sum.amountKobo ?? 0),
    outstandingKobo: live.reduce((t, l) => t + l.outstandingPrincipalKobo + l.outstandingInterestKobo + l.outstandingFeesKobo, 0),
  };
}
