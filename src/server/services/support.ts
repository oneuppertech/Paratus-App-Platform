import type { z } from "zod";
import type { Customer } from "@/generated/prisma/client";
import { toDbDate, lagosToday } from "@/domain/dates";
import { formatNaira } from "@/domain/money";
import { newRef } from "@/lib/ref";
import { COMPLAINT_CATEGORIES, type complaintSchema, type contactSchema, type dataRequestSchema, type ticketSchema } from "@/lib/schemas";
import { audit, type Actor } from "../audit";
import { db, withTx } from "../db";
import { badRequest, conflict, notFound } from "../errors";
import { getSetting } from "../settings";
import { notify } from "./notify";

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);
const by = (c: Customer, ip?: string): Actor => ({ id: c.userId ?? c.id, label: `Customer ${c.reference}`, ip });
const URGENT = ["UNAUTHORISED", "PRIVACY", "COLLECTIONS"];

export async function createComplaint(c: Customer, i: z.output<typeof complaintSchema>, ip: string, documentId?: string) {
  if (documentId && !(await db.document.count({ where: { id: documentId, customerId: c.id } }))) throw notFound("That document");
  const s = await getSetting("service");
  const urgent = URGENT.includes(i.category);
  return withTx(async (tx) => {
    const row = await tx.complaint.create({ data: { reference: newRef("CMX"), customerId: c.id, category: i.category, description: i.description, documentId, priority: urgent ? "HIGH" : "NORMAL", dueAt: inDays(urgent ? s.urgentComplaintDays : s.complaintDays), events: { create: { type: "RECEIVED", body: "Complaint received", authorName: "Paratus" } } } });
    await notify(tx, c.id, "complaint.received", { reference: row.reference, due: lagosToday(row.dueAt) });
    await audit(tx, by(c, ip), "complaint.created", "complaint", row.id, { category: COMPLAINT_CATEGORIES[i.category] });
    return row;
  });
}
export async function customerComplaintAction(c: Customer, id: string, i: { action: "COMMENT" | "REOPEN"; body: string }, ip: string): Promise<void> {
  const row = await db.complaint.findFirst({ where: { id, customerId: c.id } });
  if (!row) throw notFound("That complaint");
  if (i.action === "REOPEN" && row.status !== "RESOLVED") throw conflict("This complaint is already open.");
  if (i.action === "COMMENT" && row.status === "RESOLVED") throw conflict("This complaint is resolved. Reopen it to add more.");
  await withTx(async (tx) => {
    await tx.complaintEvent.create({ data: { complaintId: id, type: i.action === "REOPEN" ? "REOPENED" : "CUSTOMER_MESSAGE", body: i.body, authorName: c.firstName } });
    if (i.action === "REOPEN") await tx.complaint.update({ where: { id }, data: { status: "REOPENED", closedAt: null, reopenedCount: { increment: 1 }, dueAt: inDays((await getSetting("service")).urgentComplaintDays) } });
    await audit(tx, by(c, ip), `complaint.${i.action.toLowerCase()}`, "complaint", id);
  });
}
export async function staffComplaintAction(actor: Actor, id: string, i: { status: "INVESTIGATING" | "AWAITING_CUSTOMER" | "RESOLVED"; body: string; internal: boolean }): Promise<void> {
  await withTx(async (tx) => {
    const row = await tx.complaint.findUnique({ where: { id } });
    if (!row) throw notFound("That complaint");
    if (row.status === "RESOLVED") throw conflict("This complaint is already resolved.");
    if (i.status === "RESOLVED" && i.internal) throw badRequest("The customer must be able to read the resolution.", { internal: "Turn this off to resolve" });
    await tx.complaintEvent.create({ data: { complaintId: id, type: i.internal ? "INTERNAL_NOTE" : i.status, body: i.body, internal: i.internal, authorName: i.internal ? actor.label : "Paratus" } });
    await tx.complaint.update({ where: { id }, data: { status: i.status, assignedToName: row.assignedToName ?? actor.label, ...(i.status === "RESOLVED" ? { resolution: i.body, closedAt: new Date() } : {}) } });
    if (!i.internal) await notify(tx, row.customerId, "complaint.updated", { reference: row.reference });
    await audit(tx, actor, "complaint.updated", "complaint", id, { status: i.status, internal: i.internal });
  });
}

