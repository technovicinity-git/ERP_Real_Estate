-- purchase 0000 (P6-03): requisitions from a warehouse or project site (approved through the
-- `pur_requisition` workflow), suppliers' quotations against an approved requisition, the
-- comparative statement that picks a quotation per requisition line (approved through
-- `pur_comparison`) and purchase orders (`pur_order`: approval by amount, cancel, short-close).
-- Requisition lines keep the quantity ordered on approved orders (base unit) so nothing is ordered
-- twice; order lines keep the quantity received (P6-04 GRNs). Quantities numeric(18,4), rates
-- numeric(18,4), money numeric(18,2), percentages numeric(5,2).
CREATE TABLE "pur_requisitions" (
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
	"requisition_date" date NOT NULL,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"required_by" date,
	"priority" text DEFAULT 'normal' NOT NULL,
	"purpose" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"order_status" text DEFAULT 'none' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"estimated_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"approved_on" date,
	CONSTRAINT "pur_requisitions_status_check" CHECK ("status" in ('draft','pending_approval','approved','closed','cancelled')),
	CONSTRAINT "pur_requisitions_order_status_check" CHECK ("order_status" in ('none','partial','ordered')),
	CONSTRAINT "pur_requisitions_priority_check" CHECK ("priority" in ('normal','urgent')),
	CONSTRAINT "pur_requisitions_dates_check" CHECK ("required_by" IS NULL OR "required_by" >= "requisition_date")
);
--> statement-breakpoint
ALTER TABLE "pur_requisitions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_requisitions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_requisitions_doc_uq" ON "pur_requisitions" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "pur_requisitions_status_idx" ON "pur_requisitions" USING btree ("company_id","status");--> statement-breakpoint

CREATE TABLE "pur_requisition_lines" (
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
	"requisition_id" uuid NOT NULL REFERENCES "pur_requisitions"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"est_rate" numeric(18, 4),
	"est_amount" numeric(18, 2),
	"ordered_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"note" text,
	CONSTRAINT "pur_requisition_lines_qty_check" CHECK ("qty" > 0 AND ("est_rate" IS NULL OR "est_rate" >= 0)),
	CONSTRAINT "pur_requisition_lines_ordered_check" CHECK ("ordered_qty" >= 0 AND ("base_qty" IS NULL OR "ordered_qty" <= "base_qty"))
);
--> statement-breakpoint
ALTER TABLE "pur_requisition_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_requisition_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_requisition_lines_req_idx" ON "pur_requisition_lines" USING btree ("requisition_id");--> statement-breakpoint

