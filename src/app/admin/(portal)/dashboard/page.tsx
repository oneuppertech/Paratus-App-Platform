import type { Metadata } from "next";
import { Chart } from "@/components/charts";
import { Filters, Pick, Search as Field } from "@/components/filters";
import { PageHeader, Stat } from "@/components/ui";
import { isValidDate, lagosToday } from "@/domain/dates";
import { formatNaira, formatPercent } from "@/domain/money";
import { statusMeta } from "@/lib/status";
import { db } from "@/server/db";
import { one, requireAdmin, type Search } from "@/server/page";
import { dashboard } from "@/server/services/analytics";

export const metadata: Metadata = { title: "Dashboard" };
const RED = "#a40000", BLUE = "#1f62b0", GOLD = "#9c7a1e";
const same = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
export default async function Dashboard({ searchParams }: { searchParams: Search }) {
  await requireAdmin("dashboard.view");
  const p = await searchParams;
  const get = (k: string) => one(p[k]);
  const today = lagosToday();
  const from = isValidDate(get("from") ?? "") ? get("from")! : `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  const to = isValidDate(get("to") ?? "") ? get("to")! : today;
  const [{ cards: c, charts }, products, states, employers, officers] = await Promise.all([
    dashboard({ from, to, product: get("product"), state: get("state"), employer: get("employer"), status: get("status"), risk: get("risk"), officer: get("officer") }),
    db.loanProduct.findMany({ orderBy: { sortOrder: "asc" } }), db.customerAddress.findMany({ where: { current: true }, distinct: ["state"], select: { state: true }, orderBy: { state: "asc" } }), db.employment.findMany({ where: { current: true }, distinct: ["employerName"], select: { employerName: true }, orderBy: { employerName: "asc" }, take: 200 }), db.creditDecision.findMany({ where: { automated: false }, distinct: ["decidedByName"], select: { decidedByName: true } }),
  ]);
  const month = (m: string) => new Intl.DateTimeFormat("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${m}-01T00:00:00Z`));
  const months = [...new Set([...charts.disbursements, ...charts.repayments].map((r) => r.month))].sort();
  const at = (rows: { month: string; amount: number }[], m: string) => rows.find((r) => r.month === m)?.amount ?? 0;
  const groups: [string, [string, string | number, string?][]][] = [
    ["Portfolio", [["Outstanding portfolio", formatNaira(c.outstandingKobo)], ["Active loans", c.activeLoans], ["Total disbursed", formatNaira(c.disbursedKobo)], ["Repayments collected", formatNaira(c.collectedKobo)], ["Interest income", formatNaira(c.interestKobo), "Interest received"], ["Overdue loans", c.overdueLoans], ["Portfolio at risk", formatPercent(c.par30Bps), "More than 30 days late"], ["Default rate", formatPercent(c.defaultRateBps), "Written off or over 90 days late"]]],
    ["Applications", [["Loan applications", c.applications], ["Approved", c.approved], ["Declined", c.declined], ["Pending", c.pending], ["Conversion rate", formatPercent(c.conversionBps), "Submitted to paid out"], ["Average DTI", formatPercent(c.averageDtiBps)], ["Average loan size", formatNaira(c.averageLoanKobo)]]],
    ["Customers", [["Registered", c.registered], ["Completed onboarding", c.onboarded], ["Pending KYC", c.pendingKyc], ["Failed KYC", c.failedKyc]]],
  ];
  const one1 = [{ key: "value", label: "Total", color: RED }];
  return (
    <>
      <PageHeader title="Dashboard">Figures cover applications created between the dates below. Customer counts cover all registrations.</PageHeader>
      <Filters reset="/admin/dashboard"><Field type="date" name="from" label="From" value={from} /><Field type="date" name="to" label="To" value={to} /><Pick name="product" label="Product" value={get("product")} options={products.map((x) => ({ value: x.code, label: x.name }))} /><Pick name="state" label="State" value={get("state")} options={same(states.map((s) => s.state))} /><Pick name="employer" label="Employer" value={get("employer")} options={same(employers.map((e) => e.employerName))} /><Pick name="status" label="Status" value={get("status")} options={["MANUAL_REVIEW", "INFORMATION_REQUIRED", "OFFER_ISSUED", "DECLINED", "DISBURSEMENT_PENDING", "DISBURSED", "CLOSED", "CANCELLED"].map((s) => ({ value: s, label: statusMeta(s).label }))} /><Pick name="risk" label="Risk band" value={get("risk")} options={[["LOW", "Low"], ["STANDARD", "Standard"], ["ELEVATED", "Elevated"], ["HIGH", "High"]].map(([value, label]) => ({ value, label }))} /><Pick name="officer" label="Decision officer" value={get("officer")} options={same(officers.map((o) => o.decidedByName))} /></Filters>
      <div className="space-y-8">
        {groups.map(([title, items]) => <section key={title} aria-label={title}><h2 className="mb-3 text-lg font-semibold">{title}</h2><dl className="tnum grid grid-cols-2 gap-3 lg:grid-cols-4">{items.map(([label, value, note]) => <Stat key={label} label={label} value={value} note={note} />)}</dl></section>)}
        <div className="grid gap-5 lg:grid-cols-2">
          <Chart title="Loan applications by month" x="month" stacked data={charts.applications.map((r) => ({ ...r, month: month(r.month) }))} series={[{ key: "approved", label: "Approved", color: BLUE }, { key: "declined", label: "Declined", color: RED }, { key: "other", label: "Other", color: GOLD }]} />
          <Chart title="Paid out and collected" money x="month" data={months.map((m) => ({ month: month(m), out: at(charts.disbursements, m), in: at(charts.repayments, m) }))} series={[{ key: "out", label: "Disbursements", color: RED }, { key: "in", label: "Repayments", color: BLUE }]} />
          <Chart title="Arrears ageing" note="Outstanding principal by days late" money x="label" data={charts.ageing} series={one1} />
          <Chart title="DTI distribution" note="Applications by projected debt-to-income" x="label" data={charts.dti} series={one1} />
          <Chart title="Risk bands" note="Applications by assessment score" x="label" data={charts.risk} series={one1} />
          <Chart title="Disbursements by product" money horizontal x="label" data={charts.products} series={one1} />
          <Chart title="Exposure by employer" note="Largest eight" money horizontal x="label" data={charts.employers} series={one1} />
          <Chart title="Exposure by state" note="Largest eight" money horizontal x="label" data={charts.states} series={one1} />
          <Chart title="Onboarding funnel" note="All customers" horizontal x="label" data={charts.funnel} series={one1} />
        </div>
      </div>
    </>
  );
}
