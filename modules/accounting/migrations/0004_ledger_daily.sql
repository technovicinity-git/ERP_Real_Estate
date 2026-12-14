-- accounting 0004 (P9-09): daily ledger totals for the balance reports, and voucher search
-- indexes. Trial balance, P&L, balance sheet and budget vs actual summed every ledger row up to
-- the report date — about 1.4 s on 10M rows and three CPU cores per run. They now sum one row
-- per book, account, cost centre and day instead (a few thousand rows a year per account). The
-- ledger is immutable (corrections are reversing entries), so an insert trigger keeps the totals
-- exact; they are a derived table (no id/version/audit columns, never written by the app).
CREATE TABLE "acc_ledger_daily" (
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"account_id" uuid NOT NULL REFERENCES "public"."acc_accounts"("id") ON DELETE restrict,
	"cost_center_id" uuid,
	"posting_date" date NOT NULL,
	"year_end" boolean NOT NULL,
	"base_debit" numeric(18, 2) NOT NULL DEFAULT 0,
	"base_credit" numeric(18, 2) NOT NULL DEFAULT 0,
	"entries" integer NOT NULL DEFAULT 0
);
--> statement-breakpoint
ALTER TABLE "acc_ledger_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_ledger_daily" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_ledger_daily_key" ON "acc_ledger_daily" USING btree ("company_id","account_id","posting_date","cost_center_id","year_end") NULLS NOT DISTINCT;--> statement-breakpoint
CREATE INDEX "acc_ledger_daily_date_idx" ON "acc_ledger_daily" USING btree ("company_id","posting_date");--> statement-breakpoint
-- Totals of the rows one INSERT statement added (a voucher posts all its lines in one).
-- Locks are taken in key order, so two postings to the same accounts never deadlock.
CREATE FUNCTION acc_ledger_daily_add() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO acc_ledger_daily AS d (tenant_id, company_id, account_id, cost_center_id,
                                     posting_date, year_end, base_debit, base_credit, entries)
  SELECT n.tenant_id, n.company_id, n.account_id, n.cost_center_id, n.posting_date,
         coalesce(n.source_entity = 'acc.year_end', false),
         sum(n.base_debit), sum(n.base_credit), count(*)
    FROM new_rows n
   GROUP BY 1, 2, 3, 4, 5, 6
   ORDER BY 2, 3, 5, 4, 6
  ON CONFLICT (company_id, account_id, posting_date, cost_center_id, year_end) DO UPDATE
     SET base_debit = d.base_debit + EXCLUDED.base_debit,
         base_credit = d.base_credit + EXCLUDED.base_credit,
         entries = d.entries + EXCLUDED.entries;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_ledger_daily_sum AFTER INSERT ON acc_ledger_entries
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT EXECUTE FUNCTION acc_ledger_daily_add();
--> statement-breakpoint
-- The books posted so far.
INSERT INTO acc_ledger_daily (tenant_id, company_id, account_id, cost_center_id, posting_date,
                              year_end, base_debit, base_credit, entries)
SELECT tenant_id, company_id, account_id, cost_center_id, posting_date,
       coalesce(source_entity = 'acc.year_end', false),
       sum(base_debit), sum(base_credit), count(*)
  FROM acc_ledger_entries
 GROUP BY 1, 2, 3, 4, 5, 6;
--> statement-breakpoint
-- Voucher list search (`doc_no`, `narration`): a full scan of the vouchers without these
-- trigram indexes (about 1.3 s on 2.5M vouchers, 8 ms with them).
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX "acc_vouchers_doc_no_trgm" ON "acc_vouchers" USING gin ("doc_no" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "acc_vouchers_narration_trgm" ON "acc_vouchers" USING gin ("narration" gin_trgm_ops);
