# 03 — Customization Engine (Metadata System)

This is the heart of the product. Build it **before** business modules, and build every module on top of it.

## 1. Principle
> Code defines **capabilities**. Metadata defines **what each client sees and how it behaves**.

```
Base metadata (module manifests, in code, versioned with runtime)
        +
Overlay metadata (client config package, from Studio)
        =
Effective metadata (merged, validated, cached)  → drives API + UI
```

Overlays can **add** (fields, sections, entities, workflows) and **modify** (labels, order, required, hidden, defaults). They can **not** delete base fields that business logic depends on (marked `system: true`); they can only hide them.

## 2. Metadata object types

| Type | Key example | Purpose |
|---|---|---|
| `Entity` | `real_estate.unit` | Table-backed business object |
| `Field` | `unit.facing` | Column (base) or custom field (cf) |
| `Form` | `unit.default` | Layout of create/edit/view |
| `View` | `unit.list.available` | List/grid/kanban configuration |
| `Workflow` | `booking.approval` | States, transitions, approvals |
| `Automation` | `sale.on_create.sms` | Event → condition → actions |
| `NumberSeries` | `money_receipt` | Document numbering |
| `PrintTemplate` | `money_receipt.default` | HTML document template |
| `Report` | `collection.monthly` | Query definition |
| `Dashboard` | `mgmt.home` | Widgets per role |
| `Menu` | `main` | Navigation tree |
| `NotificationTemplate` | `installment_due_sms` | SMS/email text |
| `FeatureFlag` | `real_estate.rental` | Toggle sub-features |
| `Setting` | `real_estate.late_fee_policy` | Typed module settings values |
| `Translation` | `bn.unit.facing` | Label overrides |
| `Role` (template) | `collection_officer` | Named bundle of permission keys offered to the client admin as a starting point |

All are JSON documents validated by Zod schemas in `packages/core-metadata`.

**Built (P2-01).** One exported schema per type (and its inferred type): `EntityDefinitionSchema`, `FieldDefinitionSchema`, `FormDefinitionSchema`, `ViewDefinitionSchema`, `WorkflowDefinitionSchema`, `AutomationSchema` (+ `ActionSchema`), `NumberSeriesDefinitionSchema` (= the P1-09 document type: prefix, default format and reset; per-company series stay runtime data), `PrintTemplateSchema`, `ReportDefinitionSchema`, `DashboardSchema`, `MenuSchema`, `NotificationTemplateSchema` (= the P1-10 message template), `FeatureFlagSchema`, `SettingDefinitionSchema`, `TranslationSchema`, `RoleTemplateSchema`, `ExprSchema`, and `OverlayPackageSchema` (§13). Samples of every type live in `packages/core-metadata/test/fixtures/samples.ts`.
- **What the schemas check (decided 2026-12-04):** shape and every rule **inside one definition** — unique keys (fields, options, tabs, sections, states, transitions, columns, widgets, grants), type-specific settings (a select has options, a lookup its entity, a formula its expression, a rollup a child table of the same entity, precision only on numbers), `x_` tables for custom entities (whose fields are columns, not `cf`), form/view permissions are `form.<key>`/`view.<key>` (never role names), a workflow's states are declared, nothing leaves a final state and every state is reachable, crons are valid, webhooks are https with a `secretRef`, print templates contain no scripts, report params/chart columns exist and free SQL exists only as a vendor view name, money/decimal setting defaults are strings. **Rules across definitions** (a form's fields exist on its entity, lookups point to existing entities, expression vars resolve, menu paths/permissions exist) run when metadata is merged (P2-04, §13 step 4).
- Types the sections below don't spell out: **PrintTemplate** = key, entity, label, paper (A4/A5/Letter/Legal or mm), orientation, margins, html/css/header/footer (Handlebars), page numbers, locale (`user`/`en`/`bn`), named asset file ids. **Dashboard** = key, label, refresh, default date range, widgets (kpi/chart/list/table) on a 12-column grid, each fed by a report key (+ fixed params, optional link). **FeatureFlag** = key, label, default. **Setting** = key, type (boolean/int/decimal/money/percent/text/select/date/json), label, default, options, min/max, `vendorLocked`, group. **Translation** = locale, key, text. **RoleTemplate** = key, label, grants (exact key or glob, scope, optional amount limit) and field-access defaults.

- **Labels**: metadata carries inline `I18nText` (`{ en, bn }`), overridable per client with `Translation` overlay operations. Coded UI (components, toasts, errors) uses translation keys via `t()` from `packages/i18n`.
- **Access**: metadata never references role keys. Anything access-controlled references a permission key (`menu.<key>`, `form.<key>`, `view.<key>`, `report.<key>`, `dashboard.<key>`, `wf.<workflow>.<transition>`) — see 09 §2.1. Clients can rename, clone or delete roles without breaking vendor metadata.

### 2.1 `I18nText` and `Menu` (implemented in `packages/core-metadata`)
```ts
type I18nText = { en: string; bn?: string };   // en required; missing bn falls back to en (resolveText)

type Menu = {
  key: string;                                 // "main"
  groups: {                                    // a module or area, e.g. Real estate
    key: string;                               // dotted snake_case, e.g. "re"
    label: I18nText;
    items: {                                   // ≥ 1 per group
      key: string;                             // "re.units" — unique across the menu
      label: I18nText;
      icon?: string;                           // kebab-case name from @nexus/icons ("money-receipt")
      path: string;                            // app route, "/real-estate/units" (absolute, no host, no trailing /)
    }[];
  }[];
};
```
- Two levels (groups → items), the shape the sidebar shows; deeper nesting is added only if the Studio menu editor needs it.
- An item is visible when the user holds `menu.<item key>` (`menuPermission`, `visibleMenu(menu, can)`); a group with no visible item disappears.
- **Built (P2-11):** the menu comes from `GET /meta/bootstrap`: every module ships its groups in `metadata.menus` (optional `order`: Home 0, real estate 100, accounting 200, CRM 300, reports 800, administration 900; HR default 500), the client package may `putMenu`/`hideMenuItem`, and the API cuts it to the user's `menu.<item>` keys. `apps/erp-web/src/features/shell/fixtures.ts` remains only as the test/E2E answer of that endpoint (it mirrors the manifests' groups).

