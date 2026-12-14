# 04 — Master ERP (Control Plane)

The vendor-only system. Hosted by you. Clients never get this code.

## 1. Functions
| Area | Features |
|---|---|
| Clients | Client profile (company, contacts, trade license, BIN), contract dates, sales owner, notes |
| Instances | Each client has 1..n instances (production, staging/training). Type: `vps` or `saas`. Domain, runtime version, package version, last heartbeat, status |
| Module catalog | All modules + sub-features (feature flags), dependencies, prices, minimum runtime version |
| Subscriptions | Plan, modules, user limits, company limits, start/end, renewal, invoices (simple billing), payment status |
| Licenses | Generate, sign, revoke, renew; activation history; fingerprint resets |
| Studio | Visual customization per instance (see §3) |
| Templates library | Reusable "starter configurations": e.g. *Apartment Developer BD*, *Plot Developer BD*, *Rental Manager* |
| Packages | Build, diff, sign, publish, rollback config packages |
| Releases | Runtime versions, changelog, channels (`stable`, `beta`), rollout to instances |
| Plugins | Client plugin builds, signing, assignment |
| Monitoring | Heartbeats, errors, disk/DB size, version drift, license anomalies |
| Support | Tickets (simple), remote access requests (with client consent token), audit. **Built (P9-13):** *User feedback* inbox — what client users send from *Send feedback*, forwarded by the agent; filter by status, screenshot, mark read/done (`cp.support.read/write`) |
| Vendor users | Roles: Owner, Admin, Consultant, Support, Finance. Roles are bundles of **permission keys**; Studio checks keys, never role names (AGENTS rule 12). Studio keys (`studio` prefix, decided with the P0-13 wireframes; the full set is written in P3-08): `studio.form.edit`, `studio.workflow.edit`, `studio.report.edit`, `studio.print.edit`, `studio.package.publish` |

