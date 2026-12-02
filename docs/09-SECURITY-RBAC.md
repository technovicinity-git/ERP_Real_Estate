# 09 — Security & Access Control

## 1. Authentication
- Username/email + password (argon2id; min 10 chars; breached-password check optional offline list).
  - Implemented in `@nexus/core-auth` (`hashPassword`/`verifyPassword`, `@node-rs/argon2`). Parameters: the OWASP argon2id baseline m = 19 MiB, t = 2, p = 1, stored in each hash, so they can be raised later without breaking old hashes. Length is counted in characters (Bangla counts per character), 10–256.
  - The seeded admin (06 §1.1) has `must_change_password`. The initial password comes from `SEED_ADMIN_PASSWORD`, or is generated (20 characters, no look-alikes) and printed once; re-seeding never resets it.
- Optional TOTP MFA per user; mandatory for roles flagged `requireMfa` (e.g. Super Admin, Accountant approvers).
- Sessions: server-side session table, opaque token in HttpOnly cookie; idle timeout 30 min (setting), absolute 12h; revoke all sessions on password change.
  - Implemented (P1-02, `apps/erp-api/src/auth`): `sessions` stores SHA-256 of the session and CSRF tokens; `last_seen_at` refreshed at most once a minute; expired/revoked sessions answer `SESSION_EXPIRED`. Password change revokes the user's other sessions and rotates the current one. Settings: `AUTH_IDLE_TIMEOUT_MIN`, `AUTH_ABSOLUTE_TIMEOUT_H`.
  - CSRF: double-submit cookie + per-session synchronizer token (07 §4.1).
  - Login rate limit: 10/min per client IP, counted in Valkey (`AUTH_LOGIN_RATE_PER_MIN`); `TRUST_PROXY` decides which proxy's `X-Forwarded-For` gives the IP.
- Account lockout: 5 failed attempts → 15 min lock; audit log entries.
  - Implemented: `users.failed_login_count` / `locked_until` (temporary; `status = 'locked'` is the administrator's lock). Each failure audits `login_failed`, the lock `lockout`; success resets the counter. **Unknown names lock the same way** (counter in Valkey), and wrong password vs unknown name get identical answers and timing (a dummy argon2 verify) — so the login form doesn't reveal which accounts exist. Settings: `AUTH_MAX_FAILED`, `AUTH_LOCK_MIN`.
  - Audit actions written by auth: `login`, `login_failed`, `lockout`, `logout`, `password_change` (`audit_log`, append-only).
- Password reset via email/SMS OTP (6 digits, 10 min, single use).
- API keys for integrations: hashed, scoped, expirable.

### 1.1 Member users (portal)
- `users.kind = 'member'` (group-housing members; real-estate customers with `customer_portal`). Same login, sessions, lockout and password policy as staff.
- Members hold only the **portal permission set** (`gh.portal.*`, data scope `self`); staff permissions can't be granted to a member user (the admin UI and the API refuse).
- After sign-in members land in `/portal`; office routes return 403 for them. Every portal endpoint filters by the member's own `party_id`/member id **in the query** (scope `self`), never by an id from the request.
- Invited from the member record: an e-mail/SMS link sets the first password; counted against the license's member-user limit, not named staff users.
- SSO (Google/Microsoft) — later, as plugin.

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

## 3. Segregation of duties (configurable checks)
In addition to role-level SoD rules (§2.7), record-level checks:
- Creator of a voucher cannot approve it (setting).
- Collection cancellation requires different user than receiver.
- Discount approval by higher role than booking creator.

## 4. Data protection
- TLS everywhere (Caddy auto HTTPS on VPS).
- The app connects to PostgreSQL as `nexus_api`: not a table owner, not a superuser, `NOBYPASSRLS`, no DDL rights — so tenant RLS always applies and a compromised app can't alter the schema (06 §1).
- Secrets (SMTP, SMS, SSLCommerz) encrypted at rest with AES-256-GCM using a key from env/volume (`APP_ENC_KEY`), not in DB.
- PII (NID, phone) masked wherever the role's field access is `mask` (§2.4).
- File downloads via short-lived signed URLs, permission-checked.
- Backups encrypted (age/gpg) when sent offsite.
- Data export for client always available (their right).

## 5. Application security checklist
- Zod validation on all inputs; output serialization through schemas.
- Parameterized SQL only; identifier whitelist for dynamic metadata SQL.
- Helmet headers, strict CSP on erp-web; no inline scripts in print templates.
- Rate limiting (Redis), request size limits, upload type/size checks, antivirus scan optional (ClamAV container).
- CSRF protection for cookie sessions.
- Dependency scanning (`pnpm audit`, Renovate), SAST (Semgrep) in CI, container scan (Trivy).
- Security headers tested in E2E.
- Pen-test before first production client.

## 6. Audit
- `audit_log` append-only, partitioned; app DB role has no UPDATE/DELETE on it.
- Logged: auth events, CRUD with diff, transitions, approvals, prints of financial docs, exports, settings changes, license events, package installs.
- Retention: 7 years default (setting) — financial records requirement.
- UI: per-record "History" tab, admin audit viewer.

## 7. Vendor access to client instances
- Vendor support has **no standing access**. Client admin generates a time-limited support access token (e.g. 24h) from System page; all actions by support user are tagged and audited.
