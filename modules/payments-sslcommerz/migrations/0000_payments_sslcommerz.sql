-- Payments — SSLCommerz P8-04, P8-05 (08-MODULES/reports-bd-payments.md C): the company's gateway
-- set-up (store password sealed, never returned), payment links for a sale's dues (only the token's
-- hash is kept), gateway transactions (tran_id unique: a repeated IPN finds the same row; validated
-- with the gateway before money is received), and settlements imported from the gateway's report
-- (Dr bank, Dr charges / Cr gateway clearing).

-- The company's SSLCommerz store. `public_url` is this ERP's address the gateway calls back on.
CREATE TABLE "pay_gateways" (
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
	"gateway" text DEFAULT 'sslcommerz' NOT NULL,
	"mode" text DEFAULT 'sandbox' NOT NULL,
	"store_id" text,
	"secrets_enc" text,
	"public_url" text,
	"clearing_account_id" uuid REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"charges_account_id" uuid REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"link_valid_days" integer DEFAULT 7 NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"tested_at" timestamp with time zone,
	"test_result" text,
	CONSTRAINT "pay_gateways_mode_check" CHECK ("mode" in ('sandbox','live')),
	CONSTRAINT "pay_gateways_gateway_check" CHECK ("gateway" in ('sslcommerz')),
	CONSTRAINT "pay_gateways_days_check" CHECK ("link_valid_days" BETWEEN 1 AND 90)
);
--> statement-breakpoint
ALTER TABLE "pay_gateways" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_gateways" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pay_gateways_company_uq" ON "pay_gateways" USING btree ("company_id","gateway") WHERE "deleted_at" is null;--> statement-breakpoint

-- A payment link for a booking's or sale's dues: what is due when paid, or a fixed amount.
CREATE TABLE "pay_links" (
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
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"sale_id" uuid,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"doc_no" text,
	"unit_code" text,
	"amount_kind" text DEFAULT 'due_now' NOT NULL,
	"amount" numeric(18, 2),
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"sent_to" text,
	"sent_at" timestamp with time zone,
	"paid_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"paid_at" timestamp with time zone,
	"cancel_reason" text,
	"note" text,
	CONSTRAINT "pay_links_kind_check" CHECK ("amount_kind" in ('due_now','fixed')),
	CONSTRAINT "pay_links_amount_check" CHECK (("amount_kind" = 'fixed') = ("amount" IS NOT NULL) AND ("amount" IS NULL OR "amount" > 0)),
	CONSTRAINT "pay_links_status_check" CHECK ("status" in ('active','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "pay_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_links" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pay_links_token_uq" ON "pay_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "pay_links_booking_idx" ON "pay_links" USING btree ("company_id","booking_id");--> statement-breakpoint

-- A payment attempt at the gateway. Valid only after the gateway's validation API says so with
-- the same amount and currency; then the money receipt is made (once) and kept here.
CREATE TABLE "pay_transactions" (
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
	"link_id" uuid REFERENCES "pay_links"("id") ON DELETE restrict,
	"gateway_id" uuid NOT NULL REFERENCES "pay_gateways"("id") ON DELETE restrict,
	"booking_id" uuid NOT NULL REFERENCES "re_bookings"("id") ON DELETE restrict,
	"party_id" uuid,
	"tran_id" text NOT NULL,
	"mode" text NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"currency" text DEFAULT 'BDT' NOT NULL,
	"status" text DEFAULT 'initiated' NOT NULL,
	"session_key" text,
	"val_id" text,
	"bank_tran_id" text,
	"card_type" text,
	"card_brand" text,
	"store_amount" numeric(18, 2),
	"risk_level" integer,
	"risk_title" text,
	"tran_date" text,
	"validated_at" timestamp with time zone,
	"ipn_count" integer DEFAULT 0 NOT NULL,
	"collection_id" uuid,
	"collection_no" text,
	"settlement_id" uuid,
	"fee" numeric(18, 2),
	"error" text,
	"raw" jsonb,
	CONSTRAINT "pay_transactions_status_check" CHECK ("status" in ('initiated','valid','failed','cancelled','expired','review')),
	CONSTRAINT "pay_transactions_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "pay_transactions_mode_check" CHECK ("mode" in ('sandbox','live'))
);
--> statement-breakpoint
ALTER TABLE "pay_transactions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_transactions" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pay_transactions_tran_uq" ON "pay_transactions" USING btree ("tran_id");--> statement-breakpoint
CREATE INDEX "pay_transactions_link_idx" ON "pay_transactions" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX "pay_transactions_status_idx" ON "pay_transactions" USING btree ("company_id","status","created_at");--> statement-breakpoint

-- A settlement from the gateway's report: what it paid into the bank for valid transactions, less
-- its charges. Posted Dr bank (net), Dr gateway charges (fee) / Cr gateway clearing (gross).
CREATE TABLE "pay_settlements" (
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
	"settlement_date" date NOT NULL,
	"bank_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"file_name" text,
	"reference" text,
	"gross" numeric(18, 2) DEFAULT '0' NOT NULL,
	"fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'posted' NOT NULL,
	"voucher_id" uuid,
	"cancelled_on" date,
	"cancel_reason" text,
	"note" text,
	CONSTRAINT "pay_settlements_status_check" CHECK ("status" in ('posted','cancelled')),
	CONSTRAINT "pay_settlements_amounts_check" CHECK ("gross" >= 0 AND "fee" >= 0 AND "net" >= 0)
);
--> statement-breakpoint
ALTER TABLE "pay_settlements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_settlements" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "pay_settlements_doc_uq" ON "pay_settlements" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint

-- A transaction a settlement paid out (each valid transaction settled once while the settlement stands).
CREATE TABLE "pay_settlement_lines" (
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
	"settlement_id" uuid NOT NULL REFERENCES "pay_settlements"("id") ON DELETE cascade,
	"transaction_id" uuid NOT NULL REFERENCES "pay_transactions"("id") ON DELETE restrict,
	"tran_id" text NOT NULL,
	"gross" numeric(18, 2) DEFAULT '0' NOT NULL,
	"fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"net" numeric(18, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "pay_settlement_lines_amounts_check" CHECK ("gross" > 0 AND "fee" >= 0 AND "net" >= 0 AND "fee" + "net" = "gross")
);
--> statement-breakpoint
ALTER TABLE "pay_settlement_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_settlement_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "pay_settlement_lines_settlement_idx" ON "pay_settlement_lines" USING btree ("settlement_id");--> statement-breakpoint
CREATE INDEX "pay_settlement_lines_transaction_idx" ON "pay_settlement_lines" USING btree ("transaction_id");
