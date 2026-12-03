CREATE TABLE "delegations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"from_user_id" uuid NOT NULL,
	"to_user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"role_ids" uuid[],
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"reason" text NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "delegations_kind_check" CHECK ("delegations"."kind" in ('approvals', 'roles')),
	CONSTRAINT "delegations_dates_check" CHECK ("delegations"."ends_on" >= "delegations"."starts_on"),
	CONSTRAINT "delegations_not_self_check" CHECK ("delegations"."from_user_id" <> "delegations"."to_user_id")
);
--> statement-breakpoint
ALTER TABLE "delegations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "role_field_access" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"role_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"field" text NOT NULL,
	"access" text NOT NULL,
	CONSTRAINT "role_field_access_role_entity_field_uq" UNIQUE("role_id","entity","field"),
	CONSTRAINT "role_field_access_access_check" CHECK ("role_field_access"."access" in ('hidden', 'mask', 'read', 'edit'))
);
--> statement-breakpoint
ALTER TABLE "role_field_access" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"role_id" uuid NOT NULL,
	"permission_key" text NOT NULL,
	"scope" text DEFAULT 'company' NOT NULL,
	"conditions" jsonb,
	"amount_limit" numeric(18, 2),
	"time_window" jsonb,
	CONSTRAINT "role_permissions_role_key_uq" UNIQUE("role_id","permission_key"),
	CONSTRAINT "role_permissions_scope_check" CHECK ("role_permissions"."scope" in ('self', 'own', 'team', 'branch', 'project', 'company', 'all')),
	CONSTRAINT "role_permissions_amount_limit_check" CHECK ("role_permissions"."amount_limit" is null or "role_permissions"."amount_limit" >= 0)
);
--> statement-breakpoint
ALTER TABLE "role_permissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_data_assignments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref_id" uuid NOT NULL,
	CONSTRAINT "user_data_assignments_user_kind_ref_uq" UNIQUE("user_id","kind","ref_id"),
	CONSTRAINT "user_data_assignments_kind_check" CHECK ("user_data_assignments"."kind" in ('project', 'warehouse', 'department'))
);
--> statement-breakpoint
ALTER TABLE "user_data_assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "user_permission_overrides" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"user_id" uuid NOT NULL,
	"permission_key" text NOT NULL,
	"effect" text NOT NULL,
	"scope" text,
	"amount_limit" numeric(18, 2),
	"reason" text NOT NULL,
	"expires_at" timestamp with time zone,
	CONSTRAINT "user_permission_overrides_user_key_uq" UNIQUE("user_id","permission_key"),
	CONSTRAINT "user_permission_overrides_effect_check" CHECK ("user_permission_overrides"."effect" in ('allow', 'deny')),
	CONSTRAINT "user_permission_overrides_scope_check" CHECK ("user_permission_overrides"."scope" is null or "user_permission_overrides"."scope" in ('self', 'own', 'team', 'branch', 'project', 'company', 'all')),
	CONSTRAINT "user_permission_overrides_reason_check" CHECK (length(trim("user_permission_overrides"."reason")) > 0)
);
--> statement-breakpoint
ALTER TABLE "user_permission_overrides" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_from_user_id_fk" FOREIGN KEY ("from_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delegations" ADD CONSTRAINT "delegations_to_user_id_fk" FOREIGN KEY ("to_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_field_access" ADD CONSTRAINT "role_field_access_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_field_access" ADD CONSTRAINT "role_field_access_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_data_assignments" ADD CONSTRAINT "user_data_assignments_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_data_assignments" ADD CONSTRAINT "user_data_assignments_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delegations_tenant_id_idx" ON "delegations" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "delegations_to_user_idx" ON "delegations" USING btree ("to_user_id");--> statement-breakpoint
CREATE INDEX "role_field_access_tenant_id_idx" ON "role_field_access" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "role_permissions_tenant_id_idx" ON "role_permissions" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "user_data_assignments_tenant_id_idx" ON "user_data_assignments" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "user_data_assignments_ref_idx" ON "user_data_assignments" USING btree ("kind","ref_id");--> statement-breakpoint
CREATE INDEX "user_permission_overrides_tenant_id_idx" ON "user_permission_overrides" USING btree ("tenant_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "delegations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "role_field_access" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "role_permissions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_data_assignments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_permission_overrides" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);