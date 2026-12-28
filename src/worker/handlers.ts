import { lagosToday } from "@/domain/dates";
import { db } from "@/server/db";
import { runNextJob, type JobHandler, type JobType } from "@/server/jobs";
import { expireOffer, runAssessment } from "@/server/services/applications";
import { confirmPayment, pollDisbursement, runDailyServicing, submitDisbursement } from "@/server/services/loans";
import { deliverNotification } from "@/server/services/notify";

export const handlers: Record<JobType, JobHandler> = {
  "notification.deliver": ({ id }) => deliverNotification(id),
  "disbursement.submit": ({ id }) => submitDisbursement(id),
  "disbursement.poll": ({ id, n }) => pollDisbursement(id, Number(n)),
  "payment.poll": async ({ id, n }) => {
    await confirmPayment(id);
    // Abandoned checkouts are re-checked for a day in case a webhook was missed.
    if ((await db.payment.findUnique({ where: { id } }))?.status === "PENDING" && Number(n) < 8)
      await db.job.createMany({ data: [{ type: "payment.poll", payload: { id, n: String(Number(n) + 1) }, runAt: new Date(Date.now() + 300_000 * 2 ** Number(n)), dedupeKey: `paypoll:${id}:${Number(n) + 1}` }], skipDuplicates: true });
  },
  "offer.expire": ({ id }) => expireOffer(id),
  "application.assess": ({ id }) => runAssessment(id),
  "servicing.daily": () => runDailyServicing(),
};

/** Runs everything that is due. Returns how many jobs ran. */
export async function drain(limit = 500): Promise<number> {
  let n = 0;
  while (n < limit && (await runNextJob(handlers))) n++;
  return n;
}
/** Queues servicing once per Lagos day, from 07:00, however many workers are running. */
export async function scheduleDaily(now = new Date()): Promise<void> {
  if (new Date(now.getTime() + 3_600_000).getUTCHours() < 7) return;
  await db.job.createMany({ data: [{ type: "servicing.daily", payload: {}, dedupeKey: `servicing:${lagosToday(now)}` }], skipDuplicates: true });
}
export async function runForever(signal: { stopped: boolean }): Promise<void> {
  let lastDaily = 0;
  while (!signal.stopped) {
    try {
      if (Date.now() - lastDaily > 60_000) {
        await scheduleDaily();
        lastDaily = Date.now();
      }
      if ((await drain(50)) > 0) continue;
    } catch (e) {
      console.error("Worker error:", (e as Error).message);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}
