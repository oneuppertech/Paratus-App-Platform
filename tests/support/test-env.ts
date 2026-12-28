export const WORKERS = 3;
const base = new URL(process.env.TEST_DATABASE_URL ?? "postgresql://paratus:paratus@localhost:5432/paratus_test");
/** Each test worker has its own database, so files can run side by side. */
export const workerDatabase = (n: number | string): string => { const u = new URL(base); u.pathname = u.pathname.replace(/_test$/, `_${n}_test`); return u.href; };
/** Throwaway keys, no Redis, and only databases whose names end in _test. */
export const testEnv = (database: string): Record<string, string> => ({
  APP_ENV: "test", APP_URL: "http://localhost:3000", DATABASE_URL: database, REDIS_URL: "", SANDBOX_TOOLS: "true", WORKER_INLINE: "false", STORAGE_DIR: "./storage/test",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"), HASH_KEY: Buffer.alloc(32, 2).toString("base64"), WEBHOOK_SECRET: "test-webhook-secret-".padEnd(40, "x"),
});
