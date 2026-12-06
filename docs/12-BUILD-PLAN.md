# 12 — Build Plan (AI-agent-sized tasks)

How to use: give an agent **one task ID at a time**. Every task that touches UI must also meet `14-UI-UX-GUIDELINES.md §12–13`. Each task lists docs to read and acceptance criteria (AC). A task is done only when AC pass and `pnpm lint typecheck test` is green. Rough sizes: S (< ½ day), M (1–2 days), L (3–5 days) of agent+review time.

Order matters: the platform (P1–P3) must be solid before business modules. Resist building screens first.

---

## Phase 0 — Foundations
| ID | Task | Size | Read | Acceptance criteria |
|---|---|---|---|---|
| P0-01 | Monorepo scaffold: pnpm, Turborepo, TS configs, ESLint/Prettier, Vitest, folders per AGENTS.md §4; versions pinned per 11 §7 (`.nvmrc`, `engines`, `packageManager`) | S | AGENTS, 11 §7 | `pnpm build/lint/test` run across empty packages; CI workflow runs on PR |
| P0-02 | Local dev compose: Postgres 16, Valkey 8.1, Mailpit, RustFS (S3; MinIO is discontinued); `.env.example` | S | 10 §1.1 | `docker compose up` healthy; README dev section |
| P0-03 | `packages/contracts`: money (decimal.js), dates, AppError, pagination, Filter schema | S | 07 §1–3, 11 | Unit tests for money rounding, Filter parse/validation |
| P0-04 | `packages/db`: Drizzle setup, standard columns helper, uuidv7, migration runner, RLS helper `withTenant(ctx, fn)` | M | 06 §1–2 | Migration creates core tables; test proves RLS blocks cross-tenant read |
| P0-05 | erp-api skeleton: Express, pino, requestId, error handler, zod validation middleware, `/healthz` `/readyz`, ctx builder | M | 02 §3, 07 | API tests for error format & health |
| P0-06 | erp-web skeleton: Next.js 16, Tailwind 4, shadcn/ui, i18n (en/bn) loader, `providers.tsx` (QueryClientProvider, theme, toaster) | M | 11 §3.1–3.2 | Renders in EN/BN toggle; Playwright smoke test |
| P0-07 | `packages/icons`: SVGO + SVGR pipeline, `Icon` base/`IconProps`, `iconRegistry` + `DynamicIcon`, initial domain + UI icon set (11 §3.5) | M | 11 §3.5 | `pnpm icons:build` generates typed components; tree-shaking verified; Storybook icon gallery |
| P0-08 | `packages/ui` foundation: tokens per 14 §2 (CSS vars, light/dark, density, status colors, Inter + Bangla font), `cn`, primitives (shadcn), composites (PageHeader, EmptyState, ErrorState, ConfirmDialog, StatusBadge, MoneyText, DateText, StatCard), layout (AppShell, Sidebar, Topbar, Breadcrumbs); Storybook | L | 11 §3.6 | Every component has story + test; no API calls inside package; BN text renders without overflow |
| P0-09 | `packages/api-client`: `http` wrapper (CSRF, company/locale headers, Zod parsing, AppError), QueryClient defaults & global error toasts, key factory pattern, example hooks | M | 11 §3.3, 07 §1–2 | Unit tests with MSW: headers set, errors mapped, invalidation works |
| P0-10 | `packages/stores`: Zustand helper, `ui`, `session`, `preferences`, `grid` stores; SSR-safe provider; company switch clears query cache | S | 11 §3.4 | Tests for store actions; switching company clears cache; no server data in stores (lint rule/review) |
| P0-11 | App shell wiring: sidebar menu from a static fixture that conforms to the Menu schema (replaced by `/meta/bootstrap` in P2-11) with `DynamicIcon`, company switcher using session store, language switch | S | 11 §3 | E2E: switch company & language |
| P0-12 | UX shell features: command palette (Ctrl+K), favorites & recent items, notifications bell, shortcuts sheet, toasts with undo, offline banner, permission-denied & 404 pages, client branding (logo/color with contrast check) | M | 14 §3, §6 | E2E keyboard-only navigation; axe clean |
| P0-13 | Wireframes for complex screens (availability grid, booking wizard, sale 360°, receive payment, voucher entry, payroll run, Studio designers) reviewed before their build tasks | M | 14 §5, §14 | Wireframes stored in `/docs/wireframes` and approved |