CREATE TABLE "pur_quotations" (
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
	"requisition_id" uuid NOT NULL REFERENCES "pur_requisitions"("id") ON DELETE restrict,
	"supplier_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"quotation_date" date NOT NULL,
	"valid_until" date,
	"supplier_ref" text,
	"delivery_days" integer,
	"payment_terms" text,
	"note" text,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "pur_quotations_dates_check" CHECK ("valid_until" IS NULL OR "valid_until" >= "quotation_date"),
	CONSTRAINT "pur_quotations_delivery_check" CHECK ("delivery_days" IS NULL OR "delivery_days" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_quotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_quotations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_quotations_doc_uq" ON "pur_quotations" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "pur_quotations_supplier_uq" ON "pur_quotations" USING btree ("requisition_id","supplier_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "pur_quotation_lines" (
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
	"quotation_id" uuid NOT NULL REFERENCES "pur_quotations"("id") ON DELETE cascade,
	"requisition_line_id" uuid NOT NULL REFERENCES "pur_requisition_lines"("id") ON DELETE restrict,
	"item_id" uuid REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"rate" numeric(18, 4),
	"vat_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2),
	"brand" text,
	CONSTRAINT "pur_quotation_lines_check" CHECK ("qty" > 0 AND ("rate" IS NULL OR "rate" >= 0) AND ("vat_pct" >= 0 AND "vat_pct" <= 100))
);
--> statement-breakpoint
ALTER TABLE "pur_quotation_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_quotation_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_quotation_lines_quotation_idx" ON "pur_quotation_lines" USING btree ("quotation_id");--> statement-breakpoint
CREATE INDEX "pur_quotation_lines_req_line_idx" ON "pur_quotation_lines" USING btree ("requisition_line_id");--> statement-breakpoint

CREATE TABLE "pur_comparisons" (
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
	"requisition_id" uuid NOT NULL REFERENCES "pur_requisitions"("id") ON DELETE restrict,
	"cs_date" date NOT NULL,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"selected_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"approved_on" date,
	CONSTRAINT "pur_comparisons_status_check" CHECK ("status" in ('draft','pending_approval','approved','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "pur_comparisons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_comparisons" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_comparisons_doc_uq" ON "pur_comparisons" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
-- One live statement per requisition (a cancelled one may be replaced).
CREATE UNIQUE INDEX "pur_comparisons_requisition_uq" ON "pur_comparisons" USING btree ("requisition_id") WHERE "deleted_at" is null AND "status" <> 'cancelled';--> statement-breakpoint

CREATE TABLE "pur_comparison_lines" (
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
	"comparison_id" uuid NOT NULL REFERENCES "pur_comparisons"("id") ON DELETE cascade,
	"requisition_line_id" uuid NOT NULL REFERENCES "pur_requisition_lines"("id") ON DELETE restrict,
	"quotation_line_id" uuid NOT NULL REFERENCES "pur_quotation_lines"("id") ON DELETE restrict,
	"quotation_id" uuid NOT NULL REFERENCES "pur_quotations"("id") ON DELETE restrict,
	"supplier_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"rate" numeric(18, 4) NOT NULL,
	"vat_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"lowest" boolean DEFAULT false NOT NULL,
	"reason" text,
	CONSTRAINT "pur_comparison_lines_check" CHECK ("qty" > 0 AND "rate" >= 0 AND ("vat_pct" >= 0 AND "vat_pct" <= 100)),
	CONSTRAINT "pur_comparison_lines_reason_check" CHECK ("lowest" OR length(trim(coalesce("reason", ''))) > 0)
);
--> statement-breakpoint
ALTER TABLE "pur_comparison_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_comparison_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_comparison_lines_cs_idx" ON "pur_comparison_lines" USING btree ("comparison_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pur_comparison_lines_line_uq" ON "pur_comparison_lines" USING btree ("comparison_id","requisition_line_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "pur_orders" (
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
	"order_date" date NOT NULL,
	"supplier_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"expected_date" date,
	"comparison_id" uuid REFERENCES "pur_comparisons"("id") ON DELETE restrict,
	"supplier_ref" text,
	"payment_terms" text,
	"terms" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"discount_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"approved_on" date,
	CONSTRAINT "pur_orders_status_check" CHECK ("status" in ('draft','pending_approval','approved','partially_received','received','closed','cancelled')),
	CONSTRAINT "pur_orders_dates_check" CHECK ("expected_date" IS NULL OR "expected_date" >= "order_date"),
	CONSTRAINT "pur_orders_totals_check" CHECK ("subtotal" >= 0 AND "discount_total" >= 0 AND "vat_total" >= 0 AND "total" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_orders" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_orders_doc_uq" ON "pur_orders" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "pur_orders_supplier_idx" ON "pur_orders" USING btree ("company_id","supplier_id");--> statement-breakpoint
CREATE INDEX "pur_orders_comparison_idx" ON "pur_orders" USING btree ("comparison_id");--> statement-breakpoint

CREATE TABLE "pur_order_lines" (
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
	"order_id" uuid NOT NULL REFERENCES "pur_orders"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"rate" numeric(18, 4) NOT NULL,
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"vat_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2),
	"requisition_line_id" uuid REFERENCES "pur_requisition_lines"("id") ON DELETE restrict,
	"received_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"delivery_date" date,
	"note" text,
	CONSTRAINT "pur_order_lines_check" CHECK ("qty" > 0 AND "rate" >= 0 AND ("discount_pct" >= 0 AND "discount_pct" <= 100) AND ("vat_pct" >= 0 AND "vat_pct" <= 100)),
	CONSTRAINT "pur_order_lines_received_check" CHECK ("received_qty" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_order_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_order_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_order_lines_order_idx" ON "pur_order_lines" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "pur_order_lines_req_line_idx" ON "pur_order_lines" USING btree ("requisition_line_id");