## 3. Entity definition

```ts
type EntityDefinition = {
  key: string;                 // "real_estate.unit"
  module: string;              // "real_estate"
  table: string;               // "re_units" (base) or "x_site_visit" (custom)
  label: I18nText;             // { en: "Unit", bn: "ইউনিট" }
  labelPlural: I18nText;
  scope: 'tenant' | 'company'; // company-scoped adds company_id
  kind: 'master' | 'transaction' | 'child' | 'setting';
  titleField: string;          // shown in lookups
  searchFields: string[];
  fields: FieldDefinition[];
  children?: { key: string; entity: string; parentField: string }[];
  isCustom: boolean;           // created in Studio
  system?: boolean;            // cannot be hidden entirely
  numberSeries?: string;       // auto-number field
  workflow?: string;           // default workflow key
  auditLevel: 'none' | 'changes' | 'full';
  permissionsKey: string;      // "real_estate.unit"
  hooks?: string[];            // registered server hooks by key (code)
  scopeFields?: {              // row-scope columns (built P5-01): which field holds the record's
    project?: string;          // project / branch for the `project` and `branch` data scopes;
    branch?: string;           // 'id' = the record itself (e.g. real_estate.project)
  };
};
```

`scopeFields` is checked by the entity validator (the field must exist, or be `id`). The generic CRUD passes it to the repository as its scope columns, so a role granted with scope `project` sees only the records of the projects the user is assigned to (09 §2.5; projects become assignable when `real_estate` is loaded, which registers the project assignment provider).

## 4. Field definition

```ts
type FieldType =
  | 'text' | 'textarea' | 'richtext' | 'email' | 'phone' | 'url'
  | 'int' | 'decimal' | 'money' | 'percent'
  | 'date' | 'datetime' | 'time'
  | 'boolean' | 'select' | 'multiselect'
  | 'lookup'        // FK to another entity
  | 'multilookup'
  | 'file' | 'image' | 'files'
  | 'formula'       // computed, read-only (expression)
  | 'rollup'        // aggregate from children (sum/count/min/max)
  | 'table'         // child table (another entity, kind=child)
  | 'json' | 'geo' | 'nid' | 'signature';

type FieldDefinition = {
  key: string;                    // snake_case
  type: FieldType;
  label: I18nText;
  help?: I18nText;
  storage: 'column' | 'cf';       // base fields = column; custom = cf (jsonb)
  system?: boolean;               // used by code; cannot be removed
  required?: boolean | Expr;      // can be conditional
  readOnly?: boolean | Expr;
  hidden?: boolean | Expr;
  default?: unknown | Expr;
  unique?: boolean;               // enforced via unique index (column or expression index on cf)
  indexed?: boolean;              // cf: creates expression index / generated column
  options?: { value: string; label: I18nText; color?: string }[]; // select
  optionsSource?: { entity: string; filter?: Filter };           // dynamic select
  lookup?: { entity: string; filter?: Filter; displayField?: string };
  validation?: {
    min?: number; max?: number; minLength?: number; maxLength?: number;
    pattern?: string; custom?: Expr; message?: I18nText;
  };
  formula?: Expr;                 // for formula
  rollup?: { child: string; field: string; op: 'sum'|'count'|'min'|'max'|'avg' };
  precision?: number; currencyField?: string;
  defaultAccess?: 'hidden'|'read'|'edit'; // default for new roles; actual per-role field access is set by client admin (09 §2.4)
  sensitive?: boolean;            // PII → masking option offered in role editor
  feature?: string;               // owning feature key; field disappears if feature deselected (04 §3.3)
  fieldGroup?: string;            // e.g. 'rental'; lets a feature/item own a group of fields (owns.fieldGroups)
  tracking?: boolean;             // show in change history
};
```

### 4.1 Expressions (`Expr`)
**Built (P2-01):** `ExprSchema` checks the shape — a JSON value whose objects have exactly one operator from `EXPR_OPERATORS` (the JSONLogic core plus `round`, `daysBetween`, `addMonths`, `lookup`, `sum`), depth ≤ 20, ≤ 2,000 nodes; `exprVars(expr)` lists the variables it reads (for merge-time checks). Evaluation is P2-02.

