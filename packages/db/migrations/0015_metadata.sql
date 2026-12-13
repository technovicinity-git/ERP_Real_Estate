CREATE TABLE "meta_ddl_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"package_version" integer,
	"target" text NOT NULL,
	"action" text NOT NULL,
	"statement" text NOT NULL,
	"executed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration_ms" integer
);
--> statement-breakpoint
CREATE TABLE "meta_packages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"hash" text NOT NULL,
	"overlay" jsonb NOT NULL,
	"requires_runtime" text NOT NULL,
	"status" text NOT NULL,
	"report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"notes" text,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"installed_by" text,
	CONSTRAINT "meta_packages_status_check" CHECK ("meta_packages"."status" in ('active', 'superseded', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "meta_packages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "record_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"company_id" uuid,
	"entity" text NOT NULL,
	"record_id" uuid NOT NULL,
	"body" text NOT NULL,
	CONSTRAINT "record_comments_body_check" CHECK (length("record_comments"."body") between 1 and 5000)
);
--> statement-breakpoint
ALTER TABLE "record_comments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_views" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"name" text NOT NULL,
	"definition" jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_views" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "meta_packages" ADD CONSTRAINT "meta_packages_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_comments" ADD CONSTRAINT "record_comments_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_views" ADD CONSTRAINT "user_views_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_views" ADD CONSTRAINT "user_views_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meta_ddl_log_target_idx" ON "meta_ddl_log" USING btree ("target","executed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_packages_version_uq" ON "meta_packages" USING btree ("tenant_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "meta_packages_one_active_uq" ON "meta_packages" USING btree ("tenant_id") WHERE "meta_packages"."status" = 'active';--> statement-breakpoint
CREATE INDEX "record_comments_record_idx" ON "record_comments" USING btree ("entity","record_id","created_at");--> statement-breakpoint
CREATE INDEX "user_views_user_entity_idx" ON "user_views" USING btree ("user_id","entity");--> statement-breakpoint
CREATE UNIQUE INDEX "user_views_name_uq" ON "user_views" USING btree ("user_id","entity","name");--> statement-breakpoint
CREATE UNIQUE INDEX "user_views_one_default_uq" ON "user_views" USING btree ("user_id","entity") WHERE "user_views"."is_default";--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "meta_packages" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "record_comments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_views" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- Typed views of custom field (cf) values for expression indexes (03 §5, P2-05). IMMUTABLE so
-- they can be indexed; values are validated against the field type before they are stored,
-- and ISO dates parse the same under every DateStyle.
CREATE OR REPLACE FUNCTION nexus_cf_numeric(v text) RETURNS numeric LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT v::numeric $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION nexus_cf_date(v text) RETURNS date LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT v::date $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION nexus_cf_timestamptz(v text) RETURNS timestamptz LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT v::timestamptz $$;
