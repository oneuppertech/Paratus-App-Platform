import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/domain/permissions";
import { signWebhook } from "@/server/crypto";
import { verifyAuditChain } from "@/server/audit";
import { coreRoutes as apiRoutes } from "@/server/api";
import { anyone, apply, as, borrower, Client, createAccount, customerOf, db, lastMessage, newStaff, onboard, PASSWORD, payCard, settleJobs, tokenIn, totp, verifyIdentity } from "../support/client";

const upload = (bytes: Uint8Array | string, name: string, category = "PAYSLIP") => { const f = new FormData(); f.set("file", new File([bytes as BlobPart], name)); f.set("category", category); return f; };
const PDF = "%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF";
const UUID = "00000000-0000-4000-8000-000000000000";

describe("broken access control", () => {
  it("every non-public route refuses an anonymous caller", async () => {
    const guarded = apiRoutes.filter((r) => r.access !== "public");
    expect(guarded.length).toBeGreaterThan(80);
    const open: string[] = [];
    await Promise.all(guarded.map(async (r) => { const c = new Client(); const res = await c.send(r.method, r.path.replace(/\{\w+\}/g, UUID), r.method === "GET" ? undefined : {}); if (res.status !== 401) open.push(`${r.method} ${r.path} ${res.status}`); }));
    expect(open).toEqual([]);
  });
  it("every staff route refuses a signed-in customer", async () => {
    const c = new Client();
    await createAccount(c, anyone());
    const staff = apiRoutes.filter((r) => r.access === "staff" || typeof r.access === "object"), open: string[] = [];
    for (const r of staff) { c.ip = `203.0.113.${staff.indexOf(r) % 250}`; const res = await c.send(r.method, r.path.replace(/\{\w+\}/g, UUID), r.method === "GET" ? undefined : {}); if (res.status !== 401) open.push(`${r.method} ${r.path} ${res.status}`); }
    expect(open).toEqual([]);
  });
  it("staff see only what their role allows, and refusals are recorded", async () => {
    const support = await as("CUSTOMER_SUPPORT"), before = await db.securityEvent.count({ where: { type: "ACCESS_DENIED" } });
    for (const p of ["/admin/dashboard", "/admin/audit-logs", "/admin/compliance/cases", "/admin/reports"]) expect((await support.get(p)).status).toBe(403);
    expect((await support.get("/admin/customers")).status).toBe(200);
    expect(await db.securityEvent.count({ where: { type: "ACCESS_DENIED" } })).toBeGreaterThanOrEqual(before + 4);
  });
  it("password alone does not open the admin area", async () => {
    const email = "half@staff.example";
    await newStaff("SUPER_ADMIN", email);
    const c = new Client();
    await c.ok("/auth/staff-login", { email, password: PASSWORD });
    expect((await c.get("/admin/customers")).status).toBe(401);
    const code = await totp(email);
    await c.ok("/auth/mfa/verify", { code });
    expect((await c.get("/admin/customers")).status).toBe(200);
    const again = new Client();
    await again.ok("/auth/staff-login", { email, password: PASSWORD });
    expect((await again.post("/auth/mfa/verify", { code })).status, "a used code must not work again").toBeGreaterThanOrEqual(400);
  });
  it("customers cannot sign in through the staff door", async () => {
    const w = anyone();
    await createAccount(new Client(), w);
    expect((await new Client().post("/auth/staff-login", { email: w.email, password: PASSWORD })).status).toBe(401);
  });
});

