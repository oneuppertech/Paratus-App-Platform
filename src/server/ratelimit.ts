import Redis from "ioredis";
import { env } from "./env";

let redis: Redis | null | undefined;
const local = new Map<string, { count: number; resetAt: number }>();

function client(): Redis | null {
  if (redis === undefined) {
    redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 1000, enableOfflineQueue: true }) : null;
    redis?.on("error", () => {});
  }
  return redis;
}

/** Fixed window. Uses Redis when configured so limits hold across instances; falls back to this process if Redis is down. */
export async function hit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const r = client();
  if (r) {
    try {
      const k = `rl:${key}`;
      const results = await r.multi().incr(k).expire(k, windowSeconds, "NX").exec();
      return Number(results?.[0]?.[1] ?? 1) <= limit;
    } catch {
      // fall through to the in-process counter
    }
  }
  const now = Date.now();
  if (local.size > 50_000) for (const [k, v] of local) if (v.resetAt < now) local.delete(k);
  const entry = local.get(key);
  if (!entry || entry.resetAt < now) {
    local.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return true;
  }
  return ++entry.count <= limit;
}
