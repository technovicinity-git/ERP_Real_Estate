# Wireframes

Low-fidelity wireframes for the complex screens (14 §14): reviewed and **approved before
the screen's build task starts**. They fix layout, flow, states, keyboard use and rules —
not visual design (that is the design system, 14 §2).

**Format:** Markdown + ASCII in this folder is the source of truth (diffable in PRs). A
private visual review page renders the same screens for easier reading; when the two
differ, this folder wins.

## Index

| Wireframe | Screen | Gates | Status |
|---|---|---|---|
| [core-access-control.md](core-access-control.md) | Access Control · users, roles, matrix, SoD | P1-04b, P1-04c | Draft |
| [re-availability-grid.md](re-availability-grid.md) | Unit availability grid | P5-04 | Approved |
| [re-booking-wizard.md](re-booking-wizard.md) | Booking wizard | P5-07 | Approved |
| [re-sale-360.md](re-sale-360.md) | Sale 360° | P5-09 | Approved |
| [re-receive-payment.md](re-receive-payment.md) | Receive payment | P5-10 | Approved |
| [acc-voucher-entry.md](acc-voucher-entry.md) | Voucher entry | P4-03 | Approved |
| [hr-payroll-run.md](hr-payroll-run.md) | Payroll run | P7-05 | Approved |
| [studio-form-designer.md](studio-form-designer.md) | Studio · Form designer | P3-09 | Approved |
| [studio-workflow-designer.md](studio-workflow-designer.md) | Studio · Workflow designer | P3-10 | Approved |
| [studio-report-builder.md](studio-report-builder.md) | Studio · Report builder | P3-11 | Approved |
| [studio-print-template-editor.md](studio-print-template-editor.md) | Studio · Print template editor | P3-11 | Approved |
| [gh-boq-budget-editor.md](gh-boq-budget-editor.md) | Group housing · BOQ & budget editor | P5b-07 | Approved |
| [gh-joint-account-dashboard.md](gh-joint-account-dashboard.md) | Group housing · Joint account dashboard | P5b-08 | Approved |
| [gh-execution-task-board.md](gh-execution-task-board.md) | Group housing · Execution task board | P5b-09 | Approved |
| [gh-replacement-wizard.md](gh-replacement-wizard.md) | Group housing · Replacement wizard | P5b-10 | Approved |
| [gh-lottery-draw.md](gh-lottery-draw.md) | Group housing · Lottery draw | P5b-11 | Approved |
| [gh-member-portal.md](gh-member-portal.md) | Group housing · Member portal | P5b-12 | Approved |

Status values: **Draft** → **Changes requested** → **Approved**. Only an approved wireframe
may be built; a change to an approved screen's flow updates the wireframe first.

## Conventions

Every wireframe has the same sections (enforced by `test/wireframes.test.ts`):

1. **Purpose & context** — personas, entry points, permission keys (never role names).
2. **Layout** — ASCII per breakpoint inside the app shell.
3. **States** — loading, empty, error, no permission, offline, locked/read-only, conflict.
4. **Interactions & keyboard** — tab order, shortcuts, focus after actions, dialogs.
5. **Data & rules** — fields, computed values, validation, approvals, events.
6. **EN / BN** — long-label risks, number/date/amount-in-words formats.
7. **Acceptance notes** — what the build task's tests must prove.
8. **Open questions** — for the reviewer.

Notation in the ASCII layouts:

| Mark | Meaning |
|---|---|
| `[ Button ]` / `[ Primary ▸ ]` | Button / the screen's one primary action |
| `( ) (•)` / `[ ] [x]` | Radio / checkbox |
| `[ text____ ]` / `[ select ▾ ]` | Input / select (combobox) |
| `▓▓▓` | Skeleton while loading |
| `⋯` | Overflow menu ("More actions") |
| `‹ ›` | Previous / next |
| `●` | Status dot or badge (colour from the status tokens, never colour alone — always with text) |
| `«…»` | Annotation, not on screen |

Breakpoints (14 §3.2): **desktop ≥ 1280**, **tablet 768–1023** (sidebar is a drawer),
**phone < 768** (one column, cards instead of tables, sticky bottom action bar). Sample
data is realistic BD data: BDT with lakh grouping (`৳ 75,00,000.00`), Asia/Dhaka dates.

## Review checklist

A reviewer approves a wireframe when:

- [ ] The flow matches the module doc (statuses, approvals, accounting effects).
- [ ] The one primary action is obvious; destructive/money actions confirm with the consequence.
- [ ] Every state in §3 is designed, not just the happy path.
- [ ] It can be done with the keyboard only; focus after each action is defined.
- [ ] Phone layout covers the field tasks named in 14 §3.2.
- [ ] Bangla labels fit (longest strings checked) and amounts read correctly in words.
- [ ] Permissions are keys from the module docs; hidden vs disabled is decided.
- [ ] Open questions are answered or explicitly deferred.

## Approval log

| Date | Wireframe | Decision | Reviewer | Notes |
|---|---|---|---|---|
| 2026-12-02 | re-availability-grid.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | re-booking-wizard.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | re-sale-360.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | re-receive-payment.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | acc-voucher-entry.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | hr-payroll-run.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | studio-form-designer.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | studio-workflow-designer.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | studio-report-builder.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-02 | studio-print-template-editor.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-07 | gh-boq-budget-editor.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-07 | gh-joint-account-dashboard.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-07 | gh-execution-task-board.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-07 | gh-replacement-wizard.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-07 | gh-lottery-draw.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
| 2026-12-07 | gh-member-portal.md | Approved | Selim Reja | Approved as proposed; open questions decided per the proposed answers |
