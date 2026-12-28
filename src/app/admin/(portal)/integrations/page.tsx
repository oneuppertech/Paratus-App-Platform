import type { Metadata } from "next";
import { Alert, Badge, Card, CardTitle, PageHeader, Status, Table } from "@/components/ui";
import { showTime } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { env } from "@/server/env";
import { breakerState, PROVIDER_ENV, type Integration } from "@/server/integrations";
import { requireAdmin } from "@/server/page";

export const metadata: Metadata = { title: "Integrations" };
const NAMES: Record<Integration, string> = { identity: "BVN and NIN verification", sms: "Text messages", email: "Email", bank: "Bank account lookup", openBanking: "Bank statement connection", bureau: "Credit bureau", payments: "Repayment collection", disbursement: "Loan payouts", directDebit: "Direct debit mandates", screening: "Sanctions and PEP screening", address: "Address verification", documents: "Document verification", malware: "File scanning" };
export default async function Integrations() {
  await requireAdmin("settings.view");
  const [calls, last, jobs] = await Promise.all([db.integrationCall.groupBy({ by: ["integration", "ok"], where: { createdAt: { gt: new Date(Date.now() - 86_400_000) } }, _count: true, _avg: { durationMs: true } }), db.integrationCall.findMany({ where: { ok: false }, orderBy: { createdAt: "desc" }, take: 15 }), db.job.findMany({ where: { status: "FAILED" }, orderBy: { createdAt: "desc" }, take: 15 })]);
  const keys = Object.keys(NAMES) as Integration[];
  const mock = keys.filter((k) => env[PROVIDER_ENV[k]] === "mock");
  return <div className="space-y-6"><PageHeader title="Integrations">Provider choice and keys are set on the server, never here.</PageHeader>{mock.length > 0 && <Alert tone="warn" title={`${mock.length} of ${keys.length} connections are simulated`}>No live provider is connected for these. They need contracts and credentials before real customers can be served.</Alert>}
    <Card><CardTitle note="Last 24 hours">Connections</CardTitle><Table caption="Connections" rows={keys.map((k) => { const ok = calls.find((c) => c.integration === k && c.ok), bad = calls.find((c) => c.integration === k && !c.ok); return { id: k, ok: ok?._count ?? 0, bad: bad?._count ?? 0, ms: ok?._avg.durationMs }; })} columns={[{ label: "Service", cell: (r) => <span className="font-medium text-ink">{NAMES[r.id]}</span> }, { label: "Provider", cell: (r) => env[PROVIDER_ENV[r.id]] === "mock" ? <Badge tone="warn">Simulated</Badge> : String(env[PROVIDER_ENV[r.id]]) }, { label: "Working", cell: (r) => <Badge tone={breakerState(r.id) === "OPEN" ? "bad" : "good"}>{breakerState(r.id) === "OPEN" ? "Paused after failures" : "Ready"}</Badge> }, { label: "Succeeded", right: true, cell: (r) => r.ok }, { label: "Failed", right: true, cell: (r) => r.bad }, { label: "Average time", right: true, cell: (r) => r.ms ? `${Math.round(r.ms)} ms` : "" }]} /></Card>
    <Card><CardTitle>Recent failures</CardTitle><Table caption="Recent failures" empty="No failures recorded" rows={last} columns={[{ label: "When", cell: (r) => showTime(r.createdAt) }, { label: "Service", cell: (r) => NAMES[r.integration as Integration] ?? r.integration }, { label: "Operation", cell: (r) => words(r.operation) }, { label: "Error", cell: (r) => words(r.errorKind ?? "") }, { label: "Attempts", right: true, cell: (r) => r.attempts }]} /></Card>
    <Card><CardTitle>Background jobs that stopped</CardTitle><Table caption="Failed jobs" empty="None" rows={jobs} columns={[{ label: "Job", cell: (j) => j.type }, { label: "Attempts", right: true, cell: (j) => j.attempts }, { label: "Error", cell: (j) => <span className="block max-w-md whitespace-normal">{j.lastError}</span> }, { label: "Status", cell: (j) => <Status value={j.status} /> }]} /></Card></div>;
}
