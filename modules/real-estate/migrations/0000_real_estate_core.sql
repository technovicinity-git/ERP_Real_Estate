-- real_estate 0000 (P5-01, P5-02, P5-03, P5-06): projects, buildings, floors and units with the
-- unit status machine (status changes only through the unit status service: a trigger refuses
-- any other change), the status history, land parcels, landowner agreements with their parties
-- and allocated units, effective-dated price lists with rate rows and premium rules, and unit
-- holds (one active hold per unit: partial unique index).
CREATE TABLE "re_projects" (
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
	"delivery_model" text DEFAULT 'developer' NOT NULL,
	"project_type" text DEFAULT 'apartment' NOT NULL,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"division" text,
	"district" text,
	"upazila" text,
	"mouza" text,
	"address" text,
	"land_area_katha" numeric(18, 4),
	"land_area_decimal" numeric(18, 4),
	"approval_no" text,
	"approval_date" date,
	"storeys" smallint,
	"basements" smallint DEFAULT 0 NOT NULL,
	"total_units" integer DEFAULT 0 NOT NULL,
	"launch_date" date,
	"expected_handover_date" date,
	"status" text DEFAULT 'planning' NOT NULL,
	"project_manager_id" uuid,
	"description" text,
	CONSTRAINT "re_projects_delivery_check" CHECK ("delivery_model" in ('developer','group')),
	CONSTRAINT "re_projects_type_check" CHECK ("project_type" in ('apartment','plot','commercial','mixed')),
	CONSTRAINT "re_projects_status_check" CHECK ("status" in ('planning','launched','under_construction','completed','handed_over','closed'))
);
--> statement-breakpoint
ALTER TABLE "re_projects" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_projects" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_projects_code_uq" ON "re_projects" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_buildings" (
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
	"code" text NOT NULL,
	"name" text NOT NULL,
	"floors_count" smallint DEFAULT 0 NOT NULL,
	"basements" smallint DEFAULT 0 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "re_buildings_floors_check" CHECK ("floors_count" between 0 and 200 and "basements" between 0 and 10)
);
--> statement-breakpoint
ALTER TABLE "re_buildings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_buildings" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_buildings_code_uq" ON "re_buildings" USING btree ("project_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_floors" (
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
	"building_id" uuid NOT NULL REFERENCES "re_buildings"("id") ON DELETE restrict,
	"level" smallint NOT NULL,
	"label" text NOT NULL,
	"title" text NOT NULL,
	CONSTRAINT "re_floors_level_check" CHECK ("level" between -10 and 200)
);
--> statement-breakpoint
ALTER TABLE "re_floors" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_floors" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_floors_level_uq" ON "re_floors" USING btree ("building_id","level") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_units" (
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
	"floor_id" uuid REFERENCES "re_floors"("id") ON DELETE restrict,
	"code" text NOT NULL,
	"position" text,
	"unit_type" text DEFAULT 'flat' NOT NULL,
	"size_sft" numeric(18, 4),
	"size_katha" numeric(18, 4),
	"bedrooms" smallint,
	"bathrooms" smallint,
	"balconies" smallint,
	"facing" text,
	"view_note" text,
	"corner" boolean DEFAULT false NOT NULL,
	"road_width_ft" numeric(18, 4),
	"ownership" text DEFAULT 'developer' NOT NULL,
	"base_rate_per_sft" numeric(18, 2) DEFAULT 0 NOT NULL,
	"base_price" numeric(18, 2) DEFAULT 0 NOT NULL,
	"parking_included" boolean DEFAULT false NOT NULL,
	"parking_price" numeric(18, 2) DEFAULT 0 NOT NULL,
	"utility_charge" numeric(18, 2) DEFAULT 0 NOT NULL,
	"other_charges" numeric(18, 2) DEFAULT 0 NOT NULL,
	"total_price" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"status_changed_at" timestamp with time zone,
	"block_reason" text,
	"landowner_agreement_id" uuid,
	"description" text,
	CONSTRAINT "re_units_type_check" CHECK ("unit_type" in ('flat','duplex','penthouse','plot','shop','office','parking','storage')),
	CONSTRAINT "re_units_ownership_check" CHECK ("ownership" in ('developer','landowner')),
	CONSTRAINT "re_units_status_check" CHECK ("status" in ('available','held','booked','sold','registered','handed_over','blocked','not_for_sale')),
	CONSTRAINT "re_units_amounts_check" CHECK ("base_rate_per_sft" >= 0 and "base_price" >= 0 and "parking_price" >= 0 and "utility_charge" >= 0 and "other_charges" >= 0 and "total_price" >= 0),
	CONSTRAINT "re_units_sizes_check" CHECK (("size_sft" is null or "size_sft" > 0) and ("size_katha" is null or "size_katha" > 0))
);
--> statement-breakpoint
ALTER TABLE "re_units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_units" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_units_code_uq" ON "re_units" USING btree ("project_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_units_grid_idx" ON "re_units" USING btree ("project_id","building_id","floor_id");--> statement-breakpoint
CREATE INDEX "re_units_status_idx" ON "re_units" USING btree ("company_id","status");--> statement-breakpoint

