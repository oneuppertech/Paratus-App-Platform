import type { Customer, Instalment, Loan } from "@/generated/prisma/client";
import type { LoanStatus } from "@/generated/prisma/enums";
import { productConfigSchema, type AllocationComponent } from "@/domain/config";
import { addDays, addMonths, adjustDueDate, fromDbDate, lagosToday, toDbDate, type IsoDate } from "@/domain/dates";
import { formatNaira, sum, type Kobo } from "@/domain/money";
import { buildSchedule, priceLoan } from "@/domain/pricing";
import { allocatePayment, instalmentBalance, instalmentStatus, loanPosition, paidField, settlementQuote, unpaid, type InstalmentState } from "@/domain/servicing";
import { assertTransition } from "@/domain/state-machine";
import { newRef } from "@/lib/ref";
import { audit, SYSTEM, type Actor } from "../audit";
import { decrypt } from "../crypto";
import { db, isUniqueViolation, json, lockLoan, withTx, type Tx } from "../db";
import { badRequest, conflict, notFound, unavailable } from "../errors";
import { call } from "../integrations";
import { enqueue } from "../jobs";
import { getHolidays, getPolicy, getSetting } from "../settings";
import { firstDueDate, setStatus } from "./applications";
import { appLink, notify } from "./notify";

export const toState = (i: Instalment): InstalmentState => ({
  id: i.id, number: i.number, periodStart: fromDbDate(i.periodStart), dueDate: fromDbDate(i.dueDate), principalKobo: i.principalKobo, interestKobo: i.interestKobo, feesKobo: i.feesKobo,
  principalPaidKobo: i.principalPaidKobo, interestPaidKobo: i.interestPaidKobo, feesPaidKobo: i.feesPaidKobo,
});
const liveInstalments = async (tx: Tx, loanId: string) => (await tx.instalment.findMany({ where: { loanId, superseded: false }, orderBy: { number: "asc" } })).map(toState);
const customerActor = (c: Customer, ip?: string): Actor => ({ id: c.userId ?? c.id, label: `Customer ${c.reference}`, ip });

async function moveLoan(tx: Tx, loan: Loan, to: LoanStatus, data: Record<string, unknown> = {}): Promise<Loan> {
  if (loan.status !== to) assertTransition("loan", loan.status, to);
  return tx.loan.update({ where: { id: loan.id }, data: { ...data, status: to } });
}

/** Derives every stored balance and status from the instalments. Call after any change, holding the loan lock. */
export async function refreshLoan(tx: Tx, loanId: string, today: IsoDate = lagosToday()): Promise<Loan> {
  const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId }, include: { productVersion: true } });
  const rows = await liveInstalments(tx, loanId);
  for (const r of rows) {
    const status = instalmentStatus(r, today);
    await tx.instalment.updateMany({ where: { id: r.id, status: { not: status } }, data: { status, paidAt: status === "PAID" ? new Date() : null } });
  }
  const p = loanPosition(rows, today);
  const grace = productConfigSchema.parse(loan.productVersion.config).graceDays;
  const owed = p.principal + p.interest + p.fees;
  const balances = { outstandingPrincipalKobo: p.principal, outstandingInterestKobo: p.interest, outstandingFeesKobo: p.fees, daysPastDue: p.daysPastDue };
  if (["PENDING_DISBURSEMENT", "CLOSED", "CANCELLED"].includes(loan.status)) return loan;
  if (owed === 0) return moveLoan(tx, loan, "SETTLED", { ...balances, settledAt: loan.settledAt ?? new Date() });
  if (loan.status === "WRITTEN_OFF") return tx.loan.update({ where: { id: loanId }, data: balances });
  const late = p.daysPastDue > grace;
  const to: LoanStatus = late ? "OVERDUE" : loan.status === "RESTRUCTURED" ? "RESTRUCTURED" : "ACTIVE";
  return moveLoan(tx, loan, to, { ...balances, settledAt: null });
}

// ── Disbursement ──

