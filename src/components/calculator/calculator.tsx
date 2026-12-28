"use client";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { assessAffordability, monthlyEquivalent } from "@/domain/affordability";
import { EMPLOYMENT_STATUS, LOAN_PURPOSES, LOAN_TYPES, OBLIGATION_STATUS, PAY_FREQUENCY, REPAYMENT_FREQUENCY, termLabel, type EmploymentStatus, type RepaymentFrequency } from "@/domain/config";
import { formatNaira, naira } from "@/domain/money";
import { ApiError, api } from "@/lib/client";
import { eligibilityRequest } from "@/lib/schemas";
import type { EligibilityConfiguration, EligibilityResult } from "@/server/services/eligibility";
import { FieldShell, MoneyInput, optionsOf, type Option } from "../form";
import { Alert, Button, cn } from "../ui";
import { Gauge } from "./gauge";
import { Result } from "./result";
import { newDebt, useCalculator, type Values } from "./store";

const STEPS = ["Your income", "Existing loans", "Your loan"];
const EMPLOYER_TYPES: Option[] = ["Government", "Private company", "Non-profit", "Small business", "Self-employed"].map((l) => ({ value: l, label: l }));
const LENDERS = ["Access Bank", "First Bank", "GTBank", "UBA", "Zenith Bank", "Microfinance bank", "Cooperative", "Digital lender", "Employer"];
type Errors = Record<string, string>;

function toRequest(v: Values) {
  return {
    monthly_net_salary: v.monthly_net_salary, other_eligible_monthly_income: v.other_eligible_monthly_income ?? 0, employment_status: v.employment_status, salary_payment_frequency: v.salary_payment_frequency,
    ...(v.next_salary_date ? { next_salary_date: v.next_salary_date } : {}), ...(v.employer_type ? { employer_type: v.employer_type } : {}),
    existing_obligations: v.hasLoans === "yes" ? v.debts.map(({ key: _, ...d }) => d) : [],
    requested_loan_amount: v.requested_loan_amount, repayment_duration: v.repayment_duration || undefined, ...(v.preferred_repayment_date ? { preferred_repayment_date: v.preferred_repayment_date } : {}), ...(v.loan_purpose ? { loan_purpose: v.loan_purpose } : {}), product_code: v.product_code,
  };
}
const stepOf = (field: string) => (field.startsWith("existing_obligations") || field === "hasLoans" ? 1 : /^(monthly|other|employment|salary|next_salary|employer)/.test(field) ? 0 : 2);
function check(v: Values): Errors {
  const e: Errors = {};
  if (!v.hasLoans) e.hasLoans = "Choose Yes or No";
  if (v.hasLoans === "yes" && !v.debts.length) e.hasLoans = "Add at least one loan, or choose No";
  const names: Errors = { employment_status: "Choose your employment status", loan_type: "Choose the loan type", product_code: "Choose a loan", repayment_duration: "Choose how long you would like" };
  const r = eligibilityRequest.safeParse(toRequest(v));
  if (!r.success) for (const i of r.error.issues) e[i.path.join(".")] ??= names[String(i.path.at(-1))] ?? i.message;
  if (!v.repayment_duration) e.repayment_duration = names.repayment_duration;
  return e;
}

