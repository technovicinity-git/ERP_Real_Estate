-- real_estate 0004 (P5-13, P5-14): agents on bookings and sales, commission rules with their
-- payout stages, the commission of a booking with one line per stage (accrued when earned, paid by
-- a payment voucher), construction progress per building and work package, milestone triggers
-- (a work package reaching a percent reaches the milestone and dates its dues), and the project's
-- construction budget by cost head (actuals come from the ledger by the project's cost centre).
ALTER TABLE "re_bookings" ADD COLUMN "agent_id" uuid REFERENCES "parties"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "re_sales" ADD COLUMN "agent_id" uuid REFERENCES "parties"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "re_project_milestones" ADD COLUMN "work_package" text;--> statement-breakpoint
ALTER TABLE "re_project_milestones" ADD COLUMN "trigger_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "re_project_milestones" ADD COLUMN "building_id" uuid REFERENCES "re_buildings"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "re_project_milestones" ADD CONSTRAINT "re_project_milestones_trigger_check" CHECK (("work_package" is null and "trigger_percent" is null) or ("work_package" in ('piling','foundation','structure','roof_casting','brickwork','plaster','electrical','plumbing','lift','finishing','external') and "trigger_percent" > 0 and "trigger_percent" <= 100));--> statement-breakpoint

CREATE TABLE "re_commission_rules" (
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
	"name" text NOT NULL,
	"project_id" uuid REFERENCES "re_projects"("id") ON DELETE restrict,
	"agent_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"basis" text DEFAULT 'percent' NOT NULL,
	"value" numeric(18, 4) NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "re_commission_rules_basis_check" CHECK ("basis" in ('percent','per_sft','fixed')),
	CONSTRAINT "re_commission_rules_value_check" CHECK ("value" > 0)
);
--> statement-breakpoint
ALTER TABLE "re_commission_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_commission_rules" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

CREATE TABLE "re_commission_rule_stages" (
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
	"rule_id" uuid NOT NULL REFERENCES "re_commission_rules"("id") ON DELETE restrict,
	"seq" integer DEFAULT 1 NOT NULL,
	"trigger" text NOT NULL,
	"threshold_percent" numeric(5, 2),
	"share_percent" numeric(5, 2) NOT NULL,
	CONSTRAINT "re_commission_rule_stages_trigger_check" CHECK ("trigger" in ('booking_confirmed','sale_made','collection_percent')),
	CONSTRAINT "re_commission_rule_stages_share_check" CHECK ("share_percent" > 0 and "share_percent" <= 100),
	CONSTRAINT "re_commission_rule_stages_threshold_check" CHECK (("trigger" = 'collection_percent') = ("threshold_percent" is not null) and ("threshold_percent" is null or ("threshold_percent" > 0 and "threshold_percent" <= 100)))
);
--> statement-breakpoint
ALTER TABLE "re_commission_rule_stages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_commission_rule_stages" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

CREATE TABLE "re_commissions" (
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
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"sale_id" uuid REFERENCES "re_sales"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"agent_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"rule_id" uuid REFERENCES "re_commission_rules"("id") ON DELETE restrict,
	"basis" text NOT NULL,
	"value" numeric(18, 4) NOT NULL,
	"base_amount" numeric(18, 4) NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"earned" numeric(18, 2) DEFAULT 0 NOT NULL,
	"paid" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"cancelled_on" date,
	CONSTRAINT "re_commissions_status_check" CHECK ("status" in ('active','cancelled')),
	CONSTRAINT "re_commissions_amount_check" CHECK ("total" >= 0 and "earned" >= 0 and "paid" >= 0 and "paid" <= "earned" and "earned" <= "total")
);
--> statement-breakpoint
ALTER TABLE "re_commissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_commissions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_commissions_booking_uq" ON "re_commissions" USING btree ("booking_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_commission_lines" (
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
	"commission_id" uuid NOT NULL REFERENCES "re_commissions"("id") ON DELETE restrict,
	"seq" integer NOT NULL,
	"trigger" text NOT NULL,
	"threshold_percent" numeric(5, 2),
	"share_percent" numeric(5, 2) NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"earned_on" date,
	"accrual_voucher_id" uuid,
	"paid_on" date,
	"account_id" uuid,
	"cheque_no" text,
	"payout_voucher_id" uuid,
	CONSTRAINT "re_commission_lines_status_check" CHECK ("status" in ('pending','earned','paid','cancelled')),
	CONSTRAINT "re_commission_lines_amount_check" CHECK ("amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "re_commission_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_commission_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_commission_lines_commission_idx" ON "re_commission_lines" USING btree ("commission_id","seq");--> statement-breakpoint

CREATE TABLE "re_construction_progress" (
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
	"building_id" uuid REFERENCES "re_buildings"("id") ON DELETE restrict,
	"work_package" text NOT NULL,
	"percent" numeric(5, 2) NOT NULL,
	"progress_date" date NOT NULL,
	"note" text,
	CONSTRAINT "re_construction_progress_package_check" CHECK ("work_package" in ('piling','foundation','structure','roof_casting','brickwork','plaster','electrical','plumbing','lift','finishing','external')),
	CONSTRAINT "re_construction_progress_percent_check" CHECK ("percent" >= 0 and "percent" <= 100)
);
--> statement-breakpoint
ALTER TABLE "re_construction_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_construction_progress" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_construction_progress_project_idx" ON "re_construction_progress" USING btree ("project_id","work_package","progress_date");--> statement-breakpoint

CREATE TABLE "re_construction_budget_lines" (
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
	"cost_head" text NOT NULL,
	"account_id" uuid NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"note" text,
	CONSTRAINT "re_construction_budget_lines_head_check" CHECK ("cost_head" in ('land','design_approval','civil','electrical','plumbing','lift','generator','finishing','marketing','admin','other')),
	CONSTRAINT "re_construction_budget_lines_amount_check" CHECK ("amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "re_construction_budget_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_construction_budget_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_construction_budget_lines_uq" ON "re_construction_budget_lines" USING btree ("project_id","cost_head") WHERE "deleted_at" is null;
