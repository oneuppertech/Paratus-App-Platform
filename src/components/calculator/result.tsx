"use client";
import { CheckCircle2, CircleAlert, CircleMinus } from "lucide-react";
import { useState } from "react";
import { termLabel } from "@/domain/config";
import { naira, formatNaira } from "@/domain/money";
import { api } from "@/lib/client";
import { showDate } from "@/lib/format";
import type { EligibilityResult } from "@/server/services/eligibility";
import { Alert, Button, cn } from "../ui";
import { useRouter } from "next/navigation";
import { Gauge } from "./gauge";

const n = (v: number) => formatNaira(naira(v));
const LOOK = {
  WITHIN_THRESHOLD: { tone: "bg-good-soft", ink: "text-good", Icon: CheckCircle2, title: "Your indicative affordability assessment", cta: "Proceed to Application" },
  LIMITED_AFFORDABILITY: { tone: "bg-warn-soft", ink: "text-warn", Icon: CircleAlert, title: "You may qualify for a lower loan amount.", cta: "Proceed with Indicative Amount" },
  OUTSIDE_THRESHOLD: { tone: "bg-brand-soft", ink: "text-brand", Icon: CircleMinus, title: "Based on the information provided, your current repayment commitments exceed Paratus's affordability policy.", cta: "" },
  PRODUCT_CRITERIA_NOT_MET: { tone: "bg-warn-soft", ink: "text-warn", Icon: CircleAlert, title: "This loan may not suit your circumstances.", cta: "" },
} as const;

export function Result({ result: r, onEdit, onRecalculate, onAlternative, onExit }: { result: EligibilityResult; onEdit: () => void; onRecalculate: () => void; onAlternative: (code: string, term: string) => void; onExit: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const look = LOOK[r.eligibility_status];
  const offered = r.indicative_amount > 0;
  const proceed = async () => {
    setBusy(true);
    try { router.push((await api<{ next: string }>("POST", "/onboarding/start", { calculationId: r.calculation_id })).next); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  const rows: [string, string][] = [
    ["Monthly income counted", n(r.monthly_income)], ["Existing monthly repayments", n(r.existing_monthly_debt)], ["Repayments as a share of income now", `${r.current_dti_percentage}%`], ["Most we allow", `${r.maximum_dti_percentage}%`], ["Room left for repayments", `${n(r.available_monthly_repayment_capacity)} a month`],
    ...(offered ? ([["Share of income with this loan", `${r.projected_dti_percentage}%`]] as [string, string][]) : []),
  ];
  return (
    <section aria-labelledby="result-title" className="rise overflow-hidden rounded-2xl border border-line bg-white shadow-lift">
      <div className={cn("px-5 py-6 sm:px-7", look.tone)}>
        <div className="flex gap-3"><look.Icon aria-hidden className={cn("mt-0.5 size-6 shrink-0", look.ink)} /><h2 id="result-title" className="text-xl font-semibold leading-snug">{look.title}</h2></div>
        {offered && (
          <div className="mt-4 sm:pl-9">
            <p className="text-[15px] text-body">Indicative amount for {r.product_name}, over {termLabel(r.repayment_duration)}</p>
            <p className="tnum mt-1 text-4xl font-semibold tracking-tight text-ink sm:text-5xl">{n(r.indicative_amount)}</p>
            {r.indicative_amount < r.requested_loan_amount && <p className="mt-1.5 text-body">You asked for {n(r.requested_loan_amount)}, which would take repayments to {r.requested_dti_percentage}% of your income.</p>}
          </div>
        )}
        {r.eligibility_status === "OUTSIDE_THRESHOLD" && <p className="mt-3 text-body sm:pl-9">There is no room left for another repayment on this product right now. Check your figures are right, look at another product, or come back once a current loan is repaid.</p>}
        {r.criteria_notes.length > 0 && <ul className="mt-3 list-disc space-y-1 pl-9 text-body sm:pl-14">{r.criteria_notes.map((c) => <li key={c}>{c}</li>)}</ul>}
      </div>
      <div className="space-y-6 px-5 py-6 sm:px-7">
        {error && <Alert tone="bad" live>{error}</Alert>}
        <Gauge income={naira(r.monthly_income)} limitPercent={r.maximum_dti_percentage} existing={naira(r.existing_monthly_debt)} added={naira(offered ? r.estimated_monthly_repayment : 0)} />
        <dl>{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b border-line py-2.5 text-[15px]"><dt>{k}</dt><dd className="tnum font-medium text-ink">{v}</dd></div>)}</dl>
        {offered && (
          <div>
            <h3 className="mb-2 font-semibold">What it would cost</h3>
            <dl className="tnum text-[15px]">
              {([["You borrow", n(r.indicative_amount)], ["Estimated interest", n(r.estimated_interest)], ...r.fees.map((f) => [`${f.label}${f.deducted_from_disbursement ? ", taken from the payout" : ""}`, n(f.amount)]), ["You receive", n(r.estimated_net_disbursement)]] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1.5"><dt>{k}</dt><dd className="font-medium text-ink">{v}</dd></div>)}
              <div className="mt-1 flex justify-between gap-4 border-t border-ink py-2.5 text-base font-semibold text-ink"><dt>Total you repay</dt><dd>{n(r.total_estimated_repayment)}</dd></div>
            </dl>
            <details className="mt-3 rounded-xl border border-line px-4 py-3" open={r.estimated_schedule.length <= 3}>
              <summary className="font-medium text-ink">Estimated repayment schedule</summary>
              <table className="mt-3 w-full text-[15px]"><thead className="sr-only"><tr><th>Payment</th><th>Date</th><th>Amount</th></tr></thead><tbody>{r.estimated_schedule.map((x) => <tr key={x.number} className="border-t border-line"><td className="py-2">Payment {x.number}</td><td>{showDate(x.due_date)}</td><td className="text-right font-medium text-ink">{n(x.amount)}</td></tr>)}</tbody></table>
            </details>
          </div>
        )}
        {r.alternatives.length > 0 && (
          <div>
            <h3 className="mb-2 font-semibold">Other products that may fit</h3>
            <ul className="divide-y divide-line rounded-xl border border-line">{r.alternatives.map((a) => <li key={a.product_code} className="flex flex-wrap items-center justify-between gap-3 p-4"><span className="text-[15px]"><span className="block font-medium text-ink">{a.product_name}</span>up to {n(a.indicative_amount)} over {termLabel(a.repayment_duration)}</span><Button size="sm" variant="secondary" onClick={() => onAlternative(a.product_code, a.repayment_duration)}>Try this product</Button></li>)}</ul>
          </div>
        )}
        <p className="rounded-xl bg-mist p-4 text-sm">{r.disclaimer}</p>
        <div className="space-y-3">
          {look.cta && <Button size="lg" className="w-full" loading={busy} onClick={proceed}>{look.cta}</Button>}
          <div className="grid grid-cols-3 gap-2">
            <Button variant="secondary" size="sm" className="min-h-11" onClick={onRecalculate}>Recalculate</Button>
            <Button variant="secondary" size="sm" className="min-h-11" onClick={onEdit}>Edit Information</Button>
            <Button variant="ghost" size="sm" className="min-h-11" onClick={onExit}>Exit</Button>
          </div>
        </div>
      </div>
    </section>
  );
}
