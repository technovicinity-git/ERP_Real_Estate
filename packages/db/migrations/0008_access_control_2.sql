CREATE TABLE "rbac_change_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"kind" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"role_id" uuid,
	"user_id" uuid,
	"company_id" uuid,
	"payload" jsonb NOT NULL,
	"changes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"high_risk_keys" text[] NOT NULL,
	"base_version" integer,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_by" uuid,
	"decided_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "rbac_change_log_kind_check" CHECK ("rbac_change_log"."kind" in ('role_permissions', 'role_import', 'role_assignment', 'override', 'delegation', 'setting')),
	CONSTRAINT "rbac_change_log_status_check" CHECK ("rbac_change_log"."status" in ('pending', 'applied', 'rejected', 'cancelled', 'stale')),
	CONSTRAINT "rbac_change_log_decision_check" CHECK (("rbac_change_log"."status" = 'pending') = ("rbac_change_log"."decided_at" is null) and "rbac_change_log"."approved_by" is distinct from "rbac_change_log"."requested_by")
);
--> statement-breakpoint
ALTER TABLE "rbac_change_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "view_as_user_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "view_as_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "view_as_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "rbac_change_log" ADD CONSTRAINT "rbac_change_log_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rbac_change_log" ADD CONSTRAINT "rbac_change_log_role_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rbac_change_log" ADD CONSTRAINT "rbac_change_log_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rbac_change_log" ADD CONSTRAINT "rbac_change_log_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rbac_change_log" ADD CONSTRAINT "rbac_change_log_requested_by_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rbac_change_log" ADD CONSTRAINT "rbac_change_log_approved_by_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rbac_change_log_tenant_id_idx" ON "rbac_change_log" USING btree ("tenant_id");--> statement-breakpoint
CREATE INDEX "rbac_change_log_status_idx" ON "rbac_change_log" USING btree ("status","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rbac_change_log_one_pending_per_role_uq" ON "rbac_change_log" USING btree ("role_id") WHERE "rbac_change_log"."status" = 'pending' and "rbac_change_log"."role_id" is not null;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_view_as_user_id_fk" FOREIGN KEY ("view_as_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_view_as_check" CHECK (("sessions"."view_as_user_id" is null) = ("sessions"."view_as_expires_at" is null) and "sessions"."view_as_user_id" is distinct from "sessions"."user_id");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "rbac_change_log" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);