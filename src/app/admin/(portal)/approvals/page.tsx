import type { Metadata } from "next";
import { qs, Tabs } from "@/components/filters";
import { ActionDialog } from "@/components/form";
import { Badge, Card, Empty, PageHeader, Pager, Status } from "@/components/ui";
import { APPROVAL_TYPES, type ApprovalType } from "@/domain/permissions";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";
import { changeList } from "@/server/services/approval-diff";

export const metadata: Metadata = { title: "Approvals" };
export default async function Approvals({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin();
  const p = await searchParams, done = one(p.show) === "decided", page = pageNo(p.page);
  const types = (Object.keys(APPROVAL_TYPES) as ApprovalType[]).filter((t) => u.permissions.has(APPROVAL_TYPES[t].checker) || u.permissions.has("audit.view"));
  const where = { status: done ? { not: "PENDING" as const } : ("PENDING" as const), OR: [{ type: { in: types as string[] } }, { makerId: u.id }] };
  const [rows, total] = await Promise.all([db.approvalRequest.findMany({ where, orderBy: { createdAt: done ? "desc" : "asc" }, take: 25, skip: (page - 1) * 25 }), db.approvalRequest.count({ where })]);
  const diffs = await Promise.all(rows.map((r) => changeList(r.type as ApprovalType, r.payload)));
  return (
    <><PageHeader title="Approvals">Nobody can approve their own request, whatever their role.</PageHeader><Tabs label="Approvals" items={[{ href: "/admin/approvals", label: "Waiting", on: !done }, { href: "/admin/approvals?show=decided", label: "Decided", on: done }]} />
      {rows.length === 0 ? <Card><Empty title={done ? "No decisions yet" : "Nothing is waiting for approval"} /></Card> : <ul className="space-y-4">{rows.map((r, i) => {
        const type = r.type as ApprovalType, mine = r.makerId === u.id, may = u.permissions.has(APPROVAL_TYPES[type].checker) && !mine;
        const decide = (approve: boolean) => <ActionDialog trigger={approve ? "Approve" : "Reject"} title={approve ? "Approve this request?" : "Reject this request?"} intro={r.summary} look={{ size: "sm", variant: approve ? "primary" : "secondary" }} action={`/admin/approvals/${r.id}/decision`} extra={{ approve }} submit={approve ? "Approve" : "Reject"} success={approve ? "Approved" : "Rejected"} fields={[{ name: "note", label: "Note", type: "textarea", rows: 2, optional: approve }]} />;
        return <li key={r.id}><Card><div className="flex flex-wrap items-start justify-between gap-4"><div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-sm text-muted"><Badge>{APPROVAL_TYPES[type].label}</Badge>{r.reference}</p><p className="mt-2 font-semibold text-ink">{r.summary}</p><p className="mt-1">{r.reason}</p><p className="mt-2 text-sm text-muted">Requested by {mine ? "you" : r.makerName}, {showTime(r.createdAt)}{r.decidedAt && `. Decided by ${r.checkerName}, ${showTime(r.decidedAt)}`}{r.checkerNote && `. ${r.checkerNote}`}</p>
          {diffs[i].length > 0 && <table className="mt-4 w-full max-w-2xl text-[15px]"><caption className="sr-only">Changes</caption><thead><tr className="text-left text-sm text-muted"><th className="py-1 font-medium">Value</th><th className="font-medium">{done ? "Before this request" : "Now"}</th><th className="font-medium">Requested</th></tr></thead><tbody>{diffs[i].map((d) => <tr key={d.label} className="border-t border-line align-top"><td className="py-1.5 pr-4 text-ink">{d.label}</td><td className="pr-4">{done ? "" : d.from}</td><td className="font-medium text-ink">{d.to}</td></tr>)}</tbody></table>}</div>
          {r.status === "PENDING" ? may ? <span className="flex gap-2">{decide(true)}{decide(false)}</span> : <span className="text-sm text-muted">{mine ? "Someone else must decide" : "Waiting"}</span> : <Status value={r.status} />}</div></Card></li>;
      })}</ul>}<Pager page={page} total={total} size={25} href={(n) => qs("/admin/approvals", { show: done ? "decided" : undefined, page: n })} /></>
  );
}
