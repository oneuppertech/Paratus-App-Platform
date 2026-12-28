import { z } from "zod";
import { termLabel } from "@/domain/config";
import * as s from "@/lib/schemas";
import { newRef } from "@/lib/ref";
import { hashToken, newToken, sha256, signWebhook } from "../../crypto";
import { db, json } from "../../db";
import { env } from "../../env";
import { badRequest, notFound, tooMany } from "../../errors";
import { hit } from "../../ratelimit";
import { changePassword, login, requestPasswordReset, resetPassword, startMfaSetup, verifyMfa } from "../../services/auth";
import { guarantorInvitation, respondAsGuarantor } from "../../services/applications";
import { activeProducts } from "../../services/catalog";
import { calculateEligibility, eligibilityConfiguration } from "../../services/eligibility";
import { handleDisbursementEvent, handlePaymentEvent } from "../../services/loans";
import { createPublicTicket } from "../../services/support";
import { COOKIES, route, type Ctx } from "../router";

const HOME = { CUSTOMER: "/dashboard", STAFF: "/admin/dashboard" } as const;
const signIn = (area: "CUSTOMER" | "STAFF") => async (c: Ctx<z.output<typeof s.loginSchema>>) => {
  // Limits guesses against one account from many addresses.
  if (!(await hit(`login:${sha256(c.body.email)}`, 20, 900))) throw tooMany();
  const r = await login(c.body.email, c.body.password, area, c.client);
  c.setCookie(COOKIES.session, r.token, { expires: r.expiresAt });
  return { next: r.mfa === "NONE" ? HOME[area] : "/admin/verify", mfa: r.mfa };
};
const event = z.object({ id: z.string().min(4).max(100), type: z.string().max(60), data: z.record(z.string(), z.unknown()) });

export const publicRoutes = [
  // Calculator
  route({ method: "GET", path: "/eligibility/configuration", tag: "Eligibility", summary: "Products and limits for the calculator", access: "public", handler: () => eligibilityConfiguration() }),
  route({
    method: "POST", path: "/eligibility/calculate", tag: "Eligibility", summary: "Indicative affordability. Amounts in naira. No account or bureau enquiry", access: "public", limit: [30, 60], body: s.eligibilityRequest,
    handler: async (c) => { const r = await calculateEligibility(c.body); c.setCookie(COOKIES.calculation, r.calculation_id, { maxAge: 86_400 }); return r; },
  }),
  route({ method: "POST", path: "/eligibility/recalculate", tag: "Eligibility", summary: "Recalculate with changed information", access: "public", limit: [30, 60], body: s.eligibilityRequest, handler: async (c) => { const r = await calculateEligibility(c.body); c.setCookie(COOKIES.calculation, r.calculation_id, { maxAge: 86_400 }); return r; } }),
  route({ method: "GET", path: "/loan-products", tag: "Loan products", summary: "Products open to applications", access: "public", handler: async () => ({ products: (await activeProducts()).map((p) => ({ id: p.id, code: p.code, name: p.name, description: p.description, terms: p.config.terms.map((key) => ({ key, label: termLabel(key) })), config: p.config })) }) }),
  route({ method: "GET", path: "/loan-products/{id}", tag: "Loan products", summary: "One product", access: "public", handler: async (c) => { const p = (await activeProducts()).find((x) => x.id === c.params.id || x.code === c.params.id); if (!p) throw notFound("That product"); return p; } }),
  route({ method: "GET", path: "/banks", tag: "Bank accounts", summary: "Supported banks", access: "public", handler: async () => ({ banks: await db.bank.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { code: true, name: true } }) }) }),
  route({ method: "POST", path: "/contact", tag: "Support", summary: "Send a message without an account", access: "public", limit: [5, 3600], body: s.contactSchema, handler: async (c) => ({ reference: (await createPublicTicket(c.body)).reference }) }),

  // Authentication
  route({ method: "POST", path: "/auth/login", tag: "Authentication", summary: "Customer sign in", access: "public", limit: [20, 300], body: s.loginSchema, handler: signIn("CUSTOMER") }),
  route({ method: "POST", path: "/auth/staff-login", tag: "Authentication", summary: "Staff sign in, first step", access: "public", limit: [10, 300], body: s.loginSchema, handler: signIn("STAFF") }),
  route({ method: "POST", path: "/auth/mfa/setup", tag: "Authentication", summary: "Begin staff two-step enrolment", access: "staff-login", handler: (c) => startMfaSetup(c.user) }),
  route({
    method: "POST", path: "/auth/mfa/verify", tag: "Authentication", summary: "Staff sign in, second step", access: "staff-login", limit: [8, 300], body: z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code") }),
    handler: async (c) => { const r = await verifyMfa(c.user, c.body.code, c.client); c.setCookie(COOKIES.session, r.token, { expires: r.expiresAt }); return { next: "/admin" }; },
  }),
  route({
    method: "POST", path: "/auth/logout", tag: "Authentication", summary: "End this session", access: "public",
    handler: async (c) => { const t = c.cookies[COOKIES.session]; if (t) await db.session.updateMany({ where: { tokenHash: hashToken(t), revokedAt: null }, data: { revokedAt: new Date() } }); c.setCookie(COOKIES.session, "", { maxAge: 0 }); return { ok: true }; },
  }),
  route({ method: "POST", path: "/auth/refresh-token", tag: "Authentication", summary: "Replace the session token. The old one stops working at once", access: "any-user", limit: [30, 300], handler: async (c) => { const token = newToken(); const r = await db.session.update({ where: { id: c.user.sessionId }, data: { tokenHash: hashToken(token), lastSeenAt: new Date() } }); c.setCookie(COOKIES.session, token, { expires: r.expiresAt }); return { ok: true, expiresAt: r.expiresAt }; } }),
  route({ method: "POST", path: "/auth/forgot-password", tag: "Authentication", summary: "Send a reset link. The answer never reveals whether an account exists", access: "public", limit: [5, 900], body: s.loginSchema.pick({ email: true }), handler: async (c) => { if (await hit(`reset:${sha256(c.body.email)}`, 3, 3600)) void requestPasswordReset(c.body.email).catch((e) => console.error("Reset email failed:", (e as Error).message)); return { ok: true }; } }),
  route({ method: "POST", path: "/auth/reset-password", tag: "Authentication", summary: "Choose a new password with a reset link", access: "public", limit: [10, 900], body: s.resetSchema, handler: async (c) => { await resetPassword(c.body.token, c.body.password, c.client); return { ok: true }; } }),
  route({ method: "POST", path: "/auth/change-password", tag: "Authentication", summary: "Change password and end other sessions", access: "any-user", limit: [10, 900], body: s.changePasswordSchema, handler: async (c) => { await changePassword(c.user, c.body.currentPassword, c.body.password, c.client); return { ok: true }; } }),

  // Guarantors
  route({ method: "POST", path: "/guarantor/invitation", tag: "Guarantors", summary: "Read an invitation", access: "public", limit: [20, 300], body: z.object({ token: z.string().min(20).max(200) }), handler: (c) => guarantorInvitation(c.body.token) }),
  route({ method: "POST", path: "/guarantor/respond", tag: "Guarantors", summary: "Accept or decline. Acceptance must be explicit", access: "public", limit: [10, 300], body: z.object({ token: z.string().min(20).max(200), accept: z.boolean(), understood: z.boolean() }), handler: async (c) => { if (c.body.accept && !c.body.understood) throw badRequest("Please confirm that you understand the obligation.", { understood: "Please confirm" }); await respondAsGuarantor(c.body.token, c.body.accept, c.client); return { ok: true }; } }),

  // Signed provider callbacks
  route({ method: "POST", path: "/webhooks/payments", tag: "Webhooks", summary: "Payment provider events (HMAC signed)", access: "webhook", limit: [600, 60], body: event, handler: async (c) => { await handlePaymentEvent(c.body); return { received: true }; } }),
  route({ method: "POST", path: "/webhooks/disbursements", tag: "Webhooks", summary: "Transfer provider events (HMAC signed)", access: "webhook", limit: [600, 60], body: event, handler: async (c) => { await handleDisbursementEvent(c.body); return { received: true }; } }),
];

