-- inventory 0001 (P6-05): stock leaving and moving between places, and corrections — each a
-- document with lines, numbered when created, posted through its workflow; posting makes the
-- stock moves (inv_stock_moves) and one voucher, cancelling reverses both.
--   - issues to a project / cost centre (consumption): Dr project WIP / Cr inventory;
--   - transfers between warehouses and sites of the company (one step, at the source's average):
--     Dr inventory (to) / Cr inventory (from) when their cost centres differ;
--   - adjustments (damage, loss, found…) and stock counts, both approved: the shortage or excess
--     against the stock adjustment account on the warehouse's cost centre.
-- Lines are in any unit of the item (base quantity kept); counts are in the base unit. Values
-- are set by posting (estimates at the current average while a draft).
CREATE TABLE "inv_stock_issues" (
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
	"doc_no" text,
	"issue_date" date NOT NULL,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"issued_to" text,
	"purpose" text,
	"note" text,
	"total_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "inv_stock_issues_status_check" CHECK ("status" in ('draft','posted','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_issues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_issues" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_issues_doc_uq" ON "inv_stock_issues" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "inv_stock_issues_cc_idx" ON "inv_stock_issues" USING btree ("company_id","cost_center_id");--> statement-breakpoint

CREATE TABLE "inv_stock_issue_lines" (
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
	"issue_id" uuid NOT NULL REFERENCES "inv_stock_issues"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"value" numeric(18, 2),
	"note" text,
	CONSTRAINT "inv_stock_issue_lines_qty_check" CHECK ("qty" > 0)
);
--> statement-breakpoint
ALTER TABLE "inv_stock_issue_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_issue_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "inv_stock_issue_lines_parent_idx" ON "inv_stock_issue_lines" USING btree ("issue_id");--> statement-breakpoint

CREATE TABLE "inv_stock_transfers" (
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
	"doc_no" text,
	"transfer_date" date NOT NULL,
	"from_warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"to_warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"note" text,
	"total_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "inv_stock_transfers_status_check" CHECK ("status" in ('draft','posted','cancelled')),
	CONSTRAINT "inv_stock_transfers_places_check" CHECK ("from_warehouse_id" <> "to_warehouse_id")
);
--> statement-breakpoint
ALTER TABLE "inv_stock_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_transfers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_transfers_doc_uq" ON "inv_stock_transfers" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "inv_stock_transfer_lines" (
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
	"transfer_id" uuid NOT NULL REFERENCES "inv_stock_transfers"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"value" numeric(18, 2),
	"note" text,
	CONSTRAINT "inv_stock_transfer_lines_qty_check" CHECK ("qty" > 0)
);
--> statement-breakpoint
ALTER TABLE "inv_stock_transfer_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_transfer_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "inv_stock_transfer_lines_parent_idx" ON "inv_stock_transfer_lines" USING btree ("transfer_id");--> statement-breakpoint

CREATE TABLE "inv_stock_adjustments" (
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
	"doc_no" text,
	"adjustment_date" date NOT NULL,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"reason" text NOT NULL,
	"note" text,
	"value_in" numeric(18, 2) DEFAULT '0' NOT NULL,
	"value_out" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "inv_stock_adjustments_status_check" CHECK ("status" in ('draft','pending_approval','posted','cancelled')),
	CONSTRAINT "inv_stock_adjustments_reason_check" CHECK ("reason" in ('damage','loss','expiry','found','correction','other'))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_adjustments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_adjustments" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_adjustments_doc_uq" ON "inv_stock_adjustments" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "inv_stock_adjustment_lines" (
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
	"adjustment_id" uuid NOT NULL REFERENCES "inv_stock_adjustments"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"direction" text NOT NULL,
	"qty" numeric(18, 4) NOT NULL,
	"rate" numeric(18, 4),
	"base_qty" numeric(18, 4),
	"value" numeric(18, 2),
	"note" text,
	CONSTRAINT "inv_stock_adjustment_lines_check" CHECK ("direction" in ('in','out') AND "qty" > 0 AND ("rate" IS NULL OR "rate" >= 0))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_adjustment_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_adjustment_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "inv_stock_adjustment_lines_parent_idx" ON "inv_stock_adjustment_lines" USING btree ("adjustment_id");--> statement-breakpoint

CREATE TABLE "inv_stock_counts" (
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
	"doc_no" text,
	"count_date" date NOT NULL,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"category_id" uuid REFERENCES "inv_item_categories"("id") ON DELETE restrict,
	"note" text,
	"loaded_at" timestamp with time zone,
	"uncounted_count" integer DEFAULT 0 NOT NULL,
	"difference_count" integer DEFAULT 0 NOT NULL,
	"shortage_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"excess_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "inv_stock_counts_status_check" CHECK ("status" in ('draft','pending_approval','posted','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_counts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_counts" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_counts_doc_uq" ON "inv_stock_counts" USING btree ("company_id","doc_no") WHERE "doc_no" is not null AND "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "inv_stock_count_lines" (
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
	"count_id" uuid NOT NULL REFERENCES "inv_stock_counts"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"system_qty" numeric(18, 4),
	"counted_qty" numeric(18, 4),
	"difference_qty" numeric(18, 4),
	"rate" numeric(18, 4),
	"value" numeric(18, 2),
	"note" text,
	CONSTRAINT "inv_stock_count_lines_check" CHECK (("system_qty" IS NULL OR "system_qty" >= 0) AND ("counted_qty" IS NULL OR "counted_qty" >= 0) AND ("rate" IS NULL OR "rate" >= 0))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_count_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_count_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "inv_stock_count_lines_parent_idx" ON "inv_stock_count_lines" USING btree ("count_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_count_lines_item_uq" ON "inv_stock_count_lines" USING btree ("count_id","item_id") WHERE "deleted_at" is null;
