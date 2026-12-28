import { describe, expect, it } from "vitest";
import { assessAffordability } from "@/domain/affordability";
import { DEFAULT_POLICY } from "@/domain/config";
import { customerReasons, decide, type DecisionInput } from "@/domain/decision";
import { naira } from "@/domain/money";
import { reconcileObligations, type SourcedObligation } from "@/domain/obligations";
import { analyseStatement, categorise, parseStatementCsv, type StatementLine } from "@/domain/statement";
import { product } from "../support/fixtures";

const opts = { toleranceBps: 1000, materialityKobo: naira(5_000), bureauAvailable: true };
const ob = (source: SourcedObligation["source"], lenderName: string, n: number): SourcedObligation => ({ source, lenderName, repayment: naira(n), outstanding: naira(n * 5), frequency: "MONTHLY", status: "ACTIVE" });

describe("obligation reconciliation", () => {
  it("counts one debt seen in three places once", () => {
    const r = reconcileObligations([ob("DECLARED", "Zenith Bank Plc", 25_000), ob("BUREAU", "ZENITH BANK", 25_000), ob("STATEMENT", "Zenith", 25_000)], opts);
    expect(r).toMatchObject({ status: "MATCHED", externalMonthly: naira(25_000) });
  });
  it("keeps two facilities at the same lender apart", () => {
    const r = reconcileObligations([ob("DECLARED", "Carbon", 10_000), ob("DECLARED", "Carbon", 20_000), ob("BUREAU", "Carbon", 20_000), ob("BUREAU", "Carbon", 10_000)], opts);
    expect(r).toMatchObject({ status: "MATCHED", externalMonthly: naira(30_000) });
  });
  it("adds undeclared debt and flags it", () => {
    const r = reconcileObligations([ob("DECLARED", "Bank A", 10_000), ob("BUREAU", "Bank A", 10_000), ob("BUREAU", "FairLoan", 15_000)], opts);
    expect(r).toMatchObject({ status: "UNDECLARED_OBLIGATION_IDENTIFIED", externalMonthly: naira(25_000), undeclaredMonthly: naira(15_000) });
  });
  it("uses the higher figure when sources conflict", () => {
    expect(reconcileObligations([ob("DECLARED", "Bank A", 10_000), ob("BUREAU", "Bank A", 18_000)], opts)).toMatchObject({ status: "CONFLICTING_DATA", externalMonthly: naira(18_000) });
  });
  it("leaves Paratus loans to the internal ledger", () => {
    expect(reconcileObligations([ob("DECLARED", "Paratus", 10_000), ob("BUREAU", "ParatusApp Ltd", 10_000)], opts).externalMonthly).toBe(0);
  });
});

const lines: StatementLine[] = ["07", "08", "09", "10", "11", "12"].flatMap((m) => [
  { date: `2026-${m}-25`, description: "SALARY ACME FOODS", amount: naira(300_000), balance: naira(350_000) },
  { date: `2026-${m}-28`, description: "DD FAIRLOAN LOAN REPAYMENT", amount: -naira(20_000), balance: naira(100_000) },
  { date: `2026-${m}-29`, description: "TRANSFER TO CHINEDU", amount: -naira(50_000), balance: naira(50_000) },
]);

describe("statement analysis", () => {
  it("finds salary and recurring lender debits, and ignores ordinary transfers", () => {
    const a = analyseStatement(lines);
    expect(a).toMatchObject({ salaryMonths: 6, averageSalary: naira(300_000), salaryVolatilityBps: 0, returnedDebits: 0 });
    expect(a.loanDebits).toEqual([{ lenderName: "FAIRLOAN", monthly: naira(20_000), occurrences: 6 }]);
  });
  it("does not treat loan money received as income", () => {
    expect(categorise({ date: "2026-01-01", description: "FAIRLOAN DISBURSEMENT", amount: 100 })).toBe("LOAN_CREDIT");
  });
  it("reads CSV with quoted fields and day-first dates", () => {
    expect(parseStatementCsv('Date,Narration,Debit,Credit,Balance\n25/11/2026,"SALARY, NOV",,"300,000.00",310000\n2026-11-28,LOAN,20000.50,,')).toEqual([
      { date: "2026-11-25", description: "SALARY, NOV", amount: naira(300_000), balance: naira(310_000) },
      { date: "2026-11-28", description: "LOAN", amount: -2_000_050, balance: null },
    ]);
    expect(() => parseStatementCsv("a,b\n1,2")).toThrow(RangeError);
  });
});

