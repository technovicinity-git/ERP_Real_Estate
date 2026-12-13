-- crm 0000 (P5-05): lead sources and lost reasons, leads (one live lead per phone number per
-- company: partial unique index on the normalized phone), activities, site visits and the API
-- keys of web lead capture (only a SHA-256 hash of each key is stored). Projects, units and
-- bookings are referenced softly (no foreign keys into real_estate).
CREATE TABLE "crm_sources" (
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
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_sources" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crm_sources" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_sources_code_uq" ON "crm_sources" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "crm_lost_reasons" (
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
	"name_bn" text,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_lost_reasons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crm_lost_reasons" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint

CREATE TABLE "crm_leads" (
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
	"phone" text NOT NULL,
	"phone_normalized" text NOT NULL,
	"email" text,
	"source_id" uuid REFERENCES "crm_sources"("id") ON DELETE restrict,
	"project_id" uuid,
	"unit_type" text,
	"budget_min" numeric(18, 2),
	"budget_max" numeric(18, 2),
	"preferences" text,
	"assigned_to" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"status" text DEFAULT 'new' NOT NULL,
	"lost_reason_id" uuid REFERENCES "crm_lost_reasons"("id") ON DELETE restrict,
	"lost_note" text,
	"next_follow_up" date,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"converted_at" timestamp with time zone,
	"booking_id" uuid,
	"won_at" timestamp with time zone,
	"capture_key_id" uuid,
	"notes" text,
	CONSTRAINT "crm_leads_status_check" CHECK ("status" in ('new','contacted','site_visit_scheduled','visited','negotiating','won','lost')),
	CONSTRAINT "crm_leads_budget_check" CHECK ("budget_min" is null or "budget_max" is null or "budget_max" >= "budget_min")
);
--> statement-breakpoint
ALTER TABLE "crm_leads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crm_leads" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_leads_phone_uq" ON "crm_leads" USING btree ("company_id","phone_normalized") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "crm_leads_status_idx" ON "crm_leads" USING btree ("company_id","status") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "crm_leads_follow_up_idx" ON "crm_leads" USING btree ("next_follow_up") WHERE "deleted_at" is null and "status" not in ('won','lost');--> statement-breakpoint

CREATE TABLE "crm_activities" (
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
	"lead_id" uuid NOT NULL REFERENCES "crm_leads"("id") ON DELETE restrict,
	"activity_type" text DEFAULT 'call' NOT NULL,
	"happened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"summary" text NOT NULL,
	"outcome" text,
	"next_follow_up" date,
	CONSTRAINT "crm_activities_type_check" CHECK ("activity_type" in ('call','sms','email','meeting','whatsapp','note','web'))
);
--> statement-breakpoint
ALTER TABLE "crm_activities" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crm_activities" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "crm_activities_lead_idx" ON "crm_activities" USING btree ("lead_id","happened_at");--> statement-breakpoint

CREATE TABLE "crm_site_visits" (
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
	"lead_id" uuid NOT NULL REFERENCES "crm_leads"("id") ON DELETE restrict,
	"project_id" uuid,
	"scheduled_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"feedback" text,
	CONSTRAINT "crm_site_visits_status_check" CHECK ("status" in ('scheduled','done','no_show','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "crm_site_visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crm_site_visits" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "crm_site_visits_lead_idx" ON "crm_site_visits" USING btree ("lead_id");--> statement-breakpoint

CREATE TABLE "crm_capture_keys" (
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
	"label" text NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"source_id" uuid REFERENCES "crm_sources"("id") ON DELETE restrict,
	"active" boolean DEFAULT true NOT NULL,
	"last_used_at" timestamp with time zone,
	"use_count" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "crm_capture_keys" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "crm_capture_keys" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "crm_capture_keys_hash_uq" ON "crm_capture_keys" USING btree ("key_hash");--> statement-breakpoint

-- The phone number leads are compared by (same rule as `normalizePhone` in @nexus/contracts):
-- Bangladesh mobiles in any spelling → 01XXXXXXXXX, other numbers → their digits.
CREATE FUNCTION crm_lead_phone() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d text := regexp_replace(coalesce(NEW.phone, ''), '[^0-9]', '', 'g');
  m text := substring(d from '^(?:00)?(?:880)?0?(1[3-9][0-9]{8})$');
BEGIN
  NEW.phone_normalized := CASE WHEN m IS NOT NULL THEN '0' || m ELSE d END;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER crm_lead_phone BEFORE INSERT OR UPDATE OF phone ON crm_leads
  FOR EACH ROW EXECUTE FUNCTION crm_lead_phone();
