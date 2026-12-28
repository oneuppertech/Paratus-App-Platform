import { CheckCircle2, FileText } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { canWorkOn, stageIndex } from "@/domain/state-machine";
import { LOAN_TYPES } from "@/domain/config";
import { formatNaira } from "@/domain/money";
import { ActionForm, type FieldSpec } from "@/components/form";
import { AddressForm, ObligationsForm, Upload, VerifyEmail, VerifyIdentity, VerifyPhone } from "@/components/onboarding";
import { bankFields, employmentFields } from "@/components/profile-fields";
import { Alert, Card, cn, Details, LinkButton, Status, TextLink } from "@/components/ui";
import { GROUPS, slugOf, STEPS } from "@/lib/steps";
import { showDate } from "@/lib/format";
import { RELATIONSHIPS } from "@/lib/schemas";
import { decrypt } from "@/server/crypto";
import { fromDbDate } from "@/domain/dates";
import { db } from "@/server/db";
import { onboardingCustomer, sandboxOn } from "@/server/page";
import { DOCUMENT_CATEGORIES } from "@/server/services/documents";
import { maskEmail } from "@/domain/phone";
import { getSetting } from "@/server/settings";

const n = (k: number | null | undefined) => (k ? k / 100 : undefined);
const words = (o: object) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v ?? ""]));
const large = { size: "lg" } as const;

export default async function Step({ params }: { params: Promise<{ step: string }> }) {
  const { step: slug } = await params;
  const step = STEPS.find((s) => s.slug === slug);
  if (!step) notFound();
  const c = await onboardingCustomer();
  const at = c?.onboardingStage ?? "PERSONAL_INFORMATION";
  if (at === "COMPLETED" && step.stage !== "COMPLETED") redirect("/dashboard");
  // Personal details stay open until the identity checks pass, so a typing mistake can be fixed.
  const allowed = step.stage === at || canWorkOn(at, step.stage) || (step.stage === "PERSONAL_INFORMATION" && stageIndex(at) <= stageIndex("NIN_VERIFICATION"));
  if (!allowed) redirect(c ? `/onboarding/${slugOf(at)}` : "/onboarding/personal-information");
  const index = STEPS.indexOf(step);
  const group = GROUPS.indexOf(step.group);
  const revisiting = c && step.stage !== at;
  return (
    <>
      {step.stage !== "COMPLETED" && (
        <nav aria-label="Progress" className="mb-6">
          <p className="mb-2 flex justify-between text-sm"><span className="font-medium text-ink">Step {index + 1} of {STEPS.length - 1}</span>{c && <span className="tnum text-muted">Reference {c.reference}</span>}</p>
          <ol className="flex gap-1.5">{GROUPS.map((g, i) => <li key={g} aria-current={i === group ? "step" : undefined} className={cn("flex-1 border-t-4 pt-1.5 text-xs sm:text-sm", i === group ? "border-brand font-semibold text-ink" : i < group ? "border-ink text-ink" : "border-line text-muted")}>{g}</li>)}</ol>
        </nav>
      )}
      <Card className="p-5 sm:p-8">
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{step.title}</h1>
        <div className="mt-5"><Body slug={step.slug} customer={c} /></div>
        {revisiting && <p className="mt-5 border-t border-line pt-4 text-[15px]"><TextLink href={`/onboarding/${slugOf(at)}`}>Return to where I was</TextLink></p>}
      </Card>
    </>
  );
}

