# 02 — System Architecture

## 1. Big picture

```
                        VENDOR CLOUD (you)
┌──────────────────────────────────────────────────────────────┐
│  control-web (Next.js)  ──►  control-api (Express)           │
│   • Client registry          • Module catalog                 │
│   • Studio (customize)       • Package builder + signer       │
│   • Releases                 • License server (sign/verify)   │
│   • Monitoring               • Release/update server          │
│                              • Telemetry/heartbeat intake     │
│                 PostgreSQL (control)  +  Object storage       │
└───────────────▲───────────────────────────▲──────────────────┘
                │ HTTPS (mTLS optional)     │
     heartbeat, license refresh,       pull signed releases
     package download                  (Docker images) + packages
                │                           │
┌───────────────┴───────────────────────────┴──────────────────┐
│               CLIENT VPS  (or SaaS cluster)                   │
│  Caddy/Nginx (TLS) ─► erp-web (Next.js) ─► erp-api (Express)  │
│                                             │   │   │         │
│                                   PostgreSQL  Redis  Files    │
│                                   (client data)     (local/S3)│
│  worker (BullMQ: reports, PDFs, emails, SMS, imports)         │
│  agent (license heartbeat, update check, backups)             │
└───────────────────────────────────────────────────────────────┘
```

The **same Docker images** run for every client. What differs:
1. **License file** (signed) — what they bought.
2. **Config package** (signed) — how their ERP looks and behaves.
3. **Optional plugin bundle** (signed) — client-specific code.
4. **Their data.**

## 2. Monorepo layout
See `AGENTS.md §4`. Build tool: Turborepo. Package manager: pnpm. Each `modules/*` package exports:

```ts
// modules/<name>/src/index.ts
export const moduleManifest: ModuleManifest = {
  key: 'real_estate',            // unique, snake_case
  version: '1.0.0',
  dependsOn: ['core_admin', 'accounting'],   // hard deps (04 §3.3 dependency table)
  optionalDeps: ['crm', 'payments_sslcommerz'], // soft references only, no FKs (06 §1)
  permissionPrefix: 're',        // permission key prefix (09 §2.1)
  features: [...],               // feature tree with `owns` (04 §3.3)
  entities: [...],               // base EntityDefinitions (code-defined)
  permissions: [...],            // permission keys
  menus: [...],                  // default menu entries
  workflows: [...],              // default workflow definitions
  printTemplates: [...],         // default templates
  reports: [...],                // standard reports
  settings: [...],               // module settings schema
  migrations: './db/migrations', // Drizzle migrations; run only if the module is enabled
  routes: (router, ctx) => {},   // Express routes for module-specific actions
  services: {...},               // public services for other modules
  eventHandlers: {...},          // domain event subscribers
  jobs: {...},                   // BullMQ job processors
};
```

At boot, `erp-api` loads **only modules that are both installed and licensed** (`license.hasModule(key)`), validates dependencies, runs migrations, registers routes/handlers.

Source code is ESM TypeScript; release builds are bundled to CommonJS (required by bytenode, see 05 §2.1).

**Built (P4-01)**: a module's coded parts are installed by `apps/erp-api/src/modules/runtime.ts` (`installModuleRuntimes`) for licensed modules only: entity hooks and workflow service hooks into the engine's registries, action routes under `/api/v1` (given a `RouteKit`: permission checks, validation, the request transaction), and the module's public service for other modules. Accounting is the first (`@nexus/module-accounting`). Modules keep raw SQL migrations in `modules/<x>/migrations` (RLS and triggers by hand) and Drizzle table definitions for typed queries.

## 3. Layers inside erp-api

```
HTTP (Express router)  →  middleware: requestId, auth, tenant/company context,
                           license guard, rate limit, zod validation
        ↓
Controller (thin)      →  maps HTTP ↔ service call
        ↓
Service (business)     →  rules, workflow transitions, posting, events
        ↓
Repository (data)      →  tenant/company scoping, RBAC row filters,
                           custom fields (cf), optimistic lock, audit
        ↓
PostgreSQL (Drizzle + raw SQL)
```

