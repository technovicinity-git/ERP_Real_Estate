# Booking wizard

**Status:** Approved · **Gates:** P5-07 · **Sources:** docs/14 §5, docs/08-MODULES/real-estate.md §2.5–2.6, §3.2, §4

## 1. Purpose & context

- **Job to be done:** turn a customer's decision into a confirmed booking — unit, applicants,
  price, payment plan, documents — correctly, in **under 4 minutes** (14 §14), with discounts
  controlled by approval.
- **Personas:** sales executive (creates), sales manager (approves discounts).
- **Entry points:** availability grid ▸ unit ▸ Book unit (unit pre-selected, customer pre-filled
  from a hold); Bookings list ▸ New booking; command palette; resume a draft from Bookings
  (filter "My drafts").
- **Permissions:** `re.booking.create` (wizard), `re.booking.approve` (approve discount, in the
  approval inbox), `re.hold.create` (implicit hold while drafting — see rules). Applicant
  quick-create uses the party permissions of core.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Real estate / Bookings / New booking (draft BK-DRAFT-0031) ─────────────────────┤
│         │ New booking                                   Saved 10:42 ✓   [ Save & exit ]    │
│         │ ① Unit ── ② Applicants ── ③ Price ── ④ Payment plan ── ⑤ Documents ── ⑥ Review  │
│         │   ✓          ●current                                                           │
│         │ ┌ Step 2 of 6 · Applicants ─────────────────────┐ ┌ Summary ───────────────────┐ │
│         │ │ Primary applicant                             │ │ Unit A-5 · Lake View       │ │
│         │ │ [ Search name / phone / NID ____________ ]    │ │ 1,450 sft · South · Fl 5   │ │
│         │ │  ▸ Rahim Uddin · 01711-000000 · NID ••• 4521  │ │ Price  ৳ 89,23,750.00      │ │
│         │ │  ▸ + Create new applicant                     │ │ Discount —                 │ │
│         │ │ ┌ Rahim Uddin ──────────────── [ Change ] ┐  │ │ Total  ৳ 89,23,750.00      │ │
│         │ │ │ NID ••••••4521 · 01711-000000           │  │ │ Booking money              │ │
│         │ │ │ Present address: Dhanmondi, Dhaka       │  │ │   ৳ 8,92,375.00 (10%)      │ │
│         │ │ └──────────────────────────────────────────┘  │ │ Plan —                     │ │
│         │ │ Co-applicants (optional)   [ + Add ]          │ │ Hold: until 4 Dec 6:30 PM  │ │
│         │ │ Nominees (share must total 100%) [ + Add ]   │ └────────────────────────────┘ │
│         │ │ Agent (optional) [ Search agent ▾ ]           │                                │
│         │ └───────────────────────────────────────────────┘                                │
│         │ [ ‹ Back ]                                                  [ Continue ▸ ]       │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

**Create new applicant** opens a dialog (not a new page): name EN (required) / BN, phone
(required), NID or passport, father/spouse, present address; "More details" expands the full
applicant form (DOB, TIN, profession, permanent address, photo, signature, NRB). **Duplicate
check** runs on phone and NID blur: "An applicant with this NID already exists: Rahim Uddin
(01711-000000) — Use this applicant / Create anyway (reason)".

Step 3 · Price:

```
│ Base (1,450 sft × ৳ 5,500)        ৳ 79,75,000.00  «read-only, from price list»
│ Premiums  Floor 5 +2% · South +3% ৳ 3,98,750.00   «rule rows, read-only»
│ Parking  [x] Included             ৳ 3,00,000.00
│ Utility & other charges           ৳ 2,50,000.00
│ Discount  ( ) None (•) Amount [ 2,00,000.00 ] ( ) Percent [ __ ]  Reason [ Loyal customer ]
│ ⚠ Above ৳ 1,00,000 — needs approval by a manager before confirmation.
│ Total                            ৳ 87,23,750.00  «live, Decimal on server»
│ Booking money [ 8,72,375.00 ] (10% default, editable within policy)
```

Step 4 · Payment plan: template picker (`Standard 36M ▾`), **schedule preview table** (seq,
type, due date, amount; totals row = total price exactly), "Edit schedule" switches the table to
editable (adds "Edited — needs approval" flag if policy requires). Step 5 · Documents: upload
slots (NID copy, photo, signed application) with "Add later" allowed per settings. Step 6 ·
Review: all sections collapsed with Edit links; consequence text above the button.