**Built (P2-02):** `evaluate(expr, data, { lookup? })` / `evaluateCondition(...)` in `packages/core-metadata` (same code in the browser and on the server, tested in both).
- **Exact numbers:** every arithmetic and numeric comparison runs on Decimal (the `@nexus/contracts` clone, half-up), so `0.1 + 0.2` is exactly `0.3` and `{"round": [1.005, 2]}` is `1.01`. Money arrives as strings (`"125000.00"`); results come back as Decimal — `toJsonValue()` turns them into strings for storage and responses.
- **JSONLogic semantics** (operations.html) for `var` (dotted paths, defaults, array indexes; own properties only — never prototypes), `missing`/`missing_some`, `if`/`?:`, `==`/`===` (loose/strict like JS but exact), `!`/`!!`, `and`/`or` (return values, short-circuit), `<`/`<=` with 3 arguments (between), `max`/`min`, `+ - * / %`, `map`/`filter`/`reduce`/`all`/`none`/`some`, `merge`, `in` (strict), `cat`, `substr` (negative start/length). Deliberate differences: two numeric strings compare as numbers (`"900.00" < "500000"`; money travels as strings — P2-12), other strings as text; no floats; `cat` skips null instead of writing "null"; `max`/`min` of nothing is null; division or modulo by zero is an error (not Infinity); arithmetic on a non-number is an error (not NaN).
- **Custom operators:** `round [x, places=0]` half-up; `daysBetween [from, to]` whole days (negative when `to` is earlier); `addMonths [date, n]` keeps the day or clamps to the month's end; `sum [list, field?]` totals a child table exactly; `lookup [entity, id, field]` reads data the caller prefetched (a sync resolver — the server prefetches in P2-07; a missing value is the error `lookup_unavailable`).
- **Variables:** `exprContext({ record, parent, user, company, settings, today })` — the record's fields at the top level plus `parent.*`, `user.*`, `company.*`, `settings.*`, `today` (business date).
- **Safety:** no `eval`/`Function` (a test checks the source); operators are a fixed dispatch table; the expression is shape-checked first (depth ≤ 20, ≤ 2,000 nodes); a run is limited to 100,000 steps and 100,000-character results. Errors are `ExprError` with a code (`invalid_expression`, `not_a_number`, `division_by_zero`, `invalid_date`, `lookup_unavailable`, `too_many_steps`, `too_long`).
A safe, sandboxed expression language — **never `eval`**. Decision: **JSONLogic syntax** (portable, easy to build visually in Studio), evaluated by **our own evaluator in `packages/core-metadata`** — not `json-logic-js`, which is unmaintained and uses JS floats. The evaluator is isomorphic (same code on server and browser) and uses **decimal arithmetic (decimal.js)** for `money`/`decimal`/`percent` operands, so formulas obey the money rule (AGENTS §3 rule 5). Depth and size limits apply.

```json
{ "required": { "==": [{ "var": "payment_mode" }, "cheque"] } }
{ "formula": { "*": [{ "var": "area_sft" }, { "var": "rate_per_sft" }] } }
```

Available vars: current record fields, `parent.*`, `user.*`, `company.*`, `today`, `settings.*`. Custom operators: `round`, `daysBetween`, `addMonths`, `lookup`, `sum` (child table).

**Server is authoritative**: all expressions are re-evaluated on the server at save; client-side evaluation is for UX only.

## 5. Storage strategy

| Case | Storage |
|---|---|
| Base field | Real column (Drizzle schema in module) |
| Custom field on base entity | `cf jsonb` column, key = field key |
| Custom field needing filter/sort performance | `cf` + `indexed: true` → runtime creates expression index `CREATE INDEX ... ((cf->>'key'))`; for numeric/date uses typed expression |
| Custom field `unique` | Unique expression index scoped by tenant/company |
| Custom entity | Real table `x_<key>` created by runtime DDL generator, standard columns + typed columns for its fields |
| Custom child table | Real table `x_<key>` with `parent_id` |
| Files | `files` table + object storage; field stores file id(s) |

**Built (P2-05):** custom fields on base entities live in `cf`; their values are checked against the field definition by the generic API (P2-07). `indexed`/`unique` cf fields get expression indexes at package install — `cfx_<table>_<key>` / `cfu_<table>_<key>` (unique per company or tenant, `WHERE deleted_at IS NULL AND cf ? key`). Numbers, dates and timestamps go through IMMUTABLE helpers (`nexus_cf_numeric`, `nexus_cf_date`, `nexus_cf_timestamptz`, migration 0015) and the filter/sort compiler uses **exactly the same expression** (`cfExpression` in `@nexus/db`), so PostgreSQL uses the index — tested with EXPLAIN on 20,000 rows (filter → bitmap/index scan, sort + limit → index scan).

### 5.1 DDL generator rules (custom entities)
**Built (P2-06):** `planSchemaSync` (pure, unit-tested) + `syncMetadataSchema` (`packages/db/src/ddl.ts`), run inside the package-install transaction under `pg_advisory_xact_lock`, as the owner role:
- a new custom entity → `CREATE TABLE x_…` with the standard columns (company-scoped adds `company_id` with FK), `ENABLE ROW LEVEL SECURITY` + the `tenant_isolation` policy, an index on company/tenant, typed columns (`money` numeric(18,2), `decimal` numeric(18,4), `percent` numeric(9,4), `int` bigint, `date`, `datetime` timestamptz, `time`, `boolean`, lookups/files `uuid`, multi-values/json/geo `jsonb`; formulas, rollups and child tables have no column — they are computed);
- new fields → `ADD COLUMN`; a removed field or a changed type → the old column is **renamed** `zz_<key>_<yyyymmddhhmmss>` (data kept), then the new column added; tables are never dropped;
- indexes: `cxu_` unique (per company/tenant, live rows), `cxi_` for `indexed` fields and every lookup, FKs (`cxf_`) for lookups to tables that exist; indexes of ours nothing needs any more are dropped (no data in an index);
- identifiers: table `^x_[a-z0-9_]{1,38}$`, columns `^[a-z][a-z0-9_]{1,40}$`, reserved names (standard columns, `zz_…`) refused; everything quoted, no value interpolated; each statement logged in `meta_ddl_log` (package version, target, action, SQL, duration). A failing statement rolls the whole install back.
- Runs only during **package install** in a transaction, with advisory lock.
- Only **additive** changes automatically: create table, add column, add index.
- Type change / delete column → field is **archived** (column renamed `zz_<key>_<ts>`) not dropped; data kept.
- Every generated DDL statement is recorded in `meta_ddl_log`.
- Identifier whitelist: `^[a-z][a-z0-9_]{1,40}$`, prefix `x_` enforced. Never interpolate unvalidated strings into SQL.

