import { randomUUID } from "node:crypto";
import { addDays, addMonths, type IsoDate } from "@/domain/dates";
import { naira } from "@/domain/money";
import type { StatementLine } from "@/domain/statement";
import { db, json } from "@/server/db";
import { ProviderError, type Providers, type SandboxHint } from "../types";
import { ANY_NAME_PREFIX, FAULTS, personaByBvn, PERSONAS, type Persona } from "./personas";

const ref = (p: string) => `MOCK-${p}-${randomUUID().slice(0, 13).toUpperCase()}`;

function fault(id: string): boolean {
  const f = FAULTS[id];
  if (!f || f.kind === "WATCHLIST") return Boolean(f);
  throw new ProviderError(f.kind === "ERROR" ? "ERROR" : f.kind, `Mock fault: ${f.label}`);
}
const echo = (h: SandboxHint | undefined, prefix: string) => ({
  reference: ref(prefix), found: true, firstName: h?.firstName, middleName: h?.middleName, lastName: h?.lastName, dateOfBirth: h?.dateOfBirth, phone: h?.phone,
});

/** A plausible salary account: monthly salary, living costs and any loan repayments. Deterministic for a given customer. */
export function mockStatement(today: IsoDate, months: number, s: { salary: number; salaryDay: number; employer: string; debts: { lender: string; monthly: number }[]; returnedDebits?: number }): StatementLine[] {
  const lines: StatementLine[] = [];
  let balance = Math.round(s.salary * 0.2);
  const push = (date: IsoDate, description: string, amount: number) => {
    if (date > today) return;
    balance += amount;
    lines.push({ date, description, amount, balance });
  };
  for (let m = months; m >= 0; m--) {
    const month = addMonths(`${today.slice(0, 7)}-01`, -m);
    const day = (n: number) => addDays(month, n - 1);
    push(day(s.salaryDay), `SALARY ${s.employer.toUpperCase()}`, s.salary);
    push(day(Math.min(28, s.salaryDay + 1)), "TRANSFER TO RENT AND HOUSEHOLD", -Math.round(s.salary * 0.35));
    for (const d of s.debts) push(day(28), `DD ${d.lender.toUpperCase()} LOAN REPAYMENT`, -d.monthly);
    push(day(28), "POS PURCHASES", -Math.round(s.salary * 0.2));
    push(day(28), "ACCOUNT MAINTENANCE FEE", -naira(150));
    if (m < (s.returnedDebits ?? 0)) push(day(5), "RETURNED DIRECT DEBIT INSUFFICIENT FUNDS", -naira(500));
  }
  return lines;
}