## 2. Control Plane data model (main tables)
Drizzle schema lives in `apps/control-api/src/db` (separate database and drizzle config from the runtime's `packages/db`).
```
vendor_users(id, name, email, password_hash, role, mfa_secret, active)
clients(id, code, name, legal_name, country, bin, tin, address, contacts jsonb, status)
instances(id, client_id, name, kind[vps|saas], env[prod|staging|training],
          domain, runtime_version, package_version, channel, status,
          install_id, fingerprint_hash, last_heartbeat_at, created_at)
modules(key, name, description, depends_on text[], optional_deps text[], permission_prefix,
        min_runtime, price_monthly, always_on, active)
features(key, module_key, name, default_enabled)
subscriptions(id, client_id, plan, starts_on, ends_on, max_users, max_companies,
              modules text[], features text[], amount, currency, status)
licenses(id, instance_id, subscription_id, payload jsonb, signature, issued_at,
         expires_at, revoked_at, revoke_reason)
license_activations(id, license_id, fingerprint_hash, ip, at, result)
heartbeats(id, instance_id, at, version, package_version, active_users,
           named_users, companies, db_size_mb, disk_free_mb, errors_24h, ip, signature_ok)
starter_templates(id, key, name, description, overlay jsonb, version)
config_drafts(id, instance_id, overlay jsonb, base_runtime_version, updated_by, updated_at)
config_packages(id, instance_id, version, overlay jsonb, hash, signature,
                requires_runtime, published_by, published_at, notes, status)
releases(id, version, channel, changelog, image_digests jsonb, min_db_version,
         released_at, yanked)
plugins(id, client_id, key, version, bundle_url, hash, signature)
audit_log(id, actor_id, action, entity, entity_id, before jsonb, after jsonb, at, ip)
support_feedback(id, instance_id, remote_id, kind, message, page, locale, runtime_version,
                 user_name, username, screenshot bytea, screenshot_mime, sent_at, received_at,
                 status[new|read|done], status_by, status_at)
  -- Built (P9-13, migration 0008): user feedback forwarded by each installation's agent;
  --   unique (instance_id, remote_id) makes a repeated forward a no-op.
```

## 3. Studio (customization UI)

Opened per instance. Works on a **draft overlay**; nothing reaches the client until **Publish**.

### 3.1 Screens
1. **Modules & Features** — feature tree with select/deselect per client (see §3.3), limited by the subscription.
2. **Entities** — list of base + custom entities; create custom entity wizard.
3. **Field editor** — per entity: base fields (rename label, hide, required, default, validation, conditional rules) and custom fields (add/edit/archive). Type-aware settings panel.
4. **Form designer** — drag-and-drop tabs/sections/columns/fields/child tables/registered components; condition builder (visual JSONLogic); live preview with sample record; desktop/tablet preview.
5. **List/View designer** — columns, filters, sort, kanban.
6. **Workflow designer** — state diagram (React Flow), transitions, approval steps, conditions, hooks picker.
7. **Automation builder** — trigger → condition → actions.
8. **Number series** — format builder with preview.
9. **Print template editor** — code editor (Monaco) for HTML/CSS + variable explorer + live PDF preview; start from base templates.
10. **Report builder** — pick entity, joins via relationship tree, columns, filters, params, grouping, chart; preview against **sample data** (Studio never reads client production data).
11. **Dashboards** — widget grid; access via `dashboard.<key>` permission.
12. **Menus** — tree editor.
13. **Role templates** — named bundles of permission keys shipped with the package as a starting point. The client admin has full RBAC control afterwards (create/edit/clone roles, permissions, scopes, field access — see `09-SECURITY-RBAC.md §2`). Package updates never overwrite client-edited roles.
14. **Translations** — EN/BN label grid, missing-translation finder.
15. **Settings** — module settings values (late fee policy, fiscal year, base currency...).
16. **Diff & Publish** — diff vs last published package; validation report (errors block, warnings allowed); publish notes; schedule publish time.

**Built (P3-07 / P3-08)** — `apps/control-api/src/studio`, console `/instances/:id/studio`:
- **Draft** per instance (`config_drafts`): the whole overlay (each publish replaces the previous package), saved with an optimistic lock. The **selection** is the instance's live license, else the client's active subscription (Studio can't customize what wasn't bought).
- **Validation** with the runtime's own `mergeMetadata` against `resolveModules(release manifests, selection).baseMetadata()` (one release for now: `CATALOG_RUNTIME_VERSION`; P3-14's release registry will keep a snapshot per runtime version). Errors carry the operation index; the context returns base and effective entities.
- **Studio UI**: Entities (base + custom, search) → field editor: base fields (rename EN/BN, required, hide/show — `patchField`/`hideField`, one operation per field), custom fields (`addField` with storage `cf`: text, long text, whole/decimal number, money, date, yes/no, choice list with options, link to a record, e-mail, phone; edit, remove), **New custom entity** wizard (`x.<name>` / `x_<name>`, labels EN/BN, title field, scope). Modules & features tab shows the selection; Templates & copy (see §3.4). Every change saves the draft and shows the issues; EN/BN, keyboard, responsive.

**Built (P3-09 / P3-10 / P3-11)** — the Studio page has a section per screen (`?section=&item=` in the URL): Forms, Lists & views, Workflows, Automations, Number series, Print templates, Reports, Dashboards, Menus, Role templates, Translations, Settings, next to Entities, Diff & publish, Modules, Templates & copy. Each designer edits one object as one `put*` operation (restore base = remove it; hide base = `hide*`), keeps an undo/redo history, saves with Ctrl+S, and validates **live** in the browser with the same `mergeMetadata` + `studioChecks` the server runs. Designers are desktop tools (≥ 1280 px; a notice below). Coded parts are declared in module manifests (`components`, `hooks`) so pickers list them and unknown names are rejected. Previews never touch client data: forms render a sample record with the runtime `MetadataForm`; print templates render through the runtime Handlebars pipeline (`POST /studio/:id/print-preview`, HTML in a sandboxed frame); reports run in memory over sample records (`POST /studio/:id/report-preview`, same semantics as the SQL compiler; compiled SQL shown to `studio.advanced.view`). Keys: forms/views/menus/numbering/roles/translations/settings `studio.form.edit`, workflows/automations `studio.workflow.edit`, reports/dashboards `studio.report.edit`, print `studio.print.edit`.

