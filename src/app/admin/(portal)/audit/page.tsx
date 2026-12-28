import type { Metadata } from "next";
import { Filters, qs, Search as Field } from "@/components/filters";
import { VerifyChain } from "@/components/verify-chain";
import { Card, PageHeader, Pager, Table } from "@/components/ui";
import { showTime } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";

export const metadata: Metadata = { title: "Audit trail" };
export default async function Audit({ searchParams }: { searchParams: Search }) {
  await requireAdmin("audit.view");
  const p = await searchParams, q = one(p.q)?.trim(), page = pageNo(p.page);
  const has = { contains: q ?? "", mode: "insensitive" as const };
  const where = q ? { OR: [{ action: has }, { actorLabel: has }, { entity: has }, { entityId: q }] } : {};
  const [rows, total] = await Promise.all([db.auditLog.findMany({ where, orderBy: { seq: "desc" }, take: 50, skip: (page - 1) * 50 }), db.auditLog.count({ where })]);
  return <><PageHeader title="Audit trail" action={<VerifyChain />}>Entries cannot be edited or deleted. Each one is chained to the one before, so tampering shows.</PageHeader><Filters reset="/admin/audit"><Field value={q} label="Person, action or record" /></Filters><Card><Table caption="Audit trail" empty="No entries match" rows={rows.map((r) => ({ ...r, id: String(r.seq) }))} columns={[{ label: "No.", cell: (r) => r.id }, { label: "When", cell: (r) => showTime(r.at) }, { label: "Who", cell: (r) => r.actorLabel }, { label: "Action", cell: (r) => <span className="font-medium text-ink">{r.action}</span> }, { label: "Record", cell: (r) => words(r.entity) }, { label: "Details", cell: (r) => <span className="block max-w-md whitespace-normal break-words text-sm">{Object.entries((r.detail ?? {}) as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join("; ")}</span> }, { label: "Address", cell: (r) => r.ip ?? "" }]} /><Pager page={page} total={total} size={50} href={(n) => qs("/admin/audit", { q, page: n })} /></Card></>;
}