export async function releaseDisbursement(tx: Tx, id: string, checkerId: string): Promise<void> {
  const d = await tx.disbursement.findUnique({ where: { id } });
  if (!d) throw notFound("That disbursement");
  assertTransition("disbursement", d.status, "QUEUED");
  await tx.disbursement.update({ where: { id }, data: { status: "QUEUED", releasedById: checkerId } });
  await enqueue(tx, "disbursement.submit", { id }, { dedupeKey: `disburse:${id}` });
}
/** A new attempt is only possible after the last one is confirmed failed; the database enforces one live attempt. */
export async function retryDisbursement(tx: Tx, loanId: string, checkerId: string): Promise<void> {
  await lockLoan(tx, loanId);
  const loan = await tx.loan.findUniqueOrThrow({ where: { id: loanId }, include: { disbursements: { orderBy: { attempt: "desc" }, take: 1 }, application: { include: { offers: { where: { status: "ACCEPTED" } } } } } });
  const last = loan.disbursements[0];
  if (last?.status !== "FAILED") throw conflict("Only a failed disbursement can be retried.");
  const attempt = last.attempt + 1;
  await setStatus(tx, loan.applicationId, "DISBURSEMENT_PENDING", SYSTEM, "Disbursement retry approved");
  const d = await tx.disbursement.create({ data: { loanId, attempt, idempotencyKey: `${loan.reference}-${attempt}`, amountKobo: loan.application.offers[0].netDisbursementKobo, bankAccountId: loan.application.disbursementAccountId!, status: "QUEUED", releasedById: checkerId } });
  await enqueue(tx, "disbursement.submit", { id: d.id }, { dedupeKey: `disburse:${d.id}` });
}

export async function submitDisbursement(id: string): Promise<void> {
  const ready = await withTx(async (tx) => {
    await tx.$queryRaw`SELECT id FROM disbursements WHERE id = ${id} FOR UPDATE`;
    const d = await tx.disbursement.findUniqueOrThrow({ where: { id }, include: { bankAccount: true, loan: { include: { customer: true, application: { include: { offers: { where: { status: "ACCEPTED" }, include: { agreement: true } } } } } } } });
    // PROCESSING means an earlier run may already have sent it: ask the provider, never send again blindly.
    if (d.status !== "QUEUED") return d.status === "PROCESSING" ? "POLL" : null;
    const { customer, application } = d.loan;
    const offer = application.offers[0];
    const problem =
      application.status !== "DISBURSEMENT_PENDING" ? "Application is not awaiting disbursement"
      : !offer?.agreement ? "No signed agreement"
      : customer.accountStatus !== "ACTIVE" ? "Account restriction applied after approval"
      : d.bankAccount.status !== "VERIFIED" || d.bankAccount.customerId !== customer.id ? "Payout account is not verified"
      : d.amountKobo !== offer.netDisbursementKobo ? "Amount differs from the accepted offer"
      : null;
    if (problem) {
      await failDisbursement(tx, id, problem, false);
      return null;
    }
    assertTransition("disbursement", d.status, "PROCESSING");
    await tx.disbursement.update({ where: { id }, data: { status: "PROCESSING", submittedAt: new Date() } });
    return d;
  });
  if (!ready) return;
  if (ready !== "POLL") {
    try {
      const r = await call("disbursement", "submit", (p) => p.submit({
        idempotencyKey: ready.idempotencyKey, amount: ready.amountKobo, bankCode: ready.bankAccount.bankCode, accountNumber: decrypt(ready.bankAccount.accountNumberEnc, "account"), accountName: ready.bankAccount.accountName, narration: `Paratus loan ${ready.loan.reference}`,
      }), { retries: 0, timeoutMs: 20_000 });
      await db.disbursement.update({ where: { id }, data: { providerRef: r.providerRef, provider: "disbursement" } });
    } catch {
      // The transfer may still have gone through, so the outcome is decided by polling.
    }
  }
  await db.job.createMany({ data: [{ type: "disbursement.poll", payload: { id, n: "1" }, runAt: new Date(), dedupeKey: `poll:${id}:1` }], skipDuplicates: true });
}

