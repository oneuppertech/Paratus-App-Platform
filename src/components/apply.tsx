"use client";
import { useEffect, useMemo, useState } from "react";
import { LOAN_PURPOSES, termLabel, type ProductConfig } from "@/domain/config";
import { formatNaira, naira } from "@/domain/money";
import { priceLoan } from "@/domain/pricing";
import { api } from "@/lib/client";
import { useCalculator } from "./calculator/store";
import { ActionForm, optionsOf, type FieldSpec } from "./form";
import { Card } from "./ui";

interface Product { code: string; name: string; config: ProductConfig }
export function ApplyForm({ product, accounts, preset }: { product: Product; accounts: { value: string; label: string }[]; preset: { amount?: number; term?: string; purpose?: string } }) {
  const c = product.config;
  const [start, setStart] = useState<typeof preset | null>(null);
  const [live, setLive] = useState<{ amount?: number; term?: string }>({});
  // Carries the visitor's calculator answers into the application when they chose the same product.
  useEffect(() => { void Promise.resolve(useCalculator.persist.rehydrate()).then(() => { const v = useCalculator.getState().values; const s = v.product_code === product.code ? { amount: useCalculator.getState().result?.indicative_amount || v.requested_loan_amount, term: v.repayment_duration, purpose: v.loan_purpose } : preset; setStart(s); setLive(s); }); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const priced = useMemo(() => { const k = naira(live.amount ?? 0); return live.term && c.terms.includes(live.term) && k >= c.minAmountKobo && k <= c.maxAmountKobo ? priceLoan(c, k, live.term) : null; }, [live, c]);
  if (!start) return <p>Loading</p>;
  const fields: FieldSpec[] = [
    { name: "amount", label: "How much would you like?", type: "money", hint: `${formatNaira(c.minAmountKobo)} to ${formatNaira(c.maxAmountKobo)}, in steps of ${formatNaira(c.stepKobo)}`, half: true }, { name: "term", label: "Repay over", type: "select", options: c.terms.map((t) => ({ value: t, label: termLabel(t) })), half: true },
    { name: "purpose", label: "What is it for?", type: "select", options: optionsOf(LOAN_PURPOSES), half: true }, { name: "accountId", label: "Pay the loan into", type: "select", options: accounts, half: true },
    ...(c.repayment === "BULLET" ? [] : [{ name: "preferredRepaymentDate", label: "Preferred first repayment date", type: "date" as const, optional: true, hint: "Between 7 and 45 days from today. Leave blank to use your payday" }]),
    { name: "declaration", label: "My details, income and list of existing loans are accurate and complete", type: "check" },
  ];
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
      <Card onChange={(e) => { const t = e.target as unknown as HTMLInputElement; if (t.name === "amount") setLive((l) => ({ ...l, amount: Number(t.value.replaceAll(",", "")) || undefined })); if (t.name === "term") setLive((l) => ({ ...l, term: t.value })); }}>
        <ActionForm action="/loan-applications" schema="applicationSchema" extra={{ productCode: product.code }} validateExtra submit="Submit application" submitLook={{ size: "lg" }} fields={fields} defaults={{ amount: start.amount, term: c.terms.includes(start.term ?? "") ? start.term : c.terms.length === 1 ? c.terms[0] : "", purpose: start.purpose ?? "", accountId: accounts[0]?.value ?? "" }}
          after={async (r) => { await api("POST", `/loan-applications/${r.id}/submit`).catch(() => undefined); return `/dashboard/applications/${r.id}`; }} />
      </Card>
      <Card aria-live="polite"><h2 className="text-lg font-semibold">What it would cost</h2>{priced ? <dl className="tnum mt-3 text-[15px]">{([["You borrow", priced.principal], ["Interest", priced.interest], ...priced.fees.map((f) => [f.label + (f.timing === "DEDUCTED" ? ", taken from the payout" : ""), f.amount]), ["You receive", priced.netDisbursement], ["Total you repay", priced.totalRepayable]] as [string, number][]).map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-t border-line py-2.5 first:border-0"><dt>{k}</dt><dd className="font-medium text-ink">{formatNaira(v)}</dd></div>)}</dl> : <p className="mt-2">Choose an amount and duration to see the cost.</p>}<p className="mt-3 text-sm text-muted">An estimate. Your offer will show the exact dates and amounts.</p></Card>
    </div>
  );
}
