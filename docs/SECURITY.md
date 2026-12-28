# Security

This describes controls that exist in the code. It is not a substitute for an independent penetration test, which is required before launch.

| Risk | Control |
|---|---|
| Stolen passwords | scrypt hashes, lockout, rate limits. Staff must also use an authenticator code |
| Session theft | HttpOnly, SameSite cookies; only token hashes stored; rotation; sign-out everywhere after a reset |
| Account discovery | Same answer whether or not an account exists |
| Code guessing | Hashed codes, five attempts, expiry, resend and daily limits |
| Cross-site writes | Same-origin check plus a required custom header |
| Script injection | React escaping, per-request nonce in the Content Security Policy, markup refused in names |
| SQL injection | Parameterised queries only |
| Reaching someone else's record | Every customer query is limited to the signed-in customer. Others get "not found" |
| Staff exceeding their role | Permission on every route and page. Refusals are recorded |
| One person moving money | Maker and checker must differ, enforced in code and by a database rule |
| Double payment or payout | Unique keys, row locks and one live payout per loan in the database |
| Forged provider notices | Signature with a five-minute window, then a read-back from the provider |
| Data exposure | AES-256-GCM for BVN, NIN, account numbers, bureau reports and files. Masked on screen; full BVN and NIN are never shown |
| Harmful files | Real type checked, size limits, scanner step, encrypted storage, access log |
| Altered records | Audit entries are hash-chained and the database refuses changes. "Check the chain" is in the audit page |
| Tipping off | Customers see neutral wording. Screening, cases and restriction reasons never reach customer responses |
| Demo tools in production | The server refuses to start in production with mocks, `/sandbox`, or a non-HTTPS address |

The app never asks for contacts, call logs, photos, messages or social accounts, and the browser permission policy blocks them.

## Known limits

- Encryption uses one key from the environment. Use a managed key service and add key rotation before launch.
- The mock malware scanner detects only a test pattern. A real scanner is required.
- `TRUSTED_PROXY_HOPS` must match the real number of proxies, or address-based limits can be evaded.
- Someone with database owner rights could remove the audit trigger. Copy audit logs to separate write-once storage.
- Security events are stored but not yet sent to an alerting service.

## If something goes wrong

1. Disable the affected staff account at `/admin/users`, which ends its sessions.
2. Turn off the affected provider or stop the worker to pause payouts.
3. Preserve logs and check the audit chain.
4. Tell the privacy officer at once. Reporting deadlines must be confirmed by legal and set in Settings.