function input(over: Partial<DecisionInput> = {}): DecisionInput {
  const p = over.product ?? product();
  return {
    policy: DEFAULT_POLICY, product: p, requested: naira(60_000), age: 32, employmentStatus: "FULL_TIME", employmentMonths: 30, employerApproved: true,
    affordability: assessAffordability({ salary: naira(300_000), otherIncome: 0, existingMonthlyDebt: naira(20_000), employmentStatus: "FULL_TIME", requested: over.requested ?? naira(60_000), term: "3M", product: p, policyMaxDtiBps: 2500 }),
    reconciliation: reconcileObligations([ob("DECLARED", "Fairloan", 20_000), ob("BUREAU", "Fairloan", 20_000)], opts),
    verifiedSalary: naira(300_000), declaredSalary: naira(300_000), statement: analyseStatement(lines),
    bureau: { score: 720, overdueCount: 0, defaultCount: 0, worstDaysPastDue: 0 },
    identityVerified: true, phoneVerified: true, accountRestricted: false, complianceHold: false, openRiskWeight: 0, riskHoldWeight: 100,
    activeParatusLoans: 0, paratusHistory: { settled: 0, everLate: false, writtenOff: false }, ...over,
  };
}

describe("decision engine", () => {
  it("approves a clean application", () => {
    const d = decide(input());
    expect(d.outcome).toBe("APPROVE");
    expect(d.score).toBeGreaterThanOrEqual(80);
    expect(d.breakdown.reduce((t, l) => t + l.max, 0)).toBe(100);
  });
  it("offers a reduced amount when the request is too high", () => {
    const d = decide(input({ requested: naira(400_000) }));
    expect(d).toMatchObject({ outcome: "APPROVE", reasonCodes: ["APPROVED_REDUCED_AMOUNT"], recommended: naira(165_000) });
  });
  it.each<[string, Partial<DecisionInput>, string, string]>([
    ["failed KYC", { identityVerified: false }, "REFER_TO_COMPLIANCE", "KYC_INCOMPLETE"],
    ["compliance hold", { complianceHold: true }, "REFER_TO_COMPLIANCE", "COMPLIANCE_HOLD"],
    ["restricted account", { accountRestricted: true }, "REFER_TO_COMPLIANCE", "ACCOUNT_RESTRICTED"],
    ["risk indicators", { openRiskWeight: 100 }, "REFER_TO_COMPLIANCE", "FRAUD_INDICATORS"],
    ["age", { age: 65 }, "DECLINE", "AGE_OUT_OF_RANGE"],
    ["default", { bureau: { score: 800, overdueCount: 1, defaultCount: 1, worstDaysPastDue: 200 } }, "DECLINE", "SERIOUS_DELINQUENCY"],
    ["too many loans", { activeParatusLoans: 1 }, "DECLINE", "MAX_ACTIVE_LOANS"],
    ["no statement", { statement: null }, "MANUAL_REVIEW", "STATEMENT_MISSING"],
    ["bureau outage", { bureau: null }, "MANUAL_REVIEW", "BUREAU_MISSING"],
    ["overstated salary", { declaredSalary: naira(500_000) }, "MANUAL_REVIEW", "INCOME_VARIANCE"],
  ])("a high score cannot override %s", (_, over, outcome, code) => {
    const d = decide(input(over));
    expect(d.outcome).toBe(outcome);
    expect(d.reasonCodes).toContain(code);
  });
  it("declines when DTI is over the limit", () => {
    const p = product();
    const affordability = assessAffordability({ salary: naira(300_000), otherIncome: 0, existingMonthlyDebt: naira(76_000), employmentStatus: "FULL_TIME", requested: naira(60_000), term: "3M", product: p, policyMaxDtiBps: 2500 });
    expect(decide(input({ affordability }))).toMatchObject({ outcome: "DECLINE", reasonCodes: ["DTI_EXCEEDED"], recommended: 0 });
  });
  it("makes guarantor products conditional", () => {
    expect(decide(input({ product: product({ requireGuarantor: true }) })).outcome).toBe("CONDITIONAL_APPROVAL");
  });
  it("never leaks internal reasons to customers", () => {
    expect(customerReasons(["COMPLIANCE_HOLD", "FRAUD_INDICATORS"])).toEqual(["Your application did not meet our lending criteria at this time."]);
  });
});
