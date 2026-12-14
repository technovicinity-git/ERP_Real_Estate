# Module: Accounting (`accounting`)

Depends on: `core_admin`. Every other module posts through this module's public service.

## 1. Features
### 1.1 Books: company books and fund books
Every accounting record belongs to a **book** = a company row. `kind = 'company'` is a legal entity's own books. `kind = 'fund'` is a **fund book** that holds money on behalf of others — used for a group project's **joint account** (group-housing §7):
- It has its own chart of accounts (template **"Project Joint Account"**), fiscal year, number series, bank accounts, vouchers, ledgers and reports — the normal engine, filtered to that book.
- It is never consolidated into the parent company's statements (it is shown separately, e.g. "Funds held for projects").
- A voucher belongs to exactly one book. Money between books moves only as an approved **inter-book transfer**, which creates a paired voucher in each book (e.g. the company covering a cost overrun).
- Members are party sub-ledgers in the fund book (the member ledger).
- Access follows company access (09 §2.5): staff see a fund book only if granted its company; members never see books, only their portal ledger view.
- Closing a group project closes its fund book (no new postings).
- **Built (P5b-01):** `companies.kind` (`company | fund`), `parent_company_id` (required exactly for funds), `project_id` (one fund book per project) and `closed_at`. `FundBookService.openFundBook` (called by group project setup, P5b-05) creates the book, grants the creator access, and runs accounting setup with the **Project Joint Account** template (bank/cash, member receivable, construction WIP by BOQ category, contractor/refund payable, member deposits 2201, fund equity 3101–3104, forfeiture and other fund income, bank charges) and its mappings (`acc.*`, `gh.*`); a closed book refuses new ledger lines (database trigger). Database triggers also keep every voucher line and ledger entry in its voucher's own book. Reads of "all companies" (consolidated reports) skip fund books. **Inter-book transfers** (`acc_inter_book_transfers`, number series `IBT`) move money only between related books (a company and its fund books, or two fund books of one company): drafted in the paying book, approved by someone else (`self_approval` is refused), which posts a payment voucher in the paying book (Dr the counter account — default mapping `acc.interbook_clearing` = 5403 "Project support paid to joint accounts" — Cr cash/bank) and a receipt voucher in the receiving book (Dr cash/bank — default its `acc.bank` — Cr its `acc.interbook_clearing` = 3101 contributions); a draft can be cancelled with a reason, a posted one is corrected by reversing its vouchers. Screen: Accounting ▸ Inter-book transfers; the company switcher labels fund books.
- **Built (P5b-07 … P5b-09):** the joint-account template maps each construction category: `gh.wip_piling` 1201, `gh.wip_structure` 1202, `gh.wip_finishing` 1203, `gh.wip_lift_generator` 1204, `gh.wip_amenities` 1205, `gh.wip_design` 1206, `gh.construction_wip` 1209 (other), with `gh.member_deposits` 2201 and the other `gh.*` keys now declared by group housing (so setup maps them); the company template gains 5106 *Group project support* (`gh.project_support`, the company side of an overrun covered by the company). Fund books opened before this need **Set up books** re-run in that book (it adds the missing mappings).

- Chart of accounts (tree, 5 types: asset, liability, equity, income, expense; group vs ledger accounts; control accounts for AR/AP/Advance; account codes configurable length).
- COA templates: "Real Estate BD" (seeded), "General Trading", "Project Joint Account" (fund books, §1.1).
- Fiscal years (BD default July–June, configurable) and periods with lock.
- Vouchers: Journal (JV), Payment (PV), Receipt (RV), Contra (CV), Debit Note, Credit Note, Opening. Multi-line, party per line, cost center / project per line, narration, attachments.
- Multi-currency: transaction currency + base amount; exchange gain/loss on settlement.
- Party sub-ledgers (customer, supplier, landowner, agent, employee, contractor).
- Bank accounts, cheque books, cheque register (issued/received; pending, cleared, bounced, cancelled), PDC (post-dated cheques).
- Bank reconciliation (manual matching + statement CSV import).
- Budgets by account × cost center × period; budget vs actual; optional budget check on PO/PV (warn/block).
- Fixed assets (light): asset register, depreciation (straight-line / reducing), monthly depreciation job.
- Year-end closing: transfer P&L to retained earnings; opening balances.
- Inter-company (later).

