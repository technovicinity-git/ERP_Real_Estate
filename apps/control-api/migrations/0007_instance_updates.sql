-- Runtime updates (P9-06, docs/10 §5): each update attempt an agent reports, and the `update_failed`
-- rule alert (one open per instance; a later successful update resolves it).
CREATE TABLE "instance_updates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"instance_id" uuid NOT NULL,
	"license_id" uuid,
	"from_version" text,
	"to_version" text NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"backup_id" text,
	"ip" "inet",
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
DROP INDEX "license_alerts_open_rule_key";--> statement-breakpoint
ALTER TABLE "instance_updates" ADD CONSTRAINT "instance_updates_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instance_updates" ADD CONSTRAINT "instance_updates_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "instance_updates_instance_idx" ON "instance_updates" USING btree ("instance_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "license_alerts_open_rule_key" ON "license_alerts" USING btree ("instance_id","kind") WHERE "license_alerts"."resolved_at" is null and "license_alerts"."kind" in ('heartbeat_missing','heartbeat_missing_long','version_drift','disk_low','backup_failed','over_user_limit','integrity_failed','update_failed');
