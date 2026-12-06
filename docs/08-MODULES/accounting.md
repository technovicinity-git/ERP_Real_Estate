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
- **Setup**: `POST /api/v1/accounting/setup {template: 'real_estate_bd'}` (`acc.account.create`) — chart of accounts, the fiscal year containing today (company `fiscal_year_start`), default mappings for the keys the active modules declare, number series for the 7 voucher types. Idempotent. Also from the Fiscal years screen ("Set up books").
- **Posting service** (`AccountingService`, `modules/accounting/src/service.ts`): `post(repo, draft)`, `reverse(repo, id, reason)`, `mapping(repo, key)`, `partyBalance(repo, partyId, asOf?)` for other modules (exported as `AccountingPublic` from `@nexus/module-accounting`); the voucher workflow uses `postExisting` / `reverse` through its hooks. Rules in `rules.ts` (pure).
- **Vouchers**: the generic entity API edits drafts (`/e/accounting.voucher`, lines as a child table); the `voucher` workflow: `submit` (balanced and > 0; approval step when the amount is above the setting `accounting.voucher_auto_approve_limit`, approvers `acc.voucher.approve`) → `approved` → `post` (needs `acc.voucher.post` within its amount limit; number from the series on post) → `posted` → `reverse` (comment = reason; needs `acc.voucher.reverse` within its limit). `return` sends an approved voucher back to draft.
- **Account mappings**: modules declare their posting keys in the manifest (`accountMappings`); `/accounting/mappings` lists them with the mapped account; an unmapped key → 422 `BUSINESS_RULE` / `account_mapping_missing`.
- Routes: `GET /accounting/accounts` (picker), `GET|POST /accounting/fiscal-years`, `POST /accounting/periods/:id/lock {locked}`, `GET /accounting/mappings` (07 §4).

## 2. Entities
`acc_accounts, acc_fiscal_years, acc_periods, acc_vouchers, acc_voucher_lines, acc_ledger_entries, acc_bank_accounts, acc_cheque_books, acc_cheques, acc_bank_reconciliations, acc_budgets, acc_assets, acc_depreciation_runs, acc_account_mappings (module posting maps)`.

## 3. Public service
```ts
interface AccountingPublic {
  post(draft: VoucherDraft, ctx): Promise<{ voucherId: string; docNo: string }>;
  reverse(voucherId: string, reason: string, ctx): Promise<{ reversalId: string }>;
  mapping(company: string, key: string): Promise<AccountId>; // e.g. 're.customer_advance'
  partyBalance(partyId: string, asOf?: Date, ctx): Promise<Decimal>;
}
```
`VoucherDraft` includes `sourceEntity`, `sourceId`, `postingDate`, `lines[]`. Service validates balance, period open, accounts are ledger (not group), and party required on control accounts.

## 4. Workflow
Voucher: `draft → submitted → approved → posted` (approval steps configurable; small amounts may auto-approve). `posted → reversed` only via reversal voucher.

## 5. Reports
Day book, cash book, bank book, general ledger, party ledger, trial balance (period/as-of, with opening/movement/closing), profit & loss, balance sheet, cash flow (indirect), receivables/payables aging, project (cost center) P&L and cost report, budget vs actual, cheque register, voucher register, fixed asset register.
Financial statements as vendor SQL views + report definitions (format configurable via Studio's "statement layout" — account group mapping to lines).

## 6. Permissions
Declared in `modules/accounting/src/manifest.ts` (P1-04). `acc.account.*`, `acc.voucher.read|create|approve|post|reverse|export|print`, `acc.period.lock`, `acc.bank.reconcile`, `acc.report.*`, `acc.budget.*`.
