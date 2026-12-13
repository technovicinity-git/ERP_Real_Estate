# Studio · Workflow designer

**Status:** Approved · **Gates:** P3-10 · **Sources:** docs/04 §3.1 (6), docs/03 §8 (WorkflowDefinition), docs/09 §2.1 (`wf.<workflow>.<transition>`)

> **Build note (P3-10, 2026-12-05):** built as specified on React Flow (`@xyflow/react`); positions are layout only (auto layout, not saved). The "records in a removed state" mapping is deferred (needs runtime counts). See docs/12 decisions.

## 1. Purpose & context

- **Job to be done:** define an entity's states, transitions, approval steps (who, rule,
  condition, SLA, escalation) and service hooks — and check the result against sample records
  before publishing.
- **Personas:** vendor consultant; vendor admin reviews.
- **Entry points:** Studio ▸ client ▸ Entities ▸ Booking ▸ Workflow; Workflows list.
- **Permissions:** `studio.workflow.edit` (Studio keys, docs/04 §1).

## 2. Layout

### Desktop (≥ 1440 recommended)

```
┌ Studio · Acme Developers (draft d-118) · Workflows / booking ─────────────────────────────────────┐
│ booking · Workflow   Entity: Booking   State field: status   ● Valid      [ Simulate ] [ Save ▸ ]  │
├ Canvas (state diagram) ─────────────────────────────────────────────┬ Properties ─────────────────┤
│                                                                      │ Transition · confirm        │
│   ┌──────────┐  submit   ┌──────────────────┐  confirm  ┌──────────┐ │ Label EN [ Confirm ]        │
│   │  Draft   │──────────▶│ Pending approval │──────────▶│Confirmed │ │       BN [ নিশ্চিত করুন ]   │
│   │ (initial)│           └──────────────────┘     ◂sel  │          │ │ From [ Pending approval ▾ ] │
│   └──────────┘                 │ reject               └────┬─────┘ │ To   [ Confirmed ▾ ]        │
│        │ cancel                ▼                            │convert│ Permission (implicit):      │
│        ▼                 ┌──────────┐                       ▼      │  wf.booking.confirm         │
│   ┌──────────┐           │  Draft   │                 ┌──────────┐ │ Condition [ Rule ▸ ] none   │
│   │Cancelled │           └──────────┘                 │Converted │ │ Comment required [ ]        │
│   │ (final)  │                                        │ (final)  │ │ ── Approval ─────────────── │
│   └──────────┘                                        └──────────┘ │ Step 1 · Sales manager review│
│                                                                    │  Approvers: permission       │
│  [ + State ]  [ Auto layout ]  Zoom − 100% +   «React Flow»        │   re.booking.approve (scope) │
│                                                                    │  Rule: (•) Any ( ) All       │
│                                                                    │  Only if [ discount > 1,00,000 ]│
│                                                                    │  SLA 24 h → escalate to      │
│                                                                    │   permission re.booking.…    │
│                                                                    │  [ + Step ]                  │
│                                                                    │ Effects [ + Action ]         │
│                                                                    │ Service hook                 │
│                                                                    │  [ real_estate.booking.confirm ▾ ]│
├────────────────────────────────────────────────────────────────────┴─────────────────────────────┤
│ Problems (0) · Table view ▸ «same workflow as an accessible table of transitions»                │
└───────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Table view** (also the keyboard / screen-reader way to edit): States table (key, label
  EN/BN, colour from status tokens, editable, final) and Transitions table (key, from, to,
  label, approval steps count, hook). The diagram and tables edit the same definition.
- **Simulate**: pick a sample record (or enter field values) → shows available transitions,
  which approval steps apply (conditions evaluated with the real evaluator) and who would
  approve (by permission).

### Smaller screens

Desktop tool; below 1280 px read-only table view.

## 3. States

| State | What the user sees |
|---|---|
| Loading | Canvas skeleton + properties skeleton |
| Invalid | Problems: unreachable state, transition to a non-existent state, no initial state, final state with outgoing transitions, unknown hook, approver referencing a role name (forbidden) — Publish blocked |
| Base workflow | Base states/transitions can't be deleted (only hidden or extended); hooks of base transitions locked |
| Records in a removed state | Warning: "3 records at the client may be in state 'on_hold' — map them to [ ▾ ] on publish" (validator, from package migration rules) |
| Conflict / offline / error | Same pattern as form designer |

## 4. Interactions & keyboard

- Canvas: Tab moves between states and transitions (in table order); Enter opens properties;
  arrow keys nudge a selected state; `Delete` removes (confirm with consequence).
- Add transition by keyboard: select state → `T` → choose target from a list.
- Auto layout (left-to-right) for readability; positions are saved but have no meaning.

## 5. Data & rules

- Output: `WorkflowDefinition` (03 §8) as a `putWorkflow` overlay.
- Approvers: type `permission` (any holder within record scope), `user`, `field`, `manager_of`
  — **never role names** (09). Escalation targets likewise.
- `serviceHook` only from the list of hooks registered by enabled modules; effects use the
  automation actions.
- Transition permission key is implicit: `wf.<workflow key>.<transition key>`; shown read-only
  so consultants can tell the client admin what to grant.
- Validator: graph checks (reachability, one initial, finals have no outgoing), expressions,
  hooks exist, labels EN required.

## 6. EN / BN

- State and transition labels EN + BN; BN labels appear on runtime buttons — preview a long one
  ("অনুমোদনের জন্য পাঠান") in the Simulate panel's button row.

## 7. Acceptance notes

- Build the booking approval (discount condition) in the designer → runtime enforces it.
- Keyboard-only: add a state and a transition via the table view.
- Validator rejects an unreachable state and a role-name approver.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Studio permission keys (same as form designer Q1).
2. Do clients' admins ever see this designer (read-only) in the runtime, e.g. to understand approvals? Proposed: runtime shows a read-only diagram on the record's Timeline tab later.
3. Parallel approval steps (two departments at once) — needed in V1? Proposed: no; sequential steps with `all`/`any` per step.
