import { beforeEach, describe, expect, it } from "vitest";
import { resetBreakers } from "@/server/integrations";
import { anyone, apply, Client, createAccount, customerOf, db, drain, lastMessage, offerOf, onboard, otpFor, PASSWORD, persona, personal, tokenIn, verifyIdentity, verifyPhone } from "../support/client";

// Provider faults are simulated below, and a tripped breaker would spill into the next test.
beforeEach(resetBreakers);

const calc = (over = {}) => ({ monthly_net_salary: 300_000, employment_status: "FULL_TIME", requested_loan_amount: 150_000, repayment_duration: "3M", product_code: "SALARY_ADVANCE", existing_obligations: [], ...over });
const debt = (n: string, m: number) => ({ lender_name: n, loan_type: "PERSONAL_LOAN", outstanding_balance: m * 5, monthly_repayment: m });

describe("eligibility calculator", () => {
  it("works out the brief's example without creating a customer", async () => {
    const c = new Client(), before = await db.customer.count(), reports = await db.bureauReport.count();
    const r = await c.ok("/eligibility/calculate", calc({ existing_obligations: [debt("A", 25_000), debt("B", 20_000)] }));
    expect(JSON.stringify(r)).toMatch(/75000/);
    expect(JSON.stringify(r)).toMatch(/45000/);
    expect(JSON.stringify(r)).toMatch(/30000/);
    expect(await db.customer.count()).toBe(before);
    expect(await db.bureauReport.count()).toBe(reports);
  });
  it("says no to a borrower already over the limit", async () => {
    const r = await new Client().ok("/eligibility/calculate", calc({ existing_obligations: [debt("A", 80_000)] }));
    expect(String(r.eligibility_status ?? r.status)).toBe("OUTSIDE_THRESHOLD");
  });
  it.each([[{ monthly_net_salary: 0 }], [{ monthly_net_salary: -5 }], [{ requested_loan_amount: "a lot" }], [{ product_code: "NOPE" }]])("rejects %j", async (bad) => {
    expect((await new Client().post("/eligibility/calculate", calc(bad))).status).toBeGreaterThanOrEqual(400);
  });
});

describe("identity checks", () => {
  it("stops at a BVN failure without saying which detail differed", async () => {
    const c = new Client(), w = { ...persona(1), lastName: "Wrongname", phone: "+2348000000191", email: "bvnfail@example.com" };
    await c.ok("/onboarding/personal-information", personal(w));
    const r = await c.post("/onboarding/verify-bvn");
    expect(r.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(r.body)).not.toMatch(/surname|last name|date of birth|Okonkwo/i);
    expect((await c.post("/onboarding/verify-nin")).status).toBe(409);
    expect((await c.post("/onboarding/send-otp")).status).toBe(409);
  });
  it("stops when the NIN disagrees with a verified BVN", async () => {
    const c = new Client(), w = persona(2);
    await c.ok("/onboarding/personal-information", personal(w));
    await c.ok("/onboarding/verify-bvn");
    expect((await c.post("/onboarding/verify-nin")).status).toBeGreaterThanOrEqual(400);
    expect((await customerOf(w)).kycStatus).not.toBe("VERIFIED");
    expect((await c.post("/onboarding/send-otp")).status).toBe(409);
  });
  it.each([["00000000071", "timeout"], ["00000000072", "outage"], ["00000000073", "error"]])("treats a provider %s %s as retryable, not as a failed customer", async (bvn) => {
    const c = new Client(), w = anyone({ bvn });
    await c.ok("/onboarding/personal-information", personal(w));
    expect((await c.post("/onboarding/verify-bvn")).status).toBe(503);
    expect((await customerOf(w)).kycStatus).not.toBe("FAILED");
  }, 60_000);
  it("locks identity checks after repeated mismatches", async () => {
    const c = new Client(), w = { ...persona(1), firstName: "Different", phone: "+2348000000192", email: "lock@example.com" };
    await c.ok("/onboarding/personal-information", personal(w));
    const seen: number[] = [];
    for (let i = 0; i < 5; i++) seen.push((await c.post("/onboarding/verify-bvn")).status);
    expect(seen.at(-1)).toBe(429);
  });
  it("hides BVN and NIN at rest and in responses", async () => {
    const c = new Client(), w = anyone();
    await verifyIdentity(c, w);
    const row = await customerOf(w);
    expect(JSON.stringify(row)).not.toContain(w.bvn);
    expect(JSON.stringify((await c.get("/onboarding/status")).body)).not.toContain(w.bvn);
  });
});

