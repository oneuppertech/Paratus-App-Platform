import { db, json, type Tx } from "./db";

export type JobType = "notification.deliver" | "disbursement.submit" | "disbursement.poll" | "payment.poll" | "offer.expire" | "servicing.daily" | "application.assess";
export type JobHandler = (payload: Record<string, string>, attempt: number) => Promise<void>;

export async function enqueue(tx: Tx, type: JobType, payload: Record<string, string>, o: { runAt?: Date; dedupeKey?: string } = {}): Promise<void> {
  await tx.job.createMany({ data: [{ type, payload: json(payload), runAt: o.runAt ?? new Date(), dedupeKey: o.dedupeKey }], skipDuplicates: true });
}

const MAX_ATTEMPTS = 8;
/** A job locked this long belonged to a worker that died, so another may take it. Handlers are idempotent. */
const STALE = "5 minutes";

export async function runNextJob(handlers: Record<JobType, JobHandler>): Promise<boolean> {
  const claimed = await db.$queryRaw<{ id: string; type: JobType; payload: Record<string, string>; attempts: number }[]>`
    UPDATE jobs SET status = 'RUNNING', locked_at = now(), attempts = attempts + 1
    WHERE id = (
      SELECT id FROM jobs
      WHERE (status = 'READY' AND run_at <= now()) OR (status = 'RUNNING' AND locked_at < now() - ${STALE}::interval)
      ORDER BY run_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id, type, payload, attempts`;
  const job = claimed[0];
  if (!job) return false;
  try {
    await handlers[job.type](job.payload, job.attempts);
    await db.job.update({ where: { id: job.id }, data: { status: "DONE", lastError: null } });
  } catch (e) {
    const dead = job.attempts >= MAX_ATTEMPTS;
    await db.job.update({
      where: { id: job.id },
      data: { status: dead ? "DEAD" : "READY", lockedAt: null, lastError: String((e as Error).message).slice(0, 500), runAt: new Date(Date.now() + Math.min(3_600_000, 2 ** job.attempts * 2_000)) },
    });
    if (dead) console.error(`Job ${job.type} ${job.id} failed permanently`);
  }
  return true;
}
