# Paratus digital lending platform

A Nigerian lending web application with three parts: a public eligibility calculator, customer onboarding and dashboard, and a staff portal for credit, compliance and operations.

> **This is a sandbox build.** Every outside service (BVN, NIN, SMS, email, bureau, banks, payments) is a mock. No real money or identities are involved. See [the checklist](docs/CHECKLIST.md) for what is needed before launch.

## Run it locally

You need Node.js 22 and PostgreSQL 16. Redis is optional.

1. Create a database role and database:

   ```bash
   psql postgres -c "CREATE ROLE paratus LOGIN CREATEDB PASSWORD 'paratus'" -c "CREATE DATABASE paratus OWNER paratus"
   ```

2. Install, create fresh keys, apply migrations and load demo data:

   ```bash
   npm install && npm run setup
   ```

3. Start:

   ```bash
   npm run dev
   ```

If your database address differs, run `npm run env:init`, edit `DATABASE_URL` in `.env`, then run `npm run setup`.

| Where | Address |
|---|---|
| Public site and calculator | http://localhost:3000 |
| Customer sign-in | http://localhost:3000/login |
| Staff sign-in | http://localhost:3000/admin/login |
| Test identities, captured texts and emails, staff codes | http://localhost:3000/sandbox |

Demo accounts and their randomly generated password are written to `.demo-credentials.md`, which Git ignores.

## Commands

| Command | Does |
|---|---|
| `npm run dev` / `build` / `start` | Develop, build, serve |
| `npm run worker` | Background worker, when `WORKER_INLINE=false` |
| `npm run db:migrate` / `db:reference` / `db:seed` | Migrations / reference data only / demo data |
| `npm run admin:create -- "Full Name" name@company.com` | First Super Administrator on a real installation |
| `npm test` | Unit tests |
| `npm run test:integration` | API, workflow and security tests. Creates databases ending `_test` |
| `npm run build && npm run test:e2e` | The 20 browser journeys |
| `npm run docs:openapi` / `docs:database` | Regenerate the API and database documents |

## Documents

[Architecture](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [API](docs/API.md) · [Security](docs/SECURITY.md) · [Deployment](docs/DEPLOYMENT.md) · [Assumptions](docs/ASSUMPTIONS.md) · [Development checklist](docs/CHECKLIST.md)
