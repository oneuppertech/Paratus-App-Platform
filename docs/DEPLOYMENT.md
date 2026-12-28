# Deployment

## Environments

Keep development, staging and production fully separate: databases, keys, file storage and provider accounts. Never copy production data into the others.

| | Local or demo | Staging | Production |
|---|---|---|---|
| `APP_ENV` | `development` or `sandbox` | `staging` | `production` |
| Providers | mock | provider test accounts | live |
| `SANDBOX_TOOLS` | `true` | `false` | `false`, enforced |
| `WORKER_INLINE` | `true` | `false` | `false` |
| Data | `npm run db:seed` | `npm run db:reference` | `npm run db:reference` |

**Production will not start until every `PROVIDER_*` value names a live adapter.** That is deliberate.

## Local with Docker

```bash
npm run env:init
```

```bash
docker compose up --build
```

This starts the site, worker, PostgreSQL and Redis with reference data but no demo accounts. To add them, use `docker compose exec web npm run db:seed`.

## Production steps

1. Provision PostgreSQL 16, Redis, private storage mounted at `STORAGE_DIR` and shared by web and worker, and a proxy that ends HTTPS and sets `X-Forwarded-For` and `X-Forwarded-Proto`.
2. Put every value from `.env.example` in a secret manager. Generate new keys. **Losing `ENCRYPTION_KEY` makes stored identities and files unreadable**, so back it up separately from the database.
3. Build the image from `Dockerfile`.
4. Run `npm run db:migrate`, then `npm run db:reference`, once per release and before new instances start.
5. Start one or more web instances (`npm start`) and at least one worker (`npm run worker`).
6. Create the first administrator: `npm run admin:create -- "Full Name" name@company.com`.
7. In the staff portal: fill in company and regulatory details, set the delegation limits, review product pricing and credit policy, and replace the draft legal pages.
8. Point the providers' webhooks at `/api/v1/webhooks/payments` and `/api/v1/webhooks/disbursements`.
9. Check `/api/v1/health`.

Use a database user without ownership of the tables for the app itself, and a separate one for migrations.

## Operating it

- **Backups:** daily full backup plus point-in-time recovery for PostgreSQL, and versioned file storage. Practise a restore before launch and every quarter.
- **Monitor:** health check, error rate, failed jobs, payouts needing reconciliation, provider failures (`/admin/integrations`), security events and disk space.
- **Daily:** review `/admin/repayments` differences and `/admin/disbursements`.
- **Rollback:** redeploy the previous image. Migrations only move forward, so keep each one compatible with the previous release.

## Continuous integration

`.github/workflows/ci.yml` runs type checks, unit tests, a dependency audit, integration tests and the browser journeys. It has not been run on GitHub yet. The test database user needs `CREATEDB`.
