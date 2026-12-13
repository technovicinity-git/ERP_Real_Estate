-- real_estate 0002 (P5-09, P5-10): sales made from confirmed bookings (applicants and nominees
-- copied, so later transfers change the sale, not the booking), money receipts (collections) with
-- their allocations to schedule dues, and the idempotency key that makes a retried save return
-- the same receipt. Allocations are never deleted: a bounced or cancelled receipt marks them
-- reversed.
CREATE TABLE "re_sales" (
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
	"doc_no" text NOT NULL,
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"sale_date" date NOT NULL,
	"agreement_no" text,
	"agreement_date" date,
	"total_price" numeric(18, 2) NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"registration_status" text DEFAULT 'not_started' NOT NULL,
	"handover_status" text DEFAULT 'not_started' NOT NULL,
	"salesperson_id" uuid,
	"note" text,
	CONSTRAINT "re_sales_status_check" CHECK ("status" in ('active','completed','cancelled','transferred')),
	CONSTRAINT "re_sales_registration_check" CHECK ("registration_status" in ('not_started','in_progress','done')),
	CONSTRAINT "re_sales_handover_check" CHECK ("handover_status" in ('not_started','in_progress','done')),
	CONSTRAINT "re_sales_total_check" CHECK ("total_price" > 0)
);
--> statement-breakpoint
ALTER TABLE "re_sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_sales" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_sales_doc_no_uq" ON "re_sales" USING btree ("company_id","doc_no");--> statement-breakpoint
CREATE UNIQUE INDEX "re_sales_booking_uq" ON "re_sales" USING btree ("booking_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_sales_unit_idx" ON "re_sales" USING btree ("unit_id");--> statement-breakpoint

CREATE TABLE "re_sale_applicants" (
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
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"role" text DEFAULT 'primary' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "re_sale_applicants_role_check" CHECK ("role" in ('primary','co_applicant'))
);
--> statement-breakpoint
ALTER TABLE "re_sale_applicants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_sale_applicants" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_sale_applicants_uq" ON "re_sale_applicants" USING btree ("sale_id","party_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_sale_nominees" (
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
	"name" text NOT NULL,
	"relation" text NOT NULL,
	"share_percent" numeric(5, 2) NOT NULL,
	"phone" text,
	"nid" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "re_sale_nominees_share_check" CHECK ("share_percent" > 0 and "share_percent" <= 100)
);
--> statement-breakpoint
ALTER TABLE "re_sale_nominees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_sale_nominees" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_sale_nominees_sale_idx" ON "re_sale_nominees" USING btree ("sale_id");--> statement-breakpoint

CREATE TABLE "re_collections" (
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
	"doc_no" text NOT NULL,
	"receipt_date" date NOT NULL,
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"sale_id" uuid REFERENCES "re_sales"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"payer_party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"allocated_amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"advance_amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"mode" text NOT NULL,
	"deposit_account_id" uuid,
	"bank_name" text,
	"branch" text,
	"cheque_no" text,
	"cheque_date" date,
	"reference_no" text,
	"provider" text,
	"sender_no" text,
	"cheque_id" uuid,
	"voucher_id" uuid,
	"status" text DEFAULT 'received' NOT NULL,
	"manual" boolean DEFAULT false NOT NULL,
	"remarks" text,
	"locale" text DEFAULT 'en' NOT NULL,
	"idempotency_key" text,
	"request_hash" text,
	"cleared_on" date,
	"bounced_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "re_collections_mode_check" CHECK ("mode" in ('cash','cheque','pay_order','bank_transfer','mobile_banking','online')),
	CONSTRAINT "re_collections_status_check" CHECK ("status" in ('received','cleared','bounced','cancelled')),
	CONSTRAINT "re_collections_amount_check" CHECK ("amount" > 0 and "allocated_amount" >= 0 and "advance_amount" >= 0 and "allocated_amount" + "advance_amount" <= "amount"),
	CONSTRAINT "re_collections_cheque_check" CHECK ("mode" not in ('cheque','pay_order') or ("cheque_no" is not null and "cheque_date" is not null)),
	CONSTRAINT "re_collections_locale_check" CHECK ("locale" in ('en','bn'))
);
--> statement-breakpoint
ALTER TABLE "re_collections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_collections" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_collections_doc_no_uq" ON "re_collections" USING btree ("company_id","doc_no");--> statement-breakpoint
CREATE UNIQUE INDEX "re_collections_idempotency_uq" ON "re_collections" USING btree ("company_id","idempotency_key") WHERE "idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "re_collections_booking_idx" ON "re_collections" USING btree ("booking_id","receipt_date");--> statement-breakpoint
CREATE INDEX "re_collections_cheque_idx" ON "re_collections" USING btree ("cheque_id") WHERE "cheque_id" is not null;--> statement-breakpoint
CREATE INDEX "re_collections_advance_idx" ON "re_collections" USING btree ("booking_id") WHERE "advance_amount" > 0 and "status" in ('received','cleared');--> statement-breakpoint

CREATE TABLE "re_collection_allocations" (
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
	"collection_id" uuid NOT NULL REFERENCES "re_collections"("id") ON DELETE restrict,
	"schedule_id" uuid NOT NULL REFERENCES "re_schedules"("id") ON DELETE restrict,
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"due_type" text NOT NULL,
	"part_no" integer DEFAULT 1 NOT NULL,
	"part_count" integer DEFAULT 1 NOT NULL,
	"due_date" date,
	"source" text DEFAULT 'receipt' NOT NULL,
	"applied_on" date NOT NULL,
	"reversed_at" timestamp with time zone,
	"reversal_reason" text,
	CONSTRAINT "re_collection_allocations_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "re_collection_allocations_source_check" CHECK ("source" in ('receipt','advance'))
);
--> statement-breakpoint
ALTER TABLE "re_collection_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_collection_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_collection_allocations_collection_idx" ON "re_collection_allocations" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "re_collection_allocations_schedule_idx" ON "re_collection_allocations" USING btree ("schedule_id") WHERE "reversed_at" is null;--> statement-breakpoint

-- Allocations are a record of money: only `reversed_at`/`reversal_reason` (and the schedule row
-- they point at, moved by a reschedule) may change; never deleted. `due_type`, `part_no`,
-- `part_count` and `due_date` are what the receipt says it paid (printed on the money receipt).
CREATE FUNCTION re_collection_allocations_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 're_collection_allocations rows are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.amount <> OLD.amount OR NEW.collection_id <> OLD.collection_id OR NEW.booking_id <> OLD.booking_id
     OR NEW.applied_on <> OLD.applied_on OR NEW.source <> OLD.source
     OR (OLD.reversed_at IS NOT NULL AND NEW.reversed_at IS DISTINCT FROM OLD.reversed_at) THEN
    RAISE EXCEPTION 're_collection_allocations: only a reversal may change a row' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER re_collection_allocations_guard BEFORE UPDATE OR DELETE ON re_collection_allocations
  FOR EACH ROW EXECUTE FUNCTION re_collection_allocations_guard();
