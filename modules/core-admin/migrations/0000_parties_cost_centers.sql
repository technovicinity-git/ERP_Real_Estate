-- core_admin 0000 (P4-01): shared master data every module uses (06 §2) — the unified party
-- table (customers, suppliers, landowners, agents, contractors, employees…) and cost centres
-- (projects, departments, branches). Parties are tenant-wide (one person or firm, many
-- companies); cost centres belong to a company.
CREATE TABLE "parties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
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
	"party_type" text DEFAULT 'customer' NOT NULL,
	"phone" text,
	"email" text,
	"nid" text,
	"tin" text,
	"bin" text,
	"address" text,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "parties_type_check" CHECK ("party_type" in ('customer','supplier','employee','landowner','agent','contractor','member','other'))
);
--> statement-breakpoint
ALTER TABLE "parties" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "parties" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "parties_tenant_idx" ON "parties" USING btree ("tenant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "parties_code_uq" ON "parties" USING btree ("tenant_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "parties_name_idx" ON "parties" USING btree ("tenant_id","name");--> statement-breakpoint
CREATE INDEX "parties_phone_idx" ON "parties" USING btree ("tenant_id","phone");--> statement-breakpoint
CREATE TABLE "cost_centers" (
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
	"cc_type" text DEFAULT 'project' NOT NULL,
	"parent_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "cost_centers_type_check" CHECK ("cc_type" in ('project','department','branch','other'))
);
--> statement-breakpoint
ALTER TABLE "cost_centers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cost_centers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "cost_centers_company_idx" ON "cost_centers" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cost_centers_code_uq" ON "cost_centers" USING btree ("company_id","code") WHERE "deleted_at" is null;
