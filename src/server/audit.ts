import { sha256 } from "./crypto";
import { db, json, type Tx } from "./db";

export interface Actor { id: string | null; label: string; ip?: string | null }
export const SYSTEM: Actor = { id: null, label: "System" };

const GENESIS = "0".repeat(64);
const canonical = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`
  : JSON.stringify(v);
interface Row { at: Date; actorId: string | null; actorLabel: string; action: string; entity: string; entityId: string | null; detail: unknown; prevHash: string }
const digest = (r: Row) => sha256(canonical([r.at.toISOString(), r.actorId, r.actorLabel, r.action, r.entity, r.entityId, r.detail, r.prevHash]));

/**
 * Appends to the hash chain in the caller's transaction, so an action and its record commit together.
 * Never pass BVN, NIN, passwords, codes or full account numbers in `detail`.
 */
export async function audit(tx: Tx, actor: Actor, action: string, entity: string, entityId: string | null, detail: Record<string, unknown> = {}): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(727001)`;
  const last = await tx.auditLog.findFirst({ orderBy: { seq: "desc" }, select: { hash: true } });
  const row: Row = { at: new Date(), actorId: actor.id, actorLabel: actor.label, action, entity, entityId, detail: json(detail), prevHash: last?.hash ?? GENESIS };
  await tx.auditLog.create({ data: { ...row, detail: json(detail), ip: actor.ip ?? null, hash: digest(row) } });
}

/** Recomputes the whole chain. Returns the first broken row, if any. */
export async function verifyAuditChain(): Promise<{ ok: boolean; checked: number; brokenAt: number | null }> {
  let prev = GENESIS;
  let checked = 0;
  let cursor = 0;
  for (;;) {
    const rows = await db.auditLog.findMany({ where: { seq: { gt: cursor } }, orderBy: { seq: "asc" }, take: 1000 });
    if (!rows.length) return { ok: true, checked, brokenAt: null };
    for (const r of rows) {
      if (r.prevHash !== prev || digest(r) !== r.hash) return { ok: false, checked, brokenAt: r.seq };
      prev = r.hash;
      checked++;
    }
    cursor = rows.at(-1)!.seq;
  }
}

export async function securityEvent(type: string, e: { userId?: string | null; subject?: string; ip?: string | null; detail?: Record<string, unknown> } = {}): Promise<void> {
  await db.securityEvent.create({ data: { type, userId: e.userId, subject: e.subject, ip: e.ip, detail: json(e.detail ?? {}) } });
}
