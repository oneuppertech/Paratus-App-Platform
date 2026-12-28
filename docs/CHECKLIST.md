# Development checklist

Status: working sandbox. **Not ready for real customers or money.**

## Completed

- [x] Landing page, calculator with several existing loans, 25% threshold, results, skip and proceed
- [x] Personal details, BVN, NIN, identity matching with neutral messages, phone code, email link, save and resume
- [x] Address, employment, income, debts, bank account, next of kin, documents, consents, review
- [x] Bureau matching, affordability, scoring, policy rules, reduced amounts, manual review, offers
- [x] Agreement PDF, two-person payout, schedule, card and transfer repayment, early settlement, statement, closure
- [x] Restructure, write-off, reversal and manual payment, each with a second approver
- [x] Customer dashboard, notifications, documents, support, complaints, privacy requests
- [x] Staff portal: dashboard, approvals, customers, compliance, fraud, credit, products and policy, loans, disbursements, repayments, collections, complaints, 27 reports, staff, roles, settings, integrations, audit
- [x] Migrations, seed, API documents, Docker files, CI file, documentation

## In progress

- [ ] Accessibility: automated checks run on main pages; no test yet with screen reader users
- [ ] Production hardening: see "Outstanding"

## Outstanding

- [ ] Direct debit: the provider contract and table exist, but there is no customer screen or collection job
- [ ] Automatic employer verification. Staff review employers by hand
- [ ] Push notifications. Text, email and in-app messages are built
- [ ] Automatic submission to credit bureaus. A reconciliation report exists; the format must be agreed
- [ ] Statutory return formats, once each regulator confirms them
- [ ] Retention jobs for every data class, once periods are approved
- [ ] Records for data processors, impact assessments and breach incidents have no dedicated screens
- [ ] Alerts from security events, key rotation, managed key service
- [ ] Load testing, penetration test, disaster recovery rehearsal

## Mock integrations

BVN and NIN, text messages, email, bank account lookup, open banking, credit bureau, payments, payouts, direct debit, sanctions and PEP screening, address checks, document checks and malware scanning. All are mocks.

## Credentials and contracts needed

| Need | For |
|---|---|
| Identity provider authorised for BVN and NIN | Contract, API credentials, permitted fields, consent wording |
| Text message provider | API key, approved sender name |
| Email provider | API key, domain with SPF, DKIM and DMARC |
| Payment provider | Keys, webhook secret, virtual accounts, direct debit |
| Payout provider or bank | Keys, funded account, webhook secret, allowed addresses |
| Credit bureau | Membership, API credentials, submission format |
| Open banking or statement provider | API credentials |
| Sanctions and PEP provider | API credentials, list coverage |
| Address and document checks, malware scanner | API credentials or a hosted scanner |

## Production dependencies

PostgreSQL 16, Redis, private file storage, HTTPS proxy, secret manager, backups, monitoring and a live adapter for each mock above.

## Regulatory validation

None of this has been confirmed. Paratus's lawyers and compliance officer should check:

- [ ] Which lending licence applies, and FCCPC digital lending registration
- [ ] Nigeria Data Protection Act duties: registration, privacy officer, impact assessment, notices, retention
- [ ] CBN, NIBSS and NIMC rules for BVN and NIN use
- [ ] AML/CFT duties and suspicious transaction reporting to the NFIU
- [ ] Credit bureau reporting duties
- [ ] Loan agreement, pricing disclosure, consent and collections wording
- [ ] Whether e-signature by tick box and one session is sufficient for loan agreements

## Testing

| Suite | Result on 28 December 2026 |
|---|---|
| Unit | 79 passed |
| Integration and security | 65 passed |
| Browser journeys | All 20 passed, in 17 tests, on a production build |
| Type check and production build | Passed |
| Dependency audit | No known vulnerabilities |
| Docker files and CI workflow | **Not run** |
| Load, penetration, live provider tests | **Not done** |