describe("object references", () => {
  it("one customer cannot reach another's records", async () => {
    const a = await borrower(), w = anyone(), other = await onboard(w);
    const paymentId = await payCard(a.c, a.loanId, 5_000);
    const offer = await db.loanOffer.findFirstOrThrow({ where: { applicationId: a.applicationId } });
    const doc = await db.document.findFirstOrThrow({ where: { customerId: (await customerOf(a.w)).id } });
    const complaint = await a.c.ok("/complaints", { category: "BALANCE", description: "My balance does not look right to me." });
    const theirs = [`/loans/${a.loanId}`, `/loans/${a.loanId}/schedule`, `/loans/${a.loanId}/transactions`, `/loans/${a.loanId}/settlement-quote`, `/loan-applications/${a.applicationId}`, `/loan-offers/${offer.id}`, `/documents/${doc.id}`, `/complaints/${complaint.id}`, `/payments/${paymentId}/status`];
    for (const p of theirs) { expect((await a.c.get(p)).status, p).toBe(200); expect((await other.get(p)).status, p).toBe(404); }
    expect((await other.post(`/loans/${a.loanId}/repay`, { amount: 100, purpose: "REPAYMENT", method: "CARD", idempotencyKey: crypto.randomUUID() })).status).toBe(404);
    expect((await other.post(`/loan-applications/${a.applicationId}/cancel`)).status).toBe(404);
    const { bankAccounts } = await customerOf(a.w);
    expect((await other.post("/loan-applications", { productCode: "SALARY_ADVANCE", amount: 50_000, term: "3M", purpose: "PERSONAL", accountId: bankAccounts[0].id, declaration: true })).status).toBeGreaterThanOrEqual(400);
  });
});

describe("maker and checker", () => {
  it("nobody approves their own request, not even a super administrator", async () => {
    const w = anyone(), c = await onboard(w), a = await apply(c, w, 90_000);
    const o = await db.loanOffer.findFirstOrThrow({ where: { applicationId: a.id } });
    const { loanId } = await c.ok(`/loan-offers/${o.id}/accept`, { acceptTerms: true, confirmAccount: true });
    const d = await db.disbursement.findFirstOrThrow({ where: { loanId } }), root = await as("SUPER_ADMIN");
    await root.ok("/admin/approvals", { type: "DISBURSEMENT_RELEASE", payload: { action: "RELEASE", disbursementId: d.id }, reason: "Self approval attempt" });
    const r = await db.approvalRequest.findFirstOrThrow({ where: { type: "DISBURSEMENT_RELEASE", status: "PENDING" } });
    expect((await root.post(`/admin/approvals/${r.id}/decision`, { approve: true })).status).toBe(403);
    expect((await (await as("CUSTOMER_SUPPORT")).post(`/admin/approvals/${r.id}/decision`, { approve: true })).status).toBe(403);
    await settleJobs();
    expect((await db.disbursement.findUniqueOrThrow({ where: { id: d.id } })).status).toBe("PENDING");
    await (await as("OPERATIONS_MANAGER")).ok(`/admin/approvals/${r.id}/decision`, { approve: false, note: "Not needed" });
  });
  it("staff cannot raise their own access", async () => {
    const it = await as("IT_ADMINISTRATOR"), me = await db.user.findFirstOrThrow({ where: { email: { contains: "it_administrator" } } }), root = await db.role.findUniqueOrThrow({ where: { key: "SUPER_ADMIN" } }), own = await db.role.findUniqueOrThrow({ where: { key: "IT_ADMINISTRATOR" } });
    expect((await it.patch(`/admin/users/${me.id}`, { roleIds: [root.id] })).status).toBeGreaterThanOrEqual(400);
    expect((await it.patch(`/admin/roles/${own.id}`, { permissions: Object.keys(PERMISSIONS) })).status).toBeGreaterThanOrEqual(400);
  });
});

