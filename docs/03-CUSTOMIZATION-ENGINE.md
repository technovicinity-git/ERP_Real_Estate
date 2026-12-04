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
- Until `/meta/bootstrap` (P2-11) the runtime uses a static fixture that must parse with `MenuSchema` (`apps/erp-web/src/features/shell/fixtures.ts`).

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
};
```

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
- **JSONLogic semantics** (operations.html) for `var` (dotted paths, defaults, array indexes; own properties only — never prototypes), `missing`/`missing_some`, `if`/`?:`, `==`/`===` (loose/strict like JS but exact), `!`/`!!`, `and`/`or` (return values, short-circuit), `<`/`<=` with 3 arguments (between), `max`/`min`, `+ - * / %`, `map`/`filter`/`reduce`/`all`/`none`/`some`, `merge`, `in` (strict), `cat`, `substr` (negative start/length). Deliberate differences: no floats; `cat` skips null instead of writing "null"; `max`/`min` of nothing is null; division or modulo by zero is an error (not Infinity); arithmetic on a non-number is an error (not NaN).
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

### 5.1 DDL generator rules (custom entities)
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
- `sqlView` reports: vendor-written SQL views shipped in modules (complex financial statements).
- Exports: XLSX, CSV, PDF. Scheduled reports via email.
- RBAC row filters always applied.

## 13. Merge algorithm (base + overlay)
1. Load base manifests for installed + licensed modules.
2. Apply overlay operations in array order. Operations: `addField`, `patchField` (deep merge), `hideField`, `reorderFields`, `archiveField`; `addEntity`, `patchEntity`; `putForm`, `putView`, `putWorkflow`, `putAutomation`, `putReport`, `putDashboard`, `putMenu`, `putPrintTemplate`, `putNumberSeries`, `putNotificationTemplate`, `putRoleTemplate` (**`put*` = insert, or fully replace the object with that key**); `hide<Type>` (e.g. `hideReport`) for base objects; `setSetting`; `putTranslation`.
3. Overlays referencing unlicensed modules/features are ignored (and reported). The **license is authoritative** for modules, features and disabled items; a package can never enable anything — the runtime uses license ∩ package.
4. Validate: unique keys, referenced fields exist, system fields not removed, expression vars resolvable, lookups point to existing entities, workflows have reachable states.
5. Compute hash → `effective_metadata_version`.
6. Cache in Redis (`meta:{tenant}:{hash}`) and in-process LRU; web gets ETag.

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
