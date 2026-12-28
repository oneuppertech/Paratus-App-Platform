import { DEFAULT_POLICY, type ProductConfig } from "../src/domain/config";
import { toDbDate } from "../src/domain/dates";
import { naira } from "../src/domain/money";
import { ROLES } from "../src/domain/permissions";
import { json, type Tx } from "../src/server/db";
import { TEMPLATES } from "../src/server/services/templates";

/** Reference data every environment needs. Safe to run repeatedly; never overwrites what staff have edited. */
const BANKS: [string, string][] = [
  ["044", "Access Bank"], ["023", "Citibank Nigeria"], ["050", "Ecobank Nigeria"], ["070", "Fidelity Bank"], ["011", "First Bank of Nigeria"], ["214", "First City Monument Bank"], ["058", "Guaranty Trust Bank"],
  ["301", "Jaiz Bank"], ["082", "Keystone Bank"], ["076", "Polaris Bank"], ["101", "Providus Bank"], ["221", "Stanbic IBTC Bank"], ["232", "Sterling Bank"], ["032", "Union Bank of Nigeria"], ["033", "United Bank for Africa"], ["215", "Unity Bank"], ["035", "Wema Bank"], ["057", "Zenith Bank"],
];
/** Fixed and Easter dates only. Islamic holidays are announced each year and are added at /admin/settings. */
const HOLIDAYS: [string, string][] = [
  ...[2026, 2027, 2028].flatMap((y): [string, string][] => [[`${y}-01-01`, "New Year's Day"], [`${y}-05-01`, "Workers' Day"], [`${y}-06-12`, "Democracy Day"], [`${y}-10-01`, "Independence Day"], [`${y}-12-25`, "Christmas Day"], [`${y}-12-26`, "Boxing Day"]]),
  ["2026-04-03", "Good Friday"], ["2026-04-06", "Easter Monday"], ["2027-03-26", "Good Friday"], ["2027-03-29", "Easter Monday"], ["2028-04-14", "Good Friday"], ["2028-04-17", "Easter Monday"],
];
const CONSENTS: [string, string, string][] = [
  ["IDENTITY_VERIFICATION", "Identity verification", "I consent to Paratus checking my BVN and NIN with authorised identity verification services, and comparing the results with the details I have given."],
  ["PRIVACY_NOTICE", "Privacy notice", "I have read the Paratus privacy notice."],
  ["TERMS", "Terms and conditions", "I accept the Paratus terms and conditions."],
  ["CREDIT_BUREAU", "Credit bureau check", "I consent to Paratus obtaining my credit report from licensed credit bureaus and reporting how I manage my loans."],
  ["BANK_STATEMENT", "Bank statement access", "I consent to Paratus reading up to six months of my bank transactions to confirm my income and existing repayments. This is read-only access and I can withdraw it at any time."],
  ["MARKETING", "Marketing messages", "I agree to receive offers from Paratus."],
];

