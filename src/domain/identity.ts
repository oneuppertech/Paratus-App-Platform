import type { IsoDate } from "./dates";

export interface IdentityRecord {
  firstName: string;
  middleName?: string | null;
  lastName: string;
  dateOfBirth?: IsoDate | null;
  phone?: string | null;
}

export interface MatchingRules {
  /** Accept the same first and last names given in swapped order. */
  allowNameOrderSwap: boolean;
  /** Require the middle name to match whenever the registry returns one. */
  matchMiddleName: boolean;
  /** Fail, rather than only flag, when the phone differs from the registered one. */
  requirePhoneMatch: boolean;
  /** Edit distance tolerated per name. 0 = exact after normalisation; raising it needs compliance approval. */
  maxEditDistance: number;
}
export const DEFAULT_MATCHING: MatchingRules = { allowNameOrderSwap: false, matchMiddleName: true, requirePhoneMatch: false, maxEditDistance: 0 };

export type FieldResult = "MATCH" | "MISMATCH" | "NOT_RETURNED";
export interface MatchResult {
  matched: boolean;
  /** 0–100, internal only. */
  score: number;
  fields: Record<"firstName" | "middleName" | "lastName" | "dateOfBirth" | "phone", FieldResult>;
}

/** Case, accents, spacing, hyphens, apostrophes and full stops are not material differences. */
export const normaliseName = (s: string): string =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[.'’`]/g, "").replace(/[-\s]+/g, " ").trim();

export function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

const digits = (p: string) => p.replace(/\D/g, "").slice(-10);

export function matchIdentity(claimed: IdentityRecord, registry: IdentityRecord, rules: MatchingRules = DEFAULT_MATCHING): MatchResult {
  const same = (a: string, b: string) => {
    const x = normaliseName(a);
    const y = normaliseName(b);
    return x.length > 0 && editDistance(x, y) <= rules.maxEditDistance;
  };
  const verdict = (ok: boolean): FieldResult => (ok ? "MATCH" : "MISMATCH");

  let first = same(claimed.firstName, registry.firstName);
  let last = same(claimed.lastName, registry.lastName);
  if (rules.allowNameOrderSwap && !(first && last) && same(claimed.firstName, registry.lastName) && same(claimed.lastName, registry.firstName))
    first = last = true;

  const fields: MatchResult["fields"] = {
    firstName: verdict(first),
    lastName: verdict(last),
    middleName: !registry.middleName ? "NOT_RETURNED" : verdict(same(claimed.middleName ?? "", registry.middleName)),
    dateOfBirth: !registry.dateOfBirth ? "NOT_RETURNED" : verdict(claimed.dateOfBirth === registry.dateOfBirth),
    phone: !registry.phone || !claimed.phone ? "NOT_RETURNED" : verdict(digits(claimed.phone) === digits(registry.phone)),
  };
  const matched =
    first && last &&
    fields.dateOfBirth !== "MISMATCH" &&
    !(rules.matchMiddleName && fields.middleName === "MISMATCH") &&
    !(rules.requirePhoneMatch && fields.phone === "MISMATCH");

  const weights = { firstName: 30, lastName: 30, dateOfBirth: 25, middleName: 10, phone: 5 };
  let got = 0;
  let of = 0;
  for (const [k, w] of Object.entries(weights) as [keyof typeof weights, number][]) {
    if (fields[k] === "NOT_RETURNED") continue;
    of += w;
    if (fields[k] === "MATCH") got += w;
  }
  return { matched, score: Math.round((got / of) * 100), fields };
}

/** Whether a bank account name belongs to the verified customer: first and last names must both appear. */
export function accountNameMatches(accountName: string, who: Pick<IdentityRecord, "firstName" | "lastName">): boolean {
  const tokens = new Set(normaliseName(accountName).replace(/,/g, " ").split(/\s+/));
  const has = (name: string) => normaliseName(name).split(" ").every((t) => tokens.has(t));
  return has(who.firstName) && has(who.lastName);
}
