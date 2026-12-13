-- Purchase P6-06: work orders for contractors and subcontractors (labour contracts) with their
-- BOQ, advances paid to the contractor against a work order, and running (RA) bills measured
-- against the BOQ — retention, security money, advance recovery and VDS / TDS deducted. What a
-- work order has billed, been advanced, recovered and holds is kept on it by the service under
-- row locks; only one running bill of a work order is open (draft or waiting) at a time.

CREATE TABLE "pur_work_orders" (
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
	"wo_date" date NOT NULL,
	"contractor_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"cost_center_id" uuid NOT NULL REFERENCES "cost_centers"("id") ON DELETE restrict,
	"title" text NOT NULL,
	"scope" text,
	"start_date" date,
	"end_date" date,
	"retention_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"security_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"advance_recovery_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"advance_agreed" numeric(18, 2) DEFAULT '0' NOT NULL,
	"terms" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"billed_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"bill_count" integer DEFAULT 0 NOT NULL,
	"advance_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"advance_recovered" numeric(18, 2) DEFAULT '0' NOT NULL,
	"retention_held" numeric(18, 2) DEFAULT '0' NOT NULL,
	"security_held" numeric(18, 2) DEFAULT '0' NOT NULL,
	"approved_on" date,
	"completed_on" date,
	"closed_on" date,
	"release_voucher_id" uuid,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "pur_work_orders_status_check" CHECK ("status" in ('draft','pending_approval','approved','completed','closed','cancelled')),
	CONSTRAINT "pur_work_orders_dates_check" CHECK ("end_date" IS NULL OR "start_date" IS NULL OR "end_date" >= "start_date"),
	CONSTRAINT "pur_work_orders_pct_check" CHECK ("retention_pct" BETWEEN 0 AND 100 AND "security_pct" BETWEEN 0 AND 100 AND "advance_recovery_pct" BETWEEN 0 AND 100 AND "retention_pct" + "security_pct" <= 100),
	CONSTRAINT "pur_work_orders_money_check" CHECK ("advance_agreed" >= 0 AND "total" >= 0 AND "billed_total" >= 0 AND "bill_count" >= 0 AND "retention_held" >= 0 AND "security_held" >= 0 AND "advance_recovered" >= 0 AND "advance_paid" >= "advance_recovered" AND "advance_paid" <= "advance_agreed")
);
--> statement-breakpoint
ALTER TABLE "pur_work_orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_work_orders" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_work_orders_doc_uq" ON "pur_work_orders" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "pur_work_orders_contractor_idx" ON "pur_work_orders" USING btree ("company_id","contractor_id");--> statement-breakpoint
CREATE INDEX "pur_work_orders_cc_idx" ON "pur_work_orders" USING btree ("company_id","cost_center_id");--> statement-breakpoint

