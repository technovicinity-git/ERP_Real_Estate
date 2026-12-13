CREATE TABLE "sod_rules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"name" jsonb NOT NULL,
	"permission_a" text NOT NULL,
	"permission_b" text NOT NULL,
	"mode" text DEFAULT 'block' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "sod_rules_pair_uq" UNIQUE("tenant_id","permission_a","permission_b"),
	CONSTRAINT "sod_rules_mode_check" CHECK ("sod_rules"."mode" in ('warn', 'block')),
	CONSTRAINT "sod_rules_pair_order_check" CHECK ("sod_rules"."permission_a" < "sod_rules"."permission_b")
);
--> statement-breakpoint
ALTER TABLE "sod_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sod_rules" ADD CONSTRAINT "sod_rules_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sod_rules_tenant_id_idx" ON "sod_rules" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sod_rules" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);