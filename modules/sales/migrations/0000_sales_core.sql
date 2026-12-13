-- Sales (general) P7-06 (08-MODULES/sales-general.md): price lists, quotations, sales invoices
-- for goods and services with discount and VAT (stocked lines issue stock at the average cost),
-- credit notes against an invoice (optionally taking the goods back), and customer receipts with
-- VDS / AIT deducted by the customer, allocated to invoices. What an invoice has received and been
-- credited is kept on it under a row lock by the service.

-- A price list: the default list, or one for a customer, valid in a date range.
CREATE TABLE "sal_price_lists" (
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
	"code" text NOT NULL,
	"name" text NOT NULL,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"valid_from" date,
	"valid_to" date,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"item_count" integer DEFAULT 0 NOT NULL,
	"note" text,
	CONSTRAINT "sal_price_lists_dates_check" CHECK ("valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" >= "valid_from"),
	CONSTRAINT "sal_price_lists_default_check" CHECK (NOT ("is_default" AND "party_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "sal_price_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_price_lists" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "sal_price_lists_code_uq" ON "sal_price_lists" USING btree ("company_id",lower("code")) WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "sal_price_lists_party_idx" ON "sal_price_lists" USING btree ("company_id","party_id");--> statement-breakpoint

-- A list's price of an item, per unit (empty = the item's base unit), before VAT.
CREATE TABLE "sal_price_list_items" (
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
	"price_list_id" uuid NOT NULL REFERENCES "sal_price_lists"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"rate" numeric(18, 4) NOT NULL,
	"vat_pct" numeric(5, 2),
	"note" text,
	CONSTRAINT "sal_price_list_items_rate_check" CHECK ("rate" >= 0 AND ("vat_pct" IS NULL OR "vat_pct" BETWEEN 0 AND 100))
);
--> statement-breakpoint
ALTER TABLE "sal_price_list_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_price_list_items" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "sal_price_list_items_list_idx" ON "sal_price_list_items" USING btree ("price_list_id","item_id");--> statement-breakpoint

-- A quotation to a customer (feature sales.quotations); accepted, it becomes a draft invoice.
CREATE TABLE "sal_quotations" (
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
	"quotation_date" date NOT NULL,
	"valid_until" date,
	"customer_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"price_list_id" uuid REFERENCES "sal_price_lists"("id") ON DELETE restrict,
	"reference" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"discount_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"taxable_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"invoice_id" uuid,
	CONSTRAINT "sal_quotations_status_check" CHECK ("status" in ('draft','sent','accepted','rejected','invoiced','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "sal_quotations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_quotations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "sal_quotations_doc_uq" ON "sal_quotations" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "sal_quotations_customer_idx" ON "sal_quotations" USING btree ("company_id","customer_id");--> statement-breakpoint

-- A quotation line: an item (stock, non-stock or service) or a described charge.
CREATE TABLE "sal_quotation_lines" (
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
	"quotation_id" uuid NOT NULL REFERENCES "sal_quotations"("id") ON DELETE cascade,
	"item_id" uuid REFERENCES "inv_items"("id") ON DELETE restrict,
	"description" text,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"rate" numeric(18, 4),
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"vat_pct" numeric(5, 2),
	"discount" numeric(18, 2),
	"taxable" numeric(18, 2),
	"vat" numeric(18, 2),
	"amount" numeric(18, 2),
	"note" text,
	CONSTRAINT "sal_quotation_lines_qty_check" CHECK ("qty" > 0 AND ("rate" IS NULL OR "rate" >= 0)),
	CONSTRAINT "sal_quotation_lines_pct_check" CHECK ("discount_pct" BETWEEN 0 AND 100 AND ("vat_pct" IS NULL OR "vat_pct" BETWEEN 0 AND 100)),
	CONSTRAINT "sal_quotation_lines_what_check" CHECK ("item_id" IS NOT NULL OR "description" IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "sal_quotation_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_quotation_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "sal_quotation_lines_quotation_idx" ON "sal_quotation_lines" USING btree ("quotation_id");--> statement-breakpoint

-- A sales invoice. Posted: Dr customer receivable / Cr sales, Cr VAT output; stocked lines leave the
-- warehouse at the average cost (Dr cost of goods sold / Cr inventory). `received` and `credited` are
-- the live allocations of posted receipts and credit notes; `outstanding` what is left.
CREATE TABLE "sal_invoices" (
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
	"invoice_date" date NOT NULL,
	"due_date" date,
	"customer_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"quotation_id" uuid REFERENCES "sal_quotations"("id") ON DELETE restrict,
	"price_list_id" uuid REFERENCES "sal_price_lists"("id") ON DELETE restrict,
	"warehouse_id" uuid REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"reference" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"discount_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"taxable_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"cost_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"received" numeric(18, 2) DEFAULT '0' NOT NULL,
	"credited" numeric(18, 2) DEFAULT '0' NOT NULL,
	"outstanding" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payment_status" text DEFAULT 'unpaid' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "sal_invoices_status_check" CHECK ("status" in ('draft','posted','cancelled')),
	CONSTRAINT "sal_invoices_payment_check" CHECK ("payment_status" in ('unpaid','partial','paid')),
	CONSTRAINT "sal_invoices_amounts_check" CHECK ("received" >= 0 AND "credited" >= 0 AND "outstanding" >= 0),
	CONSTRAINT "sal_invoices_due_check" CHECK ("due_date" IS NULL OR "due_date" >= "invoice_date")
);
--> statement-breakpoint
ALTER TABLE "sal_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_invoices" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "sal_invoices_doc_uq" ON "sal_invoices" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "sal_invoices_customer_idx" ON "sal_invoices" USING btree ("company_id","customer_id","invoice_date");--> statement-breakpoint
CREATE INDEX "sal_invoices_open_idx" ON "sal_invoices" USING btree ("company_id","customer_id") WHERE "status" = 'posted' AND "outstanding" > 0;--> statement-breakpoint

-- An invoice line. `unit_cost` / `cost`: what a stocked line left stock at; `credited_qty` what
-- posted credit notes took back of it (line unit).
CREATE TABLE "sal_invoice_lines" (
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
	"invoice_id" uuid NOT NULL REFERENCES "sal_invoices"("id") ON DELETE cascade,
	"item_id" uuid REFERENCES "inv_items"("id") ON DELETE restrict,
	"description" text,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"rate" numeric(18, 4),
	"discount_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"vat_pct" numeric(5, 2),
	"discount" numeric(18, 2),
	"taxable" numeric(18, 2),
	"vat" numeric(18, 2),
	"amount" numeric(18, 2),
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"unit_cost" numeric(18, 4),
	"cost" numeric(18, 2),
	"credited_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"note" text,
	CONSTRAINT "sal_invoice_lines_qty_check" CHECK ("qty" > 0 AND ("rate" IS NULL OR "rate" >= 0)),
	CONSTRAINT "sal_invoice_lines_pct_check" CHECK ("discount_pct" BETWEEN 0 AND 100 AND ("vat_pct" IS NULL OR "vat_pct" BETWEEN 0 AND 100)),
	CONSTRAINT "sal_invoice_lines_what_check" CHECK ("item_id" IS NOT NULL OR "description" IS NOT NULL),
	CONSTRAINT "sal_invoice_lines_credited_check" CHECK ("credited_qty" >= 0 AND "credited_qty" <= "qty")
);
--> statement-breakpoint
ALTER TABLE "sal_invoice_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_invoice_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "sal_invoice_lines_invoice_idx" ON "sal_invoice_lines" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "sal_invoice_lines_item_idx" ON "sal_invoice_lines" USING btree ("item_id");--> statement-breakpoint

-- A credit note against a posted invoice (a reason; approved). Posted: Dr sales, Dr VAT output /
-- Cr customer; goods taken back return to the invoice's warehouse at their sold cost (Dr inventory /
-- Cr cost of goods sold). It is applied to its invoice up to what is outstanding; the rest stays
-- on the customer's account to apply to other invoices.
CREATE TABLE "sal_credit_notes" (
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
	"credit_date" date NOT NULL,
	"invoice_id" uuid NOT NULL REFERENCES "sal_invoices"("id") ON DELETE restrict,
	"customer_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"reason" text NOT NULL,
	"return_to_stock" boolean DEFAULT false NOT NULL,
	"warehouse_id" uuid REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"taxable_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vat_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"cost_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"applied" numeric(18, 2) DEFAULT '0' NOT NULL,
	"unapplied" numeric(18, 2) DEFAULT '0' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "sal_credit_notes_status_check" CHECK ("status" in ('draft','pending_approval','posted','cancelled')),
	CONSTRAINT "sal_credit_notes_applied_check" CHECK ("applied" >= 0 AND "unapplied" >= 0)
);
--> statement-breakpoint
ALTER TABLE "sal_credit_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_credit_notes" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "sal_credit_notes_doc_uq" ON "sal_credit_notes" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "sal_credit_notes_invoice_idx" ON "sal_credit_notes" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "sal_credit_notes_customer_idx" ON "sal_credit_notes" USING btree ("company_id","customer_id");--> statement-breakpoint

-- A credit note line: an invoice line, the quantity taken back (line unit) at a rate (default the
-- invoice's net rate) and its VAT %.
CREATE TABLE "sal_credit_note_lines" (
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
	"credit_note_id" uuid NOT NULL REFERENCES "sal_credit_notes"("id") ON DELETE cascade,
	"invoice_line_id" uuid NOT NULL REFERENCES "sal_invoice_lines"("id") ON DELETE restrict,
	"item_id" uuid REFERENCES "inv_items"("id") ON DELETE restrict,
	"description" text,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"base_qty" numeric(18, 4),
	"rate" numeric(18, 4),
	"vat_pct" numeric(5, 2),
	"taxable" numeric(18, 2),
	"vat" numeric(18, 2),
	"amount" numeric(18, 2),
	"unit_cost" numeric(18, 4),
	"cost" numeric(18, 2),
	"note" text,
	CONSTRAINT "sal_credit_note_lines_qty_check" CHECK ("qty" > 0 AND ("rate" IS NULL OR "rate" >= 0) AND ("vat_pct" IS NULL OR "vat_pct" BETWEEN 0 AND 100))
);
--> statement-breakpoint
ALTER TABLE "sal_credit_note_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_credit_note_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "sal_credit_note_lines_note_idx" ON "sal_credit_note_lines" USING btree ("credit_note_id");--> statement-breakpoint
CREATE INDEX "sal_credit_note_lines_line_idx" ON "sal_credit_note_lines" USING btree ("invoice_line_id");--> statement-breakpoint

-- Money received from a customer into a cash or bank account, with VAT (VDS) and income tax (AIT)
-- the customer deducted at source. Posted: Dr cash / bank, Dr VDS and AIT receivable / Cr customer.
-- The settled amount (received + VDS + AIT) is allocated to invoices; the rest stays on account.
CREATE TABLE "sal_receipts" (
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
	"receipt_date" date NOT NULL,
	"customer_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"method" text DEFAULT 'cash' NOT NULL,
	"deposit_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"reference_no" text,
	"amount" numeric(18, 2) NOT NULL,
	"vds_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"ait_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"settled" numeric(18, 2) DEFAULT '0' NOT NULL,
	"allocated" numeric(18, 2) DEFAULT '0' NOT NULL,
	"unallocated" numeric(18, 2) DEFAULT '0' NOT NULL,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "sal_receipts_status_check" CHECK ("status" in ('draft','posted','cancelled')),
	CONSTRAINT "sal_receipts_method_check" CHECK ("method" in ('cash','bank_transfer','cheque','mobile')),
	CONSTRAINT "sal_receipts_amounts_check" CHECK ("amount" > 0 AND "vds_amount" >= 0 AND "ait_amount" >= 0 AND "allocated" >= 0 AND "unallocated" >= 0)
);
--> statement-breakpoint
ALTER TABLE "sal_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_receipts" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "sal_receipts_doc_uq" ON "sal_receipts" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "sal_receipts_customer_idx" ON "sal_receipts" USING btree ("company_id","customer_id","receipt_date");--> statement-breakpoint

-- What a receipt settles of an invoice (entered on the draft, or added after posting).
CREATE TABLE "sal_receipt_allocations" (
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
	"receipt_id" uuid NOT NULL REFERENCES "sal_receipts"("id") ON DELETE cascade,
	"invoice_id" uuid NOT NULL REFERENCES "sal_invoices"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"allocated_on" date,
	"note" text,
	CONSTRAINT "sal_receipt_allocations_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "sal_receipt_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_receipt_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "sal_receipt_allocations_receipt_idx" ON "sal_receipt_allocations" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "sal_receipt_allocations_invoice_idx" ON "sal_receipt_allocations" USING btree ("invoice_id");--> statement-breakpoint

-- What a posted credit note settles of an invoice (its own on posting, others later).
CREATE TABLE "sal_credit_allocations" (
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
	"credit_note_id" uuid NOT NULL REFERENCES "sal_credit_notes"("id") ON DELETE cascade,
	"invoice_id" uuid NOT NULL REFERENCES "sal_invoices"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"allocated_on" date NOT NULL,
	CONSTRAINT "sal_credit_allocations_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "sal_credit_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sal_credit_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "sal_credit_allocations_note_idx" ON "sal_credit_allocations" USING btree ("credit_note_id");--> statement-breakpoint
CREATE INDEX "sal_credit_allocations_invoice_idx" ON "sal_credit_allocations" USING btree ("invoice_id");
--> statement-breakpoint

-- Report views (security_invoker, so row-level security and the report engine's scope apply):
--   - rpt_sal_register: posted invoices, and posted credit notes as negative rows;
--   - rpt_sal_aging: posted invoices with something outstanding, by days past due today;
--   - rpt_sal_vat_output: VAT charged per invoice line, less credit note lines (Mushak-6.3 basis).
CREATE VIEW "rpt_sal_register" WITH (security_invoker = true) AS
SELECT i.id, i.tenant_id, i.company_id, 'invoice'::text AS doc_type, i.doc_no, i.invoice_date AS doc_date,
       i.due_date, i.customer_id, p.code AS customer_code, p.name AS customer_name, i.reference,
       i.taxable_total, i.vat_total, i.total, i.received, i.credited, i.outstanding, i.payment_status,
       i.cost_total, i.taxable_total - i.cost_total AS margin
  FROM sal_invoices i
  JOIN parties p ON p.id = i.customer_id
 WHERE i.deleted_at IS NULL AND i.status = 'posted'
UNION ALL
SELECT c.id, c.tenant_id, c.company_id, 'credit_note'::text, c.doc_no, c.credit_date, NULL::date,
       c.customer_id, p.code, p.name, inv.doc_no,
       -c.taxable_total, -c.vat_total, -c.total, 0::numeric, 0::numeric, 0::numeric, NULL::text,
       -c.cost_total, -(c.taxable_total - c.cost_total)
  FROM sal_credit_notes c
  JOIN sal_invoices inv ON inv.id = c.invoice_id
  JOIN parties p ON p.id = c.customer_id
 WHERE c.deleted_at IS NULL AND c.status = 'posted';
--> statement-breakpoint
CREATE VIEW "rpt_sal_aging" WITH (security_invoker = true) AS
SELECT i.id, i.tenant_id, i.company_id, i.doc_no, i.invoice_date,
       coalesce(i.due_date, i.invoice_date) AS due_date, i.customer_id,
       p.code AS customer_code, p.name AS customer_name, i.total, i.received, i.credited, i.outstanding,
       greatest(current_date - coalesce(i.due_date, i.invoice_date), 0) AS days_overdue,
       CASE WHEN current_date <= coalesce(i.due_date, i.invoice_date) THEN 'current'
            WHEN current_date - coalesce(i.due_date, i.invoice_date) <= 30 THEN '1_30'
            WHEN current_date - coalesce(i.due_date, i.invoice_date) <= 60 THEN '31_60'
            WHEN current_date - coalesce(i.due_date, i.invoice_date) <= 90 THEN '61_90'
            ELSE 'over_90' END AS bucket,
       CASE WHEN current_date <= coalesce(i.due_date, i.invoice_date) THEN i.outstanding ELSE 0 END AS not_due,
       CASE WHEN current_date - coalesce(i.due_date, i.invoice_date) BETWEEN 1 AND 30 THEN i.outstanding ELSE 0 END AS d1_30,
       CASE WHEN current_date - coalesce(i.due_date, i.invoice_date) BETWEEN 31 AND 60 THEN i.outstanding ELSE 0 END AS d31_60,
       CASE WHEN current_date - coalesce(i.due_date, i.invoice_date) BETWEEN 61 AND 90 THEN i.outstanding ELSE 0 END AS d61_90,
       CASE WHEN current_date - coalesce(i.due_date, i.invoice_date) > 90 THEN i.outstanding ELSE 0 END AS over_90
  FROM sal_invoices i
  JOIN parties p ON p.id = i.customer_id
 WHERE i.deleted_at IS NULL AND i.status = 'posted' AND i.outstanding > 0;
--> statement-breakpoint
CREATE VIEW "rpt_sal_vat_output" WITH (security_invoker = true) AS
SELECT l.id, i.tenant_id, i.company_id, 'invoice'::text AS doc_type, i.doc_no, i.invoice_date AS doc_date,
       i.customer_id, p.name AS customer_name, p.bin AS customer_bin, l.item_id, it.code AS item_code,
       coalesce(l.description, it.name) AS description, coalesce(l.vat_pct, 0) AS vat_pct,
       coalesce(l.taxable, 0) AS taxable, coalesce(l.vat, 0) AS vat
  FROM sal_invoice_lines l
  JOIN sal_invoices i ON i.id = l.invoice_id
  JOIN parties p ON p.id = i.customer_id
  LEFT JOIN inv_items it ON it.id = l.item_id
 WHERE l.deleted_at IS NULL AND i.deleted_at IS NULL AND i.status = 'posted'
UNION ALL
SELECT l.id, c.tenant_id, c.company_id, 'credit_note'::text, c.doc_no, c.credit_date,
       c.customer_id, p.name, p.bin, l.item_id, it.code, coalesce(l.description, it.name),
       coalesce(l.vat_pct, 0), -coalesce(l.taxable, 0), -coalesce(l.vat, 0)
  FROM sal_credit_note_lines l
  JOIN sal_credit_notes c ON c.id = l.credit_note_id
  JOIN parties p ON p.id = c.customer_id
  LEFT JOIN inv_items it ON it.id = l.item_id
 WHERE l.deleted_at IS NULL AND c.deleted_at IS NULL AND c.status = 'posted';
