# 07 — API Specification (ERP Runtime)

Base URL: `/api/v1`. JSON only. All schemas defined with Zod in `packages/contracts` and exported as OpenAPI 3.1 (via `zod-to-openapi`) at `/api/v1/openapi.json` (admin-only in production).

## 1. Conventions
| Topic | Rule |
|---|---|
| Auth | Session cookie (`HttpOnly`, `Secure`, `SameSite=Lax`) for web; `Authorization: Bearer <api_key>` for integrations |
| Base URL | `/api/v1`, **same origin** as the web app: the browser never calls another host, so the session cookie needs no CORS. Production: Caddy routes `/api/*` to erp-api; dev: erp-web's `next.config.ts` rewrites `/api/*` to `ERP_API_URL` (default `http://localhost:4000`) |
| CSRF | Double-submit for cookie auth: the server sets a readable (non-`HttpOnly`) cookie `nexus_csrf`; the client copies it into header `X-CSRF-Token` on every POST/PUT/PATCH/DELETE (`@nexus/api-client` does this). Cookie issue + verification: P1-02 |
| Company context | Header `X-Company-Id` is **authoritative per request** (must be in user's allowed companies; lets browser tabs work in different companies); if absent → user's default company |
| Locale | `Accept-Language: en|bn` |
| IDs | UUID strings |
| Money | strings (`"125000.00"`) to avoid float issues; always the currency's scale (2 for BDT); rounding is **half-up** (away from zero on .5). Schemas: `MoneyString` numeric(18,2), `RateString` (18,6), `QuantityString` (18,4) in `@nexus/contracts` |
| Dates | `YYYY-MM-DD` for business dates (real calendar dates only); ISO-8601 UTC (`…Z`) for timestamps |
| Pagination | `?page=1&pageSize=50` (default 50, max 200) → `{ data, meta: { page, pageSize, total, totalCapped? } }` (entity lists count at most the page plus 10,000 rows; past that `total` is a lower bound and `totalCapped: true`, P9-09); cursor pagination for ledgers/audit: `?cursor=&limit=` → `{ data, meta: { nextCursor } }` (`null` on the last page) |
| Filtering | `?filter=` URL-encoded JSON Filter (see §3) |
| Sorting | `?sort=-created_at,doc_no` (`-` = descending; max 5 fields, no duplicates) |
| Field selection | `?fields=id,doc_no,customer.name` |
| Concurrency | Updates require `version`; mismatch → 409 `VERSION_CONFLICT` with detail `{path: "version", code: "stale", message: "currentVersion=<n>"}` (06 §1.2) |
| Idempotency | `Idempotency-Key` header on POST actions that post money (collections, payments) |
| Rate limit | 300 req/min/user default; login 10/min/IP |
| Request id | Every response has `X-Request-Id` (`req_<32 hex>`), also the `requestId` in error bodies and logs. A safe incoming `X-Request-Id` (`^[A-Za-z0-9_-]{8,64}$`, e.g. from the proxy) is reused. The web client shows it as the error reference for unexpected errors (14 §6); for a non-JSON error (e.g. a proxy 502 page) it takes the header value |
| Request body | JSON, max 1 MB (control-api `POST /releases`, which carries every module manifest: 8 MB). Malformed JSON → 400 `BAD_REQUEST` "Malformed JSON body"; too large → 400 `BAD_REQUEST` "Request body too large". Validation paths: body fields plain (`lines[1].amount`), others prefixed (`query.pageSize`, `params.id`) |

## 2. Error format
```json
{ "error": { "code": "VALIDATION_FAILED", "message": "Some fields are invalid",
  "details": [{ "path": "schedule[2].amount", "code": "too_small", "message": "Must be > 0" }],
  "requestId": "req_01J..." } }
```
`details` is present for field-level errors; `rule` (e.g. `"period_locked"`) only for `BUSINESS_RULE`. Unexpected errors are always returned as `INTERNAL` with a generic message — internals never reach the client. Types: `AppError`, `ErrorResponseSchema` in `@nexus/contracts`.
| HTTP | Codes |
|---|---|
| 400 | `VALIDATION_FAILED`, `BAD_REQUEST` |
| 401 | `UNAUTHENTICATED`, `SESSION_EXPIRED`, `MFA_REQUIRED` (password accepted, second factor due — P1-03) |
| 402 | `LICENSE_READONLY`, `MODULE_NOT_LICENSED`, `LIMIT_REACHED` |
| 402 (license, P3-05) | `LICENSE_READONLY` — the license is read-only or invalid (details: the reasons); `LIMIT_REACHED` — e.g. named users at the licensed limit |
| 403 | `FORBIDDEN`, `FIELD_FORBIDDEN`, `ACCOUNT_LOCKED` (with `Retry-After`), `PASSWORD_CHANGE_REQUIRED`, `MFA_SETUP_REQUIRED` (vendor console only: mandatory MFA not set up yet) |
| 404 | `NOT_FOUND` |
| 409 | `VERSION_CONFLICT`, `DUPLICATE`, `INVALID_STATE` (workflow), `UNIT_NOT_AVAILABLE` |
| 422 | `BUSINESS_RULE` (with `rule` key, e.g. `period_locked`) |
| 429 | `RATE_LIMITED` (with `Retry-After`) — besides the per-route limits, every signed-in erp-api request counts against `API_RATE_PER_MIN` per user, default 600 (P9-08) |
| 503 | `MAINTENANCE` — the ERP is being updated; sent by the proxy with `Retry-After: 60` while the app is stopped (P9-06) |
| 500 | `INTERNAL` |

## 3. Filter language
```json
{ "and": [
  { "field": "status", "op": "in", "value": ["available","held"] },
  { "field": "project_id", "op": "eq", "value": "..." },
  { "field": "cf.facing", "op": "eq", "value": "south" },
  { "or": [ { "field": "size_sft", "op": "gte", "value": 1200 }, { "field": "unit_type", "op": "eq", "value": "duplex" } ] }
]}
```
Ops and their `value`:
| Op | Value |
|---|---|
| `eq, ne, gt, gte, lt, lte`, `contains` (multiselect) | one scalar (string, number or boolean; money as a string) |
| `in, nin` | non-empty array of scalars (max 500) |
| `like, ilike` | non-empty string |
| `between` | `[from, to]` |
| `is_null, not_null` | none (omit `value`) |
| `date_rel` | `today, yesterday, this_week, last_week, this_month, last_month, this_quarter, last_quarter, this_year, last_year, last_7_days, last_30_days, last_90_days` |

Field paths: `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$` — snake_case, relational paths (`customer.name`, `cf.facing`) one level deep. Each node is exactly one of a condition, `{ "and": [...] }` or `{ "or": [...] }` (non-empty; no extra keys). Limits: nesting depth ≤ 5, ≤ 50 conditions, raw JSON ≤ 10,000 characters. Invalid JSON or oversize → 400 `BAD_REQUEST`; invalid filter → 400 `VALIDATION_FAILED` with `details`. `@nexus/contracts` checks syntax (`FilterSchema`, `parseFilterParam`); field existence and read permission are checked against metadata and RBAC by the API.

## 4. Endpoint groups

### 4.1 Auth & session
```
POST /auth/login                 {username, password} → {mfaRequired:false, user, mustChangePassword} | {mfaRequired:true}
POST /auth/mfa/verify            {code} | {recoveryCode}  → same as a signed-in login
POST /auth/mfa/setup             → {secret, otpauthUri}
POST /auth/mfa/enable            {code} → {recoveryCodes[10]}
POST /auth/mfa/recovery-codes    {code} → {recoveryCodes[10]}
POST /auth/mfa/disable           {password, code}
POST /auth/logout
POST /auth/password/change
POST /auth/password/forgot       {email} → 202 (e-mail OTP; SMS with the SMS gateway task)
POST /auth/password/reset        {email, code, newPassword} → 204
GET  /auth/me                    → user, roles, companies, permissions, locale
POST /auth/switch-company        {companyId}  → sets the user's default company only
GET  /auth/csrf                  → 204, sets the pre-login `nexus_csrf` cookie (P1-02)
POST /auth/invitation/accept     {token, password} → {username} — public, rate-limited; sets an invited member's first password (P5b-12; 400 when the link expired or was used)
```
`user.kind` is `staff` or `member` (P5b-12). A member's session reaches only `/auth/*` and `/group-housing/portal/*`; every other route answers 403 (rule `portal_only`).

**Implemented (P1-02)** — schemas in `@nexus/contracts` (`LoginRequestSchema`, `LoginResponseSchema`, `MeResponseSchema`, `ChangePasswordRequestSchema`, `SwitchCompanyRequestSchema`); responses are parsed through them before sending, so only contract fields leave the API.
- **Cookies**: `nexus_session` = opaque 32-byte token (HttpOnly, SameSite=Lax, Secure in production, `expires` = absolute session end); `nexus_csrf` = readable CSRF token, same attributes minus HttpOnly. Only SHA-256 hashes of both are stored.
- **CSRF**: unsafe methods need `X-CSRF-Token` = the `nexus_csrf` cookie (double-submit) **and**, with a session, the session's own token (synchronizer: a cookie planted by a sibling sub-domain is not enough). The login page first calls `GET /auth/csrf`; login itself is CSRF-checked. Failure → 403 `FORBIDDEN`.
- **Login**: `username` = username or e-mail (case-insensitive). Wrong password and unknown name answer the same 401 `UNAUTHENTICATED` "Invalid username or password". Locked → 403 `ACCOUNT_LOCKED` + `Retry-After` (seconds). Disabled account (only told with the right password) → 403 `FORBIDDEN`. More than 10 attempts/min from one IP → 429 `RATE_LIMITED` + `Retry-After`. 200 → `{ user, mustChangePassword }` + both cookies.
- **Every other `/api/v1` route needs the session**: no/unknown cookie → 401 `UNAUTHENTICATED`; idle > 30 min, past 12 h, or revoked → 401 `SESSION_EXPIRED` (cookies cleared). With `must_change_password`, everything except `GET /auth/me`, `POST /auth/logout`, `POST /auth/password/change` → 403 `PASSWORD_CHANGE_REQUIRED`.
- **`X-Company-Id`** must be one of the user's companies (else 403 `FORBIDDEN`); without it the user's default company applies.
- **`/auth/me`** → `{ user, isSuperAdmin, roles[{key,name}], companies[{id,code,name,isDefault,branchIds}], defaultCompanyId, permissions[], mfa{enabled, recoveryCodesRemaining}, session{expiresAt, idleTimeoutMinutes} }`. `permissions` are the effective keys **in the request's company** (`X-Company-Id`, else the default): sorted, vendor-locked and denied keys removed, super admin = every grantable catalog key (P1-04). The web client refetches `/auth/me` on a company switch. Routes guard with `requirePermission(key)` → 403 `FORBIDDEN`.
- **Password change** → 204: checks the current password (400 on `currentPassword`) and the policy (400 on `newPassword`, also when equal to the current one); revokes the user's other sessions; this browser gets new cookies.
- **Logout** → 204 (idempotent), cookies cleared.

**Implemented (P1-03)** — MFA and password reset (09 §1). Schemas: `MfaVerifyRequestSchema`, `MfaSetupResponseSchema`, `MfaEnableRequestSchema`, `RecoveryCodesResponseSchema`, `RegenerateRecoveryCodesRequestSchema`, `MfaDisableRequestSchema`, `ForgotPasswordRequestSchema`, `ResetPasswordRequestSchema`; `LoginResponseSchema` is a union on `mfaRequired`; `/auth/me` adds `user.mfaEnabled` and `mfa {enabled, recoveryCodesRemaining}`.
- **Sign-in with MFA**: the right password for a user with MFA answers `{ mfaRequired: true }` and sets a **pending session** (same cookies, `stage = 'mfa'`, 5 minutes). It may only call `POST /auth/mfa/verify` and `POST /auth/logout`; everything else → 401 `MFA_REQUIRED`. `verify` takes `{code}` (6 digits; ±30 s; a step is accepted once) or `{recoveryCode}` (case, spaces and dash ignored; single use). Success → 200 like a login, the pending session is replaced by a new one (new cookies). Wrong code → 400 `VALIDATION_FAILED` on `code`/`recoveryCode`, counted toward the account lockout together with wrong passwords; the lock → 403 `ACCOUNT_LOCKED` + `Retry-After`, pending session ended, cookies cleared. Already signed in → 409 `INVALID_STATE`. Login, verify and reset share the 10/min/IP rate limit.
- **Setup** (signed in): `setup` creates a new secret (stored encrypted, not active yet; 409 `INVALID_STATE` when MFA is already on); `enable {code}` turns MFA on, returns 10 recovery codes **once** and signs out the user's other sessions; `recovery-codes {code}` replaces them; `disable {password, code}` (code = TOTP or recovery code) turns MFA off and signs out other sessions — 204. Wrong answers → 400 on `password`/`code`; after 5 in 15 min → 429 `RATE_LIMITED` + `Retry-After`. Enable/disable while in the other state → 409 `INVALID_STATE`.
- **Forgot** (public, CSRF double-submit) → **202 with no body, always** — the same answer whether or not an account uses the address; the e-mail (user's language) is sent after the response. 5 requests / 15 min per IP and 3 / hour per address → 429 `RATE_LIMITED`. Only active accounts with that e-mail get a code; a new code replaces the previous one.
- **Reset** (public) → 204. An unknown address, wrong, expired (10 min), used or burnt (5 wrong tries) code all answer the same 400 `VALIDATION_FAILED` on `code`; a weak password → 400 on `newPassword` (checked first, the code stays usable). Success ends **every** session of the user, clears the lockout and `must_change_password`; it does not sign in (MFA still applies).

### 4.2 Metadata
```
GET /meta/bootstrap              → menus, entities summary, translations hash, feature flags, license status (ETag)
GET /meta/entities/:key          → effective EntityDefinition (filtered by user's field permissions)
GET /meta/forms/:entity?mode=edit&recordId=   → resolved form for user/record
GET /meta/views/:entity          → available views (+ user's saved views)
GET /meta/translations/:locale
POST/PUT/DELETE /meta/user-views/:id      (personal views only)
```

**Implemented (P2-08)** — `apps/erp-api/src/meta`, `src/settings`; contracts `@nexus/contracts` `meta.ts`.
- **ETag**: `/meta/bootstrap`, `/meta/entities/:key`, `/meta/forms/:entity` (without `recordId`) and `/meta/translations/:locale` send a weak ETag = hash of (effective metadata version, the user's compiled permissions, locale); `If-None-Match` with it → **304**. `Cache-Control: private, no-cache`.
- **Bootstrap** → `{version, packageVersion, menu, entities, featureFlags, modules, translations}`: the menu filtered by `menu.<item>` and relabelled with the locale's translation overrides (`menu.<key>`); entities the user can read (child entities left out) with `can.create/update/delete/export/import` (false for read-only data); feature flag values in force; loaded modules with their mode.
- **Entity** → the effective definition minus fields the user can't see, `fieldAccess` per field (`edit/read/mask`; read-only data → `read`), `can`, `children` (child entity definitions of table fields) and the entity's `workflow`. No read permission → 403.
- **Form** `?mode=create|edit|view&recordId=` → `{form, generated}`: forms whose `permission` the user holds first, then `when` matching the record, then the plain one; none → a **generated** form (all fields, 2 columns, child tables below; empty `columns` in a child-table item = all child fields). Items of hidden fields and empty sections/tabs are removed; actions whose permission the user lacks too.
- **Views** → `{views, saved}`: views open to the user (`view.<key>`) or a generated one, columns/filters cut to visible fields; plus the user's saved views. **Saved views** `POST /meta/user-views {entity, name, definition, isDefault}` (≤ 50 per list, unique name → 409 `DUPLICATE`), `PUT /meta/user-views/:id {version, …}` (stale → 409), `DELETE` — only the owner's (others' → 404).
- **Client settings** `GET /admin/settings` → per module the user holds `setting.<module>` for: every setting with `value`, `source` (`client` / `package` / `default`), `vendorLocked`, `readonly`, `editable`, `version`, and the module's feature flags. `PUT /admin/settings/:key {value, version?}` (`flag:<key>` for flags): type/options/min/max checked (400), vendor-locked → 403, read-only feature → 402, lock version required once set (409), `value: null` resets to the package/default value; audited. Expressions read the values in force as `settings.*`.

### 4.3 Generic entity CRUD (all metadata entities)
```
GET    /e/:entity                 list (filter/sort/page/fields)
GET    /e/:entity/:id             read (with children: ?include=lines,attachments)
POST   /e/:entity                 create (draft for transactional docs)
PATCH  /e/:entity/:id             update {version, ...changes}
DELETE /e/:entity/:id             soft delete (if allowed by workflow state)
POST   /e/:entity/:id/restore
POST   /e/:entity/:id/transition  {transition, comment?}  → workflow
GET    /e/:entity/:id/history     audit + workflow history
GET    /e/:entity/:id/attachments / POST (multipart)
POST   /e/:entity/:id/comments
GET    /e/:entity/lookup?q=       → [{id, title, subtitle}] for lookup fields
POST   /e/:entity/import          (XLSX/CSV, async job) → jobId
GET    /e/:entity/export?format=xlsx&filter=  (async if > 5k rows)
POST   /e/:entity/bulk            {action, ids[]}
```
Module services can register **hooks** for generic CRUD on their entities (beforeCreate, validate, afterCreate...), so module rules apply even through the generic API.

**Implemented (P2-07)** — `apps/erp-api/src/entities`, `@nexus/db` `dynamicRepository` + `compileFilter`; contracts in `@nexus/contracts` `entities.ts`. `:entity` is the entity key (`hr_payroll.employee`, `x.site_visit`).
- **Records** are flat: system fields (`id, version, created_at, created_by, updated_at, updated_by, company_id`, `deleted_at`) plus every field by key — custom fields (`cf`) appear like columns; money/decimal as exact strings at their scale, ints as numbers, dates `YYYY-MM-DD`. `GET /e/:entity/:id` includes child tables (`include=none` skips them). List/get also return `titles` (`{ <lookup field>: { <id>: <title> } }`).
- **List**: `page`, `pageSize` (≤ 200), `filter` (07 §3; paths `field`, `cf.key`, `lookup_field.field` one level; `date_rel` weeks start Saturday), `sort` (same paths, nulls last, then id; a required column sorts in index order, so `desc` puts empty values first, and it has none), `q` (ilike over `searchFields`), `includeDeleted`. Unknown, hidden or computed fields → 400 `VALIDATION_FAILED`. Every value is a bind parameter cast to the field type; cf paths use the indexed expression.
- **Permissions**: `<permissionsKey>.read|create|update|delete` (`write` = create + update, as modules declare it) with the row scope; field access: hidden fields are left out (and can't be filtered or sorted), masked ones masked (the same `applyFieldAccess`), writing a non-editable field → 403 `FIELD_FORBIDDEN`. View-as sessions can't write.
- **Licensing**: an entity of a deselected module/feature → 402 `MODULE_NOT_LICENSED`; read-only data (deselected with data kept) → writes 402 `LICENSE_READONLY`.
- **Writes**: unknown fields and system fields → 400; each value checked per type (formats, options, precision — money ≤ 2 places, min/max/length/pattern, real dates, e-mail/phone/URL/NID); lookups must point at an existing record (`not_found`); static `readOnly` fields refused; computed fields (formula/rollup) ignored if echoed. Defaults (literal or expression), formulas (Decimal, stored on base tables, computed on read for custom tables), `required`/`readOnly`/`hidden` conditions and `validation.custom` are evaluated **on the server** with the 03 §4.1 variables. Child tables: rows are validated against the child entity; replace semantics (row with `id` updates, without inserts, missing is soft-deleted — dropped rows first, so a re-sent row may take a unique value a dropped one held). Rollups (sum/count/min/max/avg) are computed from live child rows. An entity with `numberSeries` gets its `doc_no` (else title field) from the number series engine in the same transaction. Module hooks (`beforeCreate/Update/Delete`, `after…`) run in the transaction and see the request's child table rows (`children`, by table field key; a table the request leaves out is absent) before they are written; a declared but unregistered hook is a 500 (never silently skipped). A database check or module trigger refusing a row answers 422 `check_violation`. Every write: repository audit row + `core.record.changed` outbox event (`{entity, id, action, changed[], depth}`).
- **Update** `PATCH {version, …changes}` → stale 409 `VERSION_CONFLICT`; nothing changed → no write. **Delete** `?version=` soft delete, refused (409 `INVALID_STATE`) when the record's workflow state is not editable; **restore** `POST …/restore {version}` (needs `delete`). **History** `GET …/history` (audit rows with diffs, newest first). **Lookup** `GET /e/:entity/lookup?q&limit` → `{data: [{id, title, subtitle}]}`. **Comments** `GET|POST /e/:entity/:id/comments`, `DELETE …/comments/:commentId?version=` (readers comment; authors delete their own). **Attachments** (P1-08 routes) work for every metadata entity through the same keys and scope.

- **Import** (P2-17, `apps/erp-api/src/imports`, worker `@nexus/engine` `importJobHandler`): upload the file first (`POST /files`, CSV or XLSX, ≤ 50,000 rows), then `POST /e/:entity/import/preview {fileId}` → `{headers, sample (5 rows), totalRows, suggested: {header: fieldKey|null}, fields: [{key, label, type, required}]}` (suggestions match key or EN/BN label, case and spacing ignored) and `POST /e/:entity/import {fileId, mapping: {header: fieldKey}}` → **202** `{jobId}`; follow `GET /jobs/:id` (progress; `result {total, imported, failed}`; `resultFileId` = the error workbook). Needs `<pk>.import` **and** the create key; only fields the user may **edit** can be mapped (computed fields, child tables, files, JSON never); unknown column, unknown field, a field mapped twice or a required field without a column → 400 with `mapping.*` details; another user's file → 404; not CSV/XLSX or unreadable → 400. Entities with server hooks refuse imports (422 `BUSINESS_RULE` `import_not_supported`); bootstrap/meta `can.import` already accounts for all of this. The job checks each row with the API's rules (types, options, conditional required, custom validation, defaults, formulas), resolves lookups by the target's id, title or search fields, issues document numbers, inserts 500 rows per transaction with a savepoint per row (a duplicate fails only its row), writes the audit row and `core.record.changed` for each record. Rejected rows go to `<entity>-import-errors.xlsx`: the row number, the original cells, the reasons.

### 4.4 Workflow & approvals
```
GET  /approvals?status=pending
POST /approvals/:id/approve      {comment}
POST /approvals/:id/reject       {comment}
POST /approvals/delegations      {toUserId, from, to}
```

### 4.5 Print & reports
```
GET  /print/templates?entity=
POST /print                      {template, entity, recordId, locale} → {jobId} or PDF stream if fast
GET  /reports                    list available
POST /reports/:key/run           {params, format: json|xlsx|pdf|csv} → data or jobId
POST /reports/:key/schedule      {cron, params, recipients}
GET  /dashboards/:key            → widget data
# Built (P2-16): GET /dashboards (those the user holds dashboard.<key> for); GET /dashboards/:key?from&to → {label, refreshSeconds, range, widgets[{key, type, title, layout, link, report, columns, rows, chart, value, previous, format, error}]} — widgets whose report the user can't run are left out; a failing widget carries `error` and the others still load; KPI `value` = exact total of its value column, `previous` = the previous period or the same period last year (`compareTo`).
GET  /jobs/:id                   → {status, progress, resultFileId, error}
GET  /files/:id                  (signed, permission-checked download)
```

**Implemented (P1-08)** — files and attachments (`apps/erp-api/src/files`, `@nexus/core-files`):

| Route | Permission | Notes |
|---|---|---|
| `POST /files?name=<file name>` | `core.file.upload` | Body = the **raw file** (not multipart), `Content-Type` = its type. ≤ `FILES_MAX_MB` (25) — checked from `Content-Length` and while streaming → 400 `too_big`; the type must be allowed (PDF, PNG, JPEG, GIF, WebP, docx/xlsx/pptx, CSV, text) **and** match the content's first bytes → 400 `type_not_allowed` / `type_mismatch` / `empty`; HTML, SVG and executables never pass. Antivirus when configured: infected → 422 `BUSINESS_RULE` `rule: "infected"` (nothing stored, audited); `FILES_REQUIRE_SCAN` without a scanner → 409 `scanner_unavailable`. 30 uploads / user / minute. → 201 `{file}` |
| `GET /files/:id` · `POST /files/:id/link {disposition: attachment\|inline}` | the file's records | Visible to someone who may **read a record the file is attached to** (the entity's `read` key + row scope), or to its uploader before it is attached; otherwise 404. The link is valid 5 minutes and bound to the user: `{url, expiresAt}` |
| `GET /files/:id/content?exp&d&u&sig` | the signature | Public route (works in `<img src>`, new tabs); tampered/expired → 403. Streams with `Content-Disposition` (RFC 5987 name), `nosniff`, `CSP: sandbox`, `Cache-Control: private, no-store`; audited (`export`, entity `file`) |
| `GET`/`POST /e/:entity/:id/attachments` · `DELETE /e/:entity/:id/attachments/:attachmentId?version=` | the record's `read` / `update` key + row scope | Attach `{fileId, category?, note?, supersedesId?, revisionNote?}` → 201; `supersedesId` makes the next revision (one successor only → 409 `DUPLICATE`). List = each document's current revision with its `history`. Detach = soft delete with the lock version (stale → 409). Unknown entity / record out of reach → 404 |

```
```

### 4.6 Admin (client super admin)
```
/admin/users, /admin/companies, /admin/branches,
# Access control (see 09 §2)
GET    /admin/rbac/catalog                         permission tree (enabled features only)
GET|POST /admin/rbac/roles                         list / create (optionally {cloneFrom})
GET|PATCH|DELETE /admin/rbac/roles/:id             incl. permissions[], fieldAccess[], resources
GET    /admin/rbac/roles/:id/compare/:otherId
POST   /admin/rbac/roles/import  |  GET /admin/rbac/roles/export
PUT    /admin/users/:id/roles                      [{roleId, companyId?}]
PUT    /admin/users/:id/assignments                projects/branches/warehouses/departments
POST|DELETE /admin/users/:id/overrides             allow/deny with expiry
POST   /admin/delegations
GET    /admin/users/:id/effective-permissions      with "granted by" explanation
POST   /auth/view-as                               read-only simulation session (audited, P1-04c)
GET|POST|PATCH /admin/rbac/sod-rules
GET    /admin/rbac/history
GET    /admin/features                             enabled features & data modes (read-only for client)
/admin/number-series (P1-09 — see below), /admin/settings,
/admin/audit-log, /admin/license (status, limits, last heartbeat),
/admin/system (version, package version, backups status, check-updates)
/admin/integrations/* (P1-10 — see below; SSLCommerz with its module), /admin/message-templates, /admin/message-log
```

**Implemented (P1-10)** — notifications, the client's providers, message templates and the message log (`apps/erp-api/src/messaging`, `src/notifications`, `@nexus/core-messaging`, 08 core-admin):

| Route | Permission | Notes |
|---|---|---|
| `GET /notifications?unread&cursor&limit` · `GET /notifications/unread-count` · `POST /notifications/read {ids}\|{all: true}` | signed in | Own notifications only (others' ids are ignored); `{items, nextCursor, unread}`; title/body `{en, bn}` |
| `GET /admin/integrations/presets` | `core.integration.read` | Ready-made settings: e-mail (Gmail, Microsoft 365, Zoho, SES, Brevo, SendGrid, Mailgun, cPanel, custom) and SMS (SSL Wireless, BulkSMSBD, Alpha SMS, Green Web, MiM SMS, Twilio, Infobip, custom); `verify: true` = from public docs, check with the provider |
| `GET /admin/integrations/providers?channel` · `GET …/providers/:id` | `core.integration.read` | `{items, emailFallback}`; secrets only as `{name: {set}}` — never values |
| `POST /admin/integrations/providers` · `PATCH …/:id` · `DELETE …/:id?version=` | `core.integration.update` (high) | `{channel, name, preset?, config, secrets?, priority?, enabled?}`; config validated per kind (SMTP / HTTP gateway) → 400 with `config.<field>` paths; secrets write-only (value replaces, `null` clears, absent/'' keeps); audited without secrets |
| `POST /admin/integrations/providers/:id/test {to}` | `core.integration.update` | Sends `core.test_message` now through that provider only; logged; → `{ok, status, error, response (≤ 500 chars, secrets masked), providerRef, durationMs, messageId}` |
| `GET /admin/message-templates` · `POST /admin/message-templates/preview` | `core.integration.read` | Each module template with its variables and per channel/language the wording in use (`custom`, `defaultBody`, `version`); preview → `{subject, text, problems[{field, code, value}], sms: {encoding, characters, parts}}` |
| `PUT /admin/message-templates/:key/:channel/:locale {subject?, body, version?}` · `DELETE …?version=` | `core.integration.update` | Save the client's wording (declared variables and formats only → 400 `unknown_variable` / `unknown_format` / `malformed_placeholder`; replacing needs `version`) · reset to default; audited |
| `GET /admin/message-log?channel&status&q&cursor&limit` · `GET /admin/message-log/:id` | `core.message_log.read` | Newest first, keyset cursor; status, attempts, provider, providerRef, error |
| `POST /admin/message-log/:id/retry` | `core.message_log.retry` | Failed only (else 409 `not_failed`): back to `queued`, attempts reset, a new outbox event; audited |

**Implemented (P1-09)** — number series of the request's company (`apps/erp-api/src/numbering`, `@nexus/core-numbering`, 03 §10). Written through the repository (company scope, `version` lock, audit diff).

| Route | Permission | Notes |
|---|---|---|
| `GET /admin/number-series` | `core.number_series.read` | `{items, settings: {companyId, fiscalYearLabel, fiscalYearStart}, branches}`; each series with `nextNumber` (today), `lastValue`, `periodKey`, `inUse`, `docTypeEnabled` |
| `GET /admin/number-series/doc-types` | `core.number_series.read` | Document types of enabled modules/features, with prefix, default format and reset |
| `GET /admin/number-series/:id` | `core.number_series.read` | One series |
| `POST /admin/number-series/preview` | `core.number_series.read` | `{docType, format, resetPolicy, branchId?, startValue?, date?}` → `{sample, problems[{code, value?}]}` (codes as in 03 §10: `counter_missing`, `period_missing`, `branch_missing`, `unknown_token`, …) |
| `POST /admin/number-series` | `core.number_series.create` | `{key, name, docType, format, resetPolicy, branchId?, startValue?, active?}` → 201. Invalid format → 400 with `format` details; unknown type → `docType: unknown_document_type`; key taken or a second active series for the type/branch → 409 `DUPLICATE` |
| `PATCH /admin/number-series/:id` | `core.number_series.update` | `{version, name?, active?, docType?, format?, resetPolicy?, branchId?, startValue?}`; numbering fields after the first issued number → 409 `INVALID_STATE` `series_in_use`; stale version → 409 |
| `PUT /admin/number-series/settings` | `core.number_series.update` | `{fiscalYearLabel}` — the company's `{FY}` style; audited (`settings_change`, entity `core.company`) |

**Implemented (P9-10)** — getting a client ready; contracts in `@nexus/contracts` `setup.ts`.

| Route | Permission | Notes |
|---|---|---|
| `GET /admin/company` | `core.company.read` | The request company's profile: `name, legalName, bin, tin, tradeLicense, address {line1, line2, city, postcode, phone, email} \| null, baseCurrency, fiscalYearStart, version` |
| `PUT /admin/company` | `core.company.update` | Same fields + `version`; BIN/TIN digits and dashes (400 `VALIDATION_FAILED`), stale version → 409 `VERSION_CONFLICT`; audited (`settings_change`, entity `core.company`, before/after). Prints get `company.address` as one line plus `company.phone` / `company.email` |
| `GET /setup/checklist` | `menu.admin.setup` | `{steps[{key, group, done, optional, count, href}], done, total}` computed from data on each call: `company` (legal name, BIN or TIN, address), `users` (active staff other than super admins in the company), `roles` (each of them holds a role here), `books` (fiscal year + accounts), `bank_accounts`, `number_series` (document types of licensed modules without an active series; `count` = missing), `projects`, `units`, `price_lists`, `payment_plans`, optional `lead_sources`, `sms`, `email`. A step appears only with the menu key of its screen and when its entities are licensed; record counts go through the generic entity service (row scope applies). `done/total` count required steps |


**Built (P9-13)** — in-app feedback (`apps/erp-api/src/feedback`, contracts `@nexus/contracts` `feedback.ts`):

| Route | Permission | Notes |
|---|---|---|
| `POST /feedback {kind: problem\|idea\|question, message 3–4000, page, screenshot?: {mime: image/png\|image/jpeg, data base64}}` | signed in (own action) | 201 `{item}`. 403 `FORBIDDEN` when the client turned off `core_admin.feedback`; `page` is an app path; the screenshot ≤ 700 KiB decoded and must start with a PNG or JPEG signature (400 `VALIDATION_FAILED`). Audited, the screenshot redacted. View-as refuses it like any write |
| `GET /admin/feedback?page&pageSize` | `core.feedback.read` | `{items[{id, kind, message, page, runtimeVersion, hasScreenshot, user{id, name}, createdAt, status: pending\|sent, sentAt}], meta{page, pageSize, total}}`, newest first |
| `GET /admin/feedback/:id/screenshot` | `core.feedback.read` | The image (`image/png` or `image/jpeg`, `nosniff`, private cache 5 min); 404 when none |

**Implemented (P1-04b)** — users and access control; contracts in `@nexus/contracts` `admin.ts`, responses parsed through them. Every route is guarded by a permission (`requirePermission`), never a role.

| Route | Permission | Notes |
|---|---|---|
| `GET /admin/permissions/catalog` | `core.role.read` | modules → entity rows (label EN/BN, risk, supportsScope/Limit, portal) + resources (`menu.*`, `report.*`, …) + entities with declared fields; vendor-locked keys left out |
| `GET /admin/companies` | `core.user.read` | for selectors |
| `GET /admin/roles` · `POST /admin/roles` · `POST /admin/roles/:id/clone` · `PATCH`/`DELETE /admin/roles/:id` | `core.role.read` / `create` / `update` / `delete` | list has users count and last change; delete only when unused; system roles → 409 `INVALID_STATE` |
| `GET /admin/roles/:id` · `PUT /admin/roles/:id/permissions` · `PUT /admin/roles/:id/field-access` · `GET /admin/roles/:id/history` | `core.role.read` / `update` | permissions PUT → `{ warnings[] }` |
| `GET /admin/users?q&status&page&pageSize` · `GET /admin/users/:id` | `core.user.read` | **row scope** from the caller's `core.user.read` scope (own → self, team → team, company/branch/project → people of the current company, all); **field access** applied (hidden fields absent, `mask` → `*****1234`) and returned as `fields{}`; out of scope → 404 |
| `POST /admin/users` | `core.user.create` | temporary password (policy), `must_change_password`; 409 `DUPLICATE` on username/e-mail |
| `PATCH /admin/users/:id` · `POST …/unlock` · `POST …/sessions/revoke` · `PUT …/companies` | `core.user.update` | fields the caller can't edit → 403 `FIELD_FORBIDDEN`; deactivating ends sessions; self-deactivation and deactivating the last Super Admin → 409 |
| `GET /admin/users/:id/history` | `core.user.read` | |
| `GET`/`POST`/`DELETE /admin/users/:id/roles` (DELETE `?roleId=&companyId=uuid|all`) | `core.role.read` / `core.role.assign` | POST → `{ warnings[] }`; removing your own roles or the last Super Admin → 409 |
| `GET /admin/users/:id/overrides` · `PUT`/`DELETE /admin/users/:id/overrides/:key` | `core.role.read` / `core.rbac.override` | PUT → `{ warnings[] }`; denying yourself → 409 |
| `GET /admin/users/:id/effective?companyId=` | `core.role.read` | each key with its grants (scope, limit, conditional/time-window flags, source: role / override reason / delegation / super admin) + denied keys with the reason |
| `GET`/`POST /admin/sod-rules` · `PATCH`/`DELETE /admin/sod-rules/:id` | `core.rbac.sod` | pair stored sorted; same pair twice → 409 `DUPLICATE` |

- **Separation of duties**: a write that would give a role (alone) or a user (all their roles in that company + allow overrides) both permissions of an active rule → 422 `BUSINESS_RULE` `rule: "sod_conflict"`, one detail per rule (`"<name>: <a> + <b>"`); `warn` rules let the write through and return `warnings[]`.
- **Guard errors** carry a detail code the UI translates: `last_super_admin`, `self_protection`.

**Implemented (P1-04c)** — view-as, role transfer, second-admin approval, delegation, data assignments, branch access.

| Route | Permission | Notes |
|---|---|---|
| `POST /auth/view-as {userId}` · `POST /auth/view-as/stop` | `core.rbac.view_as` (stop: none) | the session reads as the user for `AUTH_VIEW_AS_MIN` (30) minutes: `/auth/me`, menus, companies (theirs ∩ yours), row scope and field masking are theirs; `/auth/me` adds `viewAs{user, by, startedAt, expiresAt}`. Refused for yourself / inactive users (409), without a shared company, or when the user holds access you don't (403, details `view_as_wider` listing the keys / `field:<entity>.<field>`). Every write except stop/logout → 403 `VIEW_AS_READ_ONLY`, as are `*.export`/`*.print` permission checks; if your own access shrinks meanwhile → 403 `VIEW_AS_ENDED`. Audit `view_as` `{event: start|stop|ended}` |
| `GET /admin/roles/:id/export?format=json\|xlsx` | `core.role.export` | attachment `role-<key>.<ext>`; Super Admin → 409; audited (`export`, entity `role_export`). XLSX sheets: Role, Permissions (key, scope, amount_limit as text, time_window/conditions as JSON), Fields |
| `POST /admin/roles/import/preview` | `core.role.import` | body: the file (`application/json`, or the `.xlsx` bytes with its content type), ≤ 1 MB, ≤ 5,000 rows/sheet → `{file, existing, changes[], fieldChanges[], dropped[]}`; keys this ERP lacks (`unknown`) or vendor-locked are dropped |
| `POST /admin/roles/import {file, mode: create\|replace, key?, name?}` | `core.role.import` | one transaction with the checks of an edit (catalog, SoD, approval); system roles can't be replaced; create → 201 `{id}` |
| `GET /admin/rbac/changes?status=` · `POST /admin/rbac/changes/:id/approve {note?}` · `…/reject {note}` · `…/cancel` | `core.role.read` / `core.rbac.approve` (cancel: the requester) | approve replays the stored call with every check; deciding your own request → 403 `self_approval`; the role changed since → 409 `VERSION_CONFLICT` (status `stale`) |
| `GET`/`PUT /admin/rbac/settings {highRiskApproval}` | `core.role.read` / `core.settings.update` | on: needs ≥ 2 active approvers (409 `too_few_approvers`); off: itself held for approval |
| `GET /admin/users/:id/delegations` · `POST /admin/delegations` · `DELETE /admin/delegations/:id` | `core.role.read` / `core.rbac.delegate` | only roles the person holds, never Super Admin; SoD on the delegate; status upcoming/active/ended/revoked |
| `GET /admin/data-assignments/kinds` · `GET /admin/data-assignments/targets?kind=&q=` · `GET`/`PUT /admin/users/:id/data-assignments {kind, refIds}` | `core.role.read` / `core.role.assign` | targets come from module providers (`AssignmentTargetRegistry`); without one the kind is `available: false` and its ids can only be removed (400 `module_missing`) |
| `PUT /admin/users/:id/companies` | `core.user.update` | each company may carry `branchIds` (null = all; not sent = unchanged); a branch of another company → 400 |

| `GET /admin/audit-log?from&to&action&entity&recordId&userId&companyId&cursor&limit` · `GET /admin/audit-log/:id` | `core.audit.read` | **P1-06.** Newest first (`at desc, id desc`); `from` defaults to 30 days ago (partition pruning); `action` repeats or is comma-separated; `limit` ≤ 200; keyset cursor → `{data, meta: {nextCursor}}` (null on the last page), a bad cursor → 400. Entry: `{id, at, action, entity, recordId, company, user{id, fullName}, ip, userAgent, requestId, before, after, diff}`. Rows outside the caller's `core.audit.read` scope don't exist (detail → 404) |

| `GET /admin/jobs` · `PUT /admin/jobs/:key/mode {mode: auto\|manual}` · `POST /admin/jobs/:key/run` · `GET /admin/jobs/:key/runs?limit=` | `core.system.jobs` | **P1-07.** Scheduled jobs in platform settings: each with label, interval, mode (Auto = runs on schedule, Manual = only "Run now"), default mode, last run and next run time. A mode change is audited (`settings_change`, entity `job`); "Run now" queues a manual run for the worker → 202 `{queued, jobId}` (one per job and minute), audited `job_run`. Run history: trigger, status (`ok`/`failed`/`skipped_manual`), who asked, result, error |

- **Held writes**: with second-admin approval on, a role-permission save, role import, role assignment, allow override or delegation that would give a **high-risk** key (new, or wider scope / higher limit / fewer restrictions) is validated and then answered **202** `{warnings, pending: {id, highRiskKeys}}` — nothing changed yet. While a role has a pending change, other permission edits of it → 409 `change_pending`.
- **Grant restrictions** (`PUT …/permissions`): `timeWindow {hours{from,to}, weekdays[0–6, Sunday = 0], maxBackdateDays}` and `conditions` (JSONLogic subset: and/or/!, ==, !=, <, <=, >, >=, in on `{var: "record.<field>"}`; numbers as text; depth ≤ 6, ≤ 50 parts) are validated; conditions fail closed until P2-02.

### 4.7 Module action endpoints (examples; full list in module docs)
```
# Real estate
GET  /real-estate/availability?projectId=            unit grid with status (built, §4.r)
POST /real-estate/holds                              {unitId, partyId|customerName, hours} (built, §4.r)
POST /real-estate/bookings                           create booking from hold
POST /real-estate/bookings/:id/convert-to-sale
POST /real-estate/sales/:id/schedule/generate        {planId|custom}
POST /real-estate/sales/:id/schedule/reschedule
POST /real-estate/collections                        (Idempotency-Key)
POST /real-estate/collections/:id/cancel             (reversal)
POST /real-estate/sales/:id/cancel                   {refundPolicy, deductions}
POST /real-estate/sales/:id/transfer                 {newApplicants, fee}
POST /real-estate/sales/:id/handover
GET  /real-estate/sales/:id/statement
POST /real-estate/payment-links                      SSLCommerz link for dues

# Group housing (08-MODULES/group-housing.md)
POST /group-housing/land-units/:id/reserve|release   concurrency-safe (like holds)
POST /group-housing/unit-sales                       {landId, unitIds, memberId|newMember, price} (Idempotency-Key)
POST /group-housing/unit-sales/:id/payments          receipt in company books (Idempotency-Key)
POST /group-housing/groups/:id/members               assign members + units (preview: GET …/unit-preview)
POST /group-housing/groups/:id/decisions             {decision: stay|exit, trigger}
POST /group-housing/projects                         {landIds, groupIds, requirements} → creates fund book
POST /group-housing/projects/:id/plan-versions/:v/submit|approve
POST /group-housing/projects/:id/installment-plans/derive   {method, tenureMonths, startMonth} (preview with ?dryRun=1)
POST /group-housing/deposits                         member installment into the fund book (Idempotency-Key)
GET  /group-housing/projects/:id/joint-account       balance, committed, available, runway, reconciliation
POST /group-housing/projects/:id/reconcile           run the funding reconciliation checks
POST /group-housing/tasks/:id/fund                   funding check + transition (422 BUSINESS_RULE rule=insufficient_funds)
POST /group-housing/tasks/:id/overrun-cover          {policy, amount} → approval
POST /group-housing/replacements                     {outgoingRosterId, incomingMemberId} → settlement preview
POST /group-housing/lottery-draws                    prepare (entitlement check) → commit seed hash
POST /group-housing/lottery-draws/:id/draw|reveal    draw in sequence; reveal seed; GET …/verify re-runs it
POST /group-housing/projects/:id/close               closure checklist + final reconciliation

# Member portal (scope self — only the signed-in member's records; 09 §1.1)
GET  /portal/me                                      account, units, Groups, payment position
GET  /portal/installments                            schedule, paid vs due, ledger
GET  /portal/receipts/:id/pdf
GET  /portal/apartment                               allocation + handover steps
GET  /portal/projects/:id/progress                   milestones, tasks by state, now/next
POST /portal/payment-links                           online payment of own dues (if payments_sslcommerz)

# Accounting
POST /accounting/vouchers/:id/post
POST /accounting/vouchers/:id/reverse
GET  /accounting/ledger?accountId=&from=&to=
GET  /accounting/trial-balance?asOf=
POST /accounting/periods/:id/lock
POST /accounting/banks/:id/reconcile        # built P4-05, see §4.y
GET  /accounting/reports/:key              # built P4-07, see §4.z (ledger and trial balance live here)
```

### 4.8 Webhooks / public endpoints
```
POST /public/payments/sslcommerz/ipn       (IPN; validate with SSLCommerz validation API; idempotent)
GET  /public/payments/sslcommerz/success|fail|cancel  (redirect handlers)
GET  /public/pay/:token                    customer payment page (no login)
POST /public/crm/leads                     web lead capture (built P5-05; header X-Api-Key)
```
`POST /public/crm/leads {name, phone, email?, message?, project?, unitType?, source?}` with `X-Api-Key: nxl_…` → 201 `{leadId, duplicate: false}`, or 200 `{leadId, duplicate: true}` when the phone is already a lead (the enquiry is added to it as a `web` activity). Unknown or inactive key → 401; more than 10 requests a minute from one IP or 120 from one key → 429 `RATE_LIMITED`. The key's company and source are used; no session, no CSRF.

### 4.9 System (internal)
`/healthz` and `/readyz` are served at the **root** (not under `/api/v1`), never logged in the access log, and don't depend on request headers. Check failure details go to the log, not the response. Checks today: `db`; `valkey` and `license` are added by P1-07 and P3-05.
```
GET /healthz    → 200 {"status":"ok"}  liveness; no dependency checks
GET /api/v1/build → 200 {"build":"1.0.0+wm_…"}   the build watermark (05 §7.1, P9-03); every response also carries X-Nexus-Build
GET /readyz     → 200 {"status":"ready","checks":{"db":"ok"}}
                  503 {"status":"not_ready","checks":{"db":"fail"}}   any check failed or timed out (2 s)
                  503 {"status":"not_ready","reason":"shutting_down","checks":{}}  after SIGTERM
POST /internal/packages/apply      (agent → api, local only, signed)
POST /internal/license/refresh     (agent → api, local only)
```

## 5. Control Plane API (vendor)
Separate app (`control-api`), base `/cp/v1`, vendor auth with MFA.

**Built (P3-01)** — vendor auth (contracts `@nexus/control-contracts`):
| Route | Notes |
|---|---|
| `GET /auth/csrf` | pre-login `cp_csrf` cookie (204) |
| `POST /auth/login {email, password}` | → `{stage: 'mfa' \| 'enroll'}` + pending session cookies (mfa 5 min, enroll 15 min). Wrong/unknown → 401 `UNAUTHENTICATED` (same message, equal timing); locked → 403 `ACCOUNT_LOCKED` + `Retry-After`; disabled → 403 `FORBIDDEN` |
| `POST /auth/mfa/verify {code}\|{recoveryCode}` | `mfa` session only → `{user}` + full session; a TOTP step and a recovery code each work once; wrong → 400 on `code`/`recoveryCode`, counted toward the lockout |
| `POST /auth/mfa/setup` | `enroll` session → `{secret, otpauthUri}` (new sealed secret each call) |
| `POST /auth/mfa/enable {code}` | `enroll` session → `{user, recoveryCodes}` (10, shown once) + full session |
| `POST /auth/mfa/recovery-codes {code}` | new codes (old ones stop working); wrong answers throttled |
| `POST /auth/password/change {currentPassword, newPassword}` | 204, new cookies; other sessions end |
| `GET /auth/me` | `{user, stage: 'full'\|'enroll', permissions[]}` |
| `POST /auth/logout` | 204 |

**Built (P3-02 / P3-02b / P3-04)** — console API (permission key per route):
| Route | Key |
|---|---|
| `GET /clients?page&pageSize&q&status`, `GET /clients/:id` | `cp.client.read` |
| `POST /clients`, `PATCH /clients/:id {version, …}`, `DELETE /clients/:id?version=` (refused while instances exist) | `cp.client.write` |
| `GET /clients/:id/instances`, `GET /instances/:id` (→ `{instance, client}`) | `cp.instance.read` |
| `POST /clients/:id/instances`, `PATCH /instances/:id {version, …}` | `cp.instance.write` |
| `GET /catalog` (→ `{tree, prices, inactive, presets, currency}`), `POST /catalog/impact {remove[]}` | `cp.catalog.read` |
| `PUT /catalog/:key {priceMonthly, active}` | `cp.catalog.write` |
| `GET /clients/:id/subscriptions`, `GET /subscriptions/:id` | `cp.subscription.read` |
| `POST /clients/:id/subscriptions`, `PUT /subscriptions/:id {version, subscription}` | `cp.subscription.write` |
| `GET /instances/:id/licenses`, `GET /instances/:id/activity` (activations, heartbeats, alerts, updates), `GET /signing/keys` | `cp.license.read` |
| `POST /instances/:id/licenses {subscriptionId, expiresOn?, heartbeatIntervalHours?, graceExpiryDays?, graceHeartbeatDays?}` (→ `{license, activationKey}`), `POST /licenses/:id/renew {expiresOn?}`, `POST /licenses/:id/allow-reactivation` | `cp.license.issue` |
| `POST /licenses/:id/revoke {reason}` | `cp.license.revoke` |
| `GET /instances/:id/registry-tokens` (P9-04) | `cp.instance.read` |
| `POST /instances/:id/registry-tokens {label}` (→ `{registryToken, token, username}`, token shown once) | `cp.instance.write` |
| `GET /registry-tokens`, `POST /registry-tokens {label}` (CI publisher tokens) | `cp.release.write` |
| `POST /registry-tokens/:id/revoke {reason}` | `cp.instance.write` (instance token) / `cp.release.write` (publisher token) |
| `GET /alerts`, `POST /alerts/:id/resolve` | `cp.monitoring.read` |

**Built (P3-07 / P3-12)** — Studio:
| Route | Key |
|---|---|
| `GET /studio/:instanceId` (→ instance, client, selection + source, base/effective entities, draft `{operations, version}`, issues, last package), `POST /studio/:instanceId/validate {operations?}`, `GET /studio/:instanceId/diff`, `GET /studio/:instanceId/packages`, `GET /studio/templates` | `cp.instance.read` |
| `PUT /studio/:instanceId/draft {version, operations}` (409 when stale), `POST /studio/templates {key, name, description?, fromInstanceId}`, `POST /studio/:instanceId/apply-template {key, version}`, `POST /studio/:instanceId/copy-from {fromInstanceId, source: draft\|published, version}` | any `studio.*.edit` |
| `POST /studio/:instanceId/publish {notes?}` (400 with the errors when invalid), `POST /studio/:instanceId/packages/:version/rollback` | `studio.package.publish` |
| `POST /studio/:instanceId/print-preview {template, locale, sample?, operations?}` (→ `{html \| null, issues[{part, line, column, level, message}], paper, variables}`) | `studio.print.edit` |
| `POST /studio/:instanceId/report-preview {report, params?, operations?}` (→ `{columns, rows, totals, truncated, sql, errors}`; `sql` only with `studio.advanced.view`) | `studio.report.edit` |

The context (`GET /studio/:instanceId`) also returns `base` (the licensed base metadata bundle), `codeRefs {components, hooks}` and `permissions` (keys of the installation). Saving the draft, templates and copy accept any `studio.*.edit` key.

**Built (P3-14)** — releases and monitoring:
| Route | Key |
|---|---|
| `GET /releases` | `cp.release.read` |
| `POST /releases {version, channel, changelog, imageDigests, minDbVersion?, manifests?}`, `POST /releases/:id/publish`, `POST /releases/:id/yank {reason}` | `cp.release.write` |
| `GET /monitoring` (→ latest stable, counts, instances, open alerts, last run), `POST /monitoring/evaluate` | `cp.monitoring.read` |

**Built (P9-13)** — support inbox (`apps/control-api/src/support`, contracts `@nexus/control-contracts` `support.ts`):
| Route | Key |
|---|---|
| `GET /support/feedback?status=new\|read\|done&page&pageSize` (→ `{items[{id, client, instance, kind, message, page, locale, runtimeVersion, userName, hasScreenshot, sentAt, receivedAt, status}], meta{page, pageSize, total, unread}}`), `GET /support/feedback/:id/screenshot` | `cp.support.read` |
| `PATCH /support/feedback/:id {status}` → 204 (audited `support_feedback`) | `cp.support.write` |

Public (no session, 30/min/IP, not behind the IP allowlist): `POST /v1/activate`, `POST /v1/heartbeat` — 05 §4.1 (optional `integrity` field, 05 §6.1); `GET /v1/packages/:instanceId/latest?after=N` (agent-signed) → `{version, package}` or 204, `POST /v1/packages/:instanceId/status` (agent-signed) — 05 §5; `GET /v1/releases/:instanceId/latest?current=x.y.z[&version=x.y.z]` (agent-signed) → `{version, release, changelog}` (`release` = the release-key signed manifest) or 204, `POST /v1/releases/:instanceId/status {fromVersion, toVersion, status: applied|rolled_back|failed, error?, backupId?}` (agent-signed) → 204 — 10 §5.1; `POST /v1/feedback/:instanceId {lid, nonce, ts, item{id, kind, message, page, locale, runtimeVersion, userName, username, sentAt, screenshot\|null}}` (agent-signed, `ts` within 15 min, body up to 1 MB) → 204, stored once per instance and item id (P9-13). Image registry token server (P9-04, 60/min/IP, served only when `REGISTRY_TOKEN_KEY_FILE` is set): `GET /v1/registry/token?service&scope=…` with Basic credentials, or `POST /v1/registry/token` (OAuth2 form `grant_type=password`) → `{token, access_token, expires_in, issued_at}` — 10 §7.1.

Gate: pending `mfa` → 401 `MFA_REQUIRED` except verify/logout; `enroll` → 403 `MFA_SETUP_REQUIRED` except me/setup/enable/logout; temporary password → 403 `PASSWORD_CHANGE_REQUIRED` except me/logout/password change. Unsafe methods need `X-CSRF-Token` = `cp_csrf` (and the session's token). Optional IP allowlist → 403 `FORBIDDEN`.
```
/clients, /instances, /modules, /subscriptions, /licenses (issue/revoke/renew),
/studio/:instanceId/draft (GET/PUT), /studio/:instanceId/validate, /studio/:instanceId/publish,
/packages/:instanceId, /releases, /plugins, /monitoring/heartbeats
# Public endpoints used by client agents:
POST /v1/activate, POST /v1/heartbeat, GET /v1/packages/:instanceId/:version,
GET /v1/releases/:channel/latest
```

### 4.x Accounting (built P4-01..P4-03, P4-06)
| Route | Key |
|---|---|
| `POST /accounting/setup {template}` → `{template, accountsCreated, fiscalYear, mappingsCreated, numberSeriesCreated}` | `acc.account.create` |
| `GET /accounting/accounts` → `{items: [{id, code, name, nameBn, accountType, parentId, isGroup, control, cashBank, requiresCostCenter, active}]}` | `acc.account.read` or `acc.voucher.read`/`create` |
| `GET /accounting/fiscal-years` (with periods), `POST /accounting/fiscal-years {startDate}` (1st of a month; 12 periods), `POST /accounting/periods/:id/lock {locked}` | read: `acc.voucher.read`/`acc.account.read`/`acc.period.lock`; write: `acc.period.lock` |
| `GET /accounting/mappings` → declared posting keys with the mapped account | `acc.account.read` |

### 4.y Banking (built P4-04, P4-05)
| Route | Key |
|---|---|
| `GET /accounting/banks` → bank accounts with ledger account, book balance and cheque books (`nextLeaf`, `leavesLeft`) | `acc.bank.read`, `acc.bank.reconcile`, `acc.cheque.read` or `acc.cheque.create` |
| `GET /accounting/cheques?direction=&status=&pdc=1&dueBy=&bankAccountId=&q=&from=&to=` → `{items: Cheque[]}` (`pdc` = pending and dated after today); `GET /accounting/cheques/:id` | `acc.cheque.read` |
| `POST /accounting/cheques/receive {chequeNo, chequeDate, amount, counterAccountId, partyId?, drawerBank?, receivedOn, bankAccountId?}` → 201 `{cheque}` (RV Dr cheques in hand / Cr counter account) | `acc.cheque.create` |
| `POST /accounting/cheques/issue {bankAccountId, chequeBookId?, chequeNo?, chequeDate, amount, counterAccountId, partyId?, issuedOn}` → 201 (next leaf; PV Dr counter / Cr bank) | `acc.cheque.create` |
| `POST /accounting/cheques/spoil {bankAccountId, chequeBookId?, chequeNo?, reason}` → 201 | `acc.cheque.cancel` |
| `POST /accounting/cheques/:id/clear {date, bankAccountId?, version}` (422 `pdc_not_due` before the cheque date) | `acc.cheque.clear` |
| `POST /accounting/cheques/:id/bounce {date, reason, charges?, bankAccountId?, version}`, `POST /accounting/cheques/:id/cancel {date?, reason, version}` (pending only, else 409 `INVALID_STATE`; stale version 409 `VERSION_CONFLICT`) | `acc.cheque.bounce` / `acc.cheque.cancel` |
| `GET /accounting/banks/:id/reconciliation?asOf=` → `{book, matched, statement, suggestions, summary, statements}` | `acc.bank.reconcile` |
| `POST /accounting/banks/:id/statements {fileName?, csv, columns?, dateFormat: dmy\|mdy\|ymd, commit}` → preview (200) or import (201, `statementId`); duplicates skipped, bad rows → `errors` (`rows.<n>.<column>`); `DELETE /accounting/banks/:id/statements/:statementId` (none matched) | `acc.bank.reconcile` |
| `POST /accounting/banks/:id/reconcile {matches: [{ledgerEntryId, statementLineId?, clearedOn?}]}` (same amount and direction, else 422 `amount_mismatch`), `POST /accounting/banks/:id/unreconcile {ledgerEntryIds}` | `acc.bank.reconcile` |
| `POST /accounting/banks/:id/statement-lines/:lineId/post {accountId, partyId?, costCenterId?, narration?}` → 201 `{voucherId, docNo}` (PV/RV for a bank-only line, matched) | `acc.bank.reconcile` + `acc.voucher.post` |

Bank accounts and cheque books use the generic entity API (`/e/accounting.bank_account`, `/e/accounting.cheque_book`; `next_no` is read-only).

### 4.z Reports, budgets, fixed assets, year-end (built P4-07, P4-08)
| Route | Key |
|---|---|
| `GET /accounting/reports/:key?from=&to=&asOf=&fiscalYearId=&accountId=&partyId=&costCenterId=&nature=&showZero=&groupsOnly=` — `key` ∈ `general_ledger, party_ledger, day_book, cash_book, bank_book, trial_balance, profit_loss, balance_sheet, cash_flow, aging, cost_center, budget_vs_actual`; answer discriminated by `report` (`AccountingReportSchema` in contracts). Amounts are decimal strings; ledgers carry opening, running balance, `particulars` (the other side) and `truncated` past 5,000 rows; the balance sheet includes the unclosed profit and a `difference` (0.00 when it balances); the cash flow (indirect) ends at the cash/bank balance with a `difference`; aging is FIFO into 0–30 / 31–60 / 61–90 / 90+ days with unapplied advances | `acc.report.read` |
| `GET /accounting/reports/:key/csv` — the same report as CSV (UTF-8 BOM, CRLF, formula-injection guard); audited | `acc.report.export` |
| `POST /accounting/budget-check {date, lines: [{accountId, costCenterId?, debit?, credit?}], voucherId?}` → `{mode, budget, exceeded: [{account…, budget, actual, voucher, over}]}` (approved budget of the date's fiscal year, months up to the date) | `acc.voucher.create`, `acc.voucher.update` or `acc.voucher.read` |
| `GET /accounting/assets` → `{items, runs, totals}` | `acc.asset.read` |
| `POST /accounting/depreciation/run {month: 'YYYY-MM'}` → 201 `{run}` when posted, 200 `{run, skipped: 'already_run'}` or `{run: null, skipped: 'nothing_due'}` | `acc.asset.depreciate` |
| `POST /accounting/assets/:id/dispose {date, proceeds, proceedsAccountId?, partyId?, version, narration?}` → `{asset, docNo, gain}` (gain/loss to mapping `acc.asset_disposal`; 422 `depreciated_after` when depreciation was posted past the date) | `acc.asset.dispose` |
| `POST /accounting/fiscal-years/:id/close` → `{fiscalYearId, closingVoucherId, docNo, netProfit, nextFiscalYear}` (422 `unposted_vouchers`, `earlier_year_open`); `POST /accounting/fiscal-years/:id/reopen {reason}` → `{fiscalYearId, reversalDocNo}` (422 `later_year_closed`) | `acc.period.close` |

### 4.r Real estate (built P5-01..P5-04, P5-06)
| Route | Key |
|---|---|
| `GET /real-estate/projects` → `{items: [{id, code, name, nameBn, projectType, status}]}` (the user's row scope) | `re.unit.read` or `re.project.read` |
| `GET /real-estate/availability?projectId=` → `{project, buildings: [{id, code, name, floors: [{id, level, label}]}], units: [{id, code, buildingId, floorId, level, position, unitType, sizeSft, sizeKatha, bedrooms, facing, view, corner, ownership, status, total, version, hold: {id, expiresAt, holderName} \| null, blockReason}], holdHours, holdMaxHours, updatedAt}`; `holderName` is null without `re.sale.read` | `re.unit.read` |
| `GET /real-estate/units/:id/price?date=` → `{unitId, date, priceList, rateSource price_list \| unit, ratePerSft, area, base, premiums: [{ruleId, kind, label, amount}], premiumTotal, parking, utility, other, total}` (exact decimals, each line rounded half-up to paisa) | `re.unit.read` |
| `POST /real-estate/units/:id/block {reason, version?}` · `POST …/unblock {reason?, version?}` → `{unitId, status, version}` (409 `UNIT_NOT_AVAILABLE` / `INVALID_STATE` / `VERSION_CONFLICT`) | `re.unit.block` |
| `POST /real-estate/holds {unitId, version?, partyId? \| customerName, phone?, hours?, holdMoney?, note?}` → 201 `{hold, unitVersion}`; the unit not available (or the loser of a simultaneous hold) → 409 `UNIT_NOT_AVAILABLE`; hours above the `real_estate.hold_max_hours` setting → 400 on `hours` | `re.hold.create` |
| `POST /real-estate/holds/:id/release {reason?}` → `{holdId, status, unitStatus}` (409 `INVALID_STATE` when the hold already ended) | `re.hold.release` |
| `POST /real-estate/price-lists/:id/apply` → `{updated, skipped}` — stores rate, base and total on the project's available developer units (422 `price_list_inactive`) | `re.price_list.update` |
| `POST /real-estate/buildings/:id/generate-units {positions, fromLevel, toLevel, unitType, sizeSft?, bedrooms?, facingByPosition?}` → 201 `{created, skipped}` (codes `A-5`, `P-B1`; existing codes skipped) | `re.unit.write` or `re.unit.create` |

Projects, buildings, floors (read-only), units, land parcels, landowner agreements (children `parties`, `allocations`), price lists (children `rates`, `rules`) and holds (read; only `note` editable) use the generic entity API under `/e/real_estate.*`. A unit's `status`, `ownership`, `landowner_agreement_id` and `block_reason` can't be written there (400 `via_service`); its price fields and place are fixed once it is held or later. Saving a signed agreement makes its allocated units `not_for_sale` / `landowner` (422 `unit_not_available` for a held/booked/sold unit, `unit_other_project`); dropping a unit or terminating the agreement puts it back on offer. The scheduled job `real_estate.hold_expiry` (every 5 minutes, Auto) expires overdue holds (`FOR UPDATE SKIP LOCKED`) and frees their units.

### 4.s Bookings and schedules (built P5-07, P5-08)
| Route | Key |
|---|---|
| `GET /real-estate/payment-plans?projectId=` → `{items: [{id, code, name, nameBn, projectId}]}` (active; the project's and company-wide) | `re.booking.create` or `re.booking.read` |
| `POST /real-estate/bookings {unitId, version?, partyId?, leadId?}` → 201 `{id, resumed: false}` (the unit is held for the draft, `kind = draft`) or 200 `{id, resumed: true}` (the unit's open draft); not available → 409 `UNIT_NOT_AVAILABLE` | `re.booking.create` |
| `GET /real-estate/bookings/:id` → booking detail: unit, hold, applicants, nominees, frozen price + `priceChanged`/`currentTotal`, discount, `amount` (net), `amountInWords {en, bn}`, `bookingMoney`, `discountApprovalAbove`, plan, `scheduleCustom`, `schedule` (preview while a draft) with due status, `scheduleError`, `issues [{step, path, code, message}]`, `needsApproval`, `approvalRequestId`, `revisions`, `cancelReason` | `re.booking.read` |
| `PATCH /real-estate/bookings/:id {version, step?, bookingDate?, applicants?, nominees?, discountKind?, discountValue?, discountReason?, planId?, schedule? (custom rows or null), documentsMissing?, note?, acceptPrice?}` → detail (drafts only; 409 `VERSION_CONFLICT`) | `re.booking.create` |
| `POST /real-estate/bookings/:id/ready {version}` → detail; problems → 400 `VALIDATION_FAILED` with the issues as details (freezes the price) | `re.booking.create` |
| `POST /e/real_estate.booking/:id/transition {transition: confirm}` → 200 confirmed (number `re.booking`, unit `booked`, schedule saved, revision 1) or 202 `pending` with state `pending_approval` when the discount is above `real_estate.discount_approval_above` (default 100,000) or the schedule was edited and `real_estate.custom_schedule_needs_approval` is on; `cancel` needs a comment (unit back on offer, open dues cancelled) | `wf.booking.confirm` / `wf.booking.cancel`; approvers `re.booking.approve` |
| `POST /real-estate/bookings/:id/reschedule {reason, rows: [{dueType, label?, dueDate, milestoneKey?, amount}]}` → detail; rows must add up to the booking amount exactly, none below what was paid, paid dues can't be dropped (400 with details); the old schedule is kept as a revision | `re.schedule.reschedule` |
| `POST /real-estate/projects/:id/milestones/:key/reach {date}` → `{milestoneKey, date, dated}` — dates the waiting milestone dues of the project's bookings (revision `milestone`) | `re.schedule.edit` |
| `GET /real-estate/applicants/duplicates?phone=&nid=` → `{items: [{id, code, name, phone, nid, matchedOn phone \| nid}]}` | `re.booking.create` |
| `POST /real-estate/applicants {name, phone, nid?, …profile, duplicateReason?}` → 201 `{id, code, name, phone, nid}` (a customer party `CUS-000001`; a phone/NID match without `duplicateReason` → 409 `DUPLICATE`) | `re.booking.create` + `core.party.create` |

Payment plans (`/e/real_estate.payment_plan`, child `items`; saving checks the plan — percent lines add up to 100) and project milestones (project child `milestones`) use the generic entity API. Generic writes to `real_estate.booking` are refused (the routes above own it). Events: `real_estate.booking.confirmed` (erp-worker marks the lead won) and `real_estate.booking.cancelled`.

### 4.u Sales and money receipts (built P5-09, P5-10)
| Route | Key |
|---|---|
| `POST /e/real_estate.booking/:id/transition {transition: convert}` → the sale is made (unit sold, number `re.sale`) | `wf.booking.convert` |
| `GET /real-estate/bookings/:id/sale` → `{sale: {id, docNo} \| null}` | `re.booking.read` or `re.sale.read` |
| `GET /real-estate/sales/:id` → Sale 360°: header, `summary {total, paid, paidPercent, pendingClearance, waived, outstanding, overdue, overdueCount, nextDue, settled}`, `schedule` (with `partial`), `collections`, `revisions`, `bounced {chequeNo, date} \| null` | `re.sale.read` |
| `PATCH /real-estate/sales/:id {version, agreementNo?, agreementDate?, note?}` (409 `VERSION_CONFLICT`) | `re.sale.write` |
| `GET /real-estate/sales/:id/timeline` → `{items: [{at, entity, recordId, action, details, actorName}]}` | `re.sale.read` |
| `GET /real-estate/collections/search?q=` → `{items: [{bookingId, saleId, docNo, unitCode, projectName, customerName, phone, status, summary, dueNow, canReceive, reason}]}` (unit code, sale/booking no., name, phone digits, booking id) | `re.collection.create` |
| `POST /real-estate/collections/preview {bookingId, amount, receiptDate?}` → `{lines: [{id, dueType, partNo, partCount, label, dueDate, amount, full}], allocated, advance, amountInWords {en, bn}, openDues, nextDue}` | `re.collection.create` |
| `GET /real-estate/collections/deposit-accounts` → cash and bank accounts · `GET …/recent` → today's receipts of the user | `re.collection.create` |
| `POST /real-estate/collections {bookingId, amount, receiptDate, mode, depositAccountId?, chequeNo?, chequeDate?, bankName?, branch?, referenceNo?, provider?, senderNo?, payerPartyId?, remarks?, allocations?, locale?}` with **`Idempotency-Key`** → 201 receipt (`allocations`, `overdueAfter`, `nextDue`); a replay → 200 with `Idempotent-Replayed: true`; same key, other request → 409 `DUPLICATE`; manual `allocations` need `re.collection.allocate` (403); future date or back-dating while off → 400; a closed sale → 422 `cannot_receive` | `re.collection.create` |
| `GET /real-estate/collections/:id` | `re.collection.read` |
| `POST /real-estate/collections/:id/cancel {reason, version}` | `re.collection.cancel` |

Sales and receipts are read through the generic API (`/e/real_estate.sale`, `/e/real_estate.collection` with child `allocations`); generic writes are refused (422 `via_service`). The money receipt prints with template `money_receipt` (`/print/money_receipt/real_estate.collection/:id/preview?locale=`). Clearing/bouncing a receipt's cheque happens in the cheque register (`/accounting/cheques/:id/clear|bounce|cancel`). A voucher posted by a module can't be reversed through the voucher workflow (422 `reverse_at_source`). Events: `real_estate.sale.created`, `real_estate.collection.received`. Job `real_estate.advance_apply` (daily).

### 4.v After the sale (built P5-11, P5-12)
| Route | Key |
|---|---|
| `POST /real-estate/waivers {scheduleId, amount, reason}` → 201 waiver (late fee or charge only; 422 `not_waivable`); then `POST /e/real_estate.waiver/:id/transition {transition: apply}` → 200, or 202 waiting for `re.schedule.waive` | `re.waiver.create`, `wf.waiver.apply` |
| `POST /real-estate/cancellations/preview {bookingId, forfeitureBasis?, forfeitureValue?, adminFee?, otherDeduction?}` → `{paid, forfeitureBasis, forfeitureValue, forfeiture, adminFee, other, refundable, blockers[]}` | `re.cancellation.create` |
| `POST /real-estate/cancellations {bookingId, reason, unitAfter, forfeitureBasis, forfeitureValue, adminFee?, otherDeduction?, otherDeductionNote?, refunds: [{dueDate, amount}]}` → 201 (a blocker → 422 `cannot_cancel`; plan not adding up → 400); then transition `approve` → 202 waiting for `re.cancellation.approve` (approval carries it out; 422 `paid_changed` if money moved meanwhile) | `re.cancellation.create`, `wf.cancellation.approve` |
| `GET /real-estate/cancellations/:id` · `POST /real-estate/cancellations/:id/refunds/:refundId/pay {date, accountId, chequeNo?, version}` | `re.cancellation.read` · `re.cancellation.refund` |
| `POST /real-estate/transfers {saleId, applicants: [{partyId, role}], fee?, agreementNo?, reason}` → 201; transition `approve` → 202 waiting for `re.sale.transfer` | `re.transfer.create`, `wf.transfer.approve` |
| `POST /real-estate/sales/:id/registration` → 201 · `PATCH /real-estate/registrations/:id {version, deed…}` · `POST /real-estate/registrations/:id/complete {version}` (deed no. and date required) | `re.registration.create` / `.update` |
| `POST /real-estate/sales/:id/handover` → 201 · `PATCH /real-estate/handovers/:id {version, handoverDate?, checklist?, exceptionReason?, note?}` (recomputes `outstanding`, `ready`) · transition `complete` (condition `ready`; approval by `re.handover.approve` when something is owed) | `re.handover.create` / `.update`, `wf.handover.complete` |

`GET /real-estate/sales/:id` returns `after {transfers, registration, handover, cancellation, waivers, revenueOn}`. Waivers, cancellations (child `refunds`), transfers, registrations and handovers are readable through the generic API; generic writes are refused. Jobs: `real_estate.late_fees` (daily, charges whole past months once). Events: `real_estate.sale.cancelled`, `real_estate.sale.transferred`.

### 4.w Agents & commissions, construction (built P5-13, P5-14)
| Route | Key |
|---|---|
| `GET /real-estate/commissions/:id` → commission with agent, booking/sale, rule, basis, total, earned, paid, `collectedPercent`, stages | `re.commission.read` |
| `POST /real-estate/commissions/:id/lines/:lineId/pay {date, accountId, chequeNo?, version}` → commission (earned stage only; payment voucher Dr agent payable / Cr cash or bank; 409 `INVALID_STATE` otherwise) | `re.commission.approve` |
| `GET /real-estate/projects/:id/construction` → `{project, buildings, packages[{workPackage, byBuilding, average}], overall, milestones, recent, budget{lines, totals}}` | `re.construction.read` |
| `POST /real-estate/projects/:id/progress {buildingId?, workPackage, percent, date, note?}` → 201 `{overview, reached[{key, name, dated}]}` (no future date; reaches milestones whose trigger is now met) | `re.construction.create` |
| `PUT /real-estate/projects/:id/budget {lines[{costHead, accountId, amount, note?}]}` → overview (replaces the lines; one per cost head) | `re.construction.update` |

Commission rules use the generic entity API (`/e/real_estate.commission_rule`); commissions and progress are read-only there (lists). The booking `PATCH` takes `agentId`; booking detail returns `agent`, Sale 360° `after.commission`. `GET /real-estate/collections/deposit-accounts` is open to `re.collection.create`, `re.cancellation.refund` or `re.commission.approve`.

### 4.x Rental (built P5-15)
| Route | Key |
|---|---|
| `GET /real-estate/leases/:id` → lease with project, unit, tenant, terms, `currentRent` (after escalation), `invoicedThrough`, `summary{invoiced, paid, outstanding, overdue, overdueCount, depositHeld}`, `invoices[]`, `receipts[]` (with allocations) | `re.lease.read` |
| `POST /real-estate/leases/:id/activate {version}` → lease (draft only: numbered `LS`, an available unit goes `not_for_sale` — a unit being sold → 422 `unit_not_lettable`, a let unit → `unit_let` — deposit invoiced, months due billed) | `re.lease.update` |
| `POST /real-estate/leases/:id/bill {version}` → `{raised, lease}` (the months due now; 0 when billed) | `re.lease.update` |
| `POST /real-estate/leases/:id/end {date, reason?, version}` → lease (date not in the future nor before the start; unpaid invoices of later months cancelled; paid ones → 422 `rent_paid_after_end`) | `re.lease.update` |
| `POST /real-estate/leases/:id/receipts {date, amount, mode, accountId, chequeNo?, referenceNo?, remarks?, version}` → 201 lease (pays open invoices oldest due first; more than owed → 400 `more_than_owed`; receipt voucher Dr cash/bank / Cr rent receivable) | `re.lease.collect` |
| `POST /real-estate/leases/:id/receipts/:receiptId/cancel {reason, version}` → lease (voucher reversed, invoices re-opened) | `re.lease.cancel` |

| `POST /real-estate/sales/:id/remind {locale: en\|bn}` → 201 `{kind: overdue\|due, to, messageId}` — "Send reminder" (P5-17): the overdue reminder when something is overdue, else the next due, by SMS to the primary applicant through the client's SMS provider; 422 `no_phone`, `nothing_due`, `sale_not_active` | `re.sale.remind` |

Leases are drafted and edited (draft only; an active lease's note only) through `/e/real_estate.lease`; rent invoices and receipts are read-only lists there. The daily job `real_estate.rent_invoices` bills every active lease (runs only with `real_estate.rental` on) and ends leases past their end date. `GET /real-estate/collections/deposit-accounts` is also open to `re.lease.collect`.

### 4.x Fund books and inter-book transfers (built P5b-01)
| Route | Key |
|---|---|
| `GET /accounting/books` → `{items[{id, code, name, kind, parentCompanyId, projectId, closedAt}]}` — the books the user may open (company access) | `acc.inter_book_transfer.read` / `.create`, `acc.account.read` or `acc.voucher.read` |
| `GET /accounting/books/:id/accounts` → `{book, items, defaults{accountId, counterAccountId}}` — postable accounts of another book the user can access, with its `acc.bank` / `acc.interbook_clearing` defaults | `acc.inter_book_transfer.create` |
| `GET /accounting/inter-book-transfers?status=` → `{items}` (transfers paid from or received into the current book) · `GET …/:id` → `{transfer}` | `acc.inter_book_transfer.read` or `.create` |
| `POST /accounting/inter-book-transfers {toCompanyId, transferDate, amount, purpose, fromAccountId, fromCounterAccountId?, toAccountId?, toCounterAccountId?}` → 201 `{transfer}` (draft in the current = paying book; 422 `same_book`, `unrelated_books`, `book_closed`, account checks) | `acc.inter_book_transfer.create` |
| `POST /accounting/inter-book-transfers/:id/approve {version}` → `{transfer}` (paying book only; posts the payment and receipt vouchers; 422 `self_approval`, `not_draft`, `approve_in_paying_book`) | `acc.inter_book_transfer.approve` |
| `POST /accounting/inter-book-transfers/:id/cancel {version, reason}` → `{transfer}` (draft only) | `acc.inter_book_transfer.cancel` |

### 4.x Group housing (built P5b-02 … P5b-11)
| Route | Key |
|---|---|
| `GET /group-housing/lands/:id/units` → `{land{…counters, status}, units[{id, seq, code, ownerType, shareBasis, sizeDecimal, status, reservedUntil, member, saleId}]}` | `gh.land.read` |
| `POST /group-housing/lands/:id/units/generate {totalUnits, ownerUnits, shareBasis, sizeDecimal?}` → same shape (422 `units_in_use`, `owner_units_on_purchase`, `land_locked`) | `gh.land.update` |
| `POST /group-housing/land-units/reserve {unitIds, hours = 48}` · `POST /group-housing/land-units/release {unitIds}` → units (422 `unit_unavailable` when a unit was taken meanwhile, `landowner_unit`) | `gh.land_unit.reserve` / `.release` |
| `POST /group-housing/members {partyId} \| {name, phone, nameBn?, nid?, email?, address?, registeredOn?, notes?}` → 201 `{member}` (422 `duplicate_member`; `duplicate_person` with `details[{path:'partyId', code:'match', message: partyId}]` to offer the person on file) | `gh.member.create` |
| `GET /group-housing/groups/:id/preview` → `{group, land, members[{…units, joinedOn}], candidates, totals, history}` | `gh.group.read` |
| `POST /group-housing/groups/:id/members {memberId}` · `POST /group-housing/groups/:id/members/:memberId/remove {reason}` → preview (422 `no_units_on_land`, `already_in_group`, `group_locked`) | `gh.group.update` |
| `GET /group-housing/unit-sales/options` → `{lands (with units on sale), accounts (cash/bank)}` | `gh.unit_sale.create` |
| `POST /group-housing/unit-sales {landId, unitIds, memberId, saleDate, unitPrice?, groupId?, notes?}` → 201 `{sale}` — one step: units sold, sale voucher posted (422 `unit_unavailable`, `units_other_land`, `group_other_land`, `land_locked`; 400 `unitPrice` required when the land has none) | `gh.unit_sale.create` |
| `GET /group-housing/unit-sales/:id` → `{sale{…, units, price, landCost, collected, due, voucher, payments[]}}` | `gh.unit_sale.read` |
| `POST /group-housing/unit-sales/:id/payments {date, amount, mode, accountId, chequeNo?, chequeDate?, bankName?, referenceNo?, remarks?, version}` → 201 `{sale}` (receipt `LR-…`; 400 `more_than_due`, `before_sale`; 422 `sale_cancelled`; 409 stale version) | `gh.unit_sale.collect` |
| `POST /group-housing/unit-sales/:id/payments/:paymentId/cancel {reason, version}` → `{sale}` (receipt voucher reversed) · `POST /group-housing/unit-sales/:id/cancel {reason, version}` → `{sale}` (422 `sale_has_payments`, `land_locked`; sale voucher reversed, units back on sale) | `gh.unit_sale.cancel` |
| `GET /group-housing/projects` → `{items[{…, fundBook, lands, groups, roster}]}` · `GET /group-housing/projects/:id` → `{project, lands, groups, pendingGroups, roster{total, active, units}, requirementId, committees}` | `gh.project.read` |
| `POST /group-housing/projects {code, name, nameBn?, district?, address?, description?, landIds}` → 201 detail — the `re_projects` row (`delivery_model = group`, cost centre), the joint account (fund book `<code>-JA`) and the lands (422 `project_code_taken`, `land_in_other_project`, `land_closed`, `units_reserved`) | `gh.project.create` |
| `POST /group-housing/projects/:id/lands {landId}` · `POST /group-housing/projects/:id/groups {groupId}` → detail (a Group must be `stayed`: 422 `group_not_stayed`, `group_other_project`; its members go on the roster) | `gh.project.update` |
| `GET /group-housing/unassigned` → `{lands (no project, not closed), groups (stayed, not in a project)}` | `gh.project.read` |

Lands, land owners, Groups, decisions, the roster, project requirements (child `apartment_types`) and committees (child `seats`) use the generic entity API (`/e/group_housing.*`); creating a member there is refused (`use_registration`), unit sales and receipts are read-only there (`use_sale_screen`), a second requirements record for a project is refused (`requirement_exists`) and a seat for someone not active on the committee's project roster is refused (`not_on_roster`; one holder per office seat, `seat_taken`). Decisions move with the workflow transitions `record` and `approve` (`/e/group_housing.group_decision/:id/transition`), which also need `gh.group_decision.record` / `.approve`; committees with `register` (needs a seat, `no_seats`; stamps `registered_on`) and `dissolve` (comment required). The receipt prints as `gh_unit_sale_receipt` (`/print/gh_unit_sale_receipt/group_housing.unit_sale_payment/:id/preview?locale=en|bn`).

Planning, funding and execution (P5b-07 … P5b-09). All money in and out is decimal strings computed by the server; funding and execution also need access to the project's fund book (403 `no_book_access`), 422 `no_fund_book` without one.

| Route | Key |
|---|---|
| `GET /group-housing/projects/:id/planning` → `{project, versions[], approved, open, installmentPlan, milestones[], rosterActive}` | `gh.plan.read` |
| `POST /group-housing/projects/:id/plan-versions {changeReason?, copyApproved = true}` → 201 `{plan}` (v1 empty, later a copy of the approved version; 422 `plan_open`) | `gh.plan.edit` |
| `GET /group-housing/plan-versions/:id` → `{plan{…, budgetTotal, boqTotal, contingencyTotal, computedTotal, reconciled, difference, items[{…, amount, change}], budget[], diff}}` | `gh.plan.read` |
| `PATCH /group-housing/plan-versions/:id {version, budgetTotal?, changeReason?}` · `POST …/items {id?, version?, category, code, description, unit, quantity, rate}` (row autosave; 409 per line; 422 `duplicate_code`) · `POST …/items/:itemId/delete {version}` · `POST …/budget {version, lines[{category, contingencyPct}]}` · `POST …/copy-base` → `{plan}` (422 `plan_locked` unless draft) | `gh.plan.edit` |
| `POST /group-housing/plan-versions/:id/submit {version, changeReason?}` → `{plan}` (422 `not_reconciled`; 400 `changeReason` required from v2; the diff is stored) | `gh.plan.submit` |
| `POST /group-housing/plan-versions/:id/approve {version, comment?}` · `…/reject {version, comment}` → `{plan}` (approving supersedes the earlier approved version; 422 `not_reconciled`, `plan_not_submitted`) | `gh.plan.approve` |
| `POST /group-housing/projects/:id/installment-plan/preview` · `POST /group-housing/projects/:id/installment-plan {startMonth, tenureMonths, method, rounding = nearest_100, fundsHeld?, weights?}` → preview `{budget, fundsHeld, keptTotal, fundingTotal, members[{share, monthly, last}], months[], sum}` / 201 overview (422 `no_approved_plan`, `paid_months_in_range`, `nothing_to_fund`, `entitlement_missing`; 400 `startMonth` in the past) | `gh.installment_plan.derive` |
| `POST /group-housing/projects/:id/milestones {name, nameBn?, plannedDate, reachedOn?}` · `…/milestones/:milestoneId {version, …}` · `…/milestones/:milestoneId/delete` → `{items}` (422 `milestone_has_tasks`) | `gh.plan.edit` |
| `GET /group-housing/projects/:id/funding` → dashboard `{book, balance, bank, cash, committed, available, runway{months, capped, monthlySpend}, month{expected, paid, membersPaid, membersDue, overdueMembers}, avgMonthlyCollection, chart[12], reconciliation, movements[15]}` · `GET …/collection?year=` (grid) · `GET …/ledger/:rosterId` (member statement, schedule, deposits, `agrees`) · `GET …/reconciliations` · `GET /group-housing/deposits/:id` | `gh.deposit.read` |
| `GET /group-housing/projects/:id/deposits/options` → `{book, accounts, members[{…, due}]}` · `POST /group-housing/projects/:id/deposits {rosterId, date, amount, mode, accountId, chequeNo?, chequeDate?, bankName?, referenceNo?, remarks?}` → 201 `{deposit{…, voucher, allocations[], unallocated}}` (422 `member_not_active`, `book_closed`) | `gh.deposit.create` |
| `POST /group-housing/deposits/:id/cancel {reason}` → `{deposit}` (voucher reversed, months unpaid again) | `gh.deposit.cancel` |
| `POST /group-housing/projects/:id/reconcile` → 201 run `{status, checks[a, b, c]{ok, expected, actual, difference, items[{kind deposit_without_voucher \| voucher_without_deposit \| amount_mismatch \| other_movement \| no_member, ref, amount}]}}` | `gh.reconcile.run` |
| `GET /group-housing/projects/:id/board` → `{balance, committed, available, policy, tasks[{…, remaining, short, overrun}], milestones, spend[{category, boq, budget, contingency, contingencyUsed, planned, actual}]}` · `GET /group-housing/tasks/:id` → `{task, expenses, checks, covers, policy, contingencyLeft, accounts}` | `gh.task.read` |
| `POST /group-housing/projects/:id/tasks` · `PATCH /group-housing/tasks/:id {version?, name, category, milestoneId?, plannedStart, plannedEnd, plannedCost}` → detail (422 `task_funded`: cost and category are fixed once funded) | `gh.task.create` / `.update` |
| `POST /group-housing/tasks/:id/fund {version}` → `{detail, check{remaining, available, after}}` — the funding check with the fund book locked (422 `not_enough_funds` with `available`, `short`) | `gh.task.fund` |
| `POST /group-housing/tasks/:id/start` · `…/complete {version, date?}` · `…/unfund {version, reason}` (only without expenses) · `…/cancel {version, reason}` → detail (422 `task_not_funded`, `task_has_expenses`) | `gh.task.update` |
| `POST /group-housing/tasks/:id/expenses {date, amount, description, billRef?, partyId?, accountId}` → 201 detail — posted in the fund book (422 `overrun_needs_cover`, `overrun_blocked` with `over`) · `POST …/expenses/:expenseId/cancel {reason}` (voucher reversed) | `gh.expense.create` / `.delete` |
| `POST /group-housing/tasks/:id/overrun {amount, reason}` → 201 detail — a cover request under the project's policy with the postings preview (422 `overrun_blocked`, `cover_pending`, `contingency_exhausted`) | `gh.task.update` |
| `POST /group-housing/overruns/:id/approve {version, comment?}` · `…/reject {version, comment}` → detail (approve applies the policy: contingency drawn, extra installments next month, or the company's transfer) | `gh.overrun.approve` |

Defaults & replacement, lottery & allocation and closure (P5b-10, P5b-11). Posting actions also need access to the project's fund book.

| Route | Key |
|---|---|
| `GET /group-housing/projects/:id/defaulters` → `{rule{months, amount}, defaulters[{…, overdueAmount, overdueMonths, oldestDue, defaulterSince, replacement}], upToDate, replacements[]}` (flags refreshed) | `gh.replacement.read` |
| `POST /group-housing/projects/:id/replacements/preview` · `POST …/replacements {outgoingRosterId, incomingMemberId, units?, effectiveOn, payMode = joint_account, refundCount = 1, refundStart?}` → preview `{outgoing, incoming, units, figures{paidIn, forfeiture, adminFee, refundOwed, directPayment, duesTransferred, futureMonths, futureAmount, incomingPays, refunds[], postings[]}}` / 201 `{replacement}` (422 `not_active`, `replacement_open`, `already_on_roster`; 400 `same_member`, `too_many`, `before_last_paid`) | `gh.replacement.create` |
| `GET /group-housing/replacements/:id` → `{replacement{…preview, docNo, status, voucher, settlement{status, refundPaid, refunds[]}, checklist[], accounts}}` · `PATCH …/:id {…input, version}` (draft or rejected) · `POST …/cancel {version, comment?}` | `gh.replacement.read` / `.update` |
| `POST /group-housing/replacements/:id/submit {version}` | `gh.replacement.submit` |
| `POST /group-housing/replacements/:id/approve {version, comment?}` (posts the settlement in the fund book, moves open installments, adds the takeover installment, roster rows, refund schedule, checklist) · `…/reject {version, comment}` | `gh.replacement.approve` |
| `POST /group-housing/replacements/:id/refunds {refundId, date, accountId}` (Dr refund payable / Cr cash/bank; 422 `refund_paid`) | `gh.settlement.update` |
| `POST /group-housing/replacements/:id/checklist {item, done, date?, note?}` (all ticked + refunds paid → `settled`, land units pass to the incoming member) | `gh.transfer_checklist.complete` |
| `GET /group-housing/projects/:id/inventory` → `{rows[{type, sizeSft, apartments, landowner, entitled, ok}], missingEntitlement, unmatchedUnits, ready, minWitnesses, seats}` · `GET /group-housing/draws/:id` · `POST /group-housing/draws/:id/verify {seed?}` → `{seed, seedHash, hashMatches, rerunMatches, allocations}` (422 `draw_not_revealed` without a seed) | `gh.lottery.read` |
| `POST /group-housing/projects/:id/draws` (422 `draw_exists`) · `POST /group-housing/draws/:id/commit {version, witnessSeatIds}` (422 `entitlement_mismatch`, `too_few_witnesses`; 400 `not_a_seat`) | `gh.lottery.prepare` |
| `POST /group-housing/draws/:id/run {version, pool?}` (one pool or every pool left) · `…/reveal {version}` (stores the seed and `verified`) | `gh.lottery.draw` |
| `POST /group-housing/draws/:id/redraw {version, reason}` → 201 the new prepared draw (the old one superseded with its result; allocations cancelled; 422 `handover_done`) | `gh.lottery.redraw` |
| `GET /group-housing/projects/:id/allocation` → `{draws[], allocations[{…, unitCode, floor, type, status, handedOverOn, memberDue}]}` | `gh.allocation.read` |
| `POST /group-housing/allocations/:id/handover {date, checklist[], exception?}` (422 `dues_open` without the exception, `draw_not_revealed`) | `gh.allocation.update` |
| `GET /group-housing/projects/:id/closure` → `{checks[handovers, fund_balance, refunds, settlements, sign_off], canClose, closedOn}` · `POST …/closure/sign-off {note?}` · `POST …/closure/close {confirm: true}` (422 `closure_blocked` with the open checks; closes the project and its fund book) | `gh.closure.read` / `.update` |

Settlements and allocations are read-only registers in the generic entity API (`/e/group_housing.settlement`, `/e/group_housing.allocation`; writes refused with `use_replacement_screen` / `use_lottery_screen`); prints `gh_settlement_statement` and `gh_allotment_letter` (EN/BN).

Member portal (P5b-12). Every portal endpoint reads the signed-in member's own records (their roster rows, installments, deposits, ledger, allocations) — never an id the request names: another member's receipt is 404, like an unknown one.

| Route | Key |
|---|---|
| `GET /group-housing/portal/home` → `{member, projects, next{month, amount}, overdue{amount, months}, paidSoFar, hasPlan, onlinePayment, apartment{status, units}, progress{reached, total, now, next}, recent[]}` · `GET …/portal/account` → `{memberNo, name, phone, email, address, units, groups, purchases}` | `gh.portal.account.read` |
| `PATCH /group-housing/portal/account {phone?, email?, address?}` (through core_admin's public `updateContact`, audited on the member) | `gh.portal.account.update` |
| `GET /group-housing/portal/installments` → `{summary, rows[{month, amount, paid, status, kind}], ledger[], deposits[]}` · `GET …/portal/receipts/:id` (own only) | `gh.portal.installments.read` |
| `GET /group-housing/portal/apartment` → `{entitlements, allocations, draws[{seedHash, seed, verified}]}` (no other member's result) | `gh.portal.apartment.read` |
| `GET /group-housing/portal/progress` → `{projects[{milestones, tasks{planned, funded, inProgress, done}, now, next}]}` (no costs) | `gh.portal.progress.read` |
| `GET /group-housing/members/:id/portal` → `{user{username, status, lastLoginAt} \| null, invitationExpiresAt}` | `gh.member.read` |
| `POST /group-housing/members/:id/portal/invite` → `{access, link, expiresAt, sentTo}` — creates the member user (kind `member`, the member's party, the company, the system role "Member portal" = `gh.portal.*` scope `self`) on the first call, re-enables a disabled one, issues a 7-day single-use link and sends it by SMS (template `gh.portal_invitation`) · `POST …/portal/disable` (sign-in refused, sessions ended) | `gh.member.update` |

Reports, overview and notices (P5b-13). Through the report API and dashboards: the 14 `gh.*` reports (category `group_housing`; `gh.fund_statement` needs `project`, `gh.member_statement` needs `member_no` — 400 without) and dashboard `gh.company_home`. `GET /reports` items gain `description` (I18n text or null; `ReportDefinition.description`). The deposit is a read-only entity `/e/group_housing.deposit` (writes 422 `use_funding_screen`) with print `gh_deposit_receipt`. Domain events (outbox): `group_housing.defaulter.flagged`, `group_housing.task.funded`, `group_housing.task.blocked`, `group_housing.reconciliation.difference`, `group_housing.lottery.published`, `group_housing.handover.ready` — an event's plain payload values are template variables of the automations it triggers.

### 4.y Real-estate reports and dashboard (built P5-16)
Through the report API (`/reports/:key/run`, P2-15) and dashboards (`/dashboards/:key`, P2-16): `re.unit_availability`, `re.booking_register`, `re.sales_register`, `re.collection_register` (date, mode, officer), `re.collection_by_month`, `re.collection_by_mode`, `re.dues_aging` (0–30/31–60/61–90/90+), `re.collection_forecast` (by month), `re.customer_statement` (needs `doc`), `re.project_sales_collection`, `re.cancellation_register`, `re.commission_payable`, `re.landowner_allocation`, `re.budget_vs_actual`, `re.registration_handover`, `re.cheque_register` (pending/cleared/bounced), `re.rent_roll`, `re.rent_arrears`; dashboard `re.management`. Access `report.<key>` / `dashboard.re.management`; rows limited by the view's scope permission (below, 09 §4.5).

### 4.t CRM (built P5-05)
| Route | Key |
|---|---|
| `POST /crm/leads/:id/convert` → `{leadId, partyId, created}` — a customer party from the lead (an existing party with the same phone is linked instead) | `crm.lead.convert` |
| `POST /crm/capture-keys {label, sourceId?}` → 201 `{id, key, prefix}` — the key is returned once | `crm.capture_key.create` |

Leads, activities, site visits, sources, lost reasons and capture keys (read, label/source/active) use the generic entity API under `/e/crm.*`. A lead whose phone is already another lead's → 409 `DUPLICATE` (rule `duplicate_phone`), any spelling of the number; a `lost` lead needs a lost reason. Views: `lead.list`, `lead.pipeline` (kanban on `status`), `lead.follow_up`.

### 4.u3 Purchase (built P6-03, P6-04, P6-06)
| Route | Key |
|---|---|
| `GET /purchase/requisitions/:id/progress` → per line ordered and remaining quantities, quotations, comparison and orders | `pur.requisition.read` |
| `POST /purchase/requisitions/:id/orders {supplierId}` → 201 `{orders[{id, docNo}]}` — draft PO for what is still to order, without quotations (422 `requisition_not_open`, `nothing_to_order`, `not_supplier`) | `pur.order.create` |
| `GET /purchase/comparisons/:id/statement` → matrix of requisition lines × quotations (rate, VAT, landed rate, lowest, expired), the selection and its orders | `pur.comparison.read` |
| `PUT /purchase/comparisons/:id/selection {version, lines[{requisitionLineId, quotationLineId, reason?}]}` (409 `VERSION_CONFLICT`; 422 `comparison_not_draft`, `offer_not_found`, `not_quoted`, `quotation_expired`, `reason_required`) | `pur.comparison.update` |
| `POST /purchase/comparisons/:id/orders` → 201, one draft PO per chosen supplier (422 `comparison_not_approved`, `orders_exist`) | `pur.order.create` |

Requisitions, quotations, comparisons and orders use the generic entity API under `/e/purchase.*` (draft-only edits: 422 `requisition_not_draft`, `quotation_locked`, `comparison_not_draft`, `order_not_draft`, `duplicate_item`, `duplicate_quotation`, `line_not_in_requisition`, `item_mismatch`). Workflows `pur_requisition` (submit, close, cancel), `pur_comparison` (submit, cancel) and `pur_order` (submit, close = short-close, cancel) go through `/workflow` and the approvals inbox; PO approval checks the requisition remaining quantities under a row lock (422 `over_requisition`). Print `pur_purchase_order` (EN/BN).

P6-04 receiving and billing:

| Route | Key |
|---|---|
| `GET /purchase/orders/:id/receiving` → `{order{status, receiptStatus, billStatus, supplier}, lines[{itemCode, stocked, uom, ordered, received, billed, toReceive}], receipts[], bills[], canReceive, canBill}` (quantities in the order line's unit) | `pur.order.read` |
| `POST /purchase/orders/:id/receipts` → 201 `{id, docNo}` — draft goods receipt of what is still to come (422 `order_not_open`, `nothing_to_receive`) | `pur.grn.create` |
| `POST /purchase/orders/:id/bills {supplierInvoiceNo, supplierInvoiceDate?, billDate?}` → 201 `{id, docNo}` — draft bill of posted receipt lines not yet billed (3-way) and non-stock / service lines without a receipt (2-way), VDS / TDS suggested by the withholding provider (422 `order_not_billable`, `duplicate_invoice`, `nothing_to_bill`) | `pur.bill.create` |
| `GET /purchase/bills/:id/match` → per line the receipt or order it matches, billed vs order rate, `variancePct`, `matchStatus`, VAT / VDS / TDS; totals; `journal[{code, name, debit, credit}]` it posts (or posted), `journalProblem` | `pur.bill.read` |

Goods receipts and bills use the generic entity API (`/e/purchase.grn`, `/e/purchase.bill`, child `lines`; lines filled from the order when none are sent; drafts only: 422 `receipt_not_draft`, `bill_not_draft`, `line_not_in_order`, `duplicate_line`, `accepted_over_received`, `rejection_reason_required`, `receipt_required`, `receipt_mismatch`, `vds_over_vat`). Workflow `pur_grn`: `post` (422 `over_receipt` beyond the order plus the receipt tolerance, `billed_without_receipt`) and `cancel` (a reason; 422 `receipt_billed`). Workflow `pur_bill`: `submit` → approval `pur.bill.approve`, then `pur.bill.approve_variance` when `mismatch_count` > 0 → posted (422 `over_billed`, `receipt_required`) and `cancel` (a reason; reverses the voucher). Outbox events `purchase.bill.posted` / `purchase.bill.cancelled` carry taxable, VAT, VDS, TDS and payable for BD compliance (P8-03).

P6-06 work orders and running bills (feature `purchase.work_orders`):

| Route | Key |
|---|---|
| `GET /purchase/work-orders/:id/progress` → `{workOrder{status, total, billedTotal, billCount, rates, advanceAgreed / Paid / Recovered / Outstanding, retentionHeld, securityHeld}, lines[{boqCode, uom, qty, rate, billedQty, billedValue, donePct}], bills[{billNo, status, gross, netPayable}], advances[], openBill, canBill, canAdvance, advanceLeft, payFrom[]}` | `pur.work_order.read` |
| `POST /purchase/work-orders/:id/running-bills` → 201 `{id, docNo}` — draft running bill numbered RA max + 1, every BOQ line measured to date = billed so far (422 `work_order_not_open`, `running_bill_open`) | `pur.running_bill.create` |
| `POST /purchase/work-orders/:id/advances {amount, payFromAccountId, advanceDate?, referenceNo?}` → 201 `{id, docNo}` — draft advance (422 `work_order_not_open`, `advance_over_agreed`, `not_cash_bank`) | `pur.contractor_advance.create` |
| `GET /purchase/running-bills/:id/measurement` → `{bill{billNo, status, workOrder, overrunPct}, lines[{boqQty, rate, previousQty, cumulativeQty, thisQty, amount, limit}], totals{previousGross, gross, cumulativeGross, retention, security, advanceRecovery, advanceOutstanding, vds, tds, netPayable with their rates}, journal[], journalProblem}` | `pur.running_bill.read` |

Work orders, advances and running bills use the generic entity API (`/e/purchase.work_order` with child `lines`, `/e/purchase.contractor_advance`, `/e/purchase.running_bill` with child `lines`; drafts only: 422 `work_order_not_draft`, `advance_not_draft`, `running_bill_not_draft`, `running_bill_fixed` (work order of a bill), `not_contractor`, `contractor_inactive`, `deductions_over_100`, `boq_line_required`, `line_not_in_work_order`, `duplicate_line`, `below_previous`, `over_boq` at `lines[i].cumulative_qty`; 400 `read_only` for a line's billed quantity / value). Workflows: `pur_work_order` `submit` → approval `pur.work_order.approve` (needs a line), `complete` (a bill posted, none open: 422 `running_bill_open`, `nothing_billed`), `release` completed → closed (posts the release), `cancel` (a reason; 422 `work_order_in_use`); `pur_contractor_advance` `post` (on the advance date) and `cancel` (422 `advance_recovered`, `work_order_closed`); `pur_running_bill` `submit` → approval `pur.running_bill.approve` → posted on the day of approval (422 `nothing_measured`, `deductions_exceed_gross`) and `cancel` (a reason; only the latest posted bill, while the work order is approved: 422 `not_latest_bill`, `work_order_not_open`). Print `pur_running_bill` (EN/BN, landscape).

P6-07 reports, through the report API (`GET /reports`, `POST /reports/:key/run`, P2-15), category `purchase`: `pur.requisition_status`, `pur.order_register`, `pur.pending_deliveries`, `pur.price_history`, `pur.price_summary` (lowest / average / highest / times / last date per item and supplier), `pur.contractor_bills` (feature `purchase.work_orders`); `pur.site_receipts` is filed under category `inventory`. Access `report.<key>`; rows limited by `pur.requisition.read`, `pur.order.read`, `pur.work_order.read` or `pur.grn.read`. The supplier ledger is accounting's `party_ledger` (§4.z). Web: Purchase ▸ Purchase reports (`/purchase/reports`, `menu.pur.reports`).

### 4.u4 HR (built P7-01 to P7-05)
Departments, designations, grades, shifts, employees, lifecycle events, holidays, leave types and leave applications use the generic entity API (`/e/hr_payroll.department`, `designation`, `grade`, `shift`, `employee`, `employee_event`, `holiday`, `leave_type`, `leave`). Employees: `code` from the `hr.employee` series when left empty (400 `required` without a series); job fields (department, designation, grade, posting, status, last working day) and `party_id` are `read_only` after creation; 400 `manager_loop`/`self` on the reporting manager; 422 `employee_in_use` on delete. Events: 400 `read_only` for system fields, 422 `event_not_draft`, `employee_separated`, `before_joining`, `already_confirmed`, `not_an_increase`, 400 `required`/`no_change`. Workflow `hr_employee_event`: `submit` → approval `hr.event.approve` (never by the requester) → applied; `cancel` drafts only, with a comment. Leave: 400 `before_from`, `crosses_year`, `not_allowed` (half day), `not_eligible`, `no_working_days`, `read_only` (`days`); 422 `leave_not_draft`, `employee_separated`, `overlapping_leave`, `insufficient_balance`. Workflow `hr_leave`: `submit` (days > 0) → approval `hr.leave.approve` → days used; `cancel` from draft or approved with a comment (approved days given back). Attendance (P7-03): `/e/hr_payroll.attendance` for days entered by hand (status worked out from the times; 400 `future`, `before_joining`, `after_leaving`; 422 `attendance_locked` for days from an import or a correction); `/e/hr_payroll.attendance_adjustment` (`ATA`; 400 `read_only`, `required`, `future`; 422 `open_adjustment`, `adjustment_not_draft`), workflow `hr_attendance_adjustment`: `submit` → approval `hr.attendance.approve` → the day rewritten and kept from later imports; `cancel` drafts only with a comment. Salary (P7-04): `/e/hr_payroll.salary_component` (400 `percent_range`, `invalid_formula`, `basic_kind`; 422 `component_in_use` for kind/role or delete), `/e/hr_payroll.salary_structure` with `lines` (422 `basic_missing`, `one_basic`, `basic_calc`, `one_remainder`, `remainder_kind`, `duplicate_component`, `percent_range`, `invalid_formula`, `unknown_variable` at `lines[i].component_id`; `structure_in_use` on delete), `/e/hr_payroll.employee_salary` (`SAL`; breakdown written on save; 422 `earnings_exceed_gross`, `earnings_not_gross`, `negative_amount`, `salary_not_draft`, `employee_separated`), workflow `hr_employee_salary`: `submit` (net > 0) → approval `hr.salary.approve` → in force from its date and the employee's `gross_salary` set (422 `effective_before_current`). An approved increment event creates the next salary on the same structure. Employee `gross_salary` is 400 `salary_by_assignment` once a salary is approved.

| Route | Key |
|---|---|
| `GET /hr/employees/:id/history` → `{employee, entries[{id, docNo, type, status, effectiveDate, reason, changes[{field, from, to}]}]}` — joining and every live event, newest first | `hr.event.read` |
| `GET /hr/leave/balances/:employeeId?year=` → `{employee, year, items[{leaveTypeId, code, name, nameBn, paid, allowNegative, carried, accrued, adjusted, used, pending, available}]}` | `hr.leave.read` |
| `POST /hr/leave/balances/adjust {employeeId, leaveTypeId, year, days, reason}` → `{balanceId, adjusted, available}` — whole or half days, audited (422 `below_zero`) | `hr.leave.adjust` |
| `POST /hr/leave/accrue {year?}` → `{year, employees, balances}` — recompute the year's balances (the daily job `hr.leave_accrual`) | `hr.leave.adjust` |
| `POST /hr/leave/types/load-standard` → `{added[], skipped}` — BD Labour Act types not there yet | `hr.leave_type.create` |
| `GET /hr/holidays?year=` → `{year, items[{id, date, name, nameBn, kind, note}]}` | `hr.holiday.read` |
| `POST /hr/holidays/load-fixed {year}` → `{year, added, skipped}` — the `hr_payroll.fixed_holidays` setting's dates | `hr.holiday.create` |
| `POST /hr/attendance/import/preview {fileId}` → `{fileName, headers[], sample[][], rowCount, suggested{employee?, date?, in?, out?, punch?}}` — the user's own CSV/XLSX upload | `hr.attendance.import` |
| `POST /hr/attendance/import {fileId, mapping{employee, date?, in?, out?, punch?}, from?, to?, markAbsent}` → `{importId, format, from, to, totalRows, failedRows, employees, daysWritten, daysKept, errors[{row, message}]}` — a daily sheet (date + in [+ out]) or a punch log (punch); at most 62 days (422 `period_too_long`, `nothing_to_import`; 400 `unknown_column`) | `hr.attendance.import` |
| `GET /hr/attendance/imports` → `{items[{id, fileName, format, from, to, totalRows, failedRows, daysWritten, daysKept, at}]}` — the latest 20 | `hr.attendance.import` |
| `GET /hr/attendance/employees/:id/month?month=YYYY-MM` → `{employee, month, from, to, days[{date, status, inTime, outTime, workedMinutes, lateMinutes, earlyMinutes, overtimeMinutes, incomplete, adjusted, source}], summary}` | `hr.attendance.read` |
| `GET /hr/attendance/summary?employeeId&from&to` → `{days, present, late, halfDay, absent, leave, holiday, weeklyOff, lateAbsentDays, absentDays, payableDays, overtimeMinutes, overtimeHours}` — what payroll uses (≤ 62 days) | `hr.attendance.read` |
| `POST /hr/payroll/salary/standard` → `{componentsAdded[], structureCreated, structureId}` — the Bangladesh components and structure `STD` when missing | `hr.salary_structure.create` |
| `POST /hr/payroll/salary/preview {structureId, gross, pfMember}` → `{lines[{code, name, nameBn, kind, role, calc, amount, inGross}], earnings, deductions, net, grossEarnings}` — nothing written | `hr.salary_structure.read` |
| `GET /hr/payroll/employees/:id/salary` → `{employee, current{id, docNo, effectiveFrom, gross, earnings, deductions, net, lines[]} \| null, history[{id, docNo, effectiveFrom, gross, net, structure, status, source, current}]}` | `hr.salary.read` |
| `GET /hr/payroll/prepare?period=YYYY-MM&runType=salary\|bonus` → `{period, runType, activeEmployees, withoutSalary[{id, code, name}], attendanceEmployees, attendanceFeature, existingRunId, recurringAdjustments, postingDate, incomeYear, taxSlabsMissing}` — the New run checks | `hr.payroll_run.read` |
| `POST /hr/payroll/runs {period, runType, bonusName?, postingDate?, employeeIds?, note?}` → 201 `{id}` (409 `run_exists`) | `hr.payroll_run.create` |
| `GET /hr/payroll/runs` → `{runs[{id, period, runType, bonusName, status, computeStatus, needsRecompute, employeeCount, totalNet, createdAt}]}` | `hr.payroll_run.read` |
| `GET /hr/payroll/runs/:id` → `{run{…, computeProgress, errorCount, blockedCount, attentionCount, voucher, paymentVoucher, excluded[]}, totals, previousTotals, payslips[{employeeId, code, name, department, designation, status, error, payMethod, gross, earnings, deductions, tax, net, previousNet, attention[], adjustments}]}` | `hr.payroll_run.read` |
| `POST /hr/payroll/runs/:id/compute` → 202 `{queued}` — the worker (event `hr_payroll.payroll.compute_requested`) works out every payslip, one transaction per employee; the run carries the progress | `hr.payroll_run.create` |
| `GET /hr/payroll/runs/:id/payslips/:employeeId` → `{payslip{…, lines[], projection} \| null, employee, previousLines[], adjustments[], stale}` | `hr.payroll_run.read` |
| `POST /hr/payroll/runs/:id/adjustments {employeeId, kind, name, amount, reason, taxable, recurring}` → 201; `DELETE /hr/payroll/runs/:id/adjustments/:adjustmentId`; `POST /hr/payroll/runs/:id/exclude {employeeId, excluded}` — drafts only (422 `run_locked`); a computed run becomes "recompute needed" | `hr.payroll_run.update` |
| `GET /hr/payroll/runs/:id/posting-preview` → `{postingDate, lines[{account, costCenter, party, debit, credit}], debit, credit, balanced}` | `hr.payroll_run.read` |
| `GET /hr/payroll/runs/:id/bank-advice` → `{period, banks[{bank, count, total, rows[]}], cash{count, total, rows[]}}` — posted or paid runs; the screen writes one CSV per bank | `hr.payroll_run.read` |
| `GET /hr/payroll/pay-accounts` → `{accounts[{id, code, name, nameBn, kind bank\|cash}]}` | `hr.payroll_run.read` |
| `PUT /hr/payroll/runs/:id/payment {payDate, bankAccountId, cashAccountId, emailPayslips, version}` → `{version}` — posted runs, before `pay` | `wf.hr_payroll_run.pay` |
| `POST /hr/payroll/tax-slabs/standard {incomeYear}` → `{incomeYear, added}` — the standard slabs per category when missing | `hr.tax_slab.create` |

P7-05: runs move through the workflow API (`POST /e/hr_payroll.payroll_run/:id/transition`): `submit` (only when computed, nothing changed since, no error or negative-net payslip, at least one employee — else 409 `INVALID_STATE`) → approval `hr.payroll_run.approve`, a second step `hr.payroll_run.approve_high` when the net is above `hr_payroll.payroll.approval_limit`; `reopen` (approved → draft, comment), `post` (approved → posted: one journal voucher), `pay` (posted → paid: the payment voucher, payslips e-mailed when asked), `cancel` (draft, comment). Loans and advances (`/e/hr_payroll.loan`, series `LN`) are paid out on approval (`wf.hr_loan.submit`, approval `hr.loan.approve`) and recovered by installments in salary runs; tax slabs and investment declarations use the entity API (`/e/hr_payroll.tax_slab`, `tax_declaration`). Payslips print through the print API (template `hr_payslip`, entity `hr_payroll.payslip`). Reports (category `hr`): `hr.salary_sheet`, `hr.pf_ledger` (feature `hr_payroll.payroll.pf`), `hr.tax_deductions`, `hr.payroll_cost`.

### 4.u5 Sales — general (built P7-06)
Price lists, quotations, invoices, credit notes and receipts use the generic entity API (`/e/sales.price_list`, `quotation`, `invoice`, `credit_note`, `receipt`) and the workflow API: quotation `send | accept | reject | invoice | cancel` (`invoice` makes a draft invoice), invoice `post | cancel` (post issues stocked lines at the warehouse's average cost and writes the voucher; cancel needs a reason and nothing received or credited — 422 `invoice_settled` / `invoice_has_credit_notes`), credit note `submit` (202, approval `sal.credit_note.approve`, posted when approved) and `cancel`, receipt `post | cancel` (a receipt posted without allocations settles the earliest due invoices first).

| Route | Key |
|---|---|
| `GET /sales/invoices/:id/settlement` → `{invoice{id, docNo, status, customerId, customer, invoiceDate, dueDate, daysOverdue, taxable, vat, total, received, credited, outstanding, paymentStatus, cost, margin}, receipts[{id, docNo, date, method, amount, status}], creditNotes[{id, docNo, date, reason, total, applied, status}], journal[], journalProblem}` | `sal.invoice.read` |
| `GET /sales/receipts/:id/allocations`, `GET /sales/credit-notes/:id/allocations` → `{document{kind, id, docNo, status, posted, customerId, customer, date, amount, allocated, unallocated}, allocations[{invoiceId, docNo, invoiceDate, dueDate, total, outstanding, amount, allocatedOn}], openInvoices[], journal[], journalProblem}` | `sal.receipt.read` / `sal.credit_note.read` |
| `POST /sales/receipts/:id/allocate`, `POST /sales/credit-notes/:id/allocate {allocations?[{invoiceId, amount}]}` → the card — none = earliest due first; posted documents only (422 `not_posted`, `nothing_left`, `no_open_invoices`, `over_allocated`, `over_outstanding`) | `sal.receipt.allocate` / `sal.credit_note.allocate` |
| `GET /sales/customers/:id/statement?from&to` → `{customer{id, code, name, nameBn, address, phone}, from, to, opening, rows[{date, kind invoice\|receipt\|credit_note, id, docNo, reference, debit, credit, balance}], closing, onAccount, aging{current, d1_30, d31_60, d61_90, over_90, total}, openInvoices[]}` — 400 when `to` is before `from` | `sal.statement.read` |

Prints `sal_invoice` (A4, VAT per line) and `sal_receipt` (A5 landscape) via `/print`; reports `sal.register`, `sal.receivables_aging`, `sal.vat_output`.

### 4.u6 BD compliance (built P8-01, P8-03)
VAT rates, VDS / TDS rates (with steps), supplier tax profiles, challans and certificates use the generic entity API (`/e/bd_compliance.vat_rate`, `withholding_rate`, `tax_profile`, `tax_deposit`, `certificate`); the register `/e/bd_compliance.withholding` is read-only. Workflows: challan `post` (needs the challan number; Dr VDS / TDS payable per supplier, Cr the cash or bank account; 422 `challan_no_required`, `no_lines`, `already_deposited`) and `cancel` (reason; voucher reversed, deductions open again); certificate `issue` and `cancel`. A new challan or certificate saved without lines takes the open deductions of its kind (and supplier) in its period. Cancelling a supplier bill or running bill whose deduction is deposited or certified is refused (422 `withholding_deposited` / `withholding_certified`).

| Route | Key |
|---|---|
| `GET /bd/overview` → `{vatRates, propertyRates, withholdingRates, profiles, propertyVat added\|none, open{vds{count, amount, oldest}, tds{…}}}` | `bd.vat_rate.read` |
| `POST /bd/rates/load-standard` → `{vat[], withholding[]}` — the standard rates whose codes the company doesn't have (vendor data, to be checked against the law in force) | `bd.vat_rate.create` |

Print `bd_certificate` (A4); reports `bd.withholding_register`, `bd.withholding_payable`. Real estate: `GET /real-estate/bookings/:id` adds `vat {pct, code, amount} | null` (property VAT on top of the price: fixed when confirmed, today's quote while open) and schedules carry `vat` dues; schedule rows entered by users (custom schedule, reschedule) can't be `vat`.

### 4.u7 Online payments (built P8-04, P8-05)
Links, transactions and settlements are read through the generic entity API (`/e/payments_sslcommerz.link`, `transaction`, `settlement`; made only by the routes below); a link is cancelled and a settlement reversed through the workflow API (`cancel`, a reason).

| Route | Key |
|---|---|
| `GET /payments/gateway` → `{configured, mode, storeId, hasPassword, publicUrl, clearingAccountId, chargesAccountId, linkValidDays, active, testedAt, testResult, ipnUrl, cashBankAccounts[]}` — the password is never returned; a new set-up suggests the mapped clearing / charges accounts | `pay.gateway.read` |
| `PUT /payments/gateway {mode, storeId, storePassword?, publicUrl, clearingAccountId, chargesAccountId, linkValidDays, active}` — `storePassword` absent keeps, null clears; the clearing account must be cash / bank type (400 `not_cash_bank`) | `pay.gateway.update` |
| `POST /payments/gateway/test` → `{ok, message}` — asks SSLCommerz's transaction query with the saved credentials | `pay.gateway.update` |
| `POST /payments/links {bookingId, amountKind due_now\|fixed, amount?, validDays?, send, locale?, note?}` → 201 `{id, url, expiresAt, amountNow, sentTo}` — the URL is shown once; 422 `gateway_not_ready`, `not_receiving`; 400 `over_outstanding`, `below_min` / `above_max` (10–500,000 per payment) | `pay.link.send` |
| `POST /payments/transactions/:id/check` → `{status, collectionNo, message}` — asks the gateway about the tran_id; a payment it confirms makes the receipt | `pay.transaction.check` |
| `POST /payments/settlements/preview {fileId, mapping?}` → `{fileName, headers, suggested, rows[{row, tranId, transactionId, gross, fee, net, problem}], matched, gross, fee, net, bankAccounts[]}` | `pay.settlement.import` |
| `POST /payments/settlements {fileId, mapping{tranId, gross?, fee?, net?}, settlementDate, bankAccountId, reference?}` → 201 `{id, docNo, lines, gross, fee, net, skipped}` — 422 `nothing_matched` | `pay.settlement.import` |

Public, no sign-in (`/api/v1/public/payments/*`, limited per client IP: page 60, start 10, gateway 300 a minute):

| Route | |
|---|---|
| `GET /payments/links/:token` → `{state active\|paid\|cancelled\|expired, company, customer, project, unitCode, docNo, dues[], dueNow, amount, capped, reason, gatewayReady, sandbox, expiresAt, paidAt}` (404 unknown) | the pay page |
| `POST /payments/links/:token/start` → `{redirectUrl}` (the SSLCommerz page) — 422 `link_paid` / `link_expired` / `link_cancelled`, `gateway_not_ready` | start a payment |
| `POST /payments/sslcommerz/ipn` (form) → 200 `OK` | SSLCommerz IPN (register the address in the merchant panel) |
| `POST\|GET /payments/sslcommerz/return/success\|fail\|cancel` (form) → 303 to `<publicUrl>/pay/result?t=<tran_id>` | the browser's return |
| `GET /payments/result/:tranId` → `{status, amount, receiptNo, company, tranId}` | the result page |

The IPN and the return are never trusted on their own: a VALID claim is confirmed with SSLCommerz's Order Validation API (`validator/api/validationserverAPI.php`) for the same tran_id, amount and BDT before the money receipt is made (idempotency key `pay:<tran_id>`), so a repeated IPN or return makes no second receipt.

### 4.u2 Inventory (built P6-01, P6-02, P6-05)
| Route | Key |
|---|---|
| `GET /inventory/items/:id/stock` → `{item{code, name, uom, stocked, reorderLevel}, warehouses[{code, name, kind, qty, avgCost, value, lastMoveDate}], total{qty, value, avgCost, belowReorder}, moves[10 latest {date, kind, warehouse, qty, value, qtyAfter, sourceNo, reversal}]}` (this company's warehouses; quantities in the base unit) | `inv.stock.read` |

Units, categories, items (child `conversions`), warehouses and opening stock (child `lines`) use the generic entity API under `/e/inventory.*` (422 `item_in_use`, `warehouse_in_use`, `uom_in_use`, `opening_not_draft`; 400 `same_as_base`, `duplicate`, `not_stock_item` on lines). Opening stock posts and cancels through the workflow API: `POST /e/inventory.stock_opening/:id/transition {transition: 'post' | 'cancel', comment}` (`wf.stock_opening.post|cancel`; cancel needs a comment; 422 `whole_units`, `unit_not_set`, `duplicate_item`, `no_lines`, `stock_used`). Reports `inv.stock_balance` and `inv.stock_ledger` (needs `item`) through the report API.

P6-05: issues to projects, transfers, adjustments and stock counts use the generic entity API (`/e/inventory.stock_issue`, `stock_transfer`, `stock_adjustment`, `stock_count`, child `lines`; numbered when created; drafts only: 422 `issue_not_draft`, `transfer_not_draft`, `adjustment_not_draft`, `count_not_draft`, `same_place`, `duplicate_item`, `rate_not_for_out`, `unit_not_set`, `whole_units`; 400 `not_stock_item`, `read_only` — including a count line's `system_qty`). Workflows: `stock_issue` and `stock_transfer` `post` (needs a line) and `cancel` (a reason); `stock_adjustment` and `stock_count` `submit` → approval (`inv.adjustment.approve` / `inv.count.approve`; a count needs every line counted) → posted on the day of approval, and `cancel`. Posting answers 422 at the line: `insufficient_stock`, `backdated_move`, `rate_required` (stock coming in where nothing is held and no rate given); cancelling 422 `stock_used`.

P6-07 reports (report API, category `inventory`, rows limited by `inv.stock.read`): `inv.project_consumption` (grouped by project and item; params project, item, warehouse, from, to), `inv.reorder`, `inv.valuation` (param `as_of`, default all moves = today; warehouse, category).

| Route | Key |
|---|---|
| `POST /inventory/counts/:id/load` → `{added, lines}` — fills a draft count with every item its warehouse holds (of its category, if set) and what the system holds now; lines already there keep their counted quantity and take the system's quantity again (422 `count_not_draft`) | `inv.count.update` |

Budgets and assets use the generic entity API (`/e/accounting.budget` with child `lines`, `/e/accounting.asset`); budget transitions `approve` / `reopen` (`wf.budget.<t>`, hooks also require `acc.budget.approve`). With a block-mode budget, voucher `submit` and `post` answer 422 `BUSINESS_RULE` / `budget_exceeded`. The scheduled job `accounting.depreciation` (daily, Auto by default, Manual in platform settings) posts last month for every company, once.

Vouchers, accounts, mappings, parties and cost centres use the generic entity API (`/e/accounting.voucher`, `/e/accounting.account`, `/e/accounting.account_mapping`, `/e/core_admin.party`, `/e/core_admin.cost_center`); voucher transitions use `/e/accounting.voucher/:id/transition` (`wf.voucher.<transition>`). `GET /e/:entity/:id` now also returns titles of child-row lookups as `<table field>.<lookup field>` (e.g. `lines.party_id`).
