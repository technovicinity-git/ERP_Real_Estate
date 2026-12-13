# Joint account dashboard

**Status:** Approved · **Gates:** P5b-08 · **Sources:** docs/14 §4, §14, docs/08-MODULES/group-housing.md §0, §7, §15, docs/08-MODULES/accounting.md §1.1

## 1. Purpose & context

- **Job to be done:** at a glance, how much money the project's joint account (its fund book)
  holds, how much is already committed to funded tasks, what is free, how long it lasts
  (runway), how this month's member collection is going, and whether the book reconciles.
  From here the accountant records deposits and opens the collection grid or member ledgers.
- **Personas:** project accountant (daily), project manager and committee treasurer (weekly,
  often on a phone), company management (read).
- **Entry points:** Group project ▸ Funding tab; menu Group housing ▸ Funding ▸ Joint accounts
  (one card per project); company switcher → the fund book; needs-attention items
  ("Reconciliation difference on Lake View Tower").
- **Permissions:** `gh.deposit.read` (screen; fund books also need company access to the fund
  book), `gh.deposit.create` (Record deposit), `gh.deposit.cancel`, `gh.reconcile.run` (Run
  reconciliation now), `gh.report.read` (statement links), `acc.inter_book_transfer.read`
  (transfers card). Actions without permission are hidden; the figures stay visible.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ── company: Lake View Tower · fund book ───────────────────────────────────────────┐
├ Sidebar ┬ Group housing / Lake View Tower / Funding ───────────────────────────────────────┤
│         │ Joint account · Lake View Tower            as of 07 Dec 2026 10:40 [ ⟳ ]         │
│         │                                  [ Collection grid ] [ Record deposit ▸ ]          │
│         │ ┌ Balance ────────┐┌ Committed ──────┐┌ Available ──────┐┌ Runway ───────────┐    │
│         │ │ ৳ 1,84,20,000.00││ ৳ 96,00,000.00  ││ ৳ 88,20,000.00  ││ 2.6 months        │    │
│         │ │ bank 1,83,95,000││ 3 funded tasks  ││ = balance −     ││ next planned spend │    │
│         │ │ cash      25,000││ not yet paid    ││   committed     ││ ৳ 34,00,000 / mo   │    │
│         │ └─────────────────┘└─────────────────┘└─────────────────┘└───────────────────┘    │
│         │ ┌ This month's collection (Dec 2026) ─────────────┐┌ Reconciliation ──────────────┐ │
│         │ │ Expected ৳ 42,00,000.00 · Paid ৳ 29,40,000.00   ││ ● Balanced · run today 02:00 │ │
│         │ │ ██████████████░░░░░░  70%  (84 of 120 members)  ││ a) bank = deposits − expenses │ │
│         │ │ Overdue members: 9  [ View defaulters ]         ││    ± transfers            ✓  │ │
│         │ │ Avg monthly collection (6 mo) ৳ 39,80,000.00    ││ b) member ledgers = liability✓ │ │
│         │ └─────────────────────────────────────────────────┘│ c) collections = vouchers  ✓  │ │
│         │ ┌ Collection, last 12 months «bar: expected vs paid»┐│ [ Run now ] [ History ]     │ │
│         │ │ ▇▆ ▇▇ ▇▅ ▇▇ ▇▆ … (table toggle for screen readers)│└──────────────────────────────┘ │
│         │ └─────────────────────────────────────────────────┘                                │
│         │ ┌ Recent movements ───────────────────────────────────────────────────────────────┐ │
│         │ │ 06 Dec  Deposit  M-0042 Rahim Uddin  Dec instalment     +35,000.00  RV-…-00312  │ │
│         │ │ 05 Dec  Expense  Piling — Basic Piling Ltd. bill 118   −12,40,000.00 PV-…-00087 │ │
│         │ │ 01 Dec  Transfer from Nexus Developers (IBT-…-00004)   +25,00,000.00            │ │
│         │ │                                            [ Joint account statement ]           │ │
│         │ └──────────────────────────────────────────────────────────────────────────────────┘ │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

