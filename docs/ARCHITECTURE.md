# Architecture

One Next.js application serves the pages and the REST API. A worker process handles background jobs. PostgreSQL is the source of truth, and Redis shares rate limits between instances.

```mermaid
flowchart LR
  B[Browser] --> P[Next.js pages]
  B --> A["/api/v1 dispatcher"]
  P --> S[Services]
  A --> S
  W[Worker] --> S
  S --> D[Domain rules]
  S --> DB[(PostgreSQL)]
  S --> F[(Encrypted files)]
  S --> I[Provider adapters]
  A --> R[(Redis)]
  I --> X[Mock or live providers]
  X -- signed webhooks --> A
```

## Layers

| Folder | Holds | Rule |
|---|---|---|
| `src/domain` | Affordability, pricing, identity matching, decisions, repayment allocation, status machine | Pure functions. No database or network |
| `src/server/services` | Workflows and transactions | The only code that changes lending records |
| `src/server/api` | Routes: access, limits, validation, handler | Every route declares who may call it |
| `src/server/integrations` | Provider contracts and mocks | Business code calls providers only through `call()` |
| `src/worker` | Job handlers and daily servicing | Safe to run more than one |
| `src/app`, `src/components` | Pages and interface | Each page checks access for itself |

## Main flows

**Onboarding.** Details → BVN → NIN compared with the verified BVN → phone code → email link → account → address, employment, income, debts, bank account, next of kin, documents → submit. The server holds the current step, so a step cannot be skipped by changing the address.

**Application.** Submit → bureau and debt matching → policy rules and score → automatic approval, reduced amount, manual review or decline → offer → signed agreement → release by two people → payout → active loan. Allowed moves are listed once, in `src/domain/state-machine.ts`.

**Repayment.** Checkout, bank transfer or a staff-posted payment → confirmed with the provider → allocated to the oldest instalment first → ledger lines → closure when nothing is owed.

## Decisions worth knowing

- **Whole kobo.** No fractions are stored, so balances always add up.
- **Versioned products and policy.** Applications, offers and loans keep the version they were priced on. A new rate never changes a signed agreement.
- **Outside calls never happen inside a database transaction.** Payout intent is saved first, with a unique key, then sent. An unclear reply becomes "requires reconciliation", never an automatic retry.
- **Webhooks are prompts, not facts.** The status and amount are always read back from the provider.
- **Durable jobs live in PostgreSQL**, so a job and the change that caused it are saved together.
- **Provider faults** use timeouts, limited retries and a circuit breaker. A fault is never treated as a pass or as a customer's failure.

## Design system

Deep red `#a40000` for actions, charcoal and white for structure, green for success, amber for pending. Shared components are in `src/components/ui.tsx` and `form.tsx`; colours and type are in `src/app/globals.css`.

## Adding a live provider

1. Write a class implementing its contract in `src/server/integrations/types.ts`.
2. Register it by name in `src/server/integrations/index.ts`.
3. Set the matching `PROVIDER_*` variable and put its credentials in the secret manager.
4. Run the integration tests against the provider's own test environment.

Payment and payout adapters must also translate the provider's webhook signature.
