# Assumptions

Each was chosen as the safer option where the brief was open. "Setting" means staff can change it without code.

## Needs a decision from Paratus

| Topic | What the system does now |
|---|---|
| Legal name | Uses "ParatusApp Ltd" from the brief. The live corporate site says "KFK PARATUS LTD". Setting |
| Phone | Uses 08025200000 from the brief. The live site shows a different number, +234 802 525 3804. Setting |
| Registration number, address, licence, regulator contacts, privacy officer, reporting deadlines | Marked "to be confirmed". Setting |
| Delegation limits | Empty, which blocks staff approval. The demo seed uses examples: Underwriter ₦500,000, Credit Risk Manager ₦2,000,000, Managing Director ₦5,000,000 |
| Product pricing | Illustrative rates and fees for six products. Employee Loan is switched off until employers are signed up |
| Legal pages, consent wording, retention periods | Drafts for legal review |

## Credit

- Loans repaid in one payment count in full against one month's income for debt-to-income.
- Only verified income counts for a final decision. Other income counts as zero unless verified and allowed by the product.
- An uploaded statement alone never verifies income. A person or open banking must confirm it.
- A score of 65 or more with no failed rule can be approved automatically. Setting
- A loan found by the bureau but not declared goes to a person, not to an automatic decline.
- The scorecard is a starting point. It has not been validated on real repayment data.

## Lending

- The first repayment is on the salary day, 7 to 45 days after payout.
- No late fees are charged. Restructuring adds no interest.
- Extra payments reduce the next instalments. Early settlement removes interest not yet earned.
- Settled loans close after two days, to allow for reversals.
- Every payout needs two people. The automatic release limit is zero. Setting

## Identity and privacy

- Names must match exactly after removing case, accents and punctuation. Tolerance is a setting and is off.
- If someone abandons registration before creating an account, the same BVN may start again. Once an account exists, a second one is blocked and flagged.
- A restricted customer can still submit an application, which is quietly sent for review, so nothing signals the restriction.
- Next of kin and guarantors are never used as collections contacts.

## Technical

- Next.js serves both pages and API, in place of a separate back end, to keep one set of rules and one deployment.
- 71 tables cover the 109 suggested. [DATABASE.md](DATABASE.md) maps each one.
- `/auth/register` in the brief is the account step of onboarding, because an account needs a verified identity first.
- `/credit-bureau/request` is for staff only. Customers give consent, and the system makes the request.
- Islamic holidays depend on the moon, so staff add them in Settings.
- Two-step approval does not cover the employer list.