const POLL_LIMIT = 5;
export async function pollDisbursement(id: string, n: number): Promise<void> {
  const d = await db.disbursement.findUniqueOrThrow({ where: { id } });
  if (d.status !== "PROCESSING" && d.status !== "REQUIRES_RECONCILIATION") return;
  const r = await call("disbursement", "status", (p) => p.getTransfer({ providerRef: d.providerRef ?? undefined, idempotencyKey: d.idempotencyKey })).catch(() => ({ status: "UNKNOWN" as const, providerRef: undefined, reason: undefined }));
  if (r.status === "SUCCESSFUL") return completeDisbursement(id, r.providerRef);
  if (r.status === "FAILED") return withTx((tx) => failDisbursement(tx, id, r.reason ?? "Rejected by the payment provider", true));
  if (d.status === "REQUIRES_RECONCILIATION") return;
  if (n >= POLL_LIMIT)
    return withTx(async (tx) => {
      const moved = await tx.disbursement.updateMany({ where: { id, status: "PROCESSING" }, data: { status: "REQUIRES_RECONCILIATION" } });
      if (!moved.count) return;
      await tx.reconciliationItem.create({ data: { entity: "disbursement", entityId: id, reference: d.idempotencyKey, internalStatus: "PROCESSING", providerStatus: r.status, result: "UNCONFIRMED", note: "Provider has not confirmed the outcome" } });
      await audit(tx, SYSTEM, "disbursement.needs_reconciliation", "disbursement", id);
    });
  await withTx((tx) => enqueue(tx, "disbursement.poll", { id, n: String(n + 1) }, { runAt: new Date(Date.now() + 2000 * 2 ** n), dedupeKey: `poll:${id}:${n + 1}` }));
}

export async function failDisbursement(tx: Tx, id: string, reason: string, tellCustomer: boolean): Promise<void> {
  await tx.$queryRaw`SELECT id FROM disbursements WHERE id = ${id} FOR UPDATE`;
  const d = await tx.disbursement.findUniqueOrThrow({ where: { id }, include: { loan: true } });
  if (d.status === "FAILED") return;
  assertTransition("disbursement", d.status, "FAILED");
  await tx.disbursement.update({ where: { id }, data: { status: "FAILED", failureReason: reason, completedAt: new Date() } });
  await tx.reconciliationItem.updateMany({ where: { entityId: id, resolvedAt: null }, data: { resolvedAt: new Date(), result: "RESOLVED" } });
  const app = await tx.loanApplication.findUniqueOrThrow({ where: { id: d.loan.applicationId } });
  if (app.status === "DISBURSEMENT_PENDING") await setStatus(tx, app.id, "DISBURSEMENT_FAILED", SYSTEM, reason);
  if (tellCustomer) await notify(tx, d.loan.customerId, "disbursement.failed", { reference: d.loan.reference });
  await audit(tx, SYSTEM, "disbursement.failed", "disbursement", id, { reason });
}

/** Activates the loan. Runs only on confirmed success, and a repeated confirmation changes nothing. */
export async function completeDisbursement(id: string, providerRef?: string): Promise<void> {
  const [{ config: policy }, holidays] = await Promise.all([getPolicy(), getHolidays()]);
  const customerId = await withTx(async (tx) => {
    const { loanId } = await tx.disbursement.findUniqueOrThrow({ where: { id } });
    await lockLoan(tx, loanId);
    const d = await tx.disbursement.findUniqueOrThrow({ where: { id }, include: { bankAccount: true, loan: { include: { application: true, productVersion: true } } } });
    if (d.status === "SUCCESSFUL") return null;
    assertTransition("disbursement", d.status, "SUCCESSFUL");
    await tx.disbursement.update({ where: { id }, data: { status: "SUCCESSFUL", completedAt: new Date(), providerRef: providerRef ?? d.providerRef } });
    await tx.reconciliationItem.updateMany({ where: { entityId: id, resolvedAt: null }, data: { resolvedAt: new Date(), result: "RESOLVED" } });

    const { loan } = d;
    const config = productConfigSchema.parse(loan.productVersion.config);
    const start = lagosToday();
    const preferred = loan.application.preferredRepaymentDate;
    const first = await firstDueDate(tx, loan.customerId, preferred ? fromDbDate(preferred) : null, start);
    const priced = priceLoan(config, loan.principalKobo, loan.application.termKey);
    const schedule = buildSchedule(config, priced, loan.application.termKey, { startDate: start, firstDueDate: first, convention: policy.dueDateConvention, holidays });
    await tx.instalment.createMany({ data: schedule.map((s) => ({ loanId, number: s.number, periodStart: toDbDate(s.periodStart), dueDate: toDbDate(s.dueDate), principalKobo: s.principal, interestKobo: s.interest, feesKobo: s.fees })) });
    await tx.loanTransaction.createMany({
      data: [
        { loanId, type: "DISBURSEMENT", amountKobo: loan.principalKobo, description: `Loan paid out to account ending ${d.bankAccount.last4}` },
        ...(priced.interest ? [{ loanId, type: "INTEREST", amountKobo: priced.interest, description: "Agreed interest for the full term" }] : []),
        ...(priced.feesWithRepayment ? [{ loanId, type: "FEE", amountKobo: priced.feesWithRepayment, description: "Agreed fees included in repayments" }] : []),
      ],
    });
    await moveLoan(tx, loan, "ACTIVE", { startDate: toDbDate(start), maturityDate: toDbDate(schedule.at(-1)!.dueDate), disbursedAt: new Date() });
    await refreshLoan(tx, loanId);
    await setStatus(tx, loan.applicationId, "DISBURSED", SYSTEM);
    await notify(tx, loan.customerId, "disbursement.success", { amount: formatNaira(d.amountKobo), account: d.bankAccount.last4, reference: loan.reference, due: schedule[0].dueDate });
    await audit(tx, SYSTEM, "disbursement.completed", "disbursement", id, { providerRef: providerRef ?? null, amountKobo: d.amountKobo });
    return loan.customerId;
  });
  if (customerId) await ensureVirtualAccount(customerId).catch(() => undefined);
}

