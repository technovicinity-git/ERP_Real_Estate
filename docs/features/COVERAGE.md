# Feature coverage — "Real Estate Developer ERP: Modules & Features"

Source: `Real_Estate_ERP_Modules_and_Features.docx` (this folder). Every feature line of that
document is mapped to where the specification covers it.

**Status** — ✅ already covered · ➕ added in this review (2026-12-02) · ✱ covered differently (decision noted).

**Decisions taken in the review:**
1. Group-based housing is a **new licensable module** `group_housing`, next to developer sales (`real_estate`).
2. Each project's **joint account is a separate fund book** in accounting (company of kind `fund`).
3. The **member portal lives inside erp-web** (`/portal`, member users, data scope `self`).
4. **No role switcher**: access stays the union of permissions (AGENTS rule 12).

## Overview and apps
| Document | Status | Where |
|---|---|---|
| Full lifecycle of a group-based housing development | ➕ | `08-MODULES/group-housing.md` (whole module), PRD §2 segment |
| Company Office Web Application | ✅ | erp-web (02, 11 §3, 14) |
| Member Portal (separate self-service view) | ✱➕ | Inside erp-web as `/portal` — 02 §3, 09 §1.1, group-housing §13 |

## Platform Setup & Administration
| Document | Status | Where |
|---|---|---|
| System foundation: shell, navigation, per-company configuration, BDT, project and land numbering | ✅ | P0-11 shell, core-admin (companies, settings, number series), 03 §10 |
| Roles & access — "role switcher" | ✱ | RBAC 09 §2 (union of roles, per-company roles, view-as); no role switcher — 09 §2.5 |
| Company dashboard: lifecycle pipeline, this month's collection, needs-attention queue | ➕ | group-housing §12 (`gh.company_home`), core-admin "Dashboards", 14 §5.1 |
| Printing & export (receipts, checklists, PDF/Excel) | ✅ | 03 §11–12, core-print, reports exports |
| Document & record management with revision history | ✅➕ | `attachments` (06) + versions/supersedes ➕, core-admin "Documents" ➕ |
| Approval & revision workflow (BOQ, budget, committee, allocation) | ✅➕ | Workflow engine 03 §8; group workflows `gh.plan.approval`, `gh.committee.registration`, `gh.replacement.approval`, `gh.overrun.approval` ➕ |

## 1. Land Acquisition
| Document | Status | Where |
|---|---|---|
| Land register (location, size, acquisition type, sale status) | ✅➕ | real-estate §2.2 (parcels); group lands register group-housing §1 ➕ |
| Two acquisition types: purchase / deal | ✅➕ | real-estate §2.2–2.3; `gh_lands.acquisition_type` ➕ |
| Purchase land detail (cost, registration, unit inventory) | ✅➕ | real-estate §2.2; group-housing §1 ➕ |
| Deal land detail (owner vs company share, terms) | ✅ | real-estate §2.3 (landowner agreements), group-housing §1 |
| Land owners register | ✅➕ | `re_landowner_agreements`; `gh_land_owners` ➕ |
| Unit-level sale status rolling up to the land | ➕ | `gh_land_units` (available/reserved/sold), group-housing §1 |

## 2. Groups & Members
| Document | Status | Where |
|---|---|---|
| Member register (once, independent of any Group) | ➕ | `gh_members`, group-housing §2 |
| Group formation and member assignment | ➕ | `gh_groups`, `gh_group_members` |
| Group-to-land assignment with live unit preview | ➕ | group-housing §2 |
| Stay-or-exit decisions | ➕ | `gh_group_decisions`, workflow `gh.group_decision` |
| Member and Group profiles | ➕ | Member 360 / Group 360, group-housing §2, §15 |
| Single source of member data (roster) | ➕ | `gh_roster`, group-housing §2, §4 |

## 3. Sale & Transfer
| Document | Status | Where |
|---|---|---|
| Unit sale recording in one step | ✅➕ | real-estate bookings/sales; land unit sales `gh_unit_sales` ➕ |
| Payments received with running totals | ✅➕ | real-estate §3.5; `gh_unit_sale_payments` ➕ |
| Printable payment receipt | ✅ | Money receipt template (real-estate, P5-17); `gh.unit_sale_receipt` ➕ |
| Entry from registration (register → first payment in one flow) | ➕ | group-housing §3 |

## 4. Projects
| Document | Status | Where |
|---|---|---|
| Project register | ✅➕ | `re_projects` + `delivery_model = group` ➕ |
| Project requirements (types, sizes, amenities, parking, budget) | ➕ | `gh_project_requirements` |
| Project roster | ➕ | `gh_roster` |
| Unassigned lands and Groups | ➕ | group-housing §4 + dashboard widget |

## 5. Committees
| Document | Status | Where |
|---|---|---|
| Committee register, purpose | ➕ | `gh_committees`, workflow `gh.committee.registration` |
| Seats drawn from the roster | ➕ | `gh_committee_seats` (roster members only) |
| Committee roles (chairman, secretary, treasurer) | ➕ | seat `role`; usable as workflow approvers by field (03 §8) |

