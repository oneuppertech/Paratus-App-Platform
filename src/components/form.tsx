"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Controller, useForm, type FieldValues, type Resolver, type UseFormReturn } from "react-hook-form";
import type { z } from "zod";
import { ApiError, api } from "@/lib/client";
import * as schemas from "@/lib/schemas";
import { Alert, Button, cn, type ButtonLook } from "./ui";

export type Option = { value: string; label: string };
export const optionsOf = (o: Record<string, string>): Option[] => Object.entries(o).map(([value, label]) => ({ value, label }));

export interface FieldSpec {
  name: string; label: string; hint?: string; optional?: boolean; half?: boolean;
  type?: "text" | "email" | "tel" | "date" | "password" | "digits" | "secret-digits" | "money" | "number" | "select" | "textarea" | "check" | "checks" | "radio" | "hidden";
  options?: Option[]; placeholder?: string; autoComplete?: string; max?: number; min?: string; maxDate?: string; step?: number; suffix?: string; rows?: number;
  /** Show only when another field has this value. */
  when?: { field: string; is: unknown };
}

// ── Single controls ──
const group = (v: string) => { const [a, b] = v.split("."); return a.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (b === undefined ? "" : `.${b}`); };
/** Naira with thousands separators as you type. Reports a number, or undefined when empty. */
export function MoneyInput({ value, onChange, className, ...p }: { value: number | undefined; onChange: (n: number | undefined) => void; className?: string } & Omit<React.ComponentProps<"input">, "value" | "onChange">) {
  const [text, setText] = useState(value === undefined ? "" : String(value));
  const shown = text !== "" && Number(text) === value ? text : value === undefined ? "" : String(value);
  return (
    <div className="relative">
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-muted">₦</span>
      <input {...p} type="text" inputMode="decimal" autoComplete="off" value={group(shown)} className={cn("control tnum pl-8", className)}
        onChange={(e) => { const t = e.target.value.replace(/[^\d.]/g, "").replace(/^0+(?=\d)/, "").replace(/(\..*)\./g, "$1").replace(/(\.\d{2}).+/, "$1"); setText(t); onChange(t === "" || t === "." ? undefined : Number(t)); }} />
    </div>
  );
}
function Secret({ className, ...p }: React.ComponentProps<"input">) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input {...p} type={show ? "text" : "password"} className={cn("control pr-12", className)} />
      <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide" : "Show"} className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-[10px] text-muted hover:text-ink">{show ? <EyeOff aria-hidden className="size-5" /> : <Eye aria-hidden className="size-5" />}</button>
    </div>
  );
}
export function FieldShell({ id, label, hint, error, optional, children, className }: { id: string; label: ReactNode; hint?: ReactNode; error?: string; optional?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[15px] font-medium text-ink">{label}{optional && <span className="font-normal text-muted"> (optional)</span>}</label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-brand">{error}</p>}
    </div>
  );
}

