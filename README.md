# Nexus ERP

Metadata-driven, licensable ERP for real estate companies. Monorepo with the vendor
**Control Plane** and the client **ERP Runtime**.

- Rules for every contributor and AI agent: [`AGENTS.md`](AGENTS.md) (same as `CLAUDE.md`)
- Specifications (source of truth): [`docs/`](docs/README.md)
- Task list: [`docs/12-BUILD-PLAN.md`](docs/12-BUILD-PLAN.md)

## Prerequisites

| Tool | Version                                                |
| ---- | ------------------------------------------------------ |
| Node | 24.23.0 (see `.nvmrc`; e.g. `nvm install 24.23.0`)     |
| pnpm | 12.25.1 (`corepack enable` or `npm i -g pnpm@12.25.1`) |

| Docker | Docker Desktop / Engine 24+ with Compose v2 (local services only) |

All pinned versions: [`docs/11-CODING-STANDARDS.md §7`](docs/11-CODING-STANDARDS.md).

## Local development

Backing services run in Docker; the apps run on your machine.

```sh
cp .env.example .env  # optional — compose.yaml has the same defaults
pnpm install
pnpm dev:up           # start Postgres, Valkey, Mailpit, RustFS; waits until all are healthy
pnpm build            # once: the db/seed commands run the built packages
pnpm --filter @nexus/erp-api db:migrate # core + enabled modules' schema (owner role)
pnpm --filter @nexus/erp-api db:seed   # first run: tenant, company, super admin (re-run is a no-op)
pnpm dev:ps           # status
pnpm dev:logs         # follow logs
pnpm dev:down         # stop (data is kept)
pnpm dev:reset        # stop AND delete all local data volumes
```

| Service       | Address                                                                            |
| ------------- | ---------------------------------------------------------------------------------- |
| PostgreSQL 16 | `localhost:5432` — databases `nexus` (runtime) and `nexus_control` (control plane) |
| Valkey 8.1    | `localhost:6379` (Redis protocol, password in `.env`)                              |
| Mailpit       | SMTP `localhost:1025`, inbox UI http://localhost:8025                              |
| RustFS (S3)   | API http://localhost:9000, console http://localhost:9001, bucket `nexus-files`     |

Sign in (from P1-02) as `admin` with `SEED_ADMIN_PASSWORD` from `.env.example`; leave it
empty to get a generated password printed once. Either way it must be changed at first login.

Credentials are in `.env.example` and are for local development only. If a port is
taken, change it in `.env` (e.g. `POSTGRES_PORT=5433`) and also in the matching connection
URL in section 2 of `.env` (e.g. `DATABASE_URL`).
Details: [`docs/10-DEPLOYMENT-DEVOPS.md §1.1`](docs/10-DEPLOYMENT-DEVOPS.md).

## Run with Docker only

Any machine with Docker (no Node needed) can run the whole runtime: database, API, worker, web
and a Caddy proxy. It builds the release images locally, which takes a while the first time:

```sh
cp deploy/runtime/.env.example deploy/runtime/.env
docker compose -f deploy/runtime/compose.yaml up -d --build
```

Open http://localhost:8080 and sign in as `admin` with `SEED_ADMIN_PASSWORD` from that `.env`.
Without a license it runs in dev mode (every module on). Stop it with `docker compose -f deploy/runtime/compose.yaml down`.
Production settings: [`docs/10-DEPLOYMENT-DEVOPS.md §3.1`](docs/10-DEPLOYMENT-DEVOPS.md).

## Commands

```sh
pnpm install          # install all workspace dependencies
pnpm build            # build every package (Turborepo, cached)
pnpm dev              # every app in watch mode (hot reload)
pnpm start            # build if needed, then run the built apps (no reload; like a server)
pnpm lint             # ESLint across the workspace
pnpm typecheck        # tsc --noEmit across the workspace
pnpm test             # Vitest in every package + workspace contract tests
pnpm format           # Prettier write (format:check in CI)
pnpm clean            # remove build output
```

Before every commit: `pnpm lint && pnpm typecheck && pnpm test`.

### Web app (erp-web)

```sh
pnpm --filter @nexus/erp-web dev                         # http://localhost:3000
pnpm --filter @nexus/erp-web exec playwright install chromium   # once
pnpm test:e2e                                            # build + Playwright (EN/BN, light/dark, a11y)
```

### Design system (Storybook) and icons

```sh
pnpm storybook                                   # http://localhost:6006 — ui components + icon gallery
pnpm --filter @nexus/ui test:e2e                 # every story in BN/EN, light/dark: overflow + a11y
pnpm --filter @nexus/icons icons:build           # regenerate icon components from packages/icons/svg
```

UI tasks attach the EN + BN screenshots from `apps/erp-web/test-results/screenshots/` to the
PR (docs/14 §13).

## Layout

`apps/` deployable apps · `packages/` shared platform libraries · `modules/` business
modules · `plugins/` client plugins (separate private build, not in the workspace).
Details: `AGENTS.md §4` and `docs/11-CODING-STANDARDS.md §2.1`.
