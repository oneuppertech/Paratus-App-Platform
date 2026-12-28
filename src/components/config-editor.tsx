"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { EMPLOYMENT_STATUS } from "@/domain/config";
import { api, ApiError } from "@/lib/client";
import { MoneyInput } from "./form";
import { Alert, Button } from "./ui";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
const LABELS: Record<string, string> = {
  minAmountKobo: "Minimum loan", maxAmountKobo: "Maximum loan", stepKobo: "Amounts in steps of", terms: "Terms offered", repayment: "Repayment pattern", interestModel: "Interest method", ratePercent: "Interest rate (%)", maxDtiBps: "Maximum DTI (%)", minSalaryKobo: "Minimum monthly salary", minAge: "Minimum age", maxAge: "Maximum age", minEmploymentMonths: "Minimum months in job", allowedEmployment: "Employment types accepted", includeOtherIncome: "Count other verified income", otherIncomeWeightBps: "Share of other income counted (%)", requireBureau: "Credit bureau report required", minBureauScore: "Minimum bureau score", requireStatement: "Bank statement required", requireGuarantor: "Guarantor required", manualApproval: "Always send to an underwriter", returningCustomersOnly: "Returning customers only", approvedEmployersOnly: "Participating employers only", offerValidityHours: "Offer valid for (hours)", graceDays: "Grace period (days)", earlySettlement: "Interest on early settlement",
  maxActiveLoans: "Active Paratus loans allowed", maxOverdueFacilities: "Overdue loans elsewhere allowed", maxFacilityDaysPastDue: "Days late elsewhere allowed", undeclaredMaterialityKobo: "Undeclared repayments that trigger review", reconciliationToleranceBps: "Difference tolerated between sources (%)", autoApproveMinScore: "Score for automatic approval", manualReviewMinScore: "Score for manual review", autoApproveLimitKobo: "Largest automatic approval", statementMonths: "Statement months requested", minSalaryCredits: "Salary months needed", incomeVarianceBps: "Declared salary may exceed verified by (%)", allocationOrder: "Payments are applied to", dueDateConvention: "Due dates on non-working days", arrearsBands: "Arrears bands (days)", autoReleaseMaxKobo: "Release payouts automatically up to", reminderDaysBefore: "Reminder days before due date",
};
const ENUMS: Record<string, Record<string, string>> = {
  repayment: { BULLET: "One payment at the end", MONTHLY: "Monthly", BIWEEKLY: "Every two weeks", WEEKLY: "Weekly" }, interestModel: { ZERO: "No interest", FLAT: "Flat, percent a month", REDUCING: "Reducing balance, percent a month", DAILY: "Percent a day" }, earlySettlement: { PRO_RATA: "Only interest accrued so far", FULL_INTEREST: "Full contract interest" }, dueDateConvention: { NEXT_BUSINESS_DAY: "Next working day", PREVIOUS_BUSINESS_DAY: "Previous working day", UNADJUSTED: "Keep the date" }, type: { FIXED: "Fixed amount", PERCENT: "Percent of the loan" }, timing: { DEDUCTED: "Taken from the payout", WITH_REPAYMENT: "Paid with repayments" },
};
const HINTS: Record<string, string> = { terms: "Separate with commas. 14D is 14 days, 3M is 3 months.", allocationOrder: "FEES, INTEREST and PRINCIPAL, first to last.", minBureauScore: "Leave empty for no minimum.", autoReleaseMaxKobo: "At ₦0 every payout needs a second person." };
/** Stored JSON has no reliable key order, so forms follow the order the labels are listed in. */
const place = (k: string) => { const i = Object.keys(LABELS).indexOf(k); return i < 0 ? 999 : i; };
const nice = (k: string) => LABELS[k] ?? k.replace(/Kobo$|Bps$/, "").replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c: string) => ` ${c.toLowerCase()}`) + (k.endsWith("Bps") ? " (%)" : "");
const lists = (k: string, text: string): Json => text.split(",").map((s) => s.trim()).filter(Boolean).map((s) => (/^(arrearsBands|reminderDaysBefore)$/.test(k) ? Number(s) : s.toUpperCase()));

