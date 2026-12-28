import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);
async function on<T>(url: string, work: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await work(c); } finally { await c.end(); }
}
/** Creates the database if needed, applies migrations, empties it and loads reference data. */
export async function freshDatabase(env: Record<string, string>): Promise<void> {
  const url = new URL(env.DATABASE_URL), name = url.pathname.slice(1);
  // Everything in it is erased, so refuse anything not plainly named as a test database.
  if (!/^\w+_test$/.test(name)) throw new Error(`Refusing to erase ${name}: test database names must end in _test`);
  const server = new URL(url);
  server.pathname = "/postgres";
  await on(server.href, async (c) => { if (!(await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [name])).rowCount) await c.query(`CREATE DATABASE "${name}"`); });
  const opts = { env: { ...process.env, ...env } };
  await run("npx", ["prisma", "migrate", "deploy"], opts);
  await on(url.href, async (c) => {
    const { rows } = await c.query<{ t: string }>("SELECT quote_ident(tablename) AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'");
    await c.query(`TRUNCATE ${rows.map((r) => r.t).join(", ")} RESTART IDENTITY CASCADE`);
  });
  await run("npx", ["tsx", "prisma/seed-reference.ts"], opts);
}
