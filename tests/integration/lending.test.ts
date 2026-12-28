import { describe, expect, it } from "vitest";
import { signWebhook } from "@/server/crypto";
import { runDailyServicing } from "@/server/services/loans";
import { addDays, lagosToday } from "@/domain/dates";
import { accept, anyone, apply, as, borrower, Client, customerOf, db, drain, onboard, payCard, payOut, persona, settleJobs, twoPerson } from "../support/client";

const balance = async (id: string) => { const l = await db.loan.findUniqueOrThrow({ where: { id } }); return l.outstandingPrincipalKobo + l.outstandingInterestKobo + l.outstandingFeesKobo; };
const webhook = (type: string, data: object, id = `EVT-${crypto.randomUUID()}`) => { const body = JSON.stringify({ id, type, data }); return new Client().send("POST", "/webhooks/payments", body, { "x-paratus-signature": signWebhook(body) }); };

describe("payout", () => {
  it("pays out after a second person approves, then builds the schedule", async () => {
    const { loanId } = await borrower();
    const l = await db.loan.findUniqueOrThrow({ where: { id: loanId }, include: { instalments: true, transactions: true } });
    expect(l.status).toBe("ACTIVE");
    expect(l.instalments).toHaveLength(3);
    expect(l.instalments.reduce((t, i) => t + i.principalKobo, 0)).toBe(l.principalKobo);
    expect(l.transactions.length).toBeGreaterThan(0);
  });
  it("records a failed payout and lets staff retry it", async () => {
    const w = persona(8), c = await onboard(w), a = await apply(c, w, 90_000), loanId = await accept(c, a.id);
    await payOut(loanId);
    expect((await db.loanApplication.findUniqueOrThrow({ where: { id: a.id } })).status).toBe("DISBURSEMENT_FAILED");
    expect(await balance(loanId)).toBe(0);
    const r = await twoPerson(await as("DISBURSEMENT_OFFICER"), await as("OPERATIONS_MANAGER"), "DISBURSEMENT_RELEASE", { action: "RETRY", loanId });
    expect(r.status).toBe(200);
    expect(await db.disbursement.count({ where: { loanId } })).toBe(2);
  });
  it("cannot be sent twice", async () => {
    const w = anyone(), c = await onboard(w), a = await apply(c, w, 90_000), loanId = await accept(c, a.id);
    const d = await db.disbursement.findFirstOrThrow({ where: { loanId } });
    const maker = await as("DISBURSEMENT_OFFICER"), checker = await as("OPERATIONS_MANAGER");
    const payload = { action: "RELEASE", disbursementId: d.id };
    await maker.ok("/admin/approvals", { type: "DISBURSEMENT_RELEASE", payload, reason: "First request" });
    expect((await maker.post("/admin/approvals", { type: "DISBURSEMENT_RELEASE", payload, reason: "Second request" })).status).toBe(409);
    const req = await db.approvalRequest.findFirstOrThrow({ where: { type: "DISBURSEMENT_RELEASE", status: "PENDING" } });
    const both = await Promise.all([1, 2].map(() => checker.post(`/admin/approvals/${req.id}/decision`, { approve: true })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    await settleJobs();
    expect(await db.sandboxTransaction.count({ where: { kind: "DISBURSEMENT", ref: { contains: d.idempotencyKey } } })).toBe(1);
  });
  it("accepts an offer once, even when clicked twice", async () => {
    const w = anyone(), c = await onboard(w), a = await apply(c, w, 90_000);
    const o = await db.loanOffer.findFirstOrThrow({ where: { applicationId: a.id } });
    const both = await Promise.all([1, 2].map(() => c.post(`/loan-offers/${o.id}/accept`, { acceptTerms: true, confirmAccount: true })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await db.loan.count({ where: { applicationId: a.id } })).toBe(1);
  });
});

describe("repayment", () => {
  it("takes a part payment and reduces the balance by exactly that much", async () => {
    const { c, loanId } = await borrower();
    const before = await balance(loanId);
    const id = await payCard(c, loanId, 10_000);
    expect((await db.payment.findUniqueOrThrow({ where: { id } })).status).toBe("SUCCESSFUL");
    expect(before - (await balance(loanId))).toBe(1_000_000);
  });
  it("returns the original for a repeated idempotency key", async () => {
    const { c, loanId } = await borrower();
    const key = crypto.randomUUID(), body = { amount: 5_000, purpose: "REPAYMENT", method: "CARD", idempotencyKey: key };
    await Promise.all([c.post(`/loans/${loanId}/repay`, body), c.post(`/loans/${loanId}/repay`, body)]);
    await c.ok(`/loans/${loanId}/repay`, body);
    expect(await db.payment.count({ where: { loanId } })).toBe(1);
  });
  it("applies a repeated provider notice once", async () => {
    const { c, loanId } = await borrower();
    const before = await balance(loanId), id = await payCard(c, loanId, 5_000), { providerRef } = await db.payment.findUniqueOrThrow({ where: { id } });
    for (const event of ["EVT-same-1", "EVT-same-1", "EVT-other-2"]) expect((await webhook("payment.updated", { provider_ref: providerRef }, event)).status).toBe(200);
    expect(before - (await balance(loanId))).toBe(500_000);
  });
  it("never trusts an amount or status written in a notice", async () => {
    const { c, loanId } = await borrower();
    const before = await balance(loanId);
    await c.ok(`/loans/${loanId}/repay`, { amount: 5_000, purpose: "REPAYMENT", method: "CARD", idempotencyKey: crypto.randomUUID() });
    const p = await db.payment.findFirstOrThrow({ where: { loanId } });
    await webhook("payment.updated", { provider_ref: p.providerRef, status: "SUCCESSFUL", amount_kobo: 99_999_999 });
    expect(await balance(loanId)).toBe(before);
  });
  it("settles early for less than the full contract and closes the loan", async () => {
    const { c, loanId } = await borrower();
    const full = await balance(loanId), q = await c.ok(`/loans/${loanId}/settlement-quote`, undefined, "GET");
    const amount = Number(q.total ?? q.totalKobo ?? q.amountKobo);
    expect(amount).toBeGreaterThan(0);
    expect(amount).toBeLessThan(full);
    await payCard(c, loanId, undefined, "SETTLEMENT");
    const l = await db.loan.findUniqueOrThrow({ where: { id: loanId } });
    expect(["SETTLED", "CLOSED"]).toContain(l.status);
    expect(await balance(loanId)).toBe(0);
  });
  it("credits a bank transfer to the customer's virtual account", async () => {
    const { c, w, loanId } = await borrower();
    await drain();
    const va = await db.virtualAccount.findFirstOrThrow({ where: { customerId: (await customerOf(w)).id } }), before = await balance(loanId);
    await c.ok("/sandbox/transfer", { accountNumber: va.accountNumber, amount: 7_500 });
    expect(before - (await balance(loanId))).toBe(750_000);
  });
  it("reverses a payment with two people and restores the balance", async () => {
    const { c, loanId } = await borrower();
    const before = await balance(loanId), paymentId = await payCard(c, loanId, 8_000);
    expect((await twoPerson(await as("FINANCE_OFFICER"), await as("OPERATIONS_MANAGER"), "PAYMENT_REVERSAL", { paymentId })).status).toBe(200);
    expect(await balance(loanId)).toBe(before);
  });
  it("marks late loans overdue, opens collections, and limits reminders", async () => {
    const { loanId } = await borrower();
    const first = await db.instalment.findFirstOrThrow({ where: { loanId }, orderBy: { number: "asc" } });
    await runDailyServicing(addDays(first.dueDate.toISOString().slice(0, 10), 40));
    const l = await db.loan.findUniqueOrThrow({ where: { id: loanId }, include: { collectionCase: true } });
    expect(l.status).toBe("OVERDUE");
    expect(l.daysPastDue).toBeGreaterThan(30);
    const officer = await as("COLLECTIONS_OFFICER");
    await officer.ok(`/admin/collections/${l.collectionCase!.id}`, { action: "DISPUTE_OPEN", body: "Customer disputes the balance" });
    expect((await officer.post(`/admin/collections/${l.collectionCase!.id}`, { action: "REMINDER", body: "Reminder" })).status).toBe(409);
    await runDailyServicing(lagosToday());
  });
  it("restructures without changing what is owed", async () => {
    const { loanId } = await borrower();
    const before = await db.loan.findUniqueOrThrow({ where: { id: loanId } });
    const r = await twoPerson(await as("COLLECTIONS_OFFICER"), await as("OPERATIONS_MANAGER"), "RESTRUCTURE", { loanId, months: 5, firstDueDate: addDays(lagosToday(), 30) });
    expect(r.status).toBe(200);
    expect((await db.loan.findUniqueOrThrow({ where: { id: loanId } })).outstandingPrincipalKobo).toBe(before.outstandingPrincipalKobo);
    expect(await db.instalment.count({ where: { loanId, superseded: false } })).toBeGreaterThanOrEqual(5);
  });
});

describe("staff decisions", () => {
  const review = async () => { const w = anyone(), c = await onboard(w); await db.statementImport.updateMany({ where: { customerId: (await customerOf(w)).id }, data: { status: "SUPERSEDED" } }); await db.incomeRecord.updateMany({ where: { customerId: (await customerOf(w)).id }, data: { verifiedKobo: null, classification: "CUSTOMER_DECLARED" } }); const a = await apply(c, w, 90_000); return { c, w, id: a.id, status: a.status }; };
  it("approves within a confirmed limit only", async () => {
    const { id, status } = await review();
    expect(status).toBe("MANUAL_REVIEW");
    const under = await as("UNDERWRITER"), analyst = await as("CREDIT_ANALYST");
    const approve = { decision: "APPROVE", reasonCode: "APPROVE_VERIFIED", note: "Payslip matches", amount: 90_000 };
    expect((await analyst.post(`/credit-assessment/${id}/decision`, approve)).status).toBe(403);
    expect((await under.post(`/credit-assessment/${id}/decision`, approve)).status).toBe(403);
    const role = await db.role.findUniqueOrThrow({ where: { key: "UNDERWRITER" } });
    expect((await twoPerson(await as("IT_ADMINISTRATOR"), await as("MANAGING_DIRECTOR"), "AUTHORITY_CHANGE", { roleId: role.id, maxAmountKobo: 10_000_000 })).status).toBe(200);
    expect((await under.post(`/credit-assessment/${id}/decision`, approve)).status).toBe(409); // income still unverified
    await analyst.ok(`/credit-assessment/${id}/income`, { amount: 400_000, method: "PAYSLIP_VERIFIED", note: "Three payslips checked" });
    await under.ok(`/credit-assessment/${id}/decision`, approve);
    expect((await db.loanApplication.findUniqueOrThrow({ where: { id } })).status).toBe("OFFER_ISSUED");
  });
  it("asks for information, and the customer can answer", async () => {
    const { c, id } = await review();
    await (await as("CREDIT_ANALYST")).ok(`/credit-assessment/${id}/decision`, { decision: "REQUEST_INFORMATION", reasonCode: "INFO_INCOME", note: "No statement", request: "Please send three payslips" });
    expect((await c.get(`/loan-applications/${id}/status`)).body.status).toBe("INFORMATION_REQUIRED");
    await c.ok(`/loan-applications/${id}/respond`);
    await drain();
    expect((await c.get(`/loan-applications/${id}/status`)).body.status).not.toBe("INFORMATION_REQUIRED");
  });
});

describe("product changes", () => {
  it("apply to new loans only, after approval", async () => {
    const { loanId } = await borrower();
    const p = await db.loanProduct.findUniqueOrThrow({ where: { code: "SALARY_ADVANCE" }, include: { versions: { where: { status: "ACTIVE" } } } });
    const before = await db.instalment.findMany({ where: { loanId }, orderBy: { number: "asc" } });
    const maker = await as("OPERATIONS_MANAGER"), checker = await as("CREDIT_RISK_MANAGER");
    await maker.ok(`/admin/loan-products/${p.id}`, { name: p.name, description: p.description, active: true, config: { ...(p.versions[0].config as object), ratePercent: 5 }, reason: "Pricing review" }, "PATCH");
    expect((await db.loanProductVersion.findFirstOrThrow({ where: { productId: p.id, status: "ACTIVE" } })).id).toBe(p.versions[0].id);
    const r = await db.approvalRequest.findFirstOrThrow({ where: { type: "PRODUCT_CHANGE", status: "PENDING" } });
    await checker.ok(`/admin/approvals/${r.id}/decision`, { approve: true });
    expect((await db.loanProductVersion.findFirstOrThrow({ where: { productId: p.id, status: "ACTIVE" } })).id).not.toBe(p.versions[0].id);
    expect(await db.instalment.findMany({ where: { loanId }, orderBy: { number: "asc" } })).toEqual(before);
  });
});
