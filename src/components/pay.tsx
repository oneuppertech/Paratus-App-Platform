"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { formatNaira } from "@/domain/money";
import { ApiError, api } from "@/lib/client";
import { MoneyInput } from "./form";
import { Alert, Button, cn } from "./ui";

export function PayForm({ loanId, nextKobo, overdueKobo, settleKobo, savedKobo }: { loanId: string; nextKobo: number; overdueKobo: number; settleKobo: number; savedKobo: number }) {
  const router = useRouter();
  const options = [...(overdueKobo ? [{ id: "overdue", label: "Overdue amount", kobo: overdueKobo }] : []), ...(nextKobo && nextKobo !== overdueKobo ? [{ id: "next", label: "Next repayment", kobo: nextKobo }] : []), { id: "settle", label: "Settle in full today", kobo: settleKobo }, { id: "other", label: "Another amount", kobo: 0 }];
  const [choice, setChoice] = useState(options[0].id);
  const [other, setOther] = useState<number>();
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});
  // One key per attempt: pressing twice or retrying after a lost connection can never charge twice.
  const key = useRef("");
  const submit = async () => {
    const o = options.find((x) => x.id === choice)!;
    if (choice === "other" && !other) return setState({ error: "Enter the amount you would like to pay" });
    key.current ||= crypto.randomUUID();
    setState({ busy: true });
    try {
      const r = await api<{ checkoutUrl: string | null }>("POST", `/loans/${loanId}/repay`, { purpose: choice === "settle" ? "SETTLEMENT" : "REPAYMENT", method: "CARD", idempotencyKey: key.current, ...(choice === "settle" ? {} : { amount: choice === "other" ? other : o.kobo / 100 }) });
      if (r.checkoutUrl?.startsWith("/")) router.push(r.checkoutUrl); else if (r.checkoutUrl) window.location.assign(r.checkoutUrl); else router.push(`/dashboard/loans/${loanId}`);
    } catch (e) { const x = e as ApiError; if (x.code !== "OFFLINE") key.current = ""; setState({ error: Object.values(x.fields ?? {})[0] ?? x.message }); }
  };
  const change = (id: string) => { setChoice(id); key.current = ""; setState({}); };
  return (
    <div className="space-y-5">
      {state.error && <Alert tone="bad" live>{state.error}</Alert>}
      <fieldset className="space-y-2"><legend className="mb-2 font-medium text-ink">How much would you like to pay?</legend>
        {options.map((o) => <label key={o.id} className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 has-focus-visible:ring-3 has-focus-visible:ring-ink/15", choice === o.id ? "border-brand bg-brand-soft/50" : "border-line")}><input type="radio" name="amount" className="size-4" checked={choice === o.id} onChange={() => change(o.id)} /><span className="flex-1 text-ink">{o.label}{o.id === "settle" && savedKobo > 0 && <span className="block text-sm text-good">You save {formatNaira(savedKobo)} in interest</span>}</span>{o.kobo > 0 && <span className="tnum font-semibold text-ink">{formatNaira(o.kobo)}</span>}</label>)}
      </fieldset>
      {choice === "other" && <div><label htmlFor="pay-other" className="mb-1.5 block font-medium text-ink">Amount</label><MoneyInput id="pay-other" value={other} onChange={(n) => { setOther(n); key.current = ""; }} /></div>}
      <Button size="lg" className="w-full" loading={state.busy} onClick={submit}>Continue to payment</Button>
      <p className="text-sm text-muted">You will pay on our payment provider&apos;s secure page. We never see or store your card details.</p>
    </div>
  );
}
