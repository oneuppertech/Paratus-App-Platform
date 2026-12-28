import { randomBytes } from "node:crypto";

/** Human-friendly references without look-alike characters. Random, so they reveal no volumes. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export function newRef(prefix: string): string {
  return `${prefix}-${Array.from(randomBytes(8), (b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}
