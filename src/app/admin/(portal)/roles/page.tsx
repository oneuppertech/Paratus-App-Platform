import type { Metadata } from "next";
import { ActionDialog } from "@/components/form";
import { Alert, Card, PageHeader, Table } from "@/components/ui";
import { formatNaira } from "@/domain/money";
import { PERMISSIONS } from "@/domain/permissions";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";
import { allRoles } from "@/server/services/staff";

export const metadata: Metadata = { title: "Roles and limits" };
export default async function Roles() {
  await requireAdmin("users.manage");
  const [roles, pending] = await Promise.all([allRoles(), db.approvalRequest.count({ where: { type: "AUTHORITY_CHANGE", status: "PENDING" } })]);
  return <><PageHeader title="Roles and limits">Approval limits follow your delegation matrix. A role without a confirmed limit cannot approve any loan.</PageHeader>{pending > 0 && <div className="mb-5"><Alert tone="info">{pending} limit {pending === 1 ? "change is" : "changes are"} waiting for approval.</Alert></div>}<Card><Table caption="Roles" rows={roles} columns={[{ label: "Role", cell: (r) => <span className="font-medium text-ink">{r.name}</span> }, { label: "Staff", right: true, cell: (r) => r._count.users }, { label: "Permissions", right: true, cell: (r) => r.permissions.length }, { label: "Approval limit", right: true, cell: (r) => r.permissions.some((p) => p.permission === "credit.decide") ? r.authorities[0]?.maxAmountKobo ? formatNaira(r.authorities[0].maxAmountKobo) : "Not confirmed" : "Does not approve" }, { label: "", cell: (r) => <span className="flex gap-2">{r.key !== "SUPER_ADMIN" && <ActionDialog trigger="Edit permissions" title={r.name} look={{ size: "sm", variant: "secondary" }} method="PATCH" action={`/admin/roles/${r.id}`} submit="Save permissions" fields={[{ name: "permissions", label: "Permissions", type: "checks", options: Object.entries(PERMISSIONS).map(([value, label]) => ({ value, label })) }]} defaults={{ permissions: r.permissions.map((p) => p.permission) }} />}{r.permissions.some((p) => p.permission === "credit.decide") && <ActionDialog trigger="Set limit" title={`Approval limit for ${r.name}`} intro="A second person must approve." look={{ size: "sm", variant: "secondary" }} action="/admin/approvals" wrap="payload" top={["reason"]} koboFields={{ amount: "maxAmountKobo" }} extra={{ type: "AUTHORITY_CHANGE", payload: { roleId: r.id } }} submit="Send for approval" success="Sent for approval" fields={[{ name: "amount", label: "Largest loan this role may approve", type: "money" }, { name: "reason", label: "Reason", type: "textarea", hint: "For example, the board resolution" }]} />}</span> }]} /></Card></>;
}