### 3.2 Validation (server-side, in control-api)
Studio uses the **same `packages/core-metadata`** validator as the runtime, against the base metadata of the instance's **runtime version** (control-api stores base metadata snapshot for each release). Guarantees a package that publishes will load.

**Built (P3-14)**: the base is the manifest snapshot of the release the instance reports in its heartbeat (`releases.manifests`); a new instance (no heartbeat yet) or an unknown/yanked version uses this build's manifests; `requiresRuntime` = `>=<that version> <next major>`. On top of the merge, `studioChecks` (registered components/hooks, required fields on create forms, report column paths and numeric aggregates, role keys used as approvers, missing Bangla on what the draft changes) and print template linting run before publish.

### 3.3 Feature selection (select / deselect before delivery)

Before delivering an ERP, the consultant picks exactly what the client gets — e.g. deselect **HRM** entirely, or keep HRM but deselect **Payroll**, or keep Real Estate but deselect **Rental** and **Agents**.

#### Feature tree (4 levels)
```
Module            hr_payroll                         ☐ (deselect whole HRM)
 └ Feature        hr_payroll.payroll                 ☐
    └ Sub-feature hr_payroll.payroll.pf              ☐
       └ Item     report: hr.pf_ledger / print: payslip_bn / field group (fieldGroup)   ☐
```
- **Module**: Accounting, Real Estate, CRM, Purchase, Inventory, Sales, HR & Payroll, BD Compliance, Payments. (`core_admin` and `reports` are always on and cannot be deselected; the report engine is core.)
- **Feature / Sub-feature**: e.g. `real_estate.rental`, `real_estate.landowner`, `real_estate.agents`, `real_estate.construction`, `purchase.work_orders`, `hr_payroll.attendance`, `hr_payroll.payroll`, `hr_payroll.payroll.pf`, `accounting.fixed_assets`, `accounting.budgets`, `accounting.multi_currency`, `bd_compliance.vds`.
- **Items**: individual screens, reports, print templates, dashboard widgets, actions, field groups — for fine trimming.

#### Module dependencies
Hard dependencies must be enabled. Optional dependencies are soft references only (no FKs, 06 §1); integration code checks `license.hasModule()` / `hasFeature()` first.

| Module | Hard deps | Optional deps |
|---|---|---|
| `core_admin` | — (always on) | — |
| `reports` | `core_admin` (always on) | — |
| `accounting` | `core_admin` | — |
| `real_estate` | `core_admin`, `accounting` | `crm`, `payments_sslcommerz`, `inventory` (construction consumption) |
| `group_housing` | `core_admin`, `accounting`, `real_estate` | `crm`, `payments_sslcommerz`, `inventory`, `purchase` (materials / work orders charged to tasks) |
| `crm` | `core_admin` | `real_estate` |
| `inventory` | `core_admin`, `accounting` | `purchase` |
| `purchase` | `core_admin`, `accounting`, `inventory` | `bd_compliance` |
| `sales` | `core_admin`, `accounting` | `inventory`, `bd_compliance` |
| `hr_payroll` | `core_admin`, `accounting` | — |
| `bd_compliance` | `core_admin`, `accounting` | `purchase`, `sales`, `real_estate`, `hr_payroll` |
| `payments_sslcommerz` | `core_admin`, `accounting` | `real_estate` |

