import { fromDbDate } from "@/domain/dates";
import { newRef } from "@/lib/ref";
import { audit, SYSTEM, type Actor } from "../audit";
import { db, withTx, type Tx } from "../db";
import { badRequest, notFound } from "../errors";
import { call } from "../integrations";

export const CASE_TYPES = { SANCTIONS: "Sanctions screening", PEP: "PEP screening", IDENTITY: "Identity discrepancy", FRAUD_REVIEW: "Fraud review", EDD: "Enhanced due diligence", SUSPICIOUS_ACTIVITY: "Suspicious activity", OTHER: "Other" } as const;
export const CASE_STATUS = { OPEN: "Open", UNDER_REVIEW: "Under review", INFORMATION_REQUESTED: "Information requested", ESCALATED: "Escalated", CLOSED: "Closed" } as const;

export async function openCase(tx: Tx, customerId: string, type: keyof typeof CASE_TYPES, summary: string, priority = "NORMAL"): Promise<string> {
  const existing = await tx.complianceCase.findFirst({ where: { customerId, type, status: { not: "CLOSED" } } });
  if (existing) return existing.id;
  return (await tx.complianceCase.create({ data: { reference: newRef("CMP"), customerId, type, summary, priority } })).id;
}

/** Sanctions and PEP screening. A provider failure is recorded as pending, which blocks automated approval. */
export async function screenCustomer(customerId: string): Promise<void> {
  const c = await db.customer.findUniqueOrThrow({ where: { id: customerId } });
  for (const kind of ["SANCTIONS", "PEP"] as const) {
    if (await db.screening.findFirst({ where: { customerId, kind, result: { in: ["CLEAR", "POTENTIAL_MATCH"] } } })) continue;
    const r = await call("screening", kind, (p) => p.screen({ kind, firstName: c.firstName, lastName: c.lastName, dateOfBirth: fromDbDate(c.dateOfBirth) })).catch(() => null);
    await withTx(async (tx) => {
      await tx.screening.create({ data: { customerId, kind, provider: "screening", providerRef: r?.reference, result: r?.result ?? "PENDING" } });
      if (r?.result === "POTENTIAL_MATCH") await openCase(tx, customerId, kind, `Potential ${kind === "PEP" ? "politically exposed person" : "sanctions"} match. Needs review.`, "HIGH");
      await audit(tx, SYSTEM, "compliance.screened", "customer", customerId, { kind, result: r?.result ?? "PENDING" });
    });
  }
}

/** True while anything unresolved should stop an automated decision. */
export async function hasComplianceHold(customerId: string): Promise<boolean> {
  const [cases, screens] = await Promise.all([
    db.complianceCase.count({ where: { customerId, status: { not: "CLOSED" } } }),
    db.screening.findMany({ where: { customerId }, orderBy: { createdAt: "desc" } }),
  ]);
  const latest = (kind: string) => screens.find((s) => s.kind === kind);
  const blocked = ["SANCTIONS", "PEP"].some((k) => {
    const s = latest(k);
    return !s || s.result === "PENDING" || (s.result === "POTENTIAL_MATCH" && !["CLEARED", "ACCEPTED_WITH_EDD"].includes(s.disposition ?? ""));
  });
  return cases > 0 || blocked;
}

export async function updateCase(actor: Actor, id: string, i: { status: keyof typeof CASE_STATUS; note: string; disposition?: "CLEARED" | "ACCEPTED_WITH_EDD" | "CONFIRMED"; regulatoryDecision?: string }) {
  await withTx(async (tx) => {
    const c = await tx.complianceCase.findUnique({ where: { id } });
    if (!c) throw notFound("That case");
    if (c.status === "CLOSED") throw badRequest("This case is closed. Open a new case if more work is needed.");
    const screening = c.type === "SANCTIONS" || c.type === "PEP";
    if (screening && i.status === "CLOSED" && !i.disposition) throw badRequest("Record the screening outcome before closing this case.");
    if (screening && i.disposition)
      await tx.screening.updateMany({ where: { customerId: c.customerId, kind: c.type, result: "POTENTIAL_MATCH" }, data: { disposition: i.disposition, reviewedById: actor.id, reviewedAt: new Date() } });
    if (i.disposition === "CONFIRMED") await tx.customer.update({ where: { id: c.customerId }, data: { accountStatus: "RESTRICTED", kycStatus: "RESTRICTED" } });
    await tx.complianceCase.update({ where: { id }, data: { status: i.status, assignedToId: c.assignedToId ?? actor.id, regulatoryDecision: i.regulatoryDecision || c.regulatoryDecision, closedAt: i.status === "CLOSED" ? new Date() : null } });
    await tx.caseNote.create({ data: { caseId: id, authorId: actor.id, authorName: actor.label, action: i.disposition ? `${i.status} · ${i.disposition}` : i.status, body: i.note } });
    await audit(tx, actor, "compliance.case_updated", "compliance_case", id, { from: c.status, to: i.status, disposition: i.disposition ?? null });
  });
}

/** Restriction is immediate. Release needs a second person, through approvals. */
export async function restrictCustomer(actor: Actor, customerId: string, reason: string): Promise<void> {
  await withTx(async (tx) => {
    await tx.customer.update({ where: { id: customerId }, data: { accountStatus: "RESTRICTED", kycStatus: "RESTRICTED" } });
    const id = await openCase(tx, customerId, "OTHER", "Account restricted by staff.", "HIGH");
    await tx.caseNote.create({ data: { caseId: id, authorId: actor.id, authorName: actor.label, action: "RESTRICTED", body: reason } });
    await audit(tx, actor, "compliance.restricted", "customer", customerId, { reason });
  });
}
