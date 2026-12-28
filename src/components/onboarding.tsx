"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowRight, Plus, ShieldCheck, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { useFieldArray, useForm, useWatch, type FieldValues, type Resolver } from "react-hook-form";
import { LOAN_TYPES, OBLIGATION_STATUS, REPAYMENT_FREQUENCY } from "@/domain/config";
import { ApiError, api } from "@/lib/client";
import { NIGERIA, STATES } from "@/lib/nigeria";
import { obligationsSchema } from "@/lib/schemas";
import { ActionForm, FormField, optionsOf, type ActionFormProps, type FieldSpec, type Option } from "./form";
import { Alert, Button, LinkButton, buttonClass } from "./ui";

/** BVN and NIN checks. A failure never says which detail was wrong. */
export function VerifyIdentity({ kind, masked, sandbox }: { kind: "BVN" | "NIN"; masked: string; sandbox: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy?: boolean; error?: ApiError }>({});
  const run = async () => {
    setState({ busy: true });
    try { await api("POST", kind === "BVN" ? "/onboarding/verify-bvn" : "/onboarding/verify-nin"); router.push("/onboarding"); router.refresh(); } catch (e) { setState({ error: e as ApiError }); }
  };
  const mismatch = state.error?.code === "IDENTITY_NOT_CONFIRMED";
  return (
    <div className="space-y-5">
      {state.error && <Alert tone="bad" live>{state.error.message}</Alert>}
      <div className="flex items-center gap-4 rounded-xl border border-line p-4"><ShieldCheck aria-hidden className="size-7 text-brand" /><div><p className="text-sm text-muted">{kind === "BVN" ? "Bank Verification Number" : "National Identification Number"}</p><p className="tnum text-lg font-medium tracking-wider text-ink">{masked}</p></div></div>
      <p>{kind === "BVN" ? "We will compare your name and date of birth with your BVN record. This takes a few seconds." : "We will check that your NIN belongs to the same person as your verified BVN."}</p>
      <div className="flex flex-wrap gap-3">
        {mismatch && <LinkButton href="/onboarding/personal-information">Review my details</LinkButton>}
        <Button size={mismatch ? "md" : "lg"} variant={mismatch ? "secondary" : "primary"} loading={state.busy} onClick={run}>{state.busy ? "Checking" : state.error ? "Try again" : `Verify my ${kind}`}</Button>
      </div>
      {sandbox && <p className="text-sm text-muted">Testing? <Link className="underline" href="/sandbox">See the test identities</Link>.</p>}
    </div>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
export function VerifyPhone({ last4, otp, sandbox }: { last4: string; otp: { expiresAt: string; resendAt: string } | null; sandbox: boolean }) {
  const [live, setLive] = useState(otp);
  const [now, setNow] = useState<number | null>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  useEffect(() => { const tick = () => setNow(Date.now()); tick(); const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
  const left = (at?: string) => (at && now ? Math.max(0, Math.ceil((Date.parse(at) - now) / 1000)) : 0);
  const send = async () => {
    setState({ busy: true });
    try { setLive(await api<{ expiresAt: string; resendAt: string }>("POST", "/onboarding/send-otp")); setState({}); } catch (e) { setState({ error: (e as Error).message }); }
  };
  const wait = left(live?.resendAt);
  return (
    <div className="space-y-5">
      {state.error && <Alert tone="bad" live>{state.error}</Alert>}
      {!live ? (
        <><p>We will send a code to the number registered to your BVN, ending in <strong className="tnum text-ink">{last4}</strong>.</p><Button size="lg" loading={state.busy} onClick={send}>Send my code</Button></>
      ) : (
        <>
          <p>Enter the verification code sent to your registered telephone number.</p>
          <p className="rounded-xl bg-mist p-3.5 text-[15px]">We have sent a verification code to the telephone number ending in <strong className="tnum text-ink">{last4}</strong>. {left(live.expiresAt) > 0 ? <>It expires in <span className="tnum font-medium text-ink">{clock(left(live.expiresAt))}</span>.</> : now && "It has expired. Please ask for a new one."}</p>
          <ActionForm action="/onboarding/verify-otp" schema="otpSchema" submit="Verify Code" submitLook={{ size: "lg" }} then="/onboarding" fields={[{ name: "code", label: "Verification code", type: "digits", max: 8, autoComplete: "one-time-code" }]} footer={<Button variant="secondary" size="lg" loading={state.busy} disabled={wait > 0} onClick={send}>Resend Code{wait > 0 && <span className="tnum">({clock(wait)})</span>}</Button>} />
        </>
      )}
      <p className="text-[15px]">No access to this number? <Link href="/contact" className="font-medium text-brand underline underline-offset-3">Contact Support</Link></p>
      {sandbox && live && <p className="text-sm text-muted">Testing? Read the code in the <a className="underline" href="/sandbox#messages" target="_blank">sandbox inbox</a>.</p>}
    </div>
  );
}

export function VerifyEmail({ masked, sent: wasSent, sandbox }: { masked: string | null; sent: boolean; sandbox: boolean }) {
  const [sent, setSent] = useState<string | null>(wasSent ? masked : null);
  const [change, setChange] = useState(!masked);
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  const send = async () => { setState({ busy: true }); try { setSent((await api<{ maskedEmail: string }>("POST", "/onboarding/send-email-verification")).maskedEmail); setState({}); } catch (e) { setState({ error: (e as Error).message }); } };
  const note = sandbox && sent && <p className="text-sm text-muted">Testing? Open the link from the <a className="underline" href="/sandbox#messages" target="_blank">sandbox inbox</a>.</p>;
  if (sent && !change)
    return <div className="space-y-5">{state.error && <Alert tone="bad" live>{state.error}</Alert>}<Alert tone="good" title="Check your inbox">We sent a secure link to {sent}. Open it to verify your address and continue. You can close this page.</Alert><div className="flex flex-wrap gap-3"><Button variant="secondary" loading={state.busy} onClick={send}>Send again</Button><Button variant="ghost" onClick={() => setChange(true)}>Use a different email</Button></div>{note}</div>;
  if (!change)
    return <div className="space-y-5">{state.error && <Alert tone="bad" live>{state.error}</Alert>}<p>Is this still the best address for you?</p><p className="rounded-xl border border-line p-4 text-lg font-medium text-ink">{masked}</p><div className="flex flex-wrap gap-3"><Button size="lg" loading={state.busy} onClick={send}>Yes, send my link</Button><Button size="lg" variant="ghost" onClick={() => setChange(true)}>Use a different email</Button></div></div>;
  return <ActionForm action="/onboarding/send-email-verification" schema="emailCapture" submit="Send my link" submitLook={{ size: "lg" }} fields={[{ name: "email", label: "Email address", type: "email", autoComplete: "email" }, { name: "confirmEmail", label: "Confirm email address", type: "email" }]} onDone={(r) => { setSent(String(r.maskedEmail)); setChange(false); }} />;
}

/** Address form whose local government list follows the chosen state. */
export function AddressForm({ genderRequired, originRequired, defaults, ...rest }: { genderRequired: boolean; originRequired: boolean; defaults?: FieldValues } & Pick<ActionFormProps, "submit" | "then" | "success" | "footer">) {
  const [state, setState] = useState<string>(defaults?.state ?? "");
  const plain = (xs: readonly string[]): Option[] => xs.map((x) => ({ value: x, label: x }));
  const fields: FieldSpec[] = [
    { name: "line1", label: "Street address", autoComplete: "address-line1" }, { name: "city", label: "City or town", half: true, autoComplete: "address-level2" }, { name: "postalCode", label: "Postal code", type: "digits", max: 6, optional: true, half: true, autoComplete: "postal-code" },
    { name: "state", label: "State", type: "select", options: plain(STATES), half: true }, { name: "lga", label: "Local government area", type: "select", options: plain(NIGERIA[state] ?? []), half: true, hint: state ? undefined : "Choose a state first" },
    { name: "residentialStatus", label: "Do you own or rent?", type: "select", optional: true, half: true, options: plain(["Own", "Rent", "Family home", "Employer housing"]) }, { name: "monthsAtAddress", label: "Months at this address", type: "number", optional: true, half: true },
    { name: "gender", label: "Gender", type: "select", optional: !genderRequired, half: true, options: plain(["Female", "Male", "Prefer not to say"]) }, { name: "maritalStatus", label: "Marital status", type: "select", optional: true, half: true, options: plain(["Single", "Married", "Divorced", "Widowed"]) },
    { name: "nationality", label: "Nationality", half: true }, { name: "stateOfOrigin", label: "State of origin", type: "select", optional: !originRequired, half: true, options: plain(STATES) },
  ];
  return <div onChange={(e) => { const t = e.target as unknown as HTMLSelectElement; if (t.name === "state") setState(t.value); }}><ActionForm action="/onboarding/address" schema="addressSchema" fields={fields} defaults={{ nationality: "Nigerian", ...defaults }} submitLook={{ size: "lg" }} {...rest} /></div>;
}

export function ObligationsForm({ defaults }: { defaults: { hasLoans: string; loans: FieldValues[] } }) {
  const router = useRouter();
  const id = useId();
  const [error, setError] = useState("");
  const blank = { lenderName: "", loanType: "", frequency: "MONTHLY", status: "ACTIVE", nextRepaymentDate: "", maturityDate: "" };
  const form = useForm<FieldValues>({
    defaultValues: defaults,
    resolver: (async (v: FieldValues, c: unknown, o: unknown) => {
      const r = await (zodResolver(obligationsSchema) as unknown as Resolver<FieldValues>)({ hasLoans: v.hasLoans === "yes" ? true : v.hasLoans === "no" ? false : undefined, loans: v.hasLoans === "yes" ? v.loans : [] }, c as never, o as never);
      return Object.keys(r.errors).length ? { values: {}, errors: r.errors } : { values: v, errors: {} };
    }) as Resolver<FieldValues>,
  });
  const { fields, append, remove } = useFieldArray({ control: form.control, name: "loans" });
  const has = useWatch({ control: form.control, name: "hasLoans" });
  useEffect(() => { if (has === "yes" && !form.getValues("loans").length) append(blank, { shouldFocus: false }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [has]);
  const clean = (l: FieldValues) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== "" && v !== undefined && v !== null));
  const send = form.handleSubmit(async (v) => {
    setError("");
    try { await api("POST", "/onboarding/existing-loans", { hasLoans: v.hasLoans === "yes", loans: v.hasLoans === "yes" ? v.loans.map(clean) : [] }); router.push("/onboarding"); router.refresh(); }
    catch (e) { const x = e as ApiError; for (const [k, message] of Object.entries(x.fields)) form.setError(k, { message }); setError(x.message); }
  });
  return (
    <form onSubmit={send} noValidate className="space-y-5">
      {error && <Alert tone="bad" live>{error}</Alert>}
      <FormField form={form} prefix={id} f={{ name: "hasLoans", type: "radio", label: "Do you have any outstanding loans or credit with other lenders?", options: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] }} />
      {has === "yes" && <p className="text-[15px]">Please list all of them. We compare this with your credit report, so a complete list helps us decide faster.</p>}
      {has === "yes" && fields.map((row, i) => (
        <fieldset key={row.id} className="rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold text-ink">Loan {i + 1}</legend>
          <div className="grid gap-4 sm:grid-cols-2">{([
            { name: "lenderName", label: "Lender", half: true }, { name: "loanType", label: "Loan type", type: "select", options: optionsOf(LOAN_TYPES), half: true }, { name: "outstanding", label: "Outstanding balance", type: "money", half: true }, { name: "originalAmount", label: "Original amount", type: "money", optional: true, half: true },
            { name: "repayment", label: "Repayment amount", type: "money", half: true }, { name: "frequency", label: "How often", type: "select", options: optionsOf(REPAYMENT_FREQUENCY), half: true }, { name: "status", label: "Loan status", type: "select", options: optionsOf(OBLIGATION_STATUS), half: true }, { name: "nextRepaymentDate", label: "Next repayment date", type: "date", optional: true, half: true }, { name: "maturityDate", label: "Final repayment date", type: "date", optional: true, half: true },
          ] as FieldSpec[]).map((f) => <FormField key={f.name} form={form} prefix={id} f={{ ...f, name: `loans.${i}.${f.name}` }} />)}</div>
          <Button variant="ghost" size="sm" className="-ml-3 mt-3 text-muted" onClick={() => remove(i)}><Trash2 aria-hidden className="size-4" />Remove loan {i + 1}</Button>
        </fieldset>
      ))}
      {has === "yes" && <Button variant="secondary" size="sm" onClick={() => append(blank)}><Plus aria-hidden className="size-4" />Add another loan</Button>}
      <div><Button type="submit" size="lg" loading={form.formState.isSubmitting}>Save and continue<ArrowRight aria-hidden className="size-4" /></Button></div>
    </form>
  );
}

/** Uploads one file at a time and lists the result on refresh. */
export function Upload({ categories, fixed, label = "Upload document", onDone }: { categories: Option[]; fixed?: string; label?: string; onDone?: (id: string) => void }) {
  const router = useRouter();
  const id = useId();
  const [category, setCategory] = useState(fixed ?? "");
  const [state, setState] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  const pick = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    if (!file) return;
    const data = new FormData();
    data.set("file", file);
    data.set("category", category);
    setState({ busy: true });
    try { const r = await api<{ id: string }>("POST", "/documents", data); setState({ ok: `${file.name} uploaded` }); onDone?.(r.id); router.refresh(); } catch (e) { setState({ error: (e as Error).message }); }
    input.value = "";
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        {!fixed && <div className="min-w-56 flex-1"><label htmlFor={`${id}c`} className="mb-1.5 block text-[15px] font-medium text-ink">Document type</label><select id={`${id}c`} className="control" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Choose</option>{categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>}
        <label className={buttonClass({ variant: "secondary" }, `relative min-h-12 has-focus-visible:ring-3 has-focus-visible:ring-brand/30 ${!category || state.busy ? "pointer-events-none opacity-55" : ""}`)}>
          {state.busy ? "Uploading" : label}<input type="file" className="absolute inset-0 cursor-pointer opacity-0" disabled={!category || state.busy} accept={category === "BANK_STATEMENT" ? ".pdf,.csv,application/pdf,text/csv" : ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"} onChange={(e) => pick(e.target)} />
        </label>
      </div>
      <p className="text-sm text-muted">PDF, JPG or PNG, up to 8 MB. Bank statements can also be CSV.</p>
      {state.error && <p role="alert" className="text-sm font-medium text-brand">{state.error}</p>}
      {state.ok && <p role="status" className="text-sm font-medium text-good">{state.ok}</p>}
    </div>
  );
}
