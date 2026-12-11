-- hr_payroll 0002 (P7-03, P7-04): attendance kept per day from imported device files (or by
-- hand) with the day's status worked out by rules (shift, grace, half day, overtime), the
-- imports themselves, attendance corrections approved through the inbox; salary components,
-- salary structures (components with their calculation) and employees' salaries (approved, by
-- effective date) with the computed breakdown; the monthly attendance view for reports.
ALTER TABLE "hr_attendance" ADD COLUMN "shift_id" uuid REFERENCES "hr_shifts"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "in_time" time;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "out_time" time;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "worked_minutes" integer;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "late_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "early_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "overtime_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "incomplete" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "source" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "import_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "adjusted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "leave_id" uuid;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_status_check" CHECK ("status" in ('present','late','half_day','absent','leave','holiday','weekly_off'));--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_source_check" CHECK ("source" in ('import','manual','adjustment','system'));--> statement-breakpoint
ALTER TABLE "hr_attendance" ADD CONSTRAINT "hr_attendance_minutes_check" CHECK ("late_minutes" >= 0 AND "early_minutes" >= 0 AND "overtime_minutes" >= 0 AND ("worked_minutes" IS NULL OR "worked_minutes" >= 0));--> statement-breakpoint
CREATE INDEX "hr_attendance_date_idx" ON "hr_attendance" USING btree ("company_id","work_date");--> statement-breakpoint
CREATE TABLE "hr_attendance_imports" (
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
	"file_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"format" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"mark_absent" boolean DEFAULT true NOT NULL,
	"total_rows" integer DEFAULT 0 NOT NULL,
	"failed_rows" integer DEFAULT 0 NOT NULL,
	"days_written" integer DEFAULT 0 NOT NULL,
	"days_kept" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "hr_attendance_imports_format_check" CHECK ("format" in ('daily','punches')),
	CONSTRAINT "hr_attendance_imports_dates_check" CHECK ("to_date" >= "from_date")
);
--> statement-breakpoint
ALTER TABLE "hr_attendance_imports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_attendance_imports" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_attendance_imports_company_idx" ON "hr_attendance_imports" USING btree ("company_id");--> statement-breakpoint

