import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { productConfigSchema, type ProductConfig } from "../src/domain/config";
import { addDays, daysBetween, lagosToday, toDbDate, type IsoDate } from "../src/domain/dates";
import { naira } from "../src/domain/money";
import { ROLES } from "../src/domain/permissions";
import { buildSchedule, effectiveAnnualRateBps, priceLoan } from "../src/domain/pricing";
import { allocatePayment, paidField } from "../src/domain/servicing";
import type { ApplicationStatus } from "../src/generated/prisma/enums";
import { newRef } from "../src/lib/ref";
import { audit, SYSTEM } from "../src/server/audit";
import { blindIndex, encrypt, hashPassword, newTotpSecret } from "../src/server/crypto";
import { db, json, withTx } from "../src/server/db";
import { env } from "../src/server/env";
import { evaluateApplication } from "../src/server/services/applications";
import { openCase } from "../src/server/services/compliance";
import { importStatement } from "../src/server/services/onboarding";
import { mockStatement } from "../src/server/integrations/mock";
import { ensureVirtualAccount, refreshLoan, toState } from "../src/server/services/loans";
import { raiseAlert } from "../src/server/services/risk";
import { getHolidays, getPolicy, getSetting } from "../src/server/settings";
import { AGREEMENT_TEMPLATE_VERSION, agreementPdf } from "../src/server/services/agreement";
import { storeGenerated } from "../src/server/services/documents";
import { putFile } from "../src/server/storage";
import { seedReference } from "./reference";

/** Everyone here is invented. Identity numbers use the reserved 0009 sandbox prefix. */
const FIRST = ["Amina", "Tobi", "Ngozi", "Sadiq", "Kemi", "Uche", "Zainab", "Femi", "Ifeoma", "Musa", "Bisi", "Chika", "Hauwa", "Dayo", "Nneka", "Bashir", "Sade", "Obinna", "Rukayat", "Kunle", "Amaka", "Yusuf", "Titi", "Ikenna", "Maryam"];
const MIDDLE = ["Joy", "Ade", "Blessing", "Umar", "Peace", "Kalu", "Faith", "Ola", "Hope", "Sani"];
const LAST = ["Adebayo", "Okafor", "Mohammed", "Balogun", "Eze", "Lawal", "Nwachukwu", "Abubakar", "Ogunleye", "Obi", "Danjuma", "Afolabi", "Umeh", "Garba", "Oyelaran", "Igwe", "Shehu", "Akande", "Nnamdi", "Bello", "Ojo", "Usman", "Chukwu", "Fashola", "Idris"];
const EMPLOYERS: [string, string, string, boolean][] = [
  ["Kora Foods Demo Ltd", "Lagos", "Manufacturing", true], ["Lagoon Logistics Demo Ltd", "Lagos", "Transport", true], ["Harmattan Media Demo Ltd", "FCT", "Media", false], ["Savanna Health Demo Ltd", "Kano", "Healthcare", true], ["Niger Delta Marine Demo Ltd", "Rivers", "Energy", false],
  ["Zuma Rock Schools Demo", "FCT", "Education", true], ["Coal City Software Demo Ltd", "Enugu", "Technology", false], ["Ogun Textiles Demo Ltd", "Ogun", "Manufacturing", false], ["Middle Belt Farms Demo Ltd", "Plateau", "Agriculture", false], ["Ancient City Retail Demo Ltd", "Oyo", "Retail", false],
];
const PLACES: [string, string, string][] = [["Lagos", "Ikeja", "Ikeja"], ["Lagos", "Surulere", "Surulere"], ["FCT", "Bwari", "Bwari"], ["Rivers", "Port Harcourt", "Port Harcourt"], ["Kano", "Kano", "Nassarawa"], ["Oyo", "Ibadan", "Ibadan North"], ["Enugu", "Enugu", "Enugu North"], ["Ogun", "Abeokuta", "Abeokuta South"]];

const today = lagosToday();
const ago = (days: number): IsoDate => addDays(today, -days);
/** Mid-morning in Lagos on a given day, never in the future. */
const at = (d: IsoDate, minutes = 0) => new Date(Math.min(Date.parse(`${d}T09:00:00Z`) + minutes * 60_000, Date.now() - 60_000));

