-- real_estate 0001 (P5-07, P5-08): payment plan templates with their lines, project milestones,
-- bookings (draft → pending approval → confirmed; applicants, nominees, applicant profiles),
-- the payment schedule of a booking (later of its sale) and the schedule's revision history
-- (insert-only). A draft booking holds its unit with a hold of kind `draft`.
ALTER TABLE "re_holds" ADD COLUMN "kind" text DEFAULT 'customer' NOT NULL;--> statement-breakpoint
ALTER TABLE "re_holds" ADD COLUMN "booking_id" uuid;--> statement-breakpoint
ALTER TABLE "re_holds" ADD CONSTRAINT "re_holds_kind_check" CHECK ("kind" in ('customer','draft'));--> statement-breakpoint

CREATE TABLE "re_payment_plans" (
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
	"project_id" uuid REFERENCES "re_projects"("id") ON DELETE restrict,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"rounding" text DEFAULT 'nearest_100' NOT NULL,
	"remainder_to" text DEFAULT 'last' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"description" text,
	CONSTRAINT "re_payment_plans_rounding_check" CHECK ("rounding" in ('none','nearest_1','nearest_10','nearest_100','nearest_1000')),
	CONSTRAINT "re_payment_plans_remainder_check" CHECK ("remainder_to" in ('first','last'))
);
--> statement-breakpoint
ALTER TABLE "re_payment_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_payment_plans" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_payment_plans_code_uq" ON "re_payment_plans" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_payment_plan_items" (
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
	"plan_id" uuid NOT NULL REFERENCES "re_payment_plans"("id") ON DELETE restrict,
	"seq" integer DEFAULT 0 NOT NULL,
	"item_type" text NOT NULL,
	"basis" text DEFAULT 'percent' NOT NULL,
	"value" numeric(18, 4) DEFAULT 0 NOT NULL,
	"count" integer,
	"frequency" text,
	"offset_days" integer DEFAULT 0 NOT NULL,
	"milestone_key" text,
	"charge_key" text,
	"label" text,
	CONSTRAINT "re_payment_plan_items_type_check" CHECK ("item_type" in ('booking_money','down_payment','installment','milestone','charge')),
	CONSTRAINT "re_payment_plan_items_basis_check" CHECK ("basis" in ('percent','fixed','actual')),
	CONSTRAINT "re_payment_plan_items_freq_check" CHECK ("frequency" is null or "frequency" in ('monthly','quarterly','half_yearly','yearly')),
	CONSTRAINT "re_payment_plan_items_value_check" CHECK ("value" >= 0 and ("count" is null or "count" between 1 and 360) and "offset_days" between 0 and 7300)
);
--> statement-breakpoint
ALTER TABLE "re_payment_plan_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_payment_plan_items" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_payment_plan_items_plan_idx" ON "re_payment_plan_items" USING btree ("plan_id");--> statement-breakpoint

CREATE TABLE "re_project_milestones" (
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
	"key" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"expected_on" date,
	"reached_on" date
);
--> statement-breakpoint
ALTER TABLE "re_project_milestones" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_project_milestones" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_project_milestones_uq" ON "re_project_milestones" USING btree ("project_id","key") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_bookings" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"booking_date" date NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"lead_id" uuid,
	"hold_id" uuid REFERENCES "re_holds"("id") ON DELETE restrict,
	"salesperson_id" uuid,
	"price_list_id" uuid,
	"price_snapshot" jsonb,
	"unit_price" numeric(18, 2) DEFAULT 0 NOT NULL,
	"discount_kind" text DEFAULT 'none' NOT NULL,
	"discount_value" numeric(18, 4),
	"discount_amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"discount_reason" text,
	"amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"booking_money" numeric(18, 2) DEFAULT 0 NOT NULL,
	"plan_id" uuid REFERENCES "re_payment_plans"("id") ON DELETE restrict,
	"schedule_custom" boolean DEFAULT false NOT NULL,
	"schedule_draft" jsonb,
	"documents_missing" boolean DEFAULT false NOT NULL,
	"step" smallint DEFAULT 1 NOT NULL,
	"ready" boolean DEFAULT false NOT NULL,
	"note" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	CONSTRAINT "re_bookings_status_check" CHECK ("status" in ('draft','pending_approval','confirmed','converted','cancelled')),
	CONSTRAINT "re_bookings_discount_check" CHECK ("discount_kind" in ('none','amount','percent') and "discount_amount" >= 0 and "amount" >= 0 and "booking_money" >= 0)
);
--> statement-breakpoint
ALTER TABLE "re_bookings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_bookings" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_bookings_doc_no_uq" ON "re_bookings" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "re_bookings_unit_live_uq" ON "re_bookings" USING btree ("unit_id") WHERE "status" in ('pending_approval','confirmed') and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_bookings_project_idx" ON "re_bookings" USING btree ("project_id","status");--> statement-breakpoint

