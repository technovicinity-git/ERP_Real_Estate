# Execution task board (with funding check)

**Status:** Approved · **Gates:** P5b-09 · **Sources:** docs/14 §4, §14, docs/08-MODULES/group-housing.md §7, §8, §15, §16

## 1. Purpose & context

- **Job to be done:** run construction against collections. Tasks move planned → funded → in
  progress → done on a board; a task can only be funded (and started) when the joint account's
  **available** balance covers its remaining planned cost. Blocked tasks are visible with the
  shortfall; overruns are covered by the project's overrun policy through an approval.
- **Personas:** project manager (daily, moves cards, desktop + tablet on site), site engineer
  (records progress and expenses, phone), accountant (expenses, overrun postings), committee
  treasurer (approves overrun cover).
- **Entry points:** Group project ▸ Execution tab; menu Group housing ▸ Execution ▸ Task board;
  needs-attention ("2 tasks blocked by funds"); automation notification "Task funded".
- **Permissions:** `gh.task.read` (board), `gh.task.update` (edit, start, complete),
  `gh.task.fund` (the funding-check transition), `gh.expense.create` (Add expense),
  `gh.overrun.approve` (overrun approval, via workflow `gh.overrun.approval`). Moves the user
  may not make are not draggable and the menu item is disabled with the reason.

## 2. Layout

### Desktop (≥ 1280)

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ Group housing / Lake View Tower / Execution ────────────────────────────────────┤
│         │ Task board   Available ৳ 88,20,000.00 · committed ৳ 96,00,000.00   [ Timeline ]  │
│         │ Filter [ Milestone ▾ ] [ BOQ category ▾ ] [ Blocked only [ ] ]   [ + Task ]        │
│         │ ┌ Planned (6) ───────┐┌ Funded (3) ───────┐┌ In progress (2) ──┐┌ Done (14) ────┐ │
│         │ │ ┌────────────────┐ ││ ┌───────────────┐ ││ ┌───────────────┐ ││ ┌───────────┐ │ │
│         │ │ │ 4th floor slab │ ││ │ Lift shaft    │ ││ │ 3rd floor slab│ ││ │ Piling    │ │ │
│         │ │ │ Structure      │ ││ │ Lift          │ ││ │ Structure     │ ││ │ ✓ 12 Aug  │ │ │
│         │ │ │ ৳ 34,00,000    │ ││ │ ৳ 22,00,000   │ ││ │ spent 18.2 of │ ││ └───────────┘ │ │
│         │ │ │ ● Can fund     │ ││ │ funded 02 Dec │ ││ │ 30.0 lakh ▓▓░ │ ││ …             │ │
│         │ │ │ [ Fund ▸ ]     │ ││ │ [ Start ]     │ ││ │ ⚠ Overrun 1.4L│ ││               │ │
│         │ │ └────────────────┘ ││ └───────────────┘ ││ └───────────────┘ ││               │ │
│         │ │ ┌────────────────┐ ││                   ││                   ││               │ │
│         │ │ │ Generator room │ ││                   ││                   ││               │ │
│         │ │ │ ৳ 95,00,000    │ ││                   ││                   ││               │ │
│         │ │ │ ● Blocked by   │ ││                   ││                   ││               │ │
│         │ │ │ funds: short   │ ││                   ││                   ││               │ │
│         │ │ │ ৳ 6,80,000     │ ││                   ││                   ││               │ │
│         │ │ └────────────────┘ ││                   ││                   ││               │ │
│         │ └────────────────────┘└───────────────────┘└───────────────────┘└───────────────┘ │
│         │ Spend by category: [ table: actual · BOQ · budget · contingency used ]  «below»    │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

**Fund dialog** (the funding check, figures frozen at the moment of the check):

```
┌ Fund "4th floor slab"? ───────────────────────────────────────────┐
│ Remaining planned cost      ৳ 34,00,000.00                         │
│ Available now               ৳ 88,20,000.00   ✓ enough              │
│ Available after funding     ৳ 54,20,000.00                         │
│ The check and these figures are saved on the task.                 │
│                               [ Cancel ]  [ Fund task ▸ ]           │
└────────────────────────────────────────────────────────────────────┘
```

**Task drawer** (click a card): details, milestone, planned dates, planned vs actual cost,
expenses list `[ + Add expense ]`, funding check history, overrun section (policy applied,
approval status), activity.

