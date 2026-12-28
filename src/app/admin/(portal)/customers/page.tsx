import type { Metadata } from "next";
import { Filters, Pick, qs, Search as Field } from "@/components/filters";
import { Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import { showDate } from "@/lib/format";
import { statusMeta, words } from "@/lib/status";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";
import { customerSearch } from "@/server/services/search";

export const metadata: Metadata = { title: "Customers" };
export default async function Customers({ searchParams }: { searchParams: Search }) {
  await requireAdmin("customers.view");
  const p = await searchParams, q = one(p.q), status = one(p.status), page = pageNo(p.page);
  const where = customerSearch(q, status);
  const [rows, total] = await Promise.all([db.customer.findMany({ where, orderBy: { createdAt: "desc" }, take: 25, skip: (page - 1) * 25, include: { employments: { where: { current: true } }, _count: { select: { loans: true } } } }), db.customer.count({ where })]);
  return <><PageHeader title="Customers">Search by name, reference, employer, phone, email, loan reference, or the last four digits of a BVN or NIN.</PageHeader><Filters reset="/admin/customers"><Field value={q} label="Search" /><Pick name="status" label="Account status" value={status} options={["ACTIVE", "ON_HOLD", "RESTRICTED", "CLOSED"].map((s) => ({ value: s, label: statusMeta(s).label }))} /></Filters>
    <Card><Table caption="Customers" empty="No customers match" rows={rows} columns={[{ label: "Customer", cell: (c) => <TextLink href={`/admin/customers/${c.id}`}>{c.firstName} {c.lastName}</TextLink> }, { label: "Reference", cell: (c) => c.reference }, { label: "BVN", cell: (c) => `••••${c.bvnLast4 ?? ""}` }, { label: "Employer", cell: (c) => c.employments[0]?.employerName ?? "" }, { label: "Onboarding", cell: (c) => words(c.onboardingStage) }, { label: "KYC", cell: (c) => <Status value={c.kycStatus} /> }, { label: "Account", cell: (c) => <Status value={c.accountStatus} /> }, { label: "Loans", right: true, cell: (c) => c._count.loans }, { label: "Registered", cell: (c) => showDate(c.createdAt) }]} /><Pager page={page} total={total} size={25} href={(n) => qs("/admin/customers", { q, status, page: n })} /></Card></>;
}
