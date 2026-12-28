import type { Metadata } from "next";
import { qs, Tabs } from "@/components/filters";
import { ActionDialog } from "@/components/form";
import { Card, PageHeader, Pager, Status, Table, TextLink } from "@/components/ui";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { one, pageNo, requireAdmin, type Search } from "@/server/page";
import { RISK_RULES, type RiskRule } from "@/server/services/risk";

export const metadata: Metadata = { title: "Fraud alerts" };
export default async function Fraud({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("fraud.view");
  const p = await searchParams, closed = one(p.show) === "closed", page = pageNo(p.page);
  const where = closed ? { status: { not: "OPEN" } } : { status: "OPEN" };
  const [rows, total] = await Promise.all([db.riskAlert.findMany({ where, include: { customer: true }, orderBy: [{ weight: "desc" }, { createdAt: "desc" }], take: 25, skip: (page - 1) * 25 }), db.riskAlert.count({ where })]);
  return <><PageHeader title="Fraud alerts">Each alert is one indicator, not a finding. Only the combined weight can hold an account, and a person decides.</PageHeader><Tabs label="Alerts" items={[{ href: "/admin/fraud", label: "Open", on: !closed }, { href: "/admin/fraud?show=closed", label: "Resolved", on: closed }]} /><Card><Table caption="Fraud alerts" empty={closed ? "No resolved alerts" : "No open alerts"} rows={rows} columns={[{ label: "Indicator", cell: (r) => <span className="font-medium text-ink">{RISK_RULES[r.rule as RiskRule] ?? r.rule}</span> }, { label: "Customer", cell: (r) => <TextLink href={`/admin/customers/${r.customerId}?tab=risk`}>{r.customer.firstName} {r.customer.lastName}</TextLink> }, { label: "Severity", cell: (r) => <Status value={r.severity} /> }, { label: "Weight", right: true, cell: (r) => r.weight }, { label: "Raised", cell: (r) => showTime(r.createdAt) }, closed ? { label: "Outcome", cell: (r) => <Status value={r.status} /> } : { label: "", cell: (r) => u.permissions.has("fraud.manage") && <ActionDialog trigger="Resolve" title="Resolve this alert" look={{ variant: "secondary", size: "sm" }} action={`/admin/fraud/alerts/${r.id}`} submit="Save" fields={[{ name: "outcome", label: "Outcome", type: "select", options: [{ value: "FALSE_POSITIVE", label: "False positive" }, { value: "MONITORED", label: "Keep monitoring" }, { value: "CONFIRMED", label: "Confirmed" }] }, { name: "note", label: "What did you find?", type: "textarea" }]} /> }]} /><Pager page={page} total={total} size={25} href={(n) => qs("/admin/fraud", { show: closed ? "closed" : undefined, page: n })} /></Card></>;
}
