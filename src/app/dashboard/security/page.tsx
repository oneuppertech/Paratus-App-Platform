import type { Metadata } from "next";
import { ActionButton, ActionForm } from "@/components/form";
import { Badge, Card, CardTitle, PageHeader, Table } from "@/components/ui";
import { showTime } from "@/lib/format";
import { db } from "@/server/db";
import { requireCustomer } from "@/server/page";

export const metadata: Metadata = { title: "Security" };
const device = (ua: string | null) => (!ua ? "Unknown device" : `${/Edg/.test(ua) ? "Edge" : /Chrome/.test(ua) ? "Chrome" : /Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "Browser"} on ${/iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Linux"}`);
export default async function Security() {
  const { user } = await requireCustomer();
  const [sessions, past, failed] = await Promise.all([db.session.findMany({ where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, take: 20 }), db.session.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 10 }), db.securityEvent.findMany({ where: { userId: user.id, type: { in: ["LOGIN_FAILED", "ACCOUNT_LOCKED", "LOGIN_WHILE_LOCKED"] } }, orderBy: { createdAt: "desc" }, take: 10 })]);
  const history = [...past.map((s) => ({ id: s.id, at: s.createdAt, device: device(s.userAgent), ok: true })), ...failed.map((f) => ({ id: f.id, at: f.createdAt, device: "", ok: false }))].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10);
  return (
    <div className="space-y-6">
      <PageHeader title="Security">Paratus staff will never ask for your password or a verification code.</PageHeader>
      <Card><CardTitle note="Other devices are signed out when you change it.">Change password</CardTitle><div className="max-w-md"><ActionForm action="/auth/change-password" schema="changePasswordSchema" submit="Change password" resetAfter success="Your password has been changed." fields={[{ name: "currentPassword", label: "Current password", type: "password", autoComplete: "current-password" }, { name: "password", label: "New password", type: "password", autoComplete: "new-password", hint: "At least 12 characters, with upper and lower case letters and a number" }, { name: "confirmPassword", label: "Confirm new password", type: "password", autoComplete: "new-password" }]} /></div></Card>
      <Card><CardTitle>Signed-in devices</CardTitle><Table caption="Signed-in devices" rows={sessions} columns={[{ label: "Device", cell: (s) => <span className="text-ink">{device(s.userAgent)}</span> }, { label: "Last active", cell: (s) => showTime(s.lastSeenAt) }, { label: "", right: true, cell: (s) => s.id === user.sessionId ? <Badge tone="good">This device</Badge> : <ActionButton action={`/profile/sessions/${s.id}/revoke`} variant="secondary" size="sm">Sign out</ActionButton> }]} /></Card>
      <Card><CardTitle>Recent sign-ins</CardTitle><Table caption="Recent sign-ins" rows={history} columns={[{ label: "When", cell: (h) => showTime(h.at) }, { label: "Device", cell: (h) => h.device }, { label: "Result", cell: (h) => <Badge tone={h.ok ? "good" : "bad"}>{h.ok ? "Signed in" : "Failed"}</Badge> }]} /></Card>
    </div>
  );
}