Every feature in the module manifests declares what it owns:
```ts
features: [{
  key: 'real_estate.rental',
  label: { en: 'Rental & Lease', bn: 'ভাড়া ও লিজ' },
  dependsOn: ['real_estate', 'accounting'],
  conflictsWith: [],
  owns: {
    entities: ['real_estate.lease', 'real_estate.rent_invoice'],
    fields: { 'real_estate.unit': ['is_rentable', 'monthly_rent'] },
    fieldGroups: { 'real_estate.unit': ['rental'] },
    menus: ['re.leases', 're.rent_invoices'],
    permissions: ['re.lease.*', 're.rent_invoice.*'],
    reports: ['re.rent_roll', 're.rent_arrears'],
    printTemplates: ['re.lease_agreement', 're.rent_invoice'],
    workflows: ['re.lease.approval'], automations: ['re.rent_invoice.monthly'],
    jobs: ['re.generate_rent_invoices'], routes: ['/real-estate/leases*'],
    settings: ['real_estate.rental.*'], dashboardWidgets: ['re.rent_collection_kpi'],
    documentTypes: ['re.lease'],   // numbered documents (03 §10); built P1-09
  },
  pricing: { monthly: 1500 },      // optional, for subscription calculation
}]
```

#### Studio UI
- Tree with checkboxes, search, "expand all", price total live-updated, and a **"what will be removed"** panel (entities, menus, reports, permissions) for each deselection.
- **Edition presets**: Starter / Standard / Enterprise, plus starter templates (Apartment Developer, Plot Developer, Rental Manager, **Group Housing Developer** = `group_housing` with all features + `real_estate.landowner` + `real_estate.land_acquisition`) as starting selections; then adjust per client. Since P9-10 a template preset also names its **built-in Studio starter template** (§3.4); Apartment Developer = `real_estate` + `landowner` + `agents` + `construction` + `crm` + `accounting.budgets` + `bd_compliance`; Plot Developer = `real_estate` + `land_acquisition` + `agents` + `crm` + `accounting.budgets` + `bd_compliance`. Flats, plots and shops are not features: they are the project and unit types (data), which the starter templates set up.
- Dependency handling: selecting a feature auto-selects what it depends on (shown); deselecting something others depend on asks to deselect dependents too, or blocks.
- Selection is saved with the client's subscription → goes into the **signed license** (`modules`, `features`, `disabledItems`, `disabledFeatureData`) and the **config package**.
- The **license is authoritative**. `features` is a full explicit list of **every** enabled feature (no implicit defaults). A package can never enable anything; the runtime uses license ∩ package.

#### What "deselected" means at runtime
A deselected module/feature/item is **completely absent**, not just hidden:
| Layer | Effect |
|---|---|
| Module loading | Deselected modules not loaded (no routes, jobs, event handlers) |
| Metadata | Owned entities/fields/forms/views/menus/reports/templates/widgets removed from effective metadata |
| RBAC | Owned permissions removed from the catalog → not visible in the client's role editor. Exception: in `readonly` data mode the feature's `read`/`export`/`print` permissions stay |
| API | Routes return 402 `MODULE_NOT_LICENSED`; generic `/e/:entity` refuses owned entities with the same error |
| DB | Tables of deselected **modules** are not created (migrations run per enabled module). Tables are per module, not per feature: a deselected **feature** inside an enabled module may still have (empty) tables, but is absent from every other layer |
| UI | Menus, buttons, tabs, dashboard widgets and fields owned by the feature are not rendered |
| Integrations | Cross-module hooks skip disabled features (e.g. no payroll posting if payroll is off) |

The client cannot re-enable anything: the selection lives in the **signed** license and package.

