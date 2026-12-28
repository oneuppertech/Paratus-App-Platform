import { z } from "zod";
import { creditPolicySchema, productConfigSchema } from "@/domain/config";
import { isValidDate, lagosToday, toDbDate } from "@/domain/dates";
import { APPROVAL_TYPES, PERMISSIONS, type ApprovalType, type Permission } from "@/domain/permissions";
import { nairaIn } from "@/lib/schemas";
import { audit, verifyAuditChain } from "../../audit";
import { db, withTx } from "../../db";
import { badRequest, conflict, notFound } from "../../errors";
import { call } from "../../integrations";
import { isSettingKey } from "../../settings";
import { DECISION_REASONS, refreshAssessment, staffDecision, verifyIncomeManually } from "../../services/applications";
import { dashboard } from "../../services/analytics";
import { decideApproval, propose } from "../../services/approvals";
import { draftPolicyVersion, draftProductVersion } from "../../services/catalog";
import { CASE_STATUS, CASE_TYPES, openCase, restrictCustomer, updateCase } from "../../services/compliance";
import { pollDisbursement } from "../../services/loans";
import { exportReport, runReport, REPORTS } from "../../services/reports";
import { createStaff, setRolePermissions, updateStaff } from "../../services/staff";
import { answerDataRequest, collectionAction, COLLECTION_ACTIONS, replyTicket, staffComplaintAction } from "../../services/support";
import { customerSearch } from "../../services/search";
import { route } from "../router";

const can = (permission: Permission) => ({ permission });
const note = (min = 5) => z.string().trim().min(min, "Please add an explanation").max(4000);
const keysOf = <T extends object>(o: T) => z.enum(Object.keys(o) as [keyof T & string]);
const page = z.object({ q: z.string().max(100).optional(), status: z.string().max(40).optional(), page: z.coerce.number().int().min(1).max(10_000).default(1) });
const PAGE = 25;
const window = (p: { page: number }) => ({ take: PAGE, skip: (p.page - 1) * PAGE });
const range = z.object({ from: z.string().refine(isValidDate), to: z.string().refine(isValidDate) });
const customerBrief = { select: { reference: true, firstName: true, lastName: true } } as const;
/** Which permission may raise each kind of request. The checker's permission is separate. */
const MAKERS: Partial<Record<ApprovalType, Permission>> = { DISBURSEMENT_RELEASE: "disbursements.release", MANUAL_PAYMENT: "payments.post", PAYMENT_REVERSAL: "payments.post", RESTRUCTURE: "loans.modify", WRITE_OFF: "loans.modify", ACCOUNT_RELEASE: "compliance.restrict", SETTING_CHANGE: "settings.manage", AUTHORITY_CHANGE: "users.manage" };

