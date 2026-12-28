import { describe, expect, it } from "vitest";
import { accountNameMatches, DEFAULT_MATCHING, matchIdentity } from "@/domain/identity";
import { maskEmail, normalisePhone } from "@/domain/phone";

const registry = { firstName: "ADAEZE", middleName: "GRACE", lastName: "O'KONKWO-BELLO", dateOfBirth: "1992-04-11", phone: "+2348030000001" };
const claim = { firstName: "Adaeze", middleName: "Grace", lastName: "Okonkwo Bello", dateOfBirth: "1992-04-11", phone: "08030000001" };

describe("BVN and NIN matching", () => {
  it("ignores case, spacing and permitted punctuation", () => {
    expect(matchIdentity({ ...claim, firstName: "  adaeze " }, registry)).toMatchObject({ matched: true, score: 100 });
  });
  it.each([
    ["first name", { firstName: "Adaora" }],
    ["one-letter difference", { firstName: "Adaeza" }],
    ["middle name", { middleName: "Joy" }],
    ["last name", { lastName: "Okafor" }],
    ["date of birth", { dateOfBirth: "1992-11-04" }],
  ])("rejects a different %s", (_, change) => {
    expect(matchIdentity({ ...claim, ...change }, registry).matched).toBe(false);
  });
  it("flags but does not fail a different phone unless the rule says so", () => {
    const other = { ...claim, phone: "08099999999" };
    expect(matchIdentity(other, registry)).toMatchObject({ matched: true, fields: { phone: "MISMATCH" } });
    expect(matchIdentity(other, registry, { ...DEFAULT_MATCHING, requirePhoneMatch: true }).matched).toBe(false);
  });
  it("accepts swapped name order only when configured", () => {
    const swapped = { ...claim, firstName: claim.lastName, lastName: claim.firstName };
    expect(matchIdentity(swapped, registry).matched).toBe(false);
    expect(matchIdentity(swapped, registry, { ...DEFAULT_MATCHING, allowNameOrderSwap: true }).matched).toBe(true);
  });
  it("does not fail on fields the registry leaves out", () => {
    expect(matchIdentity(claim, { firstName: "Adaeze", lastName: "Okonkwo Bello" }).matched).toBe(true);
  });
  it("never matches an empty name", () => {
    expect(matchIdentity({ ...claim, firstName: "-" }, { ...registry, firstName: "'" }).matched).toBe(false);
  });
  it("links an account to its verified owner", () => {
    expect(accountNameMatches("OKONKWO BELLO ADAEZE GRACE", claim)).toBe(true);
    expect(accountNameMatches("CHUKWU EMEKA", claim)).toBe(false);
  });
});

describe("contact details", () => {
  it.each(["08030000001", "+2348030000001", "234 803 000 0001", "8030000001"])("normalises %s", (p) => expect(normalisePhone(p)).toBe("+2348030000001"));
  it.each(["0803000001", "+447700900123", "01234567890", ""])("rejects %s", (p) => expect(normalisePhone(p)).toBeNull());
  it("masks email", () => expect(maskEmail("adaeze@example.com")).toBe("ad••••@example.com"));
});

describe("reference data", () => {
  it("lists 37 territories and 774 distinct LGAs", async () => {
    const { NIGERIA } = await import("@/lib/nigeria");
    expect(Object.keys(NIGERIA)).toHaveLength(37);
    expect(Object.values(NIGERIA).flat()).toHaveLength(774);
  });
});
