import type { Metadata } from "next";
import { Filters, Pick, qs, Search as Field } from "@/components/filters";
import { Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import type { ApplicationStatus } from "@/generated/prisma/enums";
import { formatNaira } from "@/domain/money";
import { showDate } from "@/lib/format";
import { statusMeta } from "@/lib/status";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";
import { customerSearch } from "@/server/services/search";

export const metadata: Metadata = { title: "Applications" };
const STATUS = ["DRAFT", "MANUAL_REVIEW", "INFORMATION_REQUIRED", "OFFER_ISSUED", "OFFER_DECLINED", "DECLINED", "EXPIRED", "DISBURSEMENT_PENDING", "DISBURSEMENT_FAILED", "DISBURSED", "CLOSED", "CANCELLED"];
export default async function Applications({ searchParams }: { searchParams: Search }) {
  await requireAdmin("applications.view");
  const p = await searchParams, q = one(p.q), s = one(p.status), page = pageNo(p.page), status = STATUS.includes(s ?? "") ? (s as ApplicationStatus) : undefined;
  const where = { ...(status ? { status } : {}), ...(q ? { customer: customerSearch(q) } : {}) };
  const [rows, total] = await Promise.all([db.loanApplication.findMany({ where, include: { customer: true, product: true }, orderBy: { createdAt: "desc" }, take: 25, skip: (page - 1) * 25 }), db.loanApplication.count({ where })]);
  return <><PageHeader title="Applications" back={{ href: "/admin/credit", label: "Credit assessment" }} /><Filters reset="/admin/credit/applications"><Field value={q} label="Customer or reference" /><Pick name="status" label="Status" value={status} options={STATUS.map((x) => ({ value: x, label: statusMeta(x).label }))} /></Filters><Card><Table caption="Applications" empty="No applications match" rows={rows} columns={[{ label: "Application", cell: (a) => <TextLink href={`/admin/credit/applications/${a.id}`}>{a.reference}</TextLink> }, { label: "Customer", cell: (a) => `${a.customer.firstName} ${a.customer.lastName}` }, { label: "Product", cell: (a) => a.product.name }, { label: "Requested", right: true, cell: (a) => formatNaira(a.requestedKobo) }, { label: "Created", cell: (a) => showDate(a.createdAt) }, { label: "Status", cell: (a) => <Status value={a.status} /> }]} /><Pager page={page} total={total} size={25} href={(n) => qs("/admin/credit/applications", { q, status, page: n })} /></Card></>;
}
