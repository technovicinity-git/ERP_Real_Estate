# 09 — Security & Access Control

## 1. Authentication
- Username/email + password (argon2id; min 10 chars; breached-password check optional offline list).
  - Implemented in `@nexus/core-auth` (`hashPassword`/`verifyPassword`, `@node-rs/argon2`). Parameters: the OWASP argon2id baseline m = 19 MiB, t = 2, p = 1, stored in each hash, so they can be raised later without breaking old hashes. Length is counted in characters (Bangla counts per character), 10–256.
  - The seeded admin (06 §1.1) has `must_change_password`. The initial password comes from `SEED_ADMIN_PASSWORD`, or is generated (20 characters, no look-alikes) and printed once; re-seeding never resets it.
- Optional TOTP MFA per user; mandatory for roles flagged `requireMfa` (e.g. Super Admin, Accountant approvers).
  - Implemented (P1-03, `@nexus/core-auth` totp/secret-box/otp, `apps/erp-api/src/auth/mfa.ts`): RFC 6238 (SHA-1, 6 digits, 30 s, ±1 step), implemented on `node:crypto` and tested against the RFC vectors. Each accepted step is stored (`users.mfa_last_step`), so a code can't be replayed. The secret is encrypted at rest with AES-256-GCM under `AUTH_SECRET_KEY`, bound to the user id. Setup shows a QR code (`otpauth://` URI) and the key for manual entry; a code confirms it.
  - **Recovery codes**: 10 one-time codes (`xxxxx-xxxxx`, no look-alike characters, ~49 bits), shown once on enabling or regenerating, stored as HMAC-SHA256 under the server key (`user_recovery_codes`). They sign in, or turn MFA off, when the phone is lost.
  - **Sign-in**: password → pending session (`stage = 'mfa'`, 5 min) → code. Wrong codes count toward the same lockout as wrong passwords (the counter is only reset when the code is right), so a stolen password doesn't allow guessing codes.
  - Enabling or disabling MFA signs out the user's other sessions. Disabling needs the password and a code. Wrong answers from a signed-in session are limited (5 / 15 min → 429).
  - `roles.require_mfa` is stored (seeded true for Super Admin) but **not enforced yet**: enforcement (forced enrollment) arrives with the RBAC engine (P1-04). An administrator's "reset a user's MFA" comes with the access-control UI (P1-04b).
  - Audit actions: `mfa_enabled`, `mfa_disabled`, `mfa_failed`, `mfa_recovery_used`, `mfa_recovery_regenerated` (and `login` with `{mfa: totp|recovery}`).
- Sessions: server-side session table, opaque token in HttpOnly cookie; idle timeout 30 min (setting), absolute 12h; revoke all sessions on password change.
  - Implemented (P1-02, `apps/erp-api/src/auth`): `sessions` stores SHA-256 of the session and CSRF tokens; `last_seen_at` refreshed at most once a minute; expired/revoked sessions answer `SESSION_EXPIRED`. Password change revokes the user's other sessions and rotates the current one. Settings: `AUTH_IDLE_TIMEOUT_MIN`, `AUTH_ABSOLUTE_TIMEOUT_H`.
  - CSRF: double-submit cookie + per-session synchronizer token (07 §4.1).
  - Login rate limit: 10/min per client IP, counted in Valkey (`AUTH_LOGIN_RATE_PER_MIN`); `TRUST_PROXY` decides which proxy's `X-Forwarded-For` gives the IP.