## 6. Forms

```ts
type FormDefinition = {
  key: string; entity: string;
  mode: ('create'|'edit'|'view')[];
  layout: {
    tabs: {
      key: string; label: I18nText; visibleIf?: Expr;
      sections: {
        key: string; label?: I18nText; columns: 1|2|3|4; collapsible?: boolean;
        visibleIf?: Expr;
        items: (
          | { field: string; colSpan?: number; overrides?: Partial<FieldDefinition> }
          | { component: string; props?: object }   // registered coded widget
          | { childTable: string; columns: string[]; editable: boolean }
          | { html: I18nText }                        // static note
        )[];
      }[];
    }[];
  };
  actions?: { key: string; label: I18nText; action: string; permission?: string; visibleIf?: Expr; confirm?: I18nText }[];
  permission?: string;     // e.g. 'form.unit.sales'; users holding it get this form (else the default form)
};
```

- Multiple forms per entity; selection by permission or by record condition (e.g. different form for `unit_type = plot`).
- **Built (P2-09):** `MetadataForm` in `@nexus/ui` (no API calls: metadata, record, lookup search, titles and every visible text come in as props). Tabs (one tab → no tab strip) → sections on a 1–4 column grid (`colSpan`) → fields, child tables (`ChildTable`: one control per cell, add/remove rows, `columns: []` = all child fields), registered components (`components` prop, get `{record, metadata, ctx, props, readOnly, onChange}`) and notes. Rules run live with the **same functions the API runs** (`@nexus/core-metadata` `record-rules.ts`/`field-values.ts`: `fieldFlags`, `withFormulas`, `validateRecord`, `normalizeFieldValue`) — `visibleIf` of tabs/sections, conditional hidden/required/readOnly (form `overrides` win), formulas recomputed exactly; the API's `validateRecord`-style codes come back per path (`lines[2].amount`). Widgets per type: text kinds, textarea, int/decimal/money/percent as exact strings (right-aligned, decimal keypad), date/datetime/time, checkbox, select (Radix), multiselect (checkbox group), lookup (`LookupInput`: debounced async search, keyboard, clear), JSON; files/signature/geo through registered components. `read`/`mask` access, view mode and read-only data render values (option labels with status colours, money with `MoneyText`, lookup titles).
- **Registered components** let coded widgets live inside metadata layouts (e.g. `re.InstallmentScheduleGrid`, `re.UnitPicker`, `acc.VoucherLines`). Components get `{ record, metadata, ctx }` props.

## 7. Views (lists)
```ts
type ViewDefinition = {
  key: string; entity: string; type: 'table'|'kanban'|'calendar'|'tree'|'grid-map';
  columns: { field: string; width?: number; aggregate?: 'sum'|'count'|'avg' }[];
  filters: Filter;            // default filter
  quickFilters: string[];     // fields shown as filter chips
  sort: { field: string; dir: 'asc'|'desc' }[];
  groupBy?: string; kanbanField?: string;
  rowActions?: string[]; bulkActions?: string[];
  permission?: string;        // e.g. 'view.unit.list.available'; absent = everyone with entity read
};
```
**Built (P2-10):** `DataGrid` in `@nexus/ui` renders a view over rows the app fetched (server paging/sort/filter): metadata columns and formatting, sortable headers (`aria-sort`, asc → desc → none), search, quick filters (select/boolean/lookup/text → `quickFilterToFilter()` builds the 07 §3 filter), saved-view switcher and "save view", column chooser, row selection with bulk actions, export (CSV/XLSX callback), exact `sum/count/avg` footer (Decimal), page size and paging; loading skeletons, empty and error slots. More than 200 rows render **windowed** (only rows in view are in the DOM; `aria-rowcount`/`aria-rowindex` kept), so 10,000 rows scroll smoothly (unit test + Storybook story).

Users can save **personal views** (stored per user in runtime, not in package) — this is the only "customization" clients do themselves; it does not change structure.

## 8. Workflows & approvals

```ts
type WorkflowDefinition = {
  key: string; entity: string; stateField: string; // e.g. "status"
  states: { key: string; label: I18nText; color: string; editable: boolean; final?: boolean }[];
  initial: string;
  transitions: {
    key: string; from: string[]; to: string; label: I18nText;
    // permission is implicit: `wf.<workflow key>.<transition key>` (09 §2.1)
    condition?: Expr;
    requireComment?: boolean;
    pendingState?: string;          // shown while the approval waits (P5-07): declared, not final; needs approval steps
    approval?: {
      steps: {
        name: I18nText;
        approvers: { type: 'permission'|'user'|'field'|'manager_of'; value: string }[]; // 'permission' = any user holding it, within record scope
        rule: 'any'|'all';
        condition?: Expr;           // e.g. amount > 500000 → extra step
        slaHours?: number; escalateTo?: { type: 'permission'|'user'|'manager_of'; value: string };
      }[];
    };
    effects?: Action[];             // run after success (see automation)
    serviceHook?: string;           // coded business action, e.g. "real_estate.booking.confirm"
  }[];
};
```

