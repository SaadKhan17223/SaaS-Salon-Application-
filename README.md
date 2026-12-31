# Salon & Barber Shop SaaS

Multi-tenant booking and front-desk system for salons and barber shops, in English and Urdu.
The full requirements are in [docs/SPEC.md](docs/SPEC.md). What is built, and what is not, is in [docs/STATUS.md](docs/STATUS.md).

## Run it

Needs Node 22+, pnpm 10 and Docker (or your own PostgreSQL 16).

```bash
cp .env.example .env
# set APP_SECRET in .env:  openssl rand -hex 32
docker compose up -d
pnpm install
set -a; source .env; set +a
pnpm build          # also generates the database client
pnpm db:migrate
pnpm db:seed        # optional demo salons, development only
pnpm dev
```

- Web: http://localhost:3000
- API reference: http://localhost:4000/api/v1/docs
- Demo owners: `owner@lahore.example` and `owner@london.example`, password `demo-password-123`
- Demo booking pages: `/b/demo-lahore` and `/b/demo-london`

Verification codes and invitation links are printed in the API terminal until `MAIL_DRIVER=smtp` is set.

The database user must be allowed to create roles and the `btree_gist` extension, because the first migration sets up row-level security.

## Test it

```bash
docker compose exec postgres createdb -U salon salon_test
pnpm --filter @salon/api test
```

Browser tests are described in [docs/TESTING.md](docs/TESTING.md).

## Layout

| Path | What it is |
| --- | --- |
| `apps/api` | NestJS API, all business rules |
| `apps/web` | Next.js: marketing, salon workspace, customer booking |
| `packages/contracts` | Input validation, roles, appointment states, money |
| `packages/database` | Prisma schema and SQL migrations |
| `packages/i18n` | English and Urdu text |
