import type { Metadata } from "next";
import { ApplyForm } from "@/components/apply";
import { ProductCard } from "@/components/product-card";
import { Alert, Empty, LinkButton, PageHeader } from "@/components/ui";
import { db } from "@/server/db";
import { one, requireCustomer, type Search } from "@/server/page";
import { activeProducts } from "@/server/services/catalog";

export const metadata: Metadata = { title: "Apply for a loan" };
export default async function Apply({ searchParams }: { searchParams: Search }) {
  const { customer: c } = await requireCustomer();
  const [products, open, accounts, calc] = await Promise.all([
    activeProducts(), db.loanApplication.findFirst({ where: { customerId: c.id, status: { in: ["DRAFT", "SUBMITTED", "CREDIT_ASSESSMENT", "MANUAL_REVIEW", "INFORMATION_REQUIRED", "APPROVED", "OFFER_ISSUED", "OFFER_ACCEPTED", "DISBURSEMENT_PENDING", "DISBURSEMENT_FAILED"] } } }),
    db.bankAccount.findMany({ where: { customerId: c.id, status: "VERIFIED" }, include: { bank: true }, orderBy: { isDisbursement: "desc" } }), c.calculationId ? db.eligibilityCalculation.findUnique({ where: { id: c.calculationId } }) : null,
  ]);
  if (open) return <><PageHeader title="Apply for a loan" /><Alert tone="info" title={`Application ${open.reference} is still open`}>You can have one application at a time. Finish or cancel it before starting another.</Alert><LinkButton href={`/dashboard/applications/${open.id}`} className="mt-5">View my application</LinkButton></>;
  const code = one((await searchParams).product);
  const product = products.find((p) => p.code === code);
  if (!product) return <><PageHeader title="Choose a loan">Compare the full cost of each product.</PageHeader><div className="grid gap-5 md:grid-cols-2">{products.map((p) => <ProductCard key={p.id} {...p} href={`/dashboard/apply?product=${p.code}`} />)}</div></>;
  if (!accounts.length) return <><PageHeader title={`Apply for ${product.name}`} /><Empty title="Add a bank account first" action={<LinkButton href="/dashboard/profile">Add an account</LinkButton>}>We pay loans only into a verified account in your own name.</Empty></>;
  const input = calc?.input as { product_code?: string; repayment_duration?: string; loan_purpose?: string } | undefined;
  const indicative = (calc?.result as { indicative_amount?: number } | undefined)?.indicative_amount;
  return <><PageHeader title={`Apply for ${product.name}`} back={{ href: "/dashboard/apply", label: "All products" }}>{product.description}</PageHeader><ApplyForm product={{ code: product.code, name: product.name, config: product.config }} accounts={accounts.map((a) => ({ value: a.id, label: `${a.bank.name}, ending ${a.last4}` }))} preset={input?.product_code === product.code ? { amount: indicative || undefined, term: input.repayment_duration, purpose: input.loan_purpose } : {}} /></>;
}
