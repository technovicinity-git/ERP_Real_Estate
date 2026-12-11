# BOQ & budget editor

**Status:** Approved · **Gates:** P5b-07 · **Sources:** docs/14 §4, §14, docs/08-MODULES/group-housing.md §6, §15, §17, docs/03 §8 (field approvers)

## 1. Purpose & context

- **Job to be done:** the project engineer builds the bill of quantities of a group project by
  category, the budget follows from it (BOQ + contingency per category, always reconciled), and
  a plan version goes to the committee and the company for approval. A later revision (e.g. a
  material upgrade) is a new version with a visible diff; only the approved version is used.
- **Personas:** project engineer / QS (builds BOQ, dozens of lines, keyboard-heavy), project
  manager (submits), committee treasurer + company approver (approve, read the diff).
- **Entry points:** Group project ▸ Planning tab ▸ "Plan v3 (draft)"; menu Group housing ▸
  Planning ▸ Plan versions; the needs-attention queue ("Plan v3 waiting for your approval").
- **Permissions:** `gh.plan.read` (screen), `gh.plan.edit` (lines, contingency, new version),
  `gh.plan.submit`, `gh.plan.approve` (via workflow `gh.plan.approval`; committee approvers
  come from seats through the workflow `field` approver type, never from access groups),
  `gh.installment_plan.derive` (the "Derive installments" step after approval). Without
  `gh.plan.edit` the editor is read-only (inputs hidden, values as text); approval buttons are
  hidden without the approval permission.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Group housing / Lake View Tower / Planning / Plan v3 ──────────────────────────────┤
│         │ ‹ Lake View Tower   Plan v3 · ● Draft · change: "Lift upgrade to 13-person"        │
│         │                    [ Compare with v2 ] [ ⋯ ]   [ Submit for approval ▸ ]            │
│         │ ┌ Reconciliation bar «sticky under the header» ──────────────────────────────────┐ │
│         │ │ BOQ ৳ 4,62,50,000.00 + contingency ৳ 37,50,000.00 = ৳ 5,00,00,000.00             │ │
│         │ │ Budget ৳ 5,00,00,000.00  ✓ Reconciled          vs v2: +৳ 18,40,000.00 (+3.8%)    │ │
│         │ └──────────────────────────────────────────────────────────────────────────────────┘ │
│         │ ┌ Categories ────────────┐ ┌ Structure · 46 lines ─────────── [ + Add line (A) ] ┐ │
│         │ │ ▸ Piling     62,00,000 │ │ Code  Description          Unit  Qty        Rate      │ │
│         │ │ ▾ Structure 2,10,00,000│ │ ST-01 RCC column M25       cum   [ 412.5000][ 9,800] │ │
│         │ │   Finishing 1,14,00,000│ │       Amount 40,42,500.00                              │ │
│         │ │   Lift        42,00,000│ │ ST-02 Rod 500W            ton   [ 186.0000][98,000] │ │
│         │ │   Generator   18,50,000│ │       Amount 1,82,28,000.00   «changed vs v2: ● Δ»    │ │
│         │ │   Amenities   16,00,000│ │ …                                                     │ │
│         │ │ [ + Category ]         │ │ Category total ৳ 2,10,00,000.00                       │ │
│         │ └────────────────────────┘ └──────────────────────────────────────────────────────┘ │
│         │ ┌ Budget by category ──────────────────────────────────────────────────────────────┐ │
│         │ │ Category   BOQ            Contingency %  Contingency    Total                     │ │
│         │ │ Piling     62,00,000.00   [ 5.00 ]       3,10,000.00    65,10,000.00              │ │
│         │ │ Structure 2,10,00,000.00  [ 8.00 ]      16,80,000.00 2,26,80,000.00              │ │
│         │ │ …                                                                                  │ │
│         │ │ Total     4,62,50,000.00                37,50,000.00 5,00,00,000.00              │ │
│         │ └──────────────────────────────────────────────────────────────────────────────────┘ │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

**Compare with v2** opens a side panel (desktop) / full screen (tablet, phone):

```
┌ v3 vs v2 (approved 12 Oct 2026) ───────────────────────── [ Close ] ┐
│ Lift      42,00,000 ← 28,00,000   +14,00,000  2 lines changed        │
│   LF-01 13-person lift  qty 2 ← 2   rate 21,00,000 ← 14,00,000       │
│ Finishing 1,14,00,000 ← 1,09,60,000 +4,40,000  1 line added          │
│ Total budget 5,00,00,000 ← 4,81,60,000  +18,40,000 (+3.8%)           │
└──────────────────────────────────────────────────────────────────────┘
```

