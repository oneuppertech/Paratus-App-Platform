import type { ApplicationStatus, DisbursementStatus, LoanStatus, OnboardingStage, PaymentStatus } from "@/generated/prisma/enums";

export class TransitionError extends Error {
  constructor(machine: string, from: string, to: string) {
    super(`${machine}: ${from} cannot move to ${to}`);
    this.name = "TransitionError";
  }
}

const applications: Record<ApplicationStatus, readonly ApplicationStatus[]> = {
  DRAFT: ["SUBMITTED", "CANCELLED"],
  SUBMITTED: ["CREDIT_ASSESSMENT", "CANCELLED"],
  CREDIT_ASSESSMENT: ["MANUAL_REVIEW", "APPROVED", "DECLINED"],
  MANUAL_REVIEW: ["APPROVED", "DECLINED", "INFORMATION_REQUIRED", "CANCELLED"],
  INFORMATION_REQUIRED: ["CREDIT_ASSESSMENT", "CANCELLED", "EXPIRED"],
  APPROVED: ["OFFER_ISSUED"],
  OFFER_ISSUED: ["OFFER_ACCEPTED", "OFFER_DECLINED", "EXPIRED", "MANUAL_REVIEW"],
  OFFER_ACCEPTED: ["DISBURSEMENT_PENDING"],
  OFFER_DECLINED: [],
  EXPIRED: [],
  DECLINED: [],
  CANCELLED: [],
  DISBURSEMENT_PENDING: ["DISBURSED", "DISBURSEMENT_FAILED"],
  DISBURSEMENT_FAILED: ["DISBURSEMENT_PENDING", "CANCELLED"],
  DISBURSED: ["CLOSED"],
  CLOSED: [],
};

const loans: Record<LoanStatus, readonly LoanStatus[]> = {
  PENDING_DISBURSEMENT: ["ACTIVE", "CANCELLED"],
  ACTIVE: ["OVERDUE", "SETTLED", "RESTRUCTURED"],
  OVERDUE: ["ACTIVE", "RESTRUCTURED", "SETTLED", "WRITTEN_OFF"],
  RESTRUCTURED: ["ACTIVE", "OVERDUE", "SETTLED"],
  // A reversed payment can reopen a loan until it is formally closed.
  SETTLED: ["CLOSED", "ACTIVE", "OVERDUE"],
  CLOSED: [],
  WRITTEN_OFF: ["SETTLED"],
  CANCELLED: [],
};

const disbursements: Record<DisbursementStatus, readonly DisbursementStatus[]> = {
  PENDING: ["QUEUED", "FAILED"],
  QUEUED: ["PROCESSING", "FAILED"],
  PROCESSING: ["SUCCESSFUL", "FAILED", "REQUIRES_RECONCILIATION"],
  REQUIRES_RECONCILIATION: ["SUCCESSFUL", "FAILED"],
  SUCCESSFUL: ["REVERSED"],
  FAILED: [],
  REVERSED: [],
};

const payments: Record<PaymentStatus, readonly PaymentStatus[]> = {
  INITIATED: ["PENDING", "SUCCESSFUL", "FAILED"],
  PENDING: ["SUCCESSFUL", "FAILED"],
  SUCCESSFUL: ["REVERSED"],
  FAILED: [],
  REVERSED: [],
};

const machines = { application: applications, loan: loans, disbursement: disbursements, payment: payments };
type Machine = keyof typeof machines;
type StateOf<M extends Machine> = keyof (typeof machines)[M] & string;

export const nextStates = <M extends Machine>(machine: M, from: StateOf<M>): readonly string[] =>
  (machines[machine] as Record<string, readonly string[]>)[from];

export function assertTransition<M extends Machine>(machine: M, from: StateOf<M>, to: StateOf<M>): void {
  if (!nextStates(machine, from).includes(to)) throw new TransitionError(machine, from, to);
}

export const ONBOARDING_STAGES: readonly OnboardingStage[] = [
  "PERSONAL_INFORMATION", "BVN_VERIFICATION", "NIN_VERIFICATION", "PHONE_VERIFICATION", "EMAIL_VERIFICATION",
  "ACCOUNT_SECURITY", "ADDRESS", "EMPLOYMENT", "INCOME", "EXISTING_LOANS", "BANK_DETAILS", "NEXT_OF_KIN", "DOCUMENTS", "REVIEW", "COMPLETED",
];
export const stageIndex = (s: OnboardingStage): number => ONBOARDING_STAGES.indexOf(s);
/** Identity stages lock once passed. Later sections can be revisited until onboarding is submitted. */
export function canWorkOn(current: OnboardingStage, target: OnboardingStage): boolean {
  if (current === "COMPLETED") return false;
  if (current === target) return true;
  return stageIndex(target) < stageIndex(current) && stageIndex(target) >= stageIndex("ADDRESS");
}
