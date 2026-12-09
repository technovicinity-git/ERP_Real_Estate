-- BD compliance P8-01, P8-03 (08-MODULES/reports-bd-payments.md B): VAT rates (standard, reduced,
-- zero, exempt and property VAT by kind, size and district — vendor data the client may edit),
-- VDS / TDS rates by service code with amount slabs, suppliers' tax profiles, the register of what
-- was withheld from suppliers' bills (written in the same transaction as the bill is posted),
-- treasury challan deposits (Dr VDS / TDS payable, Cr cash or bank) and the certificates issued.

-- A VAT rate. `property` rates apply to apartment, plot and commercial sales by size (sft,
-- inclusive bounds) and, when given, the project's district (comma separated); the most specific wins.
CREATE TABLE "bd_vat_rates" (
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
	"name_bn" text,
	"kind" text NOT NULL,
	"rate" numeric(5, 2) NOT NULL,
	"property_kind" text,
	"area_from" numeric(18, 4),
	"area_to" numeric(18, 4),
	"districts" text,
	"valid_from" date,
	"valid_to" date,
	"active" boolean DEFAULT true NOT NULL,
	"note" text,
	CONSTRAINT "bd_vat_rates_kind_check" CHECK ("kind" in ('standard','reduced','zero','exempt','property')),
	CONSTRAINT "bd_vat_rates_rate_check" CHECK ("rate" BETWEEN 0 AND 100),
	CONSTRAINT "bd_vat_rates_property_check" CHECK (("kind" = 'property') = ("property_kind" IS NOT NULL) AND ("property_kind" IS NULL OR "property_kind" in ('apartment','plot','commercial','parking'))),
	CONSTRAINT "bd_vat_rates_area_check" CHECK ("area_from" IS NULL OR "area_to" IS NULL OR "area_to" >= "area_from"),
	CONSTRAINT "bd_vat_rates_dates_check" CHECK ("valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" >= "valid_from")
);
--> statement-breakpoint
ALTER TABLE "bd_vat_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_vat_rates" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "bd_vat_rates_code_uq" ON "bd_vat_rates" USING btree ("company_id",lower("code")) WHERE "deleted_at" is null;--> statement-breakpoint

-- A VDS or TDS rate by service code (% of the value before VAT). TDS may step by the bill's amount
-- (slabs) and be higher for a payee without a TIN; below `min_amount` nothing is withheld. A default
-- rate is used for goods or services of suppliers without a profile.
CREATE TABLE "bd_withholding_rates" (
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
	"kind" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"applies_to" text DEFAULT 'both' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"rate" numeric(5, 2) NOT NULL,
	"rate_no_tin" numeric(5, 2),
	"min_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"active" boolean DEFAULT true NOT NULL,
	"slab_count" integer DEFAULT 0 NOT NULL,
	"note" text,
	CONSTRAINT "bd_withholding_rates_kind_check" CHECK ("kind" in ('vds','tds')),
	CONSTRAINT "bd_withholding_rates_applies_check" CHECK ("applies_to" in ('goods','services','both')),
	CONSTRAINT "bd_withholding_rates_rate_check" CHECK ("rate" BETWEEN 0 AND 100 AND ("rate_no_tin" IS NULL OR "rate_no_tin" BETWEEN 0 AND 100) AND "min_amount" >= 0),
	CONSTRAINT "bd_withholding_rates_dates_check" CHECK ("valid_to" IS NULL OR "valid_from" IS NULL OR "valid_to" >= "valid_from")
);
--> statement-breakpoint
ALTER TABLE "bd_withholding_rates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_withholding_rates" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "bd_withholding_rates_code_uq" ON "bd_withholding_rates" USING btree ("company_id","kind",lower("code")) WHERE "deleted_at" is null;--> statement-breakpoint

