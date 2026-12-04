# Module: Core / Admin (`core_admin`)

Always installed. Provides platform screens to client super admins.

## Features
- **Companies & branches**: legal info, logos, letterheads, BIN/TIN, base currency, fiscal year start. Fund books (`kind = 'fund'`, accounting.md §1.1) are created by the group-housing module, listed under their project, not in the company switcher.
- **Documents**: files stored against records (land, Group, member, project, committee, …) with categories; design and planning documents keep a **revision history** (new version supersedes the old, with a note; 06 `attachments`).
- **Dashboards**: role-free default home dashboards per enabled module (e.g. group-housing company dashboard: lifecycle pipeline, this month's collection, needs-attention queue); access via `dashboard.<key>`.
- **Users** (screen built in P1-04b: list with scope + field masking, create with temporary password, edit, activate/deactivate, unlock, sign out everywhere, companies, roles, overrides, effective permissions, history): create/deactivate (counts against license named-user limit), reset password, force MFA, company/branch access, project access (for real estate scoping), link to employee. **Member users** (kind `member`, portal only) are invited from the member record and counted separately from named staff users (license `memberUsers` limit).
- **Access Control (full RBAC)**: client admin creates/clones/edits roles, permission matrix with data scope, amount limits and conditions, field-level access (hidden/read/edit/mask), menu/report/dashboard/print access, workflow approval rights, per-company role assignment, user overrides and delegation, effective-permission viewer, "view as user", SoD rules, change history. Vendor role templates are starting points only. Full spec: `09-SECURITY-RBAC.md §2`.
- **Features page (read-only)**: shows which modules/features are enabled in this ERP (from the signed license).
- **Settings**: per module settings exposed as typed forms (schema from metadata `Setting` definitions); some settings locked to vendor (Studio only).
- **Master data**: parties, currencies & rates, UoM, tax codes, payment terms, cost centers, BD geography.
- **Number series** (built P1-09, `/admin/number-series`): per company and document type — format builder with live preview, the company's `{FY}` style, next number; editable with `core.number_series.create/update` (the vendor feature flag on top with P3-05); numbering locked once numbers are issued (03 §10).
- **Integrations**: SMS gateway (provider adapter: generic HTTP, SSL Wireless, BulkSMSBD...), SMTP, SSLCommerz credentials (store encrypted).
- **Audit log viewer**: filter by user, entity, action, date; before/after diff.
- **System page**: runtime version, package version, license status/limits/expiry, last heartbeat, backups status, "check for updates", maintenance mode.
- **Imports**: XLSX/CSV import wizard for any entity (template download, column mapping, validation preview, error file).
- **Notifications center**, **approval inbox**, **global search** (Postgres full-text across title/search fields of entities user can read).
- **User preferences**: language EN/BN, theme, saved views, dashboard default.

## Permissions
Declared in `modules/core-admin/src/manifest.ts` (P1-04), plus the vendor-locked `system.license.view_keys` and `system.package.apply`. `core.user.*`, `core.role.read|create|update|delete|export|import|assign`, `core.rbac.override`, `core.rbac.view_as`, `core.rbac.sod`, `core.rbac.approve`, `core.rbac.delegate` (P1-04c), menus `menu.admin.users|roles|sod|approvals|number_series`, `core.number_series.read|create|update` (P1-09), `core.file.upload` (P1-08), `core.company.*`, `core.settings.*`, `core.audit.read`, `core.import.*`, `core.system.read|update`.