/** Edits a validated configuration object and sends it for a second person to approve. */
export function ConfigEditor({ value, action, method = "PATCH", kind, settingKey, meta }: { value: Obj; action: string; method?: "PATCH" | "POST"; kind: "product" | "policy" | "setting"; settingKey?: string; meta?: { name: string; description: string; active: boolean } }) {
  const router = useRouter();
  const [v, setV] = useState<Obj>(value);
  const [m, setM] = useState(meta);
  const [text, setText] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<{ tone: "good" | "bad"; text: string }>();
  const [busy, setBusy] = useState(false);
  const field = (o: Obj, k: string, path: string, set: (x: Json) => void) => {
    const x = o[k], id = `cfg-${kind}-${settingKey ?? ""}-${path}`, error = errors[path] ?? errors[`config.${path}`];
    if (k === "allowedEmployment") return <fieldset key={k} className="sm:col-span-2"><legend className="mb-2 font-medium text-ink">{nice(k)}</legend><div className="grid gap-2 sm:grid-cols-2">{Object.entries(EMPLOYMENT_STATUS).map(([e, l]) => <label key={e} className="flex items-center gap-2.5"><input type="checkbox" className="size-4 accent-brand" checked={(x as string[]).includes(e)} onChange={(ev) => set(ev.target.checked ? [...(x as string[]), e] : (x as string[]).filter((y) => y !== e))} />{l}</label>)}</div></fieldset>;
    if (typeof x === "boolean") return <label key={k} className="flex min-h-11 items-center gap-2.5 self-end text-ink"><input type="checkbox" className="size-4 accent-brand" checked={x} onChange={(e) => set(e.target.checked)} />{nice(k)}</label>;
    const isBps = k.endsWith("Bps") || (k === "value" && o.type === "PERCENT");
    const isMoney = k.endsWith("Kobo") || (k === "value" && o.type === "FIXED");
    return (
      <div key={k}><label htmlFor={id} className="mb-1.5 block text-[15px] font-medium text-ink">{k === "value" ? (isBps ? "Percent" : "Amount") : k === "capKobo" ? "Maximum charge" : nice(k)}</label>
        {ENUMS[k] ? <select id={id} className="control" value={String(x)} onChange={(e) => set(e.target.value)}>{Object.entries(ENUMS[k]).map(([a, b]) => <option key={a} value={a}>{b}</option>)}</select>
          : isMoney ? <MoneyInput id={id} value={x === null ? undefined : Number(x) / 100} onChange={(n) => set(n === undefined ? (k === "capKobo" ? null : 0) : Math.round(n * 100))} />
          : isBps ? <input id={id} type="number" step="0.01" min={0} className="control" value={Number(x) / 100} onChange={(e) => set(Math.round(Number(e.target.value) * 100))} />
          : Array.isArray(x) ? <input id={id} className="control" value={text[path] ?? x.join(", ")} onChange={(e) => { setText({ ...text, [path]: e.target.value }); set(lists(k, e.target.value)); }} />
          : typeof x === "number" || k === "minBureauScore" ? <input id={id} type="number" step="any" className="control" value={x === null ? "" : Number(x)} onChange={(e) => set(e.target.value === "" && k === "minBureauScore" ? null : Number(e.target.value))} />
          : <input id={id} className="control" value={String(x ?? "")} onChange={(e) => set(e.target.value)} />}
        {HINTS[k] && <p className="mt-1 text-sm text-muted">{HINTS[k]}</p>}{error && <p role="alert" className="mt-1 text-sm font-medium text-brand">{error}</p>}
      </div>
    );
  };
  const fees = (v.fees ?? []) as Obj[];
  async function send() {
    setBusy(true); setState(undefined); setErrors({});
    try {
      await api(method, action, kind === "setting" ? { type: "SETTING_CHANGE", payload: { key: settingKey, value: v }, reason } : { ...m, config: v, reason });
      setState({ tone: "good", text: "Sent for approval. It takes effect once someone else approves it." }); setReason(""); router.refresh();
    } catch (e) { const f = e instanceof ApiError ? e.fields : undefined; setErrors((f ?? {}) as Record<string, string>); setState({ tone: "bad", text: (e as Error).message }); } finally { setBusy(false); }
  }
  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {m && <div className="grid gap-4 sm:grid-cols-2"><div><label htmlFor="cfg-name" className="mb-1.5 block text-[15px] font-medium text-ink">Name</label><input id="cfg-name" className="control" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></div><label className="flex min-h-11 items-center gap-2.5 self-end text-ink"><input type="checkbox" className="size-4 accent-brand" checked={m.active} onChange={(e) => setM({ ...m, active: e.target.checked })} />Offered to customers</label><div className="sm:col-span-2"><label htmlFor="cfg-desc" className="mb-1.5 block text-[15px] font-medium text-ink">Description</label><textarea id="cfg-desc" rows={2} className="control" value={m.description} onChange={(e) => setM({ ...m, description: e.target.value })} /></div></div>}
      <div className="grid gap-4 sm:grid-cols-2">{Object.keys(v).sort((a, b) => place(a) - place(b)).filter((k) => k !== "fees" && (typeof v[k] !== "object" || Array.isArray(v[k]) || v[k] === null)).map((k) => field(v, k, k, (x) => setV({ ...v, [k]: x })))}</div>
      {v.weights && <fieldset><legend className="mb-3 font-semibold text-ink">Score weights, which must total 100</legend><div className="grid gap-4 sm:grid-cols-3">{Object.keys(v.weights as Obj).map((k) => field(v.weights as Obj, k, `weights.${k}`, (x) => setV({ ...v, weights: { ...(v.weights as Obj), [k]: x } })))}</div>{errors.weights && <p role="alert" className="mt-1 text-sm text-brand">{errors.weights}</p>}</fieldset>}
      {kind === "product" && <fieldset className="space-y-4"><legend className="font-semibold text-ink">Fees</legend>{fees.map((f, i) => { const set = (k: string) => (x: Json) => setV({ ...v, fees: fees.map((g, j) => (j === i ? { ...g, [k]: x } : g)) }); return <div key={i} className="grid gap-4 rounded-xl bg-mist p-4 sm:grid-cols-3">{["label", "type", "value", "capKobo", "timing"].map((k) => field(f, k, `fees.${i}.${k}`, set(k)))}<Button type="button" variant="ghost" className="self-end" onClick={() => setV({ ...v, fees: fees.filter((_, j) => j !== i) })}>Remove fee</Button></div>; })}<Button type="button" variant="secondary" size="sm" onClick={() => setV({ ...v, fees: [...fees, { code: `FEE_${Date.now() % 100000}`, label: "", type: "FIXED", value: 0, capKobo: null, timing: "DEDUCTED" }] })}>Add a fee</Button></fieldset>}
      <div><label htmlFor={`why-${settingKey ?? kind}`} className="mb-1.5 block text-[15px] font-medium text-ink">Reason for the change</label><textarea id={`why-${settingKey ?? kind}`} rows={2} className="control" value={reason} onChange={(e) => setReason(e.target.value)} />{errors.reason && <p role="alert" className="mt-1 text-sm text-brand">{errors.reason}</p>}</div>
      {state && <Alert tone={state.tone} live>{state.text}</Alert>}
      <Button type="submit" loading={busy}>Send for approval</Button>
    </form>
  );
}