## 1.2 Built (P4-01, P4-02, P4-03, P4-06)
- **Tables** (migration `modules/accounting/migrations/0000_accounting_core.sql`): `acc_accounts`, `acc_fiscal_years`, `acc_periods`, `acc_vouchers`, `acc_voucher_lines`, `acc_ledger_entries`, `acc_account_mappings`; shared masters `parties` and `cost_centers` in core_admin (migration 0000). RLS on all. Database triggers: ledger rows insert-only (no UPDATE/DELETE/TRUNCATE), every voucher's ledger balances (deferred, at commit), no entry outside an open period, posted vouchers immutable except the move to `reversed`, their lines fixed.
- **Setup**: `POST /api/v1/accounting/setup {template: 'real_estate_bd'}` (`acc.account.create`) — chart of accounts, the fiscal year containing today (company `fiscal_year_start`), default mappings for the keys the active modules declare, number series for the 7 voucher types. Idempotent. Also from the Fiscal years screen ("Set up books"). The company template carries the group-housing land sale accounts (P5b-04): 1125 Land unit receivable (control receivable) and 4105 Land unit sales (cost centre), mapped `gh.land_receivable` → 1125, `gh.land_sales` → 4105, `gh.land_inventory` → 1144, `gh.land_cost` → 5102; companies set up earlier get them by running Set up books again, which adds template accounts missing from the chart (under their existing group; a code in use is never touched) and the missing mappings.
- **Posting service** (`AccountingService`, `modules/accounting/src/service.ts`): `post(repo, draft)`, `reverse(repo, id, reason)`, `mapping(repo, key)`, `partyBalance(repo, partyId, asOf?)` for other modules (exported as `AccountingPublic` from `@nexus/module-accounting`); the voucher workflow uses `postExisting` / `reverse` through its hooks. Rules in `rules.ts` (pure).
- **Vouchers**: the generic entity API edits drafts (`/e/accounting.voucher`, lines as a child table); the `voucher` workflow: `submit` (balanced and > 0; approval step when the amount is above the setting `accounting.voucher_auto_approve_limit`, approvers `acc.voucher.approve`) → `approved` → `post` (needs `acc.voucher.post` within its amount limit; number from the series on post) → `posted` → `reverse` (comment = reason; needs `acc.voucher.reverse` within its limit). `return` sends an approved voucher back to draft.
- **Account mappings**: modules declare their posting keys in the manifest (`accountMappings`); `/accounting/mappings` lists them with the mapped account; an unmapped key → 422 `BUSINESS_RULE` / `account_mapping_missing`.
- Routes: `GET /accounting/accounts` (picker), `GET|POST /accounting/fiscal-years`, `POST /accounting/periods/:id/lock {locked}`, `GET /accounting/mappings` (07 §4).

## 1.3 Built (P4-04, P4-05)
- **Tables** (migration `modules/accounting/migrations/0001_banking.sql`, RLS on all): `acc_bank_accounts` (bank, branch, account/routing no., ledger account with cash or bank = Bank), `acc_cheque_books` (prefix, first/last/next leaf), `acc_cheques`, `acc_bank_statements`, `acc_bank_statement_lines`, `acc_bank_reconciliations`.
- **Bank accounts and cheque books**: generic entity API and screens (`/e/accounting/bank_account`, `/e/accounting/cheque_book`). Hooks: a bank account posts to one active bank ledger account, which is fixed once cheques or statements use it; leaf ranges of a bank don't overlap; `next_no` starts at the first leaf and only the register moves it; a used book keeps its bank, prefix and first leaf and can't be deleted.
- **Cheque lifecycle** (`BankingService`, `modules/accounting/src/banking.ts`; status `pending → cleared | bounced | cancelled`):
  - *Received* (`receive`): RV Dr cheques in hand (mapping `acc.cheques_in_hand`, template 1123) / Cr the chosen account (party required on control accounts). **Clear**: RV Dr bank / Cr cheques in hand on the clearing date, never before the cheque date (`pdc_not_due`). **Bounce**: reversal of the receipt; optional bank charges PV Dr `acc.bank_charges` / Cr bank. **Cancel** (returned to the drawer): reversal.
  - *Issued* (`issue`): the bank's next leaf (or a typed leaf of one of its books; numbers used once per bank account), PV Dr the chosen account / Cr bank. **Clear**: no posting; the bank entry is marked reconciled. **Bounce / cancel** (payment stopped): reversal of the payment.
  - *Spoiled leaf*: recorded as cancelled with no amount, so the book stays complete.
  - *Direct*: a cheque number on a bank line of any posted voucher registers the cheque (issued if the bank is credited, received if debited); it clears when the bank entry is reconciled.
  - Reversing a cheque's voucher through the voucher workflow cancels its pending cheques; reversing a clearing voucher puts the cheque back to pending; a receipt whose in-hand cheque has cleared can't be reversed under it (`cheque_cleared`).
  - **PDC** = pending and dated after today (`?pdc=1`).
