import { addDays, lagosToday } from "@/domain/dates";
import { naira } from "@/domain/money";
import { ROLES } from "@/domain/permissions";
import { dispatch } from "@/server/api";
import { decrypt, encrypt, hashPassword, newTotpSecret, totpAt } from "@/server/crypto";
import { db } from "@/server/db";
import { PERSONAS } from "@/server/integrations/mock/personas";
import { drain } from "@/worker/handlers";

type Json = Record<string, any>;
export interface Reply { status: number; body: Json; headers: Headers }
let ips = 0;
/** A browser stand-in: keeps cookies, has its own address, and goes through the real dispatcher. */
export class Client {
  cookies: Record<string, string> = {};
  constructor(public ip = `198.51.${Math.floor(++ips / 250)}.${ips % 250}`) {}
  async send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
    const form = body instanceof FormData;
    const size: Record<string, string> = form ? { "content-length": String((await new Response(body as FormData).arrayBuffer()).byteLength) } : {};
    const req = new Request(`http://localhost:3000/api/v1${path}`, {
      method, body: body === undefined ? undefined : form ? body : typeof body === "string" ? body : JSON.stringify(body),
      headers: { "x-forwarded-for": this.ip, "x-paratus-client": "web", ...size, ...(form ? {} : { "content-type": "application/json" }), cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join("; "), ...headers },
    });
    const res = await dispatch(req, path.split("?")[0]);
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); if (/Max-Age=0/.test(c)) delete this.cookies[k]; else this.cookies[k] = v; }
    const isJson = res.headers.get("content-type")?.includes("json");
    return { status: res.status, body: isJson ? await res.json() : { text: await res.text() }, headers: res.headers };
  }
  get = (path: string) => this.send("GET", path);
  post = (path: string, body: unknown = {}) => this.send("POST", path, body);
  patch = (path: string, body: unknown) => this.send("PATCH", path, body);
  async ok(path: string, body: unknown = {}, method = "POST"): Promise<Json> {
    const r = await this.send(method, path, method === "GET" ? undefined : body);
    if (r.status !== 200) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  }
}

export const PASSWORD = "Harmattan-Wind-42";
export interface Who { firstName: string; middleName: string; lastName: string; dateOfBirth: string; phone: string; bvn: string; nin: string; account: string; salary: number; salaryDay: number; employer: string; email: string }
/** One of the scripted people, numbered from 1. */
export function persona(n: number): Who {
  const p = PERSONAS[n - 1];
  return { ...p, account: p.accountNumber, salary: p.salary / 100, email: `persona${n}@example.com` };
}
let made = 0;
/** Someone new, whose details always match. */
export function anyone(over: Partial<Who> = {}): Who {
  const n = String(++made + Math.floor(process.uptime() * 1000) * 100).slice(-6).padStart(6, "0");
  return { firstName: "Tunde", middleName: "Kola", lastName: "Sample", dateOfBirth: "1990-06-15", phone: `+23481${n.padStart(8, "0")}`, bvn: `0009${n.padStart(7, "0")}`, nin: `0009${n.padStart(7, "9")}`, account: `0009${n}`, salary: 400_000, salaryDay: 25, employer: "Kora Foods Demo Ltd", email: `tester${n}@example.com`, ...over };
}
export const personal = (w: Who) => ({ firstName: w.firstName, middleName: w.middleName, lastName: w.lastName, dateOfBirth: w.dateOfBirth, phone: w.phone, email: w.email, bvn: w.bvn, nin: w.nin, consentIdentity: true, acknowledgePrivacy: true });
export async function lastMessage(channel: "SMS" | "EMAIL", to: string, containing = ""): Promise<string> {
  await drain();
  const m = await db.sandboxMessage.findFirst({ where: { channel, destination: to, body: { contains: containing } }, orderBy: { createdAt: "desc" } });
  if (!m) throw new Error(`No ${channel} to ${to}`);
  return m.body;
}
export const otpFor = async (w: Who): Promise<string> => (await lastMessage("SMS", w.phone, "is your Paratus")).match(/\d{6}/)![0];
export const tokenIn = (text: string) => text.match(/token=([\w-]+)/)![1];

