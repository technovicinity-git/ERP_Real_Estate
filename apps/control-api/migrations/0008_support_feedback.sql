CREATE TABLE "support_feedback" (
	"id" uuid PRIMARY KEY NOT NULL,
	"instance_id" uuid NOT NULL,
	"remote_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"page" text NOT NULL,
	"locale" text NOT NULL,
	"runtime_version" text NOT NULL,
	"user_name" text NOT NULL,
	"username" text,
	"screenshot" "bytea",
	"screenshot_mime" text,
	"sent_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"status_by" uuid,
	"status_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "support_feedback" ADD CONSTRAINT "support_feedback_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "support_feedback_remote_key" ON "support_feedback" USING btree ("instance_id","remote_id");--> statement-breakpoint
CREATE INDEX "support_feedback_status_idx" ON "support_feedback" USING btree ("status","received_at");