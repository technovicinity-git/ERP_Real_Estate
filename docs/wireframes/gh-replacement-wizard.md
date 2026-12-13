# Replacement wizard (with settlement preview)

**Status:** Approved · **Gates:** P5b-10 · **Sources:** docs/14 §4, §14, docs/08-MODULES/group-housing.md §2, §7, §9, §14, §15

## 1. Purpose & context

- **Job to be done:** replace a defaulting (or leaving) roster member with an incoming member who
  takes over the units, entitlement and remaining installments; show the joint-account effect
  (paid in, deductions, refund owed, dues transferred, incoming payment) **before** anything is
  approved; then the committee approves, the settlement posts in the fund book and the transfer
  checklist starts.
- **Personas:** project accountant / member services officer (prepares), committee
  chairman + secretary (approve through workflow), outgoing and incoming members (receive the
  settlement statement).
- **Entry points:** Defaulters board ▸ member ▸ "Replace member"; Member 360 (roster member) ▸
  ⋯ ▸ "Replace"; menu Group housing ▸ Replacement ▸ New replacement.
- **Permissions:** `gh.replacement.create` (wizard, save draft), `gh.replacement.submit`,
  `gh.replacement.approve` (workflow `gh.replacement.approval`, committee approvers from seats
  via the `field` approver type), `gh.settlement.read`, `gh.member.create` (quick-register the
  incoming person), `gh.transfer_checklist.complete`. Steps the user can't act on are read-only;
  the wizard is hidden without `gh.replacement.create`.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Group housing / Lake View Tower / Replacement / New ────────────────────────────┤
│         │ Replace a member                                                                 │
│         │ ① Outgoing ──── ② Incoming ──── ③ Settlement ──── ④ Review & submit              │
│         │ ┌ ③ Settlement preview ───────────────────────────┐┌ Summary «sticky» ─────────┐ │
│         │ │ Outgoing: M-0042 Rahim Uddin · 2 units · 3B type ││ Outgoing  Rahim Uddin     │ │
│         │ │ ● Defaulter: 4 months overdue (৳ 1,40,000.00)    ││ Incoming  Shirin Sultana  │ │
│         │ │                                                   ││ Units     2 · 3B (1,250 sft)│ │
│         │ │ Paid in to the joint account   ৳ 8,40,000.00      ││ Effective 01 Jan 2027     │ │
│         │ │ − Forfeiture 10% (setting)     ৳   84,000.00      ││ Refund owed ৳ 7,46,000.00 │ │
│         │ │ − Admin fee (setting)          ৳   10,000.00      ││ Incoming pays             │ │
│         │ │ = Refund owed to Rahim         ৳ 7,46,000.00      ││   ৳ 9,80,000.00           │ │
│         │ │ Overdue dues moved to incoming ৳ 1,40,000.00      ││                           │ │
│         │ │ Future installments (24 months) move to Shirin    ││ [ Back ] [ Continue ▸ ]   │ │
│         │ │                                                   │└───────────────────────────┘ │
│         │ │ Incoming pays in   ৳ 9,80,000.00                  │                              │
│         │ │   (•) into the joint account                      │                              │
│         │ │   ( ) directly to the outgoing member (recorded)  │                              │
│         │ │ Refund schedule [ 3 instalments ▾ ] from [ Feb 27 ]│                              │
│         │ │ Postings (fund book):                             │                              │
│         │ │   Dr Member deposits — Rahim   8,40,000.00        │                              │
│         │ │   Cr Refund payable — Rahim    7,46,000.00        │                              │
│         │ │   Cr Forfeiture income           94,000.00        │                              │
│         │ └───────────────────────────────────────────────────┘                              │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

Step ① picks the outgoing roster member (search, defaulters first) and the units (all or some);
step ② searches the incoming person — existing member, or quick-register (same duplicate check
as Register member: a person on file is offered instead) — and the effective date; step ④ shows
everything read-only with "Submit for approval".