export const adminRoutes = [
  // ── Reads ──
  route({ method: "GET", path: "/admin/dashboard", tag: "Administration", summary: "Portfolio metrics", access: can("dashboard.view"), query: range.partial(), handler: (c) => dashboard({ from: c.query.from ?? "2020-01-01", to: c.query.to ?? lagosToday() }) }),
  route({ method: "GET", path: "/admin/customers", tag: "Administration", summary: "Search customers (masked)", access: can("customers.view"), query: page, handler: async (c) => ({ customers: await db.customer.findMany({ where: customerSearch(c.query.q), ...window(c.query), orderBy: { createdAt: "desc" }, select: { id: true, reference: true, firstName: true, lastName: true, kycStatus: true, accountStatus: true, onboardingStage: true, bvnLast4: true, ninLast4: true } }) }) }),
  route({ method: "GET", path: "/admin/applications", tag: "Administration", summary: "Applications", access: can("applications.view"), query: page, handler: async (c) => ({ applications: await db.loanApplication.findMany({ ...window(c.query), orderBy: { createdAt: "desc" }, include: { customer: customerBrief, product: { select: { name: true } } } }) }) }),
  route({ method: "GET", path: "/admin/credit/queue", tag: "Administration", summary: "Applications waiting for a decision", access: can("applications.view"), query: page, handler: async (c) => ({ applications: await db.loanApplication.findMany({ where: { status: "MANUAL_REVIEW" }, ...window(c.query), orderBy: { submittedAt: "asc" }, include: { customer: customerBrief } }) }) }),
  route({ method: "GET", path: "/admin/loans", tag: "Administration", summary: "Loans", access: can("loans.view"), query: page, handler: async (c) => ({ loans: await db.loan.findMany({ ...window(c.query), orderBy: { createdAt: "desc" }, include: { customer: customerBrief } }) }) }),
  route({ method: "GET", path: "/admin/compliance/cases", tag: "Administration", summary: "Compliance cases", access: can("compliance.view"), query: page, handler: async (c) => ({ cases: await db.complianceCase.findMany({ ...window(c.query), orderBy: { createdAt: "desc" }, include: { customer: customerBrief } }) }) }),
  route({ method: "GET", path: "/admin/collections", tag: "Administration", summary: "Arrears cases", access: can("collections.view"), query: page, handler: async (c) => ({ cases: await db.collectionCase.findMany({ where: { status: "OPEN" }, ...window(c.query), include: { loan: { include: { customer: customerBrief } } } }) }) }),
  route({ method: "GET", path: "/admin/audit-logs", tag: "Administration", summary: "Audit trail", access: can("audit.view"), query: page, handler: async (c) => ({ entries: await db.auditLog.findMany({ ...window(c.query), orderBy: { seq: "desc" } }) }) }),
  route({ method: "POST", path: "/admin/audit-logs/verify", tag: "Administration", summary: "Recompute the audit hash chain", access: can("audit.view"), limit: [6, 60], handler: () => verifyAuditChain() }),
  route({ method: "GET", path: "/admin/reports", tag: "Reports", summary: "Available reports", access: can("reports.view"), handler: async () => ({ reports: Object.entries(REPORTS).map(([key, r]) => ({ key, title: r.title, group: r.group, about: r.about })) }) }),
  route({ method: "GET", path: "/admin/reports/{key}", tag: "Reports", summary: "Report data", access: can("reports.view"), query: range, handler: async (c) => { const { head, rows } = await runReport(c.params.key, c.query.from, c.query.to); return { head, rows }; } }),
  route({ method: "GET", path: "/admin/reports/{key}/export", tag: "Reports", summary: "Download as CSV, Excel, PDF or JSON", access: can("reports.export"), limit: [30, 300], query: range.extend({ format: z.enum(["csv", "xlsx", "pdf", "json"]) }), handler: async (c) => { const f = await exportReport(c.actor, c.params.key, c.query.format, c.query.from, c.query.to); return new Response(new Uint8Array(f.bytes), { headers: { "content-type": f.mime, "content-disposition": `attachment; filename="${f.filename}"` } }); } }),

  // ── Customers ──
  route({
    method: "POST", path: "/admin/customers/{id}/reveal", tag: "Administration", summary: "Reveal contact details. Needs a reason and is audited. BVN and NIN are never revealed", access: can("customers.reveal"), limit: [30, 300], body: z.object({ reason: note() }),
    handler: async (c) => { const x = await db.customer.findUnique({ where: { id: c.params.id } }); if (!x) throw notFound("That customer"); await withTx((tx) => audit(tx, c.actor, "customer.contact_revealed", "customer", x.id, { reason: c.body.reason })); return { phone: x.phone, email: x.email }; },
  }),

  // ── Credit ──
  route({
    method: "POST", path: "/credit-assessment/{applicationId}/decision", tag: "Credit", summary: "Record a staff decision", access: { anyOf: ["credit.review", "credit.decide"] },
    body: z.object({ decision: z.enum(["APPROVE", "DECLINE", "REQUEST_INFORMATION", "RECOMMEND", "ESCALATE_COMPLIANCE"]), reasonCode: keysOf(DECISION_REASONS), note: note(), amount: nairaIn("an amount").optional(), request: z.string().max(1000).optional() }),
    handler: async (c) => { if (["APPROVE", "DECLINE"].includes(c.body.decision) && !c.user.permissions.has("credit.decide")) { const { forbidden } = await import("../../errors"); throw forbidden("Your role can recommend but not decide."); } await staffDecision(c.actor, c.params.applicationId, c.body); return { ok: true }; },
  }),
  route({ method: "POST", path: "/credit-assessment/{applicationId}/evaluate", tag: "Credit", summary: "Reassess with current information", access: can("credit.review"), limit: [20, 300], handler: async (c) => { await refreshAssessment(c.actor, c.params.applicationId); return { ok: true }; } }),
  route({ method: "GET", path: "/credit-assessment/{applicationId}", tag: "Credit", summary: "Latest decision summary", access: can("applications.view"), handler: async (c) => { const a = await db.creditAssessment.findFirst({ where: { applicationId: c.params.applicationId }, orderBy: { createdAt: "desc" } }); if (!a) throw notFound("An assessment"); return a; } }),
  route({ method: "POST", path: "/credit-assessment/{applicationId}/income", tag: "Credit", summary: "Record income verified from a payslip or employer", access: can("credit.review"), body: z.object({ amount: nairaIn("the verified salary", 1), method: z.enum(["PAYSLIP_VERIFIED", "EMPLOYER_VERIFIED"]), note: note() }), handler: async (c) => { await verifyIncomeManually(c.actor, c.params.applicationId, c.body); return { ok: true }; } }),

  route({ method: "POST", path: "/credit-assessment/{applicationId}/manual-review", tag: "Credit", summary: "Add an analyst recommendation for the decision maker", access: can("credit.review"), body: z.object({ note: note() }), handler: async (c) => { await staffDecision(c.actor, c.params.applicationId, { decision: "RECOMMEND", reasonCode: "RECOMMEND", note: c.body.note }); return { ok: true }; } }),
  route({ method: "POST", path: "/credit-bureau/request", tag: "Credit bureau", summary: "Obtain a report for an application under review, with the customer's consent on file", access: can("credit.review"), limit: [20, 300], body: z.object({ applicationId: z.uuid() }), handler: async (c) => { await refreshAssessment(c.actor, c.body.applicationId); return { ok: true }; } }),

  // ── Compliance and fraud ──
  route({ method: "POST", path: "/admin/compliance/cases", tag: "Compliance", summary: "Open a case", access: can("compliance.manage"), body: z.object({ customerId: z.uuid(), type: keysOf(CASE_TYPES), summary: note(), priority: z.enum(["NORMAL", "HIGH"]) }), handler: async (c) => withTx(async (tx) => { const id = await openCase(tx, c.body.customerId, c.body.type, c.body.summary, c.body.priority); await audit(tx, c.actor, "compliance.case_opened", "compliance_case", id, { type: c.body.type }); return { id }; }) }),
  route({ method: "POST", path: "/admin/compliance/cases/{id}", tag: "Compliance", summary: "Update a case", access: can("compliance.manage"), body: z.object({ status: keysOf(CASE_STATUS), note: note(), disposition: z.enum(["CLEARED", "ACCEPTED_WITH_EDD", "CONFIRMED"]).optional().or(z.literal("").transform(() => undefined)), regulatoryDecision: z.string().max(500).optional() }), handler: async (c) => { await updateCase(c.actor, c.params.id, c.body); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/customers/{id}/restrict", tag: "Compliance", summary: "Restrict an account immediately", access: can("compliance.restrict"), body: z.object({ reason: note() }), handler: async (c) => { await restrictCustomer(c.actor, c.params.id, c.body.reason); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/fraud/alerts/{id}", tag: "Compliance", summary: "Resolve a risk alert", access: can("fraud.manage"), body: z.object({ outcome: z.enum(["FALSE_POSITIVE", "CONFIRMED", "MONITORED"]), note: note() }), handler: async (c) => { await withTx(async (tx) => { const n = await tx.riskAlert.updateMany({ where: { id: c.params.id, status: "OPEN" }, data: { status: c.body.outcome, resolution: c.body.note, resolvedById: c.user.id, resolvedAt: new Date() } }); if (!n.count) throw conflict("This alert has already been resolved."); await audit(tx, c.actor, "fraud.alert_resolved", "risk_alert", c.params.id, { outcome: c.body.outcome }); }); return { ok: true }; } }),

  // ── Products, policy, approvals ──
  route({ method: "PATCH", path: "/admin/loan-products/{id}", tag: "Configuration", summary: "Propose a new product version", access: can("products.propose"), body: z.object({ name: z.string().trim().min(2).max(80), description: z.string().trim().min(2).max(400), active: z.boolean(), config: productConfigSchema, reason: note() }), handler: async (c) => { const { reason, ...b } = c.body; await draftProductVersion(c.actor, c.params.id, b, (versionId, summary) => propose(c.actor, "PRODUCT_CHANGE", { versionId, name: b.name, description: b.description, active: b.active }, summary, reason)); return { ok: true }; } }),
  route({ method: "PATCH", path: "/admin/credit-policy/{id}", tag: "Configuration", summary: "Propose a new credit policy version", access: can("policy.propose"), body: z.object({ config: creditPolicySchema, reason: note() }), handler: async (c) => { if (!(await db.creditPolicyVersion.count({ where: { id: c.params.id, status: "ACTIVE" } }))) throw conflict("The policy has changed since you opened this page. Please refresh."); await draftPolicyVersion(c.actor, c.body.config, (versionId, summary) => propose(c.actor, "POLICY_CHANGE", { versionId }, summary, c.body.reason)); return { ok: true }; } }),
  route({
    method: "POST", path: "/admin/approvals", tag: "Approvals", summary: "Raise a request for a second person to approve", access: "staff", body: z.object({ type: z.enum(Object.keys(APPROVAL_TYPES) as [ApprovalType]), payload: z.record(z.string(), z.unknown()), reason: note() }),
    handler: async (c) => {
      const need = MAKERS[c.body.type];
      if (!need) throw badRequest("Use the product or policy page to propose this change.");
      if (!c.user.permissions.has(need)) { const { forbidden } = await import("../../errors"); throw forbidden(); }
      const r = await propose(c.actor, c.body.type, c.body.payload, await describe(c.body.type, c.body.payload), c.body.reason);
      return { reference: r.reference };
    },
  }),
  route({ method: "POST", path: "/admin/approvals/{id}/decision", tag: "Approvals", summary: "Approve or reject. Never your own request", access: "staff", body: z.object({ approve: z.boolean(), note: z.string().max(1000).default("") }), handler: async (c) => { await decideApproval(c.user, c.actor, c.params.id, c.body.approve, c.body.note); return { ok: true }; } }),

  // ── Operations ──
  route({ method: "POST", path: "/admin/disbursements/{id}/check", tag: "Operations", summary: "Ask the provider for the outcome again", access: { anyOf: ["disbursements.release", "disbursements.view"] }, limit: [20, 300], handler: async (c) => { await pollDisbursement(c.params.id, 5); return { status: (await db.disbursement.findUniqueOrThrow({ where: { id: c.params.id } })).status }; } }),
  route({
    method: "POST", path: "/admin/reconciliation/run", tag: "Operations", summary: "Compare confirmed payments with the provider", access: can("payments.post"), limit: [5, 300],
    handler: async (c) => {
      const rows = await db.payment.findMany({ where: { status: { in: ["SUCCESSFUL", "PENDING"] }, provider: "payments", method: { not: "VIRTUAL_ACCOUNT" }, createdAt: { gt: new Date(Date.now() - 30 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 500 });
      let exceptions = 0;
      for (const p of rows) {
        const r = await call("payments", "reconcile", (x) => x.getPayment(p.providerRef!)).catch(() => null);
        if (!r || (r.status === "SUCCESSFUL") !== (p.status === "SUCCESSFUL") || (r.status === "SUCCESSFUL" && r.amount !== p.amountKobo)) {
          exceptions++;
          if (!(await db.reconciliationItem.findFirst({ where: { entityId: p.id, resolvedAt: null } }))) await db.reconciliationItem.create({ data: { entity: "payment", entityId: p.id, reference: p.reference, internalStatus: p.status, providerStatus: r?.status ?? "NO_RESPONSE", result: "MISMATCH" } });
        }
      }
      await withTx((tx) => audit(tx, c.actor, "reconciliation.run", "payment", null, { checked: rows.length, exceptions }));
      return { checked: rows.length, exceptions };
    },
  }),
  route({ method: "POST", path: "/admin/reconciliation/{id}/resolve", tag: "Operations", summary: "Close a reconciliation exception with an explanation", access: can("payments.post"), body: z.object({ note: note() }), handler: async (c) => { await withTx(async (tx) => { const n = await tx.reconciliationItem.updateMany({ where: { id: c.params.id, resolvedAt: null }, data: { note: c.body.note, resolvedById: c.user.id, resolvedAt: new Date() } }); if (!n.count) throw conflict("This item is already resolved."); await audit(tx, c.actor, "reconciliation.resolved", "reconciliation_item", c.params.id, { note: c.body.note }); }); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/collections/{id}", tag: "Operations", summary: "Record collections activity", access: can("collections.manage"), body: z.object({ action: keysOf(COLLECTION_ACTIONS), body: note(), amount: nairaIn("an amount").optional(), date: z.string().optional(), nextAction: z.string().max(200).optional(), nextActionAt: z.string().optional() }), handler: async (c) => { await collectionAction(c.actor, c.params.id, c.body); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/complaints/{id}", tag: "Operations", summary: "Update a complaint", access: can("complaints.manage"), body: z.object({ status: z.enum(["INVESTIGATING", "AWAITING_CUSTOMER", "RESOLVED"]), body: note(), internal: z.boolean() }), handler: async (c) => { await staffComplaintAction(c.actor, c.params.id, c.body); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/tickets/{id}", tag: "Operations", summary: "Answer a support ticket", access: can("complaints.manage"), body: z.object({ reply: note() }), handler: async (c) => { await replyTicket(c.actor, c.params.id, c.body.reply); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/data-requests/{id}", tag: "Compliance", summary: "Answer a data protection request", access: can("compliance.manage"), body: z.object({ status: z.enum(["COMPLETED", "REFUSED"]), response: note() }), handler: async (c) => { await answerDataRequest(c.actor, c.params.id, c.body); return { ok: true }; } }),

  // ── Access and settings ──
  route({ method: "POST", path: "/admin/users", tag: "Configuration", summary: "Add a staff member", access: can("users.manage"), body: z.object({ fullName: z.string().trim().min(3, "Enter their full name").max(100), email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email")), roleIds: z.array(z.uuid()) }), handler: async (c) => { await createStaff(c.actor, c.body); return { ok: true }; } }),
  route({ method: "PATCH", path: "/admin/users/{id}", tag: "Configuration", summary: "Change roles, status or reset two-step verification", access: can("users.manage"), body: z.object({ status: z.enum(["ACTIVE", "DISABLED"]).optional(), roleIds: z.array(z.uuid()).optional(), resetMfa: z.boolean().optional() }), handler: async (c) => { await updateStaff(c.actor, c.params.id, c.body); return { ok: true }; } }),
  route({ method: "PATCH", path: "/admin/roles/{id}", tag: "Configuration", summary: "Set a role's permissions", access: can("users.manage"), body: z.object({ permissions: z.array(z.enum(Object.keys(PERMISSIONS) as [Permission])) }), handler: async (c) => { await setRolePermissions(c.actor, c.params.id, c.body.permissions); return { ok: true }; } }),
  route({ method: "POST", path: "/admin/holidays", tag: "Configuration", summary: "Add a public holiday. Affects schedules created afterwards", access: can("settings.manage"), body: z.object({ date: z.string().refine(isValidDate, "Enter a valid date"), name: z.string().trim().min(3, "Enter a name").max(80) }), handler: async (c) => { await withTx(async (tx) => { await tx.publicHoliday.upsert({ where: { date: toDbDate(c.body.date) }, create: { date: toDbDate(c.body.date), name: c.body.name }, update: { name: c.body.name } }); await audit(tx, c.actor, "holiday.saved", "public_holiday", c.body.date, { name: c.body.name }); }); return { ok: true }; } }),
  route({ method: "PATCH", path: "/admin/employers/{id}", tag: "Configuration", summary: "Mark an employer as participating", access: can("products.propose"), body: z.object({ approved: z.boolean() }), handler: async (c) => { await withTx(async (tx) => { await tx.employer.update({ where: { id: c.params.id }, data: { approved: c.body.approved } }); await audit(tx, c.actor, "employer.updated", "employer", c.params.id, { approved: c.body.approved }); }); return { ok: true }; } }),
  route({ method: "PATCH", path: "/admin/templates/{key}", tag: "Configuration", summary: "Edit a notification template", access: can("settings.manage"), body: z.object({ subject: z.string().trim().min(3).max(200), body: z.string().trim().min(10).max(5000), sms: z.string().trim().max(320).optional() }), handler: async (c) => { await withTx(async (tx) => { await tx.notificationTemplate.update({ where: { key: c.params.key }, data: { ...c.body, sms: c.body.sms || null } }); await audit(tx, c.actor, "template.updated", "notification_template", c.params.key, { subject: c.body.subject }); }); return { ok: true }; } }),
];

/** Summaries are written by the server from real records, so the checker sees facts rather than the maker's wording. */
async function describe(type: ApprovalType, p: Record<string, unknown>): Promise<string> {
  const id = (k: string) => z.uuid({ error: "Invalid reference" }).parse(p[k]);
  const { formatNaira } = await import("@/domain/money");
  const loan = async (loanId: string) => { const l = await db.loan.findUnique({ where: { id: loanId }, include: { customer: true } }); if (!l) throw notFound("That loan"); return `${l.reference} (${l.customer.firstName} ${l.customer.lastName})`; };
  try {
    switch (type) {
      case "DISBURSEMENT_RELEASE": {
        if (p.action === "RETRY") return `Retry failed disbursement for ${await loan(id("loanId"))}`;
        const d = await db.disbursement.findUnique({ where: { id: id("disbursementId") }, include: { bankAccount: { include: { bank: true } } } });
        if (!d) throw notFound("That disbursement");
        return `${p.action === "RELEASE" ? "Release" : "Mark as failed:"} ${formatNaira(d.amountKobo)} to ${d.bankAccount.accountName}, ${d.bankAccount.bank.name} ••${d.bankAccount.last4}, for ${await loan(d.loanId)}`;
      }
      case "MANUAL_PAYMENT": return `Post ${formatNaira(Number(p.amountKobo))} (bank reference ${String(p.bankReference).slice(0, 60)}) to ${await loan(id("loanId"))}`;
      case "PAYMENT_REVERSAL": { const y = await db.payment.findUnique({ where: { id: id("paymentId") } }); if (!y) throw notFound("That payment"); return `Reverse payment ${y.reference} of ${formatNaira(y.amountKobo)} on ${await loan(y.loanId)}`; }
      case "RESTRUCTURE": return `Restructure ${await loan(id("loanId"))} over ${Number(p.months)} months from ${String(p.firstDueDate).slice(0, 10)}`;
      case "WRITE_OFF": return `Write off ${await loan(id("loanId"))}`;
      case "ACCOUNT_RELEASE": { const x = await db.customer.findUnique({ where: { id: id("customerId") } }); if (!x) throw notFound("That customer"); return `Release restriction on ${x.reference} (${x.firstName} ${x.lastName})`; }
      case "SETTING_CHANGE": return `Change setting: ${isSettingKey(String(p.key)) ? String(p.key) : "unknown"}`;
      case "AUTHORITY_CHANGE": { const r = await db.role.findUnique({ where: { id: id("roleId") } }); if (!r) throw notFound("That role"); return `Set approval limit for ${r.name} to ${p.maxAmountKobo === null ? "not confirmed" : formatNaira(Number(p.maxAmountKobo))}`; }
      default: throw badRequest("Unsupported request.");
    }
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof RangeError) throw badRequest("Please check the details of this request.");
    throw e;
  }
}
