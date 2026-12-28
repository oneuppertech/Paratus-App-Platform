import { describe, expect, it } from "vitest";
import { DEFAULT_POLICY } from "@/domain/config";
import { sum } from "@/domain/money";
import { APPROVAL_TYPES, PERMISSIONS, ROLES } from "@/domain/permissions";
import { accruedInterest, allocatePayment, arrearsBand, instalmentStatus, loanPosition, settlementQuote, type InstalmentState } from "@/domain/servicing";
import { assertTransition, canWorkOn, nextStates, TransitionError } from "@/domain/state-machine";

const inst = (n: number, over: Partial<InstalmentState> = {}): InstalmentState => ({
  id: `i${n}`, number: n, periodStart: `2027-0${n}-01`, dueDate: `2027-0${n + 1}-01`,
  principalKobo: 10_000, interestKobo: 3_100, feesKobo: 500, principalPaidKobo: 0, interestPaidKobo: 0, feesPaidKobo: 0, ...over,
});
const order = DEFAULT_POLICY.allocationOrder;

describe("repayment allocation", () => {
  it("follows fees, interest, principal, oldest first", () => {
    expect(allocatePayment(14_000, [inst(2), inst(1)], order).allocations).toEqual([
      { instalmentId: "i1", component: "FEES", amount: 500 },
      { instalmentId: "i1", component: "INTEREST", amount: 3_100 },
      { instalmentId: "i1", component: "PRINCIPAL", amount: 10_000 },
      { instalmentId: "i2", component: "FEES", amount: 400 },
    ]);
  });
  it("respects a different approved order", () => {
    expect(allocatePayment(100, [inst(1)], ["PRINCIPAL", "INTEREST", "FEES"]).allocations[0].component).toBe("PRINCIPAL");
  });
  it("accounts for every kobo, including overpayment", () => {
    for (const amount of [1, 499, 13_600, 27_199, 50_000]) {
      const r = allocatePayment(amount, [inst(1), inst(2)], order);
      expect(sum(r.allocations.map((a) => a.amount)) + r.remainder).toBe(amount);
    }
  });
  it("rejects zero, negative and fractional payments", () => {
    for (const bad of [0, -5, 1.5]) expect(() => allocatePayment(bad, [inst(1)], order)).toThrow(RangeError);
  });
});

describe("balances", () => {
  it("accrues interest by the day", () => {
    expect(accruedInterest(inst(1), "2027-01-01")).toBe(0);
    expect(accruedInterest(inst(1), "2027-01-11")).toBe(1_000);
    expect(accruedInterest(inst(1), "2027-02-15")).toBe(3_100);
  });
  it("saves unearned interest on early settlement", () => {
    const q = settlementQuote([inst(1), inst(2)], "2027-01-11", "PRO_RATA");
    expect(q).toMatchObject({ principal: 20_000, fees: 1_000, interest: 1_000, total: 22_000, interestSaved: 5_200 });
    expect(settlementQuote([inst(1), inst(2)], "2027-01-11", "FULL_INTEREST").interestSaved).toBe(0);
  });
  it("reports overdue position and instalment status", () => {
    const p = loanPosition([inst(1, { feesPaidKobo: 500 }), inst(2)], "2027-02-11");
    expect(p).toMatchObject({ daysPastDue: 10, overdue: 13_100, principal: 20_000 });
    expect(instalmentStatus(inst(1), "2027-02-01")).toBe("DUE_TODAY");
    expect(instalmentStatus(inst(1), "2027-02-02")).toBe("OVERDUE");
    expect(instalmentStatus(inst(1, { feesPaidKobo: 500 }), "2027-01-02")).toBe("PARTIALLY_PAID");
  });
  it("bands arrears from configured limits", () => {
    expect([0, 1, 7, 8, 90, 91].map((d) => arrearsBand(d, DEFAULT_POLICY.arrearsBands))).toEqual(["Current", "1–7 days", "1–7 days", "8–14 days", "61–90 days", "Above 90 days"]);
  });
});

describe("state machines", () => {
  it("allows the documented path and blocks shortcuts", () => {
    const path = ["DRAFT", "SUBMITTED", "CREDIT_ASSESSMENT", "APPROVED", "OFFER_ISSUED", "OFFER_ACCEPTED", "DISBURSEMENT_PENDING", "DISBURSED", "CLOSED"] as const;
    for (let i = 1; i < path.length; i++) expect(() => assertTransition("application", path[i - 1], path[i])).not.toThrow();
    expect(() => assertTransition("application", "SUBMITTED", "DISBURSED")).toThrow(TransitionError);
    expect(() => assertTransition("application", "DECLINED", "APPROVED")).toThrow(TransitionError);
    expect(() => assertTransition("disbursement", "SUCCESSFUL", "PROCESSING")).toThrow(TransitionError);
    expect(nextStates("loan", "CLOSED")).toEqual([]);
  });
  it("locks identity stages once passed", () => {
    expect(canWorkOn("BVN_VERIFICATION", "PHONE_VERIFICATION")).toBe(false);
    expect(canWorkOn("ADDRESS", "BVN_VERIFICATION")).toBe(false);
    expect(canWorkOn("INCOME", "ADDRESS")).toBe(true);
    expect(canWorkOn("COMPLETED", "REVIEW")).toBe(false);
  });
});

describe("roles", () => {
  it("grants only known permissions and keeps checkers able to check", () => {
    for (const r of Object.values(ROLES)) for (const p of r.permissions) expect(PERMISSIONS).toHaveProperty([p]);
    for (const t of Object.values(APPROVAL_TYPES)) expect(PERMISSIONS).toHaveProperty([t.checker]);
  });
  it("keeps compliance officers out of credit decisions", () => {
    expect(ROLES.COMPLIANCE_OFFICER.permissions).not.toContain("credit.decide");
    expect(ROLES.CREDIT_ANALYST.permissions).not.toContain("credit.decide");
  });
});
