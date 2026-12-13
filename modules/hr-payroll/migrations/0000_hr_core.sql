-- hr_payroll 0000 (P2-03): HR core tables + attendance + payroll runs. Runs only while the
-- module is enabled (or was, with its data kept).
CREATE TABLE "hr_departments" (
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
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_departments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_departments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_departments_company_idx" ON "hr_departments" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_departments_code_uq" ON "hr_departments" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_designations" (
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
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_designations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_designations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_designations_company_idx" ON "hr_designations" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_designations_code_uq" ON "hr_designations" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_employees" (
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
	"full_name" text NOT NULL,
	"full_name_bn" text,
	"department_id" uuid REFERENCES "hr_departments"("id") ON DELETE restrict,
	"designation_id" uuid REFERENCES "hr_designations"("id") ON DELETE restrict,
	"employment_type" text DEFAULT 'permanent' NOT NULL,
	"joining_date" date NOT NULL,
	"phone" text,
	"nid" text,
	"status" text DEFAULT 'active' NOT NULL,
	"gross_salary" numeric(18, 2),
	"pf_member" boolean DEFAULT false NOT NULL,
	CONSTRAINT "hr_employees_status_check" CHECK ("status" in ('active', 'resigned', 'terminated'))
);
--> statement-breakpoint
ALTER TABLE "hr_employees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_employees" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_employees_company_idx" ON "hr_employees" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employees_code_uq" ON "hr_employees" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_attendance" (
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
	"work_date" date NOT NULL,
	"status" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_attendance" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_attendance" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_attendance_company_idx" ON "hr_attendance" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_day_uq" ON "hr_attendance" USING btree ("employee_id","work_date") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_payroll_runs" (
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
	"period" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"total_net" numeric(18, 2)
);
--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_payroll_runs" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_payroll_runs_company_idx" ON "hr_payroll_runs" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_payroll_runs_period_uq" ON "hr_payroll_runs" USING btree ("company_id","period") WHERE "deleted_at" is null;
