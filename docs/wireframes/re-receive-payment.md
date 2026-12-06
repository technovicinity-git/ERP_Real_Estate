# Receive payment (money receipt)

**Status:** Approved · **Gates:** P5-10 · **Sources:** docs/14 §5, §14, docs/08-MODULES/real-estate.md §3.4–3.6, §6, docs/07 §1 (Idempotency-Key)

## 1. Purpose & context

- **Job to be done:** a customer is at the counter (or on the phone after a bank transfer):
  find the sale, take the money, allocate it, print the receipt — **in under 30 seconds** for the
  common case (14 §14).
- **Personas:** collection officer / cashier (dozens of receipts a day, keyboard-heavy),
  accountant (cheque clearance later).
- **Entry points:** menu Real estate ▸ Collections ▸ Receive payment; Sale 360° "Receive payment"
  (sale pre-selected); booking success panel (booking money); `R` on Sale 360°; command palette.
- **Permissions:** `re.collection.create` (screen + save), `re.collection.cancel`,
  `re.collection.clear` / `re.collection.bounce` (cheque register, not here). Manual allocation
  and back-dated receipt date are separate settings-controlled abilities (see open questions).

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Real estate / Collections / Receive payment ──────────────────────────────────────┤
│         │ Receive payment                                                                  │
│         │ [ Search unit code, customer name, phone or sale no. _______________ ]  «focused»│
│         │ ┌ SL-2026-0042 · A-5 Lake View · Rahim Uddin · 01711-000000 ── [ Change ] ┐       │
│         │ │ Overdue ৳ 3,99,400.00 (4 dues) · Next due ৳ 1,48,700.00 on 15 Dec 2026     │       │
│         │ └──────────────────────────────────────────────────────────────────────────┘       │
│         │ ┌ Payment ─────────────────────────────┐ ┌ Allocation (preview) ──────────────┐   │
│         │ │ Amount  [ 3,99,400.00 ]  «= total due»│ │ Inst. 7 (16 Sep)    98,700.00 ✓ full│   │
│         │ │ Three lakh ninety-nine thousand four  │ │ Inst. 8 (15 Oct) 1,48,700.00 ✓ full │   │
│         │ │ hundred taka only                     │ │ Inst. 9 (15 Nov) 1,48,700.00 ✓ full │   │
│         │ │ Date    [ 02/12/2026 ] (today)        │ │ Late fee (30 Nov)    3,300.00 ✓ full│   │
│         │ │ Mode    (•) Cash ( ) Cheque ( ) Pay   │ │ ─────────────────────────────────── │   │
│         │ │          order ( ) Bank transfer      │ │ Allocated          3,99,400.00      │   │
│         │ │          ( ) bKash/Nagad ( ) Online   │ │ Advance (unallocated)       0.00    │   │
│         │ │ Deposit to [ Cash — Head office ▾ ]   │ │ [ Allocate manually ]               │   │
│         │ │ Payer   [ Rahim Uddin ▾ ] (applicant) │ └─────────────────────────────────────┘   │
│         │ │ Remarks [ _____________________ ]     │                                           │
│         │ └───────────────────────────────────────┘                                           │
│         │                                   [ Save & print ▸ ]  [ Save ]  «Ctrl+Enter = primary»│
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

Mode-specific fields appear **only** for that mode (14 §5):
- Cheque / pay order: Bank [ ▾ ], Branch, Cheque no. [ ____ ], Cheque date [ __ ] (post-dated
  allowed → "PDC: will be deposited on 15 Dec"), Deposit to → "Cheques in hand".
- Bank transfer: Bank account received into [ ▾ ], Reference no.
- Mobile banking: Provider [ bKash ▾ ], Transaction ID, Sender no.

**After save** the form is replaced by a success panel (same place, focus on its heading):

```
┌ ✓ Money receipt MR-2026-01873 saved ────────────────────────────────────────┐
│ ৳ 3,99,400.00 · Cash · SL-2026-0042 · A-5 · Rahim Uddin                       │
│ Overdue cleared. Next due ৳ 1,48,700.00 on 15 Dec 2026.                       │
│ [ Print receipt ▸ ] [ Send SMS ] [ View sale ] [ New collection (N) ]         │
└──────────────────────────────────────────────────────────────────────────────┘
```

"Save & print" opens the print preview directly (template: money receipt EN/BN, office +
customer copy). "New collection" clears the form and focuses search.

### Tablet

Payment and Allocation stack (allocation below, collapsed to its totals with "Show details").

### Phone

Supported field task (14 §3.2: "record collection"). One column: search → sale card → amount →
mode → (mode fields) → allocation summary → sticky bottom `[ Save ▸ ]`. Printing from a phone
shares the PDF (print happens later at the office).

