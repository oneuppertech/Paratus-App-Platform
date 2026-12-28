import type { Metadata } from "next";
import { Filters, Pick, qs } from "@/components/filters";
import { Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import { showDate } from "@/lib/format";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";
import { CASE_STATUS, CASE_TYPES } from "@/server/services/compliance";

export const metadata: Metadata = { title: "Compliance cases" };
const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
export default async function Cases({ searchParams }: { searchParams: Search }) {
  await requireAdmin("compliance.view");
  const p = await searchParams, type = one(p.type), status = one(p.status), page = pageNo(p.page);
  const where = { ...(type ? { type } : {}), ...(status ? { status } : {}) };
  const [rows, total] = await Promise.all([db.complianceCase.findMany({ where, include: { customer: true }, orderBy: { createdAt: "desc" }, take: 25, skip: (page - 1) * 25 }), db.complianceCase.count({ where })]);
  return <><PageHeader title="Compliance cases" back={{ href: "/admin/compliance", label: "Compliance" }}>Open a new case from a customer&apos;s record.</PageHeader><Filters reset="/admin/compliance/cases"><Pick name="type" label="Type" value={type} options={opts(CASE_TYPES)} /><Pick name="status" label="Status" value={status} options={opts(CASE_STATUS)} /></Filters><Card><Table caption="Compliance cases" empty="No cases match" rows={rows} columns={[{ label: "Case", cell: (r) => <TextLink href={`/admin/compliance/cases/${r.id}`}>{r.reference}</TextLink> }, { label: "Type", cell: (r) => CASE_TYPES[r.type as keyof typeof CASE_TYPES] }, { label: "Customer", cell: (r) => `${r.customer.firstName} ${r.customer.lastName}` }, { label: "Priority", cell: (r) => <Status value={r.priority} /> }, { label: "Opened", cell: (r) => showDate(r.createdAt) }, { label: "Closed", cell: (r) => r.closedAt ? showDate(r.closedAt) : "" }, { label: "Status", cell: (r) => <Status value={r.status} /> }]} /><Pager page={page} total={total} size={25} href={(n) => qs("/admin/compliance/cases", { type, status, page: n })} /></Card></>;
}