export async function createTicket(c: Customer, i: z.output<typeof ticketSchema>) {
  return db.supportTicket.create({ data: { ...i, reference: newRef("TKT"), customerId: c.id, name: `${c.firstName} ${c.lastName}`, contact: c.email ?? c.phone } });
}
export async function createPublicTicket(i: z.output<typeof contactSchema>) {
  return db.supportTicket.create({ data: { subject: i.subject, body: i.body, name: i.name, contact: i.email, reference: newRef("TKT") } });
}
export async function replyTicket(actor: Actor, id: string, reply: string): Promise<void> {
  await withTx(async (tx) => {
    const n = await tx.supportTicket.updateMany({ where: { id, status: "OPEN" }, data: { reply, status: "ANSWERED", repliedAt: new Date() } });
    if (!n.count) throw conflict("This ticket has already been answered.");
    await audit(tx, actor, "support.replied", "support_ticket", id);
  });
}

export async function createDataRequest(c: Customer, i: z.output<typeof dataRequestSchema>, ip: string) {
  return withTx(async (tx) => {
    const r = await tx.dataRequest.create({ data: { ...i, reference: newRef("DPR"), customerId: c.id, dueAt: inDays((await getSetting("service")).dataRequestDays) } });
    await audit(tx, by(c, ip), "privacy.request_created", "data_request", r.id, { type: i.type });
    return r;
  });
}
export async function answerDataRequest(actor: Actor, id: string, i: { status: "COMPLETED" | "REFUSED"; response: string }): Promise<void> {
  await withTx(async (tx) => {
    const n = await tx.dataRequest.updateMany({ where: { id, status: "RECEIVED" }, data: { ...i, closedAt: new Date() } });
    if (!n.count) throw conflict("This request has already been answered.");
    await audit(tx, actor, "privacy.request_answered", "data_request", id, { status: i.status });
  });
}

/** Withdrawable consents. Identity and bureau checks already carried out are kept as evidence. */
export const WITHDRAWABLE = ["BANK_STATEMENT", "MARKETING", "CREDIT_BUREAU"];
export async function withdrawConsent(c: Customer, id: string, ip: string): Promise<void> {
  const row = await db.consent.findFirst({ where: { id, customerId: c.id, withdrawnAt: null } });
  if (!row) throw notFound("That consent");
  if (!WITHDRAWABLE.includes(row.type)) throw badRequest("This consent supports your existing agreement and cannot be withdrawn here. You can raise a privacy request instead.");
  await withTx(async (tx) => {
    await tx.consent.updateMany({ where: { customerId: c.id, type: row.type, withdrawnAt: null }, data: { withdrawnAt: new Date() } });
    await audit(tx, by(c, ip), "privacy.consent_withdrawn", "consent", id, { type: row.type });
  });
}

/** The customer's own data, without internal risk, screening or bureau-proprietary content. */
export async function exportMyData(customerId: string) {
  const c = await db.customer.findUniqueOrThrow({ where: { id: customerId }, include: { addresses: true, employments: true, incomes: true, obligations: true, nextOfKin: true, consents: true, bankAccounts: { include: { bank: true } }, applications: { include: { product: true } }, loans: { include: { instalments: true, transactions: true } }, payments: true, complaints: { include: { events: { where: { internal: false } } } } } });
  return {
    generatedAt: new Date().toISOString(), note: "Amounts are in kobo. Identity numbers are masked.",
    profile: { reference: c.reference, firstName: c.firstName, middleName: c.middleName, lastName: c.lastName, dateOfBirth: c.dateOfBirth.toISOString().slice(0, 10), phone: c.phone, email: c.email, bvn: `*******${c.bvnLast4}`, nin: `*******${c.ninLast4}`, gender: c.gender, nationality: c.nationality, maritalStatus: c.maritalStatus, stateOfOrigin: c.stateOfOrigin },
    addresses: c.addresses.map(({ line1, city, lga, state, createdAt }) => ({ line1, city, lga, state, createdAt })), employment: c.employments.map(({ employerName, jobTitle, startDate, status, type }) => ({ employerName, jobTitle, startDate, status, type })),
    income: c.incomes.map(({ kind, declaredKobo, source, createdAt }) => ({ kind, declaredKobo, source, createdAt })), declaredObligations: c.obligations.map(({ lenderName, outstandingKobo, repaymentKobo, frequency, status }) => ({ lenderName, outstandingKobo, repaymentKobo, frequency, status })),
    bankAccounts: c.bankAccounts.map((b) => ({ bank: b.bank.name, account: `******${b.last4}`, name: b.accountName })), nextOfKin: c.nextOfKin.map(({ firstName, lastName, relationship, phone }) => ({ firstName, lastName, relationship, phone })),
    consents: c.consents.map(({ type, version, createdAt, withdrawnAt }) => ({ type, version, createdAt, withdrawnAt })), applications: c.applications.map((a) => ({ reference: a.reference, product: a.product.name, requestedKobo: a.requestedKobo, status: a.status, createdAt: a.createdAt })),
    loans: c.loans.map((l) => ({ reference: l.reference, status: l.status, principalKobo: l.principalKobo, schedule: l.instalments.map(({ number, dueDate, principalKobo, interestKobo, feesKobo, status }) => ({ number, dueDate, principalKobo, interestKobo, feesKobo, status })), statement: l.transactions.map(({ createdAt, type, amountKobo, description }) => ({ createdAt, type, amountKobo, description })) })),
    payments: c.payments.map(({ reference, amountKobo, status, method, createdAt }) => ({ reference, amountKobo, status, method, createdAt })), complaints: c.complaints.map(({ reference, category, status, description, events }) => ({ reference, category, status, description, events: events.map(({ type, body, createdAt }) => ({ type, body, createdAt })) })),
  };
}

