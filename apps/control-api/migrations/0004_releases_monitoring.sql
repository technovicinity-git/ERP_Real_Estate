CREATE TABLE "monitoring_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"opened" integer NOT NULL,
	"resolved" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "releases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"release_version" text NOT NULL,
	"channel" text DEFAULT 'stable' NOT NULL,
	"changelog" text NOT NULL,
	"image_digests" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"min_db_version" text,
	"manifests" jsonb NOT NULL,
	"manifest_hash" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"token" text,
	"kid" text,
	"released_at" timestamp with time zone,
	"yanked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "heartbeats" ADD COLUMN "disk_total_mb" integer;--> statement-breakpoint
ALTER TABLE "heartbeats" ADD COLUMN "backup_ok" boolean;--> statement-breakpoint
ALTER TABLE "heartbeats" ADD COLUMN "backup_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "license_alerts" ADD COLUMN "severity" text DEFAULT 'warning' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "releases_version_key" ON "releases" USING btree ("release_version");--> statement-breakpoint
CREATE UNIQUE INDEX "license_alerts_open_rule_key" ON "license_alerts" USING btree ("instance_id","kind") WHERE "license_alerts"."resolved_at" is null and "license_alerts"."kind" in ('heartbeat_missing','heartbeat_missing_long','version_drift','disk_low','backup_failed','over_user_limit');