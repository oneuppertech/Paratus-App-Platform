import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { decryptBytes, encryptBytes } from "./crypto";
import { env } from "./env";

/** Encrypted file store outside the web root. Swap for S3-compatible storage by implementing the same two functions. */
const path = (key: string) => {
  if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error("Invalid storage key");
  return join(resolve(env.STORAGE_DIR), key);
};
export async function putFile(bytes: Buffer): Promise<string> {
  const key = randomUUID();
  await mkdir(resolve(env.STORAGE_DIR), { recursive: true });
  await writeFile(path(key), encryptBytes(bytes, `file:${key}`), { mode: 0o600 });
  return key;
}
export const getFile = async (key: string): Promise<Buffer> => decryptBytes(await readFile(path(key)), `file:${key}`);