CREATE TABLE "re_unit_status_history" (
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
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"from_status" text,
	"to_status" text NOT NULL,
	"reason" text,
	"source_entity" text,
	"source_id" uuid,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "re_unit_status_history" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_unit_status_history" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_unit_status_history_unit_idx" ON "re_unit_status_history" USING btree ("unit_id","changed_at");--> statement-breakpoint

CREATE TABLE "re_land_parcels" (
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
	"mouza" text NOT NULL,
	"jl_no" text,
	"khatian_cs" text,
	"khatian_sa" text,
	"khatian_rs" text,
	"khatian_bs" text,
	"dag_no" text NOT NULL,
	"area_decimal" numeric(18, 4) NOT NULL,
	"deed_no" text,
	"deed_date" date,
	"seller_party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"purchase_price" numeric(18, 2) DEFAULT 0 NOT NULL,
	"registration_cost" numeric(18, 2) DEFAULT 0 NOT NULL,
	"mutation_status" text DEFAULT 'pending' NOT NULL,
	"mutation_no" text,
	"status" text DEFAULT 'negotiating' NOT NULL,
	"notes" text,
	CONSTRAINT "re_land_parcels_area_check" CHECK ("area_decimal" > 0 and "purchase_price" >= 0 and "registration_cost" >= 0),
	CONSTRAINT "re_land_parcels_mutation_check" CHECK ("mutation_status" in ('pending','applied','done')),
	CONSTRAINT "re_land_parcels_status_check" CHECK ("status" in ('negotiating','purchased','mutated','disputed'))
);
--> statement-breakpoint
ALTER TABLE "re_land_parcels" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_land_parcels" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_land_parcels_project_idx" ON "re_land_parcels" USING btree ("project_id");--> statement-breakpoint

CREATE TABLE "re_landowner_agreements" (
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
	"agreement_no" text NOT NULL,
	"agreement_date" date NOT NULL,
	"ratio_developer" numeric(5, 2) NOT NULL,
	"ratio_landowner" numeric(5, 2) NOT NULL,
	"signing_money" numeric(18, 2) DEFAULT 0 NOT NULL,
	"monthly_rent" numeric(18, 2) DEFAULT 0 NOT NULL,
	"rent_until" date,
	"poa_no" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"notes" text,
	CONSTRAINT "re_landowner_agreements_ratio_check" CHECK ("ratio_developer" >= 0 and "ratio_landowner" >= 0 and "ratio_developer" + "ratio_landowner" = 100),
	CONSTRAINT "re_landowner_agreements_money_check" CHECK ("signing_money" >= 0 and "monthly_rent" >= 0),
	CONSTRAINT "re_landowner_agreements_status_check" CHECK ("status" in ('draft','signed','terminated'))
);
--> statement-breakpoint
ALTER TABLE "re_landowner_agreements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_landowner_agreements" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_landowner_agreements_no_uq" ON "re_landowner_agreements" USING btree ("company_id","agreement_no") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_landowner_parties" (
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
	"agreement_id" uuid NOT NULL REFERENCES "re_landowner_agreements"("id") ON DELETE restrict,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"share_percent" numeric(5, 2) DEFAULT 0 NOT NULL,
	CONSTRAINT "re_landowner_parties_share_check" CHECK ("share_percent" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "re_landowner_parties" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_landowner_parties" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_landowner_parties_agreement_idx" ON "re_landowner_parties" USING btree ("agreement_id");--> statement-breakpoint

CREATE TABLE "re_landowner_allocations" (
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
	"agreement_id" uuid NOT NULL REFERENCES "re_landowner_agreements"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "re_landowner_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_landowner_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_landowner_allocations_unit_uq" ON "re_landowner_allocations" USING btree ("unit_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_landowner_allocations_agreement_idx" ON "re_landowner_allocations" USING btree ("agreement_id");--> statement-breakpoint

CREATE TABLE "re_price_lists" (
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
	"effective_from" date NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"notes" text
);
--> statement-breakpoint
ALTER TABLE "re_price_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_price_lists" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_price_lists_project_idx" ON "re_price_lists" USING btree ("project_id","effective_from");--> statement-breakpoint

CREATE TABLE "re_price_list_rates" (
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
	"price_list_id" uuid NOT NULL REFERENCES "re_price_lists"("id") ON DELETE restrict,
	"building_id" uuid REFERENCES "re_buildings"("id") ON DELETE restrict,
	"floor_from" smallint,
	"floor_to" smallint,
	"unit_type" text,
	"facing" text,
	"rate_per_sft" numeric(18, 2) NOT NULL,
	CONSTRAINT "re_price_list_rates_rate_check" CHECK ("rate_per_sft" > 0 and ("floor_from" is null or "floor_to" is null or "floor_to" >= "floor_from"))
);
--> statement-breakpoint
ALTER TABLE "re_price_list_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_price_list_rates" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_price_list_rates_list_idx" ON "re_price_list_rates" USING btree ("price_list_id");--> statement-breakpoint

CREATE TABLE "re_price_rules" (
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
	"price_list_id" uuid NOT NULL REFERENCES "re_price_lists"("id") ON DELETE restrict,
	"rule_type" text NOT NULL,
	"label" text NOT NULL,
	"floor_from" smallint,
	"floor_to" smallint,
	"facing" text,
	"unit_type" text,
	"view_note" text,
	"basis" text DEFAULT 'per_sft' NOT NULL,
	"value" numeric(18, 4) NOT NULL,
	CONSTRAINT "re_price_rules_type_check" CHECK ("rule_type" in ('floor','corner','facing','view','unit_type')),
	CONSTRAINT "re_price_rules_basis_check" CHECK ("basis" in ('per_sft','percent','fixed')),
	CONSTRAINT "re_price_rules_value_check" CHECK ("value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "re_price_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_price_rules" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_price_rules_list_idx" ON "re_price_rules" USING btree ("price_list_id");--> statement-breakpoint

CREATE TABLE "re_holds" (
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
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"lead_id" uuid,
	"customer_name" text NOT NULL,
	"phone" text,
	"held_by" uuid,
	"held_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"hold_money" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	"release_reason" text,
	"note" text,
	CONSTRAINT "re_holds_status_check" CHECK ("status" in ('active','released','expired','converted')),
	CONSTRAINT "re_holds_expiry_check" CHECK ("expires_at" > "held_at" and "hold_money" >= 0)
);
--> statement-breakpoint
ALTER TABLE "re_holds" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_holds" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_holds_active_uq" ON "re_holds" USING btree ("unit_id") WHERE "status" = 'active' and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_holds_expiry_idx" ON "re_holds" USING btree ("expires_at") WHERE "status" = 'active';--> statement-breakpoint

-- ---------------------------------------------------------------- unit status guard
-- The status of a unit changes only through the unit status service, which sets the
-- transaction-local flag `re.unit_status` = 'service' for its own UPDATE. A new unit starts
-- available (or not for sale / blocked when created that way by the service).
CREATE FUNCTION re_unit_status_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('available', 'not_for_sale', 'blocked')
       AND coalesce(current_setting('re.unit_status', true), '') <> 'service' THEN
      RAISE EXCEPTION 'A new unit starts available' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status
     AND coalesce(current_setting('re.unit_status', true), '') <> 'service' THEN
    RAISE EXCEPTION 'Unit status changes only through the unit status service (hold, booking, block)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER re_unit_status_guard BEFORE INSERT OR UPDATE ON re_units
  FOR EACH ROW EXECUTE FUNCTION re_unit_status_guard();
--> statement-breakpoint
-- The status history is a record of what happened: insert-only.
CREATE FUNCTION re_unit_status_history_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 're_unit_status_history is insert-only' USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER re_unit_status_history_no_change BEFORE UPDATE OR DELETE ON re_unit_status_history
  FOR EACH ROW EXECUTE FUNCTION re_unit_status_history_immutable();
