CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"page_path" text NOT NULL,
	"locale" text NOT NULL,
	"runtime_version" text NOT NULL,
	"screenshot" "bytea",
	"screenshot_mime" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"sent_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	CONSTRAINT "feedback_kind_check" CHECK ("feedback"."kind" in ('problem', 'idea', 'question')),
	CONSTRAINT "feedback_status_check" CHECK ("feedback"."status" in ('pending', 'sent')),
	CONSTRAINT "feedback_message_check" CHECK (char_length("feedback"."message") between 3 and 4000),
	CONSTRAINT "feedback_screenshot_check" CHECK (("feedback"."screenshot" is null and "feedback"."screenshot_mime" is null) or ("feedback"."screenshot_mime" in ('image/png', 'image/jpeg') and octet_length("feedback"."screenshot") <= 716800))
);
--> statement-breakpoint
ALTER TABLE "feedback" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_tenant_id_idx" ON "feedback" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "feedback_pending_idx" ON "feedback" USING btree ("created_at") WHERE "feedback"."status" = 'pending' and "feedback"."deleted_at" is null;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "feedback" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);