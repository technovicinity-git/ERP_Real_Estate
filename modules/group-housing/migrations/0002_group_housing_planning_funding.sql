-- group_housing 0002 (P5b-07, P5b-08, P5b-09; docs/08-MODULES/group-housing.md §6–§8):
-- planning — plan versions with their BOQ lines and contingency per category (the budget agreed
-- must equal BOQ + contingency to approve), installment plans derived from the approved budget
-- and the members' monthly installments, milestones; funding — member deposits into the joint
-- account (fund book) allocated oldest-first, reconciliation runs; execution — tasks with the
-- funding check history, task expenses posted in the fund book and overrun cover requests; the
-- project's overrun policy and whether committee members see member amounts (requirements).
ALTER TABLE "gh_project_requirements" ADD COLUMN "overrun_policy" text DEFAULT 'contingency_first' NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD COLUMN "show_member_amounts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD CONSTRAINT "gh_project_requirements_policy_check" CHECK ("overrun_policy" in ('contingency_first', 'member_call', 'company_cover', 'block'));--> statement-breakpoint
CREATE TABLE "gh_plan_versions" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"version_no" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"change_reason" text,
	"based_on_id" uuid REFERENCES "gh_plan_versions"("id") ON DELETE restrict,
	"budget_total" numeric(18, 2) ,
	"diff" jsonb,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	"approved_by" uuid,
	"approved_on" date,
	"review_comment" text,
	CONSTRAINT "gh_plan_versions_status_check" CHECK ("status" in ('draft', 'submitted', 'approved', 'superseded', 'rejected')),
	CONSTRAINT "gh_plan_versions_budget_check" CHECK (coalesce("budget_total", 0) >= 0 AND "version_no" > 0)
);
--> statement-breakpoint
ALTER TABLE "gh_plan_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_plan_versions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_plan_versions_no_uq" ON "gh_plan_versions" USING btree ("project_id","version_no") WHERE "deleted_at" is null;--> statement-breakpoint
-- One version being worked on (draft or submitted) and one approved per project at a time.
CREATE UNIQUE INDEX "gh_plan_versions_open_uq" ON "gh_plan_versions" USING btree ("project_id") WHERE "deleted_at" is null AND "status" in ('draft', 'submitted');--> statement-breakpoint
CREATE UNIQUE INDEX "gh_plan_versions_approved_uq" ON "gh_plan_versions" USING btree ("project_id") WHERE "deleted_at" is null AND "status" = 'approved';--> statement-breakpoint
CREATE TABLE "gh_boq_items" (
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
	"plan_version_id" uuid NOT NULL REFERENCES "gh_plan_versions"("id") ON DELETE cascade,
	"category" text NOT NULL,
	"code" text NOT NULL,
	"description" text NOT NULL,
	"unit" text NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"rate" numeric(18, 2) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	CONSTRAINT "gh_boq_items_category_check" CHECK ("category" in ('piling', 'structure', 'finishing', 'lift', 'generator', 'amenities', 'design', 'other')),
	CONSTRAINT "gh_boq_items_amounts_check" CHECK ("quantity" >= 0 AND "rate" >= 0 AND "amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "gh_boq_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_boq_items" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_boq_items_code_uq" ON "gh_boq_items" USING btree ("plan_version_id","category","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "gh_budget_lines" (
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
	"plan_version_id" uuid NOT NULL REFERENCES "gh_plan_versions"("id") ON DELETE cascade,
	"category" text NOT NULL,
	"contingency_pct" numeric(5, 2) DEFAULT 0 NOT NULL,
	CONSTRAINT "gh_budget_lines_category_check" CHECK ("category" in ('piling', 'structure', 'finishing', 'lift', 'generator', 'amenities', 'design', 'other')),
	CONSTRAINT "gh_budget_lines_pct_check" CHECK ("contingency_pct" >= 0 AND "contingency_pct" <= 50)
);
--> statement-breakpoint
ALTER TABLE "gh_budget_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_budget_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_budget_lines_category_uq" ON "gh_budget_lines" USING btree ("plan_version_id","category") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "gh_installment_plans" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"plan_version_id" uuid NOT NULL REFERENCES "gh_plan_versions"("id") ON DELETE restrict,
	"method" text NOT NULL,
	"rounding" text DEFAULT 'nearest_100' NOT NULL,
	"start_month" date NOT NULL,
	"tenure_months" integer NOT NULL,
	"funding_total" numeric(18, 2) NOT NULL,
	"funds_held" numeric(18, 2) DEFAULT 0 NOT NULL,
	"kept_total" numeric(18, 2) DEFAULT 0 NOT NULL,
	"weights" jsonb,
	"status" text DEFAULT 'active' NOT NULL,
	"derived_on" date NOT NULL,
	CONSTRAINT "gh_installment_plans_check" CHECK ("method" in ('equal_per_unit', 'by_entitlement_size', 'custom') AND "rounding" in ('nearest_100', 'none') AND "status" in ('active', 'superseded') AND "tenure_months" > 0 AND "funding_total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "gh_installment_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_installment_plans" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_installment_plans_active_uq" ON "gh_installment_plans" USING btree ("project_id") WHERE "deleted_at" is null AND "status" = 'active';--> statement-breakpoint
CREATE TABLE "gh_milestones" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"name" text NOT NULL,
	"name_bn" text,
	"planned_date" date NOT NULL,
	"reached_on" date
);
--> statement-breakpoint
ALTER TABLE "gh_milestones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_milestones" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_milestones_project_idx" ON "gh_milestones" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_tasks" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"milestone_id" uuid REFERENCES "gh_milestones"("id") ON DELETE restrict,
	"category" text NOT NULL,
	"name" text NOT NULL,
	"planned_start" date NOT NULL,
	"planned_end" date NOT NULL,
	"planned_cost" numeric(18, 2) NOT NULL,
	"covered" numeric(18, 2) DEFAULT 0 NOT NULL,
	"spent" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'planned' NOT NULL,
	"funded_on" date,
	"started_on" date,
	"completed_on" date,
	"funding_checked_at" timestamp with time zone,
	"available_at_check" numeric(18, 2) ,
	"status_reason" text,
	CONSTRAINT "gh_tasks_status_check" CHECK ("status" in ('planned', 'funded', 'in_progress', 'done', 'cancelled')),
	CONSTRAINT "gh_tasks_category_check" CHECK ("category" in ('piling', 'structure', 'finishing', 'lift', 'generator', 'amenities', 'design', 'other')),
	CONSTRAINT "gh_tasks_amounts_check" CHECK ("planned_cost" >= 0 AND "covered" >= 0 AND "spent" >= 0 AND "planned_end" >= "planned_start"),
	-- Spending never runs past the planned cost plus approved cover.
	CONSTRAINT "gh_tasks_spent_check" CHECK ("spent" <= "planned_cost" + "covered"),
	-- Funded (or later) only with the funding check stored.
	CONSTRAINT "gh_tasks_funded_check" CHECK ("status" in ('planned', 'cancelled') OR "funding_checked_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "gh_tasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_tasks" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_tasks_project_idx" ON "gh_tasks" USING btree ("project_id","status");--> statement-breakpoint
CREATE TABLE "gh_task_funding_checks" (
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
	"task_id" uuid NOT NULL REFERENCES "gh_tasks"("id") ON DELETE cascade,
	"checked_at" timestamp with time zone NOT NULL,
	"remaining" numeric(18, 2) NOT NULL,
	"available" numeric(18, 2) NOT NULL,
	"ok" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gh_task_funding_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_task_funding_checks" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_task_funding_checks_task_idx" ON "gh_task_funding_checks" USING btree ("task_id");--> statement-breakpoint
CREATE TABLE "gh_overrun_covers" (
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
	"task_id" uuid NOT NULL REFERENCES "gh_tasks"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"category" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"policy" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text NOT NULL,
	"postings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"comment" text,
	"result" text,
	"transfer_id" uuid,
	CONSTRAINT "gh_overrun_covers_check" CHECK ("amount" > 0 AND "status" in ('pending', 'approved', 'rejected') AND "policy" in ('contingency_first', 'member_call', 'company_cover'))
);
--> statement-breakpoint
ALTER TABLE "gh_overrun_covers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_overrun_covers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_overrun_covers_task_idx" ON "gh_overrun_covers" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gh_overrun_covers_pending_uq" ON "gh_overrun_covers" USING btree ("task_id") WHERE "deleted_at" is null AND "status" = 'pending';--> statement-breakpoint
CREATE TABLE "gh_member_installments" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"roster_id" uuid NOT NULL REFERENCES "gh_roster"("id") ON DELETE restrict,
	"installment_plan_id" uuid REFERENCES "gh_installment_plans"("id") ON DELETE restrict,
	"overrun_cover_id" uuid REFERENCES "gh_overrun_covers"("id") ON DELETE restrict,
	"kind" text DEFAULT 'plan' NOT NULL,
	"month" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"paid" numeric(18, 2) DEFAULT 0 NOT NULL,
	CONSTRAINT "gh_member_installments_check" CHECK ("kind" in ('plan', 'overrun_call') AND "amount" >= 0 AND "paid" >= 0 AND "paid" <= "amount")
);
--> statement-breakpoint
ALTER TABLE "gh_member_installments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_member_installments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_member_installments_roster_idx" ON "gh_member_installments" USING btree ("roster_id","month");--> statement-breakpoint
CREATE INDEX "gh_member_installments_project_idx" ON "gh_member_installments" USING btree ("project_id","month");--> statement-breakpoint
CREATE TABLE "gh_member_deposits" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"fund_book_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"roster_id" uuid NOT NULL REFERENCES "gh_roster"("id") ON DELETE restrict,
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"doc_no" text NOT NULL,
	"deposit_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"mode" text NOT NULL,
	"account_id" uuid NOT NULL,
	"cheque_no" text,
	"cheque_date" date,
	"bank_name" text,
	"reference_no" text,
	"remarks" text,
	"status" text DEFAULT 'received' NOT NULL,
	"voucher_id" uuid,
	"unallocated" numeric(18, 2) DEFAULT 0 NOT NULL,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "gh_member_deposits_check" CHECK ("amount" > 0 AND "unallocated" >= 0 AND "unallocated" <= "amount" AND "status" in ('received', 'cancelled') AND "mode" in ('cash', 'cheque', 'pay_order', 'bank_transfer', 'mobile_banking'))
);
--> statement-breakpoint
ALTER TABLE "gh_member_deposits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_member_deposits" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_member_deposits_doc_no_uq" ON "gh_member_deposits" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_member_deposits_project_idx" ON "gh_member_deposits" USING btree ("project_id","deposit_date");--> statement-breakpoint
CREATE INDEX "gh_member_deposits_roster_idx" ON "gh_member_deposits" USING btree ("roster_id");--> statement-breakpoint
CREATE TABLE "gh_deposit_allocations" (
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
	"deposit_id" uuid NOT NULL REFERENCES "gh_member_deposits"("id") ON DELETE cascade,
	"installment_id" uuid NOT NULL REFERENCES "gh_member_installments"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	CONSTRAINT "gh_deposit_allocations_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "gh_deposit_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_deposit_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_deposit_allocations_deposit_idx" ON "gh_deposit_allocations" USING btree ("deposit_id");--> statement-breakpoint
CREATE INDEX "gh_deposit_allocations_installment_idx" ON "gh_deposit_allocations" USING btree ("installment_id");--> statement-breakpoint
CREATE TABLE "gh_task_expenses" (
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
	"task_id" uuid NOT NULL REFERENCES "gh_tasks"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"fund_book_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"category" text NOT NULL,
	"expense_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"description" text NOT NULL,
	"bill_ref" text,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"account_id" uuid NOT NULL,
	"status" text DEFAULT 'posted' NOT NULL,
	"voucher_id" uuid,
	"source_entity" text,
	"source_id" uuid,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "gh_task_expenses_check" CHECK ("amount" > 0 AND "status" in ('posted', 'cancelled') AND "category" in ('piling', 'structure', 'finishing', 'lift', 'generator', 'amenities', 'design', 'other'))
);
--> statement-breakpoint
ALTER TABLE "gh_task_expenses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_task_expenses" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_task_expenses_task_idx" ON "gh_task_expenses" USING btree ("task_id");--> statement-breakpoint
CREATE INDEX "gh_task_expenses_project_idx" ON "gh_task_expenses" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_reconciliation_runs" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"fund_book_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"run_at" timestamp with time zone NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"checks" jsonb NOT NULL,
	CONSTRAINT "gh_reconciliation_runs_check" CHECK ("trigger" in ('job', 'user') AND "status" in ('balanced', 'difference'))
);
--> statement-breakpoint
ALTER TABLE "gh_reconciliation_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_reconciliation_runs" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_reconciliation_runs_project_idx" ON "gh_reconciliation_runs" USING btree ("project_id","run_at");
