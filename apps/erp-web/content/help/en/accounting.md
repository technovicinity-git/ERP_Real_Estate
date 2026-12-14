# Accounting

Books, vouchers, cheques, bank reconciliation, budgets, financial reports and the year-end close.

## Set up the books {#set-up-books}

Accounting ▸ **Fiscal years** ▸ **Set up books (Real Estate BD)** creates the chart of accounts, the current fiscal year, the voucher number series and the **account mappings** (which account each automatic posting uses — customer advance, cheques in hand, late fee income…). Running it again only adds what is missing.

Check Accounting ▸ **Account mappings**: every line must have an account. A posting whose mapping is missing is refused with a message naming it.

Most entries are made for you: money receipts, refunds, commissions, rent bills and cheque clearing all post their own vouchers.

## Vouchers {#vouchers}

Accounting ▸ **Vouchers** ▸ **New**: date, type (receipt, payment, journal, contra…), lines with account, party or cost centre where needed, debit and credit.

1. **Save** keeps a draft you can change.
2. **Submit**: the voucher must balance (debits = credits) and be more than zero. Above the company limit it goes to an approver.
3. **Post** writes it to the ledger and gives it its number. A posted voucher can't be changed or deleted.
4. To correct a posted voucher, **Reverse** it (with a reason) and enter a new one.

**Return** sends an approved voucher back to draft.

## Banks and cheques {#banks-cheques}

- **Bank accounts**: bank, branch, account number, and the ledger account it posts to.
- **Cheque books**: the leaf range of each book; the next leaf is used when you issue a cheque.
- Accounting ▸ **Cheque register** lists every cheque received and issued: **Clear** (on or after the cheque date), **Bounce** (with optional bank charges) or **Cancel**. Spoiled leaves are recorded too, so the book stays complete. Post-dated cheques (PDC) are those dated after today.

## Bank reconciliation {#reconciliation}

Accounting ▸ **Bank reconciliation**:

1. **Import statement**: a CSV from the bank. The columns are guessed (date, description, reference, withdrawal/deposit or a signed amount); check them and the date format in the preview. Lines already imported are skipped.
2. The ERP suggests matches — same amount and direction, the cheque number first, then the nearest date. **Match selected** or match by hand.
3. Bank charges or interest that are only on the statement: **Post…** creates the voucher and matches it at once.
4. The summary shows the book balance, deposits not yet in the bank, payments not yet presented and the **unexplained difference**, which should be zero.

## Budgets {#budgets}

A budget per fiscal year: lines by account (and cost centre), a yearly amount spread over 12 months or entered per month. Once approved, vouchers are checked against it — a warning or a block, as your company chooses.

## Financial reports {#reports}

Accounting ▸ **Financial reports**: general ledger, party ledger, day book, cash book, bank book, trial balance, profit and loss (also per cost centre), balance sheet, cash flow, receivable and payable aging, budget vs actual. Print or export to CSV.

## Months and year-end {#year-end}

On **Fiscal years** each month can be **locked**: nothing can be posted into a locked month.

**Close the year** when every voucher of the year is posted: the income and expense accounts are closed into retained earnings, every month is locked and the next year is opened. A closed year can be reopened with a reason if a correction is needed (only the latest one).
