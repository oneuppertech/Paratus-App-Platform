import type { IsoDate } from "./dates";
import { sum, type Kobo } from "./money";
import { normaliseLender } from "./obligations";

export interface StatementLine { date: IsoDate; description: string; /** Positive credit, negative debit. */ amount: Kobo; balance?: Kobo | null }
export type TxCategory = "SALARY" | "LOAN_REPAYMENT" | "LOAN_CREDIT" | "RETURNED_DEBIT" | "TRANSFER_IN" | "TRANSFER_OUT" | "FEES" | "OTHER";

const LENDER_WORDS = /\b(LOAN|LENDING|CREDIT FACILITY|REPAYMENT|OVERDRAFT INT|HIRE PURCHASE)\b/;

export function categorise(line: StatementLine, employerName?: string): TxCategory {
  const d = line.description.toUpperCase();
  if (/\b(RETURNED|UNPAID|FAILED DIRECT DEBIT|INSUFFICIENT FUNDS)\b/.test(d)) return "RETURNED_DEBIT";
  if (line.amount > 0) {
    if (/\b(LOAN|DISBURSEMENT)\b/.test(d)) return "LOAN_CREDIT";
    if (/\b(SALARY|PAYROLL|WAGES)\b/.test(d)) return "SALARY";
    const employer = employerName && normaliseLender(employerName);
    if (employer && employer.length > 3 && d.includes(employer)) return "SALARY";
    return "TRANSFER_IN";
  }
  // An ordinary transfer is never treated as debt just because money left the account.
  if (LENDER_WORDS.test(d)) return "LOAN_REPAYMENT";
  if (/\b(CHARGE|FEE|VAT|STAMP DUTY|SMS)\b/.test(d)) return "FEES";
  return "TRANSFER_OUT";
}

const lenderFrom = (description: string): string =>
  description.toUpperCase().replace(/\b(LOAN|REPAYMENT|DIRECT DEBIT|DD|REF|INSTALMENT|INSTALLMENT)\b|[^A-Z ]/g, " ").replace(/\s+/g, " ").trim() || "UNKNOWN LENDER";

export interface StatementAnalysis {
  from: IsoDate;
  to: IsoDate;
  salaryMonths: number;
  averageSalary: Kobo;
  lowestSalary: Kobo;
  /** Standard deviation over mean, in basis points. */
  salaryVolatilityBps: number;
  salaryDays: number[];
  loanDebits: { lenderName: string; monthly: Kobo; occurrences: number }[];
  returnedDebits: number;
  averageBalance: Kobo | null;
  negativeBalanceDays: number;
}

export function analyseStatement(lines: StatementLine[], employerName?: string): StatementAnalysis {
  if (!lines.length) throw new RangeError("The statement contains no transactions");
  const sorted = [...lines].sort((a, b) => a.date.localeCompare(b.date));
  const tagged = sorted.map((l) => ({ ...l, category: categorise(l, employerName) }));
  const byMonth = new Map<string, Kobo>();
  for (const l of tagged.filter((t) => t.category === "SALARY")) byMonth.set(l.date.slice(0, 7), (byMonth.get(l.date.slice(0, 7)) ?? 0) + l.amount);
  const salaries = [...byMonth.values()];
  const mean = salaries.length ? sum(salaries) / salaries.length : 0;
  const sd = salaries.length ? Math.sqrt(sum(salaries.map((s) => (s - mean) ** 2)) / salaries.length) : 0;

  const lenders = new Map<string, Map<string, Kobo>>();
  for (const l of tagged.filter((t) => t.category === "LOAN_REPAYMENT")) {
    const months = lenders.get(lenderFrom(l.description)) ?? new Map<string, Kobo>();
    months.set(l.date.slice(0, 7), (months.get(l.date.slice(0, 7)) ?? 0) + -l.amount);
    lenders.set(lenderFrom(l.description), months);
  }
  const lastMonth = sorted.at(-1)!.date.slice(0, 7);
  const recent = (m: string) => monthIndex(lastMonth) - monthIndex(m) <= 2;
  const balances = sorted.map((l) => l.balance).filter((b): b is number => typeof b === "number");

  return {
    from: sorted[0].date,
    to: sorted.at(-1)!.date,
    salaryMonths: salaries.length,
    averageSalary: Math.round(mean),
    lowestSalary: salaries.length ? Math.min(...salaries) : 0,
    salaryVolatilityBps: mean ? Math.round((sd / mean) * 10_000) : 0,
    salaryDays: [...new Set(tagged.filter((t) => t.category === "SALARY").map((t) => Number(t.date.slice(8))))],
    // A commitment is recurring (two or more months) and still running.
    loanDebits: [...lenders]
      .filter(([, months]) => months.size >= 2 && [...months.keys()].some(recent))
      .map(([lenderName, months]) => ({ lenderName, monthly: Math.max(...months.values()), occurrences: months.size })),
    returnedDebits: tagged.filter((t) => t.category === "RETURNED_DEBIT").length,
    averageBalance: balances.length ? Math.round(sum(balances) / balances.length) : null,
    negativeBalanceDays: new Set(sorted.filter((l) => (l.balance ?? 0) < 0).map((l) => l.date)).size,
  };
}
const monthIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5));

function splitCsv(row: string): string[] {
  const out: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (quoted) {
      if (c === '"' && row[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { out.push(cell.trim()); cell = ""; }
    else cell += c;
  }
  return [...out, cell.trim()];
}

/** Reads a CSV with date, description, debit, credit and optional balance columns, in any order. */
export function parseStatementCsv(text: string): StatementLine[] {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((r) => r.trim()).map(splitCsv);
  const header = rows.shift()?.map((h) => h.toLowerCase()) ?? [];
  const col = (...names: string[]) => header.findIndex((h) => names.some((n) => h.includes(n)));
  const [date, desc, debit, credit, balance] = [col("date"), col("desc", "narration", "remark"), col("debit", "withdraw"), col("credit", "deposit"), col("balance")];
  if (date < 0 || desc < 0 || debit < 0 || credit < 0) throw new RangeError("The CSV needs date, description, debit and credit columns");
  const money = (s: string | undefined): Kobo => {
    const n = Number((s ?? "").replace(/[₦,\s]/g, "") || 0);
    if (!Number.isFinite(n)) throw new RangeError("The CSV contains an amount that is not a number");
    return Math.round(n * 100);
  };
  return rows.map((r) => {
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(r[date]);
    const iso = dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : r[date].slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new RangeError("The CSV contains a date that is not recognised");
    return { date: iso, description: r[desc], amount: money(r[credit]) - money(r[debit]), balance: balance >= 0 && r[balance] ? money(r[balance]) : null };
  });
}