let holidays: Set<string>;
let company: Awaited<ReturnType<typeof getSetting<"company">>>;
let policy: Awaited<ReturnType<typeof getPolicy>>["config"];
const products = new Map<string, { id: string; versionId: string; config: ProductConfig }>();

interface Person { id: string; accountId: string; salaryDay: number }
async function person(i: number, joined: IsoDate, o: { debt?: number; statement?: boolean; passwordHash: string }): Promise<Person> {
  const firstName = FIRST[i % 25];
  const lastName = LAST[(i * 7 + Math.floor(i / 25)) % 25];
  const middleName = MIDDLE[i % 10];
  const bvn = `0009${String(1_000 + i).padStart(7, "0")}`;
  const nin = `0009${String(5_000 + i).padStart(7, "0")}`;
  const account = `0009${String(100_000 + i)}`;
  const phone = `+2348000001${String(i).padStart(3, "0")}`;
  const email = i === 0 ? "demo.customer@paratus.example" : `${firstName}.${lastName}.${i}@customers.example`.toLowerCase();
  const [state, city, lga] = PLACES[i % PLACES.length];
  const [employerName, employerState] = EMPLOYERS[i % EMPLOYERS.length];
  const salary = naira(180_000 + ((i * 37) % 14) * 35_000);
  const salaryDay = 24 + (i % 5);
  const c = await withTx(async (tx) => {
    const user = await tx.user.create({ data: { kind: "CUSTOMER", email, fullName: `${firstName} ${lastName}`, passwordHash: o.passwordHash, createdAt: at(joined, 30) } });
    const c = await tx.customer.create({
      data: {
        reference: newRef("PTC"), userId: user.id, firstName, middleName, lastName, dateOfBirth: toDbDate(`${1975 + (i % 24)}-${String((i % 12) + 1).padStart(2, "0")}-${String((i % 27) + 1).padStart(2, "0")}`), phone, email,
        bvnEnc: encrypt(bvn, "bvn"), bvnHash: blindIndex(bvn, "bvn"), bvnLast4: bvn.slice(-4), verifiedBvnHash: blindIndex(bvn, "bvn"), ninEnc: encrypt(nin, "nin"), ninHash: blindIndex(nin, "nin"), ninLast4: nin.slice(-4), verifiedNinHash: blindIndex(nin, "nin"),
        registeredPhoneEnc: encrypt(phone, "phone"), registeredPhoneLast4: phone.slice(-4), phoneVerificationStatus: "VERIFIED", phoneVerifiedAt: at(joined, 10), emailVerifiedAt: at(joined, 20), onboardingStage: "COMPLETED", onboardingCompletedAt: at(joined, 60), kycStatus: "VERIFIED",
        gender: i % 2 ? "Male" : "Female", nationality: "Nigerian", stateOfOrigin: state, isDemo: true, createdAt: at(joined),
        addresses: { create: { line1: `${i + 1} Example Close`, city, lga, state, verificationStatus: "VERIFIED" } },
        employments: { create: { employerName, employerState, employer: { connect: { name: employerName } }, status: i % 6 === 0 ? "GOVERNMENT" : "FULL_TIME", type: "PERMANENT", jobTitle: ["Accountant", "Nurse", "Teacher", "Engineer", "Sales Officer"][i % 5], startDate: toDbDate(addDays(joined, -500 - i * 9)), payFrequency: "MONTHLY", salaryDay, nextSalaryDate: toDbDate(addDays(today, 12)) } },
        incomes: { create: { kind: "SALARY", declaredKobo: salary } },
        ...(o.debt ? { obligations: { create: { lenderName: "First Demo Bank", loanType: "PERSONAL_LOAN", outstandingKobo: Math.round(salary * o.debt * 6), repaymentKobo: Math.round(salary * o.debt), status: "ACTIVE" } } } : {}),
        nextOfKin: { create: { firstName: FIRST[(i + 9) % 25], lastName, relationship: "SIBLING", phone: `+2348000002${String(i).padStart(3, "0")}` } },
        verifications: { create: (["BVN", "NIN"] as const).map((kind, n) => ({ kind, provider: "mock-identity", providerRef: newRef("IDV"), outcome: "MATCH" as const, matchScore: 100, createdAt: at(joined, 3 + n) })) },
        screenings: { create: ["SANCTIONS", "PEP"].map((kind) => ({ kind, provider: "mock-screening", providerRef: newRef("SCR"), result: "CLEAR", createdAt: at(joined, 8) })) },
        consents: { create: ["IDENTITY_VERIFICATION", "PRIVACY_NOTICE", "TERMS", "CREDIT_BUREAU", "BANK_STATEMENT"].map((type) => ({ type, version: "1.0", granted: true, createdAt: at(joined, 2) })) },
        bankAccounts: { create: { bankCode: ["044", "058", "057", "033"][i % 4], accountNumberEnc: encrypt(account, "account"), accountHash: blindIndex(`${["044", "058", "057", "033"][i % 4]}:${account}`, "account"), last4: account.slice(-4), accountName: `${lastName} ${firstName}`.toUpperCase(), accountType: "SAVINGS", isSalary: true, isDisbursement: true, isRepayment: true, status: "VERIFIED", provider: "bank" } },
      },
      include: { bankAccounts: true },
    });
    if (o.statement !== false) await importStatement(tx, c.id, "OPEN_BANKING", mockStatement(today, 6, { salary, salaryDay, employer: employerName, debts: o.debt ? [{ lender: "First Demo Bank", monthly: Math.round(salary * o.debt) }] : [] }));
    return c;
  });
  return { id: c.id, accountId: c.bankAccounts[0].id, salaryDay };
}

