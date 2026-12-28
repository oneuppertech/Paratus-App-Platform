import type { Metadata } from "next";
import { Tabs } from "@/components/filters";
import { ConfigEditor } from "@/components/config-editor";
import { ActionButton } from "@/components/form";
import { Alert, Badge, Card, CardTitle, PageHeader, Status, Table } from "@/components/ui";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { one, requireAdmin, type Search } from "@/server/page";

export const metadata: Metadata = { title: "Products and policy" };
export default async function Products({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("products.view");
  const tab = one((await searchParams).view) ?? "";
  const [products, policies, employers] = await Promise.all([db.loanProduct.findMany({ orderBy: { sortOrder: "asc" }, include: { versions: { orderBy: { version: "desc" } } } }), db.creditPolicyVersion.findMany({ orderBy: { version: "desc" } }), db.employer.findMany({ orderBy: { name: "asc" } })]);
  const policy = tab === "policy", emp = tab === "employers";
  const p = products.find((x) => x.code === tab) ?? products[0];
  const live = p?.versions.find((v) => v.status === "ACTIVE") ?? p?.versions[0], active = policies.find((v) => v.status === "ACTIVE");
  const history = (rows: { id: string; version: number; status: string; createdAt: Date; activatedAt: Date | null }[]) => <Card><CardTitle note="Signed loans always keep the version they were agreed on.">Versions</CardTitle><Table caption="Versions" rows={rows} columns={[{ label: "Version", cell: (v) => v.version }, { label: "Status", cell: (v) => <Status value={v.status} /> }, { label: "Created", cell: (v) => showTime(v.createdAt) }, { label: "Took effect", cell: (v) => v.activatedAt ? showTime(v.activatedAt) : "" }]} /></Card>;
  return (
    <div className="space-y-6">
      <PageHeader title="Products and policy">Changes create a new version and need a second person&apos;s approval.</PageHeader>
      <Tabs label="Products and policy" items={[...products.map((x) => ({ href: `/admin/products?view=${x.code}`, label: x.name, on: !policy && !emp && x.id === p?.id })), { href: "/admin/products?view=policy", label: "Credit policy", on: policy }, { href: "/admin/products?view=employers", label: "Employers", on: emp }]} />
      {emp ? <Card><CardTitle note="Only participating employers qualify for products limited to them.">Employers</CardTitle><Table caption="Employers" rows={employers} columns={[{ label: "Employer", cell: (e) => <span className="font-medium text-ink">{e.name}</span> }, { label: "State", cell: (e) => e.state ?? "" }, { label: "Participating", cell: (e) => <Badge tone={e.approved ? "good" : "neutral"}>{e.approved ? "Yes" : "No"}</Badge> }, { label: "", cell: (e) => u.permissions.has("products.propose") && <ActionButton size="sm" variant="secondary" method="PATCH" action={`/admin/employers/${e.id}`} body={{ approved: !e.approved }}>{e.approved ? "Remove" : "Mark as participating"}</ActionButton> }]} /></Card>
        : policy ? active ? <>{policies.some((v) => v.status === "PENDING_APPROVAL") && <Alert tone="info">A new version is waiting for approval.</Alert>}<Card><CardTitle note="Applies to every new assessment.">Credit policy, version {active.version}</CardTitle><fieldset disabled={!u.permissions.has("policy.propose")}><ConfigEditor key={active.id} kind="policy" action={`/admin/credit-policy/${active.id}`} value={active.config as never} /></fieldset></Card>{history(policies)}</> : <Alert tone="warn">No credit policy is active.</Alert>
        : p && live ? <>{p.versions.some((v) => v.status === "PENDING_APPROVAL") && <Alert tone="info">A new version is waiting for approval.</Alert>}<Card><CardTitle action={<Badge tone={p.active ? "good" : "neutral"}>{p.active ? "Offered" : "Not offered"}</Badge>}>{p.name}, version {live.version}</CardTitle><fieldset disabled={!u.permissions.has("products.propose")}><ConfigEditor key={live.id} kind="product" action={`/admin/loan-products/${p.id}`} value={live.config as never} meta={{ name: p.name, description: p.description, active: p.active }} /></fieldset></Card>{history(p.versions)}</> : <Alert tone="info">No products are set up.</Alert>}
    </div>
  );
}
