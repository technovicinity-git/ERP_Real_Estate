CREATE TABLE "catalog_prices" (
	"key" text PRIMARY KEY NOT NULL,
	"price_monthly" numeric(18, 2),
	"active" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"legal_name" text,
	"country" text DEFAULT 'BD' NOT NULL,
	"bin" text,
	"tin" text,
	"trade_license" text,
	"address" text,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sales_owner" text,
	"notes" text,
	"contract_start" date,
	"contract_end" date,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "heartbeats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"instance_id" uuid NOT NULL,
	"license_id" uuid NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"version" text NOT NULL,
	"package_version" integer,
	"active_users" integer NOT NULL,
	"named_users" integer NOT NULL,
	"companies" integer NOT NULL,
	"db_size_mb" integer,
	"disk_free_mb" integer,
	"errors_24h" integer,
	"fingerprint" text NOT NULL,
	"install_id" text NOT NULL,
	"ip" "inet",
	"signature_ok" boolean NOT NULL,
	"status" text NOT NULL,
	"nonce" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "instances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"env" text DEFAULT 'prod' NOT NULL,
	"domain" text,
	"runtime_version" text,
	"package_version" integer,
	"channel" text DEFAULT 'stable' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"install_id" text,
	"fingerprint_hash" text,
	"agent_public_key" text,
	"last_heartbeat_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "license_activations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"license_id" uuid,
	"fingerprint" text NOT NULL,
	"install_id" text NOT NULL,
	"domain" text,
	"ip" "inet",
	"result" text NOT NULL,
	"at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "license_alerts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"instance_id" uuid,
	"license_id" uuid,
	"kind" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid
);
--> statement-breakpoint
CREATE TABLE "licenses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"lid" text NOT NULL,
	"instance_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"kid" text NOT NULL,
	"status" text NOT NULL,
	"payload" jsonb NOT NULL,
	"token" text NOT NULL,
	"activation_key_hash" text NOT NULL,
	"issued_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"activated_at" timestamp with time zone,
	"install_id" text,
	"fingerprint" text,
	"agent_public_key" text,
	"reactivation_allowed" boolean DEFAULT false NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoke_reason" text,
	"superseded_by" uuid,
	"created_by" uuid
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"client_id" uuid NOT NULL,
	"plan" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"max_users" integer NOT NULL,
	"max_companies" integer NOT NULL,
	"max_branches" integer NOT NULL,
	"selection" jsonb NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"catalog_total" numeric(18, 2) NOT NULL,
	"currency" text DEFAULT 'BDT' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "heartbeats" ADD CONSTRAINT "heartbeats_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "heartbeats" ADD CONSTRAINT "heartbeats_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "instances" ADD CONSTRAINT "instances_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_activations" ADD CONSTRAINT "license_activations_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_alerts" ADD CONSTRAINT "license_alerts_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "license_alerts" ADD CONSTRAINT "license_alerts_license_id_licenses_id_fk" FOREIGN KEY ("license_id") REFERENCES "public"."licenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_instance_id_instances_id_fk" FOREIGN KEY ("instance_id") REFERENCES "public"."instances"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "licenses" ADD CONSTRAINT "licenses_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clients_code_key" ON "clients" USING btree ("code") WHERE "clients"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "clients_name_idx" ON "clients" USING btree ("name");--> statement-breakpoint
CREATE UNIQUE INDEX "heartbeats_nonce_key" ON "heartbeats" USING btree ("license_id","nonce");--> statement-breakpoint
CREATE INDEX "heartbeats_instance_idx" ON "heartbeats" USING btree ("instance_id","at");--> statement-breakpoint
CREATE INDEX "instances_client_idx" ON "instances" USING btree ("client_id");--> statement-breakpoint
CREATE INDEX "license_activations_license_idx" ON "license_activations" USING btree ("license_id","at");--> statement-breakpoint
CREATE INDEX "license_alerts_open_idx" ON "license_alerts" USING btree ("resolved_at","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "licenses_lid_key" ON "licenses" USING btree ("lid");--> statement-breakpoint
CREATE UNIQUE INDEX "licenses_activation_key" ON "licenses" USING btree ("activation_key_hash");--> statement-breakpoint
CREATE INDEX "licenses_instance_idx" ON "licenses" USING btree ("instance_id","issued_at");--> statement-breakpoint
CREATE INDEX "subscriptions_client_idx" ON "subscriptions" USING btree ("client_id");