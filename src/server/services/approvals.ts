import { z } from "zod";
import { creditPolicySchema, productConfigSchema } from "@/domain/config";
import { isValidDate } from "@/domain/dates";
import { APPROVAL_TYPES, type ApprovalType, type Permission } from "@/domain/permissions";
import { newRef } from "@/lib/ref";
import { audit, type Actor } from "../audit";
import { db, json, withTx, type Tx } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../errors";
import { isSettingKey, saveSetting, SETTINGS } from "../settings";
import type { SessionUser } from "./auth";
import { failDisbursement, postManualPayment, releaseDisbursement, restructureLoan, retryDisbursement, reversePayment, writeOffLoan } from "./loans";

const id = z.uuid();
const kobo = z.number().int().positive();
/** What each request carries and what happens when a second person approves it. */
const HANDLERS: { [T in ApprovalType]: { payload: z.ZodType; run: (tx: Tx, payload: never, checker: Actor & { id: string }, reason: string) => Promise<void> } } = {
  PRODUCT_CHANGE: {
    payload: z.object({ versionId: id, name: z.string().min(2).max(80), description: z.string().min(2).max(400), active: z.boolean() }),
    run: async (tx, p: { versionId: string; name: string; description: string; active: boolean }) => {
      const v = await tx.loanProductVersion.findUniqueOrThrow({ where: { id: p.versionId } });
      if (v.status !== "PENDING_APPROVAL") throw conflict("This version is no longer waiting for approval.");
      productConfigSchema.parse(v.config);
      await tx.loanProductVersion.updateMany({ where: { productId: v.productId, status: "ACTIVE" }, data: { status: "RETIRED" } });
      await tx.loanProductVersion.update({ where: { id: v.id }, data: { status: "ACTIVE", activatedAt: new Date() } });
      await tx.loanProduct.update({ where: { id: v.productId }, data: { name: p.name, description: p.description, active: p.active } });
    },
  },
  POLICY_CHANGE: {
    payload: z.object({ versionId: id }),
    run: async (tx, p: { versionId: string }) => {
      const v = await tx.creditPolicyVersion.findUniqueOrThrow({ where: { id: p.versionId } });
      if (v.status !== "PENDING_APPROVAL") throw conflict("This version is no longer waiting for approval.");
      creditPolicySchema.parse(v.config);
      await tx.creditPolicyVersion.updateMany({ where: { status: "ACTIVE" }, data: { status: "RETIRED" } });
      await tx.creditPolicyVersion.update({ where: { id: v.id }, data: { status: "ACTIVE", activatedAt: new Date() } });
    },
  },
  DISBURSEMENT_RELEASE: {
    payload: z.discriminatedUnion("action", [z.object({ action: z.literal("RELEASE"), disbursementId: id }), z.object({ action: z.literal("RETRY"), loanId: id }), z.object({ action: z.literal("CONFIRM_FAILED"), disbursementId: id })]),
    run: async (tx, p: { action: string; disbursementId: string; loanId: string }, checker, reason) => {
      if (p.action === "RELEASE") await releaseDisbursement(tx, p.disbursementId, checker.id);
      else if (p.action === "RETRY") await retryDisbursement(tx, p.loanId, checker.id);
      else {
        const d = await tx.disbursement.findUniqueOrThrow({ where: { id: p.disbursementId } });
        if (d.status !== "REQUIRES_RECONCILIATION") throw conflict("Only an unconfirmed disbursement can be resolved this way.");
        await failDisbursement(tx, p.disbursementId, `Confirmed failed by staff: ${reason}`, true);
      }
    },
  },
  MANUAL_PAYMENT: { payload: z.object({ loanId: id, amountKobo: kobo, bankReference: z.string().trim().min(4).max(60) }), run: (tx, p: { loanId: string; amountKobo: number; bankReference: string }, c) => postManualPayment(tx, p, c) },
  PAYMENT_REVERSAL: { payload: z.object({ paymentId: id }), run: (tx, p: { paymentId: string }, c, reason) => reversePayment(tx, p.paymentId, c, reason) },
  RESTRUCTURE: { payload: z.object({ loanId: id, months: z.number().int().min(1).max(24), firstDueDate: z.string().refine(isValidDate, "Enter a valid date") }), run: (tx, p: { loanId: string; months: number; firstDueDate: string }, c) => restructureLoan(tx, p, c) },
  WRITE_OFF: { payload: z.object({ loanId: id }), run: (tx, p: { loanId: string }, c, reason) => writeOffLoan(tx, p.loanId, c, reason) },
  ACCOUNT_RELEASE: {
    payload: z.object({ customerId: id }),
    run: async (tx, p: { customerId: string }) => {
      const c = await tx.customer.findUniqueOrThrow({ where: { id: p.customerId } });
      if (c.accountStatus !== "RESTRICTED") throw conflict("This account is not restricted.");
      if (await tx.complianceCase.count({ where: { customerId: c.id, status: { not: "CLOSED" } } })) throw conflict("Close the open compliance cases before releasing this account.");
      const verified = c.verifiedBvnHash && c.verifiedNinHash && c.phoneVerificationStatus === "VERIFIED";
      await tx.customer.update({ where: { id: c.id }, data: { accountStatus: "ACTIVE", kycStatus: verified ? "VERIFIED" : "PENDING" } });
    },
  },
  SETTING_CHANGE: {
    payload: z.object({ key: z.string().refine(isSettingKey, "Unknown setting"), value: z.record(z.string(), z.unknown()) }),
    run: async (tx, p: { key: keyof typeof SETTINGS; value: unknown }) => saveSetting(tx, p.key, p.value),
  },
  AUTHORITY_CHANGE: {
    payload: z.object({ roleId: id, maxAmountKobo: kobo.nullable() }),
    run: async (tx, p: { roleId: string; maxAmountKobo: number | null }) => { await tx.approvalAuthority.upsert({ where: { roleId: p.roleId }, create: p, update: { maxAmountKobo: p.maxAmountKobo } }); },
  },
};

