import type { Metadata } from "next";
import { ActionButton, ActionDialog } from "@/components/form";
import { Card, PageHeader, Status, Table } from "@/components/ui";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";

export const metadata: Metadata = { title: "Staff" };
export default async function Users() {
  const u = await requireAdmin("users.manage");
  const [users, roles] = await Promise.all([db.user.findMany({ where: { kind: "STAFF" }, include: { roles: { include: { role: true } } }, orderBy: { fullName: "asc" } }), db.role.findMany({ orderBy: { name: "asc" } })]);
  const roleField = { name: "roleIds", label: "Roles", type: "checks" as const, options: roles.map((r) => ({ value: r.id, label: r.name })) };
  return <><PageHeader title="Staff" action={<ActionDialog trigger="Add staff member" title="Add a staff member" intro="They receive an email to set their own password, and set up two-step verification at first sign-in." action="/admin/users" submit="Add" success="Invitation sent" fields={[{ name: "fullName", label: "Full name" }, { name: "email", label: "Work email", type: "email" }, roleField]} defaults={{ roleIds: [] }} />} /><Card><Table caption="Staff" rows={users} columns={[{ label: "Name", cell: (x) => <span className="font-medium text-ink">{x.fullName}{x.id === u.id && " (you)"}</span> }, { label: "Email", cell: (x) => x.email }, { label: "Roles", cell: (x) => <span className="block max-w-56 whitespace-normal">{x.roles.map((r) => r.role.name).join(", ") || "None"}</span> }, { label: "Two-step", cell: (x) => x.mfaEnabled ? "On" : "Not set up" }, { label: "Last sign-in", cell: (x) => x.lastLoginAt ? showTime(x.lastLoginAt) : "Never" }, { label: "Status", cell: (x) => <Status value={x.status} /> }, { label: "", cell: (x) => x.id !== u.id && <span className="flex gap-2"><ActionDialog trigger="Edit roles" title={x.fullName} intro="They are signed out so the change applies at once." look={{ size: "sm", variant: "secondary" }} method="PATCH" action={`/admin/users/${x.id}`} submit="Save roles" fields={[roleField]} defaults={{ roleIds: x.roles.map((r) => r.roleId) }} />{x.mfaEnabled && <ActionButton size="sm" variant="ghost" method="PATCH" action={`/admin/users/${x.id}`} body={{ resetMfa: true }} confirm={`Reset two-step verification for ${x.fullName}? Confirm who they are first.`}>Reset two-step</ActionButton>}<ActionButton size="sm" variant="ghost" method="PATCH" action={`/admin/users/${x.id}`} body={{ status: x.status === "DISABLED" ? "ACTIVE" : "DISABLED" }} confirm={x.status === "DISABLED" ? undefined : `Disable ${x.fullName}'s access?`}>{x.status === "DISABLED" ? "Enable" : "Disable"}</ActionButton></span> }]} /></Card></>;
}