Cross-cutting:
- **Context object** (`ctx`) passed through every call: `{ tenantId, companyId, branchIds, user, access(), can(), locale, tz, requestId, log, tx }`. Built per request in `apps/erp-api/src/context.ts`: `requestId`, `locale` (`Accept-Language`), `tz` (Asia/Dhaka), `companyId` (`X-Company-Id`, UUID-checked) and `log` (child logger bound to `requestId`) are filled by the pipeline; `tenantId`, `user`, `branchIds` by auth (P1-02); `access()` (the user's effective permissions in `companyId`, loaded on first use, cached) and `can(key, {amount, record, documentDate})` by the permission middleware (P1-04); the transaction by `inTransaction(req, db, { permission, entity }, fn)` (`apps/erp-api/src/repo-context.ts`, P1-05), which hands the repository (`defineRepository` in `@nexus/db`, 06 §1.2) its `RepoContext`: tenant, company, user, the RBAC row scope and the field-write check.
- **Authorization** (09 §2.8): `@nexus/core-auth` evaluates (pure: `compileEffective`, `can`, `scopeFilter`, `fieldAccess`, `applyFieldAccess`, `canTransition`); `apps/erp-api/src/rbac` loads grants from the database, caches the compiled result (Valkey + in-process LRU, pub/sub invalidation) and offers `requirePermission(key)`; `@nexus/db` `scopeToSql` turns a scope into the repository's WHERE predicate. Grant **conditions** are JSONLogic evaluated by an injected `ConditionEvaluator` — until the evaluator exists (P2-02) a conditional grant never passes (fail closed).
- **Pipeline order** (`createApp`): request id → access log → `/healthz` `/readyz` → ctx → JSON body (1 MB) → `/api/v1` [authenticate → permissions → rate limit → CSRF] → routes (modules register via `registerRoutes`) → JSON 404 → error handler (maps everything to the 07 §2 format; unknown errors → `INTERNAL`, details only in the log).
- **Domain events** via outbox table → BullMQ → handlers (e.g. `real_estate.collection.received` → accounting posts journal). Built in P1-07 (`@nexus/core-events`, `apps/erp-worker`):
  - a service calls `publish(repoCtx, event, payload, { aggregate, aggregateId })` inside its `inTransaction`: the row goes to `outbox_events` **in the same transaction**, so an event exists only if the business change committed (a rollback removes it);
  - the worker's relay claims committed rows (`FOR UPDATE SKIP LOCKED`, every second) and enqueues **one BullMQ job per subscribed handler** (`<eventId>--<handlerKey>` — a second hand-off is dropped), then marks the row published; a failed hand-off retries with backoff (1 s → 5 min);
  - each handler is retried on its own (8 tries, exponential from 2 s); a job that still fails stays in the failed list for 14 days and is logged. Delivery is **at least once**: handlers must be idempotent on `envelope.id`;
  - **scheduled jobs** (`defineScheduledJob`) run from the worker's `system` queue on their schedule. Each is **Auto or Manual** in platform settings (`tenants.settings.jobs.<key>.mode`; a scheduled run of a Manual job is skipped and recorded); "Run now" (`POST /admin/jobs/:key/run`) always runs. Every run is in `job_runs`.
- **Generic entity API** (`/api/v1/e/:entity`) handles CRUD for every metadata-defined entity; modules add **action endpoints** for business operations (`POST /api/v1/real-estate/bookings/:id/confirm`).

## 4. Metadata-driven runtime
See `03-CUSTOMIZATION-ENGINE.md`. Summary:
- **Base metadata** comes from module manifests (code).
- **Overlay metadata** comes from the client's config package (Studio).
- At boot / package install, they are **merged** into the **effective metadata**, cached in Redis and memory, versioned.
- **Member portal**: group-housing members (users of kind `member`, 09 §1.1) use a separate area of erp-web (`/portal`, own layout, no office shell, data scope `self`) — one app and one API, but members can only reach portal routes and their own records (group-housing §13).
- **Books**: a client's company books and each group project's **joint account** are separate accounting books (company rows of kind `company` / `fund`, accounting.md §1.1) — members' money never shares a ledger with the company's.
- erp-web fetches effective metadata (`GET /api/v1/meta/...`) and renders forms, lists, menus dynamically via `packages/ui` renderer. Specialized screens (e.g. unit availability grid, installment schedule) are coded React components that still read field metadata for labels/visibility/custom fields.

## 5. Tenancy & companies
- **Tenant** = one customer organization. **V1: exactly 1 tenant per instance**, on VPS and SaaS alike (SaaS = one stack per client, 10 §1). Licenses and config packages are per instance. A shared multi-tenant cluster is post-V1 and would need per-tenant license, package and feature state.
- Every business table has `tenant_id`. PostgreSQL **Row Level Security** enforces `tenant_id = current_setting('app.tenant_id')`. The repository sets this per transaction (`SET LOCAL app.tenant_id = ...`). Defense in depth, even in single-tenant installs.
- **Company** = legal entity inside a tenant (a group can have several). Company-scoped tables have `company_id`. Users are granted access to a set of companies and branches.
- **Branch** = office/site inside a company; used for numbering, permissions, reporting.
- **Consolidation**: reports can span multiple companies the user can access; inter-company eliminations later.

## 6. Data flow examples

### 6.1 Installment collection
1. Collection officer opens a sale → "Receive payment" → form (metadata-rendered) → `POST /real-estate/collections`.
2. Service validates against schedule, allocates to dues (oldest first, or per config), calculates late fee.
3. Transaction: insert collection + allocations, update schedule lines, outbox event `collection.received`.
4. Worker: accounting handler creates journal (Dr Cash/Bank, Cr Customer receivable / Advance), print job renders money receipt PDF, SMS job notifies customer.

### 6.2 Studio change → client
1. Consultant adds custom field `nid_verified` to `customer` in Studio (control-web).
2. Studio validates against base metadata of the client's runtime version.
3. Consultant clicks **Publish** → package builder creates `config-package v12` (JSON bundle), signs it (Ed25519), stores it.
4. Client agent polls (or admin clicks "Check updates") → downloads package → verifies signature → runtime applies: generates DDL if needed (only for custom entities / indexed fields), reloads metadata cache.
5. Users see the new field after refresh. Package history allows rollback.

## 7. Technology choices & reasons
| Choice | Reason |
|---|---|
| Drizzle | Type-safe, SQL-close, good with JSONB and dynamic SQL; migrations as SQL files |
| JSONB `cf` column for custom fields | No DDL per custom field; GIN index; generated columns for frequently-filtered fields |
| Real tables for custom entities | Proper FKs, reporting performance, simpler SQL |
| BullMQ | Reliable jobs, retries, schedules (reminders, reports) |
| Outbox pattern | No lost events between DB commit and queue |
| Handlebars + Playwright/Chromium for PDF | HTML/CSS templates editable in Studio; Bangla font support. Runs only in the `erp-worker` image (Chromium cannot run in distroless) |
| Next.js App Router | SSR for fast first load; React Server Components prefetch metadata via the server-side `serverHttp` client (forwards the session cookie) + `HydrationBoundary` |
| Ed25519 | Small, fast, secure signatures for licenses/packages |

## 8. Versioning & compatibility
- **Runtime version** (semver) — the code. Released by vendor, same for everyone.
- **Metadata schema version** — the format of config packages. Studio targets the client's runtime version; package declares `requiresRuntime: ">=1.4.0 <2.0.0"`.
- **Config package version** — per client, monotonic integer.
- Upgrades: runtime first, then packages re-validated. Breaking metadata changes require an automatic migration script in the runtime.

## 9. Observability
- Pino JSON logs with `requestId`, `tenantId`, `userId`.
- `/healthz` (liveness), `/readyz` (DB/Redis/license).
- Agent sends heartbeat with: version, package version, active users count, DB size, error counts, disk usage (no business data).
- SaaS: Prometheus + Grafana + Loki; VPS: local logs with rotation + heartbeat summary.