export async function ensureVirtualAccount(customerId: string): Promise<void> {
  if (await db.virtualAccount.findFirst({ where: { customerId } })) return;
  const c = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
  const v = await call("payments", "virtual-account", (p) => p.createVirtualAccount({ customerReference: c.reference, accountName: `${c.firstName} ${c.lastName}` }));
  await db.virtualAccount.create({ data: { customerId, provider: "payments", ...v } });
}

// ── Payments ──

export async function getOwnLoan(c: Customer, id: string) {
  const loan = await db.loan.findFirst({ where: { id, customerId: c.id }, include: { application: { include: { product: true, offers: { where: { status: "ACCEPTED" }, include: { agreement: true } } } }, productVersion: true, instalments: { orderBy: [{ superseded: "asc" }, { number: "asc" }] }, transactions: { orderBy: { createdAt: "asc" } }, disbursements: { orderBy: { attempt: "desc" } }, payments: { orderBy: { createdAt: "desc" } } } });
  if (!loan) throw notFound("That loan");
  return loan;
}
const PAYABLE: LoanStatus[] = ["ACTIVE", "OVERDUE", "RESTRUCTURED", "WRITTEN_OFF"];

export async function quoteSettlement(loanId: string, asOf: IsoDate = lagosToday()) {
  const loan = await db.loan.findUniqueOrThrow({ where: { id: loanId }, include: { productVersion: true } });
  if (!PAYABLE.includes(loan.status)) throw conflict("This loan has no balance to settle.");
  return settlementQuote(await liveInstalments(db as unknown as Tx, loanId), asOf, productConfigSchema.parse(loan.productVersion.config).earlySettlement);
}

export async function initiatePayment(c: Customer, i: { loanId: string; amount?: Kobo; purpose: "REPAYMENT" | "SETTLEMENT"; method: "CARD" | "BANK_TRANSFER"; idempotencyKey: string }, ip: string) {
  // A repeated request returns the original payment instead of taking money twice.
  const key = `${c.id}:${i.idempotencyKey}`;
  const prior = await db.payment.findUnique({ where: { idempotencyKey: key } });
  if (prior) return prior;
  const loan = await getOwnLoan(c, i.loanId);
  if (!PAYABLE.includes(loan.status)) throw conflict("This loan does not need a payment.");
  const quote = await quoteSettlement(loan.id);
  const amount = i.purpose === "SETTLEMENT" ? quote.total : i.amount;
  if (!amount || amount < 10_000) throw badRequest("Enter an amount of at least ₦100.", { amount: "Enter at least ₦100" });
  if (amount > quote.total && i.purpose === "REPAYMENT") throw badRequest(`You can settle this loan today for ${formatNaira(quote.total)}.`, { amount: `No more than ${formatNaira(quote.total)}` });
  let payment;
  try {
    payment = await db.payment.create({ data: { reference: newRef("PPY"), loanId: loan.id, customerId: c.id, amountKobo: amount, method: i.method, purpose: i.purpose, idempotencyKey: key } });
  } catch (e) {
    if (isUniqueViolation(e)) return db.payment.findUniqueOrThrow({ where: { idempotencyKey: key } });
    throw e;
  }
  const checkout = await call("payments", "checkout", (p) => p.createCheckout({ reference: payment.reference, amount, email: c.email ?? "", returnUrl: appLink(`/dashboard/loans/${loan.id}`) }), { retries: 0 }).catch(async () => {
    await db.payment.update({ where: { id: payment.id }, data: { status: "FAILED" } });
    throw unavailable("Payments are unavailable just now. You have not been charged. Please try again shortly.");
  });
  return withTx(async (tx) => {
    await enqueue(tx, "payment.poll", { id: payment.id, n: "1" }, { runAt: new Date(Date.now() + 120_000), dedupeKey: `paypoll:${payment.id}:1` });
    await audit(tx, customerActor(c, ip), "payment.initiated", "payment", payment.id, { amountKobo: amount, purpose: i.purpose });
    return tx.payment.update({ where: { id: payment.id }, data: { status: "PENDING", provider: "payments", providerRef: checkout.providerRef, checkoutUrl: checkout.checkoutUrl } });
  });
}

