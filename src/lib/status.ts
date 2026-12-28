export type Tone = "good" | "warn" | "bad" | "info" | "neutral";
const map: Record<string, [Tone, string?]> = {
  // Applications
  DRAFT: ["neutral"], SUBMITTED: ["info"], CREDIT_ASSESSMENT: ["info", "Being assessed"], MANUAL_REVIEW: ["warn", "Under review"], INFORMATION_REQUIRED: ["warn", "Information needed"], APPROVED: ["good"], OFFER_ISSUED: ["good", "Offer ready"], OFFER_ACCEPTED: ["good", "Offer accepted"], OFFER_DECLINED: ["neutral", "Offer declined"],
  EXPIRED: ["neutral"], DECLINED: ["bad"], CANCELLED: ["neutral"], DISBURSEMENT_PENDING: ["info", "Payout in progress"], DISBURSEMENT_FAILED: ["bad", "Payout failed"], DISBURSED: ["good", "Paid out"], CLOSED: ["neutral"],
  // Loans, instalments, payments
  PENDING_DISBURSEMENT: ["info", "Awaiting payout"], ACTIVE: ["good"], OVERDUE: ["bad"], RESTRUCTURED: ["warn"], SETTLED: ["good"], WRITTEN_OFF: ["neutral"], UPCOMING: ["neutral"], DUE_TODAY: ["warn", "Due today"], PAID: ["good"], PARTIALLY_PAID: ["warn", "Partly paid"],
  INITIATED: ["neutral"], PENDING: ["warn"], SUCCESSFUL: ["good"], FAILED: ["bad"], REVERSED: ["warn"], QUEUED: ["info"], PROCESSING: ["info"], REQUIRES_RECONCILIATION: ["warn", "Needs reconciliation"],
  // Identity and accounts
  VERIFIED: ["good"], PARTIALLY_VERIFIED: ["warn", "Partly verified"], NOT_STARTED: ["neutral", "Not started"], UNDER_REVIEW: ["warn", "Under review"], ESCALATED: ["bad"], RESTRICTED: ["bad"], ON_HOLD: ["warn", "On hold"], LOCKED: ["warn"], DISABLED: ["neutral"], MATCH: ["good"], MISMATCH: ["bad"], NOT_FOUND: ["bad", "Not found"], CLEAR: ["good"], POSSIBLE_MATCH: ["warn", "Possible match"],
  // Casework
  OPEN: ["warn"], RECEIVED: ["info"], INVESTIGATING: ["warn"], AWAITING_CUSTOMER: ["info", "Waiting for you"], RESOLVED: ["good"], REOPENED: ["warn"], ANSWERED: ["good"], COMPLETED: ["good"], REFUSED: ["neutral"], INFORMATION_REQUESTED: ["info", "Information requested"], FALSE_POSITIVE: ["good", "False positive"], CONFIRMED: ["bad"], MONITORED: ["info"],
  HIGH: ["bad"], MEDIUM: ["warn"], LOW: ["info"], NORMAL: ["neutral"], REJECTED: ["bad"], RETIRED: ["neutral"], PENDING_APPROVAL: ["warn", "Waiting for approval"], INVITED: ["info"], ACCEPTED: ["good"], ISSUED: ["good", "Open"], SUPERSEDED: ["neutral", "Replaced"], APPROVE: ["good", "Approve"], DECLINE: ["bad", "Decline"], REFER_TO_COMPLIANCE: ["warn", "Refer to compliance"], CONDITIONAL_APPROVAL: ["warn", "Conditional approval"],
};
export const words = (s: string) => { const t = s.replaceAll("_", " ").toLowerCase(); return (t.charAt(0).toUpperCase() + t.slice(1)).replace(/\b(bvn|nin|otp|pep|dti|sms|kyc|edd|ussd)\b/gi, (x) => x.toUpperCase()); };
export const statusMeta = (s: string): { tone: Tone; label: string } => ({ tone: map[s]?.[0] ?? "neutral", label: map[s]?.[1] ?? words(s) });