#### Built (P2-03): the loader
- **Manifest** (`defineModule`, `packages/core-metadata/src/module-manifest.ts`): `version`, `dependsOn`, `optionalDeps`, `routePrefix` (e.g. `/hr`), features with `dependsOn`/`conflictsWith`/`pricing` and the full `owns` list (`entities, fields, fieldGroups, forms, views, menus, reports, dashboards, dashboardWidgets` = `<dashboard>.<widget>`, `printTemplates, workflows, automations, jobs, routes, settings, documentTypes, messageTemplates, permissions`), and the module's base `metadata` (entities, forms, views, workflows, automations, print templates, reports, dashboards, menu groups, settings, feature flags, role templates, translations). `defineModule` refuses owning anything the module doesn't declare, the same item owned by two unrelated features, routes outside `routePrefix`, and entities of another module/permission prefix. Coded parts (migrations folder, later routes/hooks/jobs) are exported next to the manifest by the module's entry (`migrationsFolder`), so manifests stay data (isomorphic; the control plane uses them too).
- **`resolveModules(manifests, license)`** (`loader.ts`): dependency order (always-on first; cycle / unknown dep → error); selection checks — an enabled module's hard deps enabled, a feature's module and `dependsOn` enabled, a sub-feature only under its parent, no `conflictsWith` pair → `ModuleResolutionError` listing every problem; license entries this runtime doesn't ship → warnings. **Modes**: a module/feature is its `dataModes` value when it has one, else `active` when licensed, else `off`; a feature never exceeds its module or parent, and features of a module deselected with data take the module's mode. An item's mode is its most specific owner's (sub-feature beats feature beats module), or `off` when listed in `disabledItems` (`<owns kind>:<key>`, e.g. `reports:hr.pf_ledger`, `fieldGroups:hr_payroll.employee:pf`, `fields:<entity>.<field>`). Fields follow `owns.fields`/`owns.fieldGroups`/`field.feature`.
- **What it drives**: `loaded` (modules whose code loads: active or read-only), `migrating` (modules that are or were enabled — tables keep their data; a never-enabled module creates none), `catalog()` (the permission catalog — a feature owns its globs **and** the resources of what it owns: `menu.<owned menu>`, `report.<owned report>`, `view./form./dashboard./print.`, `wf.<owned workflow>.*`, and `<permissionsKey>.*` of owned entities; read-only keeps read/export/print plus menus, views, forms, reports, dashboards and prints so the data stays reachable), `baseMetadata()` (every visible object, deselected fields removed and form items / view columns referring to them pruned, menu groups merged by key, read-only items listed in `readonly`, each object's owner in `owners`), and `routeMode(path)` for the API guard: a path under a deselected module/feature answers **402 `MODULE_NOT_LICENSED`**, a read-only one accepts reads only (**402 `LICENSE_READONLY`** for writes).
- **Runtime**: `apps/erp-api/src/modules/registry.ts` lists the shipped modules (manifest + migrations folder) and resolves the license once at boot (dev provider: everything on until P3-05); `pnpm --filter @nexus/erp-api db:migrate` runs core then each migrating module's folder (own journal table each). `hr_payroll` is the first module with tables (`hr_departments`, `hr_designations`, `hr_employees`, `hr_attendance`, `hr_payroll_runs`) and a feature tree (attendance, payroll, payroll.pf).

#### Built (P3-02 / P3-02b)
- **Clients & instances** (`apps/control-api/src/clients`): clients (code unique, legal name, BIN/TIN, trade license, contacts, sales owner, contract dates, status `active|suspended|churned`), instances per client (`vps|saas`, `prod|staging|training`, domain, channel, status `pending|active|suspended|retired`; install binding and last heartbeat filled by the license server). Soft delete, optimistic locking (`version`), audit rows with before/after of changed fields; a client with instances can't be deleted; retiring an instance revokes its live licenses.
- **Catalog** (`src/catalog`): the tree comes from the release's module manifests (`CATALOG_MANIFESTS`, one set per runtime release once P3-14 keeps them); the vendor sets a monthly price and "on sale" per module/feature in `catalog_prices` (prices are exact decimals; a manifest `pricing.monthly` is the default). Withdrawn keys can't be added to new selections (existing ones keep them).
- **Selection rules** (`@nexus/core-metadata` `selection.ts`, shared by API and console): `featureTree`, `selectFeature` (adds every requirement — parent, module, `dependsOn` — and reports what it added), `deselectFeature` (asks when others depend on it; `cascade` removes the dependents; always-on modules never go), `toggleItem` (trim single items `<kind>:<key>`), `removalImpact` (entities, menus, reports, prints, permissions, dashboards that disappear), `selectionPrice` (exact total), `validateSelection` (the runtime's own `resolveModules` checks). Presets: editions Starter / Standard / Enterprise and the starter templates (`@nexus/control-contracts` `PRESET_DEFINITIONS`; keys a release doesn't ship are dropped, `group_housing.*` expands).
- **Subscriptions**: plan, period, user/company/branch limits, the selection (validated on the server, 400 with the runtime's issue codes), the amount charged and the catalog total at save time, status `draft|active|expired|cancelled`. The license issued from it lists exactly its modules and features (P3-04); the runtime resolving that license shows exactly that selection (tested). Delivery to a running instance comes with packages (P3-12/13) and the runtime license service (P3-05).
- **Console**: Clients (search, status filter, paging, new), client page (instances, subscriptions, details), subscription editor (terms, presets, the checkbox tree with search / expand all / items, auto-select notice, "remove dependents?" prompt with the impact panel, live catalog total, "removed compared with the saved selection" panel), Catalog (prices, on sale). EN/BN, keyboard, axe-checked.

#### Changing after delivery
- **Enable later** (client buys HRM next year): update subscription → new license + package → runtime runs that module's migrations and loads it; role templates for it are offered to the admin.
- **Disable later**: if the feature already has data, the data is **kept** (never dropped). Choose: *read-only* (view/report/export allowed) or *hidden* (data retained, not shown). Re-enabling restores it. Stored in the license as `disabledFeatureData: { "<moduleKey or featureKey>": "readonly" | "hidden" }`.
- All changes audited in the control plane with who/when/why.

### 3.4 Reuse
- "Save as starter template" and "Apply starter template" (merge into draft).
- Copy configuration from another instance (e.g. staging → production) with diff review.

#### Built (P9-10): built-in starter templates
- **Two templates ship with the control plane** (`apps/control-api/src/studio/starter.ts`), listed first in Studio ▸ Templates with a *built-in* tag, EN/BN name and description; applying one appends its operations to the draft like a saved template. A saved template can't take a built-in key (409 `DUPLICATE`). Each names the preset it configures (`preset`), and the preset names it (`starterTemplate`).
- **Apartment Developer BD** (13 settings and field operations + 6 role templates): late fee 2 % a month after 7 grace days, capped at 10 %; cheque bounce charge ৳500; transfer fee ৳50,000; cancellation admin fee ৳25,000; forfeiture 10 %; revenue on handover; reminders 7 days before; property VAT added; the plot measurements `size_katha` and `road_width_ft` hidden on units.
- **Plot Developer BD** (23 settings and field operations + 7 role templates): the same policies with hold 72 h, transfer fee ৳25,000, admin fee ৳10,000 and revenue on deed registration; projects and units default to `plot`; the unit is called *Plot*, the building *Block*; floor, bedrooms, bathrooms, balconies and parking hidden.
- **Role templates**: Sales executive (own leads and bookings), Collection officer, Accountant (no voucher approval or posting — maker-checker), Project manager (project scope), Management (all, approvals), Auditor (read and export only), and for plots a Land officer. Grants are permission globs where the feature may be absent (`re.construction.*`), exact keys otherwise. The runtime turns them into roles (09 §2.2).
- **Checked against the release**: a unit test merges each template on its preset's selection with the runtime's merge — no errors, no warnings, Studio checks clean, every grant means something there (no unknown key, no glob that matches nothing, nothing vendor-locked), every role grants at least one key. The same test merges every preset and the whole catalog with any one feature off; that found three features whose entities looked up another feature's entity (fixed: `real_estate.unit.landowner_agreement_id` and `sales.invoice.quotation_id` are field groups of their feature; group-housing features declare `dependsOn`, 08 group-housing).
- **Studio validation** now reports role-template grants that do nothing in the instance (warning) or are vendor-locked (error) for the role templates a draft puts (`roleTemplateIssues`, `@nexus/core-metadata`).
- **Onboarding a client in a day**: subscription with the preset → license → Studio ▸ apply the template, adjust, publish → install (`nexus install`) → the client admin follows the ERP's setup checklist (Admin ▸ Setup checklist, 07 §4.6): company profile, users and roles, books, bank accounts, number series, projects, units, price lists, payment plans, optional SMS/e-mail and lead sources.

## 4. Package publish flow
```
draft overlay ──validate──► build JSON {meta, overlay, requiresRuntime, instanceId, version}
     ──hash (SHA-256)──► sign (Ed25519, package signing key in KMS/HSM)
     ──store──► config_packages (status=published) + object storage
     ──notify──► instance (SaaS: direct; VPS: agent picks up on next poll / push via websocket if connected)
```
Runtime verifies: signature valid, `instanceId` matches its license, `version` > installed, runtime satisfies `requiresRuntime`. Applies in a transaction; on failure rolls back and reports status to control plane.

Rollback = publish a previous package content as a new version.

**Built (P3-12 / P3-13)**: `POST /cp/v1/studio/:instanceId/publish {notes}` validates, builds and signs the package (`config_packages`: version, overlay, hash, token, kid, status `published → applied | failed` from the agent's report), `GET …/diff` (operation-level: added/removed vs the last package), `GET …/packages`, `POST …/packages/:version/rollback` (publishes that version's overlay as a new version). Starter templates (`starter_templates`: save a draft as a template, add a template's operations to a draft) and copy from another instance (its draft or last published package) — §3.4. The runtime side: 05 §4.2/§5 (agent install, verification, status). A custom field published in Studio appears in the runtime's effective metadata after the agent's next poll (tested end to end).

## 5. Release management
- CI builds Docker images per release, pushes to **private registry** (requires instance token issued with license).
- Release record has image digests (pinned by sha256).
- Rollout: choose instances or channel; VPS agent downloads, runs DB backup, pulls images, runs migrations, health-checks, switches; automatic rollback on failed health check.
- Clients may be allowed a maintenance window setting.

**Built (P3-14)** — `releases` (version, channel, changelog, image digests, min DB version, **module manifests snapshot** + hash, status draft → published → yanked, release-key signed manifest `nexus-release+jws`, audit). The running build registers itself at start (draft); CI registers other builds with their manifests (`POST /releases {…, manifests}`). Console **Releases** lists versions with instance counts; publish/yank need `cp.release.write`. Rollout to instances (image pull, migrations, health checks) comes with the installer/agent update work.

**Built (P9-06)** — instances pull their next release: `ReleaseService.offerFor` offers only **published** releases newer than the running version, on the instance's channel (beta instances also get stable), reachable from the running version by `minDbVersion` (otherwise the intermediate release is offered first), newest first; an explicit `--version` must still be newer (no downgrades). The runtime reports each attempt (`instance_updates`: from, to, applied | rolled_back | failed, error, backup id, IP); a failure opens a critical `update_failed` alert, an applied update closes it and sets the instance's runtime version. The instance page lists the updates (EN/BN). Pushing an update to chosen instances immediately (instead of the nightly check) is not built; the client can run `nexus update` at once.

## 6. Monitoring rules (alerts)
- No heartbeat for 48h → warning; 7 days → contact client.
- Same license fingerprint mismatch / two instances using one license → alert (possible copy).
- Named users > licensed → alert + runtime enforces.
- Version drift > 2 minor versions → reminder.
- Disk free < 10% / backup failed → alert.

**Built (P3-14)** — `MonitoringService` runs the rules every 10 minutes (and `POST /monitoring/evaluate`): `heartbeat_missing` (48 h since the last heartbeat, or since activation; warning), `heartbeat_missing_long` (7 days; critical — contact the client), `version_drift` (> 2 minor versions behind the latest published stable of the same major; info), `disk_low` (free < 10 % of the data disk the agent reports), `backup_failed` (the agent's last backup result), `over_user_limit` (opened by the license server, closed here once back under). One open alert per rule and instance (partial unique index); alerts close by themselves when the condition clears (`resolved_by` null = the system); license anomalies stay for staff to resolve. Console **Monitoring**: per instance heartbeat state (ok/late/missing/lost/never), version and drift, users vs limit, disk, backups, open alerts; counts and severities.

## 7. Security of the Control Plane
- Only vendor staff; MFA mandatory; IP allowlist optional.
- Signing keys never in DB or env in plain text: use cloud KMS (AWS KMS / GCP KMS) or at minimum an offline signing service with keys in an encrypted vault. Separate keys: `license-signing`, `package-signing`, `plugin-signing`, `release-signing`. Rotation supported via `kid` (key id) in signed payloads; runtime embeds a public key set.
- Full audit of every Studio publish and license action.

**Built (P3-01)** — `apps/control-api` (Express, `/cp/v1`) and `apps/control-web` (Next.js, the vendor console), contracts in `@nexus/control-contracts` (vendor-only: never imported by runtime code).
- **Database**: `nexus_control`, own drizzle schema (`apps/control-api/src/db/schema.ts`) and migrations (`apps/control-api/migrations`, `pnpm --filter @nexus/control-api db:migrate` as the owner). The app connects as `nexus_api` (data privileges, no DDL); `audit_log` is append-only for it. P3-01 tables: `vendor_users` (role, status, sealed TOTP secret, lockout counters, standard audit columns), `vendor_sessions` (token hashes, stage `full|mfa|enroll`), `vendor_recovery_codes` (keyed HMAC), `audit_log`. No tenant_id/RLS: the vendor is the only tenant.
- **MFA is mandatory**: the password step never signs in — it answers `{stage: 'mfa'}` (enter a code) or, while MFA isn't set up, `{stage: 'enroll'}`; an `enroll` session may only call `GET /auth/me`, `POST /auth/mfa/setup|enable`, `POST /auth/logout` (else 403 `MFA_SETUP_REQUIRED`). Enabling MFA returns the recovery codes and the full session. There is no route that turns MFA off. The first Owner is created with `vendor:create-owner` (temporary password; MFA, then a password change, at first sign-in).
- **Sessions & keys**: cookies `cp_session` (HttpOnly) / `cp_csrf`, SameSite=Strict, separate from the runtime's; idle 30 min / absolute 12 h; MFA secrets sealed with `CP_AUTH_SECRET_KEY` (its own key, never the runtime's); lockout after 5 wrong passwords **or codes**; 10/min/IP on login/verify/enable; optional `CP_IP_ALLOWLIST` (IPs/CIDRs) answers 403 to everyone else.
- **Vendor roles** are bundles of permission keys in `@nexus/control-contracts` (`VENDOR_PERMISSIONS`, `VENDOR_ROLE_PERMISSIONS`): Owner = all; Admin = all but `cp.vendor_user.write`; Consultant = read of clients/instances/catalog/subscriptions/packages/releases/monitoring + every `studio.*`; Support = clients/instances/licenses/monitoring read + `cp.support.*`; Finance = clients/instances read, `cp.subscription.*`, `cp.license.read`, `cp.audit.read`. Routes check keys with `requirePermission(key)`; pending sessions hold no keys.
- **Console**: sign-in, code step (or recovery code), enrolment (QR + key + code → save recovery codes), forced password change, shell (sidebar by permission), overview, account security (new recovery codes, password). EN/BN, keyboard, responsive, axe-checked.
