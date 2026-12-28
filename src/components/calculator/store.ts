"use client";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { EligibilityResult } from "@/server/services/eligibility";

export interface Debt { key: string; lender_name: string; loan_type: string; outstanding_balance?: number; monthly_repayment?: number; next_repayment_date: string; repayment_frequency: string; loan_status: string }
export interface Values {
  employment_status: string; monthly_net_salary?: number; other_eligible_monthly_income?: number; salary_payment_frequency: string; next_salary_date: string; employer_type: string;
  hasLoans: "" | "yes" | "no"; debts: Debt[];
  product_code: string; requested_loan_amount?: number; repayment_duration: string; preferred_repayment_date: string; loan_purpose: string;
}
let n = 0;
export const newDebt = (): Debt => ({ key: `${Date.now()}-${n++}`, lender_name: "", loan_type: "", next_repayment_date: "", repayment_frequency: "MONTHLY", loan_status: "ACTIVE" });
const empty: Values = { employment_status: "", salary_payment_frequency: "MONTHLY", next_salary_date: "", employer_type: "", hasLoans: "", debts: [], product_code: "", repayment_duration: "", preferred_repayment_date: "", loan_purpose: "" };

interface State { step: number; values: Values; result: EligibilityResult | null; set(v: Partial<Values>): void; go(step: number): void; finish(r: EligibilityResult): void; edit(step?: number): void; reset(): void }
/** Kept in this tab only, so a refresh does not lose work and nothing remains when the tab closes. */
export const useCalculator = create<State>()(persist((set) => ({
  step: 0, values: empty, result: null,
  set: (v) => set((s) => ({ values: { ...s.values, ...v } })),
  go: (step) => set({ step }),
  finish: (result) => set({ result }),
  edit: (step = 0) => set({ result: null, step }),
  reset: () => set({ step: 0, values: empty, result: null }),
}), { name: "paratus-calculator", storage: createJSONStorage(() => sessionStorage), skipHydration: true }));
