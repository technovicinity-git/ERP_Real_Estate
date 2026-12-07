-- group_housing 0001 (P5b-04, P5b-05, P5b-06; docs/08-MODULES/group-housing.md §3–§5):
-- land unit sales to members with their units and payments (company books; receipts numbered
-- from their own series), the land's cost centre and the land cost already matched to sales;
-- group projects' lands, Groups and requirements (apartment types); the roster's display name;
-- committees and their seats (a seat is held by an active roster member of the same project).
ALTER TABLE "gh_lands" ADD COLUMN "cost_center_id" uuid;--> statement-breakpoint
ALTER TABLE "gh_lands" ADD COLUMN "cost_allocated" numeric(18, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gh_roster" ADD COLUMN "display_name" text;--> statement-breakpoint
UPDATE "gh_roster" r SET "display_name" = m."member_no" || ' · ' || p."name" FROM "gh_members" m JOIN "parties" p ON p."id" = m."party_id" WHERE m."id" = r."member_id";--> statement-breakpoint
CREATE TABLE "gh_unit_sales" (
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
	"sale_date" date NOT NULL,
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"group_id" uuid REFERENCES "gh_groups"("id") ON DELETE restrict,
	"units_count" integer NOT NULL,
	"unit_price" numeric(18, 2) NOT NULL,
	"price" numeric(18, 2) NOT NULL,
	"land_cost" numeric(18, 2) DEFAULT 0 NOT NULL,
	"collected" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'confirmed' NOT NULL,
	"voucher_id" uuid,
	"cancelled_on" date,
	"cancel_reason" text,
	"notes" text,
	CONSTRAINT "gh_unit_sales_status_check" CHECK ("status" in ('draft', 'confirmed', 'cancelled')),
	CONSTRAINT "gh_unit_sales_amounts_check" CHECK ("units_count" > 0 AND "unit_price" >= 0 AND "price" >= 0 AND "land_cost" >= 0 AND "collected" >= 0 AND "collected" <= "price")
);
--> statement-breakpoint
ALTER TABLE "gh_unit_sales" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_unit_sales" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_unit_sales_doc_no_uq" ON "gh_unit_sales" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_unit_sales_land_idx" ON "gh_unit_sales" USING btree ("land_id");--> statement-breakpoint
CREATE INDEX "gh_unit_sales_member_idx" ON "gh_unit_sales" USING btree ("member_id");--> statement-breakpoint
CREATE TABLE "gh_unit_sale_units" (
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
	"sale_id" uuid NOT NULL REFERENCES "gh_unit_sales"("id") ON DELETE cascade,
	"land_unit_id" uuid NOT NULL REFERENCES "gh_land_units"("id") ON DELETE restrict,
	"code" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gh_unit_sale_units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_unit_sale_units" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_unit_sale_units_sale_idx" ON "gh_unit_sale_units" USING btree ("sale_id");--> statement-breakpoint
CREATE TABLE "gh_unit_sale_payments" (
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
	"sale_id" uuid NOT NULL REFERENCES "gh_unit_sales"("id") ON DELETE restrict,
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"payment_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"mode" text NOT NULL,
	"account_id" uuid NOT NULL,
	"cheque_no" text,
	"cheque_date" date,
	"bank_name" text,
	"reference_no" text,
	"remarks" text,
	"voucher_id" uuid,
	"status" text DEFAULT 'received' NOT NULL,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "gh_unit_sale_payments_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "gh_unit_sale_payments_mode_check" CHECK ("mode" in ('cash', 'cheque', 'pay_order', 'bank_transfer', 'mobile_banking')),
	CONSTRAINT "gh_unit_sale_payments_status_check" CHECK ("status" in ('received', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "gh_unit_sale_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_unit_sale_payments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_unit_sale_payments_doc_no_uq" ON "gh_unit_sale_payments" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_unit_sale_payments_sale_idx" ON "gh_unit_sale_payments" USING btree ("sale_id");--> statement-breakpoint
CREATE TABLE "gh_project_lands" (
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
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"added_on" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gh_project_lands" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_project_lands" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_project_lands_land_uq" ON "gh_project_lands" USING btree ("land_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_project_lands_project_idx" ON "gh_project_lands" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_project_groups" (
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
	"group_id" uuid NOT NULL REFERENCES "gh_groups"("id") ON DELETE restrict,
	"added_on" date NOT NULL,
	"members_added" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gh_project_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_project_groups" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_project_groups_group_uq" ON "gh_project_groups" USING btree ("group_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_project_groups_project_idx" ON "gh_project_groups" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_project_requirements" (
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
	"amenities" text,
	"parking_count" integer,
	"budget_expectation" numeric(18, 2),
	"notes" text,
	CONSTRAINT "gh_project_requirements_check" CHECK (coalesce("parking_count", 0) >= 0 AND coalesce("budget_expectation", 0) >= 0)
);
--> statement-breakpoint
ALTER TABLE "gh_project_requirements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_project_requirements" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_project_requirements_project_uq" ON "gh_project_requirements" USING btree ("project_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "gh_apartment_types" (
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
	"requirement_id" uuid NOT NULL REFERENCES "gh_project_requirements"("id") ON DELETE cascade,
	"type" text NOT NULL,
	"size_sft" numeric(18, 4) NOT NULL,
	"apartments" integer NOT NULL,
	CONSTRAINT "gh_apartment_types_check" CHECK ("size_sft" > 0 AND "apartments" > 0)
);
--> statement-breakpoint
ALTER TABLE "gh_apartment_types" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_apartment_types" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_apartment_types_requirement_idx" ON "gh_apartment_types" USING btree ("requirement_id");--> statement-breakpoint
CREATE TABLE "gh_committees" (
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
	"purpose" text,
	"formed_on" date NOT NULL,
	"term_until" date,
	"status" text DEFAULT 'proposed' NOT NULL,
	"registered_on" date,
	"document_file_id" uuid,
	"notes" text,
	CONSTRAINT "gh_committees_status_check" CHECK ("status" in ('proposed', 'registered', 'dissolved')),
	CONSTRAINT "gh_committees_term_check" CHECK ("term_until" is null OR "term_until" >= "formed_on")
);
--> statement-breakpoint
ALTER TABLE "gh_committees" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_committees" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_committees_project_idx" ON "gh_committees" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_committee_seats" (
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
	"committee_id" uuid NOT NULL REFERENCES "gh_committees"("id") ON DELETE cascade,
	"roster_id" uuid NOT NULL REFERENCES "gh_roster"("id") ON DELETE restrict,
	"seat" text NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date,
	CONSTRAINT "gh_committee_seats_seat_check" CHECK ("seat" in ('chairman', 'vice_chairman', 'secretary', 'treasurer', 'member')),
	CONSTRAINT "gh_committee_seats_dates_check" CHECK ("to_date" is null OR "to_date" >= "from_date")
);
--> statement-breakpoint
ALTER TABLE "gh_committee_seats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_committee_seats" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_committee_seats_committee_idx" ON "gh_committee_seats" USING btree ("committee_id");--> statement-breakpoint
-- A committee seat is held only by an active roster member of the committee's own project:
-- only an actual buyer sits on a committee (group-housing §5), whatever writes the row.
CREATE FUNCTION "gh_committee_seat_on_roster"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NEW."deleted_at" IS NULL AND NOT EXISTS (
		SELECT 1 FROM "gh_roster" r JOIN "gh_committees" c ON c."id" = NEW."committee_id"
		WHERE r."id" = NEW."roster_id" AND r."project_id" = c."project_id"
			AND (r."status" = 'active' OR NEW."to_date" IS NOT NULL) AND r."deleted_at" IS NULL
	) THEN
		RAISE EXCEPTION 'A committee seat needs an active roster member of the same project'
			USING ERRCODE = 'check_violation', CONSTRAINT = 'gh_committee_seats_roster_check';
	END IF;
	RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "gh_committee_seats_roster" BEFORE INSERT OR UPDATE ON "gh_committee_seats" FOR EACH ROW EXECUTE FUNCTION "gh_committee_seat_on_roster"();