## 3. States

| State | What the user sees |
|---|---|
| Initial | Only the search field (focused) and recent receipts of today (last 5, for reprint) |
| Search loading / no result | Inline listbox "Searching…" / "No sale found for '01711'. Check the number or search by unit code." |
| Several matches | Listbox with unit, customer, phone, sale no and outstanding; arrow keys + Enter |
| Nothing due | Banner "Nothing is due on SL-2026-0042. The amount will be held as advance and applied to the next due (15 Dec 2026)." Amount empty |
| Over-payment | Allocation shows "Advance ৳ 50,000.00" line; no error |
| Validation | Amount ≤ 0, missing cheque no/date for cheque, receipt date in a locked period → inline + summary; never only a toast |
| Saving | Primary button busy ("Saving…"), form disabled; **double submit impossible** (same Idempotency-Key reused on retry) |
| Network error on save | "We couldn't confirm the receipt was saved. Retry — it won't be saved twice." (same key) |
| Offline | Offline banner; Save disabled with reason; data kept in the form |
| No permission | Access-denied page |
| Sale cancelled / transferred | Search shows the sale with its status; selecting explains why no payment can be taken |

## 4. Interactions & keyboard

Target path for the common case (cash, full due) — **5 keystroke groups**:
1. Type `A-5` (or phone) → Enter picks the single/first match.
2. Focus jumps to **Amount**, pre-filled with total due and selected (type to replace).
3. Tab → Date (today) → Tab → Mode: arrow keys; `C` cash, `Q` cheque shortcuts inside the group.
4. Ctrl+Enter = **Save & print** (or Enter on the button).
5. Print dialog → Enter; success panel: `N` = New collection.

- Amount input accepts digits with or without separators (`399400`, `3,99,400`, `399400.00`,
  Bangla digits too); it is formatted with lakh grouping on blur; the amount in words updates
  live (announced politely only after a pause in typing).
- Manual allocation: table with editable "Allocate" column; remaining amount shown live; Reset
  to automatic.
- Esc on the success panel = New collection.

## 5. Data & rules

- `re_collections`: doc_no (MR series), receipt_date, sale_id, payer, amount, mode, bank,
  cheque_no, cheque_date, deposit_account_id, status (draft|received|cleared|bounced|cancelled),
  remarks; allocations in `re_collection_allocations`.
- Auto-allocation: oldest due first; late fee first or last per setting (sample: last). Preview
  computed by the **server** endpoint (Decimal); the client never sums money.
- Over-payment → customer advance, auto-applied to next dues.
- Cheque: status `received` → clearance/bounce later in the cheque register; posting Dr Cheques in
  hand / Cr Customer advance; cash/bank: Dr Cash/Bank, Cr Customer advance (under-construction
  default, real-estate §6).
- Save sends `Idempotency-Key` (one per submit, reused on retry — 11 §3.3 rule 6); the receipt
  number is assigned on save.
- Receipt date: today by default; back-dating within an open period only, and only if the
  setting allows.

## 6. EN / BN

- Amount in words in the form's language: EN "Three lakh ninety-nine thousand four hundred taka
  only" (lakh/crore system), BN "তিন লক্ষ নিরানব্বই হাজার চারশত টাকা মাত্র".
- Receipt prints in the customer's preferred language; both copies can differ in language.
- Date input accepts `dd/mm/yyyy` in both languages (Bangla digits typed are accepted).

## 7. Acceptance notes

- E2E timing: scripted cash receipt from empty screen to print preview **< 30 s**; keyboard only.
- Partial payment allocates oldest-first and statuses update (real-estate §12).
- Double-click / retry on Save creates exactly one receipt (idempotency).
- Cheque mode shows cheque fields only; post-dated cheque accepted and flagged PDC.
- Phone: record a cash collection end to end.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Should officers be allowed manual allocation by default, or only with a permission (e.g. `re.collection.allocate`)? Proposed: permission-gated (new key, to add to real-estate §10).
2. Back-dated receipts: allowed by default within the open period? Proposed: setting, default off.
3. Print both copies (office + customer) on one A4, or two pages? Proposed: one A4 split in two (common in BD offices), configurable in the template.

## 9. Build notes (P5-10, 2026-12-06)

Built as specified, with these differences: the payer is the primary applicant (shown read-only; the API accepts another party in `payerPartyId`); "Send SMS" on the success panel comes with P5-17; "Save & print" opens the receipt's HTML print preview in a new tab at once (the print menu on the receipt page makes the PDF). The amount is pre-filled with what is due now (overdue + due today); an over-payment's advance is applied automatically when later dues fall due (daily job and before the next receipt).