## Phase 1 — Core platform
| ID | Task | Size | Read | AC |
|---|---|---|---|---|
| P1-01 | Tenants, companies, branches, users tables + seed super admin | S | 06 §2 | Seed creates tenant/company/admin |
| P1-02 | Auth: login/logout/me, argon2id, sessions, lockout, CSRF | M | 09 §1, 07 §4.1 | API tests incl. lockout, session expiry |
| P1-03 | MFA (TOTP) + password reset via email OTP | M | 09 §1 | Tests; Mailpit receives OTP |
| P1-04 | RBAC engine: permission catalog from enabled features (until P2-03/P3-05 exist, a dev license provider enables all features), roles, role permissions (scope, conditions, amount limit, time window), field access, user roles per company, data assignments, overrides (deny wins), delegation; `can()/scopeFilter()/fieldAccess()/canTransition()`; Redis cache + pub/sub invalidation | L | 09 §2 | Unit tests for every scope, deny-override, limits, per-company roles; field stripping in API/export/report; cache invalidates on change |
| P1-04b | Access Control admin (HTTP routes over `RbacAdminService` + `UserAdminService`, guarded by `core.user.*`/`core.role.*`/`core.rbac.*`; wireframe `core-access-control.md`): Users screen (list with scope + field masking, create with temporary password, edit, activate/deactivate, unlock, revoke sessions, companies), roles list, permission matrix editor, field access grid, resources tab, user role assignment per company, overrides, effective-permission viewer (with reasons), SoD rules (warn/block), change history | L | 09 §2.6–2.7 | E2E: admin creates role, assigns user, user sees only allowed menus/records/fields (Users list); last Super Admin cannot be removed; SoD block works |
| P1-04c | Access Control, second part: view-as (read-only simulation, audited, only for users the admin covers), role compare, role import/export (JSON/XLSX), delegation and data-assignment screens (targets from module providers), branch access per company, time-window and condition editors (conditions fail closed until P2-02), high-risk second-admin approval with `rbac_change_log` | M | 09 §2.6–2.7 | E2E: view-as shows exactly the target's menus/records and is audited; import of an exported role reproduces it; a high-risk grant waits for a second admin |
| P1-05 | Repository base: tenant/company scoping, soft delete, optimistic lock, `cf` handling, audit write | L | 06, AGENTS §3 | Tests: version conflict 409, audit row with diff, soft delete hides rows |
| P1-06 | Audit log partitioning + viewer API (partitions kept ahead by erp-api at startup/daily until the worker's scheduled job, P1-07; viewer screen and export later) | M | 09 §6 | Monthly partitions auto-created; app role cannot UPDATE |
| P1-07 | Outbox + BullMQ worker app + event bus API (+ scheduled jobs with Auto/Manual per job in platform settings and "Run now", decided 2026-12-04; the audit-partition job moved here from erp-api) | M | 02 §3 | Event published after commit only; retry test |
| P1-08 | Files: upload/download, local + S3 storage driver, signed URLs, attachments (decided 2026-12-04: local driver now behind the `StorageDriver` interface — the S3/cloud option is chosen with each client at go-live and plugs in there; optional ClamAV antivirus) | M | 06 §2 | Upload limits; permission check on download |
| P1-09 | Number series engine with period reset and FOR UPDATE counters (decided 2026-12-04: the `{FY}` style is a per-company setting, default `2026-27`; series editable by permission now, the feature flag on top with P3-05; plus the admin screen) | M | 03 §10 | Concurrency test: 50 parallel → no duplicates, no gaps on commit |
| P1-10 | Notifications (in-app) + message log + SMS/email provider adapters (SMTP, generic HTTP SMS) (decided 2026-12-04: the client configures their own providers in platform settings — SMTP with presets, one fully configurable HTTP SMS adapter with presets for 7 gateways, failover; the client may edit message wording; secrets sealed under a key derived from `AUTH_SECRET_KEY`) | M | 08/core-admin | Templates with variables; logs status |

## Phase 2 — Metadata engine (most important)
| ID | Task | Size | Read | AC |
|---|---|---|---|---|
| P2-01 | `core-metadata` Zod schemas for all metadata types (decided 2026-12-04: rules inside one definition now, rules across definitions at merge in P2-04; NumberSeries and NotificationTemplate reuse the P1-09/P1-10 schemas) | M | 03 §2–12 | Schemas exported; sample definitions validate |
| P2-02 | Own JSONLogic-syntax evaluator with custom ops and decimal arithmetic; isomorphic (server+browser) (built: every number is Decimal; `lookup` reads prefetched data through a sync resolver; division by zero and non-numbers are errors, not Infinity/NaN) | M | 03 §4.1 | Parity tests; money formulas exact (no floats); no eval; depth/size limits |
| P2-03 | Module + feature manifest loader (`features[].owns`, dependsOn/conflicts), dependency resolution, filter by license features/disabledItems, per-feature data mode (active/readonly/hidden), per-module migrations (built 2026-12-04: `resolveModules` in core-metadata, read-only keeps menus/views/reports so data stays reachable, `disabledItems` as `<owns kind>:<key>`, migrations via `erp-api db:migrate`; hr_payroll got its manifest and first tables as the test case) | M | 02 §2, 04 §3.3 | Deselected HRM: no tables, routes, menus, permissions, reports; disabling feature with data → readonly, data intact |
| P2-04 | Overlay merge algorithm + validation + hashing + cache (built 2026-12-04: `mergeMetadata` pure/isomorphic, unlicensed ops skipped as warnings, cross-reference + expression-variable checks, SHA-256 of canonical JSON, `MetadataStore` with Valkey, `applyPackage`/`meta:apply` with owner connection, catalog follows the effective metadata) | L | 03 §13 | Snapshot tests; invalid overlays produce readable errors |
| P2-05 | Custom fields on base entities (`cf`), indexed/unique expression indexes (built: IMMUTABLE cast helpers, one expression shared by index and query compiler) | M | 03 §5 | Filter/sort on indexed cf field uses index (EXPLAIN test) |
| P2-06 | DDL generator for custom entities/children (additive, archive, log, advisory lock) (built: pure planner + executor in `@nexus/db`, runs inside the package install transaction) | L | 03 §5.1 | Create/alter/archive tests; SQL injection tests on identifiers |
| P2-07 | Generic entity CRUD API `/e/:entity` incl. lookup, children, hooks, field permissions, filter compiler (built: `dynamicRepository` for runtime tables, server-side rules/formulas/defaults/rollups, comments, attachments fallback, `core.record.changed` events) | L | 07 §3, §4.3 | Works for base + custom entity; permission and validation tests |
| P2-08 | Meta API (`/meta/*`) with ETag; user saved views (built 2026-12-04: plus generated default forms/views, form selection by permission/`when`, and the client settings screen API for module settings and feature flags with client → package → default resolution) | M | 07 §4.2 | 304 on unchanged; per-user views |
| P2-09 | `packages/ui` form renderer: tabs/sections/columns, all field widgets, conditional rules, child tables, registered component slot (built 2026-12-04: rules and value checks moved to core-metadata so browser and API run the same code) | L | 03 §6 | Storybook/E2E: renders sample entity; conditional required works both sides |
| P2-10 | Data grid / list view renderer: columns, filters, quick filters, sort, pagination, saved views, bulk actions, export (built: own windowed rendering above 200 rows, no new dependency) | L | 03 §7 | E2E on 10k rows smooth |
| P2-11 | Generic pages in erp-web (list/form/view/history/attachments/comments) + menu from metadata (built 2026-12-04: `/e/<module>/<entity>` list, `/new`, `/<id>` with Details/History/Attachments/Comments; `/admin/settings` for module settings and optional features; menu groups moved into module manifests) | M | 11 §3 | New custom entity appears in UI with no code |
| P2-12 | Workflow engine: states, transitions, approvals, SLA escalation job, approval inbox API/UI, service hooks registry (built 2026-12-04: steps fixed at submission, requester can't self-approve, approval limits on the record amount; numeric strings now compare as numbers in expressions) | L | 03 §8 | Multi-step approval by amount; reject path; history |
| P2-13 | Automation engine: record/schedule/event triggers, actions, loop guard, run log (built 2026-12-04: new shared package `@nexus/engine` so the worker has the effective metadata, entity models and message queueing; idempotent runs; schedules in Asia/Dhaka) | M | 03 §9 | Due-reminder automation sends SMS (mock) |
| P2-14 | Print engine: Handlebars helpers (money, amountInWords EN/BN, bnDigits, qr), Playwright PDF in worker, caching (built 2026-12-04: added `handlebars` 4.7.8 (MIT); own amount-in-words and Code 128; fonts embedded; cache per template/record version/language/user) | M | 03 §11 | Money receipt sample PDF with Bangla font renders correctly |
| P2-15 | Report engine: definition → safe SQL compiler, params, grouping, exports XLSX/CSV/PDF, scheduled reports (built 2026-12-05: row scope = base entity read grant; scheduled reports run with company scope and e-mail attachments; own SVG charts) | L | 03 §12 | SQL injection tests; row scope applied |
| P2-16 | Dashboards: widget types + per-role dashboards (built: per role = `dashboard.<key>` + each widget's `report.<key>`; KPI totals and comparison exact; home page shows the first dashboard) | M | 08/reports | KPI + chart widgets render from report defs |
| P2-17 | Import wizard (XLSX/CSV) for any entity, async with error file (built: upload → column matching with suggestions → worker job with progress → error workbook of the rejected rows; same rules as the API; `<pk>.import` + create; 07 §4.3) | M | 08/core-admin | 10k-row import with validation errors file |

## Phase 3 — Control Plane, Licensing, Packages
| ID | Task | Size | Read | AC |
|---|---|---|---|---|
| P3-01 | control-api + control-web scaffold, vendor auth with mandatory MFA (built: own `nexus_control` schema/migrations as `nexus_api`, append-only audit; password → `mfa` or `enroll` stage, never a full session; vendor roles = key bundles in `@nexus/control-contracts`; optional IP allowlist; shared `@nexus/server-kit`; console sign-in/enrol/code/password/security, EN+BN) | M | 04 §1, §7 | Login + MFA works |
| P3-02 | Clients, instances, module/feature catalog (tree from manifests), subscriptions CRUD (built: catalog prices/on-sale per key over manifest defaults; selections validated by the runtime's resolver; audit with before/after; 04 §3.3 Built) | M | 04 §2 | Screens + API tests |
| P3-02b | Feature selection UI: checkbox tree (module → feature → sub-feature → item), edition presets, dependency auto-select/block, "what will be removed" panel, price total; saved to subscription → license + package (built: pure rules in `@nexus/core-metadata` selection.ts shared by API and console; license lists exactly the selection and the runtime resolver reflects it — delivery to a live instance with P3-05/P3-12/13) | M | 04 §3.3 | Deselecting a dependency prompts; resulting license lists exact features; runtime reflects it after publish |
| P3-03 | Signing service abstraction (KMS-ready; local file key for dev) with `kid` (built: per-purpose Ed25519 keys, `SigningKeyProvider` seam, file provider, rotation CLI; JWS in `@nexus/licensing`; KMS provider deferred until hosting is chosen) | S | 05 §3, 04 §7 | Sign/verify tests; key rotation test |
| P3-04 | License issue/revoke/renew; activation endpoint; heartbeat endpoint with signed responses; duplicate detection (built: activation key shown once, binding re-signed into the license, agent-signed heartbeats with nonce/skew checks, signed answers with serverTime, alerts + console; 05 §4.1) | L | 05 §3–4 | Activation binds fingerprint; duplicate fingerprint alert |
| P3-05 | `packages/licensing` in runtime: verify, fingerprint, guards (boot/middleware/repo/worker), read-only mode, trusted time (built: signed state files only, pure evaluation, DB-backed max-seen clock, license-selected modules, user limit, /auth/me state + banner; dev mode without a license outside production; 05 §4.2) | L | 05 §3, §10 | Tests: expired → readonly after grace; module not licensed → 402; clock rollback handled |
| P3-06 | Runtime agent: heartbeat loop, license refresh, package polling (built: activate/heartbeat/run, verified answers only, atomic state writes, renewal install; offline → grace → read-only tested end to end) | M | 05 §4, 10 §5 | Offline simulation → grace → readonly |
| P3-07 | Studio: draft storage + validation endpoint using core-metadata against release base snapshot (built: whole-overlay draft with optimistic lock; base = this release's manifests + the instance's license/subscription selection; per-release snapshots with P3-14) | M | 04 §3.2 | Invalid draft blocked with errors |
| P3-08 | Studio UI: modules/features, field editor, entity wizard (built: base field overrides, custom fields of 11 types, custom entity wizard; a published field reaches the runtime — tested end to end) | L | 04 §3.1 (1–3) | Add custom field end-to-end to runtime |
| P3-09 | Studio UI: form designer (drag & drop, condition builder, preview) (built: three panes, mouse drag and the keyboard pick-up/arrows/drop pattern across sections and tabs, ⋯ Move to/Duplicate/Rules/Remove, undo/redo, Ctrl+S; visual All/Any rule builder stored as JSONLogic (`@nexus/core-metadata` rule-builder), JSON only with `studio.advanced.view`; preview = the runtime `MetadataForm` + `formRendererLabels` on a sample record, desktop/tablet/phone, create/edit/view, EN/BN; Studio checks: required fields on create forms, registered components, missing BN; parity snapshot test) | L | 04 §3.1 (4) | Designer output validates and renders identically in runtime; Starts only after wireframe `docs/wireframes/studio-form-designer.md` is Approved |
| P3-10 | Studio UI: view, workflow designer (React Flow), automation builder (built: view designer with reorderable columns, totals, quick filters, sort, kanban/calendar/tree fields and a sample preview; workflow designer = React Flow diagram (auto layout, connect to add a transition) + accessible table view, transition properties with approval steps, SLA/escalation, effects, registered hooks (base hooks locked), Simulate with the runtime evaluator; automation builder: record/schedule (cron presets)/event triggers, rule, actions incl. webhook by secret reference) | L | 04 §3.1 (5–7) | Starts only after wireframe `docs/wireframes/studio-workflow-designer.md` is Approved |
| P3-11 | Studio UI: number series, print template editor (Monaco + live preview), report builder, dashboards, menus, roles, translations, settings (built: number series format builder with the runtime's `renderNumber`; print editor on CodeMirror 6 (decision below) with variable explorer, linting (`@nexus/core-print` lintTemplate: parse errors by line, helpers, variables, scripts, English outside `{{t}}`), debounced HTML preview from the runtime pipeline in a sandboxed frame, diff vs base; report builder with the relationship tree, columns/aggregates/formats, parameter filters, chart, sample-data preview (`@nexus/core-report` previewReport, parity-tested against the runtime SQL) and read-only SQL for `studio.advanced.view`; dashboards grid, menu tree, role templates, translations grid with missing-BN finder, settings values) | L | 04 §3.1 (8–15) | Starts only after wireframe `docs/wireframes/studio-report-builder.md` + `docs/wireframes/studio-print-template-editor.md` is Approved |
| P3-12 | Package build/sign/publish/diff/rollback + starter templates + copy between instances (built: package key, operation diff, rollback = republish, agent package endpoints) | M | 04 §3.4, §4 | Publish → runtime applies → UI shows change; rollback works |
| P3-13 | Runtime package apply: verify signature/instanceId/version, DDL, metadata activation, status report (built: `verifyPackage` + agent install via `applyPackage` (moved to @nexus/engine) + status report; tampered package rejected end to end) | M | 04 §4 | Tampered package rejected |
| P3-14 | Release registry records + monitoring dashboard + alert rules (built: `releases` with module-manifest snapshots — Studio validates against the instance's runtime version; publish signs a release manifest with the release key; yank; monitoring rules every 10 min + on demand: heartbeat 48 h / 7 d, version drift > 2 minor, disk < 10 %, backup failed, over the user limit — one open alert per rule, auto-resolved; console Monitoring and Releases) | M | 04 §5–6 | Missing heartbeat alert fires |

**Decisions (P3-09..P3-11, P3-14, 2026-12-05):**
- Print template editor uses **CodeMirror 6** (MIT) instead of Monaco: Monaco needs web workers and a CDN/loader that the Next 16 build and self-hosted console don't need; CodeMirror is a fraction of the size, has the same keys (Ctrl+F, Ctrl+/, Ctrl+M toggles "Tab moves focus"). Wireframe updated.
- Print preview is the runtime's **HTML** (same Handlebars pipeline, fonts, CSP) in a sandboxed frame sized to the paper; the PDF itself is printed by the client's worker (Chromium) — the control plane doesn't run Chromium (cost).
- Workflow diagram positions are layout only (auto layout, not saved): the definition has no positions.
- Deferred (need runtime engine support first): report **calculated columns** and **conditional sums** (wireframe Q2), "records in a removed state" mapping on publish, the form preview's phone column collapse (the renderer uses viewport breakpoints).
- Studio-only checks live in `@nexus/core-metadata` `studioChecks` (run after the merge in the control plane and in the console), so the runtime never refuses at load what Studio would flag.
- New vendor key `studio.advanced.view` (Owner/Admin): JSON of rules and compiled report SQL. Saving the draft needs any `studio.*.edit` key.

## Phase 4 — Accounting
| ID | Task | Size | AC |
|---|---|---|---|
| P4-01 | COA (tree), templates seed, fiscal years/periods with lock (built: module tables + RLS (migration accounting 0000), shared masters `parties` / `cost_centers` (core_admin 0000); "Real Estate BD" template (≈100 accounts, EN/BN, control/cash-bank/cost-centre flags); `POST /accounting/setup` seeds accounts, the fiscal year containing today (company start month, BD July–June), mappings and number series — idempotent; fiscal years with 12 periods, lock/unlock (`acc.period.lock`); console Fiscal years screen. "General Trading" and "Project Joint Account" templates come with the modules that need them) | M | Real Estate BD COA seeded |
| P4-02 | Vouchers + lines + posting service (`AccountingPublic.post/reverse`), balance & period checks, immutability trigger (built: `AccountingService` = the only ledger writer: `post` / `postExisting` / `reverse` / `mapping` / `partyBalance`; checks lines, ledger (not group) accounts, party on control accounts, cost centre where required, contra cash/bank only, period open, balance (exact decimals); number on post; base-currency amounts balanced after rounding; DB triggers: ledger insert-only, balance checked at commit, locked period refused, posted vouchers immutable; reversal = linked voucher with swapped lines; audit rows) | L | Unbalanced rejected; posted immutable; reversal works |
| P4-03 | Voucher entry UI (coded `acc.VoucherLines` component in metadata form), approval workflow default (built: voucher = metadata entity + child lines + `voucher` workflow (submit → approval above `accounting.voucher_auto_approve_limit` by `acc.voucher.approve` → post (needs `acc.voucher.post` within its limit) → reverse with a reason); `acc.VoucherLines` grid: code/name (EN/BN) search, groups not pickable, `=`/F9 balance, Enter adds a line, Ctrl+D/Ctrl+Delete/Alt+↑↓, Ctrl+S/Ctrl+Enter, paste from spreadsheets, line detail strip (narration, cheque), read-only cards on phones; e2e keyboard flow) | M | Keyboard-friendly entry; E2E; Starts only after wireframe `docs/wireframes/acc-voucher-entry.md` is Approved |
| P4-04 | Banks, cheque books, cheque register, PDC (built: `acc_bank_accounts`, `acc_cheque_books`, `acc_cheques` (migration 0001); bank accounts and cheque books through the generic entity API with hooks (bank ledger account, non-overlapping leaf ranges, `next_no` owned by the register); received cheques in hand → clear / bounce (+ bank charges) / cancel, issued cheques from the next leaf, spoiled leaves, cheques on voucher bank lines join the register, voucher reversal keeps the register in step; PDC = pending and dated after today, can't clear early; mapping `acc.cheques_in_hand`; Cheque register screen) | M | Cheque lifecycle tests |
| P4-05 | Bank reconciliation (manual + CSV import) (built: `acc_bank_statements`, `acc_bank_statement_lines`, `acc_bank_reconciliations`; CSV with any column order, dd/mm/yyyy or ISO dates, lakh separators, signed or split amounts, preview + duplicate skip; suggestions by cheque number then amount/date; manual match, mark cleared, post a bank-only line, unmatch; summary book vs bank; Bank reconciliation screen) | M | |
| P4-06 | Account mappings setting per company per module key (built: posting keys declared in manifests (`accountMappings`: accounting, real_estate, hr_payroll), defaults from the template, `mapping()` → 422 `account_mapping_missing` naming the key and screen; group accounts and undeclared keys refused; console Account mappings screen) | S | Missing mapping → clear 422 |
| P4-07 | Reports: GL, party ledger, day/cash/bank book, trial balance, P&L, balance sheet, cash flow, aging, cost center reports (built: `ReportService` + pure `report-rules.ts`; `GET /accounting/reports/:key` for 12 reports and `/csv` (audited); `acc_accounts.cash_flow` class for the indirect cash flow; FIFO aging; closing journals excluded from P&L-type reports; builder views `rpt_acc_ledger`, `rpt_acc_cheques`; Financial reports screen with print and CSV; demo books `seedAccountingDemo` — TB 10,756,150.00 both sides, BS and cash flow difference 0.00) | L | Totals reconcile on demo data |
| P4-08 | Budgets + budget check; fixed assets + depreciation job; year-end close (built: migration 0002 `acc_budgets`/`acc_budget_lines`/`acc_assets`/`acc_depreciation_runs`/`acc_depreciation_lines`; budget workflow (one approved per year, row lock), check modes none/warn/block (voucher grid warning; submit/post 422 `budget_exceeded`); assets straight line or reducing balance, monthly run once per month (unique), daily job `accounting.depreciation` in erp-worker, disposal gain/loss (4207, `acc.asset_disposal`); year-end close/reopen (closing JV per account × cost centre, all periods locked, next year opened); features `accounting.budgets`, `accounting.fixed_assets`; Fixed assets screen; Fiscal years close/reopen) | L | |

## Phase 5 — Real Estate (+ CRM)
| ID | Task | Size | AC |
|---|---|---|---|
| P5-01 | Projects, buildings, floors, units base metadata + tables; unit status service (built: module migration 0000 with RLS, status guard trigger + insert-only history; `RealEstateService.changeStatus` with row lock and transition table; project cost centre via core-admin `ensureCostCenter`; floors synced from the building; generate units; entity `scopeFields` → project row scope; projects as data-assignment targets) | M | Status changes only via service |
| P5-02 | Land parcels, landowner agreements, landowner unit allocation (built: features `real_estate.land_acquisition` / `real_estate.landowner`; agreement children parties + allocations; signed → units `not_for_sale`/landowner, terminated → back on offer) | M | Landowner units excluded from sale |
| P5-03 | Price lists & premium rules; price calculator (built: effective-dated lists, rate specificity, premiums per sft / percent / fixed, exact `computePrice`, apply list, price breakdown endpoint) | M | Unit price tests |
| P5-04 | Availability grid screen (built: `/real-estate/availability` per the approved wireframe; grid model unit-tested; e2e incl. 500-unit render mark, keyboard hold, race message, EN/BN, phone list) | M | 500 units render < 1s; status colors; click → actions; Starts only after wireframe `docs/wireframes/re-availability-grid.md` is Approved |
| P5-05 | CRM leads, activities, site visits, kanban, lead capture API (built: module migration 0000 `crm_*` with RLS, unique normalised phone per company; lead / activity / site visit / source / lost reason / capture key entities; pipeline kanban view (generic `kanban` view type in erp-web, `KanbanBoard` in ui); convert to customer; lead won on booking confirmed (erp-worker); public `POST /public/crm/leads` with hashed API keys and rate limits) | M | Dedupe by phone |
| P5-06 | Holds with expiry job; concurrency-safe (built: row lock + partial unique index, job `real_estate.hold_expiry` every 5 min with SKIP LOCKED, hold length settings) | S | Race test passes |
**Decisions (P5-01..P5-04, P5-06, 2026-12-06):** unit statuses are guarded in the database (transaction-local `re.unit_status` flag set only by the service), not only in the API; holds take a party **or** a typed customer name/phone until CRM leads exist (P5-05); the grid's Book action waits for P5-07 and export uses the browser's print plus the generic unit list (no new PDF/XLSX dependency); plots use the same grid (levels as blocks) until the SVG layout map; the generic child-table save now removes dropped rows before inserting new ones (unique child keys such as one allocation per unit).

| P5-07 | Bookings with discount approval; applicants/nominees (built: migration 0001 `re_bookings`, applicants, nominees, applicant profiles, draft holds, one live booking per unit; BookingService draft/update/ready/confirm/cancel; workflow `booking` with `pendingState`; six-step wizard with autosave, keyboard steps, duplicate applicant check; booking page) | M | Starts only after wireframe `docs/wireframes/re-booking-wizard.md` is Approved |
| P5-08 | Payment plan templates + schedule generator + reschedule with history (built: `re_payment_plans` + items, `re_project_milestones`, `re_schedules`, insert-only `re_schedule_revisions`; exact `generateSchedule`, `checkSchedule`, `dueStatus`; reschedule and milestone reach endpoints) | L | Sum exactness tests; milestone dues |
**Decisions (P5-05, P5-07, P5-08, 2026-12-06):** a workflow transition may name a `pendingState` shown while its approval waits (booking `pending_approval`); rejection returns the record to the state it left. A booking draft holds its unit (`re_holds.kind = draft`) and the hold expiry skips bookings waiting for approval. The `re.booking` number series is created by the admin (not auto-created). Applicants are core-admin parties created through core-admin's public interface (`createParty`, `findParties`); duplicates by last 10 phone digits or NID, "create anyway" needs a reason. The schedule rounding remainder goes to the plan's first/last percent line so dues always add up exactly. CRM leads are deduped on the normalised phone in the database; lead won is event-driven (erp-worker). Public lead capture uses in-house hashed API keys and the existing rate-limit counters (no third-party service). Deferred: lead assignment rules (automations), salesperson as a user field, booking money receipt and print (P5-10, P5-17), sale conversion (P5-09).
| P5-09 | Sales (from booking), Sale 360° screen | L | Starts only after wireframe `docs/wireframes/re-sale-360.md` is Approved |
| P5-10 | Collections: allocation, cheque clear/bounce, advance, idempotency, money receipt print, accounting events | L | All tests in real-estate.md §12; Starts only after wireframe `docs/wireframes/re-receive-payment.md` is Approved |
| P5-11 | Late fee engine + waiver approval | M | |
| P5-12 | Cancellation & refund; transfer; registration; handover | L | Accounting reversals correct |
| P5-13 | Agents & commissions | M | |
| P5-14 | Construction budget/progress, milestone events | M | Milestone triggers dues |
| P5-15 | Rental: leases, rent invoice job, rent collection | M | |
| P5-16 | Reports & management dashboard (real-estate.md §8) | L | |
| P5-17 | Default automations (SMS reminders) + BN/EN print templates (money receipt, allotment letter, agreement, statement, handover letter) | M | |

## Phase 5b — Group Housing (`08-MODULES/group-housing.md`)
Starts after P5-01/P5-02 (projects, units, land) and P4 (accounting). Every **complex screen** needs an approved wireframe first (14 §14); the wireframe tasks come first.
| ID | Task | Size | AC |
|---|---|---|---|
| P5b-00 | Wireframes: BOQ & budget editor, joint account dashboard, execution task board, lottery draw, replacement wizard, member portal | M | Stored in `docs/wireframes` and Approved |
| P5b-01 | Fund books: `companies.kind/parent_company_id/project_id`, "Project Joint Account" COA template, inter-book transfer (paired vouchers), fund books excluded from company consolidation | M | A voucher belongs to one book; transfer creates both sides; consolidation excludes funds |
| P5b-02 | Group lands, land units (reserve/sell/release), land owners; land register | M | Concurrent sell of one unit → one wins; landowner units unsellable |
| P5b-03 | Members (register once), Groups, group-to-land assignment with unit preview, stay-or-exit decisions | M | Duplicate NID/phone blocked; stay copies to roster |
| P5b-04 | Unit sales + payments + receipt print (company books), entry from registration | M | Receipt EN/BN; postings balance |
| P5b-05 | Group projects (`delivery_model = group`), requirements, roster, unassigned lists; fund book auto-created | M | |
| P5b-06 | Committees and seats from roster; registration workflow | S | Non-roster seat rejected |
| P5b-07 | Planning: BOQ, budget reconciliation, plan versions with approval, installment derivation, tasks/milestones timeline | L | Budget = BOQ + contingency to approve; derivation sums exactly; revision changes future months only; Starts only after its wireframe is Approved |
| P5b-08 | Funding: deposits into the fund book, monthly collection grid, member ledger, reconciliation job, runway | L | Reconciliation detects both kinds of mismatch; Starts only after its wireframe is Approved |
| P5b-09 | Execution: task board, funding check transition, overrun policies with approval, task expenses (+ purchase/inventory charges), spend by category | L | Unfunded task can't start; each overrun policy posts correctly; Starts only after its wireframe is Approved |
| P5b-10 | Defaults & replacement: defaulter job, replacement with settlement and fund-book effect, transfer checklist | L | Future installments move to the incoming member; Starts only after its wireframe is Approved |
| P5b-11 | Allocation: entitlement check, verifiable lottery (commit-reveal, reproducible), allocation both ways, allotment letters, handover, project closure | L | Same seed → same result; closure blocked with balance/open handover; Starts only after its wireframe is Approved |
| P5b-12 | Member portal (`/portal`, users of kind `member`, scope `self`, invitations, online payment) | L | A member can't reach any other member's data, incl. by direct ids; Starts only after its wireframe is Approved |
| P5b-13 | Reports, report index, company dashboard (pipeline, collection, needs-attention), default automations and print templates | M | |

## Phase 6 — Purchase & Inventory
| ID | Task | Size | AC |
|---|---|---|---|
| P6-01 | Items, categories, UoM conversions, warehouses/sites | M | |
| P6-02 | Stock move ledger + weighted average valuation + balances | L | Valuation tests |
| P6-03 | Requisition → quotation → comparative statement → PO (approvals) | L | |
| P6-04 | GRN, supplier bills (2/3-way match), VDS/TDS hooks | L | Accounting entries correct |
| P6-05 | Issue to project, transfers, adjustments, stock count | M | |
| P6-06 | Work orders & contractor running bills (retention, advance adjustment) | L | |
| P6-07 | Reports | M | |

## Phase 7 — HR & Payroll, Sales (general)
| ID | Task | Size | AC |
|---|---|---|---|
| P7-01 | Employees, org structure, lifecycle events | M | |
| P7-02 | Leave & holidays with approvals and balances | M | |
| P7-03 | Attendance import + rules | M | |
| P7-04 | Salary structures, components with formulas | M | |
| P7-05 | Payroll run, tax (slabs, projection), PF, loans, bonus, posting, bank advice, payslips | L | Known-value payroll test cases; Starts only after wireframe `docs/wireframes/hr-payroll-run.md` is Approved |
| P7-06 | Sales (general) invoices, receipts, credit notes | M | |

## Phase 8 — BD Compliance & Payments
| ID | Task | Size | AC |
|---|---|---|---|
| P8-01 | VAT rate tables (incl. apartment slabs), VAT on transactions | M | |
| P8-02 | Mushak 6.3, 6.6, 6.1/6.2 templates & registers; 9.1 working export | L | Verified against current NBR formats |
| P8-03 | VDS/TDS certificates and payables | M | |
| P8-04 | SSLCommerz adapter (sandbox), payment links, public pay page, IPN + validation API, auto-collection | L | Sandbox E2E; duplicate IPN idempotent |
| P8-05 | Gateway settlement import | S | |

## Phase 9 — Hardening, protection, deployment
| ID | Task | Size | AC |
|---|---|---|---|
| P9-01 | Release build pipeline: esbuild bundles, obfuscation profiles, bytenode, no source maps | L | Image contains no `.ts`/readable source of licensing |
| P9-02 | Integrity manifest + self-check + metadata hash verification | M | Modified file detected → reported + delayed readonly |
| P9-03 | Watermarking per instance | S | Watermark visible in PDF metadata/header |
| P9-04 | Distroless images, cosign signing, private registry with instance tokens | M | Unsigned image refused by agent |
| P9-05 | Installer CLI (install/status/update/backup/restore/doctor/support-token) | L | Fresh Ubuntu VM install in < 15 min |
| P9-06 | Update flow with backup + auto rollback | L | Failed health check rolls back |
| P9-07 | Backup scheduling, retention, restore test | M | |
| P9-08 | Security pass: Semgrep, Trivy, headers, rate limits, pen-test fixes | M | No high findings |
| P9-09 | Performance pass with demo dataset (k6), indexes, PgBouncer option | M | NFRs in 01 §7 met |
| P9-10 | Starter template "Apartment Developer BD" + "Plot Developer BD" packages | M | New client configured in < 1 day |
| P9-11 | User docs (EN/BN) + admin guide + implementation playbook | M | |
| P9-12 | UX hardening pass: run §12 checklist across all screens, fix gaps; axe + Lighthouse budgets; BN copy review by native speaker | L | 14 | All screens pass checklists; LCP/INP/CLS within budget |
| P9-13 | Usability testing with 5 users per persona; fix findings; in-app feedback, onboarding checklist, what's-new panel | M | 14 §10, §14 | Task success ≥ 90%; receive payment < 30 s |

---

## Milestones
| Milestone | Includes | Demo-able outcome |
|---|---|---|
| M1 Platform | P0–P2 | Define an entity in JSON → full CRUD UI, workflow, print, report |
| M2 Control | P3 | Configure a client in Studio, publish, license enforced |
| M3 Finance | P4 | Accounting usable standalone |
| M4 Real Estate MVP | P5 | **First pilot client can go live** (with accounting) |
| M4b Group Housing | P5b | A group-housing client runs land → Groups → project → funding → construction → lottery → closure, with members on the portal |
| M5 Full V1 | P6–P8 | Purchase, inventory, HR/payroll, BD compliance, online payments |
| M6 Production-ready | P9 | Protected builds, installer, updates, backups |

Tip: you can reorder so that a pilot customer gets **M1 + P3-04/05 + M3 + M4** first (licensing basic + accounting + real estate), and Studio UI (P3-08..11) is built while the pilot runs — initially consultants can edit overlay JSON directly with validation (P3-07).
