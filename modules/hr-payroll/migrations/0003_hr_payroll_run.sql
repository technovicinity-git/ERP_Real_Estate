-- hr_payroll 0003 (P7-05): payroll runs (salary or festival bonus, one per company, month and
-- type) computed in the background into payslips with their lines (a snapshot of the employee's
-- department, posting, bank and the month's figures), one-off pay adjustments (some recurring),
-- staff loans and salary advances recovered by installments, income tax slabs per income year
-- and category, employees' investment declarations, and the payroll report views.
DROP INDEX IF EXISTS "hr_payroll_runs_period_uq";--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "run_type" text DEFAULT 'salary' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "bonus_name" text;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "posting_date" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "employee_ids" jsonb;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "excluded_employee_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "compute_status" text DEFAULT 'not_started' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "compute_progress" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "compute_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "computed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "compute_error" text;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "needs_recompute" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "employee_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "error_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "blocked_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "attention_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "cash_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_gross" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_earnings" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_deductions" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_tax" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_pf_employee" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_pf_employer" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_employer_cost" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "total_cash" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "approved_on" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "voucher_no" text;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "posted_on" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "pay_date" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "pay_bank_account_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "pay_cash_account_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "email_payslips" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "payment_voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "payment_voucher_no" text;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "paid_on" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "cancelled_on" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD COLUMN "note" text;--> statement-breakpoint
UPDATE "hr_payroll_runs" SET "total_net" = 0 WHERE "total_net" IS NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ALTER COLUMN "total_net" SET DEFAULT '0';--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ALTER COLUMN "total_net" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_status_check" CHECK ("status" in ('draft','pending_approval','approved','posted','paid','cancelled'));--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_type_check" CHECK ("run_type" in ('salary','bonus'));--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_compute_check" CHECK ("compute_status" in ('not_started','queued','running','done','failed') AND "compute_progress" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_period_check" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');--> statement-breakpoint
CREATE UNIQUE INDEX "hr_payroll_runs_period_uq" ON "hr_payroll_runs" USING btree ("company_id","period","run_type") WHERE "deleted_at" is null AND "status" <> 'cancelled';--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "tax_category" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_tax_category_check" CHECK ("tax_category" IS NULL OR "tax_category" in ('general','female_senior','disabled','freedom_fighter'));--> statement-breakpoint
CREATE TABLE "hr_loans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"doc_no" text,
	"employee_id" uuid NOT NULL REFERENCES "hr_employees"("id") ON DELETE restrict,
	"kind" text DEFAULT 'loan' NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"installment" numeric(18, 2) NOT NULL,
	"start_period" text NOT NULL,
	"pay_from_account_id" uuid,
	"disbursed_on" date NOT NULL,
	"reason" text,
	"recovered" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"voucher_id" uuid,
	"voucher_no" text,
	"approved_on" date,
	"closed_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "hr_loans_kind_check" CHECK ("kind" in ('loan','advance')),
	CONSTRAINT "hr_loans_status_check" CHECK ("status" in ('draft','pending_approval','approved','closed','cancelled')),
	CONSTRAINT "hr_loans_amount_check" CHECK ("amount" > 0 AND "installment" > 0 AND "installment" <= "amount" AND "recovered" >= 0 AND "recovered" <= "amount"),
	CONSTRAINT "hr_loans_period_check" CHECK ("start_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "hr_loans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_loans" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_loans_company_idx" ON "hr_loans" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_loans_doc_uq" ON "hr_loans" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_loans_employee_idx" ON "hr_loans" USING btree ("employee_id","status");--> statement-breakpoint
CREATE TABLE "hr_payslips" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_id" uuid NOT NULL REFERENCES "hr_payroll_runs"("id") ON DELETE cascade,
	"employee_id" uuid NOT NULL REFERENCES "hr_employees"("id") ON DELETE restrict,
	"period" text NOT NULL,
	"run_type" text NOT NULL,
	"status" text DEFAULT 'ok' NOT NULL,
	"error" text,
	"salary_id" uuid,
	"department_id" uuid,
	"designation_id" uuid,
	"cost_center_id" uuid,
	"party_id" uuid,
	"pay_method" text DEFAULT 'cash' NOT NULL,
	"bank_name" text,
	"bank_branch" text,
	"bank_account_name" text,
	"bank_account_no" text,
	"bank_routing_no" text,
	"days_in_month" integer DEFAULT 0 NOT NULL,
	"employed_days" integer DEFAULT 0 NOT NULL,
	"absent_days" numeric(6, 1) DEFAULT '0' NOT NULL,
	"payable_days" numeric(6, 1) DEFAULT '0' NOT NULL,
	"ot_hours" numeric(8, 2) DEFAULT '0' NOT NULL,
	"gross" numeric(18, 2) DEFAULT '0' NOT NULL,
	"basic" numeric(18, 2) DEFAULT '0' NOT NULL,
	"earnings" numeric(18, 2) DEFAULT '0' NOT NULL,
	"deductions" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net" numeric(18, 2) DEFAULT '0' NOT NULL,
	"taxable" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tax" numeric(18, 2) DEFAULT '0' NOT NULL,
	"pf_employee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"pf_employer" numeric(18, 2) DEFAULT '0' NOT NULL,
	"loan_recovery" numeric(18, 2) DEFAULT '0' NOT NULL,
	"cost_deductions" numeric(18, 2) DEFAULT '0' NOT NULL,
	"previous_net" numeric(18, 2),
	"attention" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tax_projection" jsonb,
	"emailed_at" timestamp with time zone,
	CONSTRAINT "hr_payslips_status_check" CHECK ("status" in ('ok','error')),
	CONSTRAINT "hr_payslips_pay_method_check" CHECK ("pay_method" in ('bank','cash'))
);
--> statement-breakpoint
ALTER TABLE "hr_payslips" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_payslips" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_payslips_company_idx" ON "hr_payslips" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_payslips_run_employee_uq" ON "hr_payslips" USING btree ("run_id","employee_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_payslips_employee_idx" ON "hr_payslips" USING btree ("employee_id","period");--> statement-breakpoint
CREATE TABLE "hr_payslip_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"payslip_id" uuid NOT NULL REFERENCES "hr_payslips"("id") ON DELETE cascade,
	"component_id" uuid,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"kind" text NOT NULL,
	"role" text NOT NULL,
	"calc" text NOT NULL,
	"value" numeric(18, 4),
	"source" text NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"taxable" boolean DEFAULT false NOT NULL,
	"prorated" boolean DEFAULT false NOT NULL,
	"loan_id" uuid,
	"adjustment_id" uuid,
	"sort_order" integer DEFAULT 100 NOT NULL,
	CONSTRAINT "hr_payslip_lines_kind_check" CHECK ("kind" in ('earning','deduction')),
	CONSTRAINT "hr_payslip_lines_source_check" CHECK ("source" in ('structure','adjustment','loan','tax','bonus'))
);
--> statement-breakpoint
ALTER TABLE "hr_payslip_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_payslip_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_payslip_lines_company_idx" ON "hr_payslip_lines" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "hr_payslip_lines_payslip_idx" ON "hr_payslip_lines" USING btree ("payslip_id");--> statement-breakpoint
CREATE TABLE "hr_pay_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_id" uuid NOT NULL REFERENCES "hr_payroll_runs"("id") ON DELETE cascade,
	"employee_id" uuid NOT NULL REFERENCES "hr_employees"("id") ON DELETE restrict,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"reason" text NOT NULL,
	"taxable" boolean DEFAULT true NOT NULL,
	"recurring" boolean DEFAULT false NOT NULL,
	"copied_from" uuid,
	CONSTRAINT "hr_pay_adjustments_kind_check" CHECK ("kind" in ('earning','deduction')),
	CONSTRAINT "hr_pay_adjustments_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_pay_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_pay_adjustments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_pay_adjustments_company_idx" ON "hr_pay_adjustments" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "hr_pay_adjustments_run_idx" ON "hr_pay_adjustments" USING btree ("run_id","employee_id");--> statement-breakpoint
