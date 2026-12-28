import type { IsoDate } from "@/domain/dates";
import { naira, type Kobo } from "@/domain/money";

/**
 * Entirely fictional people. Test BVNs and NINs start with 000, which real numbers do not,
 * so they can never collide with a real person's.
 */
export interface Persona {
  scenario: string;
  bvn: string; nin: string; accountNumber: string;
  firstName: string; middleName: string; lastName: string; dateOfBirth: IsoDate; phone: string;
  salary: Kobo; salaryDay: number; employer: string;
  score: number | null;
  debts: { lender: string; type: string; monthly: Kobo; outstanding: Kobo; daysPastDue?: number; defaulted?: boolean }[];
  /** Overrides the NIN record to create a mismatch. */
  ninLastName?: string;
  returnedDebits?: number;
}
const id = (n: number) => `0000000${String(n).padStart(4, "0")}`;
const p = (n: number, x: Omit<Persona, "bvn" | "nin" | "accountNumber" | "phone"> & { accountNumber?: string }): Persona => ({
  bvn: id(n), nin: id(100 + n), accountNumber: `00000000${String(n).padStart(2, "0")}`, phone: `+23480000000${String(n).padStart(2, "0")}`, ...x,
});

export const PERSONAS: Persona[] = [
  p(1, { scenario: "Clean approval, no existing loans", firstName: "Adaeze", middleName: "Grace", lastName: "Okonkwo", dateOfBirth: "1992-04-11", salary: naira(450_000), salaryDay: 25, employer: "Kora Foods Demo Ltd", score: 735, debts: [] }),
  p(2, { scenario: "BVN passes, NIN does not match", firstName: "Ibrahim", middleName: "Musa", lastName: "Bello", dateOfBirth: "1988-09-02", salary: naira(380_000), salaryDay: 27, employer: "Lagoon Logistics Demo Ltd", score: 690, debts: [], ninLastName: "Danjuma" }),
  p(3, { scenario: "Undeclared loan found: goes to an underwriter", firstName: "Folake", middleName: "Abiodun", lastName: "Adeyemi", dateOfBirth: "1990-01-23", salary: naira(400_000), salaryDay: 28, employer: "Harmattan Media Demo Ltd", score: 660, debts: [{ lender: "QuickNaira Demo", type: "DIGITAL_LOAN", monthly: naira(30_000), outstanding: naira(120_000) }] }),
  p(4, { scenario: "Existing repayments above 25%: declined", firstName: "Chinedu", middleName: "Paul", lastName: "Eze", dateOfBirth: "1985-12-05", salary: naira(300_000), salaryDay: 25, employer: "Kora Foods Demo Ltd", score: 610, debts: [{ lender: "First Demo Bank", type: "PERSONAL_LOAN", monthly: naira(50_000), outstanding: naira(600_000) }, { lender: "QuickNaira Demo", type: "PAYDAY_LOAN", monthly: naira(35_000), outstanding: naira(70_000) }] }),
  p(5, { scenario: "Two existing loans: approved for a reduced amount", firstName: "Halima", middleName: "Aisha", lastName: "Sani", dateOfBirth: "1994-07-19", salary: naira(300_000), salaryDay: 26, employer: "Savanna Health Demo Ltd", score: 700, debts: [{ lender: "First Demo Bank", type: "PERSONAL_LOAN", monthly: naira(25_000), outstanding: naira(250_000) }, { lender: "QuickNaira Demo", type: "PAYDAY_LOAN", monthly: naira(20_000), outstanding: naira(60_000) }] }),
  p(6, { scenario: "Serious default on file: declined", firstName: "Emeka", middleName: "John", lastName: "Nwosu", dateOfBirth: "1987-03-30", salary: naira(350_000), salaryDay: 25, employer: "Lagoon Logistics Demo Ltd", score: 455, returnedDebits: 3, debts: [{ lender: "First Demo Bank", type: "PERSONAL_LOAN", monthly: naira(15_000), outstanding: naira(400_000), daysPastDue: 180, defaulted: true }] }),
  p(7, { scenario: "Possible PEP match: referred to compliance", firstName: "Senator", middleName: "Bola", lastName: "Politis", dateOfBirth: "1975-10-10", salary: naira(900_000), salaryDay: 25, employer: "Harmattan Media Demo Ltd", score: 760, debts: [] }),
  p(8, { scenario: "Disbursement fails at the bank", firstName: "Yetunde", middleName: "Mary", lastName: "Balogun", dateOfBirth: "1991-05-14", salary: naira(420_000), salaryDay: 25, employer: "Kora Foods Demo Ltd", score: 720, debts: [], accountNumber: "0000000899" }),
];

/** BVNs that make the mock provider misbehave. */
export const FAULTS: Record<string, { kind: "TIMEOUT" | "UNAVAILABLE" | "ERROR" | "WATCHLIST"; label: string }> = {
  [id(71)]: { kind: "TIMEOUT", label: "Provider times out" },
  [id(72)]: { kind: "UNAVAILABLE", label: "Provider is down" },
  [id(73)]: { kind: "ERROR", label: "Provider returns an error" },
  [id(74)]: { kind: "WATCHLIST", label: "Number is flagged by the provider" },
};
/** Numbers with this prefix verify against whatever details were typed, so testers can use any name. */
export const ANY_NAME_PREFIX = "0009";
export const personaByBvn = (bvn?: string) => PERSONAS.find((x) => x.bvn === bvn);
