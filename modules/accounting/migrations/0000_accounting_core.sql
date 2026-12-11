-- accounting 0000 (P4-01, P4-02, P4-06): chart of accounts, fiscal years and periods, vouchers,
-- the ledger and account mappings (docs/06 §4, 08-MODULES/accounting.md). Integrity in the
-- database, not only in the service (06 §4):
--   - ledger entries are insert-only (no UPDATE / DELETE / TRUNCATE, even for the owner);
--   - every voucher's ledger balances (deferred constraint trigger, checked at commit);
--   - nothing posts into a locked period, a closed fiscal year or a date outside any period;
--   - a posted voucher is immutable: only `status` → reversed (+ reversed_by / reversed_at);
--     its lines can't change; posted vouchers can't be deleted.
CREATE TABLE "acc_accounts" (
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
	"account_type" text NOT NULL,
	"parent_id" uuid REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"is_group" boolean DEFAULT false NOT NULL,
	"control" text DEFAULT 'none' NOT NULL,
	"cash_bank" text DEFAULT 'none' NOT NULL,
	"requires_cost_center" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "acc_accounts_type_check" CHECK ("account_type" in ('asset','liability','equity','income','expense')),
	CONSTRAINT "acc_accounts_control_check" CHECK ("control" in ('none','receivable','payable','advance')),
	CONSTRAINT "acc_accounts_cash_bank_check" CHECK ("cash_bank" in ('none','cash','bank'))
);
--> statement-breakpoint
ALTER TABLE "acc_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_accounts" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_accounts_company_idx" ON "acc_accounts" USING btree ("company_id");--> statement-breakpoint
CREATE UNIQUE INDEX "acc_accounts_code_uq" ON "acc_accounts" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "acc_accounts_parent_idx" ON "acc_accounts" USING btree ("parent_id");--> statement-breakpoint