### Tablet

Same steps; the Summary panel collapses into a sticky bar at the bottom ("Total ৳ 87,23,750.00 ·
Booking money ৳ 8,72,375.00 ▴") that expands as a sheet.

### Phone

Steps become a full-screen flow with "Step 2 of 6" and a progress bar; sticky bottom bar
`[ ‹ Back ] [ Continue ▸ ]`; schedule preview as cards (one per due). Supported, but the
expected place for bookings is the desktop at the site office.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Step header + skeleton fields; summary skeleton |
| Draft resumed | "Continue where you left off — saved 3 Dec, 10:42 AM" toast; lands on the last incomplete step |
| Validation | Inline per field + error summary at top of the step on Continue ("2 fields need attention"), focus moves to the summary |
| Unit no longer available | Blocking banner on any step: "A-5 was booked by another user. Pick another unit ▸" (draft keeps applicants/price inputs) |
| Price list changed | On Review: "The price list changed since you started — prices updated: ৳ 87,23,750.00 → ৳ 88,10,000.00" with accept |
| Pending approval | After confirm with discount: booking status `pending_approval`; page shows a status banner and who must approve |
| Error / offline | ErrorState with retry; offline: Continue still works (local), Confirm disabled with reason |
| No permission | Access-denied page |

## 4. Interactions & keyboard

- Step indicator is a list of links for completed steps (go back any time); future steps are
  not reachable until the current one is valid.
- Autosave: every step change and every 20 s of inactivity → draft (`status = draft`); "Saved ✓"
  live region announces politely only on manual save.
- Enter in the last field = Continue; Alt+← / Alt+→ step back/forward (listed in shortcuts sheet).
- Focus on each step change goes to the step heading.
- **Confirm** (step 6) dialog, consequence text: "Confirm booking for A-5? The unit becomes
  Booked, a schedule of 41 dues is created and the booking money of ৳ 8,72,375.00 becomes due
  today." With discount over threshold: "…will be sent for approval to managers; the unit stays
  Held until approved."
- After success: success panel — booking no `BK-2026-0142`, [ Receive booking money ▸ ]
  (primary, → receive payment pre-filled), [ Print application ], [ View booking ].

## 5. Data & rules

- Price snapshot captured at confirm (rate, size, base, premiums, parking, charges, discount,
  discount approval) — later price list changes don't affect the booking.
- Discount threshold from settings; above it the `confirm` transition of workflow `booking`
  (permission `wf.booking.confirm`, 09 §2.1) gets an approval step whose approvers are holders
  of `re.booking.approve` (03 §8, `condition` on the discount amount).
- Schedule from the plan template: rounding `nearest_100`, remainder to last; sum must equal the
  total **exactly** (real-estate §12 test).
- Starting the wizard on an available unit places a **draft hold** (expires with the hold policy)
  so two people can't book the same unit; leaving the draft releases it at expiry.
- Applicants: primary required; co-applicants optional; nominees' shares total 100%.
- Booking money collection required at confirm per setting (`booking_money_required`): if on,
  Confirm creates the booking and opens Receive payment.

## 6. EN / BN

- Applicant names entered in both scripts (EN required, BN optional); the review step shows both.
- Step names in BN are long ("পেমেন্ট পরিকল্পনা"): the step indicator wraps to two lines and
  shows only numbers + current step name below 1024 px.
- Amount in words shown under Total ("আটাশি লক্ষ … টাকা মাত্র") in the current language.

## 7. Acceptance notes

- E2E (desktop, keyboard only): from grid → book → existing applicant → no discount → Standard
  36M → skip documents → confirm; completes < 4 min of scripted actions; unit shows Booked.
- Discount above threshold → status pending_approval; approver approves in inbox → confirmed.
- Duplicate NID warning appears and "Use this applicant" reuses the party.
- Resume a draft after reload lands on the right step with data intact.
- Schedule preview total equals price exactly (7,500,000 fixture from real-estate §12).

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Is a draft hold acceptable to sales managers (it blocks the unit while someone drafts)? Proposed: yes, with the normal hold expiry and visible in the grid as "Held (draft)".
2. Documents step: required or optional by default? Proposed: optional with a "documents missing" flag on the booking.
3. Should the wizard allow multiple units in one booking (e.g. flat + extra parking)? Proposed: parking as a charge line, not a second unit, in V1.
