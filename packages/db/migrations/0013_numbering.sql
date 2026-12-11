CREATE SEQUENCE "public"."number_draft_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "number_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"doc_type" text NOT NULL,
	"format" text NOT NULL,
	"reset_policy" text NOT NULL,
	"branch_id" uuid,
	"start_value" bigint DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "number_series_key_check" CHECK ("number_series"."key" ~ '^[a-z][a-z0-9_.-]{0,63}$'),
	CONSTRAINT "number_series_reset_policy_check" CHECK ("number_series"."reset_policy" in ('never', 'yearly', 'fiscal_yearly', 'monthly')),
	CONSTRAINT "number_series_start_value_check" CHECK ("number_series"."start_value" >= 1)
);
--> statement-breakpoint
ALTER TABLE "number_series" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "number_series_counters" (
	"tenant_id" uuid NOT NULL,
	"series_id" uuid NOT NULL,
	"period_key" text NOT NULL,
	"last_value" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "number_series_counters_pk" PRIMARY KEY("series_id","period_key"),
	CONSTRAINT "number_series_counters_last_value_check" CHECK ("number_series_counters"."last_value" >= 1)
);
--> statement-breakpoint
ALTER TABLE "number_series_counters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "fiscal_year_label" text DEFAULT 'long' NOT NULL;--> statement-breakpoint
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_branch_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_series_counters" ADD CONSTRAINT "number_series_counters_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "number_series_counters" ADD CONSTRAINT "number_series_counters_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."number_series"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "number_series_tenant_id_idx" ON "number_series" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "number_series_company_key_uq" ON "number_series" USING btree ("company_id","key") WHERE "number_series"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "number_series_one_active_uq" ON "number_series" USING btree ("company_id","doc_type",coalesce("branch_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "number_series"."active" and "number_series"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "number_series_counters_tenant_id_idx" ON "number_series_counters" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_fiscal_year_label_check" CHECK ("companies"."fiscal_year_label" in ('long', 'full', 'compact', 'fy_end', 'start'));--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "number_series" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "number_series_counters" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);