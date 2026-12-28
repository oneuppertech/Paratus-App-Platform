export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  // Read the configuration now, so a bad production setup stops the server instead of failing on first use.
  const { env } = await import("./server/env");
  if (!env.WORKER_INLINE) return;
  const g = globalThis as { paratusWorker?: boolean };
  if (g.paratusWorker) return;
  g.paratusWorker = true;
  const { runForever } = await import("./worker/handlers");
  void runForever({ stopped: false });
}