async function application(p: Person, day: IsoDate, code: string, amount: number, term: string, purpose = "PERSONAL") {
  const product = products.get(code)!;
  const a = await db.loanApplication.create({ data: { reference: newRef("PTA"), customerId: p.id, productId: product.id, productVersionId: product.versionId, requestedKobo: naira(amount), termKey: term, purpose, disbursementAccountId: p.accountId, declarationAt: at(day), createdAt: at(day) } });
  return { ...a, day, product };
}
type App = Awaited<ReturnType<typeof application>>;
async function move(a: App, steps: [ApplicationStatus, number, string?][], who = "System", data: Record<string, unknown> = {}) {
  let from = a.status;
  for (const [to, minutes, reason] of steps) {
    await db.applicationStatusHistory.create({ data: { applicationId: a.id, fromStatus: from, toStatus: to, actorLabel: who, reason, createdAt: at(a.day, minutes) } });
    from = to;
  }
  a.status = from;
  await db.loanApplication.update({ where: { id: a.id }, data: { status: from, ...data } });
}
/** Runs the real decision engine, then files its answer at the historical date. */
async function assess(a: App) {
  await db.applicationStatusHistory.create({ data: { applicationId: a.id, toStatus: "DRAFT", actorLabel: "Customer", createdAt: at(a.day) } });
  await move(a, [["SUBMITTED", 5], ["CREDIT_ASSESSMENT", 6]], "System", { submittedAt: at(a.day, 5) });
  const { decision, row } = await evaluateApplication(a.id);
  const saved = await db.creditAssessment.create({ data: { ...row, createdAt: at(a.day, 7) } });
  await db.creditDecision.create({ data: { applicationId: a.id, assessmentId: saved.id, automated: true, outcome: decision.outcome, reasonCode: decision.reasonCodes[0], amountKobo: decision.recommended, decidedByName: "Decision engine", createdAt: at(a.day, 7) } });
  const next = decision.outcome === "APPROVE" ? "APPROVED" : decision.outcome === "DECLINE" ? "DECLINED" : "MANUAL_REVIEW";
  await move(a, [[next, 8, decision.reasonCodes.join(", ")]]);
  return decision;
}
function priceFor(a: App, principal: number, salaryDay: number) {
  const { config } = a.product;
  const priced = priceLoan(config, principal, a.termKey);
  let first = `${a.day.slice(0, 8)}${salaryDay}`;
  while (daysBetween(a.day, first) < 7) first = addDays(first, 30).slice(0, 8) + salaryDay;
  return { priced, schedule: buildSchedule(config, priced, a.termKey, { startDate: a.day, firstDueDate: first, convention: policy.dueDateConvention, holidays }) };
}
async function offer(a: App, principal: number, salaryDay: number, accepted: boolean) {
  const { priced, schedule } = priceFor(a, principal, salaryDay);
  await move(a, [["OFFER_ISSUED", 9]]);
  await db.loanOffer.create({ data: { applicationId: a.id, version: 1, status: accepted ? "ACCEPTED" : "ISSUED", principalKobo: principal, interestKobo: priced.interest, feesKobo: priced.feesDeducted + priced.feesWithRepayment, totalRepayableKobo: priced.totalRepayable, netDisbursementKobo: priced.netDisbursement, termKey: a.termKey, aprBps: effectiveAnnualRateBps(priced.netDisbursement, a.day, schedule), fees: json(priced.fees), schedule: json(schedule), expiresAt: new Date(at(a.day, 9).getTime() + 72 * 3_600_000), respondedAt: accepted ? at(a.day, 30) : null, createdAt: at(a.day, 9) } });
  return { priced, schedule };
}
/** Books a loan at its historical date and replays its repayments. `skipLast` leaves that many recent instalments unpaid. */
async function loan(p: Person, a: App, principal: number, o: { paidThrough: IsoDate; writtenOff?: boolean; disbursement?: "PENDING" | "FAILED" }) {
  const { priced, schedule } = await offer(a, principal, p.salaryDay, true);
  const signed = await db.loanOffer.findFirstOrThrow({ where: { applicationId: a.id }, include: { application: true } });
  const customer = await db.customer.findUniqueOrThrow({ where: { id: p.id } });
  const account = await db.bankAccount.findUniqueOrThrow({ where: { id: p.accountId } });
  const reference = newRef("PAG");
  const bytes = await agreementPdf({ reference, customer, application: signed.application, offer: signed, company, accountLast4: account.last4, accepted: { at: at(a.day, 30), ip: "192.0.2.10" } });
  const doc = await withTx(async (tx) => storeGenerated(tx, p.id, `Loan agreement ${reference}.pdf`, bytes, await putFile(bytes)));
  await db.loanAgreement.create({ data: { reference, offerId: signed.id, templateVersion: AGREEMENT_TEMPLATE_VERSION, documentId: doc.id, sha256: doc.sha256, acceptedAt: at(a.day, 30) } });
  await move(a, [["OFFER_ACCEPTED", 30], ["DISBURSEMENT_PENDING", 31]]);
  const l = await db.loan.create({ data: { reference: newRef("PLN"), applicationId: a.id, customerId: p.id, productVersionId: a.product.versionId, principalKobo: principal, createdAt: at(a.day, 30) } });
  await db.disbursement.create({ data: { loanId: l.id, attempt: 1, idempotencyKey: `${l.reference}-1`, amountKobo: priced.netDisbursement, bankAccountId: p.accountId, createdAt: at(a.day, 31), ...(o.disbursement ? { status: o.disbursement, ...(o.disbursement === "FAILED" ? { failureReason: "Beneficiary bank rejected the transfer", provider: "disbursement", completedAt: at(a.day, 60) } : {}) } : { status: "SUCCESSFUL", provider: "disbursement", providerRef: newRef("TRF"), submittedAt: at(a.day, 40), completedAt: at(a.day, 41) }) } });
  if (o.disbursement) {
    if (o.disbursement === "FAILED") await move(a, [["DISBURSEMENT_FAILED", 60, "Beneficiary bank rejected the transfer"]]);
    return l;
  }
  await move(a, [["DISBURSED", 41]]);
  await db.instalment.createMany({ data: schedule.map((s) => ({ loanId: l.id, number: s.number, periodStart: toDbDate(s.periodStart), dueDate: toDbDate(s.dueDate), principalKobo: s.principal, interestKobo: s.interest, feesKobo: s.fees })) });
  await db.loanTransaction.createMany({ data: [{ loanId: l.id, type: "DISBURSEMENT", amountKobo: principal, description: "Loan paid out", createdAt: at(a.day, 41) }, { loanId: l.id, type: "INTEREST", amountKobo: priced.interest, description: "Agreed interest for the full term", createdAt: at(a.day, 42) }, ...(priced.feesWithRepayment ? [{ loanId: l.id, type: "FEE", amountKobo: priced.feesWithRepayment, description: "Agreed fees included in repayments", createdAt: at(a.day, 43) }] : [])] });
  await db.loan.update({ where: { id: l.id }, data: { status: "ACTIVE", startDate: toDbDate(a.day), maturityDate: toDbDate(schedule.at(-1)!.dueDate), disbursedAt: at(a.day, 41) } });
  let last: IsoDate = a.day;
  for (const s of schedule.filter((x) => x.dueDate <= o.paidThrough && x.dueDate < today)) {
    last = s.dueDate;
    const rows = (await db.instalment.findMany({ where: { loanId: l.id }, orderBy: { number: "asc" } })).map(toState);
    const { allocations } = allocatePayment(s.total, rows, policy.allocationOrder);
    const pay = await db.payment.create({ data: { reference: newRef("PPY"), loanId: l.id, customerId: p.id, amountKobo: s.total, method: "CARD", status: "SUCCESSFUL", provider: "seed", providerRef: newRef("PAY"), idempotencyKey: `seed:${l.id}:${s.number}`, confirmedAt: at(s.dueDate), createdAt: at(s.dueDate, -2), allocations: { create: allocations.map((x) => ({ instalmentId: x.instalmentId, component: x.component, amountKobo: x.amount })) } } });
    for (const x of allocations) await db.instalment.update({ where: { id: x.instalmentId }, data: { [paidField(x.component)]: { increment: x.amount } } });
    await db.instalment.updateMany({ where: { loanId: l.id, number: s.number }, data: { status: "PAID", paidAt: at(s.dueDate) } });
    await db.loanTransaction.create({ data: { loanId: l.id, type: "REPAYMENT", amountKobo: -s.total, description: `Payment ${pay.reference}`, paymentId: pay.id, createdAt: at(s.dueDate) } });
  }
  const done = await withTx((tx) => refreshLoan(tx, l.id));
  if (done.status === "SETTLED") {
    await db.loan.update({ where: { id: l.id }, data: { settledAt: at(last), ...(daysBetween(last, today) > 2 ? { status: "CLOSED", closedAt: at(addDays(last, 2)) } : {}) } });
    if (daysBetween(last, today) > 2) { a.day = addDays(last, 2); await move(a, [["CLOSED", 0]]); }
  } else if (o.writtenOff) await db.loan.update({ where: { id: l.id }, data: { status: "WRITTEN_OFF" } });
  else if (done.status === "OVERDUE") await db.collectionCase.create({ data: { loanId: l.id, assignedToName: "Demo Collections Officer", nextAction: "Call to discuss a payment arrangement", nextActionAt: toDbDate(addDays(today, 1)), events: { create: { type: "REMINDER", body: "Automated overdue reminder sent", authorName: "System" } } } });
  await ensureVirtualAccount(p.id);
  return done;
}