describe("phone and email", () => {
  it("rejects a wrong code, then locks after repeated guesses", async () => {
    const c = new Client(), w = anyone();
    await verifyIdentity(c, w);
    await c.ok("/onboarding/send-otp");
    const real = await otpFor(w), wrong = real === "123456" ? "654321" : "123456";
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await c.post("/onboarding/verify-otp", { code: wrong })).status);
    expect(codes[0]).toBe(422);
    expect((await c.post("/onboarding/verify-otp", { code: real })).status).not.toBe(200);
    expect((await customerOf(w)).phoneVerificationStatus).not.toBe("VERIFIED");
  });
  it("accepts a code once and stores only its hash", async () => {
    const c = new Client(), w = anyone();
    await verifyIdentity(c, w);
    await c.ok("/onboarding/send-otp");
    const code = await otpFor(w);
    expect(JSON.stringify(await db.otpSession.findMany({ where: { customerId: (await customerOf(w)).id } }))).not.toContain(`"${code}"`);
    await c.ok("/onboarding/verify-otp", { code });
    expect((await c.post("/onboarding/verify-otp", { code })).status).not.toBe(200);
  });
  it("spends an email link once", async () => {
    const c = new Client(), w = anyone();
    await verifyIdentity(c, w);
    await verifyPhone(c, w);
    await c.ok("/onboarding/send-email-verification", { email: w.email, confirmEmail: w.email });
    const token = tokenIn(await lastMessage("EMAIL", w.email, "token="));
    expect(await db.authToken.count({ where: { tokenHash: token } })).toBe(0);
    await c.ok("/auth/verify-email", { token });
    expect((await new Client().post("/auth/verify-email", { token })).status).toBeGreaterThanOrEqual(400);
  });
  it("resumes an interrupted registration on another device", async () => {
    const c = new Client(), w = anyone();
    await verifyIdentity(c, w);
    await verifyPhone(c, w);
    await c.ok("/onboarding/send-email-verification", { email: w.email, confirmEmail: w.email });
    await lastMessage("EMAIL", w.email, "token=");
    const phone = new Client();
    expect((await phone.get("/onboarding/status")).status).toBe(401);
    await phone.ok("/onboarding/resume", { reference: (await customerOf(w)).reference, email: w.email });
    await phone.ok("/auth/verify-email", { token: tokenIn(await lastMessage("EMAIL", w.email, "token=")) });
    expect((await phone.ok("/onboarding/status", undefined, "GET")).phoneVerified).toBe(true);
  });
  it("will not create an account before the checks are done", async () => {
    const c = new Client(), w = anyone();
    await verifyIdentity(c, w);
    expect((await c.post("/auth/register", { password: PASSWORD, confirmPassword: PASSWORD, acceptTerms: true, acceptPrivacy: true })).status).toBe(409);
  });
  it("flags a second registration with the same BVN and does not reveal it", async () => {
    const w = anyone();
    await createAccount(new Client(), w);
    const c = new Client(), copy = anyone({ bvn: w.bvn, nin: w.nin });
    await c.ok("/onboarding/personal-information", personal(copy));
    const r = await c.post("/onboarding/verify-bvn");
    expect(JSON.stringify(r.body)).not.toMatch(/another|already|duplicate/i);
    expect((await db.riskAlert.findMany({ where: { customer: { phone: copy.phone } } })).map((a) => a.rule)).toContain("duplicateBvn");
  });
});

describe("credit decisions", () => {
  const loan = (lenderName: string, repayment: number, outstanding: number) => ({ lenderName, loanType: "PERSONAL_LOAN", outstanding, repayment, frequency: "MONTHLY", status: "ACTIVE" });
  it("approves a clean customer with no loans", async () => {
    const w = persona(1), c = await onboard(w), a = await apply(c, w, 150_000);
    expect(a.status).toBe("OFFER_ISSUED");
    expect((await offerOf(a.id)).principalKobo).toBe(15_000_000);
  });
  it("sends an undeclared loan to an underwriter", async () => {
    const w = persona(3), c = await onboard(w), a = await apply(c, w, 100_000);
    expect(a.status).toBe("MANUAL_REVIEW");
    expect((await db.creditAssessment.findFirstOrThrow({ where: { applicationId: a.id } })).reconciliationStatus).toBe("UNDECLARED_OBLIGATION_IDENTIFIED");
  });
  it("declines above 25% DTI", async () => {
    const w = persona(4), c = await onboard(w, [loan("First Demo Bank", 50_000, 600_000), loan("QuickNaira Demo", 35_000, 70_000)]);
    expect((await apply(c, w, 100_000)).status).toBe("DECLINED");
  });
  it("offers less when several loans leave less room", async () => {
    const w = persona(5), c = await onboard(w, [loan("First Demo Bank", 25_000, 250_000), loan("QuickNaira Demo", 20_000, 60_000)]), a = await apply(c, w, 150_000);
    expect(a.status).toBe("OFFER_ISSUED");
    const o = await offerOf(a.id);
    expect(o.principalKobo).toBeLessThan(15_000_000);
    const x = await db.creditAssessment.findFirstOrThrow({ where: { applicationId: a.id } });
    expect(x.projectedDtiBps).toBeLessThanOrEqual(2_500);
  });
  it("declines a serious default", async () => {
    const w = persona(6), c = await onboard(w, [loan("First Demo Bank", 15_000, 400_000)]);
    expect((await apply(c, w, 80_000)).status).toBe("DECLINED");
  });
  it("holds a possible PEP without telling the customer", async () => {
    const w = persona(7), c = await onboard(w);
    await drain();
    const a = await apply(c, w, 100_000);
    expect(a.status).not.toBe("OFFER_ISSUED");
    const seen = JSON.stringify([(await c.get(`/loan-applications/${a.id}`)).body, (await c.get("/loan-applications")).body, (await c.get("/privacy/export")).body, await db.notification.findMany({ where: { customer: { phone: w.phone } } })]);
    expect(seen).not.toMatch(/\bPEP\b|sanction|politically|suspicious|complianceHold|COMPLIANCE_HOLD/i);
    expect(await db.complianceCase.count({ where: { customer: { phone: w.phone }, type: "PEP" } })).toBe(1);
  });
});