### Tablet (768–1023)

Category tree becomes a category select above the lines table; the budget table stays below.
Reconciliation bar stays sticky.

### Phone (< 768)

Read and approve only (BOQ editing is a desk task, 14 §3.2): reconciliation card, budget by
category as cards, "Compare with v2" list, sticky bottom `[ Approve ▸ ] [ Reject ]` for
approvers. Editing shows "Open on a larger screen to edit the BOQ."

## 3. States

| State | What the user sees |
|---|---|
| Loading | Skeleton bar + skeleton tree and table (▓▓▓) |
| Empty (new version) | "No BOQ lines yet. Add a category, or copy the lines of v2." `[ Copy v2 ]` `[ + Category ]` |
| Not reconciled | Bar turns warning: "Budget ৳ 5,02,00,000.00 ≠ BOQ + contingency ৳ 5,00,00,000.00 (difference ৳ 2,00,000.00)". Submit disabled with that reason |
| Validation | Qty/rate not a number, negative, more than 4 / 2 decimals → inline on the cell + error count in the bar |
| Error | Inline alert with Retry; unsaved edits kept |
| Saving | Lines autosave per row on blur ("Saved" / "Saving…" next to the version); conflict → see below |
| Conflict | "Rafiq changed this plan version. Reload to see their changes (your 2 unsaved cells are kept to re-apply)." |
| Submitted / approved / superseded | Read-only; banner with status, who/when; approved: `[ Derive installments ▸ ]`, `[ New revision ]` |
| No permission | Access-denied page (no `gh.plan.read`) |
| Offline | Offline banner; editing disabled with reason |

## 4. Interactions & keyboard

- Grid editing as in the voucher entry (acc-voucher-entry.md): arrows move between cells, Enter
  edits/commits, Tab next cell, `A` add line in the current category, Ctrl+D duplicate line,
  Delete clears a cell, Ctrl+Z undo last cell change (session).
- Amount (= qty × rate) is computed by the server rule (Decimal) and shown after commit; the
  client never multiplies money.
- Category tree: ↑/↓ to move, Enter to open; categories can be renamed inline (F2).
- Submit opens a confirmation dialog: change reason (required for v2+), the diff summary,
  approvers that will be asked. Focus returns to the status badge after submit.
- Approve / Reject in a dialog with comment (reject requires a comment).

## 5. Data & rules

- `gh_plan_versions`, `gh_boq_items`, `gh_budget_lines` (group-housing §6).
- **Reconciliation rule:** Σ budget totals = Σ BOQ amounts + Σ contingency; checked by the server
  on every save and on submit/approve; approval is impossible otherwise (acceptance §18).
- Contingency % per category (0–50, 2 decimals); contingency amount rounded to 2 decimals per
  category; the total is the sum of rounded lines.
- New revision = copy of the approved version (draft); the previous approved version becomes
  `superseded` only when the new one is approved; history is kept and every version is viewable.
- Diff = per category and per line (added, removed, qty/rate changed), stored on submit.
- After approval, "Derive installments" (P5b-07) uses the approved budget; a revision re-derives
  future months only.
- Events: `gh.plan.submitted`, `gh.plan.approved` (automations notify the committee).

## 6. EN / BN

- Long BN category names (e.g. "ফিনিশিং ও স্যানিটারি") wrap in the tree, never truncate without a
  tooltip.
- Units of measure stay as entered (cum, ton, rft); numbers use lakh grouping in both languages;
  quantity shows 4 decimals only when needed.
- Reconciliation bar sentence is one translation key with values (no concatenation).

## 7. Acceptance notes

- Budget ≠ BOQ + contingency → Submit and Approve are refused (UI disabled with reason, API 422).
- An approved revision keeps v2 viewable with its figures; the diff lists the changed lines.
- 46-line category edited by keyboard only; amounts come from the server.
- Phone: an approver reads the diff and approves.

## 8. Open questions

**Decided 2026-12-07:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Should contingency be one % for the whole budget (simpler) instead of per category?
   *Proposed:* per category, with a "same % for all" shortcut.
2. Can a draft be edited by several engineers at once (row-level autosave with version per
   line), or does one person hold the draft? *Proposed:* row-level autosave, conflict per row.
3. Import BOQ lines from Excel (CSV) in P5b-07, or later? *Proposed:* use the existing generic
   import (P2-17) for `gh_boq_items` now; a dedicated mapper later.
