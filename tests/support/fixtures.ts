import type { ProductConfig } from "@/domain/config";
import { naira } from "@/domain/money";

export const product = (over: Partial<ProductConfig> = {}): ProductConfig => ({
  minAmountKobo: naira(10_000), maxAmountKobo: naira(1_000_000), stepKobo: naira(1_000), terms: ["1M", "2M", "3M"],
  repayment: "MONTHLY", interestModel: "ZERO", ratePercent: 0, fees: [], maxDtiBps: 2500, minSalaryKobo: naira(50_000),
  minAge: 21, maxAge: 60, minEmploymentMonths: 3, allowedEmployment: ["FULL_TIME", "GOVERNMENT", "PRIVATE_SECTOR", "CONTRACT"],
  includeOtherIncome: false, otherIncomeWeightBps: 5000, requireBureau: true, minBureauScore: 500, requireStatement: true,
  requireGuarantor: false, manualApproval: false, returningCustomersOnly: false, approvedEmployersOnly: false,
  offerValidityHours: 72, graceDays: 0, earlySettlement: "PRO_RATA", ...over,
});
