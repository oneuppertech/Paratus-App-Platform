import type { Metadata } from "next";
import { ActionButton, ActionForm } from "@/components/form";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";

export const metadata: Metadata = { title: "Notifications" };
export default async function Notifications() {
  const { customer: c, user } = await requireCustomer();
  const [rows, u] = await Promise.all([db.notification.findMany({ where: { customerId: c.id, channel: "IN_APP" }, orderBy: { createdAt: "desc" }, take: 60 }), db.user.findUniqueOrThrow({ where: { id: user.id } })]);
  return (
    <div className="space-y-6">
      <PageHeader title="Notifications" action={rows.some((r) => !r.readAt) && <ActionButton action="/notifications/read" variant="secondary">Mark all as read</ActionButton>} />
      <Card>{rows.length ? <ul className="divide-y divide-line">{rows.map((r) => <li key={r.id} className="flex gap-3 py-4 first:pt-0 last:pb-0"><span aria-hidden className={`mt-2 size-2 shrink-0 rounded-full ${r.readAt ? "bg-transparent" : "bg-brand"}`} /><div className="min-w-0"><p className="font-semibold text-ink">{r.subject}{!r.readAt && <span className="sr-only"> (unread)</span>}</p><p className="mt-0.5">{r.body}</p><p className="mt-1 text-sm text-muted">{showTime(r.createdAt)}</p></div></li>)}</ul> : <Empty title="No notifications yet" />}</Card>
      <Card><CardTitle note="Security, decision and overdue messages are always sent.">Preferences</CardTitle><ActionForm method="PATCH" action="/profile/preferences" submit="Save preferences" submitLook={{ variant: "secondary" }} success="Preferences saved." defaults={{ repaymentSms: (u.notifyPrefs as { repaymentSms?: boolean } | null)?.repaymentSms ?? true }} fields={[{ name: "repaymentSms", label: "Text me before a repayment is due", type: "check" }]} /></Card>
    </div>
  );
}