CREATE TABLE "re_booking_applicants" (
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
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"role" text DEFAULT 'co_applicant' NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "re_booking_applicants_role_check" CHECK ("role" in ('primary','co_applicant'))
);
--> statement-breakpoint
ALTER TABLE "re_booking_applicants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_booking_applicants" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_booking_applicants_uq" ON "re_booking_applicants" USING btree ("booking_id","party_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_booking_nominees" (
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
	"name" text NOT NULL,
	"relation" text NOT NULL,
	"share_percent" numeric(5, 2) DEFAULT 100 NOT NULL,
	"phone" text,
	"nid" text,
	CONSTRAINT "re_booking_nominees_share_check" CHECK ("share_percent" > 0 and "share_percent" <= 100)
);
--> statement-breakpoint
ALTER TABLE "re_booking_nominees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_booking_nominees" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_booking_nominees_booking_idx" ON "re_booking_nominees" USING btree ("booking_id");--> statement-breakpoint

CREATE TABLE "re_applicant_profiles" (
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
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"father_name" text,
	"mother_name" text,
	"spouse_name" text,
	"date_of_birth" date,
	"profession" text,
	"passport_no" text,
	"present_address" text,
	"permanent_address" text,
	"nrb" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "re_applicant_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_applicant_profiles" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_applicant_profiles_party_uq" ON "re_applicant_profiles" USING btree ("party_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_schedules" (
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
	"sale_id" uuid,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"seq" integer NOT NULL,
	"due_type" text NOT NULL,
	"part_no" integer DEFAULT 1 NOT NULL,
	"part_count" integer DEFAULT 1 NOT NULL,
	"label" text,
	"due_date" date,
	"milestone_key" text,
	"charge_key" text,
	"amount" numeric(18, 2) NOT NULL,
	"paid_amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"waived_amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	CONSTRAINT "re_schedules_type_check" CHECK ("due_type" in ('booking_money','down_payment','installment','milestone','charge')),
	CONSTRAINT "re_schedules_status_check" CHECK ("status" in ('open','settled','cancelled')),
	CONSTRAINT "re_schedules_amount_check" CHECK ("amount" > 0 and "paid_amount" >= 0 and "waived_amount" >= 0 and "paid_amount" + "waived_amount" <= "amount"),
	CONSTRAINT "re_schedules_date_check" CHECK ("due_date" is not null or "due_type" = 'milestone')
);
--> statement-breakpoint
ALTER TABLE "re_schedules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_schedules" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_schedules_booking_idx" ON "re_schedules" USING btree ("booking_id","seq") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_schedules_due_idx" ON "re_schedules" USING btree ("due_date") WHERE "status" = 'open' and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_schedules_milestone_idx" ON "re_schedules" USING btree ("project_id","milestone_key") WHERE "due_date" is null and "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_schedule_revisions" (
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
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"reason" text,
	"total" numeric(18, 2) NOT NULL,
	"rows" jsonb NOT NULL,
	CONSTRAINT "re_schedule_revisions_kind_check" CHECK ("kind" in ('generated','rescheduled','milestone'))
);
--> statement-breakpoint
ALTER TABLE "re_schedule_revisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_schedule_revisions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_schedule_revisions_uq" ON "re_schedule_revisions" USING btree ("booking_id","revision");--> statement-breakpoint

-- The schedule's revisions are a record of what happened: insert-only.
CREATE FUNCTION re_schedule_revisions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 're_schedule_revisions is insert-only' USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER re_schedule_revisions_no_change BEFORE UPDATE OR DELETE ON re_schedule_revisions
  FOR EACH ROW EXECUTE FUNCTION re_schedule_revisions_immutable();
