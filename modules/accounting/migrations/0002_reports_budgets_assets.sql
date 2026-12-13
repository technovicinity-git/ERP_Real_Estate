-- accounting 0002 (P4-07, P4-08): cash-flow class on accounts (indirect cash flow), report
-- views for the report builder, budgets (account x cost centre x month) with a check mode,
-- fixed assets with monthly depreciation runs. Year-end close needs no table: the closing
-- voucher has source_entity 'acc.year_end' and the fiscal year becomes 'closed'.
ALTER TABLE "acc_accounts" ADD COLUMN "cash_flow" text DEFAULT 'operating' NOT NULL;--> statement-breakpoint
ALTER TABLE "acc_accounts" ADD CONSTRAINT "acc_accounts_cash_flow_check" CHECK ("cash_flow" in ('operating','investing','financing'));--> statement-breakpoint
-- Existing charts: equity is financing; the Real Estate BD template's long-term assets are
-- investing and its loans financing (the client can re-class any account).
UPDATE "acc_accounts" SET "cash_flow" = 'financing' WHERE "account_type" = 'equity' OR "code" in ('2140','2201','2202');--> statement-breakpoint
UPDATE "acc_accounts" SET "cash_flow" = 'investing' WHERE "code" in ('1201','1211','1212','1213','1214','1220');--> statement-breakpoint
ALTER TABLE "acc_fiscal_years" ADD COLUMN "closing_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "acc_fiscal_years" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "acc_fiscal_years" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
CREATE INDEX "acc_ledger_company_date_idx" ON "acc_ledger_entries" USING btree ("company_id","posting_date");--> statement-breakpoint

CREATE TABLE "acc_budgets" (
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
	"fiscal_year_id" uuid NOT NULL REFERENCES "acc_fiscal_years"("id") ON DELETE restrict,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"check_mode" text DEFAULT 'warn' NOT NULL,
	"total" numeric(18, 2) DEFAULT 0 NOT NULL,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	CONSTRAINT "acc_budgets_status_check" CHECK ("status" in ('draft','approved')),
	CONSTRAINT "acc_budgets_check_mode_check" CHECK ("check_mode" in ('none','warn','block'))
);
--> statement-breakpoint
ALTER TABLE "acc_budgets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_budgets" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- One approved budget per fiscal year is the approve hook's rule (it locks the fiscal year row
-- and answers with a clear message; the workflow writes the state before its hook runs).
CREATE INDEX "acc_budgets_year_idx" ON "acc_budgets" USING btree ("company_id","fiscal_year_id");--> statement-breakpoint

CREATE TABLE "acc_budget_lines" (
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
	"budget_id" uuid NOT NULL REFERENCES "acc_budgets"("id") ON DELETE restrict,
	"line_no" integer DEFAULT 0 NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"annual" numeric(18, 2) DEFAULT 0 NOT NULL,
	"m01" numeric(18, 2),
	"m02" numeric(18, 2),
	"m03" numeric(18, 2),
	"m04" numeric(18, 2),
	"m05" numeric(18, 2),
	"m06" numeric(18, 2),
	"m07" numeric(18, 2),
	"m08" numeric(18, 2),
	"m09" numeric(18, 2),
	"m10" numeric(18, 2),
	"m11" numeric(18, 2),
	"m12" numeric(18, 2),
	CONSTRAINT "acc_budget_lines_annual_check" CHECK ("annual" >= 0)
);
--> statement-breakpoint
ALTER TABLE "acc_budget_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_budget_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_budget_lines_budget_idx" ON "acc_budget_lines" USING btree ("budget_id","account_id");--> statement-breakpoint

CREATE TABLE "acc_assets" (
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
	"category" text,
	"location" text,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"asset_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"accum_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"expense_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"acquired_on" date NOT NULL,
	"depreciate_from" date NOT NULL,
	"cost" numeric(18, 2) NOT NULL,
	"salvage_value" numeric(18, 2) DEFAULT 0 NOT NULL,
	"method" text DEFAULT 'straight_line' NOT NULL,
	"useful_life_months" integer,
	"rate_percent" numeric(7, 4),
	"opening_depreciation" numeric(18, 2) DEFAULT 0 NOT NULL,
	"accumulated_depreciation" numeric(18, 2) DEFAULT 0 NOT NULL,
	"depreciated_to" date,
	"status" text DEFAULT 'active' NOT NULL,
	"disposed_on" date,
	"disposal_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	CONSTRAINT "acc_assets_method_check" CHECK ("method" in ('straight_line','reducing_balance')),
	CONSTRAINT "acc_assets_status_check" CHECK ("status" in ('active','fully_depreciated','disposed')),
	CONSTRAINT "acc_assets_amounts_check" CHECK ("cost" > 0 and "salvage_value" >= 0 and "salvage_value" < "cost" and "opening_depreciation" >= 0 and "accumulated_depreciation" >= 0)
);
--> statement-breakpoint
ALTER TABLE "acc_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_assets" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_assets_code_uq" ON "acc_assets" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "acc_depreciation_runs" (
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
	"period_month" date NOT NULL,
	"voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"asset_count" integer NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"trigger" text NOT NULL,
	CONSTRAINT "acc_depreciation_runs_month_check" CHECK (extract(day from "period_month") = 1)
);
--> statement-breakpoint
ALTER TABLE "acc_depreciation_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_depreciation_runs" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
-- One run per company and month: the job and "Run now" can't post twice.
CREATE UNIQUE INDEX "acc_depreciation_runs_month_uq" ON "acc_depreciation_runs" USING btree ("company_id","period_month") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "acc_depreciation_lines" (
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
	"run_id" uuid NOT NULL REFERENCES "acc_depreciation_runs"("id") ON DELETE restrict,
	"asset_id" uuid NOT NULL REFERENCES "acc_assets"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "acc_depreciation_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_depreciation_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_depreciation_lines_asset_idx" ON "acc_depreciation_lines" USING btree ("asset_id");--> statement-breakpoint

-- Report builder sources (vendor views; security_invoker keeps RLS of the reader).
CREATE VIEW "rpt_acc_ledger" WITH (security_invoker = true) AS
SELECT le.id, le.tenant_id, le.company_id, le.posting_date, le.doc_no, le.voucher_type,
       le.voucher_id, le.line_no, a.code AS account_code, a.name AS account_name,
       a.account_type, p.name AS party_name, cc.code AS cost_center_code,
       cc.name AS cost_center_name, le.currency, le.debit, le.credit, le.base_debit,
       le.base_credit, le.base_debit - le.base_credit AS net, le.narration, le.source_entity
  FROM acc_ledger_entries le
  JOIN acc_accounts a ON a.id = le.account_id
  LEFT JOIN parties p ON p.id = le.party_id
  LEFT JOIN cost_centers cc ON cc.id = le.cost_center_id;
--> statement-breakpoint
CREATE VIEW "rpt_acc_cheques" WITH (security_invoker = true) AS
SELECT c.id, c.tenant_id, c.company_id, c.direction, c.mode, c.status, c.cheque_no,
       c.cheque_date, c.amount, p.name AS party_name, c.drawer_bank, b.bank_name,
       b.account_no AS bank_account_no, c.received_on, c.cleared_on, c.bounced_on,
       c.cancelled_on, c.reason
  FROM acc_cheques c
  LEFT JOIN parties p ON p.id = c.party_id
  LEFT JOIN acc_bank_accounts b ON b.id = c.bank_account_id
 WHERE c.deleted_at IS NULL;
--> statement-breakpoint
GRANT SELECT ON "rpt_acc_ledger", "rpt_acc_cheques" TO "nexus_app";