const base: ProductConfig = {
  minAmountKobo: naira(10_000), maxAmountKobo: naira(500_000), stepKobo: naira(1_000), terms: ["1M", "2M", "3M"], repayment: "MONTHLY", interestModel: "FLAT", ratePercent: 4,
  fees: [{ code: "PROCESSING", label: "Processing fee", type: "PERCENT", value: 100, capKobo: naira(5_000), timing: "DEDUCTED" }],
  maxDtiBps: 2500, minSalaryKobo: naira(50_000), minAge: 21, maxAge: 60, minEmploymentMonths: 3, allowedEmployment: ["FULL_TIME", "CONTRACT", "GOVERNMENT", "PRIVATE_SECTOR"],
  includeOtherIncome: false, otherIncomeWeightBps: 0, requireBureau: true, minBureauScore: 550, requireStatement: true, requireGuarantor: false, manualApproval: false, returningCustomersOnly: false, approvedEmployersOnly: false,
  offerValidityHours: 72, graceDays: 1, earlySettlement: "PRO_RATA",
};
/** Pricing here is illustrative. Paratus must approve real rates, limits and eligibility before launch. */
const PRODUCTS: { code: string; name: string; description: string; active: boolean; config: ProductConfig }[] = [
  { code: "SALARY_ADVANCE", name: "Salary Advance", description: "Draw on your next salaries and repay in up to three monthly instalments on payday.", active: true, config: base },
  { code: "PAYDAY_LOAN", name: "Payday Loan", description: "A small amount to reach payday, repaid in one payment.", active: true, config: { ...base, minAmountKobo: naira(5_000), maxAmountKobo: naira(200_000), terms: ["7D", "14D", "30D"], repayment: "BULLET", ratePercent: 6 } },
  { code: "PERSONAL_LOAN", name: "Short-Term Personal Loan", description: "A larger amount over 3 to 12 months. Interest falls as you repay.", active: true, config: { ...base, minAmountKobo: naira(50_000), maxAmountKobo: naira(2_000_000), stepKobo: naira(5_000), terms: ["3M", "6M", "9M", "12M"], interestModel: "REDUCING", ratePercent: 3.5, minSalaryKobo: naira(100_000), minEmploymentMonths: 6, minBureauScore: 600, includeOtherIncome: true, otherIncomeWeightBps: 5000 } },
  { code: "EMERGENCY_LOAN", name: "Emergency Salary Loan", description: "For urgent needs, with interest charged by the day.", active: true, config: { ...base, minAmountKobo: naira(5_000), maxAmountKobo: naira(100_000), terms: ["14D", "30D", "60D"], repayment: "BULLET", interestModel: "DAILY", ratePercent: 0.15, fees: [{ code: "SERVICE", label: "Service fee", type: "FIXED", value: naira(500), capKobo: null, timing: "WITH_REPAYMENT" }] } },
  { code: "RETURNING_LOAN", name: "Returning Customer Loan", description: "A lower rate for customers who have repaid a Paratus loan.", active: true, config: { ...base, minAmountKobo: naira(20_000), maxAmountKobo: naira(1_000_000), stepKobo: naira(5_000), terms: ["3M", "6M"], interestModel: "REDUCING", ratePercent: 3, returningCustomersOnly: true } },
  { code: "EMPLOYEE_LOAN", name: "Employee Loan", description: "For staff of employers that have an agreement with Paratus.", active: false, config: { ...base, terms: ["3M", "6M", "12M"], maxAmountKobo: naira(1_500_000), interestModel: "REDUCING", ratePercent: 2.5, approvedEmployersOnly: true } },
];

export async function seedReference(tx: Tx): Promise<void> {
  for (const [key, r] of Object.entries(ROLES)) {
    if (await tx.role.findUnique({ where: { key } })) continue;
    const role = await tx.role.create({ data: { key, name: r.name, permissions: { create: r.permissions.map((permission) => ({ permission })) } } });
    // Lending authority stays unset, and therefore unusable, until management confirms the delegation matrix.
    if (r.permissions.includes("credit.decide")) await tx.approvalAuthority.create({ data: { roleId: role.id, maxAmountKobo: null } });
  }
  await tx.bank.createMany({ data: BANKS.map(([code, name]) => ({ code, name })), skipDuplicates: true });
  await tx.publicHoliday.createMany({ data: HOLIDAYS.map(([d, name]) => ({ date: toDbDate(d), name })), skipDuplicates: true });
  await tx.consentVersion.createMany({ data: CONSENTS.map(([type, title, body]) => ({ type, title, body, version: "1.0" })), skipDuplicates: true });
  await tx.notificationTemplate.createMany({ data: TEMPLATES, skipDuplicates: true });
  if (!(await tx.creditPolicyVersion.count())) await tx.creditPolicyVersion.create({ data: { version: 1, status: "ACTIVE", config: json(DEFAULT_POLICY), activatedAt: new Date() } });
  for (const [sortOrder, p] of PRODUCTS.entries()) {
    if (await tx.loanProduct.findUnique({ where: { code: p.code } })) continue;
    await tx.loanProduct.create({ data: { code: p.code, name: p.name, description: p.description, active: p.active, sortOrder, versions: { create: { version: 1, status: "ACTIVE", config: json(p.config), activatedAt: new Date() } } } });
  }
}