// ── Collections: respectful by design. There is no bulk contact, third-party contact or free-text SMS. ──

export const COLLECTION_ACTIONS = { NOTE: "Record a conversation", PROMISE: "Record a promise to pay", DISPUTE_OPEN: "Record a dispute", DISPUTE_CLOSED: "Close the dispute", HARDSHIP_REVIEW: "Refer for hardship assessment", HARDSHIP_CLOSED: "Close hardship review", REMINDER: "Send approved reminder", ESCALATE: "Escalate to recovery team" } as const;
export async function collectionAction(actor: Actor, id: string, i: { action: keyof typeof COLLECTION_ACTIONS; body: string; amount?: number; date?: string; nextAction?: string; nextActionAt?: string }): Promise<void> {
  const rules = await getSetting("collections");
  const { supportPhone } = await getSetting("company");
  await withTx(async (tx) => {
    const c = await tx.collectionCase.findUnique({ where: { id }, include: { loan: { include: { instalments: { where: { superseded: false, status: { in: ["OVERDUE", "DUE_TODAY"] } }, orderBy: { number: "asc" }, take: 1 } } } } });
    if (!c || c.status !== "OPEN") throw notFound("That open case");
    if (i.action === "PROMISE" && (!i.amount || !i.date || i.date < lagosToday())) throw badRequest("Enter the promised amount and a date from today onwards.", { amount: "Enter an amount", date: "Choose a date" });
    if (i.action === "REMINDER") {
      const hour = new Date(Date.now() + 3_600_000).getUTCHours();
      if (hour < rules.contactFromHour || hour >= rules.contactToHour) throw conflict(`Customers may only be contacted between ${rules.contactFromHour}:00 and ${rules.contactToHour}:00.`);
      if (c.disputeStatus === "OPEN" || c.hardshipStatus === "UNDER_REVIEW") throw conflict("Reminders are paused while a dispute or hardship review is open.");
      const recent = await tx.notification.count({ where: { customerId: c.loan.customerId, templateKey: { in: ["repayment.overdue", "repayment.due", "repayment.upcoming"] }, channel: "IN_APP", createdAt: { gt: new Date(Date.now() - 7 * 86_400_000) } } });
      if (recent >= rules.maxRemindersPerWeek) throw conflict(`This customer has already had ${recent} reminders this week, which is the limit.`);
      const due = c.loan.instalments[0];
      if (!due) throw conflict("Nothing is overdue on this loan.");
      await notify(tx, c.loan.customerId, "repayment.overdue", { amount: formatNaira(due.principalKobo + due.interestKobo + due.feesKobo - due.principalPaidKobo - due.interestPaidKobo - due.feesPaidKobo), due: due.dueDate.toISOString().slice(0, 10), reference: c.loan.reference, supportPhone });
    }
    await tx.collectionEvent.create({ data: { caseId: id, type: i.action, body: i.body, promisedKobo: i.action === "PROMISE" ? i.amount : null, promisedFor: i.action === "PROMISE" && i.date ? toDbDate(i.date) : null, authorName: actor.label } });
    await tx.collectionCase.update({
      where: { id },
      data: {
        assignedToId: c.assignedToId ?? actor.id, assignedToName: c.assignedToName ?? actor.label,
        ...(["NOTE", "PROMISE", "REMINDER"].includes(i.action) ? { lastContactAt: new Date() } : {}), ...(i.nextAction ? { nextAction: i.nextAction, nextActionAt: i.nextActionAt ? new Date(i.nextActionAt) : null } : {}),
        ...(i.action === "DISPUTE_OPEN" ? { disputeStatus: "OPEN" } : i.action === "DISPUTE_CLOSED" ? { disputeStatus: "RESOLVED" } : {}), ...(i.action === "HARDSHIP_REVIEW" ? { hardshipStatus: "UNDER_REVIEW" } : i.action === "HARDSHIP_CLOSED" ? { hardshipStatus: "RESOLVED" } : {}),
        ...(i.action === "ESCALATE" ? { nextAction: "Recovery team review" } : {}),
      },
    });
    await audit(tx, actor, `collections.${i.action.toLowerCase()}`, "collection_case", id);
  });
}
