import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { env } from "./env";

const encKey = () => Buffer.from(env.ENCRYPTION_KEY, "base64");
const hashKey = () => Buffer.from(env.HASH_KEY, "base64");

/** AES-256-GCM. The context binds a ciphertext to its purpose so it cannot be swapped into another column. */
export function encryptBytes(plain: Buffer, context: string): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", encKey(), iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), body]);
}
export function decryptBytes(data: Buffer, context: string): Buffer {
  if (data[0] !== 1) throw new Error("Unknown encryption version");
  const d = createDecipheriv("aes-256-gcm", encKey(), data.subarray(1, 13)).setAAD(Buffer.from(context));
  d.setAuthTag(data.subarray(13, 29));
  return Buffer.concat([d.update(data.subarray(29)), d.final()]);
}
export const encrypt = (plain: string, context: string): string => encryptBytes(Buffer.from(plain, "utf8"), context).toString("base64");
export const decrypt = (data: string, context: string): string => decryptBytes(Buffer.from(data, "base64"), context).toString("utf8");

/** Keyed hash for lookups and duplicate checks on low-entropy identifiers. */
export const blindIndex = (value: string, context: string): string => createHmac("sha256", hashKey()).update(`${context}:${value}`).digest("hex");
export const sha256 = (value: string | Buffer): string => createHash("sha256").update(value).digest("hex");

export const newToken = (): string => randomBytes(32).toString("base64url");
export const hashToken = (token: string): string => sha256(token);
export const newOtp = (length: number): string => String(randomInt(0, 10 ** length)).padStart(length, "0");

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const SCRYPT = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const derive = (password: string, salt: Buffer): Promise<Buffer> =>
  new Promise((ok, fail) => scrypt(password.normalize("NFKC"), salt, 32, SCRYPT, (e, k) => (e ? fail(e) : ok(k))));
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await derive(password, salt)).toString("base64")}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split("$");
  return timingSafeEqual(await derive(password, Buffer.from(salt, "base64")), Buffer.from(hash, "base64"));
}

// TOTP (RFC 6238, SHA-1, 30 seconds, 6 digits)
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const newTotpSecret = (): string => Array.from(randomBytes(32), (b) => B32[b % 32]).join("");
function base32(s: string): Buffer {
  let bits = "";
  for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, "0");
  return Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
}
export function totpAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", base32(secret)).update(counter).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
export const totpStep = (now = Date.now()): number => Math.floor(now / 30_000);
/** Returns the accepted time step, or null. A step at or before `lastStep` is a replay. */
export function verifyTotp(secret: string, code: string, lastStep: number): number | null {
  for (const step of [totpStep(), totpStep() - 1, totpStep() + 1]) if (step > lastStep && safeEqual(totpAt(secret, step), code)) return step;
  return null;
}

/** Stripe-style webhook signature: `t=<unix>,v1=<hmac of "t.body">`. */
export function signWebhook(body: string, timestamp = Math.floor(Date.now() / 1000)): string {
  return `t=${timestamp},v1=${createHmac("sha256", env.WEBHOOK_SECRET).update(`${timestamp}.${body}`).digest("hex")}`;
}
export function verifyWebhook(body: string, header: string | null, toleranceSeconds = 300): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "");
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > toleranceSeconds) return false;
  return safeEqual(signWebhook(body, Number(m[1])), header!);
}