- `serviceHook` connects metadata workflow to coded logic (e.g. confirming a booking locks the unit, generates schedule, posts accounting). Hooks are registered by modules; Studio only picks from the list.
- Approval inbox: `/approvals` shows pending items for the user; email/in-app notifications; delegation while on leave.
- **Built (P2-12):** pure rules in `@nexus/core-workflow` (`checkTransition`, `availableTransitions`, `applicableSteps`, `matchingApprovers`, `decide`, `stepComplete`, `escalateOverdue`) and `apps/erp-api/src/workflow` (`WorkflowService`, routes, `WorkflowHookRegistry`).
  - **Transition** `POST /e/:entity/:id/transition {transition, comment?}`: needs `wf.<workflow>.<transition>` (no grant → 403; its row scope and amount limit against the record's `amount`), the record in a `from` state, the condition, a comment when `requireComment` (400 `comment`) → **200** applied, or **202** pending when approval steps apply. Applying = the state field written by the engine (the transition permission was checked, so field access to the state field isn't needed), `effects` (automation actions, P2-13), the `serviceHook` (registered by a module; unregistered → 500), workflow history, `core.record.changed` (`action: transition`) — one transaction, serialized per record by an advisory lock. One pending request per record (409 `approval_pending`).
  - **Approvals**: the steps whose `condition` holds are fixed at submission (so a later edit can't skip the director). `any` = one approver; `all` = every approver entry (a permission entry is satisfied by any holder). Approvers: `permission` (holders within scope, with their amount limits — "approve up to 500,000"), `user`, `field` (the user in a record field), `manager_of` (needs the HR reporting line; no match until then). The requester never approves their own request (403); one decision per user per step; reject needs a reason. The last approval applies the transition as requested (the record must still be in `fromState`, else 409); a rejection ends the request, the record stays. The requester can withdraw (`/approvals/:id/cancel`).
  - **SLA**: each step's deadline (`slaHours`) is stored; the worker job `workflow.escalate` (every 15 min, Auto/Manual in platform settings) adds the step's `escalateTo` as an approver of overdue steps and logs it. Approval levels named by permission in Studio become grantable keys (`metadataPermissions`).
  - **Inbox** `GET /approvals?status=pending|mine|decided` (pending: only what the user can decide now, deadline first, `overdue` flagged by the server), `POST /approvals/:id/approve|reject {comment}`; `GET /e/:entity/:id/workflow` → state, the transitions the user may take, the pending request with its steps and decisions, history. UI: the workflow bar on the record page and the `/approvals` page (menu `home.approvals`).

**Pending state (P5-07).** A transition with approval steps may name a `pendingState` (e.g. booking `confirm` → `pending_approval`). When the request is created the record moves to that state, so lists and the grid show it is waiting; approval applies the transition when the record is in `from` **or** the pending state; rejection or cancellation puts the record back to the `from` state it left. The schema checks the state is declared, not final, and that the transition has approval steps; the reachability check counts it as reachable.

## 9. Automations
```ts
type Automation = {
  key: string; enabled: boolean;
  trigger:
    | { type: 'record'; entity: string; on: 'create'|'update'|'delete'|'transition'; transition?: string; fieldsChanged?: string[] }
    | { type: 'schedule'; cron: string; entity: string; filter: Filter }   // e.g. daily due reminders
    | { type: 'event'; event: string };                                    // domain event
  condition?: Expr;
  actions: Action[];
};
type Action =
  | { type: 'set_field'; field: string; value: Expr }
  | { type: 'create_record'; entity: string; values: Record<string, Expr> }
  | { type: 'send_email'; template: string; to: Expr }
  | { type: 'send_sms'; template: string; to: Expr }
  | { type: 'notify'; users: Expr; message: I18nText }
  | { type: 'webhook'; url: string; secretRef: string; payload: Expr }
  | { type: 'run_hook'; hook: string; params?: object };
```
Run async via BullMQ with retry; logged in `automation_runs`. Loop protection: max depth 3.

**Built (P2-13)** — `@nexus/engine` (`automation/`: `AutomationEngine`, `ActionRunner`, `cronMatches`), run by the worker:
- **Record triggers**: the worker's `core.automations` handler gets every `core.record.changed` (generic API writes, workflow transitions, automation writes) and runs enabled automations whose entity, `on`, `transition` and `fieldsChanged` match. **Schedule triggers**: job `automation.schedule` (every minute, Auto/Manual in platform settings, missed minutes caught up — at most 10) runs automations whose cron matches the minute **in Asia/Dhaka** for each record matching their filter (all the tenant's companies; `date_rel` relative to that day). **Event triggers**: `engine.onEvent(type, payload, envelope)` for domain events the worker subscribes (payload as `event.*`).
- Each record runs in its own transaction: condition (03 §4.1 variables, `settings.*` = values in force) → actions in a savepoint (a failing action rolls back that run's writes; the run is still logged `failed` with each action's result) → `automation_runs` (trigger, record, status, depth, per-action results, error). Runs are **idempotent** per (automation, event id or `schedule:<minute>`, record).
- **Actions**: `set_field` / `create_record` (values checked like the API, written through the repository with audit, announced with `core.record.changed` at depth + 1); `send_sms` / `send_email` (queued through the client's providers with the template — package-added templates included — and the record's values as variables); `notify` (in-app; inline `message` via `core.automation_notice`); `webhook` (an outbox event; the worker POSTs JSON with `X-Nexus-Signature: sha256=HMAC(secret, timestamp + "." + body)`, retried; the secret comes from `NEXUS_WEBHOOK_SECRET_<REF>` — a client-managed secret store is a follow-up); `run_hook` (registered by a module). Workflow transition `effects` use the same runner inside the transition's transaction.
- **Loop guard**: changes made by automations carry depth + 1; at depth 3 nothing more runs (logged `skipped`, `loop_guard`).

