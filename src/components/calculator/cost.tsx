"use client";
import { useId, useState } from "react";
import { termLabel } from "@/domain/config";
import { lagosToday } from "@/domain/dates";
import { formatNaira, formatPercent, naira } from "@/domain/money";
import { buildSchedule, effectiveAnnualRateBps, priceLoan } from "@/domain/pricing";
import { showDate } from "@/lib/format";
import type { EligibilityConfiguration } from "@/server/services/eligibility";
import { FieldShell, MoneyInput } from "../form";
import { LinkButton } from "../ui";

/** Prices any amount and term with the same function that prices real offers. */
export function CostCalculator({ products, applyHref }: { products: EligibilityConfiguration["products"]; applyHref: string }) {
  const id = useId();
  const [code, setCode] = useState(products[0]?.code ?? "");
  const product = products.find((p) => p.code === code) ?? products[0];
  const [amount, setAmount] = useState<number | undefined>(100_000);
  const [picked, setTerm] = useState("");
  if (!product) return <p>No loan products are open right now.</p>;
  const c = product.config;
  const term = c.terms.includes(picked) ? picked : c.terms.at(-1)!;
  const kobo = naira(amount ?? 0);
  const error = kobo < c.minAmountKobo || kobo > c.maxAmountKobo ? `Choose between ${formatNaira(c.minAmountKobo)} and ${formatNaira(c.maxAmountKobo)}` : undefined;
  const priced = error ? null : priceLoan(c, kobo, term);
  const today = lagosToday();
  const schedule = priced ? buildSchedule(c, priced, term, { startDate: today, convention: "NEXT_BUSINESS_DAY" }) : [];
  const apr = priced ? effectiveAnnualRateBps(priced.netDisbursement, today, schedule) : null;
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <div className="space-y-4 rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6">
        <FieldShell id={`${id}p`} label="Loan product" hint={product.description}><select id={`${id}p`} className="control" value={code} onChange={(e) => setCode(e.target.value)}>{products.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}</select></FieldShell>
        <FieldShell id={`${id}a`} label="Amount" error={error}><MoneyInput id={`${id}a`} aria-invalid={error ? true : undefined} value={amount} onChange={setAmount} /></FieldShell>
        <FieldShell id={`${id}t`} label="Repay over"><select id={`${id}t`} className="control" value={term} onChange={(e) => setTerm(e.target.value)}>{c.terms.map((t) => <option key={t} value={t}>{termLabel(t)}</option>)}</select></FieldShell>
      </div>
      <div aria-live="polite" className="rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6">
        {priced ? (
          <>
            <p>{schedule.length === 1 ? "One payment of" : `${schedule.length} payments of about`}</p>
            <p className="tnum text-4xl font-semibold tracking-tight text-ink">{formatNaira(schedule[0].total)}</p>
            <dl className="tnum mt-5 text-[15px]">{([["You borrow", formatNaira(kobo)], ["Interest", formatNaira(priced.interest)], ...priced.fees.map((f) => [f.label + (f.timing === "DEDUCTED" ? ", taken from the payout" : ""), formatNaira(f.amount)]), ["You receive", formatNaira(priced.netDisbursement)], ["Total you repay", formatNaira(priced.totalRepayable)], ...(apr ? [["Yearly cost of credit, all in", formatPercent(apr)]] : [])] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-t border-line py-2.5"><dt>{k}</dt><dd className="font-medium text-ink">{v}</dd></div>)}</dl>
            <details className="mt-3"><summary className="font-medium text-ink">Repayment dates if you started today</summary><table className="mt-2 w-full text-[15px]"><tbody>{schedule.map((s) => <tr key={s.number} className="border-t border-line"><td className="py-2">Payment {s.number}</td><td>{showDate(s.dueDate)}</td><td className="text-right font-medium text-ink">{formatNaira(s.total)}</td></tr>)}</tbody></table></details>
            <p className="mt-4 text-sm text-muted">An illustration, not an offer. Your own dates follow your payday.</p>
            <LinkButton href={applyHref} className="mt-4 w-full">Apply for a Loan</LinkButton>
          </>
        ) : <p>Enter an amount this product offers to see its cost.</p>}
      </div>
    </div>
  );
}
