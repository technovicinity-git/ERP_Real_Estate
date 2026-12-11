# Payroll run

**Status:** Approved · **Gates:** P7-05 · **Sources:** docs/08-MODULES/hr-payroll.md (Payroll), docs/09 §2.1 (`hr.payroll.run`)

## 1. Purpose & context

- **Job to be done:** pay everyone correctly for the month: compute → review exceptions →
  approve → post to accounting → export bank advice → mark paid → send payslips. A wrong run
  is expensive, so every step is explicit and reversible until posted.
- **Personas:** HR / payroll officer (runs), finance manager (approves, posts), employee
  (receives payslip).
- **Entry points:** HR ▸ Payroll ▸ Runs (list per month and company/branch) ▸ New run;
  notification "Payroll for November is ready to approve".
- **Permissions:** `hr.payroll.run` (create/compute/recompute), workflow transitions
  `wf.payroll_run.submit|approve|post|mark_paid`, `hr.payslip.read` (own payslip via ESS later),
  `acc.voucher.post` is **not** required — posting goes through the accounting service.

## 2. Layout

### Desktop (≥ 1280) — run page

```
┌ Topbar ───────────────────────────────────────────────────────────────────────────────────┐
├ Sidebar ┬ HR / Payroll / November 2026 — Head office ──────────────────────────────────────┤
│         │ Payroll · November 2026 · Head office    ● Computed            [ Submit for approval ▸ ]│
│         │ ① Compute ✓ ── ② Review ● ── ③ Approve ── ④ Post ── ⑤ Bank advice ── ⑥ Paid        │
│         │ ┌ Employees ┐┌ Gross ────────┐┌ Deductions ┐┌ Net pay ───────┐┌ Employer cost ┐     │
│         │ │ 148       ││ ৳ 58,45,200   ││ ৳ 6,12,840 ││ ৳ 52,32,360    ││ ৳ 61,37,460   │     │
│         │ │ +3 vs Oct ││ +2.1% vs Oct  ││ Tax 3,10,500││                ││ incl. PF      │     │
│         │ └───────────┘└───────────────┘└────────────┘└────────────────┘└───────────────┘     │
│         │ ⚠ 4 need attention: 2 no bank account · 1 negative net · 1 joined mid-month (pro-rata)│
│         │ [ Needs attention (4) ] All (148)  Changed vs last month (17)    [ Search ____ ] ⋯ │
│         │ ┌──────┬──────────────────┬────────────┬──────┬───────────┬──────────┬───────────┐ │
│         │ │ Code │ Employee         │ Department │ Days │ Gross     │ Deduct.  │ Net       │ │
│         │ ├──────┼──────────────────┼────────────┼──────┼───────────┼──────────┼───────────┤ │
│         │ │E-0112│ Karim Hossain    │ Site — LV  │ 30   │ 62,000.00 │ 7,840.00 │ 54,160.00 │ │
│         │ │      │ ⚠ No bank account — will be paid by cash       [ Fix ▸ ]                 │ │
│         │ │E-0140│ Nusrat Jahan     │ Accounts   │ 18/30│ 28,800.00 │ 1,200.00 │ 27,600.00 │ │
│         │ │      │ ⓘ Joined 13 Nov — pro-rated                                              │ │
│         │ └──────┴──────────────────┴────────────┴──────┴───────────┴──────────┴───────────┘ │
│         │ Row click → payslip drawer: components (basic, house rent, medical, conveyance,      │
│         │ overtime, PF, loan, advance, tax, absent deduction) with formula source + overrides  │
└─────────┴──────────────────────────────────────────────────────────────────────────────────┘
```

New run dialog: month, company/branch, employees (all active / selection), include festival
bonus? (separate bonus run type), attendance source "Imported for November ✓ (1 Dec)".
Compute runs as a **background job** with progress ("Computing 92 / 148…"), notification when
done (14 §6 long jobs).

Payslip drawer: component lines with amount and basis ("House rent = 50% of basic"), one-off
adjustments (`[ + Adjustment ]`: amount, reason, recurring?), tax projection summary, history
vs last month. Editing marks the run "Changed — recompute needed".

Post step: preview of the accounting entry (Dr Salary expense by cost centre/project, Cr Salary
payable, Cr Tax payable, Cr PF) with totals; Bank advice step: one file per bank format, row
count and total, "Download"; Paid step: payment date, method, mark paid; payslips e-mailed.

### Tablet

Run page usable for **review and approval** (cards wrap; table scrolls with Code/Employee sticky).

### Phone

Approver view only: KPI cards, attention list, comparison with last month, `[ Approve ]`
`[ Reject ]` (comment required) sticky.

## 3. States

| State | What the user sees |
|---|---|
| No run yet | EmptyState "No payroll for November 2026 yet — Start payroll run" with prerequisites check (attendance imported, structures assigned) |
| Computing | Progress bar + count; page usable; cancel compute |
| Compute failed | Per-employee errors listed ("Missing salary structure: 2 employees"); others computed |
| Locked (approved/posted) | Read-only; changes require "Reopen" (before post only, `wf.payroll_run.reopen`) |
| Posted | Link to the posting voucher; reversal only through accounting reversal + run reopen policy |
| Period closed | Post blocked: "Accounting period November 2026 is locked" |
| Offline / error | Banner / ErrorState with retry; compute job continues on the server |
| No permission | Access-denied; approve/post actions hidden |

## 4. Interactions & keyboard

- Steps are a status indicator (not navigation): each step's action is the page's single primary
  button ("Compute", "Submit for approval", "Approve", "Post to accounting", "Download bank
  advice", "Mark paid").
- Table: filter tabs reachable with arrows; `/` focuses search; Enter on a row opens the drawer;
  Esc closes it and returns focus to the row.
- Confirm texts state consequences: Post — "Post November 2026 payroll? This creates voucher
  entries of ৳ 61,37,460.00 and can only be undone by a reversal." Mark paid — "Mark 146 employees
  as paid by bank on 30 Nov? Payslips will be e-mailed."

## 5. Data & rules

- `hr_payroll_runs`, `hr_payslips`, `hr_payslip_lines`; components from `hr_salary_structures`
  (fixed / % of basic / % of gross / formula via JSONLogic, Decimal evaluator).
- Tax: yearly projection by `hr_tax_slabs` for the assessment year, monthly deduction;
  investment rebate declarations.
- PF employee + employer; loans/advances installments; absent deduction from attendance.
- Recompute is idempotent per employee; manual adjustments survive recompute.
- One run per month per company/branch per type (salary / bonus); duplicate blocked.

## 6. EN / BN

- Payslip prints EN/BN with amount in words; component names bilingual from structure metadata.
- Long BN department names wrap in the table; numbers right-aligned with tabular digits.

## 7. Acceptance notes

- Known-value payroll fixtures (P7-05 AC): gross, tax, PF and net match exactly.
- E2E: compute → fix an attention item → submit → approve as another user → post (voucher
  balanced) → bank advice file row count/total → mark paid.
- Changed salary after compute shows "recompute needed" and blocks submit.

## 8. Open questions

**Decided 2026-12-02:** all proposed answers below were accepted with the approval (see the README approval log). The build task implements them as written.

1. Employees without bank accounts: pay by cash automatically (as drawn) or block the run? Proposed: allowed, listed in a cash sheet.
2. Separate approval levels by amount (e.g. finance + MD above ৳ 50 lakh)? Proposed: workflow condition, configurable.
3. Should payslips be e-mailed on "Mark paid" or on a separate action? Proposed: on Mark paid with an opt-out checkbox.
