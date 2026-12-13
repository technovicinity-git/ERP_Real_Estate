-- real_estate 0003 (P5-11, P5-12): late fees (what each due has been charged so far, the cap), the
-- penalty income voucher of an allocation, waivers with approval, the sale's revenue recognition,
-- cancellations with their refund instalments, transfers of a sale to new applicants,
-- registration (deed) and handover (checklist) — each at most one live per sale.
ALTER TABLE "re_schedules" ADD COLUMN "late_fee_through" date;--> statement-breakpoint
ALTER TABLE "re_schedules" ADD COLUMN "late_fee_total" numeric(18, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "re_collection_allocations" ADD COLUMN "voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "re_sales" ADD COLUMN "revenue_voucher_id" uuid;--> statement-breakpoint
ALTER TABLE "re_sales" ADD COLUMN "revenue_on" date;--> statement-breakpoint
ALTER TABLE "re_sales" ADD COLUMN "completed_on" date;--> statement-breakpoint
ALTER TABLE "re_sales" ADD COLUMN "cancelled_on" date;--> statement-breakpoint
CREATE INDEX "re_schedules_late_fee_idx" ON "re_schedules" USING btree ("booking_id") WHERE "status" = 'open' and "deleted_at" is null and "due_date" is not null;--> statement-breakpoint

CREATE TABLE "re_waivers" (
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
	"schedule_id" uuid NOT NULL REFERENCES "re_schedules"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"applied_on" date,
	CONSTRAINT "re_waivers_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "re_waivers_status_check" CHECK ("status" in ('requested','pending_approval','approved','withdrawn'))
);
--> statement-breakpoint
ALTER TABLE "re_waivers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_waivers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_waivers_booking_idx" ON "re_waivers" USING btree ("booking_id");--> statement-breakpoint

CREATE TABLE "re_cancellations" (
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
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"request_date" date NOT NULL,
	"reason" text NOT NULL,
	"paid_total" numeric(18, 2) NOT NULL,
	"forfeiture_basis" text DEFAULT 'percent' NOT NULL,
	"forfeiture_value" numeric(18, 4) DEFAULT 0 NOT NULL,
	"forfeiture_amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"admin_fee" numeric(18, 2) DEFAULT 0 NOT NULL,
	"other_deduction" numeric(18, 2) DEFAULT 0 NOT NULL,
	"other_deduction_note" text,
	"refundable" numeric(18, 2) NOT NULL,
	"unit_after" text DEFAULT 'available' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"executed_on" date,
	"voucher_id" uuid,
	"refunded" numeric(18, 2) DEFAULT 0 NOT NULL,
	CONSTRAINT "re_cancellations_status_check" CHECK ("status" in ('draft','pending_approval','approved','withdrawn')),
	CONSTRAINT "re_cancellations_basis_check" CHECK ("forfeiture_basis" in ('percent','fixed','none')),
	CONSTRAINT "re_cancellations_unit_after_check" CHECK ("unit_after" in ('available','blocked')),
	CONSTRAINT "re_cancellations_amount_check" CHECK ("paid_total" >= 0 and "forfeiture_amount" >= 0 and "admin_fee" >= 0 and "other_deduction" >= 0 and "refundable" >= 0 and "refunded" >= 0 and "refunded" <= "refundable" and "forfeiture_amount" + "admin_fee" + "other_deduction" + "refundable" = "paid_total")
);
--> statement-breakpoint
ALTER TABLE "re_cancellations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_cancellations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_cancellations_live_uq" ON "re_cancellations" USING btree ("booking_id") WHERE "status" in ('draft','pending_approval','approved') and "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_refunds" (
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
	"cancellation_id" uuid NOT NULL REFERENCES "re_cancellations"("id") ON DELETE restrict,
	"seq" integer NOT NULL,
	"due_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"paid_on" date,
	"account_id" uuid,
	"cheque_no" text,
	"voucher_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	CONSTRAINT "re_refunds_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "re_refunds_status_check" CHECK ("status" in ('open','paid'))
);
--> statement-breakpoint
ALTER TABLE "re_refunds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_refunds" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_refunds_uq" ON "re_refunds" USING btree ("cancellation_id","seq") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_transfers" (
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
	"sale_id" uuid NOT NULL REFERENCES "re_sales"("id") ON DELETE restrict,
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"transfer_date" date NOT NULL,
	"from_applicants" jsonb NOT NULL,
	"to_applicants" jsonb NOT NULL,
	"from_party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"to_party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"fee" numeric(18, 2) DEFAULT 0 NOT NULL,
	"agreement_no" text,
	"reason" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"executed_on" date,
	"fee_schedule_id" uuid,
	"voucher_id" uuid,
	CONSTRAINT "re_transfers_fee_check" CHECK ("fee" >= 0),
	CONSTRAINT "re_transfers_status_check" CHECK ("status" in ('draft','pending_approval','approved','withdrawn'))
);
--> statement-breakpoint
ALTER TABLE "re_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_transfers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_transfers_live_uq" ON "re_transfers" USING btree ("sale_id") WHERE "status" in ('draft','pending_approval') and "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_registrations" (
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
	"sale_id" uuid NOT NULL REFERENCES "re_sales"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"deed_type" text DEFAULT 'saf_kabala' NOT NULL,
	"deed_no" text,
	"deed_date" date,
	"sub_registry_office" text,
	"registration_cost" numeric(18, 2) DEFAULT 0 NOT NULL,
	"cost_paid_by" text DEFAULT 'customer' NOT NULL,
	"stamp_duty" numeric(18, 2) DEFAULT 0 NOT NULL,
	"gain_tax" numeric(18, 2) DEFAULT 0 NOT NULL,
	"mutation_no" text,
	"mutation_status" text DEFAULT 'none' NOT NULL,
	"note" text,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"completed_on" date,
	CONSTRAINT "re_registrations_paid_by_check" CHECK ("cost_paid_by" in ('customer','company')),
	CONSTRAINT "re_registrations_mutation_check" CHECK ("mutation_status" in ('none','applied','done')),
	CONSTRAINT "re_registrations_status_check" CHECK ("status" in ('in_progress','done')),
	CONSTRAINT "re_registrations_money_check" CHECK ("registration_cost" >= 0 and "stamp_duty" >= 0 and "gain_tax" >= 0)
);
--> statement-breakpoint
ALTER TABLE "re_registrations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_registrations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_registrations_sale_uq" ON "re_registrations" USING btree ("sale_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_handovers" (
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
	"sale_id" uuid NOT NULL REFERENCES "re_sales"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"handover_date" date,
	"checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"outstanding" numeric(18, 2) DEFAULT 0 NOT NULL,
	"exception_reason" text,
	"note" text,
	"ready" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"completed_on" date,
	CONSTRAINT "re_handovers_status_check" CHECK ("status" in ('in_progress','pending_approval','done'))
);
--> statement-breakpoint
ALTER TABLE "re_handovers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_handovers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_handovers_sale_uq" ON "re_handovers" USING btree ("sale_id") WHERE "deleted_at" is null;
