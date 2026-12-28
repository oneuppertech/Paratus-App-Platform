import { formatNaira } from "@/domain/money";
import { cn } from "@/components/ui";

const whole = (k: number) => formatNaira(Math.round(k / 100) * 100);
/** The affordability line: what already goes to lenders, what this loan adds, and where the limit sits. */
export function Gauge({ income, limitPercent, existing, added, compact }: { income: number; limitPercent: number; existing: number; added: number; compact?: boolean }) {
  const limit = Math.floor((income * limitPercent) / 100);
  const total = existing + added;
  const scale = Math.max(limit * 1.3, total * 1.06, 1);
  const pct = (n: number) => `${Math.min(100, (n / scale) * 100)}%`;
  const over = total > limit;
  const left = Math.max(0, limit - total);
  if (!income) return <div className="rounded-xl bg-mist px-4 py-3.5 text-[15px] text-muted">Enter your salary to see how much of it your loan repayments could take up.</div>;
  return (
    <div className={cn("rounded-xl bg-mist px-4", compact ? "py-3.5" : "py-4")}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 text-[15px]">
        <span className="font-medium text-ink">Loan repayments each month</span>
        <span className="tnum text-muted">Limit {whole(limit)}</span>
      </p>
      <div role="img" aria-label={`Existing repayments ${whole(existing)}, this loan ${whole(added)}, limit ${whole(limit)} a month, which is ${limitPercent}% of income.`} className="relative mt-3 h-5">
        <div className="absolute inset-y-1 inset-x-0 flex gap-0.5 overflow-hidden rounded-full bg-white ring-1 ring-line">
          <div className="bg-ink transition-[width] duration-300" style={{ width: pct(existing) }} />
          <div className="bg-brand transition-[width] duration-300" style={{ width: pct(added) }} />
        </div>
        <div className="absolute -inset-y-0.5 w-0.5 rounded bg-ink transition-[left] duration-300" style={{ left: pct(limit) }} />
      </div>
      <div className="tnum mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-body">
        <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-sm bg-ink" />Existing {whole(existing)}</span>
        <span className="flex items-center gap-1.5"><i aria-hidden className="size-2.5 rounded-sm bg-brand" />This loan {whole(added)}</span>
        <span className={cn("font-semibold sm:ml-auto", over ? "text-brand" : "text-good")}>{over ? `${whole(total - limit)} over the limit` : `${whole(left)} left`}</span>
      </div>
    </div>
  );
}
