# Sale 360°

**Status:** Approved · **Gates:** P5-09 · **Sources:** docs/14 §5, docs/08-MODULES/real-estate.md §3.3–3.10, §6–7

## 1. Purpose & context

- **Job to be done:** everything about one sale on one page — who bought what, what is paid,
  what is overdue, what happens next — and the actions to move it forward.
- **Personas:** collection officer (most frequent), sales executive, accountant, management,
  customer-service staff answering a phone call.
- **Entry points:** Sales list; global search / palette ("SL-2026-0042", unit code, customer
  phone); receive-payment success panel; due board; notification deep links.
- **Permissions:** `re.sale.read` (page); actions: `re.collection.create` (Receive payment),
  `re.schedule.reschedule`, `re.schedule.waive`, `re.sale.transfer`, `re.sale.cancel`,
  `re.registration.*`, `re.handover.*`, `print` on statement. Missing → action hidden; the ⋯ menu
  disappears if empty.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Real estate / Sales / SL-2026-0042 ────────────────────────────────────────────┤
│         │ SL-2026-0042  ● Active   Lake View Residence · A-5 · 1,450 sft                   │
│         │ Rahim Uddin, Salma Begum (co-applicant)                                          │
│         │                    [ Send reminder ] [ Print statement ] ⋯  [ Receive payment ▸ ] │
│         │ ┌ Total ──────┐┌ Paid ───────┐┌ Outstanding ┐┌ Overdue ────┐┌ Next due ──────┐   │
│         │ │৳ 89,23,750  ││৳ 36,19,325  ││৳ 53,04,425  ││৳ 3,99,400 ● ││ ৳ 1,48,700     │   │
│         │ │             ││ 41% ▓▓▓▓░░░ ││             ││ 4 dues      ││ 15 Dec 2026    │   │
│         │ └─────────────┘└─────────────┘└─────────────┘└─────────────┘└────────────────┘   │
│         │ Registration: ○ Not started   Handover: ○ Not started  «both tracked separately» │
│         │ [ Schedule ] Collections  Documents  Agreement  Transfers  Timeline              │
│         │ ┌──────────────────────────────────────────────────────────────────────────────┐│
│         │ │ Filter: (•) All ( ) Due & overdue ( ) Paid          Version 2 ▾ (rescheduled) ││
│         │ │ #  Type          Due date      Amount        Paid         Status              ││
│         │ │ 1  Booking money 15 Jan 2026   8,92,375.00   8,92,375.00  ● Paid              ││
│         │ │ 2  Down payment  14 Feb 2026  17,84,750.00  17,84,750.00  ● Paid              ││
│         │ │ 3  Installment 1 16 Mar 2026   1,48,700.00   1,48,700.00  ● Paid              ││
│         │ │ …                                                                             ││
│         │ │ 9  Installment 7 16 Sep 2026   1,48,700.00     50,000.00  ● Partial · overdue ││
│         │ │10  Installment 8 15 Oct 2026   1,48,700.00          —     ● Overdue 48 days   ││
│         │ │11  Installment 9 15 Nov 2026   1,48,700.00          —     ● Overdue 17 days   ││
│         │ │12  Late fee      30 Nov 2026       3,300.00          —     ● Overdue           ││
│         │ │13  Installment10 15 Dec 2026   1,48,700.00          —     ○ Due in 13 days    ││
│         │ │ …                                                                             ││
│         │ │41  Handover      on handover   8,92,375.00          —     ○ Upcoming (milestone)││
│         │ │    Totals                     89,27,050.00  36,19,325.00  «incl. late fee»    ││
│         │ └──────────────────────────────────────────────────────────────────────────────┘│
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

Tabs:
- **Collections** — money receipts (MR no, date, mode, amount, status: received / cleared /
  bounced / cancelled), allocation drill-down per receipt, Print MR.
- **Documents** — application, NID copies, agreement, allotment letter; upload; print templates.
- **Agreement** — agreement no/date, applicants (EN/BN, NID masked), nominees with shares, agent.
- **Transfers** — history of applicant changes with fees.
- **Timeline** — audit + domain events (booked, collections, reminders sent, reschedules,
  approvals) with actor and time.

⋯ menu: Reschedule, Waive late fee, Transfer, Start registration, Start handover, Cancel sale
(each only with its permission; Cancel last, styled destructive).

### Tablet

KPI cards wrap to 3 + 2; schedule table scrolls horizontally with "#" and "Type" sticky; tabs
become a scrollable tab row.

### Phone