**Built (P5-17)** — module facts and approval events:
- **Facts**: a module registers, per entity, an automation context provider (`AutomationContextRegistry` in `@nexus/engine`, wired by the worker). The engine calls it for the record (record/schedule triggers) or for the event's aggregate (event triggers). Its values are available as **`facts.*`** in conditions and action expressions (`{"var": "facts.customerPhone"}`) and by name in message templates (`{{customerPhone}}`); they never replace the record's own fields. The metadata check (P2-04) accepts the `facts` root in automation conditions only; elsewhere it stays an unknown variable. Real estate provides facts for sales (customer, phone, project, unit, `overdueAmount`, `overdueCount`, `nextDueDate`, `nextDueAmount`, `daysToNextDue`), money receipts, bookings (`approverIds` = holders of `re.booking.approve` in the company, not the requester, not super-admins), holds (`heldByIds`) and leases (`tenantPhone`, `rentOverdue`, `rentOverdueCount`).
- **Event triggers** now reach the engine: the worker subscribes `core.automations.<event type>` for `core.workflow.submitted` (any transition sent for approval: `{requestId, entity, recordId, workflow, transition, amount, requestedBy}`, aggregate = the record) and for the events modules list (`real_estate.collection.received`, `real_estate.hold.expired`). Event runs carry the record id (notices link to it) and send messages in the event's `locale` when it has one.
- The worker's engine reads the client's setting values (not only package defaults).

## 10. Number series
Format tokens: `{PREFIX}`, `{CO}` company code, `{BR}` branch code, `{PRJ}` project code, `{FY}` fiscal year, `{YYYY}`, `{YY}`, `{MM}`, `{#####}` padded counter. Reset policy: never / yearly / fiscal-yearly / monthly. Counters in `number_series_counters` incremented with `SELECT ... FOR UPDATE` inside the document transaction (gap-free for posted docs; drafts get temporary number `DRAFT-xxxx`).

