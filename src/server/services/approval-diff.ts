import { formatNaira } from "@/domain/money";
import type { ApprovalType } from "@/domain/permissions";
import { db } from "../db";
import { getSetting, isSettingKey } from "../settings";

type Flat = Record<string, unknown>;
const flat = (v: unknown, at = ""): Flat => (v && typeof v === "object" && !(Array.isArray(v) && v.every((x) => typeof x !== "object")) ? Object.assign({}, ...Object.entries(v).map(([k, x]) => flat(x, at ? `${at}.${k}` : k))) : { [at]: v });
const show = (k: string, v: unknown) => (v === undefined ? "Not set" : v === null ? "None" : Array.isArray(v) ? v.join(", ") : typeof v === "boolean" ? (v ? "Yes" : "No") : /Kobo$/.test(k) ? formatNaira(Number(v)) : /Bps$/.test(k) ? `${Number(v) / 100}%` : String(v) || "Empty");

/** What a configuration request would change, compared with what is live, so the checker sees every difference. */
export async function changeList(type: ApprovalType, payload: unknown): Promise<{ label: string; from: string; to: string }[]> {
  const p = payload as Record<string, unknown>;
  let before: unknown = {}, after: unknown = {};
  if (type === "SETTING_CHANGE" && isSettingKey(String(p.key))) { before = await getSetting(String(p.key) as "company"); after = p.value; }
  else if (type === "POLICY_CHANGE") { after = (await db.creditPolicyVersion.findUnique({ where: { id: String(p.versionId) } }))?.config; before = (await db.creditPolicyVersion.findFirst({ where: { status: "ACTIVE" } }))?.config; }
  else if (type === "PRODUCT_CHANGE") {
    const v = await db.loanProductVersion.findUnique({ where: { id: String(p.versionId) }, include: { product: { include: { versions: { where: { status: "ACTIVE" } } } } } });
    if (!v) return [];
    after = { name: p.name, description: p.description, active: p.active, ...(v.config as object) };
    before = { name: v.product.name, description: v.product.description, active: v.product.active, ...((v.product.versions[0]?.config as object) ?? {}) };
  } else return [];
  const a = flat(before), b = flat(after);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => ({ label: k.replace(/Kobo$|Bps$/, "").split(".").map((s) => (/^\d+$/.test(s) ? String(Number(s) + 1) : s.replace(/([A-Z])/g, " $1").toLowerCase())).join(" ").replace(/^./, (c) => c.toUpperCase()), from: show(k, a[k]), to: show(k, b[k]) }));
}
