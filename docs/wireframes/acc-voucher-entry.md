# Voucher entry

**Status:** Approved · **Gates:** P4-03 · **Sources:** docs/14 §5, docs/08-MODULES/accounting.md §1, §3–4, docs/03 §6 (registered component `acc.VoucherLines`)

> **Build note (P4-03, 2026-12-06):** built as specified. "Submitted" is the draft with a pending approval (the engine keeps the record in `draft` until the last approval); vouchers under the auto-approve limit go straight to Approved. Templates ("Use template"), foreign-currency base amounts per line and the offline banner come with later accounting tasks.

## 1. Purpose & context

- **Job to be done:** enter a journal / payment / receipt / contra voucher quickly and correctly —
  balanced, against ledger (not group) accounts, with party and cost centre where required —
  without touching the mouse.
- **Personas:** accountant (heavy daily use, keyboard-only), accounts manager (approves/posts).
- **Entry points:** Accounting ▸ Vouchers ▸ New (type menu: JV, PV, RV, CV, DN, CN); palette
  ("New payment voucher"); "Use template" from recurring templates; drill-down from GL opens a
  posted voucher read-only.
- **Permissions:** `acc.voucher.create` (draft/submit), `acc.voucher.approve`,
  `acc.voucher.post`, `acc.voucher.reverse`; workflow transitions `wf.voucher.<transition>`.
  Posted vouchers are immutable (AGENTS rule 11) — only Reverse.

## 2. Layout

The screen is a metadata form (header fields) with the coded `acc.VoucherLines` component.

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Accounting / Vouchers / New payment voucher ─────────────────────────────────────┤
│         │ Payment voucher · Draft          [ Use template ▾ ] [ Save draft ] [ Submit ▸ ]    │
│         │ Date [ 02/12/2026 ]  Voucher no. (assigned on post)  Currency [ BDT ▾ ]            │
│         │ Narration [ Site office electricity bill, Nov 2026 ______________________________ ]  │
│         │ ┌──┬──────────────────────────┬─────────────────┬──────────────┬────────────┬────────────┬───┐│
│         │ │# │ Account                  │ Party           │ Cost centre  │ Debit      │ Credit     │   ││
│         │ ├──┼──────────────────────────┼─────────────────┼──────────────┼────────────┼────────────┼───┤│
│         │ │1 │ 5201 Electricity expense │ —               │ Lake View    │  45,000.00 │            │ ⋯ ││
│         │ │2 │ 5201 Electricity expense │ —               │ Head office  │  12,500.00 │            │ ⋯ ││
│         │ │3 │ [ 1102 Dhaka Bank CD ▾ ] │                 │              │            │[57,500.00 ]│ ⋯ ││
│         │ │  │   «typeahead: code or name; group accounts not selectable»   │            │            │   ││
│         │ │4 │ [ _______________ ]      │                 │              │            │            │   ││
│         │ ├──┴──────────────────────────┴─────────────────┴──────────────┼────────────┼────────────┼───┤│
│         │ │                                                       Totals │  57,500.00 │  57,500.00 │   ││
│         │ └───────────────────────────────────────────────────────────────┴────────────┴────────────┴───┘│
│         │ ✓ Balanced                «or: ⚠ Difference: 5,000.00 Dr — [ Put on line 3 ]»        │
│         │ Line 3 · Cheque no. [ 004512 ] Cheque date [ 02/12/2026 ]  «bank lines only»        │
│         │ Attachments [ + Add ] bill-nov.pdf                                                   │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

- Line detail strip under the grid shows extra fields of the **active line** (cheque details for
  bank accounts, line narration, foreign-currency rate) — keeps the grid narrow.
- "⋯" per line: Duplicate, Insert above, Delete, Line narration.
- Header type-specific: PV/RV show "Paid to / Received from" party; CV restricts to cash/bank.

### Tablet

Grid scrolls horizontally with # and Account sticky; detail strip becomes a sheet.

### Phone

**View and approve only** (not an entry device): read-only lines as cards, totals, and
Approve/Reject at the bottom for approvers (approval inbox flow).

## 3. States

| State | What the user sees |
|---|---|
| Loading | Header skeleton + 4 skeleton rows |
| New | One empty line focused on Account (type chosen from the New menu) |
| Unbalanced | Difference hint updates live; Submit disabled with reason "Debits and credits must be equal (difference 5,000.00 Dr)" |
| Validation (server) | Locked period, group account, missing party on a control account, missing cost centre where required → inline on the line + summary |
| Submitted / approved | Read-only lines; status badge; actions per workflow (Approve, Reject with comment, Post) |
| Posted | Immutable; banner "Posted on 2 Dec 2026 by …"; only `[ Reverse ]` (with reason) and Print |
| Reversed | Banner links to the reversing voucher |
| Conflict | Two people edit a draft: VERSION_CONFLICT dialog with "Review changes" |
| Offline | Banner; Save/Submit disabled; lines kept |
| No permission | Access-denied page; post/approve hidden without the keys |

## 4. Interactions & keyboard

Spreadsheet-like (14 §5), fully keyboard:
- Tab / Shift+Tab move across cells; Enter on the last cell of a line creates the next line and
  focuses its Account.
- Account cell: type code (`1102`) or name (`dhaka`) → listbox; Enter picks; group accounts are
  shown greyed with "(group)" and not pickable.
- Debit/Credit: typing in one clears the other on that line. `=` in an amount cell fills the
  current difference (auto-balance).
- Ctrl+D duplicate line, Ctrl+Delete delete line (Undo toast), Alt+↑/↓ move line.
- Ctrl+S save draft; Ctrl+Enter submit; F9 balance-to-this-line.
- Paste from Excel: pasting a block of rows (account code, party, cost centre, debit, credit)
  fills lines; unknown accounts are flagged on their cell.
- Templates: "Use template" fills lines (amounts optional); "Save as template" on any voucher.

## 5. Data & rules

- Types: JV, PV, RV, CV, Debit note, Credit note, Opening. Lines: account, party, cost centre /
  project, debit, credit, narration, currency + base amount.
- Server validates (`AccountingPublic.post`): balanced, period open, ledger accounts only, party
  required on control accounts (AR/AP/Advance); amounts Decimal `numeric(18,2)`.
- Workflow `voucher`: draft → submitted → approved → posted; small amounts may auto-approve
  (setting); posted → reversed only via a reversal voucher.
- Voucher number from the number series on **post** (drafts show "assigned on post").
- Multi-currency: rate per voucher; base amounts shown in a second line under each amount when
  currency ≠ BDT.

## 6. EN / BN

- Account names may be bilingual; the picker searches both. Amount columns are right-aligned,
  tabular digits; BN shows Bangla digits in read-only views but **entry accepts both**.
- Difference hint in BN: "পার্থক্য: ৫,০০০.০০ ডেবিট".

## 7. Acceptance notes

- E2E keyboard-only: create a 3-line PV with account search by code and name, use `=` to
  balance, Ctrl+Enter submit; approve and post as another user; posted voucher is read-only.
- Unbalanced voucher cannot be submitted (UI) and is rejected by the API (P4-02).
- Paste 10 rows from a clipboard fixture → 10 lines.
- Reverse creates a linked reversal; GL drill-down opens the voucher.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Is F9 acceptable as a key (some laptops need Fn)? Proposed: keep `=` as the main way, F9 as an alias.
2. Should drafts reserve a voucher number? Proposed: no — numbers on post only (no gaps from abandoned drafts).
3. Cost centre required per account (account setting) or per company? Proposed: per account flag.
