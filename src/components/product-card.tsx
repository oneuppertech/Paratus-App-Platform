import { EMPLOYMENT_STATUS, termLabel, type ProductConfig } from "@/domain/config";
import { formatNaira } from "@/domain/money";
import { priceLoan } from "@/domain/pricing";
import { LinkButton } from "./ui";

export function rateText(c: ProductConfig): string {
  if (c.interestModel === "ZERO") return "No interest";
  if (c.interestModel === "DAILY") return `${c.ratePercent}% a day`;
  return `${c.ratePercent}% a month${c.repayment === "BULLET" ? "" : c.interestModel === "FLAT" ? ", flat" : ", on the reducing balance"}`;
}
export const feeText = (c: ProductConfig) => c.fees.map((f) => `${f.label}: ${f.type === "FIXED" ? formatNaira(f.value) : `${f.value / 100}%${f.capKobo ? `, up to ${formatNaira(f.capKobo)}` : ""}`}`).join("; ") || "No fees";
export function ProductCard({ name, description, config: c, href }: { name: string; description: string; config: ProductConfig; href: string }) {
  const example = Math.min(c.maxAmountKobo, Math.max(c.minAmountKobo, 10_000_000));
  const term = c.terms.at(-1)!;
  const priced = priceLoan(c, example, term);
  const needs = [`Net salary from ${formatNaira(c.minSalaryKobo)}`, `Age ${c.minAge} to ${c.maxAge}`, `${c.minEmploymentMonths} months or more in your job`, c.allowedEmployment.map((e) => EMPLOYMENT_STATUS[e]).join(", "), ...(c.returningCustomersOnly ? ["A Paratus loan already repaid"] : []), ...(c.approvedEmployersOnly ? ["A participating employer"] : []), ...(c.requireGuarantor ? ["A guarantor"] : [])];
  return (
    <article className="flex flex-col rounded-2xl border border-line bg-white p-5 shadow-card sm:p-6">
      <h2 className="text-xl font-semibold">{name}</h2>
      <p className="mt-1.5">{description}</p>
      <p className="tnum mt-5 text-2xl font-semibold tracking-tight text-ink">{formatNaira(c.minAmountKobo)} to {formatNaira(c.maxAmountKobo)}</p>
      <dl className="mt-4 space-y-2.5 text-[15px]">
        {([["Repay over", c.terms.map(termLabel).join(", ")], ["Interest", rateText(c)], ["Fees", feeText(c)]] as const).map(([k, v]) => <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-3"><dt className="text-muted">{k}</dt><dd className="text-ink">{v}</dd></div>)}
      </dl>
      <p className="tnum mt-4 rounded-xl bg-mist p-3.5 text-[15px]">Example: borrow {formatNaira(example)} over {termLabel(term)}, receive {formatNaira(priced.netDisbursement)} and repay {formatNaira(priced.totalRepayable)} in total.</p>
      <details className="mt-4 text-[15px]"><summary className="font-medium text-ink">Who can apply</summary><ul className="mt-2 list-disc space-y-1 pl-5">{needs.map((n) => <li key={n}>{n}</li>)}</ul></details>
      <div className="mt-auto pt-5"><LinkButton href={href} className="w-full">Apply</LinkButton></div>
    </article>
  );
}