## 6. Planning
| Document | Status | Where |
|---|---|---|
| Bill of quantities by category | ➕ | `gh_boq_items` |
| Budget by category reconciled with BOQ | ➕ | `gh_budget_lines` (budget = BOQ + contingency to approve) |
| Installment plan derived from the approved budget | ➕ | `gh_installment_plans`, `gh_member_installments` |
| Tasks, milestones and timeline | ✅➕ | real-estate construction progress; `gh_tasks`, `gh_milestones`, timeline ➕ |
| Plan revisions and approval | ➕ | `gh_plan_versions`, workflow `gh.plan.approval` |

## 7. Funding
| Document | Status | Where |
|---|---|---|
| Joint account, running balance, funding runway | ➕ | Fund book (accounting.md §1.1), group-housing §7 |
| Monthly collection tracking | ➕ | `gh_member_deposits` vs `gh_member_installments` |
| Installment schedule by year, month, member, with method | ➕ | group-housing §7 |
| Member ledger | ➕ | party sub-ledger in the fund book |
| Reconciliation checks | ➕ | job `gh.reconcile_funding`, `gh_reconciliation_runs` |

## 8. Execution
| Document | Status | Where |
|---|---|---|
| Construction task board | ➕ | `gh_tasks` kanban, 14 §5.1 |
| Funding check per task | ➕ | `planned → funded` transition, group-housing §8 |
| Cost overrun cover rule | ➕ | setting `group_housing.overrun_policy` + approval |
| Expenses and payments per task / BOQ category | ✅➕ | accounting vouchers; `gh_task_expenses` (+ purchase/inventory charges) ➕ |
| Spend by category vs BOQ/budget | ✅➕ | budget vs actual (accounting §5); group-housing §8, §12 ➕ |

## 9. Defaults & Replacement
| Document | Status | Where |
|---|---|---|
| Defaulter tracking | ✅➕ | real-estate due board; group defaulter flag job ➕ |
| Member replacement (takes over terms and unit) | ➕ | `gh_replacements` |
| Joint account effect | ➕ | group-housing §9, §14 postings |
| Settlement record | ➕ | `gh_settlements` (+ print) |
| Ownership transfer checklist | ✅➕ | real-estate transfer §3.8; checklist `gh_transfer_checklists` ➕ |

## 10. Allocation & Handover
| Document | Status | Where |
|---|---|---|
| Apartment inventory floor by floor vs entitlements | ✅➕ | `re_units`; entitlement cross-check ➕ |
| Lottery draw | ➕ | `gh_lottery_draws` (commit-reveal, reproducible, witnesses) |
| Allocation result both ways | ➕ | `gh_allocations`, allotment letters |
| Handover tracking | ✅ | real-estate §3.10 handover, reused |
| Project closure (checklist, final reconciliation, settlements) | ➕ | `gh_project_closures`, fund book closed |

## 11. Accounts
| Document | Status | Where |
|---|---|---|
| Cash in / cash out separate from joint accounts | ✅➕ | accounting (company books); separation by fund books ➕ |
| Company expenses with chart | ✅ | accounting vouchers, expense categories, reports/dashboards |
| Profit & loss across lands and projects | ✅ | P&L with cost centres (accounting §5); land cost centres noted in group-housing §11 |

## 12. Reports
| Document | Status | Where |
|---|---|---|
| Report index | ✅➕ | reports module (03 §12 descriptions); `gh` report index ➕ |
| Collections report (chart + table) | ✅➕ | real-estate §8; group collections ➕ |
| Land sales & earnings with the method stated | ➕ | setting `group_housing.earnings_method`, report |
| Budget vs actual incl. change requests and contingency | ➕ | group-housing §12 |
| Task & milestone progress | ➕ | group-housing §12 |

## 13. Member Self-Service Portal
| Document | Status | Where |
|---|---|---|
| My account (details, units, payment position, original land purchase) | ➕ | group-housing §13, `GET /portal/me` |
| My installments | ➕ | `GET /portal/installments`, receipts PDF |
| My apartment (after allocation, next handover steps) | ➕ | `GET /portal/apartment` |
| Project progress (milestones, tasks by state, now/next) | ➕ | `GET /portal/projects/:id/progress` |

## Docs changed in this review
`08-MODULES/group-housing.md` (new) · 01-PRD (segment, personas, V1 scope) · 02-ARCHITECTURE (portal, books) · 04 (dependencies, starter template) · 06 (companies.kind, users.kind, attachment versions) · 07 §4.7 (group-housing and portal endpoints) · 08 accounting (§1.1 fund books), real-estate (delivery model, customer portal), core-admin (documents, dashboards, member users) · 09 (§1.1 member users, scope `self`, no role switcher) · 12 (Phase 5b, milestone M4b) · 13 (glossary) · 14 (§5.1 screens) · docs README · AGENTS/CLAUDE repo map + `modules/group-housing` stub.
