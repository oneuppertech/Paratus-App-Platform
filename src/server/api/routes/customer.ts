import { z } from "zod";
import { localPhone } from "@/domain/phone";
import { parseStatementCsv } from "@/domain/statement";
import { dtoApplication, dtoLoan } from "../dto";
import * as s from "@/lib/schemas";
import { audit, type Actor } from "../../audit";
import { db, json, withTx } from "../../db";
import { AppError, badRequest, conflict, notFound } from "../../errors";
import * as apps from "../../services/applications";
import { DOCUMENT_CATEGORIES, MAX_UPLOAD_BYTES, readDocument, uploadDocument, type DocumentCategory } from "../../services/documents";
import * as loans from "../../services/loans";
import * as ob from "../../services/onboarding";
import { notify } from "../../services/notify";
import * as support from "../../services/support";
import { COOKIES, route, type Ctx } from "../router";

const by = (c: Ctx): Actor => ({ id: c.customer.userId ?? c.customer.id, label: `Customer ${c.customer.reference}`, ip: c.client.ip });

export async function readUpload(req: Request): Promise<{ category: DocumentCategory; filename: string; bytes: Buffer; form: FormData }> {
  if (Number(req.headers.get("content-length") ?? Infinity) > MAX_UPLOAD_BYTES + 100_000) throw new AppError(413, "FILE_TOO_LARGE", "Files can be up to 8 MB.", { file: "Choose a smaller file" });
  const form = await req.formData().catch(() => { throw badRequest("The upload could not be read."); });
  const file = form.get("file");
  const category = String(form.get("category"));
  if (!(file instanceof File)) throw badRequest("Choose a file to upload.", { file: "Choose a file" });
  if (!Object.hasOwn(DOCUMENT_CATEGORIES, category)) throw badRequest("Choose a document type.", { category: "Choose a type" });
  return { category: category as DocumentCategory, filename: file.name, bytes: Buffer.from(await file.arrayBuffer()), form };
}
async function upload(c: Ctx) {
  const u = await readUpload(c.req);
  let lines;
  if (u.category === "BANK_STATEMENT" && !u.bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) {
    try { lines = parseStatementCsv(u.bytes.toString("utf8")); } catch (e) { throw badRequest((e as Error).message, { file: (e as Error).message }); }
    if (!lines.length || lines.length > 20_000) throw badRequest("The statement has no transactions we can read.", { file: "Upload a different statement" });
  }
  const d = await uploadDocument(c.customer.id, u.category, u.filename, u.bytes, by(c));
  if (u.category === "BANK_STATEMENT") {
    await withTx((tx) => ob.recordConsent(tx, c.customer.id, ["BANK_STATEMENT"], c.client));
    // An uploaded CSV can be edited, so it informs an underwriter but never verifies income by itself.
    if (lines) await db.statementImport.create({ data: { customerId: c.customer.id, source: "CSV_UPLOAD", status: "MANUAL_REVIEW", documentId: d.id, analysis: json((await import("@/domain/statement")).analyseStatement(lines)) } });
    else await db.statementImport.create({ data: { customerId: c.customer.id, source: "PDF_UPLOAD", status: "MANUAL_REVIEW", documentId: d.id } });
  }
  return { id: d.id, filename: d.filename, category: d.category };
}

const payment = z.object({ amount: s.nairaIn("an amount", 1).optional(), purpose: z.enum(["REPAYMENT", "SETTLEMENT"]), method: z.enum(["CARD", "BANK_TRANSFER"]), idempotencyKey: z.string().min(8).max(80) });
async function pay(c: Ctx, i: z.output<typeof payment> & { loanId: string }) {
  const p = await loans.initiatePayment(c.customer, i, c.client.ip);
  return { id: p.id, reference: p.reference, status: p.status, amountKobo: p.amountKobo, checkoutUrl: p.checkoutUrl };
}
const createAccount = async (c: Ctx<z.output<typeof s.accountSecurity>>) => {
  const x = await ob.createAccount(c.customer, c.body, c.client);
  c.setCookie(COOKIES.session, x.token, { expires: x.expiresAt });
  c.setCookie(COOKIES.onboarding, "", { maxAge: 0 });
  return { stage: "ADDRESS" };
};

