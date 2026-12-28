import type { Metadata } from "next";
import { CollectionDialog } from "@/components/collection-dialog";
import { Filters, Pick } from "@/components/filters";
import { Card, PageHeader, Stat, Status, Table, TextLink } from "@/components/ui";
import { arrearsBand, arrearsBandLabels } from "@/domain/servicing";
import { formatNaira } from "@/domain/money";
import { showDate } from "@/lib/format";
import { db } from "@/server/db";
import { one, requireAdmin, type Search } from "@/server/page";
import { getPolicy, getSetting } from "@/server/settings";
import { COLLECTION_ACTIONS } from "@/server/services/support";

export const metadata: Metadata = { title: "Collections" };
export default async function Collections({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("collections.view");
  const band = one((await searchParams).band), { config } = await getPolicy(), labels = arrearsBandLabels(config.arrearsBands), rules = await getSetting("collections");
  const all = await db.collectionCase.findMany({ where: { status: "OPEN" }, include: { events: { orderBy: { createdAt: "desc" }, take: 5 }, loan: { include: { customer: true, instalments: { where: { superseded: false, status: { in: ["OVERDUE", "DUE_TODAY"] } } }, payments: { where: { status: "SUCCESSFUL" }, orderBy: { confirmedAt: "desc" }, take: 1 } } } }, orderBy: { loan: { daysPastDue: "desc" } }, take: 500 });
  const due = (c: (typeof all)[number]) => c.loan.instalments.reduce((t, i) => t + i.principalKobo + i.interestKobo + i.feesKobo - i.principalPaidKobo - i.interestPaidKobo - i.feesPaidKobo, 0);
  const label = (d: number) => { const b = arrearsBand(d, config.arrearsBands); return typeof b === "number" ? labels[b] : b; };
  const rows = band ? all.filter((c) => label(c.loan.daysPastDue) === band) : all;
  return (
    <>
      <PageHeader title="Collections">Contact customers only, between {rules.contactFromHour}:00 and {rules.contactToHour}:00, with respect. Never contact relatives, employers, guarantors&apos; contacts or colleagues about a debt.</PageHeader>
      <dl className="tnum mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4"><Stat label="Loans in arrears" value={all.length} /><Stat label="Overdue" value={formatNaira(all.reduce((t, c) => t + due(c), 0))} /><Stat label="Open disputes" value={all.filter((c) => c.disputeStatus === "OPEN").length} /><Stat label="Hardship reviews" value={all.filter((c) => c.hardshipStatus === "UNDER_REVIEW").length} /></dl>
      <Filters reset="/admin/collections"><Pick name="band" label="Days late" value={band} options={labels.map((x) => ({ value: x, label: x }))} /></Filters>
      <Card><Table caption="Loans in arrears" empty="No loans in arrears" rows={rows} columns={[
        { label: "Loan", cell: (c) => <TextLink href={`/admin/loans/${c.loanId}`}>{c.loan.reference}</TextLink> }, { label: "Customer", cell: (c) => <TextLink href={`/admin/customers/${c.loan.customerId}`}>{c.loan.customer.firstName} {c.loan.customer.lastName}</TextLink> }, { label: "Days late", right: true, cell: (c) => c.loan.daysPastDue }, { label: "Overdue", right: true, cell: (c) => formatNaira(due(c)) }, { label: "Outstanding", right: true, cell: (c) => formatNaira(c.loan.outstandingPrincipalKobo + c.loan.outstandingInterestKobo) },
        { label: "Last payment", cell: (c) => c.loan.payments[0]?.confirmedAt ? showDate(c.loan.payments[0].confirmedAt) : "None" }, { label: "Officer", cell: (c) => c.assignedToName ?? "Unassigned" }, { label: "Last contact", cell: (c) => c.lastContactAt ? showDate(c.lastContactAt) : "None" }, { label: "Next action", cell: (c) => <span className="block max-w-40 whitespace-normal">{c.nextAction ?? ""}{c.nextActionAt && `, ${showDate(c.nextActionAt)}`}</span> }, { label: "Dispute", cell: (c) => c.disputeStatus === "NONE" ? "" : <Status value={c.disputeStatus} /> }, { label: "Hardship", cell: (c) => c.hardshipStatus === "NONE" ? "" : <Status value={c.hardshipStatus} /> },
        { label: "", cell: (c) => <CollectionDialog id={c.id} name={`${c.loan.customer.firstName} ${c.loan.customer.lastName}`} canEdit={u.permissions.has("collections.manage")} actions={COLLECTION_ACTIONS} events={c.events.map((e) => ({ id: e.id, type: e.type, body: e.body, by: e.authorName, at: showDate(e.createdAt), promise: e.promisedKobo && e.promisedFor ? `${formatNaira(e.promisedKobo)} by ${showDate(e.promisedFor)}` : "" }))} /> },
      ]} /></Card>
    </>
  );
}