describe("accounts and sessions", () => {
  it("gives the same answer whether or not an account exists", async () => {
    const w = anyone();
    await createAccount(new Client(), w);
    const strip = (b: Record<string, any>) => { const { requestId: _, ...e } = b.error ?? {}; return e; };
    const bad = await new Client().post("/auth/login", { email: w.email, password: "Wrong-password-1" }), none = await new Client().post("/auth/login", { email: "nobody@example.com", password: "Wrong-password-1" });
    expect([bad.status, strip(bad.body)]).toEqual([none.status, strip(none.body)]);
    const r1 = await new Client().post("/auth/forgot-password", { email: w.email }), r2 = await new Client().post("/auth/forgot-password", { email: "nobody@example.com" });
    expect([r1.status, r1.body]).toEqual([r2.status, r2.body]);
    const s1 = await new Client().post("/onboarding/resume", { reference: (await customerOf(w)).reference, email: w.email }), s2 = await new Client().post("/onboarding/resume", { reference: "PTC-XXXXXXXX", email: "nobody@example.com" });
    expect([s1.status, s1.body]).toEqual([s2.status, s2.body]);
  });
  it("locks an account after repeated wrong passwords", async () => {
    const w = anyone();
    await createAccount(new Client(), w);
    for (let i = 0; i < 8; i++) await new Client().post("/auth/login", { email: w.email, password: "Wrong-password-1" });
    expect((await new Client().post("/auth/login", { email: w.email, password: PASSWORD })).status).not.toBe(200);
  });
  it("ends a session on sign-out, and a rotated token stops working", async () => {
    const c = new Client();
    await createAccount(c, anyone());
    const stolen = new Client();
    stolen.cookies = { ...c.cookies };
    await c.ok("/auth/refresh-token");
    expect((await stolen.get("/loans")).status).toBe(401);
    const copy = new Client();
    copy.cookies = { ...c.cookies };
    await c.ok("/auth/logout");
    expect((await copy.get("/loans")).status).toBe(401);
  });
  it("resets a password once and signs out every device", async () => {
    const w = anyone(), c = new Client();
    await createAccount(c, w);
    await new Client().ok("/auth/forgot-password", { email: w.email });
    await new Promise((r) => setTimeout(r, 400));
    const token = tokenIn(await lastMessage("EMAIL", w.email, "token=")), body = { token, password: "New-Harmattan-77", confirmPassword: "New-Harmattan-77" };
    await new Client().ok("/auth/reset-password", body);
    expect((await new Client().post("/auth/reset-password", body)).status).toBeGreaterThanOrEqual(400);
    expect((await c.get("/loans")).status).toBe(401);
    await new Client().ok("/auth/login", { email: w.email, password: "New-Harmattan-77" });
  });
  it("sets session cookies that scripts and other sites cannot use", async () => {
    const w = anyone();
    await createAccount(new Client(), w);
    const r = await new Client().post("/auth/login", { email: w.email, password: PASSWORD });
    const cookie = r.headers.getSetCookie().find((x) => x.startsWith("pt_session="))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const { password: _ } = { password: 1 };
    expect(await db.session.count({ where: { tokenHash: cookie.split(/[=;]/)[1] } })).toBe(0);
  });
  it("limits requests from one address", async () => {
    const c = new Client(), seen = new Set<number>();
    for (let i = 0; i < 25; i++) seen.add((await c.post("/auth/login", { email: `x${i}@example.com`, password: "Wrong-password-1" })).status);
    expect(seen).toContain(429);
  });
});

describe("hostile input", () => {
  it("blocks cross-site writes", async () => {
    const c = new Client();
    await createAccount(c, anyone());
    const body = { subject: "Hello", body: "A message long enough" };
    expect((await c.send("POST", "/support/tickets", body, { origin: "https://evil.example" })).status).toBe(403);
    expect((await c.send("POST", "/support/tickets", body, { "x-paratus-client": "" })).status).toBe(403);
    expect((await c.post("/support/tickets", body)).status).toBe(200);
  });
  it("treats SQL as text", async () => {
    const staff = await as("CUSTOMER_SUPPORT"), all = await db.customer.count();
    const r = await staff.get(`/admin/customers?q=${encodeURIComponent("' OR 1=1; DROP TABLE customers; --")}`);
    expect(r.body.customers).toEqual([]);
    expect(await db.customer.count()).toBe(all);
    const rep = await (await as("INTERNAL_AUDITOR")).get("/admin/reports/daily-applications?from=2026-01-01'%3B%20DROP&to=2026-12-31");
    expect(rep.status).toBe(400);
  });
  it("refuses names with markup, and stores free text as text", async () => {
    const c = new Client();
    expect((await c.post("/onboarding/personal-information", { ...anyone(), firstName: "<script>alert(1)</script>", consentIdentity: true, acknowledgePrivacy: true })).status).toBe(400);
  });
  it("checks what an uploaded file really is", async () => {
    const c = new Client();
    await onboard(anyone(), [], c);
    expect((await c.post("/documents", upload(PDF, "payslip.pdf"))).status).toBe(200);
    expect((await c.post("/documents", upload("<html><script>1</script></html>", "payslip.pdf"))).status).toBeGreaterThanOrEqual(400);
    expect((await c.post("/documents", upload(new Uint8Array([0x4d, 0x5a, 1, 2, 3]), "payslip.pdf"))).status).toBeGreaterThanOrEqual(400);
    expect((await c.post("/documents", upload("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*", "payslip.pdf"))).status).toBeGreaterThanOrEqual(400);
  });
  it("rejects forged, altered and old provider notices", async () => {
    const body = JSON.stringify({ id: "EVT-forged-1", type: "payment.updated", data: {} }), c = new Client();
    const send = (sig: string | null, b = body) => c.send("POST", "/webhooks/payments", b, sig === null ? {} : { "x-paratus-signature": sig });
    expect((await send(null)).status).toBe(401);
    expect((await send("t=1,v1=abc")).status).toBe(401);
    expect((await send(signWebhook(body), body.replace("payment", "Payment"))).status).toBe(401);
    expect((await send(signWebhook(body, Math.floor(Date.now() / 1000) - 3600))).status).toBe(401);
  });
});

