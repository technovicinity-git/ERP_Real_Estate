-- accounting 0003 (P5b-01): fund books (accounting.md §1.1). A book = a company row; fund books
-- (`companies.kind = 'fund'`, core migration 0020) hold a group project's joint account. Money
-- between books moves only as an approved inter-book transfer = one voucher in each book.
-- Database guards: every ledger row stays inside its voucher's book with that book's accounts,
-- and a closed book takes no new postings.
CREATE TABLE "acc_inter_book_transfers" (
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
	"doc_no" text NOT NULL,
	"to_company_id" uuid NOT NULL REFERENCES "public"."companies"("id") ON DELETE restrict,
	"transfer_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"purpose" text NOT NULL,
	"from_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"from_counter_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"to_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"to_counter_account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"status" text DEFAULT 'draft' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"from_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"to_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"source_entity" text,
	"source_id" uuid,
	"cancel_reason" text,
	CONSTRAINT "acc_ibt_books_check" CHECK ("company_id" <> "to_company_id"),
	CONSTRAINT "acc_ibt_amount_check" CHECK ("amount" > 0),
	CONSTRAINT "acc_ibt_status_check" CHECK ("status" in ('draft', 'posted', 'cancelled')),
	CONSTRAINT "acc_ibt_posted_check" CHECK (
		("status" = 'posted') = ("from_voucher_id" is not null and "to_voucher_id" is not null)
	)
);
--> statement-breakpoint
ALTER TABLE "acc_inter_book_transfers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_inter_book_transfers" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_ibt_doc_no_uq" ON "acc_inter_book_transfers" USING btree ("company_id","doc_no") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "acc_ibt_to_company_idx" ON "acc_inter_book_transfers" USING btree ("to_company_id","transfer_date");--> statement-breakpoint
CREATE INDEX "acc_ibt_source_idx" ON "acc_inter_book_transfers" USING btree ("source_entity","source_id");--> statement-breakpoint

-- One book per ledger row: the voucher and the account are the row's company's; the book is open.
CREATE FUNCTION acc_ledger_same_book() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM acc_vouchers v WHERE v.id = NEW.voucher_id AND v.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'A voucher belongs to one book: its entries cannot post to another company'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM acc_accounts a WHERE a.id = NEW.account_id AND a.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'The account belongs to another book' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM companies c WHERE c.id = NEW.company_id AND c.closed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This book is closed: no new postings' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_ledger_same_book_check BEFORE INSERT ON acc_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION acc_ledger_same_book();
--> statement-breakpoint
-- Draft lines too: a line's account is the voucher's book's.
CREATE FUNCTION acc_voucher_line_same_book() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM acc_vouchers v JOIN acc_accounts a ON a.id = NEW.account_id
     WHERE v.id = NEW.voucher_id AND v.company_id = NEW.company_id AND a.company_id = NEW.company_id
  ) THEN
    RAISE EXCEPTION 'A voucher line uses only accounts of its own book' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER acc_voucher_line_same_book_check BEFORE INSERT OR UPDATE OF account_id, voucher_id, company_id ON acc_voucher_lines
  FOR EACH ROW EXECUTE FUNCTION acc_voucher_line_same_book();
