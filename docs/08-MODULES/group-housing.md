# Module: Group Housing (`group_housing`)

Group-based housing development: buyers form **Groups** that buy units on a land; once a land and its Groups move into a **project**, the members fund construction through a **project joint account**, govern through **committees**, are planned against a **BOQ and budget**, are replaced when they default, receive apartments by **lottery**, and follow everything in the **member portal**.

It is the second delivery model next to developer sales (`real-estate.md`, the company sells flats unit by unit). A client licenses either or both; the two share land, parties, projects, apartment units, handover, accounting, print and reports.

- **Depends on:** `core_admin`, `accounting`, `real_estate` (land parcels and landowner terms, projects, buildings/floors/units, handover).
- **Optional:** `crm` (leads become members), `payments_sslcommerz` (online installment payments), `inventory` / `purchase` (materials and contractor work orders charged to tasks). Optional = soft references only (06 §1).
- **Permission prefix:** `gh` (09 §2.1).
- **Source:** `docs/features/Real_Estate_ERP_Modules_and_Features.docx`; every feature line is mapped in `docs/features/COVERAGE.md`.

## 0. Two money streams (read first)
| Stream | Whose money | Where it is booked |
|---|---|---|
| **Land unit sales** (§3) — the company sells land units to members | The company's | The company's own books (`accounting`, company of kind `company`) — revenue, land cost, earnings |
| **Member installments** (§7) — members fund their project | The members' (held for the project) | The project's **joint account** = a separate **fund book** (company of kind `fund`, `accounting.md §1.1`), never mixed with company books |

Moving money between the two (e.g. the company covering a cost overrun, §8) is always an explicit, approved inter-book transfer with a voucher in both books.

## Sub-features (feature flags, 04 §3.3)
| Flag | Description | Source module (doc) |
|---|---|---|
| `group_housing.lands` | Land register for group lands (purchase / deal), land units, land owners | 1 |
| `group_housing.groups` | Member register, Groups, group-to-land assignment, stay-or-exit decisions | 2 |
| `group_housing.unit_sales` | Land unit sales to members, payments, receipts | 3 |
| `group_housing.projects` | Group projects, requirements, roster, unassigned lands/Groups | 4 |
| `group_housing.committees` | Committees and seats | 5 |
| `group_housing.planning` | BOQ, budget, installment plan derivation, tasks/milestones, plan revisions | 6 |
| `group_housing.funding` | Joint account (fund book), monthly collection, member ledger, reconciliation | 7 |
| `group_housing.execution` | Task board, funding check, overrun cover, expenses, spend by category | 8 |
| `group_housing.replacement` | Defaulters, member replacement, settlement, ownership transfer checklist | 9 |
| `group_housing.allocation` | Apartment inventory vs entitlements, lottery, allocation, handover, project closure | 10 |
| `group_housing.portal` | Member self-service portal (inside erp-web, §13) | 13 |