**Built (P1-09, `@nexus/core-numbering`):**
- **Document types** are declared in module manifests (`documentTypes: [{key, label, prefix, defaultFormat, defaultReset}]`); a feature owns its types (`owns.documentTypes`), so a deselected or read-only feature issues no new numbers. `{PREFIX}` is the type's prefix (`MR`, `JV`…).
- **Format rules** (`validateFormat`): exactly one counter `{###…}` of 3–12 `#` (it grows past its padding, never wraps); only the tokens above; literal text `A-Z a-z 0-9 - / _ .`; ≤ 64 characters. **The reset period must be printed** — yearly needs `{YYYY}`/`{YY}`, fiscal-yearly `{FY}`, monthly a year and `{MM}` — otherwise a reset would repeat earlier numbers. A branch-specific series must contain `{BR}`.
- **`{FY}` style is a company setting** (`companies.fiscal_year_label`, decided 2026-12-04): `long` 2026-27 (default), `full` 2026-2027, `compact` 2627, `fy_end` FY27, `start` 2026; the fiscal year starts in `companies.fiscal_year_start` (July). The counter's period key (`all`, `2026`, `FY2026`, `2026-12`) never depends on the style, so changing it never restarts a counter.
- **Issuing** (`NumberingService.next(tx, {companyId, branchId?, docType, date?, projectCode?})`, inside the document's transaction): the active branch series wins over the company-wide one (`FOR SHARE` on it until commit); the counter is one upsert — `INSERT … VALUES (start_value) ON CONFLICT (series_id, period_key) DO UPDATE SET last_value = last_value + 1 RETURNING last_value` — which locks the counter row exactly like `SELECT … FOR UPDATE` and also races the first number of a new period safely. A rollback undoes the increment: committed numbers have no gaps and never repeat. The date is the document's business date (default today in Asia/Dhaka). A missing `{BR}`/`{PRJ}` value is refused before any number is taken. No active series (or the type's feature is off) → 409 `INVALID_STATE` `no_number_series`. Drafts: `draft()` → `DRAFT-000123` from the sequence `number_draft_seq`.
- **Editing** (decided 2026-12-04: by permission, `core.number_series.create/update`, audited; the vendor feature flag on top comes with P3-05). Once a series has issued numbers its numbering — format, reset, branch, document type, start value — is locked (409 `series_in_use`): deactivate it and create a new series (with a start value) instead. Name and active can always change. One active series per company, document type and branch.

## 11. Print templates
- Handlebars HTML + CSS (A4/Letter/custom, margins, header/footer, page numbers).
- Helpers: `money`, `amountInWords` (EN + BN "টাকা ... মাত্র"), `date`, `bnDigits`, `qr`, `barcode`, `t` (translate), `ifEq`, `each`.
- Assets: company logo, letterhead, signatures (file ids).
- Rendering: worker uses headless Chromium (Playwright) → PDF; cache by `(template version, record version)`.
- Studio has live preview against sample data.
- Templates are sandboxed: no JS execution in templates; CSP disallows scripts.
- **Built (P2-14)** — `@nexus/core-print` (render), `@nexus/core-print/pdf` (Chromium, worker only), `@nexus/engine` print job, `apps/erp-api/src/print`:
  - **Rendering**: Handlebars in an isolated environment, `knownHelpersOnly` (a template can call only `money`, `amountInWords`, `date`, `number`, `bnDigits`, `qr`, `barcode`, `t`, `asset`, `title`, `ifEq` and the block built-ins `each/if/unless/with`; `log`/`lookup` removed), prototype access off, values HTML-escaped; errors are a readable `PrintTemplateError`. Variables: the record's fields (as the user may see them — same field access as the API), child rows by table field (`{{#each lines}}`), `company.*` (name, legal name, BIN, TIN, address), `user`, `today`, `locale`. `money` = ৳ with lakh grouping and Bangla digits in BN; `amountInWords` = "Taka One Lakh Twenty-Five Thousand and Paisa Fifty Only" / "এক লক্ষ পঁচিশ হাজার টাকা পঞ্চাশ পয়সা মাত্র" (exact, crore repeats for large amounts); `qr` and `barcode` (Code 128) are inline SVG; `t "key"` reads the package's translations `<template key>.<key>`.
  - **Document**: Inter + Noto Sans Bengali embedded (data URLs), `@page` size/orientation/margins from the template, a CSP with no scripts and no network (images only as data URLs — template assets are file ids the worker inlines). Header/footer are Chromium header/footer templates with page numbers.
  - **PDF**: headless Chromium (playwright-core) in the worker, JavaScript disabled, every non-data request aborted. `POST /print {template, entity, recordId, locale?}` needs `print.<template>` and read access to the record → **200 `{status: done, fileId}`** when this user already has a PDF of this template version, record version and language (`print_renders`; kept out of the orphan purge), else **202 `{status: queued, jobId}`**; the worker writes the PDF as a file of the requester (download through the usual signed link). `GET /jobs/:id` (own jobs only) → status, progress, `resultFileId`, error. `GET /print/templates?entity=` lists the user's templates; `GET /print/:template/:entity/:id/preview` returns the HTML (sandbox CSP) for Studio/live preview. UI: the record page's **Print** button polls the job and opens the PDF.
  - **Deployment**: the worker image needs Chromium (`playwright install chromium`, 10 §).
- **Built (P5-17) — module print data**: a module can add computed values to its templates (`PrintDataRegistry` in erp-api, keyed by template key; `PrintData.extra`, top-level names in the template that never replace `record`, `company`, `user`, `today`, `locale`). The provider runs after the record was read with the user's access and reads through the module's services (project scope again). When a template has such data, the data is part of the PDF cache key (a statement changes with new receipts without a new record version). Studio previews with sample data have no extra values (the loops print empty).

## 12. Reports
```ts
type ReportDefinition = {
  key: string; label: I18nText; category: string;
  source: { entity: string; joins?: { path: string; type: 'inner'|'left' }[] } | { sqlView: string };
  columns: { expr: string; label: I18nText; format?: string; aggregate?: string }[];
  filters: { field: string; op: string; param?: string; required?: boolean }[];
  params: { key: string; type: FieldType; label: I18nText; default?: unknown }[];
  groupBy?: string[]; orderBy?: { expr: string; dir: 'asc'|'desc' }[];
  chart?: { type: 'bar'|'line'|'pie'; x: string; y: string[] };
  // access via permission `report.<key>` (09 §2.1)
};
```
- The report engine compiles definitions into **parameterized SQL** through a whitelisted query builder (entity/field paths resolved from metadata only; no free SQL from Studio).
- `sqlView` reports: vendor-written SQL views shipped in modules (complex financial statements). **P5-16:** a view source may declare `scope: { permission, project?, owner? }` — the permission whose grant scope limits the rows and the view's columns for it (project-scoped users see their projects); kinds without a column match nothing. Without `scope` a view is limited to the tenant and company only.
- Exports: XLSX, CSV, PDF. Scheduled reports via email.
- RBAC row filters always applied.
- **Built (P2-15)** — `@nexus/core-report` (`compileReport`, `toCsv`, `toXlsx`, `toHtmlTable`), `@nexus/engine` (`runReport`, report jobs, schedules), `apps/erp-api/src/reports`:
  - **Compiler**: every column/filter/group/order path (`field`, `cf.key`, `lookup.field`, up to two lookups deep) is resolved through entity metadata — unknown or computed fields are refused with readable errors; lookups join by id (left, or `inner` when declared) and never join deleted or other-tenant rows; aggregates `sum/count/avg/min/max` (non-aggregated columns must be grouped); filters use the 07 §3 compiler with parameter values checked against the parameter's field type and bound; base rows limited to the tenant, the request's company, not deleted, and the user's **row scope = the base entity's `read` grant** (no grant → no rows). `sqlView` reports read a vendor view (tenant/company columns required). Hostile parameter values are data; hostile definitions can't pass the schema (tested).
  - **Access & output**: `report.<key>`; columns follow field access (hidden columns dropped, masked values masked — also joined entities). `POST /reports/:key/run {params, format}` → `json` (≤ 5,000 rows, `truncated`), `csv` (UTF-8 BOM, formula injection neutralised) / `xlsx` (typed cells, money from exact strings) downloads (≤ 50,000 rows), `pdf` → worker job (202 `{jobId}`, A4 landscape table). `GET /reports`, `GET /reports/:key` (params with `required`, columns, chart). Generic list export `GET /e/:entity/export?format&filter&sort&q` (`<permissionsKey>.export`, the user's scope and field access).
  - **Schedules** `POST /reports/:key/schedule {name, cron, params, format, recipients}` (`rpt.schedule.create`; cron and parameters checked by a test run), `GET /reports/:key/schedules`, `DELETE /reports/schedules/:id?version=`; the worker job `report.schedules` (every minute, Asia/Dhaka) runs due schedules with the schedule's **company scope** (scheduling is a trusted permission), stores the file and e-mails it as an **attachment** (`message_log.attachments`, migration 0017) with template `core.scheduled_report`.
  - **UI**: `/reports` catalogue by category, `/reports/<key>` with typed parameters, chart + table, CSV/Excel/PDF. Charts: `Chart` in `@nexus/ui` (bar/line/pie, SVG, palette `--chart-1…8` validated light/dark with the dataviz validator, legend for ≥ 2 series, keyboard-focusable marks with tooltips, table view).

### 12.1 Import (P2-17)
Every entity a user can create gets **Import** on its list page, with no metadata needed: the wizard matches the file's columns to the entity's fields (by key or label), and the worker checks each row with the same rules as a form save (§4, §4.1) — so a custom field added in Studio is importable the moment it ships. Lookups accept the target's id, title or search fields (`E-001` or `Karim Ahmed`). Entities with server hooks (§14) are not importable from files. API: 07 §4.3.

## 13. Merge algorithm (base + overlay)
1. Load base manifests for installed + licensed modules.
2. Apply overlay operations in array order. Operations: `addField`, `patchField` (deep merge), `hideField`, `reorderFields`, `archiveField`; `addEntity`, `patchEntity`; `putForm`, `putView`, `putWorkflow`, `putAutomation`, `putReport`, `putDashboard`, `putMenu`, `putPrintTemplate`, `putNumberSeries`, `putNotificationTemplate`, `putRoleTemplate` (**`put*` = insert, or fully replace the object with that key**); `hide<Type>` (e.g. `hideReport`) for base objects; `setSetting`; `putTranslation`.
3. Overlays referencing unlicensed modules/features are ignored (and reported). The **license is authoritative** for modules, features and disabled items; a package can never enable anything — the runtime uses license ∩ package.
4. Validate: unique keys, referenced fields exist, system fields not removed, expression vars resolvable, lookups point to existing entities, workflows have reachable states.
5. Compute hash → `effective_metadata_version`.
6. Cache in Redis (`meta:{tenant}:{hash}`) and in-process LRU; web gets ETag.

**Built (P2-04):** `mergeMetadata(base, overlay, { modules })` (`packages/core-metadata/src/merge.ts`) — pure and isomorphic, so Studio validates drafts with the same code.
- **Apply**: in order; `addField` on a base entity must be `storage: "cf"`; `patchField` deep-merges objects (arrays replace) and never changes key/type/storage; `hideField` sets `hidden: true`; `reorderFields` puts the listed fields first; `archiveField` only for custom fields (base and `system` fields can only be hidden) — the field leaves the effective metadata and is listed in `archivedFields`; `addEntity` only custom (`x.` / `x_`) entities; `put*` insert or replace by key; `hide*` remove; `setSetting` checks the value against the setting's type/options/min/max.
- **Licensing (step 3)**: an operation on an object a deselected module/feature owns is skipped with a warning (`unlicensed`) — a package can never bring it back; an operation on something that never existed is an error.
- **Validation (step 4)**: every object against its schema again (patches can break rules), then references: lookups/options sources/child tables/rollups, entity workflow and number series, form items and child-table columns, view columns/quick filters/sort/group/kanban (`field`, `cf.x`, `lookup.field`), workflow state field and field approvers, automation trigger entity/transition and action targets (fields, entities, notification templates), report source/joins/filters, dashboard widget reports, `/e/<module>/<entity>` menu targets, and **expression variables** (`rootVars`: top-level vars must be fields or `parent/user/company/settings/today`; vars inside map/filter/reduce bodies are item-relative). Errors carry `op` (operation index), `path` (`forms.unit.quick.tabs.m.s.items.0`), `code` and a sentence.
- **Hash**: `metadataHash()` = SHA-256 (Web Crypto) of canonical JSON (sorted keys) of the effective metadata.
- **Runtime** (`apps/erp-api/src/metadata`): `applyPackage` (agent / `pnpm --filter @nexus/erp-api meta:apply <file>`, owner connection): shape → `requiresRuntime` vs `RUNTIME_VERSION` (409 `runtime_mismatch`) → merge (400 with every error) → one transaction: newer than the installed version (409 `not_newer`), schema sync (P2-05/06), the row in `meta_packages` becomes `active`. `MetadataStore` merges once per package and tenant (in-process, plus `meta:{tenant}:{hash}` in Valkey for other instances), notices a new active package within 5 s and then rebuilds the **permission catalog** from the effective metadata (`metadataPermissions`: CRUD keys of custom entities, `report.`, `dashboard.`, `print.`, `form.`/`view.` keys, `wf.<workflow>.<transition>`, overlay menu items — owned like the object, so they vanish with its feature).

Overlay JSON shape:
```json
{
  "packageVersion": 12,
  "requiresRuntime": ">=1.2.0 <2.0.0",
  "operations": [
    { "op": "addField", "entity": "real_estate.customer", "field": { "key": "nid_verified", "type": "boolean", "storage": "cf", "label": {"en":"NID Verified","bn":"এনআইডি যাচাইকৃত"} } },
    { "op": "patchField", "entity": "real_estate.unit", "field": "facing", "patch": { "required": true } },
    { "op": "hideField", "entity": "real_estate.unit", "field": "view_type" },
    { "op": "putForm", "form": { "...": "..." } },
    { "op": "putWorkflow", "workflow": { "...": "..." } },
    { "op": "addEntity", "entity": { "...": "..." } }
  ]
}
```

## 14. Plugins (the remaining 10–20%)
- Plugin = signed JS bundle built from `plugins/<client>/<name>` using `packages/plugin-sdk`.
- Can register: service hooks, workflow hooks, automation actions, form components (**post-V1** — V1 plugins are server-side only, because the Next.js App Router has no reliable remote-module loading), API routes under `/api/v1/plugins/<name>`, report data sources, payment gateway adapters.
- Runs in-process with a restricted context API (no direct DB handle; uses repository API with ctx). Plugins declare required permissions in manifest.
- Signed by vendor key; runtime refuses unsigned plugins.
- Rule: if two clients need the same plugin, promote it to a core feature with a feature flag.

## 15. Testing the engine
- Snapshot tests for merge results.
- Property tests for expression evaluator (server vs browser parity).
- DDL generator tests on a temp DB (create, add column, archive).
- Contract test: every module's base metadata validates.