export const mockProviders: Providers = {
  identity: {
    name: "mock-identity",
    async verifyBvn({ idNumber, sandbox }) {
      const watchlisted = fault(idNumber);
      if (watchlisted) return { ...echo(sandbox, "BVN"), watchlisted };
      if (idNumber.startsWith(ANY_NAME_PREFIX)) return echo(sandbox, "BVN");
      const p = personaByBvn(idNumber);
      return p ? { reference: ref("BVN"), found: true, firstName: p.firstName, middleName: p.middleName, lastName: p.lastName, dateOfBirth: p.dateOfBirth, phone: p.phone } : { reference: ref("BVN"), found: false };
    },
    async verifyNin({ idNumber, sandbox }) {
      fault(idNumber);
      if (idNumber.startsWith(ANY_NAME_PREFIX)) return echo(sandbox, "NIN");
      const p = PERSONAS.find((x) => x.nin === idNumber);
      return p ? { reference: ref("NIN"), found: true, firstName: p.firstName, middleName: p.middleName, lastName: p.ninLastName ?? p.lastName, dateOfBirth: p.dateOfBirth } : { reference: ref("NIN"), found: false };
    },
  },
  sms: {
    name: "mock-sms",
    async send({ to, body }) {
      await db.sandboxMessage.create({ data: { channel: "SMS", destination: to, body } });
      return { reference: ref("SMS") };
    },
  },
  email: {
    name: "mock-email",
    async send({ to, subject, text }) {
      await db.sandboxMessage.create({ data: { channel: "EMAIL", destination: to, subject, body: text } });
      return { reference: ref("EML") };
    },
  },
  bank: {
    name: "mock-name-enquiry",
    async resolveAccount({ accountNumber, sandbox }) {
      const p = PERSONAS.find((x) => x.accountNumber === accountNumber);
      if (p) return { reference: ref("NE"), valid: true, accountName: `${p.lastName} ${p.firstName} ${p.middleName}`.toUpperCase() };
      if (accountNumber.startsWith(ANY_NAME_PREFIX)) return { reference: ref("NE"), valid: true, accountName: `${sandbox?.lastName} ${sandbox?.firstName}`.toUpperCase() };
      return { reference: ref("NE"), valid: false };
    },
  },
  openBanking: {
    name: "mock-open-banking",
    async fetchStatement({ months, today, sandbox }) {
      const p = personaByBvn(sandbox?.bvn);
      return {
        reference: ref("OB"),
        lines: mockStatement(today, months, p ?? { salary: sandbox?.salary ?? 0, salaryDay: Math.min(28, sandbox?.salaryDay ?? 25), employer: sandbox?.employer ?? "EMPLOYER", debts: sandbox?.debts ?? [] }),
      };
    },
  },
  bureau: {
    name: "mock-bureau",
    async fetchReport({ sandbox }) {
      const p = personaByBvn(sandbox?.bvn);
      const debts: Persona["debts"] = p?.debts ?? sandbox?.debts ?? [];
      return {
        reference: ref("CB"), score: p ? p.score : 705, enquiries90d: p?.score && p.score < 500 ? 7 : 1,
        facilities: debts.map((d) => {
          const late = d.daysPastDue ?? 0;
          return { lenderName: d.lender, loanType: d.type, outstanding: d.outstanding, repayment: d.monthly, frequency: "MONTHLY" as const, daysPastDue: late, status: d.defaulted ? ("DEFAULT" as const) : late > 0 ? ("OVERDUE" as const) : ("ACTIVE" as const) };
        }),
      };
    },
  },
  payments: {
    name: "mock-gateway",
    async createCheckout({ reference, amount }) {
      const providerRef = ref("PAY");
      await db.sandboxTransaction.create({ data: { ref: providerRef, kind: "PAYMENT", status: "PROCESSING", amountKobo: amount, meta: json({ reference }) } });
      return { providerRef, checkoutUrl: `/sandbox/checkout/${providerRef}` };
    },
    async getPayment(providerRef) {
      const t = await db.sandboxTransaction.findUnique({ where: { ref: providerRef } });
      return t ? { status: t.status as "PROCESSING", amount: t.amountKobo } : { status: "UNKNOWN", amount: 0 };
    },
    async createVirtualAccount({ accountName }) {
      return { providerRef: ref("VA"), bankName: "Demo Settlement Bank (sandbox)", accountNumber: `0007${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`, accountName: `PARATUS / ${accountName}`.toUpperCase() };
    },
  },
  disbursement: {
    name: "mock-transfer",
    async submit({ idempotencyKey, amount, accountNumber }) {
      // Account endings choose the outcome: 99 fails, 98 never confirms, anything else succeeds.
      const outcome = accountNumber.endsWith("99") ? "FAILED" : accountNumber.endsWith("98") ? "UNKNOWN" : "SUCCESSFUL";
      const t = await db.sandboxTransaction.upsert({ where: { ref: `TRF-${idempotencyKey}` }, create: { ref: `TRF-${idempotencyKey}`, kind: "DISBURSEMENT", status: outcome, amountKobo: amount }, update: {} });
      return { providerRef: t.ref, status: "PROCESSING" };
    },
    async getTransfer({ idempotencyKey }) {
      const t = await db.sandboxTransaction.findUnique({ where: { ref: `TRF-${idempotencyKey}` } });
      if (!t) return { status: "UNKNOWN" };
      return { providerRef: t.ref, status: t.status as "SUCCESSFUL", reason: t.status === "FAILED" ? "Beneficiary bank rejected the transfer" : undefined };
    },
  },
  directDebit: {
    name: "mock-direct-debit",
    async createMandate() { return { providerRef: ref("DDM"), status: "ACTIVE" }; },
    async cancelMandate() {},
  },
  screening: {
    name: "mock-screening",
    async screen({ kind, lastName }) {
      const hit = (kind === "PEP" && lastName.toUpperCase() === "POLITIS") || (kind === "SANCTIONS" && lastName.toUpperCase() === "SANCTIONTEST");
      return { reference: ref(kind), result: hit ? "POTENTIAL_MATCH" : "CLEAR" };
    },
  },
  address: { name: "mock-address", async verify({ line1 }) { return { reference: ref("ADR"), status: line1.length >= 10 ? "VERIFIED" : "MANUAL_REVIEW" }; } },
  documents: { name: "mock-documents", async authenticate() { return { reference: ref("DOC"), status: "MANUAL_REVIEW" }; } },
  // Detects the industry-standard EICAR test string.
  malware: { name: "mock-scanner", async scan(bytes) { return { clean: !bytes.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") }; } },
};