-- A TDS step: bills from `amount_from` up to `amount_to` (empty = no limit) are withheld at `rate`.
CREATE TABLE "bd_withholding_slabs" (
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
	"rate_id" uuid NOT NULL REFERENCES "bd_withholding_rates"("id") ON DELETE cascade,
	"amount_from" numeric(18, 2) DEFAULT '0' NOT NULL,
	"amount_to" numeric(18, 2),
	"rate" numeric(5, 2) NOT NULL,
	CONSTRAINT "bd_withholding_slabs_slab_check" CHECK ("amount_from" >= 0 AND ("amount_to" IS NULL OR "amount_to" > "amount_from") AND "rate" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "bd_withholding_slabs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_withholding_slabs" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "bd_withholding_slabs_rate_idx" ON "bd_withholding_slabs" USING btree ("rate_id");--> statement-breakpoint

-- A supplier's or contractor's tax profile: the VDS and TDS rates their bills use, or exempt.
CREATE TABLE "bd_party_tax_profiles" (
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
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"vds_rate_id" uuid REFERENCES "bd_withholding_rates"("id") ON DELETE restrict,
	"tds_rate_id" uuid REFERENCES "bd_withholding_rates"("id") ON DELETE restrict,
	"vds_exempt" boolean DEFAULT false NOT NULL,
	"tds_exempt" boolean DEFAULT false NOT NULL,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "bd_party_tax_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_party_tax_profiles" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "bd_party_tax_profiles_party_uq" ON "bd_party_tax_profiles" USING btree ("company_id","party_id") WHERE "deleted_at" is null;--> statement-breakpoint

-- What was withheld from a supplier on a posted document (purchase bill, contractor running bill):
-- one row per kind, cancelled with the document. Deposited by a challan, certified by a certificate.
CREATE TABLE "bd_withholdings" (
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
	"kind" text NOT NULL,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"source_entity" text NOT NULL,
	"source_id" uuid NOT NULL,
	"source_doc_no" text,
	"source_date" date NOT NULL,
	"base_amount" numeric(18, 2) NOT NULL,
	"rate" numeric(7, 4),
	"amount" numeric(18, 2) NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"deposit_id" uuid,
	"certificate_id" uuid,
	"cancelled_on" date,
	CONSTRAINT "bd_withholdings_kind_check" CHECK ("kind" in ('vds','tds')),
	CONSTRAINT "bd_withholdings_status_check" CHECK ("status" in ('open','deposited','cancelled')),
	CONSTRAINT "bd_withholdings_amount_check" CHECK ("amount" > 0 AND "base_amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "bd_withholdings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_withholdings" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "bd_withholdings_source_uq" ON "bd_withholdings" USING btree ("source_entity","source_id","kind") WHERE "status" <> 'cancelled' and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "bd_withholdings_open_idx" ON "bd_withholdings" USING btree ("company_id","kind","status","source_date");--> statement-breakpoint
CREATE INDEX "bd_withholdings_party_idx" ON "bd_withholdings" USING btree ("company_id","party_id","source_date");--> statement-breakpoint

-- A treasury challan depositing VDS or TDS: posted Dr the payable (per supplier) / Cr cash or bank.
CREATE TABLE "bd_tax_deposits" (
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
	"kind" text NOT NULL,
	"deposit_date" date NOT NULL,
	"period_from" date,
	"period_to" date,
	"challan_no" text,
	"challan_date" date,
	"bank_name" text,
	"account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	"note" text,
	CONSTRAINT "bd_tax_deposits_kind_check" CHECK ("kind" in ('vds','tds')),
	CONSTRAINT "bd_tax_deposits_status_check" CHECK ("status" in ('draft','posted','cancelled')),
	CONSTRAINT "bd_tax_deposits_period_check" CHECK ("period_to" IS NULL OR "period_from" IS NULL OR "period_to" >= "period_from")
);
--> statement-breakpoint
ALTER TABLE "bd_tax_deposits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_tax_deposits" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "bd_tax_deposits_doc_uq" ON "bd_tax_deposits" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "bd_tax_deposits_kind_idx" ON "bd_tax_deposits" USING btree ("company_id","kind","deposit_date");--> statement-breakpoint

-- A deduction a challan deposits (each deduction on one live challan).
CREATE TABLE "bd_tax_deposit_lines" (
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
	"deposit_id" uuid NOT NULL REFERENCES "bd_tax_deposits"("id") ON DELETE cascade,
	"withholding_id" uuid NOT NULL REFERENCES "bd_withholdings"("id") ON DELETE restrict,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"source_doc_no" text,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bd_tax_deposit_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_tax_deposit_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "bd_tax_deposit_lines_deposit_idx" ON "bd_tax_deposit_lines" USING btree ("deposit_id");--> statement-breakpoint
CREATE INDEX "bd_tax_deposit_lines_withholding_idx" ON "bd_tax_deposit_lines" USING btree ("withholding_id");--> statement-breakpoint

-- A certificate of VDS or TDS deducted, issued to one supplier for a period.
CREATE TABLE "bd_certificates" (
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
	"kind" text NOT NULL,
	"party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"issue_date" date NOT NULL,
	"period_from" date,
	"period_to" date,
	"base_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"line_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"issued_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	"note" text,
	CONSTRAINT "bd_certificates_kind_check" CHECK ("kind" in ('vds','tds')),
	CONSTRAINT "bd_certificates_status_check" CHECK ("status" in ('draft','issued','cancelled')),
	CONSTRAINT "bd_certificates_period_check" CHECK ("period_to" IS NULL OR "period_from" IS NULL OR "period_to" >= "period_from")
);
--> statement-breakpoint
ALTER TABLE "bd_certificates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_certificates" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "bd_certificates_doc_uq" ON "bd_certificates" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
CREATE INDEX "bd_certificates_party_idx" ON "bd_certificates" USING btree ("company_id","party_id","issue_date");--> statement-breakpoint

-- A deduction a certificate covers (each deduction on one live certificate).
CREATE TABLE "bd_certificate_lines" (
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
	"certificate_id" uuid NOT NULL REFERENCES "bd_certificates"("id") ON DELETE cascade,
	"withholding_id" uuid NOT NULL REFERENCES "bd_withholdings"("id") ON DELETE restrict,
	"source_doc_no" text,
	"source_date" date,
	"base_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bd_certificate_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "bd_certificate_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "bd_certificate_lines_certificate_idx" ON "bd_certificate_lines" USING btree ("certificate_id");--> statement-breakpoint
CREATE INDEX "bd_certificate_lines_withholding_idx" ON "bd_certificate_lines" USING btree ("withholding_id");--> statement-breakpoint

-- The register for reports (security_invoker: rows still pass RLS).
CREATE VIEW "rpt_bd_withholdings" WITH (security_invoker = true) AS
SELECT w.id, w.tenant_id, w.company_id, w.kind, w.source_entity, w.source_doc_no, w.source_date,
       w.party_id, p.code AS party_code, p.name AS party_name, p.tin AS party_tin, p.bin AS party_bin,
       w.base_amount, w.rate, w.amount, w.status,
       d.doc_no AS deposit_no, d.challan_no, d.deposit_date, c.doc_no AS certificate_no, c.issue_date AS certificate_date
  FROM bd_withholdings w
  JOIN parties p ON p.id = w.party_id
  LEFT JOIN bd_tax_deposits d ON d.id = w.deposit_id
  LEFT JOIN bd_certificates c ON c.id = w.certificate_id
 WHERE w.deleted_at IS NULL AND w.status <> 'cancelled';
--> statement-breakpoint
GRANT SELECT ON "rpt_bd_withholdings" TO "nexus_app";
--> statement-breakpoint
-- Deductions not yet deposited (the payable to the government).
CREATE VIEW "rpt_bd_withholdings_open" WITH (security_invoker = true) AS
SELECT * FROM rpt_bd_withholdings WHERE status = 'open';
--> statement-breakpoint
GRANT SELECT ON "rpt_bd_withholdings_open" TO "nexus_app";
