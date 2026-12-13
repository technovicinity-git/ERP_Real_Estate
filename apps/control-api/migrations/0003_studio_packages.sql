CREATE TABLE "config_drafts" (
	"instance_id" uuid PRIMARY KEY NOT NULL,
	"operations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "config_packages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"instance_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"overlay" jsonb NOT NULL,
	"hash" text NOT NULL,
	"token" text NOT NULL,
	"kid" text NOT NULL,
	"requires_runtime" text NOT NULL,
	"notes" text,
	"status" text DEFAULT 'published' NOT NULL,
	"rollback_of" integer,
	"report" jsonb,
	"published_by" uuid,
	"published_at" timestamp with time zone NOT NULL,
	"applied_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "starter_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"operations" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "config_drafts" ADD CONSTRAINT "config_drafts_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "config_packages" ADD CONSTRAINT "config_packages_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "config_packages_version_key" ON "config_packages" USING btree ("instance_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "starter_templates_key" ON "starter_templates" USING btree ("key") WHERE "starter_templates"."deleted_at" is null;