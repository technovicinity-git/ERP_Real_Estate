# 01 — Product Requirements Document (PRD)

## 1. Vision
A single, master-built ERP product that the vendor configures per client (modules, forms, fields, workflows, documents, reports) without writing code for 80–90% of requirements, delivered either on the client's own VPS or as SaaS, and protected so clients cannot copy, resell or use unlicensed features.

## 2. Target market
Primary: **real estate companies in Bangladesh**, then South Asia / Middle East.

| Segment | Typical needs |
|---|---|
| Apartment developers | Projects → buildings → floors → flats, landowner (joint-venture) share, bookings, installment collection, construction costing, handover, registration |
| Group housing developers | Buyer Groups buy units on a land, then fund their project through a joint account: members & Groups, committees, BOQ/budget planning, installments derived from the budget, construction against available funds, defaults & replacement, lottery allocation, member portal (`08-MODULES/group-housing.md`) |
| Land / plot developers | Land acquisition (mouza, dag, khatian), plot layout, plot booking, installment, mutation & registration |
| Commercial developers | Shops/office spaces, parking, sale + lease |
| Property managers / rental | Lease contracts, monthly rent, service charge, utilities, maintenance tickets |
| Agencies / brokers | Agents, leads, commissions |

## 3. Personas
| Persona | Where | Goals |
|---|---|---|
| **Vendor Admin** (you) | Control Plane | Onboard clients, sell modules, issue licenses, push updates |
| **Implementation Consultant** (your team) | Control Plane → Studio | Configure forms, fields, workflows, templates per client |
| **Vendor Support** | Control Plane | See instance health, license status, impersonate with consent |
| **Client Super Admin** | ERP Runtime | Manage users, roles, companies, master data (no structural customization) |
| **Sales Executive** (client) | ERP Runtime | Leads, unit availability, holds, bookings |
| **Collection Officer** | ERP Runtime | Installment dues, money receipts, reminders |
| **Accountant** | ERP Runtime | Vouchers, reconciliation, VAT, financial statements |
| **Project Engineer / Manager** | ERP Runtime | Construction budgets, requisitions, progress |
| **HR Officer** | ERP Runtime | Employees, attendance, payroll |
| **Management** | ERP Runtime | Dashboards, sales/collection/cash position |
| **Funding / project accountant** (group housing) | ERP Runtime | Joint-account collections, member ledgers, reconciliation, task funding |
| **Committee member** (group housing) | ERP Runtime (limited) / Member portal | Approve plan revisions, replacements, overrun cover; witness the lottery |
| **Group member** (group housing) | Member portal (inside erp-web) | Own units, installments, payments, apartment, project progress |

## 4. Product components
1. **Master ERP (Control Plane)** — vendor-hosted. Client registry, module catalog, Studio (customization), package builder, license server, release/update server, instance monitoring, billing of subscriptions.
2. **ERP Runtime** — what the client uses. Renders everything from the installed config package. Same binary for every client.
3. **Installer/Updater** — CLI that installs/upgrades the runtime on a client VPS and pulls signed packages/releases.

## 5. Customization requirements (the 80–90% goal)
Configurable by vendor team, **without code**, per client:

| Area | Configurable |
|---|---|
| Modules | Enable/disable modules and sub-features (feature flags) |
| Fields | Add custom fields to any standard entity (text, number, money, date, select, multi-select, lookup, file, checkbox, formula, child table); hide/rename/reorder standard fields; required/read-only/default/validation rules; conditional visibility |
| Forms | Layout (tabs, sections, columns), field order, labels (EN/BN), help text, conditional sections, child tables |
| Custom entities | New master/transaction entities (e.g. "Site Visit", "Utility Connection") with own forms, lists, permissions |
| Lists/views | Columns, filters, default sorting, saved views, kanban by status |
| Workflows | States, transitions, approval chains (by permission/user/manager, amount, branch), SLA, notifications |
| Automation | "When X happens and condition Y, do Z" (set field, create record, send email/SMS, call webhook) |
| Numbering | Series formats per document type/company/branch/fiscal year (`INV-{BR}-{FY}-{#####}`) |
| Print templates | Invoices, money receipts, allotment letters, agreements, payslips — HTML templates with variables, letterhead per company, BN/EN |
| Reports | Query-builder reports (columns, groupings, filters, totals, charts), pivot, scheduled email |
| Dashboards | Widgets (KPI, chart, list); access via `dashboard.<key>` permissions |
| Menus | Menu structure, labels, icons; visibility via `menu.<key>` permissions |
| Notifications | Email/SMS templates and triggers |
| Master data | Seed lists (unit types, payment terms, chart of accounts template) |
| Localization | Default language, date/number formats, currency, fiscal year |

Not configurable without code (≈10–20%): new integrations, complex calculation engines, unusual posting logic → done as **plugins** (see 03 §9).

## 6. V1 scope
| Module | V1 | Notes |
|---|---|---|
| Core/Admin | ✅ | Users, roles, companies, branches, settings, audit |
| Accounting | ✅ | COA, vouchers, GL, AP/AR, bank, cost centers (projects), statements |
| Real Estate | ✅ | Projects, land, inventory of units, booking, sales, installments, collections, landowner, handover, registration, commissions, rental (basic) |
| Group Housing | ✅ | Group lands & land units, members & Groups, unit sales, group projects & roster, committees, BOQ/budget/installment derivation, joint account (fund books), execution with funding check, defaults & replacement, lottery allocation & closure, member portal (`08-MODULES/group-housing.md`) |
| CRM | ✅ (light) | Leads, follow-ups, site visits — real estate sales need it |
| Purchase | ✅ | Requisition, PO, GRN, supplier bills |
| Inventory | ✅ | Construction materials per site/warehouse, issues to projects |
| Sales (general) | ✅ | Non-property sales/invoicing (services, misc.) |
| HR & Payroll | ✅ | Employees, attendance import, leave, payroll, BD tax |
| Reports & Dashboards | ✅ | Engine + standard reports |
| BD Compliance | ✅ | Mushak forms, VDS/TDS, payroll tax |
| Payments – SSLCommerz | ✅ | Online installment payment links |
| Mobile app | ❌ | Responsive web only |
| Manufacturing, POS | ❌ | Later |

## 7. Non-functional requirements
| Area | Requirement |
|---|---|
| Performance | List pages < 1s p95 with 100k rows; form save < 500ms p95; reports async if > 5s |
| Scale (per instance) | 300 concurrent users, 10M ledger rows |
| Availability | SaaS 99.5%; VPS depends on client infra, with health monitoring |
| Security | OWASP ASVS L2; encryption in transit (TLS); argon2id passwords; 2FA optional |
| Audit | Every create/update/delete/approve/print logged with before/after |
| Backup | Daily automated DB backup with 14-day retention; restore tested by installer |
| Localization | EN/BN UI, BN numerals optional in prints, BDT words ("Taka ... only") |
| Accessibility | Keyboard-friendly forms, WCAG AA contrast |
| Browser | Latest Chrome, Edge, Firefox, Safari |
| Offline | Runtime keeps working up to license grace period without internet |

## 8. Success metrics
- New client go-live in ≤ 3 weeks using only Studio configuration
- ≥ 85% of client change requests delivered without code
- Zero cross-client code differences in the core
- No unlicensed instance runs past grace period

## 9. Out of scope (V1)
Native mobile apps, client self-service customization, marketplace, AI features, e-commerce storefront.
