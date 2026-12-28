import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@/generated/prisma/client";
import { env } from "./env";

/** BIGINT kobo arrives as bigint; convert once here so all code works with exact integer numbers. */
function toNumbers<T>(v: T): T {
  if (typeof v === "bigint") {
    const n = Number(v);
    if (!Number.isSafeInteger(n)) throw new RangeError("Amount exceeds the safe integer range");
    return n as T;
  }
  if (Array.isArray(v)) return v.map(toNumbers) as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, unknown>;
    for (const k of Object.keys(o)) o[k] = toNumbers(o[k]);
  }
  return v;
}

const create = (max: number) =>
  new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL, max }) }).$extends({
    query: { $allOperations: async ({ args, query }) => toNumbers(await query(args)) },
  });
export type Db = ReturnType<typeof create>;
export type Tx = Omit<Db, "$transaction" | "$connect" | "$disconnect" | "$extends">;

const globals = globalThis as unknown as { paratusDb?: Db; paratusConfigDb?: Db };
export const db = new Proxy({} as Db, { get: (_, k) => Reflect.get((globals.paratusDb ??= create(15)), k) });
/**
 * Separate small pool for settings and templates, which are read while a transaction is open.
 * Sharing the main pool could leave every connection waiting for another one under load.
 */
export const configDb = new Proxy({} as Db, { get: (_, k) => Reflect.get((globals.paratusConfigDb ??= create(3)), k) });

/** Runs a transaction, retrying when PostgreSQL reports a deadlock or serialisation conflict. */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.$transaction((tx) => fn(tx as unknown as Tx), { timeout: 20_000, maxWait: 10_000 });
    } catch (e) {
      const conflict = (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") || /40P01|40001|deadlock/.test(String((e as Error).message));
      if (!conflict || attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 20 * 2 ** attempt + Math.random() * 30));
    }
  }
}
export const isUniqueViolation = (e: unknown): boolean => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Row lock for read-modify-write on money and status. */
export const lockLoan = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM loans WHERE id = ${id} FOR UPDATE`;
export const lockApplication = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM loan_applications WHERE id = ${id} FOR UPDATE`;
export const lockCustomer = (tx: Tx, id: string) => tx.$queryRaw`SELECT id FROM customers WHERE id = ${id} FOR UPDATE`;
export type Json = Prisma.InputJsonValue;
/** Strips undefined and class instances for JSON columns. */
export const json = (v: unknown): Json => JSON.parse(JSON.stringify(v)) as Json;