async function Body({ slug, customer: c }: { slug: string; customer: Awaited<ReturnType<typeof onboardingCustomer>> }) {
  const sandbox = sandboxOn();
  if (slug === "personal-information") {
    const fields: FieldSpec[] = [
      { name: "firstName", label: "First name", autoComplete: "given-name", half: true }, { name: "middleName", label: "Middle name", autoComplete: "additional-name", half: true }, { name: "lastName", label: "Last name", autoComplete: "family-name", half: true }, { name: "dateOfBirth", label: "Date of birth", type: "date", autoComplete: "bday", half: true },
      { name: "phone", label: "Phone number", type: "tel", autoComplete: "tel", half: true }, { name: "email", label: "Email address", type: "email", autoComplete: "email", optional: true, half: true },
      { name: "bvn", label: "Bank Verification Number (BVN)", type: "secret-digits", max: 11, half: true, hint: "11 digits. Dial *565*0# to find it" }, { name: "nin", label: "National Identification Number (NIN)", type: "secret-digits", max: 11, half: true, hint: "11 digits. Dial *346# to find it" },
      { name: "consentIdentity", label: "I agree to Paratus checking my BVN and NIN with authorised verification services", type: "check" }, { name: "acknowledgePrivacy", label: "I have read the privacy notice", type: "check" },
    ];
    return <><p className="mb-5">Enter your names exactly as they appear on your BVN and NIN records.{c && " For your security, please type your BVN and NIN again."}</p><ActionForm action="/onboarding/personal-information" schema="personalInformation" submit="Continue" submitLook={large} then="/onboarding" fields={fields} defaults={c ? { firstName: c.firstName, middleName: c.middleName, lastName: c.lastName, dateOfBirth: fromDbDate(c.dateOfBirth), phone: c.phone.replace("+234", "0"), email: c.email ?? "" } : undefined} /><p className="mt-5 text-[15px]"><TextLink href="/privacy">Read the privacy notice</TextLink></p></>;
  }
  if (!c) return null;
  if (slug === "bvn-verification" || slug === "nin-verification") return <VerifyIdentity key={slug} kind={slug === "bvn-verification" ? "BVN" : "NIN"} masked={`•••••••${slug === "bvn-verification" ? c.bvnLast4 : c.ninLast4}`} sandbox={sandbox} />;
  if (slug === "phone-verification") {
    if (!c.registeredPhoneLast4) return <><Alert tone="warn" title="We need to verify your number another way">Your BVN record has no phone number we can use. Our support team can complete this step with you.</Alert><LinkButton href="/contact" className="mt-5">Contact Support</LinkButton></>;
    const [otp, s] = await Promise.all([db.otpSession.findFirst({ where: { customerId: c.id, status: "PENDING" }, orderBy: { createdAt: "desc" } }), getSetting("otp")]);
    return <VerifyPhone last4={c.registeredPhoneLast4} otp={otp ? { expiresAt: otp.expiresAt.toISOString(), resendAt: new Date(otp.createdAt.getTime() + s.resendCooldownSeconds * 1000).toISOString() } : null} sandbox={sandbox} />;
  }
  if (slug === "email-verification") return <VerifyEmail masked={c.email ? maskEmail(c.email) : null} sent={Boolean(await db.authToken.count({ where: { customerId: c.id, type: "EMAIL_VERIFICATION", usedAt: null, expiresAt: { gt: new Date() } } }))} sandbox={sandbox} />;
  if (slug === "account-security") return (
    <><p className="mb-5">Choose a password for {maskEmail(c.email!)}. You will use it to sign in.</p>
      <ActionForm action="/onboarding/complete-profile" schema="accountSecurity" submit="Create my account" submitLook={large} then="/onboarding" fields={[{ name: "password", label: "Password", type: "password", autoComplete: "new-password", hint: "At least 12 characters, with upper and lower case letters and a number" }, { name: "confirmPassword", label: "Confirm password", type: "password", autoComplete: "new-password" }, { name: "acceptTerms", label: "I accept the terms and conditions", type: "check" }, { name: "acceptPrivacy", label: "I accept the privacy notice", type: "check" }]} />
      <p className="mt-5 text-[15px]"><TextLink href="/terms">Terms and conditions</TextLink> and <TextLink href="/privacy">privacy notice</TextLink></p></>
  );
  const settings = await getSetting("onboarding");
  if (slug === "address") {
    const a = await db.customerAddress.findFirst({ where: { customerId: c.id, current: true } });
    return <AddressForm genderRequired={settings.genderRequired} originRequired={settings.stateOfOriginRequired} submit="Save and continue" then="/onboarding" defaults={a ? { ...words({ line1: a.line1, city: a.city, state: a.state, lga: a.lga, postalCode: a.postalCode, gender: c.gender, nationality: c.nationality, maritalStatus: c.maritalStatus, stateOfOrigin: c.stateOfOrigin, residentialStatus: c.residentialStatus }), monthsAtAddress: a.monthsAtAddress ?? undefined } : undefined} />;
  }
  if (slug === "employment") {
    const e = await db.employment.findFirst({ where: { customerId: c.id, current: true } });
    return <ActionForm action="/onboarding/employment" schema="employmentSchema" submit="Save and continue" submitLook={large} then="/onboarding" fields={employmentFields(settings.employerStateRequired)} defaults={e ? { ...words({ status: e.status, type: e.type, employerName: e.employerName, jobTitle: e.jobTitle, department: e.department, staffId: e.staffId, employerState: e.employerState, employerAddress: e.employerAddress, employerPhone: e.employerPhone, employerEmail: e.employerEmail, payFrequency: e.payFrequency }), startDate: fromDbDate(e.startDate), nextSalaryDate: fromDbDate(e.nextSalaryDate), salaryDay: e.salaryDay } : { payFrequency: "MONTHLY" }} />;
  }
  if (slug === "income") {
    const rows = await db.incomeRecord.findMany({ where: { customerId: c.id, current: true } });
    const get = (k: string) => rows.find((r) => r.kind === k);
    const calc = !rows.length && c.calculationId ? await db.eligibilityCalculation.findUnique({ where: { id: c.calculationId } }) : null;
    const from = calc?.input as { monthly_net_salary?: number; other_eligible_monthly_income?: number } | undefined;
    return <><p className="mb-5">Enter what you receive after tax. We confirm this later from your statement or payslip.</p><ActionForm action="/onboarding/income" schema="incomeSchema" submit="Save and continue" submitLook={large} then="/onboarding" fields={[{ name: "salary", label: "Net monthly salary", type: "money" }, { name: "otherIncome", label: "Other monthly income", type: "money", optional: true, half: true, hint: "Counted only once we can verify it" }, { name: "otherIncomeSource", label: "Where it comes from", optional: true, half: true }, { name: "housingExpense", label: "Monthly rent or housing cost", type: "money", optional: true, half: true }, { name: "otherCommitments", label: "Other monthly commitments", type: "money", optional: true, half: true }]} defaults={{ salary: n(get("SALARY")?.declaredKobo) ?? from?.monthly_net_salary, otherIncome: n(get("OTHER")?.declaredKobo) ?? (from?.other_eligible_monthly_income || undefined), otherIncomeSource: get("OTHER")?.source ?? "", housingExpense: n(get("EXPENSE_HOUSING")?.declaredKobo), otherCommitments: n(get("EXPENSE_OTHER")?.declaredKobo) }} /></>;
  }
  if (slug === "existing-loans") {
    const rows = await db.externalObligation.findMany({ where: { customerId: c.id, current: true } });
    const calc = !rows.length && c.calculationId ? await db.eligibilityCalculation.findUnique({ where: { id: c.calculationId } }) : null;
    const from = ((calc?.input as { existing_obligations?: Record<string, string | number>[] } | undefined)?.existing_obligations ?? []).map((o) => ({ lenderName: o.lender_name, loanType: o.loan_type, outstanding: o.outstanding_balance, repayment: o.monthly_repayment, frequency: o.repayment_frequency, status: o.loan_status, nextRepaymentDate: o.next_repayment_date || "", maturityDate: "" }));
    const loans = rows.length ? rows.map((o) => ({ lenderName: o.lenderName, loanType: o.loanType, originalAmount: n(o.originalKobo), outstanding: o.outstandingKobo / 100, repayment: o.repaymentKobo / 100, frequency: o.frequency, status: o.status, nextRepaymentDate: o.nextRepaymentDate ? fromDbDate(o.nextRepaymentDate) : "", maturityDate: o.maturityDate ? fromDbDate(o.maturityDate) : "" })) : from;
    return <ObligationsForm defaults={{ hasLoans: loans.length ? "yes" : "", loans }} />;
  }
  if (slug === "bank-details") {
    const banks = await db.bank.findMany({ where: { active: true }, orderBy: { name: "asc" }, select: { code: true, name: true } });
    return <><p className="mb-5">The account must be in your own name. We check the name with your bank.</p><ActionForm action="/bank-accounts" schema="bankDetailsSchema" submit="Confirm account" submitLook={large} then="/onboarding" defaults={{ isSalary: true, isDisbursement: true, isRepayment: true }} fields={[...bankFields(banks), { name: "consentStatement", label: "Let Paratus read up to 6 months of transactions from this account", hint: "Optional. It confirms your salary without uploading documents. You can withdraw this later.", type: "check" }]} /></>;
  }
  if (slug === "next-of-kin") {
    const k = await db.nextOfKin.findFirst({ where: { customerId: c.id, current: true } });
    return <><Alert tone="info" title="How we use this">We keep these details for emergencies only. Your next of kin is not a guarantor. We will not contact them about your loan or ask them to pay. Please let them know you have shared their details.</Alert><div className="mt-5"><ActionForm action="/onboarding/next-of-kin" schema="nextOfKinSchema" submit="Save and continue" submitLook={large} then="/onboarding" defaults={k ? words({ firstName: k.firstName, lastName: k.lastName, relationship: k.relationship, phone: k.phone.replace("+234", "0"), email: k.email, address: k.address }) : undefined} fields={[{ name: "firstName", label: "First name", half: true }, { name: "lastName", label: "Last name", half: true }, { name: "relationship", label: "Relationship", type: "select", options: Object.entries(RELATIONSHIPS).map(([value, label]) => ({ value, label })), half: true }, { name: "phone", label: "Phone number", type: "tel", half: true }, { name: "email", label: "Email address", type: "email", optional: true }, { name: "address", label: "Address", optional: true }]} /></div></>;
  }
  if (slug === "documents") {
    const [docs, statement] = await Promise.all([db.document.findMany({ where: { customerId: c.id, generated: false }, orderBy: { createdAt: "desc" } }), db.statementImport.findFirst({ where: { customerId: c.id, source: "OPEN_BANKING" }, orderBy: { createdAt: "desc" } })]);
    return (
      <div className="space-y-6">
        {statement ? <Alert tone="good" title="Your bank statement is connected">We have what we need to check your salary. Other documents can help but are optional.</Alert> : <p>Upload a recent payslip or bank statement so that we can confirm your income. You can also add these later, but an application may wait until we have them.</p>}
        <Upload categories={Object.entries(DOCUMENT_CATEGORIES).filter(([k]) => k !== "COMPLAINT_EVIDENCE").map(([value, label]) => ({ value, label }))} />
        {docs.length > 0 && <ul className="divide-y divide-line rounded-xl border border-line">{docs.map((d) => <li key={d.id} className="flex items-center gap-3 p-3.5"><FileText aria-hidden className="size-5 shrink-0 text-muted" /><span className="min-w-0 flex-1"><span className="block truncate font-medium text-ink">{d.filename}</span><span className="text-sm text-muted">{DOCUMENT_CATEGORIES[d.category as keyof typeof DOCUMENT_CATEGORIES]}</span></span><Status value={d.reviewStatus} /></li>)}</ul>}
        <ActionForm action="/onboarding/documents" fields={[]} submit={docs.length || statement ? "Continue" : "Skip for now"} submitLook={large} then="/onboarding" />
      </div>
    );
  }
  if (slug === "review") {
    const [address, job, incomes, debts, banks, kin] = await Promise.all([
      db.customerAddress.findFirst({ where: { customerId: c.id, current: true } }), db.employment.findFirst({ where: { customerId: c.id, current: true } }), db.incomeRecord.findMany({ where: { customerId: c.id, current: true } }), db.externalObligation.findMany({ where: { customerId: c.id, current: true } }), db.bankAccount.findMany({ where: { customerId: c.id }, include: { bank: true } }), db.nextOfKin.findFirst({ where: { customerId: c.id, current: true } }),
    ]);
    const LABEL: Record<string, string> = { SALARY: "Net salary", OTHER: "Other income", EXPENSE_HOUSING: "Housing", EXPENSE_OTHER: "Other commitments" };
    const parts: [string, string | null, [string, React.ReactNode][]][] = [
      ["Identity", null, [["Name", `${c.firstName} ${c.middleName} ${c.lastName}`], ["Date of birth", showDate(c.dateOfBirth)], ["BVN", `•••••••${c.bvnLast4}, verified`], ["NIN", `•••••••${c.ninLast4}, verified`]]],
      ["Address", "address", [["Home", address ? `${address.line1}, ${address.city}, ${address.lga}, ${address.state}` : ""]]],
      ["Employment", "employment", [["Employer", job?.employerName], ["Job title", job?.jobTitle], ["Started", job && showDate(job.startDate)], ["Next salary", job && showDate(job.nextSalaryDate)]]],
      ["Income and expenses", "income", incomes.map((i) => [LABEL[i.kind] ?? i.kind, `${formatNaira(i.declaredKobo)} a month`])],
      ["Existing loans", "existing-loans", debts.length ? debts.map((d) => [d.lenderName, `${LOAN_TYPES[d.loanType as keyof typeof LOAN_TYPES] ?? d.loanType}, ${formatNaira(d.outstandingKobo)} outstanding`]) : [["Loans", "None declared"]]],
      ["Bank account", "bank-details", banks.map((b) => [b.bank.name, `•••••• ${b.last4}, ${b.accountName}`])],
      ["Next of kin", "next-of-kin", [["Name", kin ? `${kin.firstName} ${kin.lastName}` : ""]]],
    ];
    return (
      <div className="space-y-6">
        {parts.map(([title, slug, items]) => <section key={title} aria-label={title}><div className="mb-1 flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2>{slug && <TextLink href={`/onboarding/${slug}`}>Edit<span className="sr-only"> {title.toLowerCase()}</span></TextLink>}</div><Details items={items} /></section>)}
        <ActionForm action="/onboarding/submit" schema="submitOnboarding" submit="Submit my details" submitLook={large} then="/onboarding/completed" fields={[{ name: "confirmAccurate", label: "I confirm that this information is accurate and complete", type: "check" }, { name: "consentBureau", label: "I agree to Paratus getting my credit report from licensed credit bureaus when I apply for a loan", hint: c.kycStatus === "RESTRICTED" ? undefined : "You can withdraw this consent later under Privacy and Consents.", type: "check" }]} />
      </div>
    );
  }
  return <div className="space-y-5"><div className="flex items-start gap-3"><CheckCircle2 aria-hidden className="mt-0.5 size-6 shrink-0 text-good" /><p>Your account is ready, {c.firstName}. The next step is to choose a loan and tell us how much you need.</p></div><div className="flex flex-wrap gap-3"><LinkButton href="/dashboard/apply" size="lg">Apply for a loan</LinkButton><LinkButton href="/dashboard" size="lg" variant="secondary">Go to my dashboard</LinkButton></div></div>;
}