/** Asks the provider for the truth before applying money. A webhook alone is never trusted. */
export async function confirmPayment(paymentId: string): Promise<void> {
  const p = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (p.status !== "PENDING" || !p.providerRef) return;
  const r = await call("payments", "status", (x) => x.getPayment(p.providerRef!));
  if (r.status === "FAILED") {
    await db.payment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "FAILED" } });
    return;
  }
  if (r.status !== "SUCCESSFUL") return;
  if (r.amount !== p.amountKobo) {
    await db.reconciliationItem.create({ data: { entity: "payment", entityId: p.id, reference: p.reference, internalStatus: p.status, providerStatus: r.status, result: "AMOUNT_MISMATCH", note: `Expected ${p.amountKobo}, provider reports ${r.amount} kobo` } });
    return;
  }
  await withTx((tx) => applyPayment(tx, p.id, SYSTEM));
}

/** Applies a confirmed payment exactly once: allocation, balances, statement line and receipt commit together. */
export async function applyPayment(tx: Tx, paymentId: string, actor: Actor): Promise<void> {
  const { loanId } = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
  await lockLoan(tx, loanId);
  const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { loan: { include: { productVersion: true } } } });
  if (p.status === "SUCCESSFUL") return;
  assertTransition("payment", p.status, "SUCCESSFUL");
  const { config: policy } = await getPolicy();
  let rows = await liveInstalments(tx, loanId);
  // The settlement figure is honoured as quoted on the day the customer started paying.
  const quote = settlementQuote(rows, lagosToday(p.createdAt), productConfigSchema.parse(p.loan.productVersion.config).earlySettlement);
  const allocations: { instalmentId: string | null; component: AllocationComponent | "WAIVER" | "CREDIT"; amountKobo: Kobo }[] = [];
  if (p.amountKobo >= quote.total && quote.interestSaved > 0) {
    for (const r of rows) {
      const waived = r.interestKobo - quote.perInstalmentInterest[r.id];
      if (waived <= 0) continue;
      await tx.instalment.update({ where: { id: r.id }, data: { interestKobo: quote.perInstalmentInterest[r.id] } });
      allocations.push({ instalmentId: r.id, component: "WAIVER", amountKobo: waived });
    }
    await tx.loanTransaction.create({ data: { loanId, type: "INTEREST_WAIVER", amountKobo: -quote.interestSaved, description: "Interest not charged because of early settlement", paymentId } });
    rows = await liveInstalments(tx, loanId);
  }
  const owed = sum(rows.map(instalmentBalance));
  const result = owed > 0 ? allocatePayment(p.amountKobo, rows, policy.allocationOrder) : { allocations: [], remainder: p.amountKobo };
  for (const a of result.allocations) {
    await tx.instalment.update({ where: { id: a.instalmentId }, data: { [paidField(a.component)]: { increment: a.amount } } });
    allocations.push({ instalmentId: a.instalmentId, component: a.component, amountKobo: a.amount });
  }
  if (result.remainder > 0) {
    // Money beyond the balance stays visible as a refundable credit.
    allocations.push({ instalmentId: null, component: "CREDIT", amountKobo: result.remainder });
    await tx.loan.update({ where: { id: loanId }, data: { creditBalanceKobo: { increment: result.remainder } } });
    await tx.reconciliationItem.create({ data: { entity: "payment", entityId: p.id, reference: p.reference, internalStatus: "SUCCESSFUL", result: "OVERPAYMENT", note: `${formatNaira(result.remainder)} is due back to the customer` } });
  }
  await tx.paymentAllocation.createMany({ data: allocations.map((a) => ({ ...a, paymentId })) });
  await tx.payment.update({ where: { id: paymentId }, data: { status: "SUCCESSFUL", confirmedAt: new Date() } });
  await tx.loanTransaction.create({ data: { loanId, type: "REPAYMENT", amountKobo: -p.amountKobo, description: `Payment ${p.reference}`, paymentId } });
  const loan = await refreshLoan(tx, loanId);
  const balance = loan.outstandingPrincipalKobo + loan.outstandingInterestKobo + loan.outstandingFeesKobo;
  await notify(tx, p.customerId, "repayment.received", { amount: formatNaira(p.amountKobo), reference: loan.reference, balance: formatNaira(balance) });
  if (balance === 0) await notify(tx, p.customerId, "loan.settled", { reference: loan.reference });
  await syncCollections(tx, loan);
  await audit(tx, actor, "payment.applied", "payment", paymentId, { amountKobo: p.amountKobo, balanceKobo: balance });
}

