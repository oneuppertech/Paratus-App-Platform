"use client";
import { useState } from "react";
import { formatNaira } from "@/domain/money";
import { ActionForm, type FieldSpec } from "./form";
import { Alert } from "./ui";

const CHOICES = { APPROVE: ["Approve", "APPROVE_"], DECLINE: ["Decline", "DECLINE_"], REQUEST_INFORMATION: ["Request information", "INFO_"], RECOMMEND: ["Add a recommendation", "RECOMMEND"], ESCALATE_COMPLIANCE: ["Refer to compliance", "REFER_"] } as const;
type Choice = keyof typeof CHOICES;
export function DecisionPanel({ id, canDecide, limitKobo, maxKobo, recommendedKobo, reasons }: { id: string; canDecide: boolean; limitKobo: number; maxKobo: number; recommendedKobo: number; reasons: Record<string, string> }) {
  const options = (Object.keys(CHOICES) as Choice[]).filter((k) => canDecide || !["APPROVE", "DECLINE"].includes(k));
  const [choice, setChoice] = useState<Choice>(options[0]);
  const codes = Object.entries(reasons).filter(([k]) => k.startsWith(CHOICES[choice][1])).map(([value, label]) => ({ value, label }));
  const fields: FieldSpec[] = [
    ...(choice === "APPROVE" ? [{ name: "amount", label: "Amount to approve", type: "money" as const, hint: `Policy allows up to ${formatNaira(maxKobo)}` }] : []),
    ...(choice === "REQUEST_INFORMATION" ? [{ name: "request", label: "What do you need from the customer?", type: "textarea" as const, rows: 3, hint: "The customer will read this" }] : []),
    ...(codes.length > 1 ? [{ name: "reasonCode", label: "Reason", type: "select" as const, options: codes }] : []), { name: "note", label: "Internal note", type: "textarea", rows: 3 },
  ];
  return (
    <div className="space-y-4">
      <label className="block"><span className="mb-1.5 block text-[15px] font-medium text-ink">Action</span><select className="control" value={choice} onChange={(e) => setChoice(e.target.value as Choice)}>{options.map((k) => <option key={k} value={k}>{CHOICES[k][0]}</option>)}</select></label>
      {choice === "APPROVE" && limitKobo < 0 && <Alert tone="warn">No approval limit has been confirmed for your role, so you cannot approve yet.</Alert>}
      {choice === "APPROVE" && limitKobo >= 0 && <p className="text-sm text-muted">Your approval limit is {formatNaira(limitKobo)}.</p>}
      {choice === "ESCALATE_COMPLIANCE" && <p className="text-sm text-muted">The customer is not told about a referral.</p>}
      <ActionForm key={choice} action={`/credit-assessment/${id}/decision`} submit={CHOICES[choice][0]} wideSubmit extra={{ decision: choice, ...(codes.length === 1 ? { reasonCode: codes[0].value } : {}) }} fields={fields} defaults={choice === "APPROVE" && recommendedKobo ? { amount: recommendedKobo / 100 } : undefined} confirm={choice === "DECLINE" ? "Decline this application? The customer will be told." : undefined} success="Saved." />
    </div>
  );
}