### Built so far (P5b-00 … P5b-09)
- **Wireframes (P5b-00):** BOQ & budget editor, joint account dashboard, execution task board, replacement wizard, lottery draw and member portal are in `docs/wireframes/gh-*.md` **Approved** 2026-12-07 as proposed (open questions decided per the proposed answers).
- **Fund books (P5b-01):** see accounting §1.1; the fund book of a project is opened by project setup (P5b-05).
- **Lands (P5b-02):** the land's code is its `doc_no` (number series `gh.land`, e.g. `LND-0007`). Units are generated from the total and the landowner's share (deal land): the **last** N units are the landowner's (`LND-0007/U-09`, `/U-10`); regenerating is refused once a unit is reserved or sold (`units_in_use`) and owner units on purchase land are refused. Reserve (default 48 h), release and sell are conditional updates — the loser of a race gets `unit_unavailable`; landowner units can never be reserved or sold (`landowner_unit`, also a database check). The land status (`acquiring → selling → sold_out`) follows the units; `in_project`/`closed` lock the land (`land_locked`).
- **Members & Groups (P5b-03):** members are registered only through Group housing ▸ Members ▸ Register (generic create is refused, `use_registration`): a new person is checked by phone and NID against every party — an existing member is refused (`duplicate_member`), a person on file who isn't a member is offered instead (`duplicate_person`, with the party id). A Group belongs to one land; a member is in at most one active Group per land (`already_in_group`) and only unit holders of the land can join (`no_units_on_land`); the Group builder shows each member's units live and the earlier members (history with the reason). Group decisions (`gh.group_decision`: draft → recorded → approved) lock the Group (`group_locked`, `decision_open`, `group_empty`); approving **stay** with a project (from the decision, the Group or the land; it must be a group project, `not_group_project`) moves the Group into the project: its land moves in, the members are copied into the roster (`gh_roster`, one row per member and project, entitlement basis = units) and marked active, and the Group is `in_project`; a **stay without a project** leaves the Group `stayed` on the unassigned list until it joins one from the project page. **Exit** marks the members left and the Group exited (settlements come with P5b-10).
- **Land unit sales (P5b-04):** Group housing ▸ Land unit sales ▸ New is one step — land, available company units, member (picked by number, or "Register and sell units" from member registration), price per unit (default the land's) and optionally the member's Group on the land — and confirms at once (`gh_unit_sales`, series `gh.unit_sale`, prefix `LUS`). Posting (company books, earnings method `on_sale`): Dr Land unit receivable 1125 (party) / Cr Land unit sales 4105, and the land cost matched to the units sold — (purchase + registration + other costs) × units ÷ company units, the last sale takes what is left; deal land has no cost — Dr Cost of land 5102 / Cr Land held for development 1144, all on the land's cost centre (code = land code). Payments (`gh_unit_sale_payments`) have their own receipt series `gh.unit_sale_receipt` (`LR-…`, separate from real-estate MR numbers): Dr cash/bank / Cr 1125 (party), never more than is due (`more_than_due`), cheques and pay orders need their number and count as banked; the receipt prints EN/BN with the amount in words (`gh_unit_sale_receipt`). Cancelling a receipt reverses its voucher; a sale can be cancelled only without payments (`sale_has_payments`) and before its land is in a project (`land_locked`): the voucher is reversed and the units go back on sale. Deferred: the `on_registration` earnings method, transfer of a sold unit, refunds.
- **Group projects (P5b-05):** Group housing ▸ Group projects ▸ New makes, in one step, the `re_projects` row (`delivery_model = group`, its cost centre — through real-estate's public `createProject`), the project's **joint account** (fund book `<code>-JA`, "<name> joint account") and moves the chosen lands in (unit sales stop; reserved units must be released first, `units_reserved`; their open Groups get the project to decide about). The project page lists lands, Groups in the project, Groups still deciding, the roster in numbers, requirements and committees; a land or a stayed Group can be added there (the Group's members go on the roster). Requirements are one record per project (apartment types table, parking, budget, amenities). Group housing ▸ Unassigned lists lands without a project (not closed) and stayed Groups not in a project.
- **Committees (P5b-06):** a committee belongs to a group project; its seats are held only by **active members on that project's roster** (`not_on_roster`, with the database trigger as backstop), one holder at a time per office seat (`seat_taken`). Workflow `committee_registration`: proposed → registered (needs at least one open seat; stamps `registered_on`) → dissolved (with a comment). A proposed committee can be deleted; a registered one is dissolved.
- **Planning (P5b-07):** Group housing ▸ Planning (per project). A plan version holds BOQ lines in a fixed set of categories (piling, structure, finishing, lift, generator, amenities, design, other — each maps to a construction WIP account of the joint account) and the contingency % per category (0–50); the line amount is qty × rate by the server, the contingency is rounded per category, and the **budget** entered on the version must equal Σ BOQ + Σ contingency to submit or approve (`not_reconciled`). Lines autosave per row with a version per line (conflict per row). One version is worked on at a time (`plan_open`); a revision copies the approved version, needs a change reason, stores its diff (per category and line) on submit, and supersedes the approved version only when approved — every version stays viewable. Approval is `gh.plan.approve` in the editor (approve / reject with a comment). From the approved budget the installment plan is derived: funding total = budget − money held (default the joint account's balance on the first derivation, the earlier plan's figure later) − installments kept; shares by units (`equal_per_unit`), by the roster's entitlement size or custom weights, each rounded to the paisa with the last member taking the rest, and each share over the months to the nearest 100 with the rest in the last month — the plan sums exactly. A revision starts this month or later and replaces only months without payments (`paid_months_in_range`); months before it are kept. Milestones (planned date, reached) and the timeline (tasks and milestones by month) sit on the planning page.
- **Funding (P5b-08):** Group housing ▸ Joint accounts (per project) — balance (cash/bank of the fund book), committed (remaining cost of funded and started tasks), available, runway (available ÷ the average planned task spend of the next 3 months, capped at 24), this month's collection, collection of the last 12 months, the latest reconciliation and recent movements; refreshes every 5 minutes. A deposit (`DP-…`, series `gh.deposit` of the company) posts in the fund book Dr cash/bank / Cr member deposits 2201 on the member's party (the member ledger) and pays the oldest open installments first, the rest is an advance; cancelling reverses it. Monthly collection grid (members × months, paid/partial/due/overdue) and the member ledger (statement, schedule incl. extra calls, deposits; `agrees` with the deposit records). Reconciliation (`gh.reconcile_funding`, daily, and Run now) stores a run with (a) cash/bank = deposits − task expenses ± inter-book transfers (other cash/bank movements are listed), (b) member deposits liability = deposits (entries without a member are listed) and (c) each deposit against its posted voucher (`deposit_without_voucher`, `voucher_without_deposit`, `amount_mismatch`).
- **Execution (P5b-09):** Group housing ▸ Task board (per project) — tasks planned → funded → in progress → done on the shared kanban (drag or "Move to"); dropping into Funded opens the Fund dialog. Funding locks the fund book row, checks available ≥ remaining planned cost (`not_enough_funds` with the shortfall), stores `funding_checked_at`/`available_at_check` and a check row — two tasks can't use the same money. Un-funding needs a reason and no expenses. Expenses (funded or started tasks) post Dr the category's WIP account / Cr cash/bank in the fund book and never pass planned + approved cover (also a database check): above it the policy decides — `block` refuses (`overrun_blocked`), the others need an approved cover request first (`overrun_needs_cover`). On approval (`gh.overrun.approve`): `contingency_first` draws the category contingency of the approved plan (memorandum; `contingency_exhausted` when not enough), `member_call` adds extra installments next month split by units (`overrun_call`), `company_cover` posts an inter-book transfer from the company (company Dr 5106 group project support / Cr bank; fund Dr bank / Cr 3101 contributions). Spend by category: actual, planned tasks, BOQ, budget and contingency used. The project's policy and whether committee members see member amounts are on the project's requirements. Deferred: charging purchase/inventory bills to a task (the expense keeps `source_entity/source_id` for it), supplier payables, the committee approver chain through the workflow engine.

## 1. Land Acquisition (`group_housing.lands`)
Group lands exist **before** any project (they are sold as units first), so they have their own register; legal detail reuses `re_land_parcels` (mouza, dag, khatian, deeds, mutation) by soft link.

- `gh_lands`: `code` (number series), `name`, location (division, district, upazila, mouza, address), `area_decimal`, `area_katha`, `acquisition_type[purchase|deal]`, `parcel_ids` (→ `re_land_parcels`), `total_units`, `company_units`, `owner_units`, `status[acquiring|selling|sold_out|in_project|closed]`, `project_id` (null until §4), documents.
  - **Purchase land**: `purchase_cost`, `registration_cost`, `other_costs`, registration date/deed; all units are the company's to sell.
  - **Deal land**: an owner contributes the land for a share of the finished units: `owner_share_units` vs `company_share_units`, `terms` (ratio, signing money, rent until handover) — same fields as `re_landowner_agreements`.
- `gh_land_owners`: `land_id`, `party_id`, `entitlement_units`, `entitlement_note`, `project_id` (filled when the land feeds a project) — the **land owners register**.
- `gh_land_units`: `land_id`, `code` (e.g. `L-07/U-12`), `share_basis` (equal share or size), `size_decimal`, `owner_type[company|landowner]`, `status[available|reserved|sold]`, `member_id`, `sale_id`. A land's **sale progress** = sold / company units (rolled up on the land and in the register).
- Unit status changes only through services (reserve, sell, release); landowner units are never on sale.

## 2. Groups & Members (`group_housing.groups`)
- `gh_members`: one record per person, independent of any Group: `party_id` (→ `parties`, unique), `member_no` (series), `registered_on`, contact via party, `status[registered|active|defaulter|replaced|exited]`, `portal_user_id` (→ `users`, kind `member`, §13). A person is **registered once** (duplicate check on NID/phone, as in bookings).
- `gh_groups`: `code`, `name`, `land_id`, `status[forming|assigned|decision_pending|stayed|exited|in_project]`, `project_id`, formation date, documents.
- `gh_group_members`: `group_id`, `member_id`, `land_unit_ids`, `units_count`, `joined_on`, `left_on`, `left_reason`. **Group-to-land assignment** shows a live preview of the units each member takes (from `gh_land_units`), and the Group's total against the land's units.
- `gh_group_decisions`: **stay-or-exit** when a land's status changes (e.g. a deal land moving into a project): `group_id`, `trigger` (event + land status), `decision[stay|exit]`, `decided_on`, `resolution_file_id`, `votes` (optional). Workflow `gh.group_decision` (draft → recorded → approved). `stay` → the Group's members are copied into the project roster (§4); `exit` → exit settlement (§9 rules apply).
- **Profiles** (Member 360 / Group 360): units held, Groups, payments (company sales + joint-account installments), defaults, project status, allocation — one place.
- **Single source of member data**: after a Group stays, the project **roster** (§4) is the source for Committees, Funding, Replacement and Allocation; Group membership history stays read-only.

## 3. Sale & Transfer (`group_housing.unit_sales`) — company books
- `gh_unit_sales`: `doc_no`, `sale_date`, `land_id`, `land_unit_ids`, `member_id` (new or existing), `group_id` (optional), `price` (per unit × units, money), `status[draft|confirmed|cancelled]`. **One step**: pick available units on the land → choose or quick-register the member → price → confirm (units → `sold`).
- **Payments received**: `gh_unit_sale_payments` (receipt no from its own series `gh.unit_sale_receipt`, mode/bank/cheque like `re_collections`) with running **collected vs due** per sale. Posting: Dr Cash/Bank, Cr Customer (company books); land cost of the sold units is matched per the earnings method (§12).
- **Printable payment receipt** (print template `gh_unit_sale_receipt`, EN/BN, amount in words).
- **Entry from registration**: registering a member without a Group can continue straight into a sale, so registration and the first payment happen in one flow.
- Transfer of a sold land unit before the project = change of `member_id` with a transfer fee and history (same rules as `re_transfers`); after the project starts, use Replacement (§9).

## 4. Projects (`group_housing.projects`)
- A group project is a `re_projects` row with `delivery_model = 'group'` (real-estate §2.1 gains this column; default `'developer'`), plus:
  - `gh_project_lands` (`project_id`, `land_id`) and `gh_project_groups` (`project_id`, `group_id`) — the lands and Groups that moved in.
  - `gh_project_requirements`: apartment types (`type`, `size_sft`, `count`), amenities (list), `parking_count`, `budget_expectation` (money), notes — captured once and used by Planning (§6).
  - `gh_roster`: `project_id`, `member_id`, `source_group_id`, `units_count` (entitlement basis), `entitlement` (apartment type/size from requirements), `joined_on`, `status[active|defaulter|replaced|exited]`. The consolidated member list carried forward from Groups.
- **Unassigned lands and Groups**: a standing list (and dashboard widget) of lands with `project_id` null and Groups `stayed` but not in a project — nothing is dropped between stages.
- Creating a group project creates its **fund book** (joint account, §7) and its cost centre.

## 5. Committees (`group_housing.committees`)
- `gh_committees`: `project_id`, `name` (e.g. Executive committee), `purpose`, `formed_on`, `term_until`, `status[proposed|registered|dissolved]`, documents; registration goes through workflow `gh.committee.registration` (proposed → registered, approval dated).
- `gh_committee_seats`: `committee_id`, `roster_id` (**must** be an active roster member of the same project — only an actual buyer can hold a seat), `role[chairman|vice_chairman|secretary|treasurer|member]`, `from`, `to`.
- Committee roles can be required approvers in project workflows (plan revisions, overrun cover, replacement, lottery witness) through the workflow `field` approver type (03 §8) — never through RBAC role names.

## 6. Planning (`group_housing.planning`)
- **BOQ** `gh_boq_items`: `plan_version_id`, `category` (e.g. piling, structure, finishing, lift, generator, amenities), `code`, `description`, `unit`, `quantity` (qty 18,4), `rate` (money), `amount` (= qty × rate, Decimal). Organised by category.
- **Budget** `gh_budget_lines`: per `category`, `boq_amount` (Σ BOQ of the category), `contingency_pct`, `contingency`, `total`. The budget summary is **always reconciled** with the BOQ: Σ budget categories = Σ BOQ + contingency; a version cannot be approved otherwise.
- **Plan versions & approval** `gh_plan_versions`: `project_id`, `version`, `status[draft|submitted|approved|superseded|rejected]`, `change_reason` (e.g. material upgrade), `diff` (vs previous), `approved_by`, `approved_on`. Workflow `gh.plan.approval` (committee + company approvers). Only an approved version is used; history is kept; documents (drawings, designs) keep **revisions** (core-admin document versions).
- **Installment plan derivation** `gh_installment_plans`: from the approved budget — `funding_total` = approved budget − funds already held, `tenure_months`, `start_month`, `method[equal_per_unit|by_entitlement_size|custom]`, rounding (`nearest_100`, remainder to last, as real-estate §2.6). Generates `gh_member_installments` (`roster_id`, `month`, `amount`). A new approved plan version re-derives future months only (paid months never change); the method used is shown with every amount.
- **Tasks, milestones and timeline** `gh_milestones` (`project_id`, `name`, `planned_date`, `reached_on`) and `gh_tasks` (`project_id`, `milestone_id`, `boq_category`, `name`, `planned_start`, `planned_end`, `planned_cost`, `status`, see §8). Timeline (Gantt-like) view.

## 7. Funding (`group_housing.funding`) — the joint account
- **Joint account = fund book**: a company row with `kind = 'fund'`, `parent_company_id` = the developer company, `project_id` (accounting.md §1.1). COA template **"Project Joint Account"** (bank/cash, member deposits liability or fund equity, construction WIP by BOQ category, contingency reserve, refunds payable). Its vouchers, bank accounts, reconciliation and reports are the normal accounting ones, filtered to that book.
- **Running balance and funding runway** (shown at a glance): balance, committed (funded tasks not yet paid), available = balance − committed, average monthly collection, **runway** = months the available balance covers the next planned task spend.
- **Monthly collection tracking** `gh_member_installments` + `gh_member_deposits` (`roster_id`, `month`, `amount`, `receipt_no`, mode, voucher in the fund book): expected vs paid per member per month; partial payments allocated oldest-first (as real-estate §3.5).
- **Installment schedule** views: by year, by month, by member, full tenure, with the derivation method.
- **Member ledger**: statement-style running ledger per member = the member's party sub-ledger in the fund book; reconciled against the roster record.
- **Reconciliation checks** (daily job `gh.reconcile_funding` + on demand): (a) fund book bank/cash = Σ deposits − Σ expenses ± transfers; (b) Σ member ledgers = deposits liability; (c) collection records = posted vouchers. Differences raise a needs-attention item; results are stored (`gh_reconciliation_runs`).

## 8. Execution (`group_housing.execution`)
- **Task board**: `gh_tasks.status[planned|funded|in_progress|done|cancelled]` on a kanban from planned to complete.
- **Funding check per task**: `planned → funded` (and start) is allowed only if the fund book's **available** balance ≥ the task's remaining planned cost; the check result and its figures are stored on the transition (`funding_checked_at`, `available_at_check`). Work cannot outrun collections; the board shows which tasks are blocked by funds.
- **Cost overrun cover**: when actual > planned for a task, the overrun is covered by the project's **overrun policy** (setting `group_housing.overrun_policy`): `contingency_first` (draw the budget contingency), `member_call` (an extra installment derived like §6), `company_cover` (approved inter-book transfer from company books), or `block`. Every cover is an approval (`gh.overrun.approval`) with the rule applied recorded.
- **Expenses and payments** `gh_task_expenses`: `task_id`, `boq_category`, `party_id` (supplier/contractor), `amount`, `bill_ref`, voucher in the fund book; materials/contractor bills from `purchase`/`inventory` can be charged to a task (optional dependency).
- **Spend by category**: actual (Σ expenses) vs BOQ vs budget per category, incl. approved changes and contingency used.

## 9. Defaults & Replacement (`group_housing.replacement`)
- **Defaulter tracking**: a member is a **defaulter** when overdue installments exceed the setting (`default_after_months`, default 2, or `default_after_amount`); flagged automatically by the daily job, listed separately from members up to date, with reminders (SMS) and escalation to the committee.
- **Member replacement** `gh_replacements`: `outgoing_roster_id`, `incoming_member_id`, `units`, `effective_on`, `status[draft|approved|settled|cancelled]` (workflow `gh.replacement.approval`, committee approver). The incoming member **takes over** the outgoing member's units, entitlement and remaining payment terms (future installments move to them).
- **Joint account effect** (calculated, posted in the fund book): paid-in by the outgoing member, deductions (forfeiture % / fixed, admin fee — settings), **refund owed**, dues transferred, amount the incoming member pays in (to the fund or directly to the outgoing member, recorded either way).
- **Settlement record** `gh_settlements`: one per replacement/exit/closure — what was paid, refunded, carried forward; refund payable schedule; print template `gh.settlement_statement`.
- **Ownership transfer checklist** `gh_transfer_checklists` (from a checklist template, setting): documents collected, dues cleared, NOC, signatures (outgoing, incoming, committee), registration steps — every item ticked with date and user before ownership formally passes.

## 10. Allocation & Handover (`group_housing.allocation`)
- **Apartment inventory**: the finished building's apartments are `re_units` of the project (real-estate §2.4), listed floor by floor and **cross-checked against entitlements**: Σ apartments by type/size = Σ roster entitlements; mismatches block the draw.
- **Lottery draw** `gh_lottery_draws`: fair and verifiable.
  1. The ticket pool is built from entitlements (one ticket per entitled apartment, pooled per apartment type/size; landowner units are allocated first by their agreement and excluded).
  2. Before the draw, a random **seed is committed**: its SHA-256 is published (printed / shown to the committee) — commit-reveal.
  3. The draw runs a deterministic shuffle (seeded CSPRNG) and assigns tickets in sequence, in front of witnesses (committee seats recorded on the draw).
  4. The seed is revealed and stored; anyone can re-run the draw from the seed and get the same result (verification report).
  - Re-draws need a reason and an approval and keep the previous result.
- **Allocation result** `gh_allocations` (`draw_id`, `roster_id`, `unit_id`): recorded both ways — which apartment each member received and which member holds each apartment; allotment letters (print `gh.allotment_letter`).
- **Handover tracking**: per member, reusing real-estate handover (§3.10: checklist, letter, date) with the group project's preconditions (dues cleared or approved exception).
- **Project closure** `gh_project_closures`: closure checklist (all handovers, documents, utilities), **final reconciliation** of the fund book (must balance to zero after refunds/transfers of any surplus per the policy), a settlement record for every member, committee sign-off, project `status = closed`; the fund book is closed (no new postings).

## 11. Accounts (company books — `accounting`)
The company's own finances, kept separate from every project's fund book.
- Cash in / cash out and categorised **company expenses** (with a chart) — accounting vouchers and expense categories (cost centres for lands and projects).
- **Profit & loss** consolidated across the company's lands and projects (land-sale earnings by land, project management fees if any), company books only.

## 12. Reports (standard, `gh.*`)
- **Report index**: one screen listing every report with what its figures cover (reports module, 03 §12 `description`).
- Collections over time (company sales and joint-account installments, chart + table); **land sales & earnings** with the earnings method stated beside the figures (setting `group_housing.earnings_method`: `on_sale` = price − allocated land cost when the sale is confirmed, or `on_registration`); **budget vs actual** by category incl. approved change requests and remaining contingency; **task & milestone progress** vs timeline; joint account statement; member ledger/statement; defaulters & aging; reconciliation status; unassigned lands/Groups; allocation register; settlement register.
- **Company dashboard** (default dashboard `gh.company_home`): lifecycle pipeline across all lands and projects (acquiring → selling → Groups → decisions → projects → construction → allocation → closed), this month's collection status, and a **needs-attention queue** (overdue members, tasks blocked by funds, plan/replacement approvals pending, decisions due, reconciliation differences).

## 13. Member Self-Service Portal (`group_housing.portal`)
Inside erp-web as a separate area (`/portal`, its own layout without the office shell) for users of kind `member` (09 §1.1). Members only ever see their own data (data scope `self`, 09 §2.3).
- **My account**: own details (editable contact fields only, others via request), units, Groups, payment position, and the original land purchase they bought into.
- **My installments**: full-tenure schedule, payments made vs due, member ledger, receipts (download PDF), pay online (if `payments_sslcommerz`).
- **My apartment**: once allocated, apartment and building, and the next handover steps.
- **Project progress**: milestones reached, tasks by state, what is happening now and next (summary, no costs unless the project setting allows).
- Phone-first (14 §3.2), EN/BN, read-mostly; members are invited (account created from the member record, first-login password change).

## 14. Accounting integration (configurable mappings, `acc_account_mappings`)
| Event | Book | Default posting |
|---|---|---|
| Land unit sale confirmed | Company | Dr Customer; Cr Land sales (revenue) — per earnings method; Dr Cost of land sold, Cr Land inventory |
| Unit sale payment | Company | Dr Cash/Bank; Cr Customer |
| Member installment deposit | Fund | Dr Bank (joint account); Cr Member deposits (member sub-ledger) |
| Task expense / contractor bill | Fund | Dr Construction WIP (BOQ category); Cr Bank / Supplier payable |
| Overrun covered by company | Company + Fund | Company: Dr Project support expense / receivable, Cr Bank — Fund: Dr Bank, Cr Company contribution |
| Replacement refund | Fund | Dr Member deposits (outgoing); Cr Refund payable → Bank; forfeiture to Fund income per policy |
| Closure | Fund | Transfer completed WIP to members' apartments (memorandum) and close the book |

## 15. Screens (coded components inside metadata forms)
Land register & land 360 (units grid by status) · Group builder (assign members, live unit preview) · Unit sale (one step) · Member 360 / Group 360 · Project setup (lands, Groups, requirements, roster) · Committee builder · **BOQ & budget editor** (category tree, reconciliation bar, version diff) · Installment plan derivation preview · Timeline · **Joint account dashboard** (balance, committed, runway, reconciliation) · Monthly collection grid · **Execution task board with funding check** · Defaulters board · Replacement wizard with settlement preview · Transfer checklist · **Lottery draw** (commit, draw, reveal, verify) · Allocation register · Closure checklist · Member portal pages.
Screens in **bold** are complex: each needs an approved wireframe before its build task (14 §14).

## 16. Automations (default, editable in Studio)
- Monthly installment reminder (SMS/e-mail) N days before due; overdue reminder; defaulter flagged → notify committee.
- Task funded / blocked by funds → notify project manager; reconciliation difference → notify accountant.
- Lottery result published → notify each member (portal + SMS); handover ready → notify member.

## 17. Permissions (keys)
`gh.land.*`, `gh.land_unit.reserve|sell|release`, `gh.member.*`, `gh.group.*`, `gh.group_decision.record|approve`, `gh.unit_sale.read|create|collect|cancel`, `gh.project.*`, `gh.roster.*`, `gh.committee.*`, `gh.plan.edit|submit|approve`, `gh.installment_plan.derive`, `gh.task.*`, `gh.task.fund` (funding check transition), `gh.expense.*`, `gh.overrun.approve`, `gh.deposit.create|cancel`, `gh.reconcile.run`, `gh.replacement.*`, `gh.settlement.*`, `gh.transfer_checklist.complete`, `gh.lottery.prepare|draw|redraw`, `gh.allocation.*`, `gh.closure.*`, `gh.report.*`, and the portal set `gh.portal.account.read|update`, `gh.portal.installments.read`, `gh.portal.apartment.read`, `gh.portal.progress.read`, `gh.portal.pay` (all scope `self`). Record scope by project (user ↔ project assignment); fund books by company access.

## 18. Acceptance tests (must exist)
- Land unit sale: reserving/selling the same unit concurrently → exactly one succeeds; landowner units can't be sold.
- Group stay decision copies members into the roster; exit creates settlements; a person exists once across Groups.
- Committee seat for a non-roster person is rejected.
- Budget ≠ BOQ + contingency → plan version cannot be approved; approved revision keeps history.
- Installment plan from a 5,00,00,000 BDT budget over 36 months sums exactly to the funding total with the rounding rule; a revision changes only future months.
- Funding check: a task above the available balance cannot move to `funded`; after deposits it can.
- Overrun under each policy produces the right postings; `block` prevents spending.
- Reconciliation detects a deposit without a voucher and a voucher without a deposit.
- Replacement moves future installments to the incoming member; refund and forfeiture post correctly in the fund book.
- Lottery: same seed → same allocation; committed hash matches the revealed seed; entitlement mismatch blocks the draw.
- Closure is impossible while the fund book has a balance or any handover is open.
- Portal: a member sees only their own records (API and UI), including via direct record ids.
- Company books and fund books never share a voucher (except paired inter-book transfers).