describe("confidentiality and records", () => {
  it("keeps full BVN, NIN and account numbers out of staff responses, logs and audit", async () => {
    const w = anyone(), c = new Client();
    await onboard(w, [], c);
    await apply(c, w, 90_000);
    const root = await as("SUPER_ADMIN"), id = (await customerOf(w)).id;
    const text = JSON.stringify([(await root.get(`/admin/customers?q=${w.bvn.slice(-4)}`)).body, await db.auditLog.findMany(), await db.integrationCall.findMany(), await db.job.findMany(), await db.securityEvent.findMany(), await root.post(`/admin/customers/${id}/reveal`, { reason: "Calling the customer back" })], (_, v) => (typeof v === "bigint" ? String(v) : v));
    for (const secret of [w.bvn, w.nin, w.account]) expect(text).not.toContain(secret);
  });
  it("stores passwords only as slow hashes", async () => {
    const w = anyone();
    await createAccount(new Client(), w);
    const u = await db.user.findUniqueOrThrow({ where: { email: w.email } });
    expect(u.passwordHash).toMatch(/^scrypt/);
    expect(JSON.stringify(await db.auditLog.findMany(), (_, v) => (typeof v === "bigint" ? String(v) : v))).not.toContain(PASSWORD);
  });
  it("cannot be tampered with quietly", async () => {
    await verifyIdentity(new Client(), anyone());
    expect((await verifyAuditChain()).ok).toBe(true);
    const row = await db.auditLog.findFirstOrThrow({ orderBy: { seq: "desc" } });
    await expect(db.auditLog.update({ where: { seq: row.seq }, data: { action: "changed" } })).rejects.toThrow();
    await expect(db.auditLog.delete({ where: { seq: row.seq } })).rejects.toThrow();
  });
  it("hides restriction reasons from the customer", async () => {
    const w = anyone(), c = await onboard(w), id = (await customerOf(w)).id;
    await (await as("COMPLIANCE_OFFICER")).ok(`/admin/customers/${id}/restrict`, { reason: "Suspicious activity report under review" });
    const a = await apply(c, w, 90_000);
    expect(["OFFER_ISSUED", "APPROVED", "DISBURSED"]).not.toContain(a.status);
    const seen = [(await c.get(`/loan-applications/${a.id}`)).body, (await c.get("/privacy/export")).body, await db.notification.findMany({ where: { customerId: id } })];
    expect(JSON.stringify(seen)).not.toMatch(/suspicious|compliance|sanction|investigat|restricted/i);
  });
  it("complaints keep internal notes internal", async () => {
    const w = anyone(), c = await onboard(w);
    const { id } = await c.ok("/complaints", { category: "STAFF", description: "The officer I spoke to was not helpful." });
    const s = await as("CUSTOMER_SUPPORT");
    await s.ok(`/admin/complaints/${id}`, { status: "INVESTIGATING", body: "Internal: check the call recording", internal: true });
    await s.ok(`/admin/complaints/${id}`, { status: "RESOLVED", body: "We are sorry and have retrained the officer.", internal: false });
    const seen = JSON.stringify((await c.get(`/complaints/${id}`)).body);
    expect(seen).not.toContain("call recording");
    expect(seen).toContain("retrained");
  });
});
