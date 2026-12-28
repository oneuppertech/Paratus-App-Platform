import type { Metadata } from "next";
import { ActionDialog } from "@/components/form";
import { AddressForm } from "@/components/onboarding";
import { bankFields, employmentFields } from "@/components/profile-fields";
import { Badge, Card, CardTitle, Details, PageHeader, Status } from "@/components/ui";
import { fromDbDate } from "@/domain/dates";
import { localPhone } from "@/domain/phone";
import { showDate } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";
import { getSetting } from "@/server/settings";

export const metadata: Metadata = { title: "Profile" };
const blank = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ?? ""]));
export default async function Profile() {
  const { customer: c } = await requireCustomer();
  const [a, e, accounts, banks, kin, s] = await Promise.all([db.customerAddress.findFirst({ where: { customerId: c.id, current: true } }), db.employment.findFirst({ where: { customerId: c.id, current: true } }), db.bankAccount.findMany({ where: { customerId: c.id }, include: { bank: true }, orderBy: { createdAt: "desc" } }), db.bank.findMany({ where: { active: true }, orderBy: { name: "asc" } }), db.nextOfKin.findFirst({ where: { customerId: c.id, current: true } }), getSetting("onboarding")]);
  const small = { variant: "secondary", size: "sm" } as const;
  return (
    <div className="space-y-6">
      <PageHeader title="Profile" />
      <Card><CardTitle action={<Badge tone="good">Verified</Badge>} note="These details come from your verified records. Contact support if something is wrong.">Identity</CardTitle><Details columns={3} items={[["Name", `${c.firstName} ${c.middleName} ${c.lastName}`], ["Date of birth", showDate(c.dateOfBirth)], ["Customer reference", c.reference], ["BVN", `•••••••${c.bvnLast4}`], ["NIN", `•••••••${c.ninLast4}`], ["Verified phone", `•••• ${c.registeredPhoneLast4 ?? ""}`]]} /></Card>
      <Card><CardTitle action={<ActionDialog trigger="Change number" title="Change your contact number" intro="This does not change the number linked to your BVN." look={small} method="PATCH" action="/profile/phone" submit="Save number" success="Saved" fields={[{ name: "phone", label: "New phone number", type: "tel", autoComplete: "tel" }]} />}>Contact</CardTitle><Details items={[["Email address", c.email], ["Phone number", localPhone(c.phone)]]} /></Card>
      <Card><CardTitle>Home address</CardTitle><Details columns={1} items={[["Address", a ? `${a.line1}, ${a.city}, ${a.lga}, ${a.state}` : null]]} /><details className="mt-4"><summary className="font-medium text-brand">Update my address</summary><div className="mt-4"><AddressForm genderRequired={s.genderRequired} originRequired={s.stateOfOriginRequired} submit="Save address" success="Your address has been saved." defaults={a ? { ...blank({ line1: a.line1, city: a.city, state: a.state, lga: a.lga, postalCode: a.postalCode, gender: c.gender, nationality: c.nationality, maritalStatus: c.maritalStatus, stateOfOrigin: c.stateOfOrigin, residentialStatus: c.residentialStatus }), monthsAtAddress: a.monthsAtAddress ?? undefined } : undefined} /></div></details></Card>
      <Card><CardTitle action={<ActionDialog trigger="Update employment" title="Update your employment" intro="We may need to confirm this before your next loan." look={small} action="/onboarding/employment" schema="employmentSchema" submit="Save employment" success="Saved" fields={employmentFields(s.employerStateRequired)} defaults={e ? { ...blank({ status: e.status, type: e.type, employerName: e.employerName, jobTitle: e.jobTitle, department: e.department, staffId: e.staffId, employerState: e.employerState, employerAddress: e.employerAddress, employerPhone: e.employerPhone, employerEmail: e.employerEmail, payFrequency: e.payFrequency }), startDate: fromDbDate(e.startDate), nextSalaryDate: fromDbDate(e.nextSalaryDate), salaryDay: e.salaryDay } : undefined} />}>Employment</CardTitle><Details columns={3} items={[["Employer", e?.employerName], ["Job title", e?.jobTitle], ["Started", e ? showDate(e.startDate) : null], ["Paid on day", e?.salaryDay], ["Next salary date", e ? showDate(e.nextSalaryDate) : null]]} /></Card>
      <Card><CardTitle action={<ActionDialog trigger="Add an account" title="Add a bank account" intro="It must be in your own name. We check this with your bank." look={small} action="/bank-accounts" schema="bankDetailsSchema" submit="Confirm account" success="Account added" fields={bankFields(banks)} defaults={{ isSalary: false, isDisbursement: true, isRepayment: true, consentStatement: false }} />}>Bank accounts</CardTitle><ul className="divide-y divide-line">{accounts.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0"><div><p className="font-medium text-ink">{x.bank.name}, ending {x.last4}</p><p className="text-sm text-muted">{x.accountName}{[x.isSalary && "salary", x.isDisbursement && "payouts", x.isRepayment && "repayments"].filter(Boolean).map((u) => `, ${u}`).join("")}</p></div><Status value={x.status} /></li>)}</ul></Card>
      <Card><CardTitle note="Used for emergencies only, never to discuss your loan.">Next of kin</CardTitle><Details items={[["Name", kin ? `${kin.firstName} ${kin.lastName}` : null], ["Phone", kin ? localPhone(kin.phone) : null]]} /></Card>
    </div>
  );
}
