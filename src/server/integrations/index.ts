import { db } from "@/server/db";
import { env, type Env } from "@/server/env";
import { mockProviders } from "./mock";
import { ProviderError, type Integration, type Providers } from "./types";

export * from "./types";

/** Register live adapters here, keyed by the value of the matching PROVIDER_* variable. */
const registry: { [K in Integration]: Record<string, Providers[K]> } = {
  identity: { mock: mockProviders.identity }, sms: { mock: mockProviders.sms }, email: { mock: mockProviders.email }, bank: { mock: mockProviders.bank },
  openBanking: { mock: mockProviders.openBanking }, bureau: { mock: mockProviders.bureau }, payments: { mock: mockProviders.payments },
  disbursement: { mock: mockProviders.disbursement }, directDebit: { mock: mockProviders.directDebit }, screening: { mock: mockProviders.screening },
  address: { mock: mockProviders.address }, documents: { mock: mockProviders.documents }, malware: { mock: mockProviders.malware },
};
export const PROVIDER_ENV: Record<Integration, keyof Env> = {
  identity: "PROVIDER_IDENTITY", sms: "PROVIDER_SMS", email: "PROVIDER_EMAIL", bank: "PROVIDER_BANK", openBanking: "PROVIDER_OPEN_BANKING",
  bureau: "PROVIDER_BUREAU", payments: "PROVIDER_PAYMENTS", disbursement: "PROVIDER_DISBURSEMENT", directDebit: "PROVIDER_DIRECT_DEBIT",
  screening: "PROVIDER_SCREENING", address: "PROVIDER_ADDRESS", documents: "PROVIDER_DOCUMENTS", malware: "PROVIDER_MALWARE",
};
export function getProvider<K extends Integration>(k: K): Providers[K] {
  const name = String(env[PROVIDER_ENV[k]]);
  const found = registry[k][name];
  if (!found) throw new Error(`No ${k} adapter named "${name}" is registered`);
  return found;
}

interface Breaker { failures: number; openUntil: number }
const breakers = new Map<Integration, Breaker>();
const TRIP_AFTER = 5;
const OPEN_MS = 30_000;
export const breakerState = (k: Integration): "CLOSED" | "OPEN" => ((breakers.get(k)?.openUntil ?? 0) > Date.now() ? "OPEN" : "CLOSED");
export const resetBreakers = () => breakers.clear();

/**
 * The only way business code reaches a provider: adds a timeout, bounded retries for transient
 * faults, a circuit breaker and a call log. Logs hold references and timings, never identity data.
 * Pass retries: 0 for calls that are not safe to repeat.
 */
export async function call<K extends Integration, T>(k: K, operation: string, fn: (p: Providers[K]) => Promise<T>, o: { timeoutMs?: number; retries?: number } = {}): Promise<T> {
  const { timeoutMs = 10_000, retries = 1 } = o;
  const p = getProvider(k);
  const started = Date.now();
  const breaker = breakers.get(k) ?? { failures: 0, openUntil: 0 };
  breakers.set(k, breaker);
  let attempts = 0;
  let error: ProviderError | null = null;
  let result: T | undefined;

  if (breaker.openUntil > Date.now()) error = new ProviderError("UNAVAILABLE", `${k} circuit is open`);
  else
    for (;;) {
      attempts++;
      let timer: NodeJS.Timeout | undefined;
      try {
        result = await Promise.race([
          fn(p),
          new Promise<never>((_, fail) => { timer = setTimeout(() => fail(new ProviderError("TIMEOUT", `${operation} timed out`)), timeoutMs); }),
        ]);
        error = null;
        breaker.failures = 0;
        break;
      } catch (e) {
        error = e instanceof ProviderError ? e : new ProviderError("ERROR", (e as Error).message);
        const transient = error.kind !== "REJECTED";
        if (transient && ++breaker.failures >= TRIP_AFTER) breaker.openUntil = Date.now() + OPEN_MS;
        if (!transient || attempts > retries || breaker.openUntil > Date.now()) break;
        await new Promise((r) => setTimeout(r, 150 * 2 ** attempts));
      } finally {
        clearTimeout(timer);
      }
    }

  const providerRef = result && typeof result === "object" ? ((result as { reference?: string }).reference ?? (result as { providerRef?: string }).providerRef) : undefined;
  await db.integrationCall.create({ data: { integration: k, provider: p.name, operation, providerRef, ok: !error, errorKind: error?.kind, attempts, durationMs: Date.now() - started } });
  if (error) throw error;
  return result as T;
}
