# AGENTS.md — Rules for AI agents and developers

Read this file fully before every task. The `/docs` folder is the source of truth. If code and docs disagree, stop and ask; do not silently pick one.

## 1. Project in one paragraph
Nexus ERP is a metadata-driven, licensable ERP for real estate companies. There are two products in this monorepo: the **Control Plane** (vendor-hosted Master ERP + license server + studio) and the **ERP Runtime** (deployed per client, on their VPS or our cloud). Clients never customize; our team customizes in the Studio and ships a **signed config package** to the runtime. The runtime renders forms, lists, workflows and reports from metadata.

## 2. Stack (do not substitute without approval)
- TypeScript 6.0 strict, Node 24 LTS, pnpm 12, Turborepo 2 — exact pins in `docs/11-CODING-STANDARDS.md §7`
- Express 5 APIs, Next.js 16 App Router frontends (React 19), Tailwind CSS 4 + shadcn/ui
- Frontend data: **TanStack Query** for all server state, always wrapped in **custom hooks** (`useUnits`, `useCreateBooking`); components never call `fetch`/api client directly
- Frontend client state: **Zustand** (UI/session state only — never cache server data in Zustand)
- Icons: reusable SVG icon components from `packages/icons` only (no inline `<svg>` in feature code, no ad-hoc icon libraries; shadcn's default `lucide-react` is replaced by `packages/icons` and blocked by ESLint)
- UI: reusable components from `packages/ui` first; create a new shared component instead of duplicating markup (see `docs/11-CODING-STANDARDS.md §3`)
- PostgreSQL 16, Drizzle ORM, `pg` for raw SQL; Valkey 8 (Redis-compatible, BSD licence) + BullMQ
- Zod 4 for every input/output schema; zod schemas are shared via `packages/contracts`
- Vitest (unit), Supertest (API), Playwright (E2E)
- Pino for logging; OpenTelemetry-ready

## 3. Hard rules
1. **Never hard-code client-specific behaviour.** If something differs between clients, it is metadata, a feature flag, or a plugin.
2. **Every business table** has: `id uuid`, `tenant_id`, `company_id` (if company-scoped), `created_at`, `created_by`, `updated_at`, `updated_by`, `version int` (optimistic lock), `deleted_at` (soft delete), `cf jsonb` (custom fields). See `docs/06-DATABASE-SCHEMA.md`.
3. **Every query** goes through the repository layer that injects `tenant_id`, `company_id` scope and permission filters. Never query business tables directly from route handlers.
4. **Every mutation** writes an audit log entry and runs inside a transaction.
5. **Money** is `numeric(18,2)` in DB and `Decimal` (decimal.js) in code. Never use JS `number` for money — this includes metadata formulas/expressions (the evaluator does decimal arithmetic, `docs/03-CUSTOMIZATION-ENGINE.md §4.1`). Quantities `numeric(18,4)`.
6. **Dates**: store `timestamptz` in UTC; business dates (`posting_date`, `due_date`) as `date`. Default timezone Asia/Dhaka for display.
7. **i18n**: no user-visible string literals in components; use translation keys (`en`, `bn`).
8. **Licensing checks** use only `packages/licensing` APIs (`license.hasModule()`, `license.assertActive()`). Never re-implement them.
9. **Secrets** only from env/secret store. Never commit `.env`, keys, or license private keys.
10. Do not add a new dependency without stating why in the PR description. Prefer well-maintained, MIT/Apache libs.
11. Accounting postings are **immutable**; corrections are reversing entries.
12. **Every new entity, field group, menu, report, print template, route, job and permission must be declared under a feature's `owns` in the module manifest** (`docs/04-MASTER-CONTROL-PLANE.md §3.3`), so it disappears when that feature is deselected. Every action must have a permission key checked via `packages/core-auth` (`docs/09-SECURITY-RBAC.md §2`). Never check role names in code or in metadata (forms, views, workflows, reports, menus and dashboards reference permission keys) — only permissions.
13. **UI/UX is production level**: every screen follows a pattern in `docs/14-UI-UX-GUIDELINES.md §4` and must pass the feature checklist (§12) and UX checklist (§13) — loading/empty/error states, keyboard use, EN+BN, responsive, accessible. No happy-path-only screens.
14. Module code may depend on `packages/core-*`, never on another module's internals — only on its public service interface (`modules/<x>/src/public.ts`) or on domain events.

## 4. Repository map
```
apps/
  control-api/        Express — Master ERP backend, license server, package builder (own DB schema in src/db)
  control-web/        Next.js — Master ERP UI + Studio
  erp-api/            Express — client runtime backend
  erp-web/            Next.js — client runtime UI (metadata renderer)
  erp-worker/         BullMQ worker — jobs, PDFs (Chromium), emails, SMS, imports; separate image
  agent/              Runtime agent — license heartbeat, package/update polling, backups
  installer/          CLI for VPS install/upgrade (Node SEA binary)
packages/
  contracts/          Zod schemas + TS types shared by api/web
  control-contracts/  Zod schemas + vendor permission keys of the Control Plane API (control-api/control-web only)
  db/                 Drizzle schema, migrations, repository base
  core-metadata/      Entity/field/form/view definitions, validator, merger
  core-auth/          Auth, sessions, RBAC evaluator
  core-workflow/      Workflow/approval engine
  core-numbering/     Document number series
  core-print/         Print template engine (Handlebars → HTML → PDF)
  core-report/        Report/query builder engine
  core-events/        Domain event bus (outbox pattern)
  core-files/         File storage driver (local; S3 per client), type checks, antivirus, signed URLs
  core-messaging/      Message templates, e-mail (SMTP) / SMS (HTTP gateway) adapters, failover, sealed provider secrets
  licensing/          License verify, fingerprint, heartbeat, guards
  engine/             Runtime engines shared by erp-api and erp-worker: module registry, effective metadata store, entity models, messaging, automations
  plugin-sdk/         Plugin interface for client-specific code
  ui/                 Shared React components, form renderer, data grid
  icons/              Reusable SVG icon components (generated with SVGR)
  release-tools/      Release build only (CI and image builds): esbuild bundles, obfuscation, V8 bytecode, integrity manifests
  server-kit/         Express plumbing shared by erp-api and control-api: logger, request id, errors, health, rate-limit counters
  api-client/         Typed fetch wrapper, query-key factories, TanStack Query custom hooks
  stores/             Shared Zustand stores (UI, session, preferences)
  i18n/               Translation loader + en/bn base dictionaries
modules/
  core-admin/ accounting/ inventory/ purchase/ sales/ hr-payroll/
  real-estate/ group-housing/ crm/ reports/ bd-compliance/ payments-sslcommerz/
plugins/              Client-specific plugins (separate private build)
docs/                 This documentation
```

## 5. Workflow for each task
1. Read the task in `docs/12-BUILD-PLAN.md` and every doc it references.
2. Write/adjust Zod contracts first, then DB migration, then service, then route, then UI.
3. Write tests: unit for services, API tests for routes, at least one E2E for new screens.
4. Run `pnpm lint && pnpm typecheck && pnpm test` — all must pass.
   For UI tasks also tick the checklists in `docs/14-UI-UX-GUIDELINES.md §12–13` and attach EN + BN screenshots.
5. Update docs if you changed any behaviour, schema or API.
6. Commit with Conventional Commits: `feat(real-estate): add installment schedule generator`.

## 6. When unsure
Ask. A short question is cheaper than a wrong architecture. List the assumption you would make so the human can just say "yes".