-- The BOQ: items of work with unit, quantity and rate. `billed_*` is what posted running bills
-- took (cumulative measured quantity and its value).
CREATE TABLE "pur_work_order_lines" (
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
	"work_order_id" uuid NOT NULL REFERENCES "pur_work_orders"("id") ON DELETE cascade,
	"boq_code" text,
	"description" text NOT NULL,
	"uom_id" uuid NOT NULL REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"rate" numeric(18, 4) NOT NULL,
	"amount" numeric(18, 2),
	"billed_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"billed_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"note" text,
	CONSTRAINT "pur_work_order_lines_qty_check" CHECK ("qty" > 0 AND "rate" >= 0 AND "billed_qty" >= 0 AND "billed_value" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_work_order_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_work_order_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_work_order_lines_wo_idx" ON "pur_work_order_lines" USING btree ("work_order_id");--> statement-breakpoint

-- Money advanced to the contractor against an approved work order (mobilisation advance), paid
-- from a cash or bank account; running bills recover it.
CREATE TABLE "pur_contractor_advances" (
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
	"advance_date" date NOT NULL,
	"work_order_id" uuid NOT NULL REFERENCES "pur_work_orders"("id") ON DELETE restrict,
	"contractor_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"pay_from_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"reference_no" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "pur_contractor_advances_status_check" CHECK ("status" in ('draft','posted','cancelled')),
	CONSTRAINT "pur_contractor_advances_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "pur_contractor_advances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_contractor_advances" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_contractor_advances_doc_uq" ON "pur_contractor_advances" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "pur_contractor_advances_wo_idx" ON "pur_contractor_advances" USING btree ("work_order_id");--> statement-breakpoint

-- Running (RA) bills: the work measured to date against the BOQ; `bill_no` numbers a work
-- order's bills 1, 2, 3… Deduction rates are the work order's (VDS / TDS from the withholding
-- provider); amounts are this bill's.
CREATE TABLE "pur_running_bills" (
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
	"bill_no" integer,
	"bill_date" date NOT NULL,
	"work_order_id" uuid NOT NULL REFERENCES "pur_work_orders"("id") ON DELETE restrict,
	"contractor_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"period_from" date,
	"contractor_ref" text,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"previous_gross" numeric(18, 2) DEFAULT '0' NOT NULL,
	"gross" numeric(18, 2) DEFAULT '0' NOT NULL,
	"retention_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"retention" numeric(18, 2) DEFAULT '0' NOT NULL,
	"security_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"security" numeric(18, 2) DEFAULT '0' NOT NULL,
	"advance_recovery_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"advance_recovery" numeric(18, 2) DEFAULT '0' NOT NULL,
	"vds_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"vds" numeric(18, 2) DEFAULT '0' NOT NULL,
	"tds_pct" numeric(5, 2) DEFAULT '0' NOT NULL,
	"tds" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net_payable" numeric(18, 2) DEFAULT '0' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "pur_running_bills_status_check" CHECK ("status" in ('draft','pending_approval','posted','cancelled')),
	CONSTRAINT "pur_running_bills_dates_check" CHECK ("period_from" IS NULL OR "period_from" <= "bill_date"),
	CONSTRAINT "pur_running_bills_money_check" CHECK ("gross" >= 0 AND "previous_gross" >= 0 AND "retention" >= 0 AND "security" >= 0 AND "advance_recovery" >= 0 AND "vds" >= 0 AND "tds" >= 0 AND "net_payable" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_running_bills" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_running_bills" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pur_running_bills_doc_uq" ON "pur_running_bills" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "pur_running_bills_no_uq" ON "pur_running_bills" USING btree ("work_order_id","bill_no") WHERE "bill_no" is not null AND "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pur_running_bills_wo_idx" ON "pur_running_bills" USING btree ("work_order_id");--> statement-breakpoint

-- A running bill line per BOQ line: `previous_qty` is what earlier bills took (system),
-- `cumulative_qty` the quantity measured to date (entered); this bill takes the difference.
CREATE TABLE "pur_running_bill_lines" (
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
	"running_bill_id" uuid NOT NULL REFERENCES "pur_running_bills"("id") ON DELETE cascade,
	"work_order_line_id" uuid NOT NULL REFERENCES "pur_work_order_lines"("id") ON DELETE restrict,
	"description" text,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"boq_qty" numeric(18, 4),
	"rate" numeric(18, 4),
	"previous_qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"cumulative_qty" numeric(18, 4) NOT NULL,
	"this_qty" numeric(18, 4),
	"amount" numeric(18, 2),
	"note" text,
	CONSTRAINT "pur_running_bill_lines_qty_check" CHECK ("cumulative_qty" >= 0 AND "previous_qty" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pur_running_bill_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pur_running_bill_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pur_running_bill_lines_bill_idx" ON "pur_running_bill_lines" USING btree ("running_bill_id");--> statement-breakpoint
CREATE INDEX "pur_running_bill_lines_wo_line_idx" ON "pur_running_bill_lines" USING btree ("work_order_line_id");
