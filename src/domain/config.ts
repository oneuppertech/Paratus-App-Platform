import { z } from "zod";

/** Options shared by forms, validation and the lending engines. */
export const EMPLOYMENT_STATUS = {
  FULL_TIME: "Full-time employee",
  CONTRACT: "Contract employee",
  GOVERNMENT: "Government employee",
  PRIVATE_SECTOR: "Private-sector employee",
  SELF_EMPLOYED: "Self-employed",
  BUSINESS_OWNER: "Business owner",
  OTHER: "Other",
} as const;
export const LOAN_TYPES = {
  PERSONAL_LOAN: "Personal loan",
  SALARY_ADVANCE: "Salary advance",
  PAYDAY_LOAN: "Payday loan",
  OVERDRAFT: "Bank overdraft",
  CREDIT_CARD: "Credit card",
  DIGITAL_LOAN: "Digital lender loan",
  HIRE_PURCHASE: "Hire purchase",
  OTHER: "Other credit facility",
} as const;
export const LOAN_PURPOSES = {
  PERSONAL: "Personal expenses",
  EMERGENCY: "Emergency",
  MEDICAL: "Medical expenses",
  EDUCATION: "Education",
  TRANSPORT: "Transportation",
  HOUSEHOLD: "Household expenses",
  OTHER: "Other",
} as const;
export const PAY_FREQUENCY = { MONTHLY: "Monthly", BIWEEKLY: "Every two weeks", WEEKLY: "Weekly", IRREGULAR: "Irregular" } as const;
export const REPAYMENT_FREQUENCY = {
  MONTHLY: "Monthly",
  BIWEEKLY: "Every two weeks",
  WEEKLY: "Weekly",
  QUARTERLY: "Quarterly",
  ONE_OFF: "One single payment",
} as const;
export const OBLIGATION_STATUS = {
  ACTIVE: "Active, up to date",
  OVERDUE: "Active, overdue",
  RESTRUCTURED: "Restructured",
  SETTLED: "Fully repaid",
} as const;

const keys = <T extends Record<string, string>>(o: T) => Object.keys(o) as [keyof T & string, ...(keyof T & string)[]];
export const enumOf = <T extends Record<string, string>>(o: T) => z.enum(keys(o));
export type EmploymentStatus = keyof typeof EMPLOYMENT_STATUS;
export type RepaymentFrequency = keyof typeof REPAYMENT_FREQUENCY;

const kobo = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const bps = z.number().int().min(0).max(10_000);

export const termKeySchema = z.string().regex(/^[1-9]\d{0,2}[DM]$/, "Use a term such as 14D or 3M");

export const feeSchema = z.object({
  code: z.string().min(1).max(30),
  label: z.string().min(1).max(60),
  type: z.enum(["FIXED", "PERCENT"]),
  /** Kobo for FIXED, basis points for PERCENT. */
  value: z.number().int().nonnegative(),
  capKobo: kobo.nullable().default(null),
  timing: z.enum(["DEDUCTED", "WITH_REPAYMENT"]),
});
export type FeeConfig = z.infer<typeof feeSchema>;

export const productConfigSchema = z
  .object({
    minAmountKobo: kobo.min(1),
    maxAmountKobo: kobo.min(1),
    stepKobo: kobo.min(1),
    terms: z.array(termKeySchema).min(1),
    repayment: z.enum(["BULLET", "MONTHLY", "BIWEEKLY", "WEEKLY"]),
    interestModel: z.enum(["ZERO", "FLAT", "REDUCING", "DAILY"]),
    /** Percent per month, except DAILY which is percent per day. */
    ratePercent: z.number().min(0).max(100),
    fees: z.array(feeSchema),
    maxDtiBps: bps,
    minSalaryKobo: kobo,
    minAge: z.number().int().min(18).max(100),
    maxAge: z.number().int().min(18).max(100),
    minEmploymentMonths: z.number().int().min(0).max(600),
    allowedEmployment: z.array(enumOf(EMPLOYMENT_STATUS)).min(1),
    includeOtherIncome: z.boolean(),
    otherIncomeWeightBps: bps,
    requireBureau: z.boolean(),
    minBureauScore: z.number().int().min(0).max(1000).nullable(),
    requireStatement: z.boolean(),
    requireGuarantor: z.boolean(),
    manualApproval: z.boolean(),
    returningCustomersOnly: z.boolean(),
    approvedEmployersOnly: z.boolean(),
    offerValidityHours: z.number().int().min(1).max(720),
    graceDays: z.number().int().min(0).max(30),
    earlySettlement: z.enum(["PRO_RATA", "FULL_INTEREST"]),
  })
  .refine((c) => c.maxAmountKobo >= c.minAmountKobo, { path: ["maxAmountKobo"], message: "Must not be below the minimum amount" })
  .refine((c) => c.maxAge >= c.minAge, { path: ["maxAge"], message: "Must not be below the minimum age" })
  .refine((c) => c.repayment === "BULLET" || c.terms.every((t) => t.endsWith("M") || Number(t.slice(0, -1)) >= 30), {
    path: ["terms"],
    message: "Instalment products need terms of 30 days or more",
  });
