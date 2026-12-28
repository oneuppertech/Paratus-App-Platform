import { createHash, createHmac } from "node:crypto";
import { test as base, expect, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import pg from "pg";
import { encrypt, hashPassword, newTotpSecret, totpAt } from "@/server/crypto";
import { E2E_ENV } from "./env";

export { expect };
Object.assign(process.env, E2E_ENV);
export const PASSWORD = "Harmattan-Wind-42";
const pool = new pg.Pool({ connectionString: E2E_ENV.DATABASE_URL, max: 2 });
export const sql = async <T = Record<string, any>>(q: string, values: unknown[] = []): Promise<T[]> => (await pool.query(q, values)).rows as T[];
let n = 0;
/** Each browser gets its own address, so rate limits apply per person as they would in real life. */
const address = () => `198.18.${process.pid % 250}.${(++n % 250) + 1}`;
export const test = base.extend({ context: async ({ browser }, use) => { const c = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address() }, baseURL: E2E_ENV.APP_URL, viewport: { width: 1280, height: 900 } }); await use(c); await c.close(); } });
export const newPage = async (b: Browser): Promise<Page> => (await b.newContext({ extraHTTPHeaders: { "x-forwarded-for": address() }, baseURL: E2E_ENV.APP_URL, viewport: { width: 1280, height: 900 } })).newPage();

export interface Who { firstName: string; middleName: string; lastName: string; dateOfBirth: string; phone: string; bvn: string; nin: string; account: string; salary: number; email: string }
const p = (i: number, firstName: string, middleName: string, lastName: string, dateOfBirth: string, salary: number, over: Partial<Who> = {}): Who => ({ firstName, middleName, lastName, dateOfBirth, salary, phone: `080000000${String(i).padStart(2, "0")}`, bvn: `0000000${String(i).padStart(4, "0")}`, nin: `0000000${String(100 + i).padStart(4, "0")}`, account: `00000000${String(i).padStart(2, "0")}`, email: `persona${i}@example.com`, ...over });
export const NIN_MISMATCH = p(2, "Ibrahim", "Musa", "Bello", "1988-09-02", 380_000), UNDECLARED = p(3, "Folake", "Abiodun", "Adeyemi", "1990-01-23", 400_000), INDEBTED = p(4, "Chinedu", "Paul", "Eze", "1985-12-05", 300_000), STRETCHED = p(5, "Halima", "Aisha", "Sani", "1994-07-19", 300_000), PAYOUT_FAILS = p(8, "Yetunde", "Mary", "Balogun", "1991-05-14", 420_000, { account: "0000000899" });
/** Someone invented for one test; numbers starting 0009 match whatever name is typed. */
export function anyone(): Who {
  const k = String((process.pid % 900) * 1000 + ++n + (Date.now() % 997) * 7).slice(-6).padStart(6, "0");
  return { firstName: "Tunde", middleName: "Kola", lastName: "Sample", dateOfBirth: "1990-06-15", phone: `081${k.padStart(8, "0")}`, bvn: `0009${k.padStart(7, "0")}`, nin: `0009${k.padStart(7, "9")}`, account: `0009${k}`, salary: 400_000, email: `tester${k}@example.com` };
}
const intl = (phone: string) => `+234${phone.slice(1)}`;
async function message(channel: string, to: string, containing: string): Promise<string> {
  let body = "";
  await expect.poll(async () => (body = (await sql<{ body: string }>("SELECT body FROM sandbox_messages WHERE channel = $1 AND destination = $2 AND body LIKE $3 ORDER BY created_at DESC LIMIT 1", [channel, to, `%${containing}%`]))[0]?.body ?? ""), { timeout: 15_000 }).not.toBe("");
  return body;
}
export const otp = async (w: Who) => (await message("SMS", intl(w.phone), "is your Paratus")).match(/\d{6}/)![0];
export const emailLink = async (w: Who) => new URL((await message("EMAIL", w.email, "token=")).match(/https?:\S+token=[\w-]+/)![0]);

