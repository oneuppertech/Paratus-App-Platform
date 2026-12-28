import type { Metadata } from "next";
import { Filters, Search as Field } from "@/components/filters";
import { Card, CardTitle, Empty, PageHeader, Table, TextLink, buttonClass } from "@/components/ui";
import { isValidDate, lagosToday } from "@/domain/dates";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { one, requireAdmin, type Search } from "@/server/page";
import { REPORTS, runReport } from "@/server/services/reports";

export const metadata: Metadata = { title: "Reports" };
export default async function Reports({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("reports.view");
  const p = await searchParams, key = one(p.report), today = lagosToday();
  const from = isValidDate(one(p.from) ?? "") ? one(p.from)! : `${today.slice(0, 7)}-01`, to = isValidDate(one(p.to) ?? "") ? one(p.to)! : today;
  if (key && key in REPORTS) {
    const { report, head, rows } = await runReport(key, from, to);
    return (
      <><PageHeader title={report.title} back={{ href: "/admin/reports", label: "Reports" }}>{report.about}</PageHeader>
        <Filters reset={`/admin/reports?report=${key}`}><input type="hidden" name="report" value={key} /><Field type="date" name="from" label="From" value={from} /><Field type="date" name="to" label="To" value={to} /></Filters>
        <Card><CardTitle note={rows.length > 200 ? `Showing 200 of ${rows.length} rows. Download for all.` : `${rows.length} ${rows.length === 1 ? "row" : "rows"}`} action={u.permissions.has("reports.export") && <span className="flex flex-wrap gap-2">{["csv", "xlsx", "pdf", "json"].map((f) => <a key={f} download className={buttonClass({ variant: "secondary", size: "sm" })} href={`/api/v1/admin/reports/${key}/export?format=${f}&from=${from}&to=${to}`}>{f === "xlsx" ? "Excel" : f.toUpperCase()}</a>)}</span>}>Results</CardTitle>
          {rows.length ? <Table caption={report.title} rows={rows.slice(0, 200).map((cells, id) => ({ id, cells }))} columns={head.map((label, i) => ({ label, right: typeof rows[0][i] === "number", cell: (r: { cells: (string | number | null)[] }) => { const x = r.cells[i]; return typeof x === "number" ? x.toLocaleString("en-NG", { maximumFractionDigits: 2 }) : x ?? ""; } }))} /> : <Empty title="No records in this period" />}</Card></>
    );
  }
  const groups = [...new Set(Object.values(REPORTS).map((r) => r.group))];
  const exports = await db.reportExport.findMany({ orderBy: { createdAt: "desc" }, take: 10 });
  return <div className="space-y-6"><PageHeader title="Reports">Every download is recorded.</PageHeader>{groups.map((g) => <Card key={g}><CardTitle>{g}</CardTitle><ul className="grid gap-x-8 gap-y-4 sm:grid-cols-2">{Object.entries(REPORTS).filter(([, r]) => r.group === g).map(([k, r]) => <li key={k}><TextLink href={`/admin/reports?report=${k}`}>{r.title}</TextLink><p className="text-sm text-muted">{r.about}</p></li>)}</ul></Card>)}<Card><CardTitle>Recent downloads</CardTitle><Table caption="Recent downloads" empty="No downloads yet" rows={exports} columns={[{ label: "When", cell: (e) => showTime(e.createdAt) }, { label: "Report", cell: (e) => REPORTS[e.reportKey]?.title ?? e.reportKey }, { label: "Format", cell: (e) => e.format.toUpperCase() }, { label: "Rows", right: true, cell: (e) => e.rowCount }, { label: "By", cell: (e) => e.userName }]} /></Card></div>;
}
