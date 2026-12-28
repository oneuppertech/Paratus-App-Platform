import { configDb, db, type Tx } from "../db";
import { env } from "../env";
import { call } from "../integrations";
import { enqueue } from "../jobs";
import { getSetting } from "../settings";
import { TEMPLATES } from "./templates";

type Vars = Record<string, string>;
const fill = (s: string, vars: Vars) => s.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? "");
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function template(key: string) {
  const live = await configDb.notificationTemplate.findUnique({ where: { key } });
  const seed = TEMPLATES.find((x) => x.key === key);
  const found = live ?? seed;
  if (!found) throw new Error(`Unknown template ${key}`);
  return { ...found, sms: found.sms ?? null };
}
async function baseVars(): Promise<Vars> {
  const c = await getSetting("company");
  return { supportPhone: c.supportPhone, supportEmail: c.supportEmail };
}

/** Queues a templated message on every channel the template and the customer's preferences allow. */
export async function notify(tx: Tx, customerId: string, key: string, vars: Vars = {}): Promise<void> {
  const [tpl, base, customer] = await Promise.all([
    template(key), baseVars(), tx.customer.findUniqueOrThrow({ where: { id: customerId }, include: { user: { select: { notifyPrefs: true } } } }),
  ]);
  const all: Vars = { name: customer.firstName, ...base, ...vars };
  const prefs = (customer.user?.notifyPrefs ?? {}) as Record<string, boolean>;
  // Only repayment SMS can be switched off; security and legal messages always go out.
  const muted = tpl.category === "Repayment" && prefs.repaymentSms === false;
  for (const channel of tpl.channels) {
    if (channel === "EMAIL" && !customer.email) continue;
    if (channel === "SMS" && muted) continue;
    const inApp = channel === "IN_APP";
    const n = await tx.notification.create({
      data: { customerId, templateKey: key, channel, subject: fill(tpl.subject, all), body: fill(channel === "SMS" ? (tpl.sms ?? tpl.subject) : tpl.body, all), status: inApp ? "SENT" : "QUEUED", sentAt: inApp ? new Date() : null },
    });
    if (!inApp) await enqueue(tx, "notification.deliver", { id: n.id }, { dedupeKey: `notify:${n.id}` });
  }
}

export function emailHtml(subject: string, text: string): string {
  const body = escape(text)
    .replace(/([A-Z][\w ]{2,40}): (https?:\/\/[^\s<]+)/g, '<a href="$2" style="display:inline-block;background:#a40000;color:#fff;padding:12px 22px;border-radius:10px;text-decoration:none;font-weight:600">$1</a>')
    .replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(subject)}</title></head><body style="margin:0;background:#f6f4f4;font-family:Helvetica,Arial,sans-serif;color:#171415"><div style="max-width:560px;margin:0 auto;padding:32px 20px"><div style="font-weight:800;letter-spacing:.12em;color:#a40000">PARATUS</div><div style="background:#fff;border-radius:14px;padding:28px;margin-top:16px;line-height:1.55"><p>${body}</p></div></div></body></html>`;
}

export async function deliverNotification(id: string): Promise<void> {
  const n = await db.notification.findUnique({ where: { id }, include: { customer: true } });
  if (!n || n.status !== "QUEUED") return;
  try {
    const r = n.channel === "EMAIL"
      ? await call("email", "send", (p) => p.send({ to: n.customer.email!, subject: n.subject, text: n.body, html: emailHtml(n.subject, n.body), idempotencyKey: n.id }), { retries: 0 })
      : await call("sms", "send", (p) => p.send({ to: n.customer.phone, body: n.body, idempotencyKey: n.id }), { retries: 0 });
    await db.notification.update({ where: { id }, data: { status: "SENT", sentAt: new Date(), providerRef: r.reference, attempts: { increment: 1 } } });
  } catch (e) {
    await db.notification.update({ where: { id }, data: { attempts: { increment: 1 }, error: (e as Error).message.slice(0, 300) } });
    throw e;
  }
}

/**
 * Sends a message that contains a secret (link or code) straight to the carrier. Our own
 * notification log keeps only a redacted copy, so the secret is never stored here.
 */
export async function sendSecretEmail(to: string, key: string, vars: Vars, customerId?: string): Promise<void> {
  const tpl = await template(key);
  const all = { ...(await baseVars()), ...vars };
  const subject = fill(tpl.subject, all);
  const text = fill(tpl.body, all);
  await call("email", "send", (p) => p.send({ to, subject, text, html: emailHtml(subject, text), idempotencyKey: crypto.randomUUID() }));
  if (customerId) await db.notification.create({ data: { customerId, templateKey: key, channel: "EMAIL", subject, body: "[Secure link: content not stored]", status: "SENT", sentAt: new Date() } });
}
export const appLink = (path: string): string => new URL(path, env.APP_URL).toString();
