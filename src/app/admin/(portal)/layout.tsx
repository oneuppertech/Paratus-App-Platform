import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/components/shell";
import { DemoBanner } from "@/components/site";
import { APPROVAL_TYPES } from "@/domain/permissions";
import { adminNav } from "@/lib/admin-nav";
import { db } from "@/server/db";
import { requireAdmin } from "@/server/page";

export const metadata: Metadata = { title: { default: "Administration", template: "%s | Paratus admin" }, robots: { index: false } };
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const u = await requireAdmin();
  const types = Object.entries(APPROVAL_TYPES).filter(([, t]) => u.permissions.has(t.checker)).map(([k]) => k);
  const [approvals, queue, cases, alerts, roles] = await Promise.all([
    db.approvalRequest.count({ where: { status: "PENDING", type: { in: types }, makerId: { not: u.id } } }), db.loanApplication.count({ where: { status: "MANUAL_REVIEW" } }), db.complianceCase.count({ where: { status: { not: "CLOSED" } } }), db.riskAlert.count({ where: { status: "OPEN" } }), db.userRole.findMany({ where: { userId: u.id }, include: { role: true } }),
  ]);
  return <div className="flex min-h-dvh flex-col"><DemoBanner /><Shell dark home="/admin/dashboard" groups={adminNav(u.permissions, { "/admin/approvals": approvals, "/admin/credit": queue, "/admin/compliance": cases, "/admin/fraud": alerts })} name={u.fullName} note={roles.map((r) => r.role.name).join(", ")} signOutTo="/admin/login">{children}</Shell></div>;
}
