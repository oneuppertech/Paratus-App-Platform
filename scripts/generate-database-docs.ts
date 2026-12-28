import { readFileSync, writeFileSync } from "node:fs";

/** S = secret, P = sensitive personal, C = confidential, I = internal, O = open. Retention classes are explained in the output. */
const TABLES: Record<string, [sensitivity: string, retention: string, purpose: string]> = {
  users: ["S", "R1", "Sign-in accounts for customers and staff"], sessions: ["S", "R4", "Sign-in sessions, token hashes only"], trusted_devices: ["C", "R4", "Devices seen for an account"], auth_tokens: ["S", "R4", "Email, reset and invitation links, hashes only"],
  roles: ["I", "R1", "Staff roles"], role_permissions: ["I", "R1", "What each role may do"], user_roles: ["I", "R1", "Who holds each role"], approval_authorities: ["C", "R1", "Delegation matrix. Empty limit blocks approval"],
  customers: ["P", "R1", "Core identity. BVN, NIN and registered phone encrypted, with keyed hashes for matching"], onboarding_sessions: ["S", "R4", "Save and resume"], otp_sessions: ["S", "R4", "Phone codes, hashes only"], customer_addresses: ["P", "R1", "Addresses with history"], identity_verifications: ["P", "R1", "BVN and NIN attempts: outcome, score and reference"],
  screenings: ["C", "R1", "Sanctions and PEP results. Never shown to customers"], compliance_cases: ["C", "R1", "Case management. Never shown to customers"], case_notes: ["C", "R1", "Case history"], consent_versions: ["O", "R1", "Wording of each consent"], consents: ["P", "R1", "Who agreed to what, and when"], risk_alerts: ["C", "R1", "Fraud indicators"],
  employers: ["I", "R1", "Employer list"], employments: ["P", "R1", "Employment with history"], income_records: ["P", "R1", "Declared and verified income"], statement_imports: ["P", "R2", "Bank statement analysis"], bank_transactions: ["P", "R2", "Statement lines"], banks: ["O", "R1", "Bank list"], bank_accounts: ["P", "R1", "Encrypted account numbers"], payment_mandates: ["P", "R1", "Direct debit mandates"], next_of_kin: ["P", "R1", "Next of kin. Not a collections contact"], guarantors: ["P", "R1", "Invitations and independent consent"],
  external_obligations: ["P", "R1", "Loans the customer declared"], bureau_reports: ["P", "R2", "Encrypted reports with a summary"], credit_facilities: ["P", "R2", "Loans found by the bureau"],
  loan_products: ["O", "R1", "Products"], loan_product_versions: ["I", "R1", "Immutable pricing and criteria"], credit_policy_versions: ["C", "R1", "Immutable credit policy"], eligibility_calculations: ["I", "R3", "Anonymous calculator runs"],
  loan_applications: ["P", "R1", "Applications"], application_status_history: ["I", "R1", "Every status change"], credit_assessments: ["C", "R1", "Every engine run with inputs and rules"], credit_decisions: ["C", "R1", "Automatic and staff decisions with reasons"], loan_offers: ["P", "R1", "Versioned offers with schedules"], loan_agreements: ["P", "R1", "Signed agreements with file hash"],
  loans: ["P", "R1", "Loan accounts"], instalments: ["P", "R1", "Schedule. Restructured rows are kept"], loan_transactions: ["P", "R1", "Append-only loan ledger"], disbursements: ["P", "R1", "Payout attempts, one key each"], payments: ["P", "R1", "Repayments"], payment_allocations: ["P", "R1", "How each payment was split"], provider_events: ["I", "R2", "Provider callbacks already handled"], virtual_accounts: ["P", "R1", "Accounts for transfers in"], reconciliation_items: ["C", "R1", "Differences with the provider"],
  collection_cases: ["C", "R1", "Arrears cases"], collection_events: ["C", "R1", "Contacts, promises, disputes, hardship"], support_tickets: ["P", "R2", "Support messages"], complaints: ["P", "R1", "Complaints and deadlines"], complaint_events: ["P", "R1", "Complaint history, with internal notes"], data_requests: ["P", "R1", "Privacy requests"],
  documents: ["P", "R1", "File records. Contents encrypted in storage"], document_access_logs: ["C", "R1", "Who opened each file"], notification_templates: ["I", "R1", "Message wording"], notifications: ["P", "R2", "Messages sent"], approval_requests: ["C", "R1", "Maker-checker requests"], audit_logs: ["C", "R1", "Hash-chained, append-only"], security_events: ["C", "R2", "Refusals, lockouts, bad signatures"], integration_calls: ["I", "R3", "Provider call timings"],
  settings: ["I", "R1", "Configuration, including regulatory placeholders"], public_holidays: ["O", "R1", "Holiday calendar"], report_exports: ["C", "R1", "Who downloaded what"], jobs: ["I", "R4", "Background queue"], sandbox_messages: ["S", "R4", "Demo only"], sandbox_transactions: ["I", "R4", "Demo only"],
};
/** The brief's suggested tables that were merged, and where each now lives. */
const MERGED: [string, string][] = [
  ["customer_profiles, customer_contacts, customer_kyc", "customers"], ["authentication_sessions", "sessions"], ["password_reset_tokens, email_verification_tokens", "auth_tokens (by purpose)"], ["bvn_verifications, nin_verifications, identity_match_results, verification_attempts", "identity_verifications (by kind)"], ["address_verifications", "customer_addresses"], ["sanctions_screening, pep_screening", "screenings (by kind)"], ["enhanced_due_diligence", "compliance_cases (type EDD)"], ["customer_consents", "consents"],
  ["customer_employment", "employments"], ["payslips, customer_documents, document_verifications, generated_documents", "documents (by category)"], ["bank_statement_records, income_verification_results", "statement_imports, income_records"], ["customer_bank_accounts, bank_account_verifications", "bank_accounts"],
  ["credit_bureau_providers", "PROVIDER_BUREAU setting"], ["credit_bureau_requests, credit_enquiries", "integration_calls, bureau_reports"], ["credit_bureau_reports", "bureau_reports"], ["obligation_reconciliation, affordability_assessments, credit_scores", "credit_assessments"], ["manual_reviews, approval_workflows", "credit_decisions, approval_requests"], ["loan_offer_versions", "loan_offers (version)"],
  ["loan_accounts", "loans"], ["repayment_schedules", "instalments"], ["repayments, payment_transactions", "payments"], ["repayment_allocations", "payment_allocations"], ["loan_charges, interest_accruals, settlement_requests, loan_restructures, write_offs, transaction_reversals", "loan_transactions, approval_requests"], ["payment_provider_events, webhook_events", "provider_events"], ["reconciliation_batches", "audit_logs (reconciliation.run) and reconciliation_items"],
  ["guarantor_consents, guarantor_agreements", "guarantors"], ["collection_assignments, collection_notes, promises_to_pay, repayment_arrangements, hardship_cases", "collection_cases, collection_events"], ["customer_complaints, complaint_history, complaint_resolutions", "complaints, complaint_events"],
  ["permissions", "src/domain/permissions.ts"], ["admin_users", "users (kind STAFF)"], ["maker_checker_requests", "approval_requests"], ["system_settings", "settings"], ["notification_delivery_logs", "notifications"], ["activity_logs, api_request_logs", "audit_logs, security_events, integration_calls"], ["feature_flags", "settings and product versions"], ["regulatory_reports", "report_exports. Formats await each regulator's confirmation"],
];
const src = readFileSync("prisma/schema.prisma", "utf8");
const models = [...src.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map(([, name, body]) => ({ name, body, table: body.match(/@@map\("(\w+)"\)/)![1] }));
const names = new Map(models.map((m) => [m.name, m.table]));
const missing = models.filter((m) => !TABLES[m.table]).map((m) => m.table);
if (missing.length) throw new Error(`Classify these tables first: ${missing.join(", ")}`);
const links = models.flatMap((m) => [...m.body.matchAll(/^\s+\w+\s+(\w+)(\?)?\s+@relation\(.*fields: \[(\w+)\]/gm)].map(([, to, optional, key]) => ({ from: m.table, to: names.get(to)!, optional: Boolean(optional), one: new RegExp(`^\\s+${key}\\s+.*@unique`, "m").test(m.body) })));
const AREAS: [string, string[]][] = [
  ["Accounts and access", ["users", "sessions", "trusted_devices", "roles", "role_permissions", "user_roles", "approval_authorities", "customers"]],
  ["Identity and compliance", ["customers", "onboarding_sessions", "otp_sessions", "customer_addresses", "identity_verifications", "screenings", "compliance_cases", "case_notes", "consent_versions", "consents", "risk_alerts"]],
  ["Income and credit", ["customers", "employers", "employments", "income_records", "statement_imports", "bank_transactions", "banks", "bank_accounts", "external_obligations", "bureau_reports", "credit_facilities"]],
  ["Applications", ["customers", "loan_products", "loan_product_versions", "loan_applications", "application_status_history", "credit_assessments", "credit_decisions", "loan_offers", "loan_agreements", "guarantors", "loans"]],
  ["Servicing", ["loans", "instalments", "loan_transactions", "disbursements", "payments", "payment_allocations", "collection_cases", "collection_events", "payment_mandates", "bank_accounts", "virtual_accounts", "customers"]],
];
const erd = (tables: string[]) => `\`\`\`mermaid\nerDiagram\n${links.filter((l) => tables.includes(l.from) && tables.includes(l.to)).map((l) => `  ${l.to} ${l.optional ? "|o" : "||"}--${l.one ? "o|" : "o{"} ${l.from} : ""`).join("\n")}\n\`\`\``;
const columns = (body: string) => body.split("\n").map((l) => l.trim()).filter((l) => l && !/^(@@|\/\/)/.test(l)).map((l) => { const [field, type, ...rest] = l.split(/\s+/); const attrs = rest.join(" "); return { type, field: attrs.match(/@map\("(\w+)"\)/)?.[1] ?? field, key: /@id/.test(attrs) ? "Primary key" : /@unique/.test(attrs) ? "Unique" : "", base: type.replace(/[?[\]]/g, "") }; }).filter((c) => !names.has(c.base));
const indexes = (body: string) => [...body.matchAll(/@@(index|unique|id)\(\[([^\]]+)\]/g)].map(([, kind, cols]) => `${kind === "index" ? "" : `${kind} `}(${cols})`).join(", ");
writeFileSync("docs/DATABASE.md", `# Database

Generated by \`npm run docs:database\` from \`prisma/schema.prisma\`. PostgreSQL 16, ${models.length} tables. Migrations are in \`prisma/migrations\`; \`npm run db:reference\` loads reference data and \`npm run db:seed\` adds demo records.

## Conventions

- Money is whole kobo in \`BIGINT\`. No floating point is used for balances.
- Calendar dates (due dates, birthdays) are \`DATE\`. Moments are UTC \`TIMESTAMP\` and shown in Lagos time.
- Identifiers are UUIDs. People see short references such as \`PLN-…\` instead.
- BVN, NIN, account numbers, bureau reports and files are encrypted with AES-256-GCM. A keyed hash allows matching without decrypting.
- The second migration adds database-level rules: positive amounts, one active version per product and per policy, one live offer per application, and a trigger that refuses changes to \`audit_logs\`.

## Classification

| Code | Sensitivity | Handling |
|---|---|---|
| S | Secret | Hashed or encrypted. Never displayed or logged |
| P | Sensitive personal | Masked on staff screens. Access is audited |
| C | Confidential | Staff with the right permission only |
| I | Internal | Staff |
| O | Open | May be shown publicly |

Retention periods below are **proposals that need legal confirmation**. Nothing is deleted automatically: the data retention report lists unfinished registrations older than 90 days for review, and other classes still need a review job.

| Class | Proposal |
|---|---|
| R1 | Life of the relationship plus the statutory record-keeping period (to be confirmed) |
| R2 | 24 months after last use, unless tied to an open loan or case |
| R3 | 12 months |
| R4 | 90 days after expiry |

## Entity relationships
${AREAS.map(([title, t]) => `\n### ${title}\n\n${erd(t)}`).join("\n")}

## Tables

| Table | Purpose | Sensitivity | Retention | Indexes beyond keys |
|---|---|---|---|---|
${models.map((m) => { const [s, r, p] = TABLES[m.table]; return `| \`${m.table}\` | ${p} | ${s} | ${r} | ${indexes(m.body)} |`; }).join("\n")}

## Fields
${models.map((m) => `\n<details><summary><code>${m.table}</code></summary>\n\n| Field | Type | Key |\n|---|---|---|\n${columns(m.body).map((c) => `| ${c.field} | ${c.type.replace("?", " (optional)")} | ${c.key} |`).join("\n")}\n\n</details>`).join("\n")}

## Tables in the brief that were consolidated

The brief suggested 109 tables and invited consolidation. Every one is covered:

| Brief | Now in |
|---|---|
${MERGED.map(([a, b]) => `| ${a} | ${b} |`).join("\n")}

Tables not listed kept their suggested name.
`);
console.log(`${models.length} tables documented`);
