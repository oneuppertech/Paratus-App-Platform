import { describe, expect, it } from "vitest";
import { addMonths, adjustDueDate, ageOn, lagosToday, nextMonthlyDay } from "@/domain/dates";
import { naira, sum } from "@/domain/money";
import { amortisedPayment, buildSchedule, effectiveAnnualRateBps, maxAffordablePrincipal, periodCount, priceLoan } from "@/domain/pricing";
import { product } from "../support/fixtures";

describe("pricing", () => {
  it("amortises with the standard formula", () => {
    // 100,000 at 5% a month over 3 months = 36,720.86
    expect(amortisedPayment(naira(100_000), 0.05, 3)).toBe(3_672_086);
  });

  it("uses simple interest, not amortisation, for a single-payment loan", () => {
    const p = priceLoan(product({ repayment: "BULLET", interestModel: "REDUCING", ratePercent: 6, terms: ["15D"] }), naira(50_000), "15D");
    expect(p.periods).toHaveLength(1);
    expect(p.interest).toBe(naira(1_500));
    expect(p.monthlyCommitment).toBe(naira(51_500));
  });

  it("prices daily interest by the day", () => {
    expect(priceLoan(product({ repayment: "BULLET", interestModel: "DAILY", ratePercent: 0.2 }), naira(50_000), "14D").interest).toBe(naira(1_400));
  });

  it("prices flat interest on the original principal", () => {
    expect(priceLoan(product({ interestModel: "FLAT", ratePercent: 5 }), naira(90_000), "3M").interest).toBe(naira(13_500));
  });

  it("itemises fees, caps them and separates deducted from repaid", () => {
    const p = priceLoan(product({ fees: [
      { code: "A", label: "Admin", type: "PERCENT", value: 500, capKobo: naira(2_000), timing: "DEDUCTED" },
      { code: "B", label: "Service", type: "FIXED", value: naira(900), capKobo: null, timing: "WITH_REPAYMENT" },
    ] }), naira(100_000), "3M");
    expect(p.netDisbursement).toBe(naira(98_000));
    expect(p.totalRepayable).toBe(naira(100_900));
    expect(p.totalCost).toBe(naira(2_900));
  });

  it("always sums back to the exact principal and total, to the kobo", () => {
    for (const interestModel of ["ZERO", "FLAT", "REDUCING", "DAILY"] as const)
      for (const repayment of ["BULLET", "MONTHLY", "BIWEEKLY", "WEEKLY"] as const)
        for (const principal of [1_000_001, 9_999_999, 33_333_333])
          for (const term of ["1M", "3M", "90D"]) {
            const p = priceLoan(product({ interestModel, repayment, ratePercent: interestModel === "DAILY" ? 0.15 : 4.5 }), principal, term);
            expect(sum(p.periods.map((x) => x.principal))).toBe(principal);
            expect(sum(p.periods.map((x) => x.total))).toBe(p.totalRepayable);
            expect(p.periods.every((x) => x.principal >= 0 && x.interest >= 0)).toBe(true);
          }
  });

  it("finds the largest principal that fits, and the next step up does not", () => {
    const terms = product({ interestModel: "REDUCING", ratePercent: 5 });
    const max = maxAffordablePrincipal(terms, "3M", naira(30_000), naira(1_000_000), naira(1_000));
    expect(priceLoan(terms, max, "3M").monthlyCommitment).toBeLessThanOrEqual(naira(30_000));
    expect(priceLoan(terms, max + naira(1_000), "3M").monthlyCommitment).toBeGreaterThan(naira(30_000));
    // Matches the closed form P = A·((1+r)^n − 1) / (r(1+r)^n), rounded down to a step.
    expect(max).toBe(Math.floor((30_000 * (1.05 ** 3 - 1)) / (0.05 * 1.05 ** 3) / 1000) * naira(1_000));
  });

  it("counts periods per frequency", () => {
    expect([periodCount("WEEKLY", "28D"), periodCount("BIWEEKLY", "28D"), periodCount("MONTHLY", "90D"), periodCount("BULLET", "3M"), periodCount("WEEKLY", "3M")]).toEqual([4, 2, 3, 1, 13]);
  });
});

describe("schedules and dates", () => {
  const terms = product({ interestModel: "REDUCING", ratePercent: 5 });
  it("starts on the salary date and moves off weekends and holidays", () => {
    const s = buildSchedule(terms, priceLoan(terms, naira(90_000), "3M"), "3M", { startDate: "2027-01-05", firstDueDate: "2027-01-30", convention: "NEXT_BUSINESS_DAY", holidays: new Set(["2027-03-01"]) });
    // 30 Jan 2027 is a Saturday; 28 Feb is a Sunday and 1 Mar is configured as a holiday.
    expect(s.map((x) => x.dueDate)).toEqual(["2027-02-01", "2027-03-02", "2027-03-30"]);
  });
  it("handles month ends, leap years and age", () => {
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2027-12-31", 2)).toBe("2028-02-29");
    expect(nextMonthlyDay("2027-02-10", 31)).toBe("2027-02-28");
    expect(nextMonthlyDay("2027-02-28", 28)).toBe("2027-03-28");
    expect(ageOn("2000-06-15", "2026-06-14")).toBe(25);
    expect(ageOn("2000-06-15", "2026-06-15")).toBe(26);
    expect(adjustDueDate("2027-01-30", "PREVIOUS_BUSINESS_DAY")).toBe("2027-01-29");
  });
  it("uses the Lagos calendar day", () => {
    expect(lagosToday(new Date("2026-12-28T23:30:00Z"))).toBe("2026-12-29");
  });
  it("discloses an effective annual rate that includes deducted fees", () => {
    const s = [{ number: 1, principal: 100_000, interest: 10_000, fees: 0, total: 110_000, periodStart: "2027-01-01", dueDate: "2028-01-01" }];
    expect(effectiveAnnualRateBps(100_000, "2027-01-01", s)).toBe(1000);
    expect(effectiveAnnualRateBps(95_000, "2027-01-01", s)!).toBeGreaterThan(1000);
  });
});