- **Reconciliation**: statement CSV import (columns guessed from common bank headers and editable; dd/mm/yyyy, mm/dd/yyyy or ISO dates and month names; `1,25,000.00`, `(500)`, `Dr/Cr`; a signed amount column or withdrawal/deposit columns; balance-only rows skipped; preview first; lines already imported skipped). Suggestions pair one book entry with one statement line of the same amount and direction — the cheque number in the reference first, then the nearest date (−3…+10 days). Manual match, "mark cleared" without a statement, post a bank-only line (charges, interest) as a PV/RV that is matched at once, unmatch. Summary: book balance − deposits not yet in the bank + payments not yet presented = what the bank should show, against the statement's last running balance.
- Screens: **Cheque register** (`/accounting/cheques`) and **Bank reconciliation** (`/accounting/reconciliation`), EN/BN; routes in 07 §4.y.

## 1.4 Built (P4-07, P4-08)
- **Reports** (`ReportService`, `modules/accounting/src/reports.ts`; pure rules in `report-rules.ts`): general ledger, party ledger, day book, cash book, bank book, trial balance (opening / movement / closing, groups rolled up), profit and loss (optionally per cost centre), balance sheet (with the year's unclosed profit), cash flow (indirect: net profit + changes per account by `cash_flow` class; ties to the cash/bank balance), receivable/payable aging (FIFO), cost-centre P&L, budget vs actual. Year-end closing journals are left out of P&L-type reports. CSV export audited. Builder reports `acc.ledger_lines`, `acc.expense_by_account`, `acc.cheque_list`, `acc.voucher_register` on the views `rpt_acc_ledger` / `rpt_acc_cheques`. Screen **Financial reports** (`/accounting/reports`; `/accounting/ledger` opens the general ledger), print and CSV, EN/BN. AC proved on the demo books (`seedAccountingDemo`): trial balance 10,756,150.00 each side, net profit 1,753,850.00, balance sheet difference 0.00, cash flow difference 0.00.
- **Budgets** (feature `accounting.budgets`): budget = entity with lines (account × optional cost centre, annual amount spread evenly over 12 months or entered per month); workflow `budget` draft → approved (needs a total > 0, `acc.budget.approve`; one approved budget per fiscal year) → reopen with a comment. `check_mode`: `none`, `warn` (the voucher grid shows what goes over), `block` (submit and post refused with `budget_exceeded`). Budget lines on debit-nature (expense, asset) accounts are checked: actual net debits plus the voucher against the budget of the months up to the voucher date. Budget vs actual report.
- **Fixed assets** (feature `accounting.fixed_assets`): asset entity (straight line over months, or reducing balance at a yearly rate; salvage value; opening depreciation for assets brought in); one depreciation journal per company and month on the month's last day (Dr expense / Cr accumulated, per cost centre), never below salvage; daily job `accounting.depreciation` (Auto; idempotent) or "Run depreciation" on the **Fixed assets** screen (`/accounting/assets`); disposal reverses cost and depreciation and books the gain or loss (template account 4207, mapping `acc.asset_disposal`). Cost and life are fixed once depreciation is posted.
- **Year-end close** (`acc.period.close`, Fiscal years screen): refused while the year has unposted vouchers or an earlier year is open; posts a closing journal on the last day (income and expense per account and cost centre → retained earnings, mapping `acc.retained_earnings`), locks every period, opens the next fiscal year. Reopen (with a reason; not when a later year is closed) reverses the closing journal and unlocks the last month.

## 1.5 Built (P9-09)
- **Daily ledger totals** (`acc_ledger_daily`, migration 0004, 06 §4): the trial balance, P&L, balance sheet, budget vs actual and a general ledger's opening balance read per-day totals instead of every entry. On 10M entries the trial balance takes 0.10 s instead of 2.05 s. A party ledger still reads the entries through the party index.
- **Voucher search** uses trigram indexes on `doc_no` and `narration`.

## 2. Entities
`acc_accounts, acc_fiscal_years, acc_periods, acc_vouchers, acc_voucher_lines, acc_ledger_entries, acc_bank_accounts, acc_cheque_books, acc_cheques, acc_bank_reconciliations, acc_budgets, acc_assets, acc_depreciation_runs, acc_account_mappings (module posting maps)`.

## 3. Public service
```ts
interface AccountingPublic {
  post(draft: VoucherDraft, ctx): Promise<{ voucherId: string; docNo: string }>;
  reverse(voucherId: string, reason: string, ctx): Promise<{ reversalId: string }>;
  mapping(company: string, key: string): Promise<AccountId>; // e.g. 're.customer_advance'
  partyBalance(partyId: string, asOf?: Date, ctx): Promise<Decimal>;
  cashBankAccounts(ctx): Promise<CashBankAccount[]>;            // P5-10: receive-into accounts
  onChequeChange(listener: (ctx, change: ChequeChange) => Promise<void>): () => void; // P5-10
}
```
**P5-12:** the Real Estate BD template adds account 2106 *Refunds payable to customers* (mapping `re.refund_payable`); companies set up before need to map that key on Account mappings.

**P5-13, P5-14:** `AccountingPublic.costCenterActuals(ctx, {costCenterId, accountIds, to?})` → posted debit − credit per account for one cost centre (lifetime or up to a date; construction budget vs actual) and `accountNames(ctx, ids)` → code and names. Commission accruals are journals with `sourceEntity real_estate.commission`; payouts are payment vouchers.

**Built (P5-10):** `cashBankAccounts` lists active postable accounts with `cash_bank = cash | bank`. `onChequeChange` lets a module that recorded a cheque through the cheque register (`BankingService.receive`) follow it: after a clear, bounce, cancel, or a reversed clearing (`pending`), every listener runs **inside the same transaction** with `{chequeId, status, date, reason, charges}` (real estate re-opens a bounced receipt's dues). The voucher workflow's *reverse* refuses a voucher whose `source_entity` belongs to another module (422 `reverse_at_source`): it is reversed from that document (e.g. cancelling a money receipt), which keeps both sides in step.
`VoucherDraft` includes `sourceEntity`, `sourceId`, `postingDate`, `lines[]`. Service validates balance, period open, accounts are ledger (not group), and party required on control accounts.

## 4. Workflow
Voucher: `draft → submitted → approved → posted` (approval steps configurable; small amounts may auto-approve). `posted → reversed` only via reversal voucher.

## 5. Reports
Day book, cash book, bank book, general ledger, party ledger, trial balance (period/as-of, with opening/movement/closing), profit & loss, balance sheet, cash flow (indirect), receivables/payables aging, project (cost center) P&L and cost report, budget vs actual, cheque register, voucher register, fixed asset register.
Financial statements as vendor SQL views + report definitions (format configurable via Studio's "statement layout" — account group mapping to lines).

## 6. Permissions
Declared in `modules/accounting/src/manifest.ts` (P1-04). `acc.account.*`, `acc.voucher.read|create|approve|post|reverse|export|print`, `acc.period.lock`, `acc.bank.read|create|update|delete|reconcile`, `acc.cheque.read|create|clear|bounce|cancel|export|print`, `acc.report.*`, `acc.budget.*`.
