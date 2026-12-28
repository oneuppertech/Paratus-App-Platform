import type { Loan } from "@/generated/prisma/client";
import type { ownApplication } from "../services/applications";
import { customerReasons } from "@/domain/decision";

/** Customer-facing shapes. Scores, rules, reason codes, staff names and referrals never pass through here. */
export const dtoLoan = (l: Loan) => ({
  id: l.id, reference: l.reference, status: l.status, principalKobo: l.principalKobo, outstandingPrincipalKobo: l.outstandingPrincipalKobo, outstandingInterestKobo: l.outstandingInterestKobo, outstandingFeesKobo: l.outstandingFeesKobo,
  totalOutstandingKobo: l.outstandingPrincipalKobo + l.outstandingInterestKobo + l.outstandingFeesKobo, creditBalanceKobo: l.creditBalanceKobo, startDate: l.startDate, maturityDate: l.maturityDate, daysPastDue: l.daysPastDue, settledAt: l.settledAt, closedAt: l.closedAt,
});
export function dtoApplication(a: Awaited<ReturnType<typeof ownApplication>>) {
  const last = a.history.at(-1);
  return {
    id: a.id, reference: a.reference, product: a.product.name, requestedKobo: a.requestedKobo, termKey: a.termKey, purpose: a.purpose, status: a.status, informationRequest: a.informationRequest, submittedAt: a.submittedAt, createdAt: a.createdAt, loanId: a.loan?.id ?? null,
    declineReasons: a.status === "DECLINED" ? customerReasons((last?.reason ?? "").split(", ")) : [], history: a.history.map((h) => ({ status: h.toStatus, at: h.createdAt })),
    offers: a.offers.map((o) => ({ id: o.id, version: o.version, status: o.status, principalKobo: o.principalKobo, interestKobo: o.interestKobo, feesKobo: o.feesKobo, totalRepayableKobo: o.totalRepayableKobo, netDisbursementKobo: o.netDisbursementKobo, termKey: o.termKey, aprBps: o.aprBps, fees: o.fees, schedule: o.schedule, expiresAt: o.expiresAt, agreementDocumentId: o.agreement?.documentId ?? null })),
    guarantors: a.guarantors.map((g) => ({ fullName: g.fullName, status: g.status })), account: a.disbursementAccount ? { bank: a.disbursementAccount.bank.name, last4: a.disbursementAccount.last4 } : null,
  };
}