**Overrun** (when expenses exceed planned cost): the drawer shows "Overrun ৳ 1,40,000.00 —
policy: contingency first (Structure contingency left ৳ 12,30,000.00)" and `[ Request cover ▸ ]`
→ approval request with the rule and the postings preview.

### Tablet (768–1023)

Columns scroll horizontally (two visible); drag and drop with touch; the drawer is full height.

### Phone (< 768)

Supported field task (site engineer): one column per status as tabs (Planned · Funded · In
progress · Done) with counts; card actions in a bottom sheet (Start, Complete, Add expense).
Funding is possible but shows the full Fund dialog; drag and drop is replaced by "Move to ▾".

## 3. States

| State | What the user sees |
|---|---|
| Loading | Column skeletons (▓▓▓) |
| Empty | "No tasks yet. Tasks come from the approved plan (Planning), or add one." `[ + Task ]` |
| Blocked by funds | Card badge "Blocked by funds: short ৳ 6,80,000.00"; Fund disabled with that reason; filter "Blocked only" |
| Funding check fails at save | (Balance changed meanwhile) Dialog error: "Available is now ৳ 30,00,000.00 — not enough (short ৳ 4,00,000.00). Nothing was changed." |
| Overrun pending approval | Card shows "Overrun cover waiting for approval"; expenses beyond planned are held under policy `block` |
| Policy `block` | Add expense beyond planned refused: "This project blocks spending above plan. Ask for a plan revision." |
| Conflict | Someone moved the card: card snaps back, toast "Moved by Rafiq to In progress — board refreshed." |
| Error | Inline alert with Retry; drag cancelled |
| No permission | Access-denied page; read-only board without `gh.task.update` |
| Offline | Offline banner; moves and expenses disabled with reason |

## 4. Interactions & keyboard

- Keyboard move: focus a card, Space to pick up, ←/→ to choose the column, Space to drop (live
  region announces "4th floor slab, moved to Funded"), Esc cancels — the `@nexus/ui`
  KanbanBoard behaviour.
- Dropping into **Funded** never moves directly: it opens the Fund dialog (the check). Dropping
  into Done asks to confirm "Mark complete on 07 Dec 2026?".
- Enter on a card opens the drawer; Esc closes it and returns focus to the card.
- `N` new task, `/` focus filter, `B` toggle "Blocked only".

## 5. Data & rules

- `gh_tasks.status[planned|funded|in_progress|done|cancelled]`; transitions through workflow with
  the `gh.task.fund` permission for planned → funded.
- **Funding check (server):** available (fund book balance − committed) ≥ the task's remaining
  planned cost; stores `funding_checked_at`, `available_at_check`; run in the same transaction
  as the transition with a lock on the fund book so two tasks can't both use the same money.
- Expenses (`gh_task_expenses`) post in the fund book: Dr Construction WIP (BOQ category), Cr
  Bank / supplier payable; optional purchase/inventory charges.
- Overrun policies (`group_housing.overrun_policy`): `contingency_first`, `member_call`,
  `company_cover` (approved inter-book transfer, P5b-01), `block`; every cover is an approval
  with the rule recorded and the postings shown before approving.
- Events: task funded / blocked → notify the project manager (automation).

## 6. EN / BN

- Status column titles in BN ("পরিকল্পিত", "অর্থায়িত", "চলমান", "সম্পন্ন"); card amounts in
  lakh short form only as a secondary hint ("১৮.২ লাখ"), full amount in the drawer.
- "Blocked by funds" badge text always with the shortfall amount (never colour alone).

## 7. Acceptance notes

- A task above the available balance cannot move to `funded` (UI disabled with reason, API 422);
  after a deposit it can.
- Two users funding two tasks whose sum exceeds available → only one succeeds.
- Each overrun policy produces the right approval and postings; `block` prevents the expense.
- Keyboard-only move between columns with announcements; phone "Move to" works.

## 8. Open questions

**Decided 2026-12-07:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Should starting work (funded → in progress) re-check funds, or is the check at funding
   enough? *Proposed:* at funding only; the money is committed from then on.
2. May a project manager un-fund a task (back to planned) to free money for another? *Proposed:*
   yes, with a reason, only if no expense is recorded.
3. Show costs on the board to committee members, or progress only? *Proposed:* costs visible to
   `gh.task.read` holders; the portal shows progress only.