export async function propose(maker: Actor & { id: string }, type: ApprovalType, payload: unknown, summary: string, reason: string) {
  const parsed = HANDLERS[type].payload.safeParse(payload);
  if (!parsed.success) throw badRequest("Please check the details of this request.", Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])));
  if (type === "SETTING_CHANGE") {
    const { key, value } = parsed.data as { key: keyof typeof SETTINGS; value: unknown };
    const check = SETTINGS[key].schema.safeParse(value);
    if (!check.success) throw badRequest("Please check the values.", Object.fromEntries(check.error.issues.map((i) => [i.path.join("."), i.message])));
  }
  return withTx(async (tx) => {
    const same = await tx.approvalRequest.findMany({ where: { type, status: "PENDING" } });
    if (same.some((s) => JSON.stringify(s.payload) === JSON.stringify(json(parsed.data)) || s.summary === summary)) throw conflict("The same request is already waiting for approval.");
    const r = await tx.approvalRequest.create({ data: { reference: newRef("APR"), type, payload: json(parsed.data), summary, reason, makerId: maker.id, makerName: maker.label } });
    await audit(tx, maker, "approval.requested", "approval_request", r.id, { type, summary });
    return r;
  });
}

export async function decideApproval(u: SessionUser, actor: Actor & { id: string }, requestId: string, approve: boolean, note: string): Promise<void> {
  const r = await db.approvalRequest.findUnique({ where: { id: requestId } });
  if (!r) throw notFound("That request");
  const type = r.type as ApprovalType;
  if (!u.permissions.has(APPROVAL_TYPES[type].checker as Permission)) throw forbidden();
  // Holds for every role, Super Administrator included.
  if (r.makerId === u.id) throw forbidden("You raised this request, so someone else must decide it.");
  if (!approve && !note.trim()) throw badRequest("Give a reason for rejecting this request.", { note: "Enter a reason" });
  await withTx(async (tx) => {
    const claimed = await tx.approvalRequest.updateMany({ where: { id: requestId, status: "PENDING" }, data: { status: approve ? "APPROVED" : "REJECTED", checkerId: u.id, checkerName: u.fullName, checkerNote: note || null, decidedAt: new Date() } });
    if (claimed.count !== 1) throw conflict("This request has already been decided.");
    if (approve) await HANDLERS[type].run(tx, r.payload as never, actor, r.reason);
    else if (type === "PRODUCT_CHANGE") await tx.loanProductVersion.update({ where: { id: (r.payload as { versionId: string }).versionId }, data: { status: "REJECTED" } });
    else if (type === "POLICY_CHANGE") await tx.creditPolicyVersion.update({ where: { id: (r.payload as { versionId: string }).versionId }, data: { status: "REJECTED" } });
    await audit(tx, actor, approve ? "approval.approved" : "approval.rejected", "approval_request", requestId, { type, maker: r.makerName, summary: r.summary });
  });
}
