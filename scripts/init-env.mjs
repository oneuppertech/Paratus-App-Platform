// Fills in missing local secrets with fresh random values. Never overwrites a value that is already set.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const current = existsSync(".env") ? readFileSync(".env", "utf8") : "";
const has = (k) => new RegExp(`^${k}=\\s*["']?[^\\s"'#]`, "m").test(current);
const defaults = {
  APP_ENV: "development", APP_URL: "http://localhost:3000", DATABASE_URL: "postgresql://paratus:paratus@localhost:5432/paratus",
  ENCRYPTION_KEY: randomBytes(32).toString("base64"), HASH_KEY: randomBytes(32).toString("base64"), WEBHOOK_SECRET: randomBytes(32).toString("hex"),
  WORKER_INLINE: "true", SANDBOX_TOOLS: "true",
};
const added = Object.entries(defaults).filter(([k]) => !has(k));
if (added.length) writeFileSync(".env", `${current.trimEnd()}\n${added.map(([k, v]) => `${k}=${v}`).join("\n")}\n`.trimStart(), { mode: 0o600 });
console.log(added.length ? `.env: added ${added.map(([k]) => k).join(", ")}` : ".env already complete");
