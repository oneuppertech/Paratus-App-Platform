import clsx, { type ClassValue } from "clsx";
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, Info, XCircle } from "lucide-react";
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import { statusMeta, type Tone } from "@/lib/status";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

const VARIANTS = {
  primary: "bg-brand text-white hover:bg-brand-dark shadow-[0_1px_2px_rgb(122_4_8/0.35)]",
  secondary: "bg-white text-ink border border-[#cfc8c8] hover:border-ink",
  ghost: "text-ink hover:bg-mist",
  dark: "bg-ink text-white hover:bg-black",
} as const;
const SIZES = { sm: "min-h-9 px-3 text-sm rounded-lg", md: "min-h-11 px-5 text-[15px] rounded-[10px]", lg: "min-h-13 px-6 text-base rounded-xl" } as const;
export interface ButtonLook { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES }
export const buttonClass = ({ variant = "primary", size = "md" }: ButtonLook = {}, extra?: string) =>
  cn("inline-flex items-center justify-center gap-2 font-semibold transition-colors disabled:opacity-55 disabled:pointer-events-none text-center", VARIANTS[variant], SIZES[size], extra);

export function Button({ variant, size, className, loading, children, disabled, ...p }: ComponentProps<"button"> & ButtonLook & { loading?: boolean }) {
  return (
    <button type="button" {...p} disabled={disabled || loading} aria-busy={loading || undefined} className={buttonClass({ variant, size }, className)}>
      {loading && <span aria-hidden className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" />}
      {children}
    </button>
  );
}
export function LinkButton({ variant, size, className, ...p }: ComponentProps<typeof Link> & ButtonLook) {
  return <Link {...p} className={buttonClass({ variant, size }, className as string)} />;
}

export function Card({ className, ...p }: ComponentProps<"section">) {
  return <section {...p} className={cn("rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6", className)} />;
}
export function CardTitle({ children, action, note }: { children: ReactNode; action?: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-lg font-semibold">{children}</h2>{note && <p className="mt-0.5 text-sm text-muted">{note}</p>}</div>
      {action}
    </div>
  );
}

const TONES: Record<Tone, string> = { good: "bg-good-soft text-good", warn: "bg-warn-soft text-warn", bad: "bg-brand-soft text-brand", info: "bg-info-soft text-info", neutral: "bg-mist text-body" };
export function Badge({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[13px] font-medium", TONES[tone])}><span aria-hidden className="size-1.5 rounded-full bg-current" />{children}</span>;
}
export function Status({ value }: { value: string }) {
  const m = statusMeta(value);
  return <Badge tone={m.tone}>{m.label}</Badge>;
}

const ALERT_ICON = { good: CheckCircle2, warn: AlertTriangle, bad: XCircle, info: Info, neutral: Info };
export function Alert({ tone = "info", title, children, className, live }: { tone?: Tone; title?: ReactNode; children?: ReactNode; className?: string; live?: boolean }) {
  const Icon = ALERT_ICON[tone];
  return (
    <div role={live ? "alert" : undefined} className={cn("flex gap-3 rounded-xl p-4 text-[15px]", TONES[tone], className)}>
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 text-ink">{title && <p className="font-semibold">{title}</p>}{children && <div className={cn(title && "mt-0.5", "text-body")}>{children}</div>}</div>
    </div>
  );
}

export function PageHeader({ title, children, action, back }: { title: string; children?: ReactNode; action?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <header className="mb-6">
      {back && <Link href={back.href} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ChevronLeft aria-hidden className="size-4" />{back.label}</Link>}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0"><h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{title}</h1>{children && <div className="mt-1.5 max-w-2xl text-muted">{children}</div>}</div>
        {action && <div className="flex flex-wrap gap-2">{action}</div>}
      </div>
    </header>
  );
}
export function Stat({ label, value, note, href }: { label: string; value: ReactNode; note?: ReactNode; href?: string }) {
  return (
    <div className={cn("relative rounded-2xl border border-line bg-white p-5 shadow-card", href && "hover:border-[#a89f9f]")}>
      <dt className="text-sm text-muted">{href ? <Link href={href} className="after:absolute after:inset-0 after:rounded-2xl">{label}</Link> : label}</dt>
      <dd className="mt-1.5 text-2xl font-semibold tracking-tight text-ink">{value}</dd>
      {note && <dd className="mt-1 text-sm text-muted">{note}</dd>}
    </div>
  );
}
export function Details({ items, columns = 2 }: { items: [ReactNode, ReactNode][]; columns?: 1 | 2 | 3 }) {
  return (
    <dl className={cn("grid gap-x-8 gap-y-4", columns >= 2 && "sm:grid-cols-2", columns === 3 && "lg:grid-cols-3")}>
      {items.map(([k, v], i) => <div key={i} className="min-w-0"><dt className="text-sm text-muted">{k}</dt><dd className="mt-0.5 break-words font-medium text-ink">{v || v === 0 ? v : <span className="font-normal text-muted">Not provided</span>}</dd></div>)}
    </dl>
  );
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="rounded-xl border border-dashed border-[#d5cdcd] px-6 py-10 text-center"><p className="font-semibold text-ink">{title}</p>{children && <p className="mx-auto mt-1 max-w-md text-muted">{children}</p>}{action && <div className="mt-5 flex justify-center">{action}</div>}</div>;
}

export interface Column<T> { label: string; cell: (row: T) => ReactNode; right?: boolean; className?: string }
export function Table<T extends { id?: string | number }>({ rows, columns, empty = "Nothing here yet", caption }: { rows: T[]; columns: Column<T>[]; empty?: string; caption: string }) {
  if (!rows.length) return <Empty title={empty} />;
  return (
    <div className="-mx-5 overflow-x-auto sm:-mx-6" tabIndex={0} role="region" aria-label={caption}>
      <table className="w-full min-w-max border-collapse text-[15px]">
        <caption className="sr-only">{caption}</caption>
        <thead><tr className="border-b border-line text-left text-[13px] text-muted">{columns.map((c) => <th key={c.label} scope="col" className={cn("px-3 py-2.5 font-medium first:pl-5 last:pr-5 sm:first:pl-6 sm:last:pr-6", c.right && "text-right")}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={r.id ?? i} className="border-b border-line/70 last:border-0 hover:bg-mist/60">{columns.map((c) => <td key={c.label} className={cn("px-3 py-3 align-middle first:pl-5 last:pr-5 sm:first:pl-6 sm:last:pr-6", c.right && "text-right", c.className)}>{c.cell(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
export function Pager({ page, total, size, href }: { page: number; total: number; size: number; href: (page: number) => string }) {
  const last = Math.max(1, Math.ceil(total / size));
  if (last === 1) return <p className="mt-4 text-sm text-muted">{total} {total === 1 ? "record" : "records"}</p>;
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
      <span>Page {page} of {last} ({total} records)</span>
      <span className="flex gap-2">
        {page > 1 && <LinkButton href={href(page - 1)} variant="secondary" size="sm"><ChevronLeft aria-hidden className="size-4" />Previous</LinkButton>}
        {page < last && <LinkButton href={href(page + 1)} variant="secondary" size="sm">Next<ChevronRight aria-hidden className="size-4" /></LinkButton>}
      </span>
    </nav>
  );
}
export const TextLink = ({ className, ...p }: ComponentProps<typeof Link>) => <Link {...p} className={cn("font-medium text-brand underline decoration-brand/30 underline-offset-3 hover:decoration-brand", className as string)} />;
export const Logo = ({ dark, className }: { dark?: boolean; className?: string }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={dark ? "/logo-on-dark.svg" : "/logo.svg"} alt="Paratus" width={143} height={29} className={cn("h-7 w-auto", className)} />
);