export async function verifyIdentity(c: Client, w: Who): Promise<void> {
  await c.ok("/onboarding/personal-information", personal(w));
  await c.ok("/onboarding/verify-bvn");
  await c.ok("/onboarding/verify-nin");
}
export async function verifyPhone(c: Client, w: Who): Promise<void> {
  await c.ok("/onboarding/send-otp");
  await c.ok("/onboarding/verify-otp", { code: await otpFor(w) });
}
export async function createAccount(c: Client, w: Who): Promise<void> {
  await verifyIdentity(c, w);
  await verifyPhone(c, w);
  await c.ok("/onboarding/send-email-verification", { email: w.email, confirmEmail: w.email });
  await c.ok("/auth/verify-email", { token: tokenIn(await lastMessage("EMAIL", w.email, "token=")) });
  await c.ok("/onboarding/complete-profile", { password: PASSWORD, confirmPassword: PASSWORD, acceptTerms: true, acceptPrivacy: true });
}
export type Loan = { lenderName: string; loanType: string; outstanding: number; repayment: number; frequency: string; status: string };
/** The whole registration, through the public API only. */
export async function onboard(w: Who, loans: Loan[] = [], c = new Client()): Promise<Client> {
  await createAccount(c, w);
  await c.ok("/onboarding/address", { line1: "12 Example Close", city: "Ikeja", state: "Lagos", lga: "Ikeja", nationality: "Nigerian", gender: "FEMALE", stateOfOrigin: "Lagos" });
  const today = lagosToday();
  await c.ok("/onboarding/employment", { status: "FULL_TIME", employerName: w.employer, employerState: "Lagos", type: "PERMANENT", jobTitle: "Analyst", startDate: "2021-02-01", payFrequency: "MONTHLY", salaryDay: w.salaryDay, nextSalaryDate: addDays(today, 15) });
  await c.ok("/onboarding/income", { salary: w.salary });
  await c.ok("/onboarding/existing-loans", { hasLoans: loans.length > 0, loans });
  const { banks } = await c.ok("/banks", undefined, "GET");
  await c.ok("/bank-accounts", { bankCode: banks[0].code, accountNumber: w.account, accountType: "SAVINGS", isSalary: true, isDisbursement: true, isRepayment: true, consentStatement: true });
  await c.ok("/onboarding/next-of-kin", { firstName: "Ngozi", lastName: "Sample", relationship: "SIBLING", phone: "08000000055" });
  await c.ok("/onboarding/documents");
  await c.ok("/onboarding/submit", { confirmAccurate: true, consentBureau: true });
  return c;
}
export async function customerOf(w: Who) { return db.customer.findFirstOrThrow({ where: { bvnLast4: w.bvn.slice(-4), phone: w.phone }, include: { bankAccounts: true } }); }
export async function apply(c: Client, w: Who, amount: number, term = "3M", productCode = "SALARY_ADVANCE"): Promise<{ id: string; status: string }> {
  const { bankAccounts } = await customerOf(w);
  const a = await c.ok("/loan-applications", { productCode, amount, term, purpose: "PERSONAL", accountId: bankAccounts[0].id, declaration: true });
  await c.ok(`/loan-applications/${a.id}/submit`);
  await drain();
  return { id: a.id, status: (await c.ok(`/loan-applications/${a.id}/status`, undefined, "GET")).status };
}
export const offerOf = (applicationId: string) => db.loanOffer.findFirstOrThrow({ where: { applicationId, status: "ISSUED" } });
export async function accept(c: Client, applicationId: string): Promise<string> {
  const o = await offerOf(applicationId);
  return (await c.ok(`/loan-offers/${o.id}/accept`, { acceptTerms: true, confirmAccount: true })).loanId;
}
/** Runs queued work, including follow-ups scheduled for later. */
export async function settleJobs(): Promise<void> {
  for (let i = 0; i < 6; i++) { await db.job.updateMany({ where: { status: "READY", type: { startsWith: "disbursement" } }, data: { runAt: new Date(0) } }); await drain(); }
}

const staff = new Map<string, Promise<Client>>();
export async function newStaff(role: string, email: string, password = PASSWORD): Promise<string> {
  const r = await db.role.findUniqueOrThrow({ where: { key: role } });
  const u = await db.user.create({ data: { kind: "STAFF", email, fullName: `Test ${ROLES[role].name} ${email[0]}`, passwordHash: await hashPassword(password), mfaEnabled: true, totpSecretEnc: encrypt(newTotpSecret(), "totp"), roles: { create: { roleId: r.id } } } });
  return u.id;
}
export async function totp(email: string): Promise<string> {
  const u = await db.user.findUniqueOrThrow({ where: { email } });
  return totpAt(decrypt(u.totpSecretEnc!, "totp"), Math.floor(Date.now() / 30_000));
}
/** Signs in a member of staff through password and second factor, once per role. */
export function as(role: string, tag = "a"): Promise<Client> {
  const key = `${role}:${tag}`;
  if (!staff.has(key)) staff.set(key, (async () => {
    const email = `${tag}-${role.toLowerCase()}-${process.pid}-${Date.now()}@staff.example`;
    await newStaff(role, email);
    const c = new Client();
    await c.ok("/auth/staff-login", { email, password: PASSWORD });
    await c.ok("/auth/mfa/verify", { code: await totp(email) });
    return c;
  })());
  return staff.get(key)!;
}
/** Proposes as one person and approves as another. */
export async function twoPerson(maker: Client, checker: Client, type: string, payload: unknown): Promise<Reply> {
  await maker.ok("/admin/approvals", { type, payload, reason: "Checked against the records" });
  const r = await db.approvalRequest.findFirstOrThrow({ where: { type, status: "PENDING" }, orderBy: { createdAt: "desc" } });
  return checker.post(`/admin/approvals/${r.id}/decision`, { approve: true });
}
export async function payOut(loanId: string): Promise<void> {
  const d = await db.disbursement.findFirstOrThrow({ where: { loanId, status: "PENDING" } });
  const r = await twoPerson(await as("DISBURSEMENT_OFFICER"), await as("OPERATIONS_MANAGER"), "DISBURSEMENT_RELEASE", { action: "RELEASE", disbursementId: d.id });
  if (r.status !== 200) throw new Error(JSON.stringify(r.body));
  await settleJobs();
}
/** A customer with a paid-out loan. */
export async function borrower(amount = 90_000, w = anyone()): Promise<{ c: Client; w: Who; loanId: string; applicationId: string }> {
  const c = await onboard(w);
  const a = await apply(c, w, amount);
  const loanId = await accept(c, a.id);
  await payOut(loanId);
  return { c, w, loanId, applicationId: a.id };
}
export async function payCard(c: Client, loanId: string, amount: number | undefined, purpose = "REPAYMENT", key: string = crypto.randomUUID()): Promise<string> {
  const p = await c.ok(`/loans/${loanId}/repay`, { ...(amount ? { amount } : {}), purpose, method: "CARD", idempotencyKey: key });
  const row = await db.payment.findUniqueOrThrow({ where: { idempotencyKey: key } }).catch(() => db.payment.findFirstOrThrow({ where: { loanId }, orderBy: { createdAt: "desc" } }));
  await c.ok(`/sandbox/checkout/${row.providerRef}`, { outcome: "SUCCESSFUL" });
  void p;
  return row.id;
}
export { drain, db, naira };
