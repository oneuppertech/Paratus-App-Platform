import type { ReactNode } from "react";
import Link from "next/link";
import { Button, cn } from "./ui";

/** Plain GET filters: shareable, bookmarkable and usable without scripts. */
export function Filters({ children, reset }: { children: ReactNode; reset: string }) {
  return <form method="get" className="mb-5 flex flex-wrap items-end gap-3">{children}<Button type="submit" variant="secondary">Apply</Button><Link href={reset} className="inline-flex min-h-11 items-center px-2 font-medium text-muted hover:text-ink">Clear</Link></form>;
}
export function Pick({ name, label, value, options, all = "All" }: { name: string; label: string; value?: string; options: { value: string; label: string }[]; all?: string }) {
  return <label className="block text-sm text-muted">{label}<select name={name} defaultValue={value ?? ""} className="control mt-1 min-h-11 max-w-60 text-[15px]"><option value="">{all}</option>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>;
}
export function Search({ value, label, name = "q", type = "search" }: { value?: string; label: string; name?: string; type?: string }) {
  return <label className="block text-sm text-muted">{label}<input type={type} name={name} defaultValue={value ?? ""} className="control mt-1 min-h-11 w-72 max-w-full text-[15px]" /></label>;
}
export function Tabs({ label, items }: { label: string; items: { href: string; label: string; on: boolean; count?: number }[] }) {
  return <nav aria-label={label} className="mb-5 flex gap-1 overflow-x-auto border-b border-line">{items.map((t) => <Link key={t.href} href={t.href} aria-current={t.on ? "page" : undefined} className={cn("-mb-px whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[15px]", t.on ? "border-brand font-semibold text-ink" : "border-transparent text-muted hover:text-ink")}>{t.label}{t.count !== undefined && <span className="tnum ml-1.5 text-muted">{t.count}</span>}</Link>)}</nav>;
}
export const qs = (base: string, p: Record<string, string | number | undefined>) => { const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)])).toString(); return s ? `${base}?${s}` : base; };
