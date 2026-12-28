import "dotenv/config";
import { z } from "zod";

const flag = z.enum(["true", "false"]).default("false").transform((v) => v === "true");
const key = (name: string) => z.string().refine((v) => Buffer.from(v, "base64").length === 32, `${name} must be 32 bytes, base64 encoded`);
const provider = z.string().default("mock");

const schema = z.object({
  APP_ENV: z.enum(["development", "test", "sandbox", "staging", "production"]).default("development"),
  APP_URL: z.url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  ENCRYPTION_KEY: key("ENCRYPTION_KEY"),
  HASH_KEY: key("HASH_KEY"),
  WEBHOOK_SECRET: z.string().min(32),
  STORAGE_DIR: z.string().default("./storage"),
  /** Number of reverse proxies in front of the app; used to read the client IP safely. */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(1).default(1),
  /** Runs the job worker inside the web process. Convenient locally; use `npm run worker` when deployed. */
  WORKER_INLINE: flag,
  /** Exposes /sandbox with test identities, captured messages and staff MFA codes. */
  SANDBOX_TOOLS: flag,
  PROVIDER_IDENTITY: provider, PROVIDER_SMS: provider, PROVIDER_EMAIL: provider, PROVIDER_BANK: provider,
  PROVIDER_OPEN_BANKING: provider, PROVIDER_BUREAU: provider, PROVIDER_PAYMENTS: provider, PROVIDER_DISBURSEMENT: provider,
  PROVIDER_DIRECT_DEBIT: provider, PROVIDER_SCREENING: provider, PROVIDER_ADDRESS: provider, PROVIDER_DOCUMENTS: provider, PROVIDER_MALWARE: provider,
});
export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) throw new Error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
  const env = parsed.data;
  if (env.APP_ENV === "production") {
    const mocks = Object.entries(env).filter(([k, v]) => k.startsWith("PROVIDER_") && v === "mock").map(([k]) => k);
    if (mocks.length) throw new Error(`Production cannot run on mock providers. Configure: ${mocks.join(", ")}`);
    if (env.SANDBOX_TOOLS) throw new Error("SANDBOX_TOOLS must be off in production");
    if (!env.APP_URL.startsWith("https://")) throw new Error("APP_URL must use https in production");
  }
  return env;
}

let cached: Env | undefined;
/** Read lazily so that `next build` does not need runtime secrets. */
export const env = new Proxy({} as Env, { get: (_, k: string) => (cached ??= load())[k as keyof Env] });
export const isProduction = () => env.APP_ENV === "production";