Header → KPI cards as a 2-column grid (Outstanding and Overdue first) → tabs as a select;
schedule as cards ("Installment 8 · ৳ 1,48,700.00 · Overdue 48 days"). Sticky bottom bar:
`[ Call ] [ Receive payment ▸ ]` (call = `tel:` primary applicant phone).

## 3. States

| State | What the user sees |
|---|---|
| Loading | Header skeleton with real height, 5 card skeletons, table skeleton rows |
| Not found / no access | 404 or access-denied page (record outside the user's project scope = access denied) |
| Cheque pending | Collections row "Cheque received · not cleared"; Paid card shows "incl. ৳ 2,00,000 pending clearance" |
| Bounced | Red row in Collections; schedule rows re-opened; Timeline entry; banner "Cheque 004512 bounced on 12 Nov — dues re-opened" |
| Cancelled / transferred | Status badge; banner explains; all mutating actions hidden; schedule read-only |
| Completed | "All dues paid" success banner; Receive payment hidden; Handover/Registration emphasized |
| Offline | Offline banner; actions disabled with reason; data stays |
| Conflict | Reschedule saved by someone else meanwhile → VERSION_CONFLICT dialog (14 §4.3) |

## 4. Interactions & keyboard

- `R` = Receive payment (when not typing) — listed in the shortcuts sheet for this page only.
- Tabs follow the ARIA tabs pattern (arrow keys); the URL keeps the tab (`?tab=collections`) so
  links and Back work; middle-click on rows opens in a new tab (real links).
- **Send reminder**: preview dialog with the SMS text (BN/EN by customer preference), recipient
  number, character count / SMS parts; Send; toast with Undo for 10 s (queued, not yet sent).
- **Reschedule**: opens the schedule editor with old vs new totals; requires reason; creates a new
  version, sent for approval if policy requires. Confirm: "Create schedule version 3? Version 2
  stays in history. Totals must still equal ৳ 89,23,750.00."
- **Cancel sale**: dedicated flow (request → approval → refund computation) — the dialog only
  starts the request; consequence text names forfeiture and unit status.

## 5. Data & rules

- Sample figures: total ৳ 89,23,750 = booking 10% + down payment 20% + 60% over 36 monthly
  instalments (৳ 53,54,250 → ৳ 1,48,700 each at nearest-100 rounding, remainder on the last)
  + 10% on handover (41 dues). Today = 2 Dec 2026.
- KPI values computed on the server: paid = cleared + received-not-cleared (shown separately),
  outstanding = total − paid − waived (late fees count in Overdue, not in Total); overdue = due date < today and not paid; next due = the
  earliest unpaid dated due. All Decimal strings.
- Schedule status: upcoming / due / partial / paid / waived / overdue; milestone dues have no
  date until their project event fires.
- Late fee rows appear per the late-fee setting (separate rows monthly or at collection).
- Registration and handover statuses are independent (either order, real-estate §2.4); the sale
  closes when both are done.
- Statement print: ledger per sale (EN/BN), via print template `statement`.

## 6. EN / BN

- KPI labels in BN ("বকেয়া", "পরিশোধিত", "অবশিষ্ট") fit; amounts use lakh grouping and
  Bangla digits; card values never truncate — they wrap under the label.
- Dates in BN: "১ জানুয়ারি ২০২৭".

## 7. Acceptance notes

- E2E: open a sale with a partial + overdue due → cards and row statuses match fixture; tab via
  keyboard to Collections, open a receipt's allocation.
- Receive payment from here returns to the sale with updated cards (no reload).
- Bounced cheque fixture shows the banner and re-opened dues.
- Phone: sticky Receive payment works; cards readable in BN.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Should the KPI "Paid" include uncleared cheques by default? Proposed: yes, with the "pending clearance" note (matches how officers talk).
2. Is a per-sale "Call log" needed on this page (vs only on the due board)? Proposed: Timeline gets "Log a call" quick entry.
3. Customer portal later reuses this layout read-only? (affects component split; no change now.)

## 9. Build notes (P5-09, 2026-12-06)

Built as specified, with these differences: *Send reminder* and *Print statement* come with P5-17 (SMS automations, statement template); *Waive late fee* with P5-11; *Transfer*, *Start registration / handover* and *Cancel sale* with P5-12 — until then they are not offered (the ⋯ menu shows only Reschedule) and the Transfers tab shows its empty state. "Log a call" on the Timeline is not built yet. Sample sales start from a booking (`convert`); a sale number uses the `re.sale` series (prefix SA, not SL).
