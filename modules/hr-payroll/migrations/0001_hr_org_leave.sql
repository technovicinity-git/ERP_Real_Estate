-- hr_payroll 0001 (P7-01, P7-02): the organisation (department tree, designations, grades,
-- shifts; a posting is a cost centre), the full employee record with its linked party (employee
-- sub-ledgers), lifecycle events (confirmation, promotion, transfer, increment, separation —
-- approved, then applied to the employee), company holidays, leave types (BD Labour Act 2006
-- defaults loaded on request), yearly leave balances kept by the service, and leave applications
-- (approved; approval uses the balance, cancelling gives it back).
ALTER TABLE "hr_departments" ADD COLUMN "name_bn" text;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD COLUMN "parent_id" uuid REFERENCES "hr_departments"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");--> statement-breakpoint
ALTER TABLE "hr_designations" ADD COLUMN "name_bn" text;--> statement-breakpoint
ALTER TABLE "hr_designations" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE TABLE "hr_grades" (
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
	"level" integer,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_grades" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_grades" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_grades_company_idx" ON "hr_grades" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_grades_code_uq" ON "hr_grades" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_shifts" (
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
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"grace_minutes" integer DEFAULT 10 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "hr_shifts_grace_check" CHECK ("grace_minutes" >= 0 AND "grace_minutes" <= 240)
);
--> statement-breakpoint
ALTER TABLE "hr_shifts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_shifts" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_shifts_company_idx" ON "hr_shifts" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_shifts_code_uq" ON "hr_shifts" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "party_id" uuid REFERENCES "parties"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "gender" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "dob" date;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "blood_group" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "tin" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "present_address" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "permanent_address" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "emergency_name" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "emergency_relation" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "emergency_phone" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "grade_id" uuid REFERENCES "hr_grades"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "shift_id" uuid REFERENCES "hr_shifts"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "reporting_manager_id" uuid REFERENCES "hr_employees"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "confirmation_date" date;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "last_working_day" date;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "separation_reason" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "bank_name" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "bank_branch" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "bank_account_name" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "bank_account_no" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "bank_routing_no" text;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_gender_check" CHECK ("gender" IS NULL OR "gender" in ('female','male','other'));--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_type_check" CHECK ("employment_type" in ('permanent','probation','contract','daily'));--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_manager_check" CHECK ("reporting_manager_id" IS NULL OR "reporting_manager_id" <> "id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employees_party_uq" ON "hr_employees" USING btree ("party_id") WHERE "party_id" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_employees_manager_idx" ON "hr_employees" USING btree ("reporting_manager_id");--> statement-breakpoint
CREATE TABLE "hr_employee_events" (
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
	"event_type" text NOT NULL,
	"effective_date" date NOT NULL,
	"reason" text,
	"from_department_id" uuid REFERENCES "hr_departments"("id") ON DELETE restrict,
	"to_department_id" uuid REFERENCES "hr_departments"("id") ON DELETE restrict,
	"from_designation_id" uuid REFERENCES "hr_designations"("id") ON DELETE restrict,
	"to_designation_id" uuid REFERENCES "hr_designations"("id") ON DELETE restrict,
	"from_grade_id" uuid REFERENCES "hr_grades"("id") ON DELETE restrict,
	"to_grade_id" uuid REFERENCES "hr_grades"("id") ON DELETE restrict,
	"from_cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"to_cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"from_gross" numeric(18, 2),
	"new_gross" numeric(18, 2),
	"separation_kind" text,
	"last_working_day" date,
	"status" text DEFAULT 'draft' NOT NULL,
	"applied_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "hr_employee_events_type_check" CHECK ("event_type" in ('confirmation','promotion','transfer','increment','separation')),
	CONSTRAINT "hr_employee_events_kind_check" CHECK ("separation_kind" IS NULL OR "separation_kind" in ('resigned','terminated')),
	CONSTRAINT "hr_employee_events_status_check" CHECK ("status" in ('draft','pending_approval','approved','cancelled')),
	CONSTRAINT "hr_employee_events_gross_check" CHECK ("new_gross" IS NULL OR "new_gross" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_employee_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_employee_events" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_employee_events_company_idx" ON "hr_employee_events" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employee_events_doc_uq" ON "hr_employee_events" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_employee_events_employee_idx" ON "hr_employee_events" USING btree ("employee_id","effective_date");--> statement-breakpoint
CREATE TABLE "hr_holidays" (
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
	"holiday_date" date NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"kind" text DEFAULT 'national' NOT NULL,
	"note" text,
	CONSTRAINT "hr_holidays_kind_check" CHECK ("kind" in ('national','festival','company','other'))
);
--> statement-breakpoint
ALTER TABLE "hr_holidays" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_holidays" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_holidays_company_idx" ON "hr_holidays" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_holidays_date_uq" ON "hr_holidays" USING btree ("company_id","holiday_date") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_leave_types" (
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
	"entitlement_days" numeric(6, 1) DEFAULT '0' NOT NULL,
	"accrual" text DEFAULT 'yearly' NOT NULL,
	"days_per_leave_day" integer,
	"carry_forward_max" numeric(6, 1) DEFAULT '0' NOT NULL,
	"encashable" boolean DEFAULT false NOT NULL,
	"paid" boolean DEFAULT true NOT NULL,
	"allow_negative" boolean DEFAULT false NOT NULL,
	"count_off_days" boolean DEFAULT false NOT NULL,
	"half_day_allowed" boolean DEFAULT true NOT NULL,
	"gender" text DEFAULT 'any' NOT NULL,
	"min_service_days" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "hr_leave_types_accrual_check" CHECK ("accrual" in ('yearly','monthly','per_days_worked','none')),
	CONSTRAINT "hr_leave_types_gender_check" CHECK ("gender" in ('any','female','male')),
	CONSTRAINT "hr_leave_types_days_check" CHECK ("entitlement_days" >= 0 AND "carry_forward_max" >= 0 AND "min_service_days" >= 0),
	CONSTRAINT "hr_leave_types_per_days_check" CHECK ("accrual" <> 'per_days_worked' OR "days_per_leave_day" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_leave_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_leave_types" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_leave_types_company_idx" ON "hr_leave_types" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_types_code_uq" ON "hr_leave_types" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_leave_balances" (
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
	"leave_type_id" uuid NOT NULL REFERENCES "hr_leave_types"("id") ON DELETE restrict,
	"year" integer NOT NULL,
	"carried" numeric(6, 1) DEFAULT '0' NOT NULL,
	"accrued" numeric(6, 1) DEFAULT '0' NOT NULL,
	"adjusted" numeric(6, 1) DEFAULT '0' NOT NULL,
	"used" numeric(6, 1) DEFAULT '0' NOT NULL,
	"accrued_to" date,
	CONSTRAINT "hr_leave_balances_used_check" CHECK ("used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "hr_leave_balances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_leave_balances" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_leave_balances_company_idx" ON "hr_leave_balances" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_balances_uq" ON "hr_leave_balances" USING btree ("employee_id","leave_type_id","year") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "hr_leaves" (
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
	"leave_type_id" uuid NOT NULL REFERENCES "hr_leave_types"("id") ON DELETE restrict,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"half_day" boolean DEFAULT false NOT NULL,
	"days" numeric(6, 1) DEFAULT '0' NOT NULL,
	"reason" text,
	"contact_during_leave" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"approved_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "hr_leaves_dates_check" CHECK ("to_date" >= "from_date"),
	CONSTRAINT "hr_leaves_half_check" CHECK (NOT "half_day" OR "to_date" = "from_date"),
	CONSTRAINT "hr_leaves_status_check" CHECK ("status" in ('draft','pending_approval','approved','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "hr_leaves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "hr_leaves" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "hr_leaves_company_idx" ON "hr_leaves" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leaves_doc_uq" ON "hr_leaves" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "hr_leaves_employee_idx" ON "hr_leaves" USING btree ("employee_id","from_date");--> statement-breakpoint
CREATE INDEX "hr_leaves_dates_idx" ON "hr_leaves" USING btree ("company_id","from_date","to_date");