export async function reversePayment(tx: Tx, paymentId: string, actor: Actor, reason: string): Promise<void> {
  const { loanId } = await tx.payment.findUniqueOrThrow({ where: { id: paymentId } });
  await lockLoan(tx, loanId);
  const p = await tx.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { allocations: true, loan: true } });
  assertTransition("payment", p.status, "REVERSED");
  if (p.loan.status === "CLOSED") throw conflict("This loan is closed, so its payments can no longer be reversed.");
  for (const a of p.allocations) {
    if (a.component === "CREDIT") await tx.loan.update({ where: { id: loanId }, data: { creditBalanceKobo: { decrement: a.amountKobo } } });
    else if (a.component === "WAIVER") await tx.instalment.update({ where: { id: a.instalmentId! }, data: { interestKobo: { increment: a.amountKobo } } });
    else await tx.instalment.update({ where: { id: a.instalmentId! }, data: { [paidField(a.component as AllocationComponent)]: { decrement: a.amountKobo } } });
  }
  const waived = sum(p.allocations.filter((a) => a.component === "WAIVER").map((a) => a.amountKobo));
  await tx.payment.update({ where: { id: paymentId }, data: { status: "REVERSED", reversedAt: new Date() } });
  await tx.loanTransaction.create({ data: { loanId, type: "REVERSAL", amountKobo: p.amountKobo, description: `Payment ${p.reference} reversed`, paymentId } });
  if (waived) await tx.loanTransaction.create({ data: { loanId, type: "INTEREST", amountKobo: waived, description: "Early settlement saving removed with the reversed payment", paymentId } });
  const loan = await refreshLoan(tx, loanId);
  await syncCollections(tx, loan);
  await notify(tx, p.customerId, "payment.reversed", { amount: formatNaira(p.amountKobo), reference: loan.reference, balance: formatNaira(loan.outstandingPrincipalKobo + loan.outstandingInterestKobo + loan.outstandingFeesKobo) });
  await audit(tx, actor, "payment.reversed", "payment", paymentId, { reason });
}

/** Staff-recorded money (for example a branch transfer). Reaches here only after a second person approves. */
export async function postManualPayment(tx: Tx, i: { loanId: string; amountKobo: Kobo; bankReference: string }, actor: Actor): Promise<void> {
  const loan = await tx.loan.findUniqueOrThrow({ where: { id: i.loanId } });
  if (!PAYABLE.includes(loan.status)) throw conflict("This loan does not accept payments.");
  // The bank reference is the idempotency key, so one bank entry can be posted only once.
  const p = await tx.payment.create({ data: { reference: newRef("PPY"), loanId: loan.id, customerId: loan.customerId, amountKobo: i.amountKobo, method: "MANUAL", status: "PENDING", provider: "manual", providerRef: `BANK-${i.bankReference}`, idempotencyKey: `manual:${i.bankReference}` } })
    .catch((e) => { throw isUniqueViolation(e) ? conflict("A payment with this bank reference has already been posted.") : e; });
  await applyPayment(tx, p.id, actor);
}