CREATE TABLE "hr_tax_slabs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"income_year" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"sort_order" integer NOT NULL,
	"band_limit" numeric(18, 2),
	"rate" numeric(5, 2) NOT NULL,
	CONSTRAINT "hr_tax_slabs_category_check" CHECK ("category" in ('general','female_senior','disabled','freedom_fighter')),
	CONSTRAINT "hr_tax_slabs_year_check" CHECK ("income_year" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "hr_tax_slabs_values_check" CHECK (("band_limit" IS NULL OR "band_limit" > 0) AND "rate" >= 0 AND "rate" <= 100)
);
--> statement-breakpoint
ALTER TABLE "hr_tax_slabs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_tax_slabs" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_tax_slabs_company_idx" ON "hr_tax_slabs" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_tax_slabs_uq" ON "hr_tax_slabs" USING btree ("company_id","income_year","category","sort_order") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_tax_declarations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"employee_id" uuid NOT NULL REFERENCES "hr_employees"("id") ON DELETE restrict,
	"income_year" text NOT NULL,
	"investment" numeric(18, 2) DEFAULT '0' NOT NULL,
	"note" text,
	CONSTRAINT "hr_tax_declarations_year_check" CHECK ("income_year" ~ '^[0-9]{4}-[0-9]{2}$'),
	CONSTRAINT "hr_tax_declarations_investment_check" CHECK ("investment" >= 0)
);
--> statement-breakpoint
ALTER TABLE "hr_tax_declarations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_tax_declarations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_tax_declarations_company_idx" ON "hr_tax_declarations" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_tax_declarations_uq" ON "hr_tax_declarations" USING btree ("employee_id","income_year") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE VIEW "rpt_hr_salary_sheet" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, s.run_id, r.period, r.run_type, r.status AS run_status,
       (r.period || '-01')::date AS first_day,
       s.employee_id, e.code AS employee_code, e.full_name AS employee_name,
       s.department_id, d.name AS department_name, s.cost_center_id, s.pay_method,
       s.payable_days, s.gross, s.basic, s.earnings, s.deductions, s.tax, s.pf_employee,
       s.pf_employer, s.loan_recovery, s.net
  FROM hr_payslips s
  JOIN hr_payroll_runs r ON r.id = s.run_id
  JOIN hr_employees e ON e.id = s.employee_id
  LEFT JOIN hr_departments d ON d.id = s.department_id
 WHERE s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.status = 'ok'
   AND r.status IN ('approved','posted','paid');--> statement-breakpoint