// ── Through the API, to reach the part a test is about ──
export async function post(r: APIRequestContext, path: string, data: unknown = {}): Promise<any> {
  const res = await r.post(`/api/v1${path}`, { data, headers: { "x-paratus-client": "web" } });
  if (!res.ok()) throw new Error(`${path} ${res.status()} ${await res.text()}`);
  return res.json();
}
export type Debt = [lender: string, monthly: number, outstanding: number];
const day = (days: number) => new Date(Date.now() + 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
export async function register(page: Page, w: Who, debts: Debt[] = []): Promise<void> {
  const r = page.request;
  await post(r, "/onboarding/personal-information", { ...w, consentIdentity: true, acknowledgePrivacy: true });
  await post(r, "/onboarding/verify-bvn");
  await post(r, "/onboarding/verify-nin");
  await post(r, "/onboarding/send-otp");
  await post(r, "/onboarding/verify-otp", { code: await otp(w) });
  await post(r, "/onboarding/send-email-verification", { email: w.email, confirmEmail: w.email });
  await post(r, "/auth/verify-email", { token: (await emailLink(w)).searchParams.get("token") });
  await post(r, "/onboarding/complete-profile", { password: PASSWORD, confirmPassword: PASSWORD, acceptTerms: true, acceptPrivacy: true });
  await post(r, "/onboarding/address", { line1: "12 Example Close", city: "Ikeja", state: "Lagos", lga: "Ikeja", nationality: "Nigerian", gender: "FEMALE", stateOfOrigin: "Lagos" });
  await post(r, "/onboarding/employment", { status: "FULL_TIME", employerName: "Kora Foods Demo Ltd", employerState: "Lagos", type: "PERMANENT", jobTitle: "Analyst", startDate: "2021-02-01", payFrequency: "MONTHLY", salaryDay: 25, nextSalaryDate: day(15) });
  await post(r, "/onboarding/income", { salary: w.salary });
  await post(r, "/onboarding/existing-loans", { hasLoans: debts.length > 0, loans: debts.map(([lenderName, repayment, outstanding]) => ({ lenderName, loanType: "PERSONAL_LOAN", outstanding, repayment, frequency: "MONTHLY", status: "ACTIVE" })) });
  const [bank] = await sql<{ code: string }>("SELECT code FROM banks ORDER BY name LIMIT 1");
  await post(r, "/bank-accounts", { bankCode: bank.code, accountNumber: w.account, accountType: "SAVINGS", isSalary: true, isDisbursement: true, isRepayment: true, consentStatement: true });
  await post(r, "/onboarding/next-of-kin", { firstName: "Ngozi", lastName: "Sample", relationship: "SIBLING", phone: "08000000055" });
  await post(r, "/onboarding/documents");
  await post(r, "/onboarding/submit", { confirmAccurate: true, consentBureau: true });
}

// ── Through the screens ──
export async function fillDetails(page: Page, w: Who): Promise<void> {
  for (const [label, value] of [["First name", w.firstName], ["Middle name", w.middleName], ["Last name", w.lastName], ["Date of birth", w.dateOfBirth], ["Phone number", w.phone], ["Email address", w.email], ["Bank Verification", w.bvn], ["National Identification", w.nin]]) await page.getByLabel(label).first().fill(value);
  await page.getByLabel(/I agree to Paratus/).check();
  await page.getByLabel(/I have read/).check();
  await page.getByRole("button", { name: "Continue" }).click();
}
export async function toPhoneStep(page: Page, w: Who): Promise<void> {
  await page.goto("/onboarding/personal-information");
  await fillDetails(page, w);
  await page.getByRole("button", { name: "Verify my BVN" }).click();
  await page.getByRole("button", { name: "Verify my NIN" }).click();
  await page.getByRole("button", { name: "Send my code" }).click();
  await page.getByLabel("Verification code").waitFor();
}
export async function applyFor(page: Page, amount: number): Promise<string> {
  await page.goto("/dashboard/apply?product=SALARY_ADVANCE");
  await page.getByLabel("How much would you like?").fill(String(amount));
  await page.getByLabel("Repay over").selectOption("3M");
  await page.getByLabel("What is it for?").selectOption({ index: 1 });
  await page.getByLabel(/My details, income/).check();
  await page.getByRole("button", { name: "Submit application" }).click();
  await page.waitForURL(/\/dashboard\/applications\/[0-9a-f-]{36}/);
  return page.url().match(/[0-9a-f-]{36}/)![0];
}
export async function acceptOffer(page: Page): Promise<void> {
  await page.getByText("Your loan offer").waitFor();
  await page.getByLabel(/I have read these terms/).check();
  await page.getByLabel(/Pay the loan into/).check();
  await page.getByRole("button", { name: "Accept offer" }).click();
  await page.getByText(/agreement is signed|became a loan/).waitFor();
}
/** A new staff member per call, signed in through both steps. */
export async function staffPage(b: Browser, role: string): Promise<Page> {
  const email = `${role.toLowerCase()}-${createHash("sha256").update(`${process.pid}-${++n}-${Date.now()}`).digest("hex").slice(0, 8)}@staff.example`, secret = newTotpSecret();
  const [u] = await sql<{ id: string }>("INSERT INTO users (id, kind, email, full_name, password_hash, mfa_enabled, totp_secret_enc, updated_at) VALUES (gen_random_uuid(), 'STAFF', $1, $2, $3, true, $4, now()) RETURNING id", [email, `Test ${role.replaceAll("_", " ").toLowerCase()}`, await hashPassword(PASSWORD), encrypt(secret, "totp")]);
  await sql("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2", [u.id, role]);
  const page = await newPage(b);
  await page.goto("/admin/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("6-digit code").fill(totpAt(secret, Math.floor(Date.now() / 30_000)));
  await page.getByRole("button", { name: "Verify" }).click();
  await page.waitForURL((x) => !/verify|login/.test(x.href));
  return page;
}
/** One officer proposes on screen, another approves on screen. */
export async function release(b: Browser, w: Who): Promise<void> {
  const [maker, checker] = await Promise.all([staffPage(b, "DISBURSEMENT_OFFICER"), staffPage(b, "OPERATIONS_MANAGER")]);
  const [d] = await sql<{ reference: string }>("SELECT l.reference FROM loans l JOIN customers c ON c.id = l.customer_id WHERE c.phone = $1", [intl(w.phone)]);
  await maker.goto("/admin/disbursements");
  await maker.getByRole("row", { name: d.reference }).getByRole("button", { name: /Propose/ }).click();
  await maker.getByLabel("What have you checked?").fill("Name, bank and amount match the agreement");
  await maker.getByRole("button", { name: "Send for approval" }).click();
  await maker.getByRole("row", { name: d.reference }).getByText("Waiting for approval").waitFor();
  await checker.goto("/admin/approvals");
  await checker.getByRole("listitem").filter({ hasText: d.reference }).getByRole("button", { name: "Approve" }).click();
  await checker.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect.poll(async () => (await sql<{ status: string }>("SELECT d.status::text FROM disbursements d JOIN loans l ON l.id = d.loan_id WHERE l.reference = $1 ORDER BY attempt DESC LIMIT 1", [d.reference]))[0].status, { timeout: 25_000 }).toMatch(/SUCCESSFUL|FAILED/);
}
/** An onboarded customer with a paid-out loan, whose page is signed in. */
export async function borrower(page: Page, b: Browser, amount = 90_000): Promise<{ w: Who; loanId: string }> {
  const w = anyone();
  await register(page, w);
  await applyFor(page, amount);
  await acceptOffer(page);
  await release(b, w);
  const [l] = await sql<{ id: string }>("SELECT l.id FROM loans l JOIN customers c ON c.id = l.customer_id WHERE c.phone = $1", [intl(w.phone)]);
  return { w, loanId: l.id };
}
export const owed = async (loanId: string) => Number((await sql<{ t: string }>("SELECT outstanding_principal_kobo + outstanding_interest_kobo + outstanding_fees_kobo AS t FROM loans WHERE id = $1", [loanId]))[0].t);
export const sign = (body: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", E2E_ENV.WEBHOOK_SECRET).update(`${t}.${body}`).digest("hex")}`;
