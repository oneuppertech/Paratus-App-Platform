import type { Customer, LoanApplication, LoanOffer } from "@/generated/prisma/client";
import { termLabel } from "@/domain/config";
import { formatNaira, formatPercent } from "@/domain/money";
import type { ScheduledInstalment } from "@/domain/pricing";
import { PdfWriter } from "../pdf";
import type { SettingValue } from "../settings";

export const AGREEMENT_TEMPLATE_VERSION = "draft-1.0";

/** Draft contract wording. Every clause needs approval by Paratus's lawyers before real lending. */
const CLAUSES: [string, string][] = [
  ["1. The loan", "The lender agrees to lend, and the borrower agrees to repay, the amounts set out above. Repayment dates run from the day the money is paid to the borrower. If it is paid on a later day than this agreement, the dates move by the same period and the borrower will see the final schedule in their dashboard."],
  ["2. Early repayment", "The borrower may repay some or all of the loan early at any time. No early repayment fee applies. The settlement figure is shown in the dashboard before payment."],
  ["3. Missed payments", "If a payment is missed the lender will contact the borrower and may report the missed payment to a licensed credit bureau. No late payment charge applies under this agreement. The lender will consider reasonable requests for a payment arrangement."],
  ["4. Recovery", "The lender will recover overdue sums only by lawful means. It will not threaten or shame the borrower, and will not contact relatives, colleagues or other people who are not party to this agreement about the debt."],
  ["5. Personal data", "The lender handles personal data under its Privacy Notice and applicable Nigerian data protection law. The borrower's consents and rights are available under Privacy and Consents in the dashboard."],
  ["6. Governing law", "[Governing law and dispute resolution clause to be confirmed by Paratus legal]"],
];

export async function agreementPdf(a: { reference: string; customer: Customer; application: LoanApplication; offer: LoanOffer; company: SettingValue<"company">; accountLast4: string; accepted: { at: Date; ip: string } }): Promise<Buffer> {
  const { offer: o, company: co, customer: c } = a;
  const w = await PdfWriter.create(`Loan agreement ${a.reference}`, `${co.legalName} | ${a.reference} | Template ${AGREEMENT_TEMPLATE_VERSION}: draft wording pending legal approval`);
  w.text("Loan Agreement", { size: 20, bold: true, gap: 2 }).text(`Agreement ${a.reference} for application ${a.application.reference}`, { color: "grey", gap: 12 });
  w.heading("Parties");
  w.text(`Lender: ${co.legalName}. Registration number: ${co.registrationNumber}. Address: ${co.businessAddress}. Lending licence: ${co.lendingLicence}.`);
  w.text(`Borrower: ${c.firstName} ${c.middleName} ${c.lastName}, customer reference ${c.reference}.`);
  w.heading("Key terms");
  w.table(["Item", "Detail"], [
    ["Amount borrowed", formatNaira(o.principalKobo)], ["Interest", formatNaira(o.interestKobo)], ["Fees", formatNaira(o.feesKobo)],
    ["Total to repay after payout", formatNaira(o.totalRepayableKobo)], ["Amount paid to you", `${formatNaira(o.netDisbursementKobo)} to your account ending ${a.accountLast4}`],
    ["Loan term", termLabel(o.termKey)], ["Effective annual cost, including all fees", o.aprBps === null ? "Not applicable to this term" : formatPercent(o.aprBps)],
  ], [2, 3]);
  const fees = o.fees as { label: string; amount: number; timing: string }[];
  if (fees.length) w.heading("Fees").table(["Fee", "Amount", "When"], fees.map((f) => [f.label, formatNaira(f.amount), f.timing === "DEDUCTED" ? "Taken from the amount paid out" : "Included in repayments"]));
  w.heading("Repayment schedule").table(["No.", "Due", "Principal", "Interest", "Fees", "Payment"], (o.schedule as unknown as ScheduledInstalment[]).map((s) => [String(s.number), s.dueDate, formatNaira(s.principal), formatNaira(s.interest), formatNaira(s.fees), formatNaira(s.total)]), [0.5, 1.2, 1.3, 1.2, 1, 1.3]);
  for (const [title, body] of CLAUSES) w.heading(title).text(body);
  w.heading("7. Complaints").text(`Complain in your dashboard, by email to ${co.supportEmail} or by phone on ${co.supportPhone}. If you are not satisfied: ${co.complaintEscalation}.`);
  if (co.additionalDisclosures) w.heading("Additional disclosures").text(co.additionalDisclosures);
  w.heading("Electronic acceptance").text(`Accepted electronically by the borrower, signed in to account ${c.reference}, on ${a.accepted.at.toISOString()} from IP address ${a.accepted.ip}. Offer version ${o.version}.`);
  return w.bytes();
}