- Account lockout: 5 failed attempts → 15 min lock; audit log entries.
  - Implemented: `users.failed_login_count` / `locked_until` (temporary; `status = 'locked'` is the administrator's lock). Each failure audits `login_failed`, the lock `lockout`; success resets the counter. **Unknown names lock the same way** (counter in Valkey), and wrong password vs unknown name get identical answers and timing (a dummy argon2 verify) — so the login form doesn't reveal which accounts exist. Settings: `AUTH_MAX_FAILED`, `AUTH_LOCK_MIN`.
  - Audit actions written by auth: `login`, `login_failed`, `lockout`, `logout`, `password_change` (`audit_log`, append-only).
- Password reset via email/SMS OTP (6 digits, 10 min, single use).
  - Implemented (P1-03, `apps/erp-api/src/auth/password-reset.ts`): **e-mail only** for now (SMS with the SMS gateway task). The code is stored as HMAC-SHA256 under `AUTH_SECRET_KEY` (`password_reset_codes`) so a leaked table can't be brute-forced; 5 wrong tries burn it; a new request replaces the old code. Requesting never reveals whether an address has an account (same 202, e-mail sent after the response); limits 5 / 15 min per IP and 3 / hour per address. A reset ends every session, clears the lockout, and doesn't sign in.
  - E-mail goes out directly from erp-api over SMTP (`SMTP_*`, `MAIL_FROM`; Mailpit in dev) through a `Mailer` interface; delivery moves to the worker/outbox later without changing callers. **Since P1-10** the reset e-mail is the template `core.password_reset` (wording editable by the client), sent at once through the client's e-mail provider (server SMTP as fallback) and recorded in the message log. An SMTP outage doesn't affect sign-in (startup check only, not readiness).
  - Audit actions: `password_reset_requested`, `password_reset`.
- API keys for integrations: hashed, scoped, expirable.

### 1.1 Member users (portal)
- `users.kind = 'member'` (group-housing members; real-estate customers with `customer_portal`). Same login, sessions, lockout and password policy as staff.
- Members hold only the **portal permission set** (`gh.portal.*`, data scope `self`); staff permissions can't be granted to a member user (the admin UI and the API refuse).
- After sign-in members land in `/portal`; office routes return 403 for them. Every portal endpoint filters by the member's own `party_id`/member id **in the query** (scope `self`), never by an id from the request.
- Invited from the member record: an e-mail/SMS link sets the first password; counted against the license's member-user limit, not named staff users.
- SSO (Google/Microsoft) — later, as plugin.
- **Built (P5b-12):** `users.kind` / `users.party_id` (migration 0021); the session carries the kind and the RBAC loader gives a member's party to the `self` scope. The session guard answers 403 (`portal_only`) to a member on any route outside `/auth/*` and `/group-housing/portal/*` — so even a wrongly configured role can't open office data. Members get the system role `member_portal` (the six `gh.portal.*` keys, scope `self`) when invited from the member record (`gh.member.update`); the invitation is a 32-byte random token, stored as a keyed HMAC, single use, 7 days, that sets the first password (`POST /auth/invitation/accept`, public, rate-limited; it ends the user's sessions). After sign-in members land in `/portal` (web), and an office page sends them back there. Still open: the admin UI refusing staff roles on member users (the route guard already blocks them), the license's member-user limit, OTP login (decided: phone + password now).

### 1.2 Vendor users (Control Plane, P3-01)
Separate accounts, database and keys (04 §7). MFA is mandatory — set up at the first sign-in and never turned off by the user; sessions idle 30 min / absolute 12 h; lockout counts wrong passwords and codes together; optional IP allowlist. Vendor roles are bundles of permission keys (`@nexus/control-contracts`), checked by key only.

## 2. Authorization model (fully admin-controllable RBAC)

The **client Super Admin** controls access completely from the ERP admin panel: they create roles, tick permissions, set data scope, field access, amount limits and approval rights, and assign them to users. No code or vendor involvement is needed. The vendor only decides **which features exist** in that ERP (see `04-MASTER-CONTROL-PLANE.md §3.3`); RBAC then controls **who can do what** inside those features.

```
Feature selection (vendor, Master ERP, signed license)   → what EXISTS in this ERP
        ↓  permission catalog is generated only from enabled features
RBAC (client admin, ERP admin panel)                     → WHO can do WHAT, on WHICH records/fields
```

### 2.1 Permission catalog (auto-generated)
- Every module/feature manifest declares its permissions. The runtime builds the **permission catalog** at boot from **enabled features only**. If HRM is deselected, no HRM permissions, menus, screens or reports appear anywhere, including the role editor.
- Custom entities made in Studio automatically get standard permissions (`x.<entity>.read|create|update|delete|export|print`).
- Key format: `<prefix>.<entity>.<action>`, e.g. `re.collection.create`. `<prefix>` is the module's `permissionPrefix` from its manifest: `core_admin`→`core`, `accounting`→`acc`, `real_estate`→`re`, `crm`→`crm`, `purchase`→`pur`, `inventory`→`inv`, `sales`→`sal`, `hr_payroll`→`hr`, `bd_compliance`→`bd`, `payments_sslcommerz`→`pay`, `reports`→`rpt`, custom entities→`x`, control-plane Studio→`studio` (vendor users only, 04 §1); vendor-locked platform keys use `system`. Permission lists for CRM, purchase, inventory, sales, BD compliance and payments are written when their build phase starts.
- Standard actions: `read, create, update, delete, export, import, print, approve, post, cancel, reopen` + module actions (`re.unit.block`, `re.schedule.reschedule`, `acc.period.lock`, `hr.payroll.run`).
- Non-entity resources are also permissions: `menu.<key>`, `form.<key>`, `view.<key>`, `report.<key>`, `dashboard.<key>`, `print.<template_key>`, `setting.<module>`, `wf.<workflow>.<transition>`.
- **Metadata never references role keys**: forms, views, workflows (transitions and approvers), reports, menus and dashboards reference these permission keys, so client role edits can't break vendor metadata.
- Catalog entries carry: label EN/BN, group (module → entity), description, `risk: low|medium|high` (high = shown highlighted, e.g. delete, post, cancel, period lock), `supportsScope`, `supportsLimit`.

### 2.2 Roles
- Admin can **create, clone, rename, deactivate, delete (if unused)** roles.
- Vendor ships **role templates** in the config package (Sales Executive, Collection Officer, Accountant, Project Manager, HR Officer, Management, Auditor/Read-only) — named bundles of permission keys. Clients use them as-is or clone and edit. Package updates never overwrite a client-edited role; new template permissions are offered as "suggested additions".
- Built-in `Super Admin` role: all permissions, cannot be edited or deleted; system ensures **at least one active Super Admin** always exists.
- **Vendor-locked permissions** (few): e.g. `system.license.view_keys`, `system.package.apply`. These can't be granted by clients.

### 2.3 What a role grants (per permission)
| Setting | Example |
|---|---|
| **Allow** (checkbox) | `re.booking.create` ✓ |
| **Data scope** | `own` / `team` (my subordinates via `users.manager_user_id`) / `branch` / `project` / `company` / `all`; `self` = records that belong to the signed-in member (portal, §1.1) |
| **Conditions** (optional, JSONLogic) | can edit booking only while `status = draft` |
| **Amount limit** (optional) | approve discount up to 200,000 BDT; cancel collection up to 50,000 BDT; post voucher up to 1,000,000 BDT |
| **Time window** (optional) | allowed only 9:00–20:00, or only within N days of document date (back-date control) |

### 2.4 Field-level access (per role, per entity)
Each field: `hidden` / `read` / `edit`. Example: Sales Executive sees `unit.total_price` but `unit.cost_price` is hidden; only Accounts can edit `collection.deposit_account`. Also **PII masking** (`mask`): NID/phone shown as `*****1234`. Masking is the **only** PII mechanism (no separate `pii.read` permission); fields with `sensitive: true` default to `mask` for new roles.
Enforced in the API (unreadable fields stripped, `FIELD_FORBIDDEN` on writes, excluded from exports/reports/prints) and reflected in the UI.

### 2.5 Users
- A user can have **multiple roles**; roles can be assigned **per company** (Accountant in Company A, Viewer in Company B).
- **Data assignments**: companies, branches, projects, warehouses, departments the user belongs to (used by scopes).
- **User-level overrides**: grant or deny one permission directly to a user, with optional expiry (e.g. temporary access during audit).
- **Delegation**: user delegates their approvals/roles to another user for a date range (leave cover); audited.
- **Effective rule**: union of all role grants → explicit **deny overrides win** → widest scope among grants applies → lowest restriction on limits (highest limit) among grants → vendor-locked removed.
- **No role switcher** (decided with the group-housing feature review): a user does not "act as" one role at a time; access is always the union above. Admins check another person's view with "view as user" (§2.6). Roles are never checked by name (AGENTS rule 12).

### 2.6 Admin UI (ERP → Admin → Access Control)
1. **Roles list**: users count, last changed, clone, deactivate.
2. **Permission matrix editor**: tree Module → Entity rows × Action columns with checkboxes; scope dropdown and limit inputs inline; "select all in module"; search; high-risk highlighted; compare with template.
3. **Field access tab**: per entity grid Field × (Hidden/Read/Edit/Mask).
4. **Menus, reports, dashboards, print templates tab**: checkboxes.
5. **Workflow/approval tab**: which transitions and approval steps this role can act on, with amount limits.
6. **Users tab**: assign roles per company, data assignments, overrides, delegation, force MFA, sessions (revoke).
7. **Effective permissions viewer**: pick a user → see exactly what they can do and **why** (which role/override granted or denied it).
8. **"View as user"** preview (read-only simulation, audited) to check what a user sees.
9. **Role comparison** (two roles side by side) and **export/import roles** (JSON/XLSX) between companies or from staging.
10. **Change history** for every role/user permission change (who, when, before/after).

### 2.7 Guardrails
- Cannot remove own last admin access; cannot delete the last Super Admin.
- **Segregation-of-duties (SoD) rules** (configurable list): warn or block when one role/user holds conflicting permissions, e.g. `acc.voucher.create` + `acc.voucher.approve`, `re.collection.create` + `re.collection.cancel`.
- High-risk permission grants can require a second admin's approval (setting).
- Changes take effect immediately (cache invalidated; active sessions refresh permissions on next request).

### 2.8 Evaluation (in `packages/core-auth`)
```ts
can(ctx, 're.collection.create', { amount?, record? })   // checks allow + conditions + limit + time window
scopeFilter(ctx, 're.sale.read') → SQL predicate          // row-level, injected by repository
fieldAccess(ctx, entity) → { hidden, read, edit, mask }   // field-level
canTransition(ctx, workflowKey, transitionKey, record)
```
- Effective permission set compiled per (user, company) and cached in Redis; invalidated on any role/user/assignment change (pub/sub to all API instances).
- Enforced in **API middleware, repository, report engine, print engine, export and worker jobs** — UI hiding is only convenience.
- Combined with tenant RLS (see §2 of 06).

### 2.8.1 Built in P1-04b and P1-04c (admin UI)
- **Built:** Users (list with row scope + field masking, create with temporary password, edit, activate/deactivate, unlock, sign out everywhere, companies), roles list (create, clone, activate/deactivate, delete if unused), permission matrix (scope per row, limits, high-risk highlight, select all, search), menus/reports tab, field access grid, role holders, user roles per company, overrides, effective-permissions viewer with reasons, SoD rules (warn/block), change history (from `audit_log`). Guards: last active Super Admin, no changes to your own roles/denies/deactivation. Wireframe: `docs/wireframes/core-access-control.md`.
- **Built in P1-04c:**
  - **View as user** (§2.6 #8): a session mode, not a copy of the user. For `AUTH_VIEW_AS_MIN` (30) minutes the administrator's own session reads as the user — `/auth/me`, menus, companies (theirs that the administrator shares), row scope and field masking — and every write, export and print is refused (`VIEW_AS_READ_ONLY`). A banner on every page says so, with Stop. Start, stop and expiry are audited (`view_as`). **Coverage rule**: an administrator may only view as someone whose access they hold themselves in every shared company — each key with a scope at least as wide (a manager's `team` covers a subordinate's `own`/`team`), a limit at least as high, no extra restriction, field access at least as open (`isCoveredBy` in `@nexus/core-auth`); re-checked on every request (`VIEW_AS_ENDED`). So view-as never shows more than the administrator could see.
  - **Role comparison** (two roles side by side, differences only) and **export/import** as JSON or Excel (`exceljs`): import previews the differences and the keys left out (not in this ERP, vendor-locked), then creates a new role or replaces a non-system one, with every check of an edit.
  - **Time-window and condition editors** in the matrix (per grant: hours, weekdays, back-dating; condition rows "field · operator · value", all/any). Conditions are stored and validated now but **fail closed until the rules engine (P2-02)**; the editor says so.
  - **Delegation** (user tab: given and received, create, revoke) and **data assignments** (project/warehouse/department pickers from module providers; until a module registers one, the kind is shown as not available; `real_estate` registers projects — open, not closed — when loaded, P5-01). **Branch access** per company on the Companies tab.
  - **Second-admin approval** (§2.7): setting `rbac.highRiskApproval` (on needs ≥ 2 approvers; off is itself approved). A high-risk widening — role permissions, role import, giving a role, allow override, delegation — is held in `rbac_change_log`; another administrator with `core.rbac.approve` approves (the call is replayed with every check; a role changed since → stale) or rejects with a reason; the requester may withdraw. Screen: Admin → Access approvals.
  - New keys: `core.role.export`, `core.role.import`, `core.rbac.approve`, `core.rbac.delegate`, `menu.admin.approvals`; `core.rbac.view_as` is high risk.
- **Still open:** self-service delegation from one's own profile; compare with role templates (needs config packages); member/portal view-as; real project/warehouse/department targets (their modules).

### 2.9 Implementation (P1-04)
- **Catalog**: each module declares its permissions in `modules/<x>/src/manifest.ts` (`defineModule`, `entityPermissions`, `menuPermissions` from `@nexus/core-metadata`): key, EN/BN label (standard actions get patterned labels: "View units" / "ইউনিট দেখা"), `risk`, `supportsScope`, `supportsLimit`, `portal`; features own keys via `owns.permissions` globs. `buildPermissionCatalog(manifests, license)` keeps enabled modules/features only (`readonly` data mode → read/export/print). Until the signed license (P3-05) a development provider enables everything. Declared now: core_admin, accounting, real_estate, group_housing, reports, and the CRM menu key; other modules add theirs in their build phase.
- **Scope semantics**: `own` = the row's owner/`created_by` is me · `team` = me + everyone below me through `manager_user_id`, recursively · `branch` = `user_company_access.branch_ids` of this company (null = all branches → same as `company`) · `project` = my `user_data_assignments` of kind project · `company` = the current company · `all` = every company I can access · `self` = my party (portal; only portal permissions, which only allow `self`). Across grants the widest wins (`all` > `company` > the rest, `team` ⊇ `own`); different narrow scopes combine with OR. `scopeFilter` returns a structured predicate; `@nexus/db` `scopeToSql(predicate, columns)` turns it into SQL and throws if the table lacks a needed column (a scope is never silently ignored).
- **`can`**: any grant of the key that passes (1) its conditions — JSONLogic through an injected evaluator; **without one (until P2-02) a conditional grant never passes**, (2) its amount limit — Decimal comparison, the limit itself is allowed; **a limited grant without an amount fails** (`ignoreLimits` only to show/hide UI), (3) its time window — hours/weekdays in Asia/Dhaka, `from > to` wraps midnight, `maxBackdateDays` needs the document date. The result names the granting role/override/delegation (for the effective-permissions viewer).
- **Effective set**: roles assigned in this company or with `company_id` null; inactive/deleted roles ignored; allow overrides (default scope `company`) and delegations inside their dates add grants (`approvals` delegations pass only `*.approve` and `wf.*` keys; a delegate never inherits super admin); expired overrides ignored; **deny overrides remove the key for everyone, super admins included**; vendor-locked and catalog-unknown keys (deselected features) removed. Super admin = every grantable catalog key, scope `all`, no limits.
- **Field access**: per entity (`re.unit`), every role that grants something on the entity contributes a level per field (no rule = `edit`); the most permissive wins (edit > read > mask > hidden); an entity no role touches is hidden. `applyFieldAccess(rows, access)` is the single function the API, exports, reports and print data use: hidden fields removed, `mask` → `*****1234`, custom fields as `cf.<name>`. `assertWritable` → `FIELD_FORBIDDEN` listing every field.
- **Cache**: compiled JSON in Valkey under `rbac:<tenant>:v<generation>:<user>:<company>` (≤ 10 min, and never past the next override expiry or delegation boundary) plus an in-process LRU (≤ 60 s). Every write through `RbacAdminService` (one transaction, `rbac_change` audit with before/after) increments the tenant's generation and publishes `rbac:changed`; all instances drop their copies, so the next request sees the change. Valkey down → computed from the database every time (correct, uncached).
- **Guardrails enforced by `RbacAdminService`**: system roles (Super Admin) can't be edited, cloned or deleted; a role in use can't be deleted; the last active Super Admin can't be unassigned; vendor-locked/unknown keys, `self` on non-portal keys, non-`self` on portal keys, limits on keys without `supportsLimit` and duplicate keys are refused. SoD rules came with P1-04b; high-risk second approval and `rbac_change_log` with P1-04c.

## 3. Segregation of duties (configurable checks)
In addition to role-level SoD rules (§2.7), record-level checks:
- Creator of a voucher cannot approve it (setting).
- Collection cancellation requires different user than receiver.
- Discount approval by higher role than booking creator.

## 4. Data protection
- TLS everywhere (Caddy auto HTTPS on VPS).
- The app connects to PostgreSQL as `nexus_api`: not a table owner, not a superuser, `NOBYPASSRLS`, no DDL rights — so tenant RLS always applies and a compromised app can't alter the schema (06 §1). The migration runner marks `texticlike` (`ILIKE`) LEAKPROOF so search indexes work under RLS (P9-09). This lets PostgreSQL test the pattern before the tenant policy. That is safe: the function has no side effects, and its only errors come from the pattern the user typed, never from row data.
- Secrets (SMTP, SMS, SSLCommerz) encrypted at rest with AES-256-GCM using a key from env/volume (`APP_ENC_KEY`), not in DB.
  - **Built (P1-10), decided 2026-12-04:** no separate `APP_ENC_KEY` — the key is derived from the installation's `AUTH_SECRET_KEY` (HMAC, purpose `nexus:integrations:v1`), so there is one secret to keep. Provider secrets are sealed with the tenant and provider id as additional data (a value copied to another provider does not open), are **write-only** in the API (only "saved: yes/no"), are masked in provider answers and errors, and appear in the audit log only as a fingerprint (`redactColumns`). The worker needs the same `AUTH_SECRET_KEY` to deliver.
- PII (NID, phone) masked wherever the role's field access is `mask` (§2.4).
- File downloads via short-lived signed URLs, permission-checked. **Built (P1-08):** a file is visible only through a record its viewer may read (the record's `read` key and row scope, registered per entity in the `RecordAccessRegistry`; unknown entities are refused) or to its uploader before it is attached; links last 5 minutes, are HMAC-signed (key derived from `AUTH_SECRET_KEY`) and bound to the user; every download is audited.
- Backups encrypted (age/gpg) when sent offsite.
- Data export for client always available (their right).

### 4.1 Public lead capture keys (P5-05)
`POST /public/crm/leads` has no session: it takes an `X-Api-Key` created on CRM ▸ Lead capture keys (`crm.capture_key.create`). The key (`nxl_<8-char prefix>_<43 random base64url chars>`, 256 bits) is shown once; only its SHA-256 hash and prefix are stored, so a lost key is replaced and switched off, never recovered. Requests are rate-limited per IP (10/min) and per key (120/min) through the shared counters; a key can only create leads in its own company, and a lead created by a capture is audited with the key prefix (a duplicate becomes an activity on the existing lead).

### 4.2 Money-posting requests (P5-10)
Money receipts take an `Idempotency-Key` (07 §1): the key is stored with the receipt (unique per company) and a hash of the request; a retry returns the saved receipt, another request with the same key is refused, concurrent ones are serialised. Hand allocation of a receipt needs `re.collection.allocate`; cancelling one `re.collection.cancel`; clearing and bouncing cheques stay with the cheque register's own keys (`acc.cheque.*`). Vouchers posted by a module are reversed only from their document (`reverse_at_source`), so a receipt and its accounting can't drift apart.

### 4.3 After-sale approvals (P5-11, P5-12)
Asking and approving are separate keys: waivers (`re.waiver.create` + `wf.waiver.apply` / approver `re.schedule.waive`), cancellations (`re.cancellation.create` + `wf.cancellation.approve` / approver `re.cancellation.approve`; paying refunds `re.cancellation.refund`), transfers (`re.transfer.create` + `wf.transfer.approve` / approver `re.sale.transfer`), handover with dues open (`wf.handover.complete` / approver `re.handover.approve`). Approval re-checks the facts (a cancellation whose money changed meanwhile is refused).

### 4.4 Commissions and construction (P5-13, P5-14)
Commission rules: `re.commission.create/update`; viewing commissions `re.commission.read`; paying an earned stage `re.commission.approve` (commissions themselves are made only by the server). Construction (feature `real_estate.construction`): `re.construction.read`, recording progress `re.construction.create` (it can date customers' milestone dues), the budget `re.construction.update` (its editor also needs an accounting key that lists accounts).

### 4.6 Reminders and sales prints (P5-17)
`re.sale.remind` sends a customer the payment reminder from Sale 360 (SMS, audited in the message log). Printing needs `print.<template>` and read access to the record: `print.allotment_letter` (booking), `print.sale_agreement`, `print.customer_statement` (sale), `print.handover_letter` (handover). The default automations notify by permission: a booking waiting for approval goes to the holders of `re.booking.approve` (explicit grants in the company; not super-admins, not the requester) — the notice only links to the record, which the API still guards.

### 4.5 Rental and reports (P5-15, P5-16)
Rental (feature `real_estate.rental`): `re.lease.read`, drafting `re.lease.create`, editing a draft, activating, billing and ending `re.lease.update`, deleting a draft `re.lease.delete`, receiving rent `re.lease.collect`, cancelling a rent receipt `re.lease.cancel` (risk medium). Reports: each needs its own `report.<key>`; a report reading a vendor view declares the permission whose **row scope** applies (`source.scope.permission`, e.g. `re.sale.read` for the sales register, `re.lease.read` for the rent roll) and the view's project column, so a project-scoped user sees only their projects' rows; scope kinds the view has no column for match nothing (fail closed). Entity-based reports now also apply the entity's declared `scopeFields` (project/branch). The `re.report.*` keys stay for the coded report screens.

### 4.7 Fund books and group housing (P5b-01 … P5b-06)
Planning, funding and execution (P5b-07 … P5b-09): `gh.plan.read`, `gh.plan.edit`, `gh.plan.submit`, `gh.plan.approve`, `gh.installment_plan.derive`, `gh.deposit.read`, `gh.deposit.create`, `gh.deposit.cancel`, `gh.reconcile.run`, `gh.task.read|create|update`, `gh.task.fund` (risk high), `gh.expense.create|delete`, `gh.overrun.approve`. Every joint-account screen and action also needs access to the project's fund book (403 `no_book_access`), so a user who may plan a project doesn't see its money unless granted the book; the daily reconciliation runs as the system.
Defaults & replacement, lottery & allocation (P5b-10, P5b-11): `gh.replacement.read|create|update|delete`, `gh.replacement.submit`, `gh.replacement.approve` (risk high), `gh.settlement.update` (pay refunds), `gh.transfer_checklist.complete`, `gh.lottery.read` (draws and the verification report), `gh.lottery.prepare` (draw, commit), `gh.lottery.draw` (run, reveal; risk high), `gh.lottery.redraw` (risk high), `gh.allocation.read|update` (handover), `gh.closure.read|update` (sign-off, close). Menus `menu.gh.replacement`, `menu.gh.allocation`. The lottery seed never leaves the server before the reveal (only its hash); posting actions also need the fund book; prints `print.gh_settlement_statement`, `print.gh_allotment_letter`.
Reports and overview (P5b-13): rows of every `gh.*` report are scoped by `gh.report.read` (project scope); `report.gh.*`, `dashboard.gh.company_home`, menus `menu.gh.overview` and `menu.gh.reports`, print `print.gh_deposit_receipt`. Notices go to holders of permission keys (`gh.replacement.approve`, `gh.reconcile.run`, `gh.task.fund`) or the project manager — never a role name.

### 4.8 Inventory (P6-01, P6-02)
Keys: `inv.item.*` (items and categories), `inv.uom.*`, `inv.warehouse.*`, `inv.opening.*`, `inv.stock.read|export|print` (the stock card; rows of `inv.stock_balance` / `inv.stock_ledger` are scoped by it), workflow keys `wf.stock_opening.post` and `wf.stock_opening.cancel`, menus `menu.inv.items|warehouses|openings|reports|categories|uoms`. The stock ledger is append-only in the database (trigger), so even a direct SQL write can't change past movements; opening stock posts and reverses inside one transaction with its voucher.
Fund books are companies of kind `fund`: staff see one only when granted access to that company (the opening user is granted it); members never see books. Inter-book transfers: `acc.inter_book_transfer.read`, `.create`, `.approve` (risk high; the drafter can never approve their own transfer, whatever their permissions), `.cancel`. Group housing: `gh.land.*`, `gh.land_unit.reserve` / `.release`, `gh.member.*` (create = the registration screen), `gh.group.*` (update = the Group builder), `gh.group_decision.*` plus `record` / `approve` (the workflow transitions also check `wf.group_decision.<transition>`), `gh.roster.*` (read-only list; rows come from approved stay decisions). Land unit sales: `gh.unit_sale.read`, `.create` (the one-step sale; "Register and sell units" also needs `gh.member.create`), `.collect` (receive a payment), `.cancel` (risk high: cancel a receipt or a sale without payments). Group projects: `gh.project.read|create|update|delete` (create also opens the project's joint account; the creating user is granted that fund book), requirements under `gh.project.*`; committees `gh.committee.*` with the workflow transitions `wf.committee_registration.register|dissolve`. Receipts print with `print.gh_unit_sale_receipt`. Menus: `menu.acc.inter_book_transfers`, `menu.gh.lands|members|groups|decisions|roster|unit_sales|projects|unassigned|committees`.

### 4.9 Purchase (P6-03)
Keys: `pur.requisition.*` (+ `approve`), `pur.quotation.*`, `pur.comparison.*` (+ `approve`), `pur.order.*` (+ `approve`, `approve_high` — risk high); workflow transitions `wf.pur_requisition.submit|close|cancel`, `wf.pur_comparison.submit|cancel`, `wf.pur_order.submit|close|cancel`; menus `menu.pur.requisitions|quotations|comparisons|orders`. Approval steps reference only these keys (amount thresholds are settings); the requester never approves their own document.
P6-04: `pur.grn.*` (goods receipts), `pur.bill.*` (+ `approve`, `approve_variance` — risk high: bills priced above the order); transitions `wf.pur_grn.post|cancel`, `wf.pur_bill.submit|cancel`; menus `menu.pur.receipts`, `menu.pur.bills`. The order's receiving card needs `pur.order.read`; making a receipt `pur.grn.create`, a bill `pur.bill.create`; the bill's match `pur.bill.read`. The variance step applies only when a line is priced above the tolerance (a setting) — no role names.
P6-06 (feature `purchase.work_orders`): `pur.work_order.*` (+ `approve`, risk high), `pur.contractor_advance.*`, `pur.running_bill.*` (+ `approve`, risk high); transitions `wf.pur_work_order.submit|complete|release|cancel`, `wf.pur_contractor_advance.post|cancel`, `wf.pur_running_bill.submit|cancel`; menus `menu.pur.work_orders`, `menu.pur.contractor_advances`, `menu.pur.running_bills`. The work order card needs `pur.work_order.read`; making a running bill `pur.running_bill.create`, an advance `pur.contractor_advance.create`; the measurement `pur.running_bill.read`. Work orders and running bills are approved by someone other than who submitted them.

P6-05: `inv.issue.*`, `inv.transfer.*`, `inv.adjustment.*` (+ `approve`, risk high), `inv.count.*` (+ `approve`, risk high); transitions `wf.stock_issue.post|cancel`, `wf.stock_transfer.post|cancel`, `wf.stock_adjustment.submit|cancel`, `wf.stock_count.submit|cancel`; menus `menu.inv.issues|transfers|adjustments|counts`. Loading a count needs `inv.count.update`. Adjustments and counts are approved by someone other than who submitted them (the workflow engine refuses self-approval); posting values every move under row locks, and the stock ledger stays append-only.

P6-07: reports are `report.<key>` — `report.inv.project_consumption`, `report.inv.reorder`, `report.inv.valuation`, `report.pur.requisition_status`, `report.pur.order_register`, `report.pur.pending_deliveries`, `report.pur.price_history`, `report.pur.price_summary`, `report.pur.contractor_bills` (feature `purchase.work_orders`), `report.pur.site_receipts`; their rows are limited by the scope of `inv.stock.read`, `pur.requisition.read`, `pur.order.read`, `pur.work_order.read` or `pur.grn.read`; menu `menu.pur.reports`.

### 4.10 HR (P7-01 to P7-05)
Keys: `hr.department.*`, `hr.designation.*`, `hr.grade.*`, `hr.shift.*`, `hr.employee.*` (+ `import`), `hr.event.*` (+ `approve`, risk high), `hr.holiday.*`; feature `hr_payroll.leave`: `hr.leave_type.*`, `hr.leave.*` (+ `approve`, + `adjust` risk high), menus `menu.hr.leaves`, `menu.hr.leave_types`; feature `hr_payroll.attendance`: `hr.attendance.*` (+ `import`, + `approve` for corrections), `hr.attendance_adjustment.*`, menus `menu.hr.attendance`, `menu.hr.attendance_adjustments`, `menu.hr.attendance_import`; feature `hr_payroll.payroll`: `hr.salary_component.*`, `hr.salary_structure.*`, `hr.salary.*` (+ `approve`, risk high), menus `menu.hr.salary_components`, `menu.hr.salary_structures`, `menu.hr.salaries`; P7-05: `hr.payroll_run.*` (`create` also computes, `update` adjusts and leaves out, + `approve`, + `approve_high` risk high for runs above the approval limit), `hr.payslip.read`, `hr.loan.*` (+ `approve`, risk high), `hr.tax_slab.*` (also investment declarations), menus `menu.hr.payroll_runs`, `menu.hr.loans`, `menu.hr.tax_slabs`, `menu.hr.tax_declarations`; feature `hr_payroll.payroll.pf`: `hr.pf.*` (the PF ledger). Transitions `wf.hr_employee_event.submit|cancel`, `wf.hr_leave.submit|cancel`, `wf.hr_attendance_adjustment.submit|cancel`, `wf.hr_employee_salary.submit|cancel`, `wf.hr_payroll_run.submit|reopen|post|pay|cancel` (paying also needs `wf.hr_payroll_run.pay` to set the payment), `wf.hr_loan.submit|close|cancel`. Posting goes through the accounting service: no `acc.voucher.post` needed. Salary records are protected by their own keys (no field access needed). The requester never approves their own event or leave (workflow rule). Sensitive employee fields (DOB, NID, TIN, bank account, gross salary) use field access, keyed by the permission entity `hr.employee` — e.g. `PUT /admin/roles/:id/field-access {rules:[{entity:'hr.employee', field:'nid', access:'hidden'}]}`; no extra permission key.

### 4.11 Sales — general (P7-06)
Keys: `sal.price_list.*`, `sal.invoice.*`, `sal.credit_note.*` (+ `approve`, + `allocate`), `sal.receipt.*` (+ `allocate`), `sal.statement.read|print`, menus `menu.sal.invoices`, `menu.sal.receipts`, `menu.sal.credit_notes`, `menu.sal.price_lists`, `menu.sal.statement`, `menu.sal.reports`, reports `report.sal.register`, `report.sal.receivables_aging`, `report.sal.vat_output`; feature `sales.quotations`: `sal.quotation.*`, `menu.sal.quotations`. Transitions `wf.sal_quotation.send|accept|reject|invoice|cancel`, `wf.sal_invoice.post|cancel`, `wf.sal_credit_note.submit|cancel`, `wf.sal_receipt.post|cancel`. Posting goes through the accounting service (no `acc.voucher.post` needed). The requester never approves their own credit note (workflow rule).

### 4.12 BD compliance (P8-01, P8-03)
Keys: `bd.vat_rate.*` (`read` also opens Tax setup; `create` loads the standard rates), `bd.withholding_rate.*`, `bd.tax_profile.*`, `bd.withholding.read` (the register; no write keys — the system writes it), `bd.tax_deposit.*`, `bd.certificate.*`, menus `menu.bd.setup`, `menu.bd.vat_rates`, `menu.bd.withholding_rates`, `menu.bd.tax_profiles`, `menu.bd.withholdings`, `menu.bd.tax_deposits`, `menu.bd.certificates`, reports `report.bd.withholding_register`, `report.bd.withholding_payable`. Transitions `wf.bd_tax_deposit.post|cancel`, `wf.bd_certificate.issue|cancel`. Posting goes through the accounting service.

### 4.13 Online payments (P8-04, P8-05)
Keys: `pay.gateway.read|update` (the store password is write-only), `pay.link.read|update|send` (`send` makes links, risk medium), `pay.transaction.read|check`, `pay.settlement.read|update|import` (`import` posts settlements, risk high), menus `menu.pay.new_link`, `menu.pay.links`, `menu.pay.transactions`, `menu.pay.settlements`, `menu.pay.settlement_import`, `menu.pay.gateway`. Transitions `wf.pay_link.cancel`, `wf.pay_settlement.cancel`. The public pay endpoints need no sign-in: a link is reached only by its 256-bit token (hash stored), the result by the 24-character tran_id; rate limited per IP; money is received only after the gateway's validation API confirms the payment.

## 5. Application security checklist
- Zod validation on all inputs; output serialization through schemas.
- Parameterized SQL only; identifier whitelist for dynamic metadata SQL.
- Helmet headers, strict CSP on erp-web; no inline scripts in print templates.
- Rate limiting (Redis), request size limits, upload type/size checks, antivirus scan optional (ClamAV container). **Built (P1-08):** size limit while streaming, type allow-list checked against the content's first bytes (no HTML/SVG/executables), safe file names, optional ClamAV (own clamd client; `FILES_REQUIRE_SCAN` to refuse unscanned uploads), 30 uploads per user per minute.
- CSRF protection for cookie sessions.
- Dependency scanning (`pnpm audit`, Renovate), SAST (Semgrep) in CI, container scan (Trivy).
- Security headers tested in E2E.
- Pen-test before first production client.

### 5.1 Built (P9-08): security pass
- **Response headers.** Both APIs use `securityHeaders()` from server-kit: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Cross-Origin-Resource-Policy: same-origin`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`, and no `X-Powered-By`. The proxy (Caddy) adds `Strict-Transport-Security: max-age=31536000` (no `includeSubDomains`: the client's other subdomains are not ours to commit) and, where the app set none, `Permissions-Policy` (camera, microphone, geolocation, payment off), `Cross-Origin-Opener-Policy: same-origin`, nosniff, `X-Frame-Options` and `Referrer-Policy`; it removes `Server`.
- **CSP on the web apps** (erp-web, control-web; production builds only, so `next dev` keeps working): `default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, images from self, data: and blob:, fonts from self and data:, `frame-src 'none'`. Scripts allow `'unsafe-inline'` because statically rendered Next.js pages carry inline bootstrap scripts without nonces; per-request nonces would make every page dynamic. The risk stays low: there is no `dangerouslySetInnerHTML` or other HTML injection path in the apps (Semgrep checks it), and `connect-src 'self'` stops data leaving to another origin.
- **API rate limit per user.** After sign-in every erp-api request counts against `API_RATE_PER_MIN` (default 600 a minute, 10 to 100,000) per **user**, not per IP, because an office behind one NAT address shares an IP. Over the limit: 429 `RATE_LIMITED` with `Retry-After`. The earlier limits stay (sign-in, MFA, forgot password, uploads, public lead and payment endpoints).
- **Code fixes from the scans.** AES-GCM decryption fixes the tag length at 16 bytes (sealed secrets, backup copies). The SMS gateway's response path reads own properties only and builds headers on a prototype-free object, so a crafted answer or header name cannot reach `__proto__`. Bank-reconciliation cheque matching puts only the cheque number's digits into its pattern (no regular-expression injection or ReDoS from imported data).
- **Dependencies.** handlebars 4.7.10 (template-compile injection advisories, critical); overrides for unzipper 0.12.5 (zip slip, via exceljs, whose streaming reader we don't use) and minimatch 11.0.10 (build only). No HIGH/CRITICAL advisory remains (`pnpm audit`); the moderates left are in build, Storybook and test tools, plus exceljs's `uuid` 8 (the bug needs a caller-supplied buffer; exceljs passes none).
- **Supply chain.** pnpm refuses versions younger than 7 days (`minimumReleaseAge`; a newer urgent fix is listed in `minimumReleaseAgeExclude` with its advisory), packages whose publishing trust drops (`trustPolicy: no-downgrade`) and git or tarball sub-dependencies (`blockExoticSubdeps`). `@vercel/blob`, pulled in by javascript-obfuscator only for its paid cloud mode (which uploads code to obfuscator.io), is replaced by a local stub that refuses every call (`tools/stubs`). GitHub Actions are pinned to commit SHAs.
- **Images.** Runtime images moved to Debian 13 distroless: no HIGH/CRITICAL findings. The worker applies Debian updates at build, drops the X server and npm (its bundled `tar` had 22 HIGH advisories). Its findings went from 158 to 68, and none of the 68 has a published fix: Debian 13 base and Chromium dependencies (util-linux and its libraries, systemd/udev libraries, libxml2, sqlite, expat, CUPS client, X11 client libraries, ncurses, perl-base, acl). erp-api, erp-web and agent have none. They are accepted for now: Chromium renders only our own print templates (no scripts, no remote content), the worker takes no network input and runs as `node` with a read-only root. The release scan fails as soon as a fix exists, and the image is rebuilt.
- **Scans.** Semgrep: no ERROR left; reviewed warnings are annotated with reasons. Trivy: Dockerfile and secrets clean. Pen-test before the first production client is still open.

## 6. Audit
- `audit_log` append-only, partitioned; app DB role has no UPDATE/DELETE on it.
- Logged: auth events, CRUD with diff, transitions, approvals, prints of financial docs, exports, settings changes, license events, package installs.
- Retention: 7 years default (setting) — financial records requirement.
- UI: per-record "History" tab, admin audit viewer.
- **Built (P1-06):** monthly partitions (06 §2 `audit_log`), kept 3 months ahead automatically, with a default partition so an audit write never fails; the app role can only INSERT/SELECT through the parent (no UPDATE/DELETE/TRUNCATE, no direct partition access) and a trigger stops even the owner. Viewer API `GET /admin/audit-log` (`core.audit.read`, 07 §4.6) limited by the data scope: `own` = rows the caller acted in, `company` = the current company's rows, `all` = everything (company-less rows such as sign-ins only with `all`). Not yet: the viewer screen, export (`core.audit.export`), retention purge.

## 7. Vendor access to client instances
- Vendor support has **no standing access**. Client admin generates a time-limited support access token (e.g. 24h) from System page; all actions by support user are tagged and audited.
