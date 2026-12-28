import type { NavGroup } from "@/components/shell";
import type { Permission } from "@/domain/permissions";

type Entry = NavGroup["items"][number] & { need: Permission[] };
const NAV: { title?: string; items: Entry[] }[] = [
  { items: [{ href: "/admin/dashboard", label: "Dashboard", icon: "chart", need: ["dashboard.view"] }, { href: "/admin/approvals", label: "Approvals", icon: "check", need: ["approvals.credit", "approvals.finance", "approvals.compliance", "approvals.admin", "disbursements.release", "payments.post", "loans.modify", "compliance.restrict", "settings.manage", "users.manage", "products.propose", "policy.propose"] }] },
  { title: "Customers", items: [{ href: "/admin/customers", label: "Customers", icon: "users", need: ["customers.view"] }, { href: "/admin/complaints", label: "Complaints and support", icon: "complaint", need: ["complaints.view"] }] },
  { title: "Compliance", items: [{ href: "/admin/compliance", label: "Compliance", icon: "shield", need: ["compliance.view"] }, { href: "/admin/fraud", label: "Fraud alerts", icon: "alert", need: ["fraud.view"] }] },
  { title: "Lending", items: [{ href: "/admin/credit", label: "Credit assessment", icon: "gauge", need: ["applications.view"] }, { href: "/admin/loans", label: "Loans", icon: "banknote", need: ["loans.view"] }, { href: "/admin/disbursements", label: "Disbursements", icon: "landmark", need: ["disbursements.view"] }, { href: "/admin/repayments", label: "Repayments", icon: "card", need: ["payments.view"] }, { href: "/admin/collections", label: "Collections", icon: "handshake", need: ["collections.view"] }, { href: "/admin/products", label: "Products and policy", icon: "package", need: ["products.view"] }] },
  { title: "Oversight", items: [{ href: "/admin/reports", label: "Reports", icon: "file", need: ["reports.view"] }, { href: "/admin/audit", label: "Audit trail", icon: "scroll", need: ["audit.view"] }] },
  { title: "Administration", items: [{ href: "/admin/users", label: "Staff", icon: "user", need: ["users.manage"] }, { href: "/admin/roles", label: "Roles and limits", icon: "key", need: ["users.manage"] }, { href: "/admin/settings", label: "Settings", icon: "settings", need: ["settings.view", "settings.manage"] }, { href: "/admin/integrations", label: "Integrations", icon: "plug", need: ["settings.view"] }] },
];
export const adminNav = (has: Set<Permission>, counts: Record<string, number> = {}): NavGroup[] =>
  NAV.map((g) => ({ title: g.title, items: g.items.filter((i) => i.need.some((n) => has.has(n))).map(({ need: _, ...i }) => ({ ...i, count: counts[i.href] })) })).filter((g) => g.items.length);