/** Money arriving at a customer's virtual account goes to their most overdue, then oldest, loan. */
export async function creditVirtualAccount(tx: Tx, i: { accountNumber: string; amountKobo: Kobo; providerRef: string }): Promise<void> {
  if (await tx.payment.findUnique({ where: { providerRef: i.providerRef } })) return;
  const va = await tx.virtualAccount.findUnique({ where: { accountNumber: i.accountNumber } });
  const loan = va && (await tx.loan.findFirst({ where: { customerId: va.customerId, status: { in: PAYABLE } }, orderBy: [{ daysPastDue: "desc" }, { createdAt: "asc" }] }));
  if (!va || !loan) {
    await tx.reconciliationItem.create({ data: { entity: "virtual_account", entityId: i.accountNumber, reference: i.providerRef, internalStatus: "UNMATCHED", providerStatus: "SUCCESSFUL", result: "UNMATCHED_CREDIT", note: `${formatNaira(i.amountKobo)} received with no loan to apply it to` } });
    return;
  }
  const p = await tx.payment.create({ data: { reference: newRef("PPY"), loanId: loan.id, customerId: va.customerId, amountKobo: i.amountKobo, method: "VIRTUAL_ACCOUNT", status: "PENDING", provider: "payments", providerRef: i.providerRef, idempotencyKey: `va:${i.providerRef}` } });
  await applyPayment(tx, p.id, SYSTEM);
}

// ── Restructure and write-off (executed after approval) ──

/** Spreads the unpaid balance over new monthly instalments. No extra interest is added. */
export async function restructureLoan(tx: Tx, i: { loanId: string; months: number; firstDueDate: IsoDate }, actor: Actor): Promise<void> {
  await lockLoan(tx, i.loanId);
  const loan = await tx.loan.findUniqueOrThrow({ where: { id: i.loanId } });
  assertTransition("loan", loan.status, "RESTRUCTURED");
  if (i.firstDueDate <= lagosToday()) throw badRequest("The first new due date must be in the future.");
  const rows = await liveInstalments(tx, loan.id);
  const [{ config: policy }, holidays] = await Promise.all([getPolicy(), getHolidays()]);
  const totals = { p: sum(rows.map((r) => unpaid(r, "PRINCIPAL"))), n: sum(rows.map((r) => unpaid(r, "INTEREST"))), f: sum(rows.map((r) => unpaid(r, "FEES"))) };
  const part = (t: Kobo, k: number) => Math.floor(t / i.months) + (k < t % i.months ? 1 : 0);
  const last = await tx.instalment.aggregate({ where: { loanId: loan.id }, _max: { number: true } });
  await tx.instalment.updateMany({ where: { id: { in: rows.filter((r) => instalmentBalance(r) > 0).map((r) => r.id) } }, data: { superseded: true, status: "RESTRUCTURED" } });
  let previous = lagosToday();
  const created = Array.from({ length: i.months }, (_, k) => {
    const dueDate = adjustDueDate(addMonths(i.firstDueDate, k), policy.dueDateConvention, holidays);
    const row = { loanId: loan.id, number: (last._max.number ?? 0) + k + 1, periodStart: toDbDate(previous), dueDate: toDbDate(dueDate), principalKobo: part(totals.p, k), interestKobo: part(totals.n, k), feesKobo: part(totals.f, k) };
    previous = dueDate;
    return row;
  });
  await tx.instalment.createMany({ data: created });
  await moveLoan(tx, loan, "RESTRUCTURED", { maturityDate: toDbDate(previous) });
  const after = await refreshLoan(tx, loan.id);
  await syncCollections(tx, after);
  await audit(tx, actor, "loan.restructured", "loan", loan.id, { months: i.months, firstDueDate: i.firstDueDate });
}
export async function writeOffLoan(tx: Tx, loanId: string, actor: Actor, reason: string): Promise<void> {
  await lockLoan(tx, loanId);
  await moveLoan(tx, await tx.loan.findUniqueOrThrow({ where: { id: loanId } }), "WRITTEN_OFF");
  await audit(tx, actor, "loan.written_off", "loan", loanId, { reason });
}

// ── Daily servicing ──

async function syncCollections(tx: Tx, loan: Loan): Promise<void> {
  if (loan.status === "OVERDUE") await tx.collectionCase.upsert({ where: { loanId: loan.id }, create: { loanId: loan.id }, update: { status: "OPEN", closedAt: null } });
  else await tx.collectionCase.updateMany({ where: { loanId: loan.id, status: "OPEN" }, data: { status: "CLOSED", closedAt: new Date() } });
}

