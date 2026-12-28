import { z } from "zod";
import { EMPLOYMENT_STATUS, enumOf, LOAN_PURPOSES, LOAN_TYPES, OBLIGATION_STATUS, PAY_FREQUENCY, REPAYMENT_FREQUENCY, termKeySchema } from "@/domain/config";
import { ageOn, isValidDate, lagosToday } from "@/domain/dates";
import { normalisePhone } from "@/domain/phone";

/** Validation shared by browser forms and the API. The API always re-validates. */
const text = (label: string, max = 120) => z.string().trim().min(1, `Enter ${label}`).max(max, `Use ${max} characters or fewer`);
const optional = (max = 120) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const name = (label: string) => z.string().trim().min(2, `Enter ${label}`).max(60, "Use 60 characters or fewer").regex(/^[\p{L}][\p{L}\p{M}'’. -]*$/u, "Use letters, spaces, hyphens and apostrophes only");
const isoDate = (label: string) => z.string().refine(isValidDate, `Enter ${label}`);
const phone = z.string().trim().refine((v) => normalisePhone(v) !== null, "Enter a Nigerian mobile number, such as 0803 000 0000").transform((v) => normalisePhone(v)!);
const optionalPhone = z.string().trim().optional().refine((v) => !v || normalisePhone(v) !== null, "Enter a Nigerian mobile number").transform((v) => (v ? normalisePhone(v)! : undefined));
const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address").max(200));
const optionalEmail = z.union([z.literal(""), email]).optional().transform((v) => v || undefined);
const accepted = (message: string) => z.literal(true, { error: message });
const MAX_NAIRA = 1_000_000_000;
/** Whole or decimal naira in; integer kobo out. */
export const nairaIn = (label: string, min = 0) =>
  z.number({ error: `Enter ${label}` }).min(min, min > 0 ? `Enter ${label}` : "This cannot be negative").max(MAX_NAIRA, "That amount is too large").transform((v) => Math.round(v * 100));

export const passwordSchema = z.string().min(12, "Use at least 12 characters").max(128, "Use 128 characters or fewer")
  .regex(/[a-z]/, "Add a lowercase letter").regex(/[A-Z]/, "Add an uppercase letter").regex(/\d/, "Add a number");

// ── Calculator ──
export const calculatorObligation = z.object({
  lender_name: z.string().trim().min(1, "Enter the lender's name").max(100),
  loan_type: enumOf(LOAN_TYPES),
  outstanding_balance: z.number({ error: "Enter the outstanding balance" }).min(0).max(MAX_NAIRA),
  monthly_repayment: z.number({ error: "Enter the repayment amount" }).min(0).max(MAX_NAIRA),
  next_repayment_date: z.string().refine((v) => v === "" || isValidDate(v), "Enter a valid date").optional(),
  repayment_frequency: enumOf(REPAYMENT_FREQUENCY).default("MONTHLY"),
  loan_status: enumOf(OBLIGATION_STATUS).default("ACTIVE"),
});
/** Field names follow the published API contract, so amounts here are naira. */
export const eligibilityRequest = z.object({
  monthly_net_salary: z.number({ error: "Enter your monthly net salary" }).positive("Enter your monthly net salary").max(MAX_NAIRA),
  other_eligible_monthly_income: z.number().min(0).max(MAX_NAIRA).default(0),
  employment_status: enumOf(EMPLOYMENT_STATUS),
  salary_payment_frequency: enumOf(PAY_FREQUENCY).default("MONTHLY"),
  next_salary_date: z.string().optional(),
  employer_type: z.string().max(40).optional(),
  existing_obligations: z.array(calculatorObligation).max(20, "Add up to 20 loans").default([]),
  requested_loan_amount: z.number({ error: "Enter the amount you would like" }).positive("Enter the amount you would like").max(MAX_NAIRA),
  repayment_duration: termKeySchema.optional(),
  repayment_duration_months: z.number().int().min(1).max(60).optional(),
  preferred_repayment_date: z.string().optional(),
  loan_purpose: enumOf(LOAN_PURPOSES).optional(),
  product_code: z.string().min(1).max(40),
});
export type EligibilityRequest = z.infer<typeof eligibilityRequest>;

// ── Onboarding ──
export const personalInformation = z.object({
  firstName: name("your first name"),
  middleName: name("your middle name"),
  lastName: name("your last name"),
  dateOfBirth: isoDate("your date of birth").refine((d) => !isValidDate(d) || ageOn(d, lagosToday()) >= 18, "You must be 18 or older").refine((d) => !isValidDate(d) || ageOn(d, lagosToday()) <= 100, "Check the year"),
  phone,
  email: optionalEmail,
  bvn: z.string().trim().regex(/^\d{11}$/, "Your BVN is 11 digits"),
  nin: z.string().trim().regex(/^\d{11}$/, "Your NIN is 11 digits"),
  consentIdentity: accepted("We need your consent to check your identity"),
  acknowledgePrivacy: accepted("Please confirm you have read the privacy notice"),
});
export const otpSchema = z.object({ code: z.string().trim().regex(/^\d{4,8}$/, "Enter the code from your text message") });
export const emailCapture = z.object({ email, confirmEmail: z.string().trim().toLowerCase() }).refine((v) => v.email === v.confirmEmail, { path: ["confirmEmail"], message: "The email addresses do not match" });
export const accountSecurity = z.object({
  password: passwordSchema,
  confirmPassword: z.string(),
  acceptTerms: accepted("Please accept the terms to continue"),
  acceptPrivacy: accepted("Please accept the privacy notice to continue"),
}).refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match" });
export const addressSchema = z.object({
  gender: optional(20), nationality: text("your nationality", 60), maritalStatus: optional(20), stateOfOrigin: optional(40),
  line1: text("your street address", 200), city: text("your city or town", 80), state: text("your state", 40), lga: text("your local government area", 60),
  postalCode: z.string().trim().optional().refine((v) => !v || /^\d{6}$/.test(v), "Nigerian postal codes have 6 digits").transform((v) => v || undefined),
  residentialStatus: optional(40), monthsAtAddress: z.number().int().min(0).max(1200).optional(),
});
export const EMPLOYMENT_TYPES = { PERMANENT: "Permanent", CONTRACT: "Contract", TEMPORARY: "Temporary", PROBATION: "Probation", PUBLIC_SECTOR: "Public sector", PRIVATE_SECTOR: "Private sector", OTHER: "Other" } as const;
export const employmentSchema = z.object({
  status: enumOf(EMPLOYMENT_STATUS), employerName: text("your employer's name"), employerAddress: optional(200), employerState: optional(40),
  employerPhone: optionalPhone, employerEmail: optionalEmail, type: enumOf(EMPLOYMENT_TYPES), jobTitle: text("your job title", 80), department: optional(80), staffId: optional(40),
  startDate: isoDate("the date you started").refine((d) => d <= lagosToday(), "This cannot be in the future"),
  payFrequency: enumOf(PAY_FREQUENCY),
  salaryDay: z.number({ error: "Choose the day you are paid" }).int().min(1).max(31),
  nextSalaryDate: isoDate("your next salary date").refine((d) => d >= lagosToday(), "Choose today or a later date"),
});
export const incomeSchema = z.object({
  salary: nairaIn("your net monthly salary", 1),
  otherIncome: nairaIn("your other income").optional(),
  otherIncomeSource: optional(80),
  housingExpense: nairaIn("your housing cost").optional(),
  otherCommitments: nairaIn("your other commitments").optional(),
}).refine((v) => !v.otherIncome || v.otherIncomeSource, { path: ["otherIncomeSource"], message: "Tell us where this income comes from" });
export const obligationSchema = z.object({
  lenderName: text("the lender's name", 100), loanType: enumOf(LOAN_TYPES), originalAmount: nairaIn("the original amount").optional(),
  outstanding: nairaIn("the outstanding balance"), repayment: nairaIn("the repayment amount"), frequency: enumOf(REPAYMENT_FREQUENCY),
  nextRepaymentDate: z.string().optional().refine((v) => !v || isValidDate(v), "Enter a valid date"), maturityDate: z.string().optional().refine((v) => !v || isValidDate(v), "Enter a valid date"),
  status: enumOf(OBLIGATION_STATUS),
});
export const obligationsSchema = z.object({ hasLoans: z.boolean({ error: "Choose Yes or No" }), loans: z.array(obligationSchema).max(20) })
  .refine((v) => !v.hasLoans || v.loans.length > 0, { path: ["hasLoans"], message: "Add at least one loan, or choose No" });
export const accountLookup = z.object({ bankCode: text("your bank", 10), accountNumber: z.string().trim().regex(/^\d{10}$/, "Account numbers have 10 digits") });
export const bankDetailsSchema = accountLookup.extend({
  accountType: z.enum(["SAVINGS", "CURRENT"], { error: "Choose the account type" }),
  isSalary: z.boolean(), isDisbursement: z.boolean(), isRepayment: z.boolean(),
  consentStatement: z.boolean(),
});
export const RELATIONSHIPS = { SPOUSE: "Spouse", PARENT: "Parent", SIBLING: "Sibling", CHILD: "Child", RELATIVE: "Relative", FRIEND: "Friend", OTHER: "Other" } as const;
export const nextOfKinSchema = z.object({ firstName: name("their first name"), lastName: name("their last name"), relationship: enumOf(RELATIONSHIPS), phone, email: optionalEmail, address: optional(200) });
export const submitOnboarding = z.object({ confirmAccurate: accepted("Please confirm your information is accurate"), consentBureau: accepted("We cannot assess a loan without a credit bureau check") });

// ── Loans ──
export const applicationSchema = z.object({
  productCode: text("a product", 40), amount: nairaIn("the amount you would like", 1), term: termKeySchema, purpose: enumOf(LOAN_PURPOSES),
  accountId: z.uuid("Choose an account"), preferredRepaymentDate: z.string().optional().refine((v) => !v || isValidDate(v), "Enter a valid date"),
  declaration: accepted("Please confirm the declaration"),
});
export const guarantorSchema = z.object({ fullName: text("their full name"), phone, email, relationship: enumOf(RELATIONSHIPS) });
export const COMPLAINT_CATEGORIES = {
  LOAN_APPLICATION: "Loan application", IDENTITY: "Identity verification", BALANCE: "Incorrect loan balance", DISBURSEMENT: "Failed disbursement", REPAYMENT: "Repayment discrepancy",
  UNAUTHORISED: "Unauthorised transaction", BUREAU: "Credit bureau discrepancy", PRIVACY: "Data privacy", STAFF: "Staff conduct", COLLECTIONS: "Collections conduct", TECHNICAL: "Technical issue", OTHER: "Other",
} as const;
export const complaintSchema = z.object({ category: enumOf(COMPLAINT_CATEGORIES), description: z.string().trim().min(20, "Please tell us a little more (at least 20 characters)").max(4000) });
export const ticketSchema = z.object({ subject: text("a subject", 120), body: z.string().trim().min(10, "Please add a little more detail").max(4000) });
export const contactSchema = ticketSchema.extend({ name: text("your name", 100), email });
export const DATA_REQUESTS = { ACCESS: "Copy of my data", CORRECTION: "Correct my data", DELETION: "Delete my data", RESTRICTION: "Limit how my data is used", OBJECTION: "Object to processing" } as const;
export const dataRequestSchema = z.object({ type: enumOf(DATA_REQUESTS), detail: z.string().trim().min(5, "Please add some detail").max(2000) });
export const loginSchema = z.object({ email, password: z.string().min(1, "Enter your password").max(200) });
export const resetSchema = z.object({ token: z.string().min(20).max(200), password: passwordSchema, confirmPassword: z.string() }).refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match" });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1, "Enter your current password"), password: passwordSchema, confirmPassword: z.string() }).refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match" });