CREATE TABLE "acc_fiscal_years" (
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
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	CONSTRAINT "acc_fiscal_years_status_check" CHECK ("status" in ('open','closed')),
	CONSTRAINT "acc_fiscal_years_dates_check" CHECK ("end_date" > "start_date")
);
--> statement-breakpoint
ALTER TABLE "acc_fiscal_years" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_fiscal_years" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_fiscal_years_start_uq" ON "acc_fiscal_years" USING btree ("company_id","start_date") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "acc_periods" (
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
	"period_no" smallint NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"locked_at" timestamp with time zone,
	"locked_by" uuid,
	CONSTRAINT "acc_periods_dates_check" CHECK ("end_date" >= "start_date")
);
--> statement-breakpoint
ALTER TABLE "acc_periods" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_periods" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_periods_no_uq" ON "acc_periods" USING btree ("fiscal_year_id","period_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "acc_periods_company_dates_idx" ON "acc_periods" USING btree ("company_id","start_date","end_date");--> statement-breakpoint

CREATE TABLE "acc_vouchers" (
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
	"voucher_type" text NOT NULL,
	"posting_date" date NOT NULL,
	"narration" text,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"currency" char(3) DEFAULT 'BDT' NOT NULL,
	"exchange_rate" numeric(18, 6) DEFAULT 1 NOT NULL,
	"amount" numeric(18, 2) DEFAULT 0 NOT NULL,
	"total_debit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"total_credit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"source_entity" text,
	"source_id" uuid,
	"reversal_of" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"reversed_by" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"reversed_at" timestamp with time zone,
	"posted_at" timestamp with time zone,
	"posted_by" uuid,
	CONSTRAINT "acc_vouchers_type_check" CHECK ("voucher_type" in ('journal','payment','receipt','contra','debit_note','credit_note','opening')),
	CONSTRAINT "acc_vouchers_status_check" CHECK ("status" in ('draft','approved','posted','reversed')),
	CONSTRAINT "acc_vouchers_rate_check" CHECK ("exchange_rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "acc_vouchers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_vouchers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_vouchers_company_date_idx" ON "acc_vouchers" USING btree ("company_id","posting_date");--> statement-breakpoint
CREATE UNIQUE INDEX "acc_vouchers_doc_no_uq" ON "acc_vouchers" USING btree ("company_id","doc_no") WHERE "doc_no" is not null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "acc_vouchers_source_idx" ON "acc_vouchers" USING btree ("source_entity","source_id");--> statement-breakpoint

CREATE TABLE "acc_voucher_lines" (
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
	"voucher_id" uuid NOT NULL REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"line_no" integer DEFAULT 0 NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"debit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"credit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"narration" text,
	"cheque_no" text,
	"cheque_date" date,
	CONSTRAINT "acc_voucher_lines_amounts_check" CHECK ("debit" >= 0 and "credit" >= 0)
);
--> statement-breakpoint
ALTER TABLE "acc_voucher_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_voucher_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_voucher_lines_voucher_idx" ON "acc_voucher_lines" USING btree ("voucher_id","line_no");--> statement-breakpoint

CREATE TABLE "acc_ledger_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"voucher_id" uuid NOT NULL REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"line_no" integer NOT NULL,
	"doc_no" text NOT NULL,
	"voucher_type" text NOT NULL,
	"posting_date" date NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"currency" char(3) NOT NULL,
	"debit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"credit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"base_debit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"base_credit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"narration" text,
	"source_entity" text,
	"source_id" uuid,
	CONSTRAINT "acc_ledger_amounts_check" CHECK ("debit" >= 0 and "credit" >= 0 and ("debit" = 0 or "credit" = 0))
);
--> statement-breakpoint
ALTER TABLE "acc_ledger_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_ledger_entries" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_ledger_account_date_idx" ON "acc_ledger_entries" USING btree ("tenant_id","company_id","account_id","posting_date");--> statement-breakpoint
CREATE INDEX "acc_ledger_party_date_idx" ON "acc_ledger_entries" USING btree ("party_id","posting_date");--> statement-breakpoint
CREATE INDEX "acc_ledger_cost_center_idx" ON "acc_ledger_entries" USING btree ("cost_center_id");--> statement-breakpoint
CREATE INDEX "acc_ledger_voucher_idx" ON "acc_ledger_entries" USING btree ("voucher_id");--> statement-breakpoint

CREATE TABLE "acc_account_mappings" (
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
	"mapping_key" text NOT NULL,
	"account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"note" text
);
--> statement-breakpoint
ALTER TABLE "acc_account_mappings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_account_mappings" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_account_mappings_key_uq" ON "acc_account_mappings" USING btree ("company_id","mapping_key") WHERE "deleted_at" is null;--> statement-breakpoint

-- ---------------------------------------------------------------- integrity triggers
CREATE FUNCTION acc_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'acc_ledger_entries are immutable: post a reversing voucher instead'
    USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_ledger_no_update BEFORE UPDATE OR DELETE ON acc_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION acc_ledger_immutable();
--> statement-breakpoint
CREATE TRIGGER acc_ledger_no_truncate BEFORE TRUNCATE ON acc_ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION acc_ledger_immutable();
--> statement-breakpoint

-- Posting date must fall in an open period of an open fiscal year of the entry's company.
CREATE FUNCTION acc_ledger_period_open() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  p record;
BEGIN
  SELECT pr.locked, fy.status INTO p
    FROM acc_periods pr JOIN acc_fiscal_years fy ON fy.id = pr.fiscal_year_id
   WHERE pr.company_id = NEW.company_id AND pr.deleted_at IS NULL AND fy.deleted_at IS NULL
     AND NEW.posting_date BETWEEN pr.start_date AND pr.end_date
   LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No accounting period covers %', NEW.posting_date USING ERRCODE = 'check_violation';
  END IF;
  IF p.locked OR p.status <> 'open' THEN
    RAISE EXCEPTION 'The accounting period of % is locked', NEW.posting_date USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_ledger_period_check BEFORE INSERT ON acc_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION acc_ledger_period_open();
--> statement-breakpoint

-- Debits equal credits per voucher, checked at commit (a voucher's rows go in one transaction).
CREATE FUNCTION acc_ledger_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d numeric;
  c numeric;
  bd numeric;
  bc numeric;
BEGIN
  SELECT coalesce(sum(debit), 0), coalesce(sum(credit), 0), coalesce(sum(base_debit), 0), coalesce(sum(base_credit), 0)
    INTO d, c, bd, bc
    FROM acc_ledger_entries WHERE voucher_id = NEW.voucher_id;
  IF d <> c OR bd <> bc THEN
    RAISE EXCEPTION 'Voucher % does not balance (debit %, credit %)', NEW.voucher_id, d, c
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER acc_ledger_balance_check AFTER INSERT ON acc_ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION acc_ledger_balanced();
--> statement-breakpoint

-- Posted vouchers: only the move to `reversed` (and who/when) may change; never deleted.
CREATE FUNCTION acc_voucher_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.posted_at IS NOT NULL THEN
      RAISE EXCEPTION 'Posted voucher % cannot be deleted', OLD.doc_no USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.posted_at IS NOT NULL THEN
    IF NEW.status NOT IN (OLD.status, 'reversed')
       OR ROW(NEW.company_id, NEW.doc_no, NEW.voucher_type, NEW.posting_date, NEW.narration, NEW.party_id,
              NEW.currency, NEW.exchange_rate, NEW.amount, NEW.total_debit, NEW.total_credit,
              NEW.source_entity, NEW.source_id, NEW.reversal_of, NEW.posted_at, NEW.posted_by,
              NEW.deleted_at, NEW.cf)
          IS DISTINCT FROM
          ROW(OLD.company_id, OLD.doc_no, OLD.voucher_type, OLD.posting_date, OLD.narration, OLD.party_id,
              OLD.currency, OLD.exchange_rate, OLD.amount, OLD.total_debit, OLD.total_credit,
              OLD.source_entity, OLD.source_id, OLD.reversal_of, OLD.posted_at, OLD.posted_by,
              OLD.deleted_at, OLD.cf)
    THEN
      RAISE EXCEPTION 'Posted voucher % is immutable: reverse it instead', OLD.doc_no
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_voucher_immutable BEFORE UPDATE OR DELETE ON acc_vouchers
  FOR EACH ROW EXECUTE FUNCTION acc_voucher_immutable();
--> statement-breakpoint

CREATE FUNCTION acc_voucher_line_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  vid uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.voucher_id ELSE NEW.voucher_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM acc_vouchers WHERE id = vid AND posted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Lines of a posted voucher are immutable' USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_voucher_line_immutable BEFORE INSERT OR UPDATE OR DELETE ON acc_voucher_lines
  FOR EACH ROW EXECUTE FUNCTION acc_voucher_line_immutable();