/** Rolls due dates forward, updates arrears and sends proportionate reminders. Safe to run more than once a day. */
export async function runDailyServicing(today: IsoDate = lagosToday()): Promise<void> {
  const rules = await getSetting("collections");
  const { supportPhone } = await getSetting("company");
  const loans = await db.loan.findMany({ where: { status: { in: ["ACTIVE", "OVERDUE", "RESTRUCTURED", "SETTLED"] } }, select: { id: true, status: true, settledAt: true, applicationId: true } });
  for (const { id, status, settledAt, applicationId } of loans) {
    await withTx(async (tx) => {
      await lockLoan(tx, id);
      if (status === "SETTLED") {
        // A short wait lets a late reversal arrive before the loan is closed for good.
        if (settledAt && lagosToday(settledAt) < addDays(today, -2)) {
          const l = await tx.loan.findUniqueOrThrow({ where: { id } });
          if (l.status !== "SETTLED") return;
          await moveLoan(tx, l, "CLOSED", { closedAt: new Date() });
          await setStatus(tx, applicationId, "CLOSED", SYSTEM);
        }
        return;
      }
      const loan = await refreshLoan(tx, id, today);
      await syncCollections(tx, loan);
      const next = loanPosition(await liveInstalments(tx, id), today).next;
      if (!next) return;
      const vars = { amount: formatNaira(instalmentBalance(next)), due: next.dueDate, reference: loan.reference, supportPhone };
      const key = next.dueDate === today ? "repayment.due" : next.dueDate < today ? "repayment.overdue" : rules.reminderDaysBefore.includes(Math.round((Date.parse(next.dueDate) - Date.parse(today)) / 86_400_000)) ? "repayment.upcoming" : null;
      if (!key) return;
      const c = await tx.collectionCase.findUnique({ where: { loanId: id } });
      if (key === "repayment.overdue" && c && (c.disputeStatus === "OPEN" || c.hardshipStatus === "UNDER_REVIEW")) return;
      const recent = await tx.notification.findMany({ where: { customerId: loan.customerId, templateKey: { startsWith: "repayment." }, NOT: { templateKey: "repayment.received" }, createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) }, channel: "IN_APP" } });
      if (recent.length >= rules.maxRemindersPerWeek || recent.some((n) => lagosToday(n.createdAt) === lagosToday())) return;
      await notify(tx, loan.customerId, key, vars);
    });
  }
}

// ── Provider webhooks ──

export async function handlePaymentEvent(e: { id: string; type: string; data: Record<string, unknown> }): Promise<void> {
  await db.providerEvent.createMany({ data: [{ provider: "payments", eventId: e.id, type: e.type, payload: json(e.data) }], skipDuplicates: true });
  const row = await db.providerEvent.findUniqueOrThrow({ where: { provider_eventId: { provider: "payments", eventId: e.id } } });
  if (row.processedAt) return;
  if (e.type === "payment.updated") {
    const p = await db.payment.findUnique({ where: { providerRef: String(e.data.provider_ref) } });
    if (p) await confirmPayment(p.id);
  } else if (e.type === "virtual_account.credited") {
    const amountKobo = Number(e.data.amount_kobo);
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw badRequest("Invalid amount");
    await withTx((tx) => creditVirtualAccount(tx, { accountNumber: String(e.data.account_number), amountKobo, providerRef: String(e.data.provider_ref) }));
  }
  await db.providerEvent.update({ where: { id: row.id }, data: { processedAt: new Date() } });
}
export async function handleDisbursementEvent(e: { id: string; type: string; data: Record<string, unknown> }): Promise<void> {
  await db.providerEvent.createMany({ data: [{ provider: "disbursement", eventId: e.id, type: e.type, payload: json(e.data) }], skipDuplicates: true });
  const d = await db.disbursement.findUnique({ where: { providerRef: String(e.data.provider_ref) } });
  // The event only prompts a check with the provider; its contents are not trusted as the outcome.
  if (d) await pollDisbursement(d.id, POLL_LIMIT - 1);
  await db.providerEvent.updateMany({ where: { provider: "disbursement", eventId: e.id }, data: { processedAt: new Date() } });
}
