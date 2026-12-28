import type { Metadata } from "next";
import { ConfigEditor } from "@/components/config-editor";
import { Tabs } from "@/components/filters";
import { ActionDialog, ActionForm } from "@/components/form";
import { Badge, Card, CardTitle, PageHeader, Table } from "@/components/ui";
import { showDate } from "@/lib/format";
import { words } from "@/lib/status";
import { db } from "@/server/db";
import { one, requireAdmin, type Search } from "@/server/page";
import { getSetting, isSettingKey, SETTINGS } from "@/server/settings";

export const metadata: Metadata = { title: "Settings" };
export default async function Settings({ searchParams }: { searchParams: Search }) {
  const u = await requireAdmin("settings.view", "settings.manage");
  const want = one((await searchParams).view) ?? "company";
  const tab = isSettingKey(want) || ["templates", "holidays"].includes(want) ? want : "company";
  const edit = u.permissions.has("settings.manage");
  return (
    <><PageHeader title="Settings">Changes to these values need a second person&apos;s approval. Never enter passwords or API keys here.</PageHeader>
      <Tabs label="Settings" items={[...Object.entries(SETTINGS).map(([k, s]) => ({ href: `/admin/settings?view=${k}`, label: s.title, on: k === tab })), { href: "/admin/settings?view=templates", label: "Message templates", on: tab === "templates" }, { href: "/admin/settings?view=holidays", label: "Public holidays", on: tab === "holidays" }]} />
      {tab === "templates" ? <Card><Table caption="Message templates" rows={(await db.notificationTemplate.findMany({ orderBy: { key: "asc" } })).map((t) => ({ ...t, id: t.key }))} columns={[{ label: "Message", cell: (t) => <span className="font-medium text-ink">{t.name}</span> }, { label: "Type", cell: (t) => words(t.category) }, { label: "Sent by", cell: (t) => t.channels.map(words).join(", ") }, { label: "Subject", cell: (t) => <span className="block max-w-xs whitespace-normal">{t.subject}</span> }, { label: "", cell: (t) => edit && <ActionDialog trigger="Edit" title={t.name} intro="Words in double curly brackets are filled in automatically. Keep them." look={{ variant: "secondary", size: "sm" }} method="PATCH" action={`/admin/templates/${t.key}`} submit="Save" fields={[{ name: "subject", label: "Subject" }, { name: "body", label: "Message", type: "textarea", rows: 7 }, { name: "sms", label: "Text message", type: "textarea", rows: 3, optional: true }]} defaults={{ subject: t.subject, body: t.body, sms: t.sms ?? "" }} /> }]} /></Card>
        : tab === "holidays" ? <div className="space-y-6">{edit && <Card><CardTitle note="Islamic holidays depend on official announcements, so add them when declared. Affects new schedules only.">Add a public holiday</CardTitle><ActionForm action="/admin/holidays" submit="Add holiday" success="Added." resetAfter fields={[{ name: "date", label: "Date", type: "date", half: true }, { name: "name", label: "Name", half: true }]} /></Card>}<Card><Table caption="Public holidays" rows={(await db.publicHoliday.findMany({ orderBy: { date: "asc" } })).map((h) => ({ ...h, id: h.date.toISOString() }))} columns={[{ label: "Date", cell: (h) => showDate(h.date) }, { label: "Holiday", cell: (h) => h.name }]} /></Card></div>
        : isSettingKey(tab) && <Card><CardTitle action={!edit && <Badge>View only</Badge>}>{SETTINGS[tab].title}</CardTitle><fieldset disabled={!edit}><ConfigEditor key={tab} kind="setting" settingKey={tab} method="POST" action="/admin/approvals" value={(await getSetting(tab)) as never} /></fieldset></Card>}
    </>
  );
}
