# Module: HR & Payroll (`hr_payroll`)

## HR
- Employees: code, name EN/BN, photo, NID, TIN, DOB, gender, blood group, contacts, addresses, emergency contact, department, designation, grade, branch/project posting, joining date, confirmation date, employment type (permanent/contract/probation/daily), reporting manager, bank account, documents, status (active/resigned/terminated).
- Departments, designations, grades, shifts.
- Employee lifecycle events: confirmation, promotion, transfer, increment, separation (with final settlement).
- Leave: types (casual, sick, earned/annual, maternity, unpaid) with BD Labour Act defaults (configurable), balances, accrual, application → approval workflow, leave calendar.
- Holidays: yearly list per company (BD template).
- Attendance: daily records; **import** from biometric device export (CSV/XLSX) in V1; device API integration later (ZKTeco adapter as plugin). Late/early/absent rules; manual adjustment with approval.

### Built so far (P7-01, P7-02)
- Org: departments (tree), designations, grades, shifts (start, end, grace minutes); postings are cost centres; the reporting manager is another employee (no loops).
- Employee master with every field above; ID from the `EMP` series when left empty; a linked party of type `employee` (core-admin public service), phone and e-mail kept in step; photo and documents on the record's Attachments tab. DOB, NID, TIN, bank account and gross salary are sensitive (hidden by default in Studio) and hidden per role through field access (entity key `hr.employee`).
- Lifecycle events (`HRE`): confirmation, promotion, transfer, increment, separation; submit → approval `hr.event.approve` (never the requester) → the change is applied on approval with the "from" values kept; cancel only before approval; separation ends employment and blocks further events and leave. Job fields change only through events. Service record card on the employee.
- Holidays per company with "Add fixed-date holidays" (setting `hr_payroll.fixed_holidays`, Bangladesh national days by default; lunar holidays entered yearly). Weekly off setting `hr_payroll.weekly_off` (default Friday).
- Feature `hr_payroll.leave`: leave types with "Add standard leave types" (CL 10, SL 14, EL 1 per 18 days after a year with carry-forward 60, ML 112 calendar days for women after 6 months, UL unpaid); balances per employee, type and year recomputed by a daily job (yearly pro-rated for joiners, monthly, per days worked) and adjusted by hand with a reason (`hr.leave.adjust`, audited); applications (`LV`) skip holidays and weekly offs, allow half days, refuse overlaps and going over the balance (pending applications reserved) unless the type allows it; approval `hr.leave.approve` uses the days, cancel gives them back. Leave calendar = the leave list; balance card on the employee.

## Payroll
- Salary structure templates: components (basic, house rent, medical, conveyance, other allowances, overtime, deductions: PF, loan installment, advance, tax, absent deduction), each as fixed / % of basic / % of gross / formula (JSONLogic).
- BD standard default: Basic = 50–60% of gross configurable; house rent, medical, conveyance exemptions per income tax rules (settings, updatable yearly).
- Payroll run per month per company/branch: compute → review → approve → post (Dr Salary Expense by cost center/project, Cr Salary Payable, Cr Tax Payable, Cr PF) → bank advice export (CSV per bank format) → mark paid.
- Income tax (TDS on salary): yearly projection method using tax slabs table (`hr_tax_slabs` per assessment year), investment rebate declaration, monthly deduction; tax certificate print.
- Provident fund (employee + employer contributions), gratuity provision (setting).
- Loans/advances with installment deduction.
- Festival bonus runs (two Eids or per policy).
- Payslip print/email (EN/BN).

## Reports
Employee list, headcount, attendance summary, leave balance, salary sheet, bank advice, tax deduction report, PF ledger, payroll cost by project.

## Entities
`hr_employees, hr_departments, hr_designations, hr_grades, hr_shifts, hr_employee_events, hr_leave_types, hr_leave_balances, hr_leaves, hr_holidays, hr_attendance, hr_salary_structures, hr_salary_components, hr_employee_salaries, hr_payroll_runs, hr_payslips, hr_payslip_lines, hr_loans, hr_tax_slabs, hr_tax_declarations, hr_pf_ledger`.