async function main() {
  if (env.APP_ENV === "production") throw new Error("Demo data must never be loaded into production. Use `npm run db:reference`.");
  await withTx(seedReference);
  if (await db.customer.count({ where: { isDemo: true } })) return console.log("Demo data already present. Run `npm run db:reset` to start again.");
  holidays = await getHolidays();
  policy = (await getPolicy()).config;
  company = await getSetting("company");
  for (const p of await db.loanProduct.findMany({ include: { versions: { where: { status: "ACTIVE" } } } })) products.set(p.code, { id: p.id, versionId: p.versions[0].id, config: productConfigSchema.parse(p.versions[0].config) });
  await db.employer.createMany({ data: EMPLOYERS.map(([name, state, sector, approved]) => ({ name, state, sector, approved })), skipDuplicates: true });

  // Generated for each installation, so no password is ever published with the source.
  const password = process.env.DEMO_PASSWORD ?? `Demo-${randomBytes(9).toString("base64url")}-7a`;
  const passwordHash = await hashPassword(password);
  const authority: Record<string, number> = { UNDERWRITER: 500_000, CREDIT_RISK_MANAGER: 2_000_000, MANAGING_DIRECTOR: 5_000_000 };
  for (const role of await db.role.findMany()) {
    await db.user.create({ data: { kind: "STAFF", email: `${role.key.toLowerCase().replaceAll("_", "-")}@paratus.example`, fullName: `Demo ${ROLES[role.key].name}`, passwordHash, mfaEnabled: true, totpSecretEnc: encrypt(newTotpSecret(), "totp"), roles: { create: { roleId: role.id } } } });
    if (authority[role.key]) await db.approvalAuthority.update({ where: { roleId: role.id }, data: { maxAmountKobo: naira(authority[role.key]) } });
  }

  let n = 0;
  const good = async (i: number) => {
    const first = 325 - i * 4;
    const p = await person(n++, ago(first + 1), { passwordHash });
    // Two repaid loans, then a current one, spaced so that they never overlap.
    for (const [k, start, code, amount, term] of [[0, first, "SALARY_ADVANCE", 60_000, "2M"], [1, first - 115, i % 2 ? "PAYDAY_LOAN" : "SALARY_ADVANCE", 40_000, i % 2 ? "30D" : "2M"], [2, i === 0 ? 40 : Math.max(9, first - 240), i % 3 === 0 ? "RETURNING_LOAN" : i % 3 === 1 ? "PERSONAL_LOAN" : "SALARY_ADVANCE", 90_000 + i * 5_000, "3M"]] as [number, number, string, number, string][]) {
      const a = await application(p, ago(start), code, amount, term, ["PERSONAL", "EDUCATION", "MEDICAL", "HOUSEHOLD"][(i + k) % 4]);
      const d = await assess(a);
      if (d.outcome === "APPROVE") await loan(p, a, d.recommended, { paidThrough: today });
    }
  };
  for (let i = 0; i < 20; i++) await good(i);
  for (let i = 0; i < 8; i++) {
    const start = [70, 80, 95, 110, 130, 160, 45, 290][i];
    const p = await person(n++, ago(start + 1), { passwordHash });
    const a = await application(p, ago(start), "SALARY_ADVANCE", 80_000, "3M");
    const d = await assess(a);
    if (d.outcome === "APPROVE") await loan(p, a, d.recommended, { paidThrough: ago([32, 45, 62, 85, 110, 150, 40, 285][i]), writtenOff: i === 7 });
  }
  const indebted: Person[] = [];
  for (let i = 0; i < 8; i++) {
    const p = await person(n++, ago(260 - i * 30), { passwordHash, debt: 0.24 + i * 0.02 });
    indebted.push(p);
    for (const offset of [2, 28]) await assess(await application(p, ago(260 - i * 30 - offset), offset === 2 ? "SALARY_ADVANCE" : "PAYDAY_LOAN", 100_000, offset === 2 ? "3M" : "30D"));
  }
  for (let i = 0; i < 6; i++) await assess(await application(await person(n++, ago(8 - i), { passwordHash, statement: false }), ago(7 - i), "SALARY_ADVANCE", 70_000 + i * 10_000, "3M"));
  for (const kind of ["offer", "release", "failed", "info"]) {
    const p = await person(n++, ago(3), { passwordHash });
    const a = await application(p, ago(1), "SALARY_ADVANCE", 90_000, "3M");
    if (kind === "info") {
      await db.statementImport.updateMany({ where: { customerId: p.id }, data: { status: "SUPERSEDED" } });
      await assess(a);
      await move(a, [["INFORMATION_REQUIRED", 20, "Information requested"]], "Demo Underwriter", { informationRequest: "Please upload your last three payslips." });
      continue;
    }
    const d = await assess(a);
    if (d.outcome !== "APPROVE") throw new Error(`Expected approval for ${kind}, got ${d.outcome}: ${d.reasonCodes}`);
    if (kind === "offer") await offer(a, d.recommended, p.salaryDay, false);
    else await loan(p, a, d.recommended, { paidThrough: today, disbursement: kind === "failed" ? "FAILED" : "PENDING" });
  }
  for (const [i, p] of indebted.slice(0, 6).entries()) {
    const a = await application(p, ago(20 - i * 3), "PAYDAY_LOAN", 20_000, "14D");
    await db.applicationStatusHistory.create({ data: { applicationId: a.id, toStatus: "DRAFT", actorLabel: "Customer", createdAt: at(a.day) } });
    if (i % 2) await move(a, [["CANCELLED", 15]], "Customer");
  }
  // Interrupted, failed and restricted onboarding.
  for (const [i, x] of ([["EMAIL_VERIFICATION", "VERIFIED", "ACTIVE"], ["NIN_VERIFICATION", "FAILED", "ACTIVE"], ["BVN_VERIFICATION", "PENDING", "ACTIVE"], ["EMPLOYMENT", "RESTRICTED", "RESTRICTED"]] as const).entries()) {
    const id = `0009${String(9_000 + i).padStart(7, "0")}`;
    const c = await db.customer.create({ data: { reference: newRef("PTC"), firstName: FIRST[i + 5], middleName: MIDDLE[i], lastName: LAST[i + 12], dateOfBirth: toDbDate(`199${i}-03-14`), phone: `+2348000003${String(i).padStart(3, "0")}`, bvnEnc: encrypt(id, "bvn"), bvnHash: blindIndex(id, "bvn"), bvnLast4: id.slice(-4), ninEnc: encrypt(id, "nin"), ninHash: blindIndex(id, "nin"), ninLast4: id.slice(-4), onboardingStage: x[0], kycStatus: x[1], accountStatus: x[2], isDemo: true, createdAt: at(ago(4 + i * 5)), verifications: { create: { kind: i === 1 ? "NIN" : "BVN", provider: "mock-identity", outcome: i === 1 ? "MISMATCH" : i === 2 ? "PROVIDER_TIMEOUT" : "MATCH", createdAt: at(ago(4 + i * 5), 2) } } } });
    if (i === 1) await withTx(async (tx) => { await raiseAlert(tx, c.id, "repeatedMismatch", { kind: "NIN" }); await openCase(tx, c.id, "IDENTITY", "NIN record does not match the verified BVN identity."); });
    if (i === 3) await withTx(async (tx) => { await tx.screening.create({ data: { customerId: c.id, kind: "SANCTIONS", provider: "mock-screening", result: "POSSIBLE_MATCH" } }); await openCase(tx, c.id, "SANCTIONS", "Possible name match on a sanctions list. Review before any further step.", "HIGH"); });
  }

  // Alerts, cases, complaints and tickets.
  const some = await db.customer.findMany({ where: { isDemo: true, onboardingStage: "COMPLETED" }, take: 14, orderBy: { createdAt: "asc" }, include: { loans: { take: 1 } } });
  await withTx(async (tx) => {
    await raiseAlert(tx, some[8].id, "sharedDevice", { customersOnDevice: 3 });
    await raiseAlert(tx, some[9].id, "applicationVelocity", { applications: 4 });
    await raiseAlert(tx, some[10].id, "sharedBankAccount");
    await openCase(tx, some[11].id, "EDD", "Income is higher than expected for the stated role. Confirm source of funds.");
  });
  for (const [i, [category, description, status]] of ([["BALANCE", "My balance did not change after I made a payment last week.", "RECEIVED"], ["TECHNICAL", "The app closed while I was uploading my payslip.", "INVESTIGATING"], ["COLLECTIONS", "I received two reminders on the same day and would like only one.", "RESOLVED"], ["DISBURSEMENT", "The money reached my account a day later than promised.", "RESOLVED"], ["PRIVACY", "Please confirm who has seen my bank statement.", "RECEIVED"]] as const).entries()) {
    const day = ago([2, 5, 30, 45, 17][i]);
    await db.complaint.create({ data: { reference: newRef("CMX"), customerId: some[i].id, category, description, status, priority: category === "PRIVACY" ? "HIGH" : "NORMAL", dueAt: at(addDays(day, 14)), createdAt: at(day), ...(status === "RESOLVED" ? { resolution: "We investigated, corrected the issue and apologised.", closedAt: at(addDays(day, 5)) } : {}), events: { create: { type: "RECEIVED", body: description, authorName: `${some[i].firstName} ${some[i].lastName}`, createdAt: at(day) } } } });
  }
  await db.supportTicket.create({ data: { reference: newRef("TKT"), customerId: some[0].id, name: `${some[0].firstName} ${some[0].lastName}`, contact: some[0].email!, subject: "Changing my repayment day", body: "My salary date is moving to the 28th. Can my repayment day move too?" } });
  await withTx((tx) => audit(tx, SYSTEM, "demo.seeded", "environment", null, { customers: 50, applications: 100 }));

  const lines = [`# Demo accounts for this installation`, "", `Password for every account: \`${password}\``, "", `Customer sign in (/login): demo.customer@paratus.example`, "", "Staff sign in (/admin). Six-digit codes are shown at /sandbox:", "", ...Object.keys(ROLES).map((k) => `- ${k.toLowerCase().replaceAll("_", "-")}@paratus.example (${ROLES[k].name})`), ""];
  writeFileSync(".demo-credentials.md", lines.join("\n"), { mode: 0o600 });
  const [apps, loans] = await Promise.all([db.loanApplication.groupBy({ by: ["status"], _count: true }), db.loan.groupBy({ by: ["status"], _count: true })]);
  console.log("Customers:", await db.customer.count(), "\nApplications:", apps.map((x) => `${x.status} ${x._count}`).join(", "), "\nLoans:", loans.map((x) => `${x.status} ${x._count}`).join(", "));
  console.log("Demo sign-in details are in .demo-credentials.md");
}
void main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