export const customerRoutes = [
  // ── Onboarding ──
  route({ method: "POST", path: "/onboarding/start", tag: "Onboarding", summary: "Begin, optionally carrying over a calculation", access: "public", limit: [30, 300], body: z.object({ calculationId: z.uuid().optional() }), handler: async (c) => { if (c.body.calculationId) c.setCookie(COOKIES.calculation, c.body.calculationId, { maxAge: 86_400 }); return { next: "/onboarding/personal-information" }; } }),
  route({ method: "GET", path: "/onboarding/status", tag: "Onboarding", summary: "Current step", access: "onboarding", handler: async (c) => ({ reference: c.customer.reference, stage: c.customer.onboardingStage, phoneVerified: c.customer.phoneVerificationStatus === "VERIFIED", emailVerified: c.customer.emailVerifiedAt !== null }) }),
  route({
    method: "POST", path: "/onboarding/personal-information", tag: "Onboarding", summary: "Save identity details. Restarts verification if edited", access: "public", limit: [15, 900], body: s.personalInformation,
    handler: async (c) => {
      const calc = c.cookies[COOKIES.calculation];
      const r = await ob.savePersonalInformation(c.maybeCustomer, c.body, c.client, z.uuid().safeParse(calc).success ? calc : undefined);
      if (r.session) c.setCookie(COOKIES.onboarding, r.session.token, { expires: r.session.expiresAt });
      return { reference: r.customer.reference, stage: r.customer.onboardingStage };
    },
  }),
  route({ method: "POST", path: "/onboarding/verify-bvn", tag: "Onboarding", summary: "Check BVN. Failures are deliberately generic", access: "onboarding", limit: [15, 900], handler: (c) => ob.verifyIdentity(c.customer, "BVN", c.client.ip) }),
  route({ method: "POST", path: "/onboarding/verify-nin", tag: "Onboarding", summary: "Check NIN against the verified identity", access: "onboarding", limit: [15, 900], handler: (c) => ob.verifyIdentity(c.customer, "NIN", c.client.ip) }),
  route({ method: "POST", path: "/onboarding/send-otp", tag: "Onboarding", summary: "Send a code to the BVN-registered number", access: "onboarding", limit: [10, 900], handler: (c) => ob.sendOtp(c.customer, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/verify-otp", tag: "Onboarding", summary: "Check the code", access: "onboarding", limit: [20, 900], body: s.otpSchema, handler: (c) => ob.verifyOtp(c.customer, c.body.code, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/send-email-verification", tag: "Onboarding", summary: "Send the secure continuation link", access: "onboarding", limit: [10, 900], body: z.union([s.emailCapture, z.object({}).strict()]), handler: (c) => ob.sendEmailVerification(c.customer, "email" in c.body ? c.body.email : undefined, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/resume", tag: "Onboarding", summary: "Email a new continuation link for an interrupted application", access: "public", limit: [5, 900], body: z.object({ reference: z.string().trim().min(5, "Enter your reference").max(20), email: s.loginSchema.shape.email }), handler: async (c) => { await ob.requestResume(c.body.reference, c.body.email, c.client.ip).catch(() => undefined); return { ok: true }; } }),
  route({ method: "POST", path: "/auth/verify-email", tag: "Onboarding", summary: "Spend a continuation link and resume onboarding", access: "public", limit: [15, 900], body: z.object({ token: z.string().min(20).max(200) }), handler: async (c) => { const r = await ob.verifyEmail(c.body.token, c.client); c.setCookie(COOKIES.onboarding, r.session.token, { expires: r.session.expiresAt }); return { stage: r.stage }; } }),
  route({ method: "POST", path: "/onboarding/complete-profile", tag: "Onboarding", summary: "Create a password and accept the terms", access: "onboarding", limit: [10, 900], body: s.accountSecurity, handler: createAccount }),
  route({ method: "POST", path: "/auth/register", tag: "Authentication", summary: "Same as complete-profile: an account can only be created after identity, phone and email checks", access: "onboarding", limit: [10, 900], body: s.accountSecurity, handler: createAccount }),
  route({ method: "POST", path: "/onboarding/address", tag: "Onboarding", summary: "Personal details and home address", access: "customer", body: s.addressSchema, handler: (c) => ob.saveAddress(c.customer, c.body, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/employment", tag: "Onboarding", summary: "Employment", access: "customer", body: s.employmentSchema, handler: (c) => ob.saveEmployment(c.customer, c.body, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/income", tag: "Onboarding", summary: "Income and expenses", access: "customer", body: s.incomeSchema, handler: (c) => ob.saveIncome(c.customer, c.body, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/existing-loans", tag: "Onboarding", summary: "Declare existing loans", access: "customer", body: s.obligationsSchema, handler: (c) => ob.saveObligations(c.customer, c.body, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/next-of-kin", tag: "Onboarding", summary: "Next of kin. Never a guarantor or a collections contact", access: "customer", body: s.nextOfKinSchema, handler: (c) => ob.saveNextOfKin(c.customer, c.body, c.client.ip) }),
  route({ method: "POST", path: "/onboarding/documents", tag: "Onboarding", summary: "Finish the documents step", access: "customer", handler: (c) => ob.finishDocuments(c.customer) }),
  route({ method: "POST", path: "/onboarding/submit", tag: "Onboarding", summary: "Confirm and complete onboarding", access: "customer", body: s.submitOnboarding, handler: (c) => ob.submitOnboarding(c.customer, c.client) }),

  // ── Bank accounts and statements ──
  route({ method: "POST", path: "/bank-accounts/verify", tag: "Bank accounts", summary: "Name enquiry. Only confirms accounts in the customer's own name", access: "customer", limit: [15, 900], body: s.accountLookup, handler: async (c) => { const r = await ob.lookupAccount(c.customer, c.body); return { accountName: r.accountName, bankName: r.bankName }; } }),
  route({ method: "POST", path: "/bank-accounts", tag: "Bank accounts", summary: "Verify and save an account", access: "customer", limit: [15, 900], body: s.bankDetailsSchema, handler: (c) => ob.addBankAccount(c.customer, c.body, c.client) }),
  route({ method: "POST", path: "/open-banking/connect", tag: "Bank accounts", summary: "Consent to and retrieve a statement", access: "customer", limit: [5, 900], body: z.object({ consent: z.literal(true) }), handler: async (c) => { await withTx((tx) => ob.recordConsent(tx, c.customer.id, ["BANK_STATEMENT"], c.client)); await ob.connectOpenBanking(c.customer.id); return { ok: true }; } }),
  route({ method: "POST", path: "/bank-statements/upload", tag: "Bank accounts", summary: "Upload a PDF or CSV statement", access: "customer", multipart: true, limit: [10, 900], handler: upload }),
  route({ method: "POST", path: "/documents", tag: "Documents", summary: "Upload a document (multipart: file, category)", access: "customer", multipart: true, limit: [20, 900], handler: upload }),
  route({
    method: "GET", path: "/documents/{id}", tag: "Documents", summary: "Download. Owners and authorised staff only", access: "any-user",
    handler: async (c) => { const { doc, bytes } = await readDocument(c.params.id, c.user, c.client.ip); return new Response(new Uint8Array(bytes), { headers: { "content-type": doc.mime, "content-disposition": `attachment; filename="${doc.filename.replace(/[^\w .()-]/g, "")}"`, "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'" } }); },
  }),

  route({ method: "POST", path: "/bank-statements/analyse", tag: "Bank accounts", summary: "What the latest statement shows about income and repayments", access: "customer", handler: async (c) => { const r = await db.statementImport.findFirst({ where: { customerId: c.customer.id, status: "ANALYSED" }, orderBy: { createdAt: "desc" } }); if (!r) throw notFound("An analysed statement"); const a = r.analysis as { averageSalary: number; salaryMonths: number }; return { source: r.source, periodFrom: r.periodFrom, periodTo: r.periodTo, averageSalaryKobo: a.averageSalary, salaryMonths: a.salaryMonths }; } }),

  // ── Credit bureau ──
  route({ method: "POST", path: "/credit-bureau/consent", tag: "Credit bureau", summary: "Give consent for a bureau search", access: "customer", body: z.object({ consent: z.literal(true) }), handler: async (c) => { await withTx((tx) => ob.recordConsent(tx, c.customer.id, ["CREDIT_BUREAU"], c.client)); return { ok: true }; } }),
  route({ method: "GET", path: "/credit-bureau/status", tag: "Credit bureau", summary: "Whether a current report is held. The report itself is not returned", access: "customer", handler: async (c) => { const r = await db.bureauReport.findFirst({ where: { customerId: c.customer.id }, orderBy: { createdAt: "desc" } }); return { consent: (await db.consent.count({ where: { customerId: c.customer.id, type: "CREDIT_BUREAU", withdrawnAt: null } })) > 0, lastChecked: r?.createdAt ?? null }; } }),

  // ── Applications and offers ──
  route({ method: "POST", path: "/loan-applications", tag: "Loan applications", summary: "Create a draft. Amount in naira", access: "customer", body: s.applicationSchema, handler: async (c) => { const a = await apps.createApplication(c.customer, c.body, c.client.ip); return { id: a.id, reference: a.reference, status: a.status }; } }),
  route({ method: "GET", path: "/loan-applications", tag: "Loan applications", summary: "The customer's applications", access: "customer", handler: async (c) => ({ applications: (await db.loanApplication.findMany({ where: { customerId: c.customer.id }, orderBy: { createdAt: "desc" }, include: { product: true } })).map((a) => ({ id: a.id, reference: a.reference, product: a.product.name, requestedKobo: a.requestedKobo, status: a.status, createdAt: a.createdAt })) }) }),
  route({ method: "GET", path: "/loan-applications/{id}", tag: "Loan applications", summary: "One application with its offers", access: "customer", handler: async (c) => dtoApplication(await apps.ownApplication(c.customer, c.params.id)) }),
  route({ method: "GET", path: "/loan-applications/{id}/status", tag: "Loan applications", summary: "Status only, for polling", access: "customer", handler: async (c) => { const a = await apps.ownApplication(c.customer, c.params.id); return { status: a.status, loanId: a.loan?.id ?? null }; } }),
  route({ method: "POST", path: "/loan-applications/{id}/submit", tag: "Loan applications", summary: "Submit for assessment", access: "customer", limit: [10, 300], handler: async (c) => ({ status: (await apps.submitApplication(c.customer, c.params.id, c.client.ip)).status }) }),
  route({ method: "POST", path: "/loan-applications/{id}/cancel", tag: "Loan applications", summary: "Cancel, where the stage allows", access: "customer", handler: async (c) => { await apps.cancelApplication(c.customer, c.params.id, c.client.ip); return { ok: true }; } }),
  route({ method: "POST", path: "/loan-applications/{id}/respond", tag: "Loan applications", summary: "Tell us requested information has been provided", access: "customer", handler: async (c) => { await apps.respondToRequest(c.customer, c.params.id, c.client.ip); return { ok: true }; } }),
  route({ method: "POST", path: "/loan-applications/{id}/guarantors", tag: "Guarantors", summary: "Invite a guarantor, who must agree independently", access: "customer", limit: [5, 900], body: s.guarantorSchema, handler: async (c) => { await apps.inviteGuarantor(c.customer, c.params.id, c.body, c.client.ip); return { ok: true }; } }),
  route({ method: "GET", path: "/loan-offers/{id}", tag: "Loan offers", summary: "Offer terms and schedule", access: "customer", handler: async (c) => { const o = await db.loanOffer.findFirst({ where: { id: c.params.id, application: { customerId: c.customer.id } } }); if (!o) throw notFound("That offer"); const { acceptance: _, ...rest } = o; return rest; } }),
  route({ method: "POST", path: "/loan-offers/{id}/accept", tag: "Loan offers", summary: "Accept and sign the agreement", access: "customer", body: z.object({ acceptTerms: z.literal(true, { error: "Please confirm you accept the agreement" }), confirmAccount: z.literal(true, { error: "Please confirm your payout account" }) }), handler: (c) => apps.acceptOffer(c.customer, c.params.id, c.client) }),
  route({ method: "POST", path: "/loan-offers/{id}/decline", tag: "Loan offers", summary: "Decline the offer", access: "customer", handler: async (c) => { await apps.closeOffer(c.customer, c.params.id, "DECLINE", c.client.ip); return { ok: true }; } }),
  route({ method: "POST", path: "/loan-offers/{id}/request-review", tag: "Loan offers", summary: "Ask an underwriter to look again", access: "customer", handler: async (c) => { await apps.closeOffer(c.customer, c.params.id, "REVIEW", c.client.ip); return { ok: true }; } }),

  // ── Loans and payments ──
  route({ method: "GET", path: "/loans", tag: "Loans", summary: "The customer's loans", access: "customer", handler: async (c) => ({ loans: (await db.loan.findMany({ where: { customerId: c.customer.id }, orderBy: { createdAt: "desc" } })).map(dtoLoan) }) }),
  route({ method: "GET", path: "/loans/{id}", tag: "Loans", summary: "One loan", access: "customer", handler: async (c) => dtoLoan(await loans.getOwnLoan(c.customer, c.params.id)) }),
  route({ method: "GET", path: "/loans/{id}/schedule", tag: "Loans", summary: "Repayment schedule", access: "customer", handler: async (c) => ({ schedule: (await loans.getOwnLoan(c.customer, c.params.id)).instalments.filter((i) => !i.superseded).map(({ loanId: _, superseded: __, ...i }) => i) }) }),
  route({ method: "GET", path: "/loans/{id}/transactions", tag: "Loans", summary: "Statement lines", access: "customer", handler: async (c) => ({ transactions: (await loans.getOwnLoan(c.customer, c.params.id)).transactions }) }),
  route({ method: "GET", path: "/loans/{id}/settlement-quote", tag: "Loans", summary: "Cost to settle today", access: "customer", handler: async (c) => { await loans.getOwnLoan(c.customer, c.params.id); const { perInstalmentInterest: _, ...q } = await loans.quoteSettlement(c.params.id); return q; } }),
  route({ method: "POST", path: "/payments/initiate", tag: "Payments", summary: "Start a payment. Reusing an idempotency key returns the original", access: "customer", limit: [20, 300], body: payment.extend({ loanId: z.uuid() }), handler: (c) => pay(c, c.body) }),
  route({ method: "POST", path: "/loans/{id}/repay", tag: "Loans", summary: "Start a payment for this loan", access: "customer", limit: [20, 300], body: payment, handler: (c) => pay(c, { ...c.body, loanId: c.params.id }) }),
  route({ method: "GET", path: "/payments/{id}/status", tag: "Payments", summary: "Payment status", access: "customer", handler: async (c) => { const p = await db.payment.findFirst({ where: { id: c.params.id, customerId: c.customer.id } }); if (!p) throw notFound("That payment"); if (p.status === "PENDING") await loans.confirmPayment(p.id).catch(() => undefined); return { status: (await db.payment.findUniqueOrThrow({ where: { id: p.id } })).status }; } }),

  // ── Support, complaints, privacy ──
  route({ method: "POST", path: "/support/tickets", tag: "Support", summary: "Open a ticket", access: "customer", limit: [10, 3600], body: s.ticketSchema, handler: async (c) => ({ reference: (await support.createTicket(c.customer, c.body)).reference }) }),
  route({ method: "GET", path: "/support/tickets", tag: "Support", summary: "The customer's tickets", access: "customer", handler: async (c) => ({ tickets: await db.supportTicket.findMany({ where: { customerId: c.customer.id }, orderBy: { createdAt: "desc" } }) }) }),
  route({ method: "POST", path: "/complaints", tag: "Complaints", summary: "Make a complaint", access: "customer", limit: [10, 3600], body: s.complaintSchema.extend({ documentId: z.uuid().optional() }), handler: async (c) => { const r = await support.createComplaint(c.customer, c.body, c.client.ip, c.body.documentId); return { id: r.id, reference: r.reference }; } }),
  route({ method: "GET", path: "/complaints", tag: "Complaints", summary: "The customer's complaints", access: "customer", handler: async (c) => ({ complaints: await db.complaint.findMany({ where: { customerId: c.customer.id }, orderBy: { createdAt: "desc" }, omit: { assignedToName: true } }) }) }),
  route({ method: "GET", path: "/complaints/{id}", tag: "Complaints", summary: "One complaint, without internal notes", access: "customer", handler: async (c) => { const r = await db.complaint.findFirst({ where: { id: c.params.id, customerId: c.customer.id }, omit: { assignedToName: true }, include: { events: { where: { internal: false }, orderBy: { createdAt: "asc" } } } }); if (!r) throw notFound("That complaint"); return r; } }),
  route({ method: "POST", path: "/complaints/{id}/messages", tag: "Complaints", summary: "Add a message or reopen", access: "customer", body: z.object({ action: z.enum(["COMMENT", "REOPEN"]), body: z.string().trim().min(5, "Please add a little more").max(4000) }), handler: async (c) => { await support.customerComplaintAction(c.customer, c.params.id, c.body, c.client.ip); return { ok: true }; } }),
  route({ method: "POST", path: "/privacy/requests", tag: "Privacy", summary: "Make a data protection request", access: "customer", limit: [10, 3600], body: s.dataRequestSchema, handler: async (c) => ({ reference: (await support.createDataRequest(c.customer, c.body, c.client.ip)).reference }) }),
  route({ method: "POST", path: "/privacy/consents/{id}/withdraw", tag: "Privacy", summary: "Withdraw a consent", access: "customer", handler: async (c) => { await support.withdrawConsent(c.customer, c.params.id, c.client.ip); return { ok: true }; } }),
  route({ method: "GET", path: "/privacy/export", tag: "Privacy", summary: "Download my data as JSON", access: "customer", limit: [5, 3600], handler: async (c) => { await withTx((tx) => audit(tx, by(c), "privacy.data_exported", "customer", c.customer.id)); return new Response(JSON.stringify(await support.exportMyData(c.customer.id), null, 2), { headers: { "content-type": "application/json", "content-disposition": 'attachment; filename="my-paratus-data.json"' } }); } }),

  // ── Profile ──
  route({
    method: "PATCH", path: "/profile/phone", tag: "Profile", summary: "Change contact number. Does not alter the verified BVN number", access: "customer", limit: [5, 3600], body: s.nextOfKinSchema.pick({ phone: true }),
    handler: async (c) => { await withTx(async (tx) => { await notify(tx, c.customer.id, "security.contact", { what: "contact phone number" }); await tx.customer.update({ where: { id: c.customer.id }, data: { phone: c.body.phone } }); await audit(tx, by(c), "customer.phone_changed", "customer", c.customer.id, { last4: c.body.phone.slice(-4) }); }); return { phone: localPhone(c.body.phone) }; },
  }),
  route({ method: "PATCH", path: "/profile/preferences", tag: "Profile", summary: "Notification preferences", access: "customer", body: z.object({ repaymentSms: z.boolean() }), handler: async (c) => { await db.user.update({ where: { id: c.user.id }, data: { notifyPrefs: json(c.body) } }); return { ok: true }; } }),
  route({ method: "POST", path: "/profile/sessions/{id}/revoke", tag: "Profile", summary: "Sign out another device", access: "customer", handler: async (c) => { if (c.params.id === c.user.sessionId) throw conflict("Use Sign out to end this session."); const n = await db.session.updateMany({ where: { id: c.params.id, userId: c.user.id, revokedAt: null }, data: { revokedAt: new Date() } }); if (!n.count) throw notFound("That session"); return { ok: true }; } }),
  route({ method: "POST", path: "/notifications/read", tag: "Profile", summary: "Mark in-app notifications read", access: "customer", handler: async (c) => { await db.notification.updateMany({ where: { customerId: c.customer.id, channel: "IN_APP", readAt: null }, data: { readAt: new Date() } }); return { ok: true }; } }),
];