/** Test controls. Registered only when SANDBOX_TOOLS is on, which production refuses to start with. */
const sandboxOnly = () => { if (!env.SANDBOX_TOOLS) throw notFound("That address"); };
async function deliver(type: string, data: Record<string, unknown>) {
  const body = JSON.stringify({ id: newRef("EVT"), type, data });
  const { dispatch } = await import("../index");
  const res = await dispatch(new Request(`${env.APP_URL}/api/v1/webhooks/payments`, { method: "POST", body, headers: { "x-paratus-signature": signWebhook(body), "x-forwarded-for": "sandbox-gateway" } }), "/webhooks/payments");
  if (!res.ok) throw badRequest("The sandbox event was not accepted.");
}
export const sandboxRoutes = [
  route({
    method: "POST", path: "/sandbox/checkout/{ref}", tag: "Sandbox", summary: "Approve or fail a mock card payment", access: "public", body: z.object({ outcome: z.enum(["SUCCESSFUL", "FAILED"]) }),
    handler: async (c) => {
      sandboxOnly();
      const n = await db.sandboxTransaction.updateMany({ where: { ref: c.params.ref, kind: "PAYMENT", status: "PROCESSING" }, data: { status: c.body.outcome } });
      if (n.count) await deliver("payment.updated", { provider_ref: c.params.ref });
      const p = await db.payment.findUnique({ where: { providerRef: c.params.ref } });
      return { next: p ? `/dashboard/loans/${p.loanId}?payment=${p.reference}` : "/dashboard" };
    },
  }),
  route({
    method: "POST", path: "/sandbox/transfer", tag: "Sandbox", summary: "Simulate a bank transfer to a virtual account", access: "public", body: z.object({ accountNumber: z.string().regex(/^\d{10}$/, "Enter 10 digits"), amount: s.nairaIn("an amount", 1) }),
    handler: async (c) => { sandboxOnly(); const ref = newRef("NIP"); await db.sandboxTransaction.create({ data: { ref, kind: "TRANSFER_IN", status: "SUCCESSFUL", amountKobo: c.body.amount, meta: json({ account: c.body.accountNumber }) } }); await deliver("virtual_account.credited", { provider_ref: ref, account_number: c.body.accountNumber, amount_kobo: c.body.amount }); return { ok: true }; },
  }),
];
