import { describe, expect, it } from "vitest";
import { assessAffordability, monthlyEquivalent, totalMonthlyDebt, type AffordabilityInput } from "@/domain/affordability";
import { naira } from "@/domain/money";
import { product } from "../support/fixtures";

const input = (over: Partial<AffordabilityInput> = {}): AffordabilityInput => ({
  salary: naira(300_000), otherIncome: 0, existingMonthlyDebt: naira(45_000), employmentStatus: "FULL_TIME",
  requested: naira(100_000), term: "3M", product: product(), policyMaxDtiBps: 2500, ...over,
});

describe("DTI engine", () => {
  it("reproduces the worked example in the product brief", () => {
    const r = assessAffordability(input());
    expect(r.maxMonthlyDebt).toBe(naira(75_000));
    expect(r.existingMonthlyDebt).toBe(naira(45_000));
    expect(r.availableCapacity).toBe(naira(30_000));
    expect(r.currentDtiBps).toBe(1500);
    expect(r.principalBeforePricing).toBe(naira(90_000));
    expect(r.maxPrincipal).toBe(naira(90_000));
    expect(r.status).toBe("LIMITED_AFFORDABILITY");
    expect(r.projectedDtiBps).toBe(2500);
  });

  it("lowers the amount once interest and fees are priced in", () => {
    const priced = assessAffordability(input({ product: product({ interestModel: "REDUCING", ratePercent: 4, fees: [{ code: "MGT", label: "Fee", type: "PERCENT", value: 200, capKobo: null, timing: "WITH_REPAYMENT" }] }) }));
    expect(priced.maxPrincipal).toBeLessThan(naira(90_000));
    expect(priced.priced!.monthlyCommitment).toBeLessThanOrEqual(naira(30_000));
  });

  it("is within threshold with no existing debt", () => {
    expect(assessAffordability(input({ existingMonthlyDebt: 0 })).status).toBe("WITHIN_THRESHOLD");
  });

  it("is outside threshold when existing debt uses up the limit", () => {
    const r = assessAffordability(input({ existingMonthlyDebt: naira(80_000) }));
    expect(r.status).toBe("OUTSIDE_THRESHOLD");
    expect(r.availableCapacity).toBe(0);
    expect(r.priced).toBeNull();
  });

  it("applies the lower of product and company DTI limits", () => {
    expect(assessAffordability(input({ policyMaxDtiBps: 2000 })).maxMonthlyDebt).toBe(naira(60_000));
    expect(assessAffordability(input({ policyMaxDtiBps: 4000 })).maxMonthlyDebt).toBe(naira(75_000));
  });

  it("counts other income only when the product allows it, at its weight", () => {
    expect(assessAffordability(input({ otherIncome: naira(100_000) })).eligibleIncome).toBe(naira(300_000));
    expect(assessAffordability(input({ otherIncome: naira(100_000), product: product({ includeOtherIncome: true }) })).eligibleIncome).toBe(naira(350_000));
  });

  it("reports product criteria separately from affordability", () => {
    expect(assessAffordability(input({ employmentStatus: "SELF_EMPLOYED" })).status).toBe("PRODUCT_CRITERIA_NOT_MET");
    expect(assessAffordability(input({ existingMonthlyDebt: 0, salary: naira(45_000), requested: naira(10_000) })).criteriaFailures[0]).toContain("₦50,000");
  });

  it("rejects a term the product does not offer", () => {
    expect(() => assessAffordability(input({ term: "6M" }))).toThrow(RangeError);
  });

  it("never lets the projected ratio pass the limit, for odd incomes and every pricing model", () => {
    for (const interestModel of ["ZERO", "FLAT", "REDUCING", "DAILY"] as const)
      for (const repayment of ["MONTHLY", "WEEKLY", "BIWEEKLY", "BULLET"] as const)
        for (const salary of [7_777_777, 12_345_678, 30_000_001, 99_999_999]) {
          const r = assessAffordability(input({ salary, existingMonthlyDebt: 333_333, requested: naira(900_000), product: product({ interestModel, repayment, ratePercent: interestModel === "DAILY" ? 0.2 : 5 }) }));
          if (r.priced) expect(r.existingMonthlyDebt + r.priced.monthlyCommitment).toBeLessThanOrEqual(r.maxMonthlyDebt);
        }
  });
});

describe("existing obligations", () => {
  it("converts repayment patterns to a monthly cost", () => {
    expect(monthlyEquivalent(1_200, "MONTHLY")).toBe(1_200);
    expect(monthlyEquivalent(1_200, "WEEKLY")).toBe(5_200);
    expect(monthlyEquivalent(1_200, "BIWEEKLY")).toBe(2_600);
    expect(monthlyEquivalent(1_200, "QUARTERLY")).toBe(400);
    expect(monthlyEquivalent(1_200, "ONE_OFF")).toBe(1_200);
  });
  it("adds every lender but skips repaid loans", () => {
    expect(totalMonthlyDebt([
      { lenderName: "Bank A", repayment: naira(25_000), frequency: "MONTHLY", status: "ACTIVE" },
      { lenderName: "Lender B", repayment: naira(20_000), frequency: "MONTHLY", status: "OVERDUE" },
      { lenderName: "Old", repayment: naira(9_000), frequency: "MONTHLY", status: "SETTLED" },
    ])).toBe(naira(45_000));
  });
});