GRANT SELECT ON "rpt_hr_salary_sheet" TO "nexus_app";--> statement-breakpoint
CREATE VIEW "rpt_hr_pf_ledger" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, r.period, (r.period || '-01')::date AS first_day,
       s.employee_id, e.code AS employee_code, e.full_name AS employee_name,
       s.basic, s.pf_employee, s.pf_employer, s.pf_employee + s.pf_employer AS pf_total,
       sum(s.pf_employee + s.pf_employer) OVER (PARTITION BY s.employee_id ORDER BY r.period
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS balance
  FROM hr_payslips s
  JOIN hr_payroll_runs r ON r.id = s.run_id
  JOIN hr_employees e ON e.id = s.employee_id
 WHERE s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.status = 'ok'
   AND r.status IN ('posted','paid') AND (s.pf_employee > 0 OR s.pf_employer > 0);--> statement-breakpoint
GRANT SELECT ON "rpt_hr_pf_ledger" TO "nexus_app";--> statement-breakpoint
CREATE VIEW "rpt_hr_tax_deductions" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, r.period, r.run_type, (r.period || '-01')::date AS first_day,
       s.employee_id, e.code AS employee_code, e.full_name AS employee_name, e.tin,
       s.taxable, s.tax
  FROM hr_payslips s
  JOIN hr_payroll_runs r ON r.id = s.run_id
  JOIN hr_employees e ON e.id = s.employee_id
 WHERE s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.status = 'ok'
   AND r.status IN ('posted','paid') AND s.tax > 0;--> statement-breakpoint
GRANT SELECT ON "rpt_hr_tax_deductions" TO "nexus_app";--> statement-breakpoint
CREATE VIEW "rpt_hr_payroll_cost" WITH (security_invoker = true) AS
SELECT md5(r.id::text || coalesce(s.cost_center_id::text, '-'))::uuid AS id,
       r.tenant_id, r.company_id, r.id AS run_id, r.period, r.run_type,
       (r.period || '-01')::date AS first_day, s.cost_center_id,
       c.code AS cost_center_code, c.name AS cost_center_name,
       count(*) AS employees,
       sum(s.earnings - s.cost_deductions) AS salary_cost,
       sum(s.pf_employer) AS employer_pf,
       sum(s.earnings - s.cost_deductions + s.pf_employer) AS total_cost,
       sum(s.net) AS net_pay
  FROM hr_payslips s
  JOIN hr_payroll_runs r ON r.id = s.run_id
  LEFT JOIN cost_centers c ON c.id = s.cost_center_id
 WHERE s.deleted_at IS NULL AND r.deleted_at IS NULL AND s.status = 'ok'
   AND r.status IN ('posted','paid')
 GROUP BY r.id, r.tenant_id, r.company_id, r.period, r.run_type, s.cost_center_id, c.code, c.name;--> statement-breakpoint
GRANT SELECT ON "rpt_hr_payroll_cost" TO "nexus_app";