export type ProductConfig = z.infer<typeof productConfigSchema>;

export const ALLOCATION_COMPONENTS = ["FEES", "INTEREST", "PRINCIPAL"] as const;
export type AllocationComponent = (typeof ALLOCATION_COMPONENTS)[number];

export const creditPolicySchema = z
  .object({
    maxDtiBps: bps,
    minAge: z.number().int().min(18),
    maxActiveLoans: z.number().int().min(0),
    maxOverdueFacilities: z.number().int().min(0),
    maxFacilityDaysPastDue: z.number().int().min(0),
    /** Undeclared monthly repayments at or above this go to an underwriter. */
    undeclaredMaterialityKobo: kobo,
    reconciliationToleranceBps: bps,
    autoApproveMinScore: z.number().int().min(0).max(100),
    manualReviewMinScore: z.number().int().min(0).max(100),
    autoApproveLimitKobo: kobo,
    statementMonths: z.number().int().min(1).max(24),
    minSalaryCredits: z.number().int().min(1).max(24),
    /** How far declared salary may exceed verified salary before an underwriter looks. */
    incomeVarianceBps: bps,
    weights: z.object({
      incomeStability: z.number().int().min(0),
      affordability: z.number().int().min(0),
      bureau: z.number().int().min(0),
      employment: z.number().int().min(0),
      bankBehaviour: z.number().int().min(0),
      repaymentHistory: z.number().int().min(0),
    }),
    allocationOrder: z.array(z.enum(ALLOCATION_COMPONENTS)).length(3),
    dueDateConvention: z.enum(["NEXT_BUSINESS_DAY", "PREVIOUS_BUSINESS_DAY", "UNADJUSTED"]),
    arrearsBands: z.array(z.number().int().positive()).min(1),
  })
  .refine((p) => p.autoApproveMinScore >= p.manualReviewMinScore, {
    path: ["autoApproveMinScore"],
    message: "Must not be below the manual review score",
  })
  .refine((p) => Object.values(p.weights).reduce((a, b) => a + b, 0) === 100, { path: ["weights"], message: "Weights must total 100" })
  .refine((p) => new Set(p.allocationOrder).size === 3, { path: ["allocationOrder"], message: "List each component once" });
export type CreditPolicy = z.infer<typeof creditPolicySchema>;

/** Initial proposal from the product brief. Subject to management approval. */
export const DEFAULT_POLICY: CreditPolicy = {
  maxDtiBps: 2500,
  minAge: 18,
  maxActiveLoans: 1,
  maxOverdueFacilities: 1,
  maxFacilityDaysPastDue: 30,
  undeclaredMaterialityKobo: 500_000,
  reconciliationToleranceBps: 1000,
  autoApproveMinScore: 65,
  manualReviewMinScore: 50,
  autoApproveLimitKobo: 50_000_000,
  statementMonths: 6,
  minSalaryCredits: 3,
  incomeVarianceBps: 1000,
  weights: { incomeStability: 20, affordability: 25, bureau: 20, employment: 15, bankBehaviour: 10, repaymentHistory: 10 },
  allocationOrder: ["FEES", "INTEREST", "PRINCIPAL"],
  dueDateConvention: "NEXT_BUSINESS_DAY",
  arrearsBands: [7, 14, 30, 60, 90],
};

export function termLabel(key: string): string {
  const n = Number(key.slice(0, -1));
  const unit = key.endsWith("M") ? "month" : "day";
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
export const termDays = (key: string): number => Number(key.slice(0, -1)) * (key.endsWith("M") ? 30 : 1);
export const termMonths = (key: string): number => termDays(key) / 30;