After approval the record page shows: status timeline (draft → approved → settled), settlement
statement (print `gh.settlement_statement`, EN/BN), and the **transfer checklist** (documents,
dues cleared, NOC, signatures, registration) — each item ticked with date and user.

### Tablet (768–1023)

Summary moves below the step content; stepper shows numbers only with the current step's name.

### Phone (< 768)

Read and approve only: committee approvers open the request, read the settlement preview as
cards and the postings, sticky bottom `[ Approve ▸ ] [ Reject ]`. Preparing a replacement shows
"Open on a larger screen to prepare a replacement."

## 3. States

| State | What the user sees |
|---|---|
| Loading | Step skeleton; summary skeleton |
| Outgoing not eligible | "Rahim Uddin has a replacement in progress (RP-…-0003)." / "Not an active roster member." — Continue disabled with reason |
| Incoming already on roster | "Shirin Sultana is already on this project's roster (2 units). Add the units to her entitlement instead?" (allowed only if the setting permits more units per member) |
| Duplicate person | Same as Register member: "This person is already on file" with "Use C-0042 Rahim Uddin" |
| Validation | Effective date before the last paid month, refund schedule without dates, partial units with 0 selected → inline + step error count |
| Preview error | "We couldn't calculate the settlement. Retry." — nothing saved |
| Saved draft | Banner "Draft saved · RP-2026-27-00004"; wizard can be resumed |
| Submitted / approved / rejected | Read-only with status and approver comments; rejected can be edited and resubmitted |
| Conflict | "The outgoing member paid ৳ 35,000.00 after this preview. Recalculate?" `[ Recalculate ]` |
| No permission | Access-denied page |
| Offline | Offline banner; Continue/Submit disabled with reason, draft kept locally until online |

## 4. Interactions & keyboard

- Stepper is a list of links (completed steps clickable); Alt+→ / Alt+← next/previous step;
  focus moves to the step heading on change.
- Every input change in ③ recalculates the preview on the server (debounced 400 ms); the live
  region announces only the new refund owed.
- Submit opens a confirm dialog: "Submit for approval? The committee approves; nothing is
  posted until then." Focus returns to the status badge.
- Checklist items: Space toggles; each needs date (default today) and optional note.

## 5. Data & rules

- `gh_replacements`, `gh_settlements`, `gh_transfer_checklists` (group-housing §9).
- Settlement calculation server-side (Decimal): paid in (Σ allocations of the outgoing member's
  deposits), forfeiture (% or fixed per setting), admin fee, refund owed, overdue dues
  transferred, incoming pay-in; amounts in words on the statement.
- On approval: future `gh_member_installments` of the outgoing roster row move to the incoming
  member's new roster row (paid months stay with the outgoing member); roster statuses
  `replaced` / `active`; postings in the fund book per §14; refund payable schedule created.
- Ownership passes only when every checklist item is ticked (`gh.transfer_checklist.complete`).
- Events: replacement approved → notify both members (SMS/e-mail) and the committee.

## 6. EN / BN

- Settlement statement prints in each member's preferred language; amounts in words (lakh/crore,
  BN "সাত লক্ষ ছেচল্লিশ হাজার টাকা মাত্র").
- Long BN step names ("নিষ্পত্তির পূর্বরূপ") fit the stepper (wrap below 1280).

## 7. Acceptance notes

- Future installments move to the incoming member; paid months don't.
- Refund and forfeiture post correctly in the fund book (balanced, member sub-ledgers).
- The preview equals the posted settlement on approval (same calculation).
- A committee approver approves from a phone.

## 8. Open questions

**Decided 2026-12-07:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Forfeiture base: total paid in (proposed) or only installments (excluding land-unit price paid
   to the company, which is in the company books anyway)? *Proposed:* joint-account paid-in only.
2. When the incoming member pays the outgoing one directly, does the refund owed become zero
   automatically? *Proposed:* yes, the direct payment is recorded and nets the refund.
3. Partial replacement (some of the outgoing member's units)? *Proposed:* allowed; entitlement
   recalculated per unit.