export function Calculator({ configuration }: { configuration: EligibilityConfiguration }) {
  const s = useCalculator();
  const v = s.values;
  const router = useRouter();
  const uid = useId();
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const { data: config = configuration } = useQuery({ queryKey: ["eligibility-configuration"], queryFn: () => api<EligibilityConfiguration>("GET", "/eligibility/configuration"), initialData: configuration });
  useEffect(() => { void useCalculator.persist.rehydrate(); }, []);

  const product = config.products.find((p) => p.code === v.product_code);
  const limitPercent = Math.min(config.max_dti_percentage, product ? product.config.maxDtiBps / 100 : 100);
  const live = useMemo(() => {
    const debts = v.hasLoans === "yes" ? v.debts.filter((d) => d.loan_status !== "SETTLED") : [];
    const existing = debts.reduce((t, d) => t + monthlyEquivalent(naira(d.monthly_repayment ?? 0), (d.repayment_frequency || "MONTHLY") as RepaymentFrequency), 0);
    const salary = naira(v.monthly_net_salary ?? 0);
    if (!product || !v.repayment_duration || !product.config.terms.includes(v.repayment_duration) || !v.requested_loan_amount || !salary) return { income: salary, existing, added: 0 };
    const a = assessAffordability({ salary, otherIncome: naira(v.other_eligible_monthly_income ?? 0), existingMonthlyDebt: existing, employmentStatus: (v.employment_status || "OTHER") as EmploymentStatus, requested: naira(v.requested_loan_amount), term: v.repayment_duration, product: product.config, policyMaxDtiBps: config.max_dti_percentage * 100 });
    return { income: a.eligibleIncome, existing, added: a.requestedPriced.monthlyCommitment };
  }, [v, product, config]);

  const show = (e: Errors, step: number) => {
    setErrors(e);
    requestAnimationFrame(() => { const first = Object.keys(e).find((k) => stepOf(k) === step); if (first) document.getElementById(`${uid}-${first}`)?.focus(); });
  };
  const move = (step: number) => { setErrors({}); s.go(step); requestAnimationFrame(() => { top.current?.scrollIntoView({ block: "nearest" }); document.getElementById(`${uid}-step`)?.focus(); }); };
  async function next() {
    const all = check(v);
    const here = Object.fromEntries(Object.entries(all).filter(([k]) => stepOf(k) === s.step));
    if (Object.keys(here).length) return show(here, s.step);
    if (s.step < 2) return move(s.step + 1);
    const earlier = Object.keys(all).map(stepOf).sort()[0];
    if (earlier !== undefined) { s.go(earlier); return show(all, earlier); }
    setBusy(true);
    setFailure(null);
    try {
      s.finish(await api<EligibilityResult>("POST", "/eligibility/calculate", toRequest(v)));
      requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
    } catch (e) {
      const err = e as ApiError;
      setFailure(err.message);
      setErrors(err.fields ?? {});
    } finally { setBusy(false); }
  }

  const field = (name: string, label: string, control: (p: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode, o: { hint?: string; optional?: boolean; wide?: boolean } = {}) => {
    const id = `${uid}-${name}`;
    const error = errors[name];
    return <FieldShell key={name} id={id} label={label} error={error} hint={o.hint} optional={o.optional} className={o.wide ? "sm:col-span-2" : undefined}>{control({ id, ...(error ? { "aria-invalid": true as const } : {}), ...(error ? { "aria-describedby": `${id}-error` } : o.hint ? { "aria-describedby": `${id}-hint` } : {}) })}</FieldShell>;
  };
  const select = (name: keyof Values, options: Option[], onChange?: (x: string) => void) => (p: object) =>
    <select {...p} className="control" value={String(v[name] ?? "")} onChange={(e) => (onChange ?? ((x) => s.set({ [name]: x })))(e.target.value)}><option value="">Choose</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  const money = (name: keyof Values) => (p: object) => <MoneyInput {...p} value={v[name] as number | undefined} onChange={(n) => s.set({ [name]: n })} />;
  const setDebt = (key: string, patch: object) => s.set({ debts: v.debts.map((d) => (d.key === key ? { ...d, ...patch } : d)) });

  if (s.result)
    return <div ref={top} className="scroll-mt-4"><Result result={s.result} onEdit={() => s.edit(0)} onRecalculate={() => s.edit(2)} onAlternative={(code, term) => { s.set({ product_code: code, repayment_duration: term }); s.edit(2); }} onExit={() => { s.reset(); router.push("/"); }} /></div>;

  return (
    <div ref={top} className="scroll-mt-4 rounded-2xl border border-line bg-white shadow-lift">
      <div className="border-b border-line px-5 pb-4 pt-5 sm:px-7">
        <ol className="flex gap-2" aria-label="Calculator steps">
          {STEPS.map((label, i) => (
            <li key={label} aria-current={i === s.step ? "step" : undefined} className="flex-1">
              <button type="button" disabled={i >= s.step} onClick={() => move(i)} className={cn("w-full border-t-3 pt-2 text-left text-sm", i === s.step ? "border-brand font-semibold text-ink" : i < s.step ? "border-ink text-ink hover:text-brand" : "border-line text-muted")}>{label}</button>
            </li>
          ))}
        </ol>
      </div>
      <div className="px-5 py-5 sm:px-7 sm:py-6">
        <h2 id={`${uid}-step`} tabIndex={-1} className="mb-4 text-xl font-semibold outline-none">{["What do you take home?", "Do you repay any loans now?", "What would you like to borrow?"][s.step]}</h2>
        {failure && <Alert tone="bad" live className="mb-4">{failure}</Alert>}

        {s.step === 0 && (
          <div className="rise grid gap-x-4 gap-y-4 sm:grid-cols-2">
            {field("monthly_net_salary", "Monthly net salary", money("monthly_net_salary"), { hint: "Take-home pay, after tax" })}
            {field("employment_status", "Employment status", select("employment_status", optionsOf(EMPLOYMENT_STATUS)))}
            <details className="group sm:col-span-2" open={Boolean(v.other_eligible_monthly_income || v.next_salary_date || v.employer_type) || undefined}>
              <summary className="inline-flex min-h-9 items-center gap-1.5 text-[15px] font-medium text-brand marker:content-none"><Plus aria-hidden className="size-4 transition-transform group-open:rotate-45" />Other income and pay details (optional)</summary>
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                {field("other_eligible_monthly_income", "Other verified monthly income", money("other_eligible_monthly_income"), { optional: true })}
                {field("salary_payment_frequency", "How often are you paid?", select("salary_payment_frequency", optionsOf(PAY_FREQUENCY)))}
                {field("next_salary_date", "Next salary date", (p) => <input {...p} type="date" className="control" value={v.next_salary_date} onChange={(e) => s.set({ next_salary_date: e.target.value })} />, { optional: true })}
                {field("employer_type", "Employer type", select("employer_type", EMPLOYER_TYPES), { optional: true })}
              </div>
            </details>
          </div>
        )}

        {s.step === 1 && (
          <div className="rise space-y-4">
            <fieldset>
              <legend className="mb-2 text-[15px] text-body">Do you currently have any outstanding loans or credit obligations with other financial institutions?</legend>
              <div className="grid grid-cols-2 gap-3">
                {(["yes", "no"] as const).map((x) => (
                  <label key={x} className="flex min-h-12 items-center gap-3 rounded-[10px] border border-[#cfc8c8] px-4 text-ink has-checked:border-brand has-checked:bg-brand-soft/60 has-focus-visible:ring-3 has-focus-visible:ring-brand/20">
                    <input id={x === "yes" ? `${uid}-hasLoans` : undefined} type="radio" name={`${uid}-hasLoans`} className="size-4" checked={v.hasLoans === x} onChange={() => s.set({ hasLoans: x, debts: x === "yes" && !v.debts.length ? [newDebt()] : v.debts })} />{x === "yes" ? "Yes" : "No"}
                  </label>
                ))}
              </div>
              {errors.hasLoans && <p className="mt-1.5 text-sm font-medium text-brand">{errors.hasLoans}</p>}
            </fieldset>
            {v.hasLoans === "yes" && (
              <>
                <p className="text-sm text-muted">Include every loan, even small ones. We check with credit bureaus later, and a complete list avoids delays.</p>
                {v.debts.map((d, i) => {
                  const at = (k: string) => `existing_obligations.${i}.${k}`;
                  return (
                    <fieldset key={d.key} className="rounded-xl border border-line p-4">
                      <legend className="px-1 text-sm font-semibold text-ink">Loan {i + 1}</legend>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {field(at("lender_name"), "Lender", (p) => <input {...p} list={`${uid}-lenders`} className="control" value={d.lender_name} onChange={(e) => setDebt(d.key, { lender_name: e.target.value })} />)}
                        {field(at("loan_type"), "Loan type", (p) => <select {...p} className="control" value={d.loan_type} onChange={(e) => setDebt(d.key, { loan_type: e.target.value })}><option value="">Choose</option>{optionsOf(LOAN_TYPES).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
                        {field(at("monthly_repayment"), "Repayment amount", (p) => <MoneyInput {...p} value={d.monthly_repayment} onChange={(n) => setDebt(d.key, { monthly_repayment: n })} />)}
                        {field(at("repayment_frequency"), "How often", (p) => <select {...p} className="control" value={d.repayment_frequency} onChange={(e) => setDebt(d.key, { repayment_frequency: e.target.value })}>{optionsOf(REPAYMENT_FREQUENCY).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
                        {field(at("outstanding_balance"), "Outstanding balance", (p) => <MoneyInput {...p} value={d.outstanding_balance} onChange={(n) => setDebt(d.key, { outstanding_balance: n })} />)}
                        {field(at("loan_status"), "Loan status", (p) => <select {...p} className="control" value={d.loan_status} onChange={(e) => setDebt(d.key, { loan_status: e.target.value })}>{optionsOf(OBLIGATION_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>)}
                        {field(at("next_repayment_date"), "Next repayment date", (p) => <input {...p} type="date" className="control" value={d.next_repayment_date} onChange={(e) => setDebt(d.key, { next_repayment_date: e.target.value })} />, { optional: true })}
                      </div>
                      <Button variant="ghost" size="sm" className="mt-3 -ml-3 text-muted" onClick={() => s.set({ debts: v.debts.filter((x) => x.key !== d.key) })}><Trash2 aria-hidden className="size-4" />Remove loan {i + 1}</Button>
                    </fieldset>
                  );
                })}
                <datalist id={`${uid}-lenders`}>{LENDERS.map((l) => <option key={l} value={l} />)}</datalist>
                {v.debts.length < 20 && <Button variant="secondary" size="sm" onClick={() => s.set({ debts: [...v.debts, newDebt()] })}><Plus aria-hidden className="size-4" />Add another loan</Button>}
              </>
            )}
          </div>
        )}

        {s.step === 2 && (
          <div className="rise grid gap-4 sm:grid-cols-2">
            {field("product_code", "Loan product", select("product_code", config.products.map((p) => ({ value: p.code, label: p.name })), (code) => { const p = config.products.find((x) => x.code === code); s.set({ product_code: code, repayment_duration: p?.config.terms.includes(v.repayment_duration) ? v.repayment_duration : p?.config.terms.length === 1 ? p.config.terms[0] : "" }); }), { wide: true, hint: product?.description })}
            {field("requested_loan_amount", "Amount you would like", money("requested_loan_amount"), { hint: product ? `${formatNaira(product.config.minAmountKobo)} to ${formatNaira(product.config.maxAmountKobo)}` : undefined })}
            {field("repayment_duration", "Repay over", (p) => <select {...p} disabled={!product} className="control" value={v.repayment_duration} onChange={(e) => s.set({ repayment_duration: e.target.value })}><option value="">{product ? "Choose" : "Choose a loan first"}</option>{product?.config.terms.map((t) => <option key={t} value={t}>{termLabel(t)}</option>)}</select>)}
            {field("loan_purpose", "Loan purpose", select("loan_purpose", optionsOf(LOAN_PURPOSES)), { optional: true })}
            {field("preferred_repayment_date", "Preferred first repayment date", (p) => <input {...p} type="date" className="control" value={v.preferred_repayment_date} onChange={(e) => s.set({ preferred_repayment_date: e.target.value })} />, { optional: true })}
          </div>
        )}

        <div className="mt-5"><Gauge income={live.income} limitPercent={limitPercent} existing={live.existing} added={live.added} compact /></div>
        <div className="mt-5 flex gap-3">
          {s.step > 0 && <Button variant="secondary" size="lg" onClick={() => move(s.step - 1)}><ArrowLeft aria-hidden className="size-4" />Back</Button>}
          <Button size="lg" className="flex-1" loading={busy} onClick={next}>{s.step < 2 ? <>Continue<ArrowRight aria-hidden className="size-4" /></> : "Calculate what I can afford"}</Button>
        </div>
      </div>
    </div>
  );
}
