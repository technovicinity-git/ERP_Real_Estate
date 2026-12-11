-- group_housing 0000 (P5b-02, P5b-03; docs/08-MODULES/group-housing.md §1–§2, §4 roster):
-- group lands (purchase or deal), their land units (company units for sale, landowner units never
-- on sale) and land owners; members (one per person = party), Groups, group membership per land,
-- stay-or-exit decisions and the project roster a "stay" copies members into. Unit status
-- changes only through the module's service (reserve, sell, release — row locks, so a unit is
-- sold once); the database refuses a landowner unit that is reserved or sold.
CREATE TABLE "gh_lands" (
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
	"name" text NOT NULL,
	"name_bn" text,
	"division" text,
	"district" text,
	"upazila" text,
	"mouza" text,
	"address" text,
	"area_decimal" numeric(18, 4),
	"area_katha" numeric(18, 4),
	"acquisition_type" text DEFAULT 'purchase' NOT NULL,
	"parcel_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"total_units" integer DEFAULT 0 NOT NULL,
	"company_units" integer DEFAULT 0 NOT NULL,
	"owner_units" integer DEFAULT 0 NOT NULL,
	"units_reserved" integer DEFAULT 0 NOT NULL,
	"units_sold" integer DEFAULT 0 NOT NULL,
	"unit_price" numeric(18, 2),
	"status" text DEFAULT 'acquiring' NOT NULL,
	"project_id" uuid REFERENCES "re_projects"("id") ON DELETE restrict,
	"purchase_cost" numeric(18, 2),
	"registration_cost" numeric(18, 2),
	"other_costs" numeric(18, 2),
	"registration_date" date,
	"deed_no" text,
	"owner_share_units" integer,
	"company_share_units" integer,
	"share_ratio" text,
	"signing_money" numeric(18, 2),
	"monthly_rent" numeric(18, 2),
	"notes" text,
	CONSTRAINT "gh_lands_type_check" CHECK ("acquisition_type" in ('purchase', 'deal')),
	CONSTRAINT "gh_lands_status_check" CHECK ("status" in ('acquiring', 'selling', 'sold_out', 'in_project', 'closed')),
	CONSTRAINT "gh_lands_units_check" CHECK ("total_units" = "company_units" + "owner_units" AND "units_sold" + "units_reserved" <= "company_units")
);
--> statement-breakpoint
ALTER TABLE "gh_lands" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_lands" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_lands_doc_no_uq" ON "gh_lands" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_lands_project_idx" ON "gh_lands" USING btree ("project_id");--> statement-breakpoint
CREATE TABLE "gh_land_owners" (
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
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"entitlement_units" integer DEFAULT 0 NOT NULL,
	"entitlement_note" text,
	"project_id" uuid REFERENCES "re_projects"("id") ON DELETE restrict,
	CONSTRAINT "gh_land_owners_units_check" CHECK ("entitlement_units" >= 0)
);
--> statement-breakpoint
ALTER TABLE "gh_land_owners" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_land_owners" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_land_owners_land_idx" ON "gh_land_owners" USING btree ("land_id");--> statement-breakpoint
CREATE TABLE "gh_members" (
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
	"member_no" text NOT NULL,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"registered_on" date NOT NULL,
	"status" text DEFAULT 'registered' NOT NULL,
	"portal_user_id" uuid REFERENCES "users"("id") ON DELETE restrict,
	"notes" text,
	CONSTRAINT "gh_members_status_check" CHECK ("status" in ('registered', 'active', 'defaulter', 'replaced', 'exited'))
);
--> statement-breakpoint
ALTER TABLE "gh_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_members" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_members_no_uq" ON "gh_members" USING btree ("company_id","member_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "gh_members_party_uq" ON "gh_members" USING btree ("company_id","party_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE TABLE "gh_land_units" (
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
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"seq" integer NOT NULL,
	"code" text NOT NULL,
	"share_basis" text DEFAULT 'equal' NOT NULL,
	"size_decimal" numeric(18, 4),
	"owner_type" text DEFAULT 'company' NOT NULL,
	"owner_party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"status" text DEFAULT 'available' NOT NULL,
	"member_id" uuid REFERENCES "gh_members"("id") ON DELETE restrict,
	"sale_id" uuid,
	"reserved_until" timestamp with time zone,
	"reserved_by" uuid,
	CONSTRAINT "gh_land_units_basis_check" CHECK ("share_basis" in ('equal', 'size')),
	CONSTRAINT "gh_land_units_owner_check" CHECK ("owner_type" in ('company', 'landowner')),
	CONSTRAINT "gh_land_units_status_check" CHECK ("status" in ('available', 'reserved', 'sold')),
	-- Landowner units are never on sale.
	CONSTRAINT "gh_land_units_landowner_check" CHECK ("owner_type" = 'company' OR ("status" = 'available' AND "member_id" IS NULL)),
	CONSTRAINT "gh_land_units_sold_check" CHECK (("status" = 'sold') = ("member_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "gh_land_units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_land_units" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_land_units_code_uq" ON "gh_land_units" USING btree ("land_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_land_units_member_idx" ON "gh_land_units" USING btree ("member_id");--> statement-breakpoint
CREATE TABLE "gh_groups" (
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
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"status" text DEFAULT 'forming' NOT NULL,
	"project_id" uuid REFERENCES "re_projects"("id") ON DELETE restrict,
	"formed_on" date,
	"members_count" integer DEFAULT 0 NOT NULL,
	"units_count" integer DEFAULT 0 NOT NULL,
	"notes" text,
	CONSTRAINT "gh_groups_status_check" CHECK ("status" in ('forming', 'assigned', 'decision_pending', 'stayed', 'exited', 'in_project'))
);
--> statement-breakpoint
ALTER TABLE "gh_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_groups" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_groups_code_uq" ON "gh_groups" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_groups_land_idx" ON "gh_groups" USING btree ("land_id");--> statement-breakpoint
CREATE TABLE "gh_group_members" (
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
	"group_id" uuid NOT NULL REFERENCES "gh_groups"("id") ON DELETE restrict,
	"land_id" uuid NOT NULL REFERENCES "gh_lands"("id") ON DELETE restrict,
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"units_count" integer DEFAULT 0 NOT NULL,
	"joined_on" date NOT NULL,
	"left_on" date,
	"left_reason" text
);
--> statement-breakpoint
ALTER TABLE "gh_group_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_group_members" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- A member is in one Group per land at a time (history keeps the earlier ones).
CREATE UNIQUE INDEX "gh_group_members_active_uq" ON "gh_group_members" USING btree ("land_id","member_id") WHERE "left_on" is null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "gh_group_members_group_idx" ON "gh_group_members" USING btree ("group_id");--> statement-breakpoint
CREATE TABLE "gh_group_decisions" (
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
	"group_id" uuid NOT NULL REFERENCES "gh_groups"("id") ON DELETE restrict,
	"trigger" text NOT NULL,
	"land_status" text,
	"project_id" uuid REFERENCES "re_projects"("id") ON DELETE restrict,
	"decision" text NOT NULL,
	"decided_on" date NOT NULL,
	"resolution_file_id" uuid,
	"votes_for" integer,
	"votes_against" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"members_copied" integer,
	"notes" text,
	CONSTRAINT "gh_group_decisions_decision_check" CHECK ("decision" in ('stay', 'exit')),
	CONSTRAINT "gh_group_decisions_status_check" CHECK ("status" in ('draft', 'recorded', 'approved'))
);
--> statement-breakpoint
ALTER TABLE "gh_group_decisions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_group_decisions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "gh_group_decisions_group_idx" ON "gh_group_decisions" USING btree ("group_id");--> statement-breakpoint
CREATE TABLE "gh_roster" (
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
	"member_id" uuid NOT NULL REFERENCES "gh_members"("id") ON DELETE restrict,
	"source_group_id" uuid REFERENCES "gh_groups"("id") ON DELETE restrict,
	"units_count" integer DEFAULT 0 NOT NULL,
	"entitlement" text,
	"joined_on" date NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	CONSTRAINT "gh_roster_status_check" CHECK ("status" in ('active', 'defaulter', 'replaced', 'exited'))
);
--> statement-breakpoint
ALTER TABLE "gh_roster" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "gh_roster" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "gh_roster_member_uq" ON "gh_roster" USING btree ("project_id","member_id") WHERE "deleted_at" is null;