CREATE TABLE "hr_attendance_adjustments" (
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
	"work_date" date NOT NULL,
	"in_time" time,
	"out_time" time,
	"new_status" text,
	"reason" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"applied_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "hr_attendance_adjustments_status_check" CHECK ("status" in ('draft','pending_approval','approved','cancelled')),
	CONSTRAINT "hr_attendance_adjustments_new_status_check" CHECK ("new_status" IS NULL OR "new_status" in ('present','late','half_day','absent'))
);
--> statement-breakpoint
ALTER TABLE "hr_attendance_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_attendance_adjustments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_attendance_adjustments_company_idx" ON "hr_attendance_adjustments" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_adjustments_doc_uq" ON "hr_attendance_adjustments" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_attendance_adjustments_day_idx" ON "hr_attendance_adjustments" USING btree ("employee_id","work_date");--> statement-breakpoint
CREATE TABLE "hr_salary_components" (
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
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"kind" text NOT NULL,
	"role" text DEFAULT 'other' NOT NULL,
	"calc" text NOT NULL,
	"value" numeric(18, 4) DEFAULT '0' NOT NULL,
	"formula" jsonb,
	"in_gross" boolean DEFAULT true NOT NULL,
	"taxable" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "hr_salary_components_kind_check" CHECK ("kind" in ('earning','deduction')),
	CONSTRAINT "hr_salary_components_calc_check" CHECK ("calc" in ('fixed','pct_basic','pct_gross','formula','remainder','payroll')),
	CONSTRAINT "hr_salary_components_value_check" CHECK ("value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "hr_salary_components" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_salary_components" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_salary_components_company_idx" ON "hr_salary_components" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_salary_components_code_uq" ON "hr_salary_components" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_salary_structures" (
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
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"description" text,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_salary_structures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_salary_structures" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_salary_structures_company_idx" ON "hr_salary_structures" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_salary_structures_code_uq" ON "hr_salary_structures" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_salary_structure_lines" (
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
	"structure_id" uuid NOT NULL REFERENCES "hr_salary_structures"("id") ON DELETE cascade,
	"component_id" uuid NOT NULL REFERENCES "hr_salary_components"("id") ON DELETE restrict,
	"calc" text,
	"value" numeric(18, 4),
	"formula" jsonb,
	"sort_order" integer,
	CONSTRAINT "hr_salary_structure_lines_calc_check" CHECK ("calc" IS NULL OR "calc" in ('fixed','pct_basic','pct_gross','formula','remainder','payroll')),
	CONSTRAINT "hr_salary_structure_lines_value_check" CHECK ("value" IS NULL OR "value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "hr_salary_structure_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_salary_structure_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_salary_structure_lines_company_idx" ON "hr_salary_structure_lines" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "hr_salary_structure_lines_structure_idx" ON "hr_salary_structure_lines" USING btree ("structure_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_salary_structure_lines_uq" ON "hr_salary_structure_lines" USING btree ("structure_id","component_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_employee_salaries" (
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
	"structure_id" uuid NOT NULL REFERENCES "hr_salary_structures"("id") ON DELETE restrict,
	"gross" numeric(18, 2) NOT NULL,
	"effective_from" date NOT NULL,
	"earnings" numeric(18, 2) DEFAULT '0' NOT NULL,
	"deductions" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net" numeric(18, 2) DEFAULT '0' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"event_id" uuid REFERENCES "hr_employee_events"("id") ON DELETE restrict,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"approved_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "hr_employee_salaries_status_check" CHECK ("status" in ('draft','pending_approval','approved','cancelled')),
	CONSTRAINT "hr_employee_salaries_source_check" CHECK ("source" in ('manual','increment')),
	CONSTRAINT "hr_employee_salaries_gross_check" CHECK ("gross" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_employee_salaries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_employee_salaries" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_employee_salaries_company_idx" ON "hr_employee_salaries" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employee_salaries_doc_uq" ON "hr_employee_salaries" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_employee_salaries_employee_idx" ON "hr_employee_salaries" USING btree ("employee_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employee_salaries_effective_uq" ON "hr_employee_salaries" USING btree ("employee_id","effective_from") WHERE "status" = 'approved' AND "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_employee_salary_lines" (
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
	"salary_id" uuid NOT NULL REFERENCES "hr_employee_salaries"("id") ON DELETE cascade,
	"component_id" uuid NOT NULL REFERENCES "hr_salary_components"("id") ON DELETE restrict,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"kind" text NOT NULL,
	"role" text NOT NULL,
	"calc" text NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sort_order" integer DEFAULT 100 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_employee_salary_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_employee_salary_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_employee_salary_lines_company_idx" ON "hr_employee_salary_lines" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "hr_employee_salary_lines_salary_idx" ON "hr_employee_salary_lines" USING btree ("salary_id");--> statement-breakpoint
CREATE VIEW "rpt_hr_attendance_monthly" WITH (security_invoker = true) AS
SELECT md5(a.employee_id::text || to_char(a.work_date, 'YYYY-MM'))::uuid AS id,
       a.tenant_id, a.company_id, a.employee_id, e.code AS employee_code,
       e.full_name AS employee_name, e.department_id, e.cost_center_id,
       to_char(a.work_date, 'YYYY-MM') AS month,
       min(a.work_date) AS first_day,
       count(*) FILTER (WHERE a.status = 'present') AS present_days,
       count(*) FILTER (WHERE a.status = 'late') AS late_days,
       count(*) FILTER (WHERE a.status = 'half_day') AS half_days,
       count(*) FILTER (WHERE a.status = 'absent') AS absent_days,
       count(*) FILTER (WHERE a.status = 'leave') AS leave_days,
       count(*) FILTER (WHERE a.status = 'holiday') AS holidays,
       count(*) FILTER (WHERE a.status = 'weekly_off') AS weekly_off_days,
       round(sum(a.overtime_minutes) / 60.0, 2) AS overtime_hours,
       count(*) FILTER (WHERE a.incomplete) AS incomplete_days
  FROM hr_attendance a
  JOIN hr_employees e ON e.id = a.employee_id
 WHERE a.deleted_at IS NULL
 GROUP BY a.tenant_id, a.company_id, a.employee_id, e.code, e.full_name, e.department_id,
          e.cost_center_id, to_char(a.work_date, 'YYYY-MM');--> statement-breakpoint
GRANT SELECT ON "rpt_hr_attendance_monthly" TO "nexus_app";
