-- group_housing 0003 (P5b-10, P5b-11; docs/08-MODULES/group-housing.md §9, §10, §14):
-- defaults — the project's default rule and replacement settings on its requirements, overdue
-- figures on the roster; replacements with their settlement, refund schedule and transfer
-- checklist; takeover installments moved to the incoming member; lottery draws (commit-reveal)
-- and allocations recorded both ways with handover; project closure.
ALTER TABLE "gh_project_requirements" ADD COLUMN "default_after_months" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD COLUMN "default_after_amount" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD COLUMN "forfeiture_pct" numeric(5, 2) DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD COLUMN "forfeiture_fixed" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD COLUMN "admin_fee" numeric(18, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD COLUMN "min_witnesses" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ADD CONSTRAINT "gh_project_requirements_rules_check" CHECK ("default_after_months" >= 1 AND "forfeiture_pct" >= 0 AND "forfeiture_pct" <= 100 AND coalesce("forfeiture_fixed", 0) >= 0 AND "admin_fee" >= 0 AND "min_witnesses" >= 1);--> statement-breakpoint
ALTER TABLE "gh_roster" ADD COLUMN "overdue_amount" numeric(18, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_roster" ADD COLUMN "overdue_months" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_roster" ADD COLUMN "defaulter_since" date;--> statement-breakpoint
ALTER TABLE "gh_member_installments" DROP CONSTRAINT "gh_member_installments_check";--> statement-breakpoint
ALTER TABLE "gh_member_installments" ADD CONSTRAINT "gh_member_installments_check" CHECK ("kind" in ('plan', 'overrun_call', 'takeover') AND "amount" >= 0 AND "paid" >= 0 AND "paid" <= "amount");--> statement-breakpoint
ALTER TABLE "gh_member_installments" ADD COLUMN "moved_from_id" uuid REFERENCES "gh_member_installments"("id") ON DELETE restrict;--> statement-breakpoint
CREATE TABLE "gh_replacements" (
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
	"doc_no" text NOT NULL,
	"outgoing_roster_id" uuid NOT NULL REFERENCES "gh_roster"("id") ON DELETE restrict,
	"incoming_member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"incoming_roster_id" uuid REFERENCES "gh_roster"("id") ON DELETE restrict,
	"units" integer NOT NULL,
	"effective_on" date NOT NULL,
	"pay_mode" text DEFAULT 'joint_account' NOT NULL,
	"refund_count" integer DEFAULT 1 NOT NULL,
	"refund_start" date,
	"status" text DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"comment" text,
	"voucher_id" uuid,
	CONSTRAINT "gh_replacements_check" CHECK ("units" > 0 AND "refund_count" > 0 AND "pay_mode" in ('joint_account', 'direct') AND "status" in ('draft', 'submitted', 'approved', 'rejected', 'settled', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "gh_replacements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_replacements" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_replacements_doc_no_uq" ON "gh_replacements" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
-- One replacement in progress per outgoing roster member.
CREATE UNIQUE INDEX "gh_replacements_open_uq" ON "gh_replacements" USING btree ("outgoing_roster_id") WHERE "deleted_at" is null AND "status" in ('draft', 'submitted');--> statement-breakpoint
CREATE INDEX "gh_replacements_project_idx" ON "gh_replacements" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_settlements" (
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
	"kind" text DEFAULT 'replacement' NOT NULL,
	"replacement_id" uuid REFERENCES "gh_replacements"("id") ON DELETE restrict,
	"roster_id" uuid NOT NULL REFERENCES "gh_roster"("id") ON DELETE restrict,
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"incoming_member_id" uuid REFERENCES "gh_members"("id") ON DELETE restrict,
	"units" integer NOT NULL,
	"settled_on" date,
	"paid_in" numeric(18, 2) NOT NULL,
	"forfeiture" numeric(18, 2) NOT NULL,
	"admin_fee" numeric(18, 2) NOT NULL,
	"refund_owed" numeric(18, 2) NOT NULL,
	"direct_payment" numeric(18, 2) DEFAULT 0 NOT NULL,
	"dues_transferred" numeric(18, 2) NOT NULL,
	"incoming_pays" numeric(18, 2) NOT NULL,
	"refund_paid" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"voucher_id" uuid,
	CONSTRAINT "gh_settlements_check" CHECK ("kind" in ('replacement', 'exit', 'closure') AND "status" in ('open', 'settled') AND "paid_in" >= 0 AND "forfeiture" >= 0 AND "admin_fee" >= 0 AND "refund_owed" >= 0 AND "refund_paid" >= 0 AND "refund_paid" <= "refund_owed")
);
--> statement-breakpoint
ALTER TABLE "gh_settlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_settlements" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_settlements_project_idx" ON "gh_settlements" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_settlement_refunds" (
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
	"settlement_id" uuid NOT NULL REFERENCES "gh_settlements"("id") ON DELETE cascade,
	"seq" integer NOT NULL,
	"due_on" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"paid_on" date,
	"account_id" uuid,
	"voucher_id" uuid,
	CONSTRAINT "gh_settlement_refunds_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "gh_settlement_refunds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_settlement_refunds" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_settlement_refunds_settlement_idx" ON "gh_settlement_refunds" USING btree ("settlement_id");--> statement-breakpoint
CREATE TABLE "gh_transfer_checklist_items" (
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
	"replacement_id" uuid NOT NULL REFERENCES "gh_replacements"("id") ON DELETE cascade,
	"item" text NOT NULL,
	"done_on" date,
	"done_by" uuid,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "gh_transfer_checklist_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_transfer_checklist_items" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_transfer_checklist_items_uq" ON "gh_transfer_checklist_items" USING btree ("replacement_id","item") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "gh_lottery_draws" (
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
	"doc_no" text NOT NULL,
	"status" text DEFAULT 'prepared' NOT NULL,
	"algorithm" text NOT NULL,
	"pools" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"seed_hash" text,
	-- The committed seed: never returned before the reveal (only its hash is published).
	"seed_secret" text,
	"seed" text,
	"witnesses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"committed_at" timestamp with time zone,
	"drawn_at" timestamp with time zone,
	"revealed_at" timestamp with time zone,
	"verified" boolean,
	"superseded_reason" text,
	CONSTRAINT "gh_lottery_draws_check" CHECK ("status" in ('prepared', 'committed', 'drawn', 'revealed', 'superseded'))
);
--> statement-breakpoint
ALTER TABLE "gh_lottery_draws" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_lottery_draws" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_lottery_draws_doc_no_uq" ON "gh_lottery_draws" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
-- One live draw per project (earlier ones are superseded).
CREATE UNIQUE INDEX "gh_lottery_draws_live_uq" ON "gh_lottery_draws" USING btree ("project_id") WHERE "deleted_at" is null AND "status" <> 'superseded';--> statement-breakpoint
CREATE TABLE "gh_allocations" (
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
	"draw_id" uuid REFERENCES "gh_lottery_draws"("id") ON DELETE restrict,
	"roster_id" uuid NOT NULL REFERENCES "gh_roster"("id") ON DELETE restrict,
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"unit_code" text NOT NULL,
	"floor" text,
	"apt_type" text NOT NULL,
	"size_sft" numeric(18, 4),
	"pool" text NOT NULL,
	"ticket" integer NOT NULL,
	"status" text DEFAULT 'allotted' NOT NULL,
	"handed_over_on" date,
	"handover_checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"handover_exception" text,
	CONSTRAINT "gh_allocations_check" CHECK ("status" in ('allotted', 'handed_over', 'cancelled') AND ("status" <> 'handed_over' OR "handed_over_on" is not null))
);
--> statement-breakpoint
ALTER TABLE "gh_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- An apartment is held by one member at a time (recorded both ways).
CREATE UNIQUE INDEX "gh_allocations_unit_uq" ON "gh_allocations" USING btree ("unit_id") WHERE "deleted_at" is null AND "status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "gh_allocations_roster_idx" ON "gh_allocations" USING btree ("roster_id");--> statement-breakpoint
CREATE INDEX "gh_allocations_project_idx" ON "gh_allocations" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_project_closures" (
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
	"signed_off_by" uuid,
	"signed_off_on" date,
	"sign_off_note" text,
	"checks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"closed_on" date
);
--> statement-breakpoint
ALTER TABLE "gh_project_closures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_project_closures" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_project_closures_project_uq" ON "gh_project_closures" USING btree ("project_id") WHERE "deleted_at" is null;
