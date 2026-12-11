-- Purchase P6-04: goods receipts (GRN) against approved purchase orders and supplier bills
-- matched to the order (2-way) or to the order and its receipts (3-way), with VAT, VDS and TDS.
-- Quantities a later document may still take are kept on the earlier one under row locks by
-- the service (received and billed on order lines, billed on receipt lines).

-- The order's receiving and billing progress (the workflow `status` stays approved / closed).
ALTER TABLE "pur_orders" ADD COLUMN "receipt_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "pur_orders" ADD COLUMN "bill_status" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_receipt_status_check" CHECK ("receipt_status" in ('none','partial','received'));--> statement-breakpoint
ALTER TABLE "pur_orders" ADD CONSTRAINT "pur_orders_bill_status_check" CHECK ("bill_status" in ('none','partial','billed'));--> statement-breakpoint
ALTER TABLE "pur_order_lines" ADD COLUMN "received_value" numeric(18, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "pur_order_lines" ADD COLUMN "billed_qty" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "pur_order_lines" ADD CONSTRAINT "pur_order_lines_progress_check" CHECK ("received_qty" >= 0 AND "received_value" >= 0 AND "billed_qty" >= 0);--> statement-breakpoint

CREATE TABLE "pur_grns" (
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
	"grn_date" date NOT NULL,
	"order_id" uuid NOT NULL REFERENCES "pur_orders"("id") ON DELETE restrict,
	"supplier_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"warehouse_id" uuid REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"challan_no" text,
	"challan_date" date,
	"vehicle_no" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"total_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "pur_grns_status_check" CHECK ("status" in ('draft','posted','cancelled')),
	CONSTRAINT "pur_grns_total_check" CHECK ("total_value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_grns" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_grns" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_grns_doc_uq" ON "pur_grns" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "pur_grns_order_idx" ON "pur_grns" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "pur_grns_supplier_idx" ON "pur_grns" USING btree ("company_id","supplier_id");--> statement-breakpoint

-- What arrived per order line, in the order line's unit: `accepted_qty` goes into stock (its base
-- quantity and value at the order's net rate); the rest is rejected with a reason. `billed_*`
-- is what posted supplier bills have taken of it (base unit, GRN clearing value).
CREATE TABLE "pur_grn_lines" (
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
	"grn_id" uuid NOT NULL REFERENCES "pur_grns"("id") ON DELETE cascade,
	"order_line_id" uuid NOT NULL REFERENCES "pur_order_lines"("id") ON DELETE restrict,
	"item_id" uuid REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"received_qty" numeric(18, 4) NOT NULL,
	"accepted_qty" numeric(18, 4) NOT NULL,
	"rejected_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"rejection_reason" text,
	"base_qty" numeric(18, 4),
	"unit_cost" numeric(18, 4),
	"value" numeric(18, 2),
	"billed_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"billed_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"note" text,
	CONSTRAINT "pur_grn_lines_qty_check" CHECK ("received_qty" > 0 AND "accepted_qty" >= 0 AND "accepted_qty" <= "received_qty" AND "rejected_qty" >= 0),
	CONSTRAINT "pur_grn_lines_billed_check" CHECK ("billed_qty" >= 0 AND "billed_value" >= 0 AND ("base_qty" IS NULL OR "billed_qty" <= "base_qty"))
);
--> statement-breakpoint
ALTER TABLE "pur_grn_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_grn_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_grn_lines_grn_idx" ON "pur_grn_lines" USING btree ("grn_id");--> statement-breakpoint
CREATE INDEX "pur_grn_lines_order_line_idx" ON "pur_grn_lines" USING btree ("order_line_id");--> statement-breakpoint

CREATE TABLE "pur_bills" (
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
	"bill_date" date NOT NULL,
	"order_id" uuid NOT NULL REFERENCES "pur_orders"("id") ON DELETE restrict,
	"supplier_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"supplier_invoice_no" text NOT NULL,
	"supplier_invoice_date" date,
	"due_date" date,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"mismatch_count" integer DEFAULT 0 NOT NULL,
	"taxable_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vds_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tds_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payable" numeric(18, 2) DEFAULT '0' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "pur_bills_status_check" CHECK ("status" in ('draft','pending_approval','posted','cancelled')),
	CONSTRAINT "pur_bills_dates_check" CHECK ("due_date" IS NULL OR "due_date" >= "bill_date"),
	CONSTRAINT "pur_bills_totals_check" CHECK ("taxable_total" >= 0 AND "vat_total" >= 0 AND "vds_total" >= 0 AND "tds_total" >= 0 AND "payable" >= 0 AND "vds_total" <= "vat_total")
);
--> statement-breakpoint
ALTER TABLE "pur_bills" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_bills" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_bills_doc_uq" ON "pur_bills" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
-- A supplier's invoice is entered once (a cancelled bill frees its number).
CREATE UNIQUE INDEX "pur_bills_invoice_uq" ON "pur_bills" USING btree ("company_id","supplier_id",lower("supplier_invoice_no")) WHERE "deleted_at" is null AND "status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "pur_bills_order_idx" ON "pur_bills" USING btree ("order_id");--> statement-breakpoint

-- A bill line takes an order line (2-way: non-stock items and services) or a receipt line of it
-- (3-way: always for stock items), in the order line's unit. Rates are net of the order's
-- discount and before VAT; `po_rate` is the order's for comparison; VDS and TDS are withheld
-- on the taxable value. `cleared_value` is the GRN clearing the line released when posted.
CREATE TABLE "pur_bill_lines" (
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
	"bill_id" uuid NOT NULL REFERENCES "pur_bills"("id") ON DELETE cascade,
	"order_line_id" uuid NOT NULL REFERENCES "pur_order_lines"("id") ON DELETE restrict,
	"grn_line_id" uuid REFERENCES "pur_grn_lines"("id") ON DELETE restrict,
	"item_id" uuid REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"rate" numeric(18, 4) NOT NULL,
	"po_rate" numeric(18, 4),
	"vat_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"vds_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"tds_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"taxable" numeric(18, 2),
	"vat" numeric(18, 2),
	"vds" numeric(18, 2),
	"tds" numeric(18, 2),
	"amount" numeric(18, 2),
	"variance_pct" numeric(9, 2),
	"match_status" text,
	"cleared_value" numeric(18, 2),
	"note" text,
	CONSTRAINT "pur_bill_lines_qty_check" CHECK ("qty" > 0 AND "rate" >= 0),
	CONSTRAINT "pur_bill_lines_pct_check" CHECK ("vat_pct" BETWEEN 0 AND 100 AND "vds_pct" BETWEEN 0 AND 100 AND "tds_pct" BETWEEN 0 AND 100),
	CONSTRAINT "pur_bill_lines_match_check" CHECK ("match_status" IS NULL OR "match_status" in ('matched','within_tolerance','mismatch'))
);
--> statement-breakpoint
ALTER TABLE "pur_bill_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_bill_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_bill_lines_bill_idx" ON "pur_bill_lines" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "pur_bill_lines_order_line_idx" ON "pur_bill_lines" USING btree ("order_line_id");--> statement-breakpoint
CREATE INDEX "pur_bill_lines_grn_line_idx" ON "pur_bill_lines" USING btree ("grn_line_id");