**Record deposit** (dialog, like Receive payment re-receive-payment.md, simplified): member
search (roster of this project only) → amount (pre-filled with dues, oldest first) → date →
mode / bank / cheque → Save & print receipt. Allocation preview shows the months it pays.

### Tablet (768–1023)

KPI cards 2 × 2; collection and reconciliation stack; chart full width.

### Phone (< 768)

Supported field task (treasurer checks, accountant records a deposit at the site office): KPI
cards one per row (balance and available first), month progress, reconciliation status line,
movements as cards; sticky bottom `[ Record deposit ▸ ]`.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Card skeletons (▓▓▓); figures never show 0 while loading |
| Empty (new project) | "No money in this joint account yet. Record the first deposit, or a transfer from the company." |
| Reconciliation difference | Reconciliation card danger: "Difference ৳ 35,000.00 in (c): deposit DP-…-0098 has no voucher." with a link to each difference; a needs-attention item exists |
| Negative available | Available card danger: "Committed exceeds the balance by ৳ 4,00,000.00 — tasks can't be funded." Runway shows "0 months" |
| No installment plan yet | Collection card: "No installment plan yet — derive one from the approved budget (Planning)." |
| Book closed | Banner "This joint account was closed on 10 Jan 2029. Figures are final." Actions hidden |
| Error | Per-card inline error with Retry; other cards still render |
| No permission | Access-denied page; without fund-book company access the project shows "You don't have access to this joint account." |
| Offline | Offline banner, last loaded time shown, actions disabled with reason |

## 4. Interactions & keyboard

- Cards are links (Enter opens the detail: balance → statement, committed → task board filtered
  to funded, available → runway explanation, collection → grid for the month).
- `D` = Record deposit; `G` = collection grid; Refresh `R` (also auto every 5 minutes when visible).
- Chart has a "Show as table" toggle; the table is the accessible alternative (14 §8).
- After a deposit is saved, focus returns to the Record deposit button and the cards refresh.

## 5. Data & rules

- Balance = Σ cash/bank accounts of the fund book (accounting balances, company = fund book).
- Committed = Σ remaining planned cost of tasks in `funded`/`in_progress` not yet paid (Σ planned
  − Σ task expenses, never below 0 per task).
- Available = balance − committed. Runway = available ÷ average planned monthly task spend of the
  next 3 months (months, 1 decimal; "more than 24 months" capped).
- Month progress from `gh_member_installments` (expected) vs `gh_member_deposits` allocations.
- Reconciliation = the latest `gh_reconciliation_runs` row; Run now enqueues `gh.reconcile_funding`
  for this book and shows progress.
- All money is computed server-side (Decimal); the dashboard endpoint returns strings.

## 6. EN / BN

- BN card titles ("প্রাপ্য ব্যালান্স", "প্রতিশ্রুত", "রানওয়ে") — "Runway" needs a plain BN
  explanation tooltip ("উপলব্ধ টাকায় কত মাসের কাজ চলবে").
- Months with Bangla month names; amounts with lakh grouping; percentages without decimals.

## 7. Acceptance notes

- Figures match the fund book's trial balance and the reconciliation job on seeded data.
- A deposit without a voucher (seeded) shows the difference and the needs-attention link.
- A user without access to the fund book cannot open the dashboard (API and UI).
- Phone: treasurer reads balance, available and month progress; accountant records a deposit.

## 8. Open questions

**Decided 2026-12-07:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Runway basis: next 3 months of planned task spend (proposed) or average actual spend of the
   last 3 months? *Proposed:* planned, with actual shown in the tooltip.
2. Should committee members see the movements list (amounts per member) or only totals?
   *Proposed:* totals only unless the project setting `show_member_amounts` is on.
3. Auto-refresh interval: 5 minutes (proposed) or manual only?
