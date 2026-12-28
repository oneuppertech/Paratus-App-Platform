import { Prisma } from "@/generated/prisma/client";
import { arrearsBand, arrearsBandLabels } from "@/domain/servicing";
import { db } from "../db";
import { getPolicy } from "../settings";

export interface DashboardFilters { from: string; to: string; product?: string; state?: string; employer?: string; status?: string; risk?: string; officer?: string }

/** One shared filter over applications, so every card and chart answers the same question. */
function appFilter(f: DashboardFilters): Prisma.Sql {
  const w = [Prisma.sql`a.created_at >= ${f.from}::date AND a.created_at < ${f.to}::date + 1`];
  if (f.product) w.push(Prisma.sql`p.code = ${f.product}`);
  if (f.state) w.push(Prisma.sql`EXISTS (SELECT 1 FROM customer_addresses ad WHERE ad.customer_id = a.customer_id AND ad.current AND ad.state = ${f.state})`);
  if (f.employer) w.push(Prisma.sql`EXISTS (SELECT 1 FROM employments e WHERE e.customer_id = a.customer_id AND e.current AND e.employer_name = ${f.employer})`);
  if (f.status) w.push(Prisma.sql`a.status::text = ${f.status}`);
  if (f.officer) w.push(Prisma.sql`EXISTS (SELECT 1 FROM credit_decisions d WHERE d.application_id = a.id AND d.decided_by_name = ${f.officer})`);
  const band = { LOW: [80, 101], STANDARD: [65, 80], ELEVATED: [50, 65], HIGH: [0, 50] }[f.risk ?? ""];
  if (band) w.push(Prisma.sql`(SELECT s.score FROM credit_assessments s WHERE s.application_id = a.id ORDER BY s.created_at DESC LIMIT 1) >= ${band[0]} AND (SELECT s.score FROM credit_assessments s WHERE s.application_id = a.id ORDER BY s.created_at DESC LIMIT 1) < ${band[1]}`);
  return Prisma.join(w, " AND ");
}
type Row = Record<string, string | number>;
const APPROVED = Prisma.sql`('APPROVED','OFFER_ISSUED','OFFER_ACCEPTED','OFFER_DECLINED','EXPIRED','DISBURSEMENT_PENDING','DISBURSEMENT_FAILED','DISBURSED','CLOSED')`;
const PENDING = Prisma.sql`('SUBMITTED','CREDIT_ASSESSMENT','MANUAL_REVIEW','INFORMATION_REQUIRED')`;
const OPEN_LOAN = Prisma.sql`('ACTIVE','OVERDUE','RESTRUCTURED')`;