export function FormField({ f, form, prefix }: { f: FieldSpec; form: UseFormReturn<FieldValues>; prefix: string }) {
  const id = `${prefix}-${f.name}`;
  const visible = !f.when || form.watch(f.when.field) === f.when.is;
  if (!visible || f.type === "hidden") return null;
  const error = f.name.split(".").reduce<unknown>((e, k) => (e as Record<string, unknown> | undefined)?.[k], form.formState.errors) as { message?: string } | undefined;
  const described = { id, "aria-invalid": error ? true : undefined, "aria-describedby": error ? `${id}-error` : f.hint ? `${id}-hint` : undefined } as const;
  const wrap = f.half ? "sm:col-span-1" : "sm:col-span-2";

  if (f.type === "check")
    return (
      <div className={wrap}>
        <label className="flex items-start gap-3 rounded-xl border border-line p-3.5 text-[15px] has-checked:border-brand-line has-checked:bg-brand-soft/50">
          <input type="checkbox" {...described} {...form.register(f.name)} className="mt-0.5 size-5 shrink-0" /><span className="text-ink">{f.label}{f.hint && <span id={`${id}-hint`} className="mt-0.5 block text-sm text-muted">{f.hint}</span>}</span>
        </label>
        {error && <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-brand">{error.message}</p>}
      </div>
    );
  if (f.type === "radio" || f.type === "checks")
    return (
      <fieldset className={wrap}>
        <legend className="mb-1.5 text-[15px] font-medium text-ink">{f.label}</legend>
        <div className={cn("grid gap-2", f.type === "radio" && (f.options?.length ?? 0) <= 2 && "grid-cols-2", f.type === "checks" && "sm:grid-cols-2")}>
          {f.options?.map((o) => (
            <label key={o.value} className="flex min-h-12 items-center gap-3 rounded-[10px] border border-[#cfc8c8] px-3.5 py-2.5 text-[15px] text-ink has-checked:border-brand has-checked:bg-brand-soft/60 has-focus-visible:ring-3 has-focus-visible:ring-brand/20">
              <input type={f.type === "radio" ? "radio" : "checkbox"} value={o.value} {...form.register(f.name)} className="size-4 shrink-0" />{o.label}
            </label>
          ))}
        </div>
        {f.hint && <p className="mt-1.5 text-sm text-muted">{f.hint}</p>}
        {error && <p id={`${id}-error`} className="mt-1.5 text-sm font-medium text-brand">{error.message}</p>}
      </fieldset>
    );

  let control: ReactNode;
  if (f.type === "money") control = <Controller name={f.name} control={form.control} render={({ field }) => <MoneyInput {...described} value={field.value} onChange={field.onChange} onBlur={field.onBlur} ref={field.ref} name={f.name} />} />;
  else if (f.type === "select") control = <select {...described} {...form.register(f.name)} className="control"><option value="">Choose</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  else if (f.type === "textarea") control = <textarea {...described} {...form.register(f.name)} rows={f.rows ?? 4} placeholder={f.placeholder} className="control py-3" />;
  else if (f.type === "password") control = <Secret {...described} {...form.register(f.name)} autoComplete={f.autoComplete} />;
  else if (f.type === "secret-digits") control = <Secret {...described} {...form.register(f.name)} inputMode="numeric" maxLength={f.max} autoComplete="off" className="tnum tracking-widest" />;
  else if (f.type === "number") control = <div className="relative"><input {...described} type="number" inputMode="decimal" step={f.step ?? 1} {...form.register(f.name, { setValueAs: (v) => (v === "" || v === null || v === undefined ? undefined : Number(v)) })} className="control tnum" />{f.suffix && <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-muted">{f.suffix}</span>}</div>;
  else control = <input {...described} type={f.type === "digits" ? "text" : (f.type ?? "text")} inputMode={f.type === "digits" ? "numeric" : f.type === "tel" ? "tel" : undefined} maxLength={f.max} min={f.min} max={f.maxDate} placeholder={f.placeholder} autoComplete={f.autoComplete ?? "off"} {...form.register(f.name)} className={cn("control", f.type === "digits" && "tnum")} />;
  return <FieldShell id={id} label={f.label} hint={f.hint} optional={f.optional} error={error?.message} className={wrap}>{control}</FieldShell>;
}

// ── Whole forms ──
export type SchemaKey = { [K in keyof typeof schemas]: (typeof schemas)[K] extends z.ZodType ? K : never }[keyof typeof schemas];
type Result = Record<string, unknown> & { next?: string };
export interface ActionFormProps {
  method?: "POST" | "PATCH"; action: string; fields: FieldSpec[]; schema?: SchemaKey; defaults?: FieldValues; submit: string; submitLook?: ButtonLook; wideSubmit?: boolean;
  /** Where to go afterwards: a path, or "stay" to refresh this page. The API can also return `next`. */
  then?: string; success?: string; resetAfter?: boolean;
  /** Fixed values sent along, optionally nested under `wrap` (used for approval payloads). */
  extra?: Record<string, unknown>; wrap?: string; top?: string[];
  onDone?: (r: Result) => void; children?: ReactNode; footer?: ReactNode; confirm?: string;
  /** Turns a naira field into kobo under another name, for payloads that store kobo. */
  koboFields?: Record<string, string>;
  /** Include `extra` when validating, for schemas that need the fixed values too. */
  validateExtra?: boolean;
  /** A follow-up call. Returns where to go next. */
  after?: (r: Result) => Promise<string>;
}
/** Renders fields, validates in the browser with the API's own schema, sends, and shows field errors from the server. */
export function ActionForm(p: ActionFormProps) {
  const router = useRouter();
  const prefix = useId();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const alertRef = useRef<HTMLDivElement>(null);
  const form = useForm<FieldValues>({
    defaultValues: { ...Object.fromEntries(p.fields.map((f) => [f.name, f.type === "check" ? false : f.type === "checks" ? [] : f.type === "money" || f.type === "number" ? undefined : ""])), ...p.defaults },
    // The schema transforms amounts, so it only validates here; the raw values are what we send.
    resolver: p.schema ? ((v: FieldValues, c: unknown, o: unknown) => (zodResolver(schemas[p.schema!] as never, undefined, { raw: true }) as unknown as Resolver<FieldValues>)(p.validateExtra ? { ...p.extra, ...v } : v, c as never, o as never)) as Resolver<FieldValues> : undefined,
  });
  useEffect(() => { if (error) alertRef.current?.focus(); }, [error]);

  const send = form.handleSubmit(async (values) => {
    if (p.confirm && !window.confirm(p.confirm)) return;
    setError(null);
    setDone(false);
    const clean = Object.fromEntries(Object.entries(values).filter(([k, v]) => { const f = p.fields.find((x) => x.name === k); return v !== undefined && (!f || !f.when || values[f.when.field] === f.when.is) && !(v === "" && (f?.optional || f?.type === "select" || f?.type === "date")); }));
    for (const [from, to] of Object.entries(p.koboFields ?? {})) if (clean[from] !== undefined) { clean[to] = Math.round(Number(clean[from]) * 100); delete clean[from]; }
    const top = Object.fromEntries((p.top ?? []).map((k) => [k, clean[k]]));
    const body = p.wrap ? { ...top, ...p.extra, [p.wrap]: { ...((p.extra?.[p.wrap] as object) ?? {}), ...Object.fromEntries(Object.entries(clean).filter(([k]) => !p.top?.includes(k))) } } : { ...p.extra, ...clean };
    try {
      const r = await api<Result>(p.method ?? "POST", p.action, body);
      p.onDone?.(r);
      if (p.resetAfter) form.reset();
      const to = p.after ? await p.after(r) : r.next ?? (p.then === "stay" ? undefined : p.then);
      if (to) { router.push(to); router.refresh(); } else { setDone(true); router.refresh(); }
    } catch (e) {
      const err = e as ApiError;
      let first = true;
      for (const [k, message] of Object.entries(err.fields ?? {})) { form.setError(k.replace(/^payload\.|^value\./, ""), { message }, { shouldFocus: first }); first = false; }
      setError(err.message);
    }
  });
  return (
    <form onSubmit={send} noValidate className="space-y-5">
      {error && <div ref={alertRef} tabIndex={-1} className="rounded-xl outline-none"><Alert tone="bad" live>{error}</Alert></div>}
      {done && p.success && <Alert tone="good" live>{p.success}</Alert>}
      <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">{p.fields.map((f) => <FormField key={f.name} f={f} form={form} prefix={prefix} />)}</div>
      {p.children}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={form.formState.isSubmitting} {...p.submitLook} className={p.wideSubmit ? "w-full" : undefined}>{p.submit}</Button>
        {p.footer}
      </div>
    </form>
  );
}

/** A button that opens a form in a dialog. */
export function ActionDialog({ trigger, title, intro, look, ...p }: ActionFormProps & { trigger: ReactNode; title: string; intro?: ReactNode; look?: ButtonLook }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [round, setRound] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const id = useId();
  return (
    <>
      <Button {...look} onClick={() => { setNote(null); setRound((r) => r + 1); ref.current?.showModal(); }}>{trigger}</Button>
      {note && <span role="status" className="text-sm font-medium text-good">{note}</span>}
      <dialog ref={ref} aria-labelledby={id} className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl p-0 shadow-lift backdrop:bg-ink/45">
        <div className="max-h-[85dvh] overflow-y-auto p-5 text-left sm:p-7">
          <h2 id={id} className="text-xl font-semibold">{title}</h2>
          {intro && <div className="mt-1.5 text-muted">{intro}</div>}
          <div className="mt-5">{round > 0 && <ActionForm key={round} {...p} onDone={(r) => { p.onDone?.(r); setNote(p.success ?? "Saved"); ref.current?.close(); }} footer={<Button variant="ghost" onClick={() => ref.current?.close()}>Cancel</Button>} />}</div>
        </div>
      </dialog>
    </>
  );
}

/** One-click action with inline feedback. */
export function ActionButton({ action, method = "POST", body, then, confirm, success, children, className, onDone, ...look }: ButtonLook & { action: string; method?: "POST" | "PATCH"; body?: unknown; then?: string; confirm?: string; success?: string; children: ReactNode; className?: string; onDone?: (r: Result) => void }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy?: boolean; error?: string; ok?: string }>({});
  return (
    <span className={cn("inline-flex flex-col gap-1.5", className)}>
      <Button {...look} loading={state.busy} className={className} onClick={async () => {
        if (confirm && !window.confirm(confirm)) return;
        setState({ busy: true });
        try {
          const r = await api<Result>(method, action, body);
          onDone?.(r);
          setState({ ok: success });
          const to = r.next ?? then;
          if (to) router.push(to);
          router.refresh();
        } catch (e) { setState({ error: (e as Error).message }); }
      }}>{children}</Button>
      {state.error && <span role="alert" className="max-w-xs text-sm font-medium text-brand">{state.error}</span>}
      {state.ok && <span role="status" className="text-sm font-medium text-good">{state.ok}</span>}
    </span>
  );
}
