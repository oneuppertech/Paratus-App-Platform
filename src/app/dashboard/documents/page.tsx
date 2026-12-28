import type { Metadata } from "next";
import { ActionForm } from "@/components/form";
import { Upload } from "@/components/onboarding";
import { Card, CardTitle, PageHeader, Status, Table } from "@/components/ui";
import { showDate } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";
import { DOCUMENT_CATEGORIES } from "@/server/services/documents";

export const metadata: Metadata = { title: "Documents" };
export default async function Documents() {
  const { customer: c } = await requireCustomer();
  const [docs, statement] = await Promise.all([db.document.findMany({ where: { customerId: c.id }, orderBy: { createdAt: "desc" }, take: 100 }), db.statementImport.findFirst({ where: { customerId: c.id }, orderBy: { createdAt: "desc" } })]);
  return (
    <div className="space-y-6">
      <PageHeader title="Documents">Your loan agreements and everything you have sent us.</PageHeader>
      <Card><Table caption="Documents" empty="No documents yet" rows={docs} columns={[{ label: "Document", cell: (d) => <a href={`/api/v1/documents/${d.id}`} className="font-medium text-brand underline underline-offset-3">{d.filename}</a> }, { label: "Type", cell: (d) => d.category === "AGREEMENT" ? "Loan agreement" : DOCUMENT_CATEGORIES[d.category as keyof typeof DOCUMENT_CATEGORIES] ?? d.category }, { label: "Added", cell: (d) => showDate(d.createdAt) }, { label: "Status", cell: (d) => <Status value={d.reviewStatus} /> }]} /></Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card><CardTitle>Upload a document</CardTitle><Upload categories={Object.entries(DOCUMENT_CATEGORIES).filter(([k]) => k !== "COMPLAINT_EVIDENCE").map(([value, label]) => ({ value, label }))} /></Card>
        <Card><CardTitle note={statement ? `Last updated ${showDate(statement.createdAt)}` : "Confirms your salary without uploading anything"}>Bank statement</CardTitle><ActionForm action="/open-banking/connect" submit={statement ? "Refresh from my bank" : "Connect my bank"} submitLook={{ variant: "secondary" }} success="Your statement has been updated." fields={[{ name: "consent", label: "Let Paratus read up to 6 months of transactions from my salary account", type: "check" }]} /></Card>
      </div>
    </div>
  );
}