export async function dashboard(f: DashboardFilters) {
  const where = appFilter(f);
  const apps = Prisma.sql`SELECT a.* , p.name AS product_name FROM loan_applications a JOIN loan_products p ON p.id = a.product_id WHERE ${where}`;
  const loans = Prisma.sql`SELECT l.* , a.product_name FROM loans l JOIN (${apps}) a ON a.id = l.application_id`;
  const { config } = await getPolicy();
  const q = (sql: Prisma.Sql) => db.$queryRaw<Row[]>(sql);
  const [people, a, l, paid, late, monthlyApps, monthlyDisb, monthlyPaid, products, dti, risk, employers, states, funnel] = await Promise.all([
    q(Prisma.sql`SELECT count(*)::float AS registered, count(*) FILTER (WHERE onboarding_stage = 'COMPLETED')::float AS onboarded, count(*) FILTER (WHERE kyc_status IN ('NOT_STARTED','PENDING','PARTIALLY_VERIFIED','UNDER_REVIEW'))::float AS pending_kyc, count(*) FILTER (WHERE kyc_status = 'FAILED')::float AS failed_kyc FROM customers WHERE created_at >= ${f.from}::date AND created_at < ${f.to}::date + 1`),
    q(Prisma.sql`SELECT count(*)::float AS total, count(*) FILTER (WHERE status IN ${APPROVED})::float AS approved, count(*) FILTER (WHERE status = 'DECLINED')::float AS declined, count(*) FILTER (WHERE status IN ${PENDING})::float AS pending, count(*) FILTER (WHERE submitted_at IS NOT NULL)::float AS submitted, count(*) FILTER (WHERE status IN ('DISBURSED','CLOSED'))::float AS disbursed,
      (SELECT coalesce(avg(s.projected_dti_bps),0)::float FROM credit_assessments s WHERE s.application_id IN (SELECT id FROM (${apps}) x)) AS avg_dti FROM (${apps}) z`),
    q(Prisma.sql`SELECT count(*) FILTER (WHERE status IN ${OPEN_LOAN})::float AS active, coalesce(sum(principal_kobo) FILTER (WHERE disbursed_at IS NOT NULL),0)::float AS disbursed_kobo, coalesce(sum(outstanding_principal_kobo) FILTER (WHERE status IN ${OPEN_LOAN}),0)::float AS outstanding_kobo, count(*) FILTER (WHERE status = 'OVERDUE')::float AS overdue, coalesce(sum(outstanding_principal_kobo) FILTER (WHERE status IN ${OPEN_LOAN} AND days_past_due > 30),0)::float AS par_kobo,
      count(*) FILTER (WHERE status = 'WRITTEN_OFF' OR days_past_due > 90)::float AS defaulted, count(*) FILTER (WHERE disbursed_at IS NOT NULL)::float AS paid_out, coalesce(avg(principal_kobo) FILTER (WHERE disbursed_at IS NOT NULL),0)::float AS avg_kobo FROM (${loans}) l`),
    q(Prisma.sql`SELECT coalesce(sum(pa.amount_kobo) FILTER (WHERE pa.component = 'INTEREST'),0)::float AS interest_kobo, coalesce(sum(pa.amount_kobo) FILTER (WHERE pa.component <> 'WAIVER'),0)::float AS collected_kobo FROM payment_allocations pa JOIN payments py ON py.id = pa.payment_id AND py.status = 'SUCCESSFUL' WHERE py.loan_id IN (SELECT id FROM (${loans}) l)`),
    q(Prisma.sql`SELECT days_past_due AS dpd, outstanding_principal_kobo::float AS kobo FROM (${loans}) l WHERE status IN ${OPEN_LOAN} AND days_past_due > 0`),
    q(Prisma.sql`SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month, count(*) FILTER (WHERE status IN ${APPROVED})::float AS approved, count(*) FILTER (WHERE status = 'DECLINED')::float AS declined, count(*) FILTER (WHERE status NOT IN ${APPROVED} AND status <> 'DECLINED')::float AS other FROM (${apps}) z GROUP BY 1 ORDER BY 1`),
    q(Prisma.sql`SELECT to_char(date_trunc('month', disbursed_at), 'YYYY-MM') AS month, sum(principal_kobo)::float / 100 AS amount FROM (${loans}) l WHERE disbursed_at IS NOT NULL GROUP BY 1 ORDER BY 1`),
    q(Prisma.sql`SELECT to_char(date_trunc('month', confirmed_at), 'YYYY-MM') AS month, sum(amount_kobo)::float / 100 AS amount FROM payments WHERE status = 'SUCCESSFUL' AND loan_id IN (SELECT id FROM (${loans}) l) GROUP BY 1 ORDER BY 1`),
    q(Prisma.sql`SELECT product_name AS label, sum(principal_kobo)::float / 100 AS value FROM (${loans}) l WHERE disbursed_at IS NOT NULL GROUP BY 1 ORDER BY 2 DESC`),
    q(Prisma.sql`SELECT least(projected_dti_bps / 500, 5) AS bucket, count(*)::float AS value FROM credit_assessments WHERE application_id IN (SELECT id FROM (${apps}) x) GROUP BY 1 ORDER BY 1`),
    q(Prisma.sql`SELECT CASE WHEN score >= 80 THEN 'Low' WHEN score >= 65 THEN 'Standard' WHEN score >= 50 THEN 'Elevated' ELSE 'High' END AS label, count(*)::float AS value FROM credit_assessments WHERE application_id IN (SELECT id FROM (${apps}) x) GROUP BY 1`),
    q(Prisma.sql`SELECT e.employer_name AS label, sum(l.outstanding_principal_kobo)::float / 100 AS value FROM (${loans}) l JOIN employments e ON e.customer_id = l.customer_id AND e.current WHERE l.status IN ${OPEN_LOAN} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
    q(Prisma.sql`SELECT ad.state AS label, sum(l.outstanding_principal_kobo)::float / 100 AS value FROM (${loans}) l JOIN customer_addresses ad ON ad.customer_id = l.customer_id AND ad.current WHERE l.status IN ${OPEN_LOAN} GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
    q(Prisma.sql`SELECT count(*)::float AS started, count(*) FILTER (WHERE verified_nin_hash IS NOT NULL)::float AS identity, count(*) FILTER (WHERE onboarding_stage = 'COMPLETED')::float AS onboarded, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM loan_applications x WHERE x.customer_id = c.id AND x.submitted_at IS NOT NULL))::float AS applied, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM loans x WHERE x.customer_id = c.id AND x.disbursed_at IS NOT NULL))::float AS borrowed FROM customers c WHERE created_at >= ${f.from}::date AND created_at < ${f.to}::date + 1`),
  ]);
  const n = (r: Row[], k: string) => Number(r[0]?.[k] ?? 0);
  const labels = arrearsBandLabels(config.arrearsBands);
  const byLabel = (rows: Row[], order: string[]) => order.map((label) => ({ label, value: Number(rows.find((r) => r.label === label)?.value ?? 0) }));
  const outstanding = n(l, "outstanding_kobo");
  return {
    cards: {
      registered: n(people, "registered"), onboarded: n(people, "onboarded"), pendingKyc: n(people, "pending_kyc"), failedKyc: n(people, "failed_kyc"),
      applications: n(a, "total"), approved: n(a, "approved"), declined: n(a, "declined"), pending: n(a, "pending"),
      disbursedKobo: n(l, "disbursed_kobo"), activeLoans: n(l, "active"), outstandingKobo: outstanding, interestKobo: n(paid, "interest_kobo"), collectedKobo: n(paid, "collected_kobo"), overdueLoans: n(l, "overdue"),
      par30Bps: outstanding ? Math.round((n(l, "par_kobo") / outstanding) * 10_000) : 0, defaultRateBps: n(l, "paid_out") ? Math.round((n(l, "defaulted") / n(l, "paid_out")) * 10_000) : 0,
      averageDtiBps: Math.round(n(a, "avg_dti")), averageLoanKobo: Math.round(n(l, "avg_kobo")), conversionBps: n(a, "submitted") ? Math.round((n(a, "disbursed") / n(a, "submitted")) * 10_000) : 0,
    },
    charts: {
      applications: monthlyApps.map((r) => ({ month: String(r.month), approved: Number(r.approved), declined: Number(r.declined), other: Number(r.other) })),
      disbursements: monthlyDisb.map((r) => ({ month: String(r.month), amount: Number(r.amount) })), repayments: monthlyPaid.map((r) => ({ month: String(r.month), amount: Number(r.amount) })),
      products: products.map((r) => ({ label: String(r.label), value: Number(r.value) })),
      dti: ["0–5%", "5–10%", "10–15%", "15–20%", "20–25%", "Above 25%"].map((label, i) => ({ label, value: Number(dti.find((r) => Number(r.bucket) === i)?.value ?? 0) })),
      risk: byLabel(risk, ["Low", "Standard", "Elevated", "High"]),
      ageing: labels.map((label) => ({ label, value: late.filter((r) => arrearsBand(Number(r.dpd), config.arrearsBands) === label).reduce((t, r) => t + Number(r.kobo) / 100, 0) })),
      employers: employers.map((r) => ({ label: String(r.label), value: Number(r.value) })), states: states.map((r) => ({ label: String(r.label), value: Number(r.value) })),
      funnel: ([["Started", "started"], ["Identity verified", "identity"], ["Onboarded", "onboarded"], ["Applied", "applied"], ["Borrowed", "borrowed"]] as const).map(([label, k]) => ({ label, value: n(funnel, k) })),
    },
  };
}
export type DashboardData = Awaited<ReturnType<typeof dashboard>>;
