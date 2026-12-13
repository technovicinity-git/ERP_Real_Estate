-- accounting 0001 (P4-04, P4-05): bank accounts, cheque books, the cheque register (issued and
-- received, post-dated cheques = pending with a future cheque date), bank statements imported
-- from CSV and reconciliation matches. Ledger entries stay immutable: whether a bank entry has
-- cleared lives in acc_bank_reconciliations (one live row per ledger entry).
CREATE TABLE "acc_bank_accounts" (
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
	"account_id" uuid NOT NULL REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"bank_name" text NOT NULL,
	"branch_name" text,
	"account_no" text,
	"routing_no" text,
	"currency" char(3) DEFAULT 'BDT' NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "acc_bank_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_bank_accounts" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_bank_accounts_account_uq" ON "acc_bank_accounts" USING btree ("company_id","account_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "acc_cheque_books" (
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
	"bank_account_id" uuid NOT NULL REFERENCES "acc_bank_accounts"("id") ON DELETE restrict,
	"prefix" text,
	"first_no" integer NOT NULL,
	"last_no" integer NOT NULL,
	"next_no" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "acc_cheque_books_range_check" CHECK ("first_no" > 0 and "last_no" >= "first_no" and "next_no" between "first_no" and "last_no" + 1)
);
--> statement-breakpoint
ALTER TABLE "acc_cheque_books" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_cheque_books" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_cheque_books_bank_idx" ON "acc_cheque_books" USING btree ("bank_account_id");--> statement-breakpoint

CREATE TABLE "acc_cheques" (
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
	"direction" text NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"cheque_no" text NOT NULL,
	"cheque_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"party_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"drawer_bank" text,
	"bank_account_id" uuid REFERENCES "acc_bank_accounts"("id") ON DELETE restrict,
	"cheque_book_id" uuid REFERENCES "acc_cheque_books"("id") ON DELETE restrict,
	"counter_account_id" uuid REFERENCES "acc_accounts"("id") ON DELETE restrict,
	"voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"ledger_entry_id" uuid REFERENCES "acc_ledger_entries"("id") ON DELETE restrict,
	"clear_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"undo_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"charges_voucher_id" uuid REFERENCES "acc_vouchers"("id") ON DELETE restrict,
	"received_on" date NOT NULL,
	"cleared_on" date,
	"bounced_on" date,
	"cancelled_on" date,
	"reason" text,
	"narration" text,
	CONSTRAINT "acc_cheques_direction_check" CHECK ("direction" in ('issued','received')),
	CONSTRAINT "acc_cheques_mode_check" CHECK ("mode" in ('in_hand','direct','spoiled')),
	CONSTRAINT "acc_cheques_status_check" CHECK ("status" in ('pending','cleared','bounced','cancelled')),
	CONSTRAINT "acc_cheques_amount_check" CHECK ("amount" >= 0)
);
--> statement-breakpoint
ALTER TABLE "acc_cheques" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_cheques" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_cheques_company_status_idx" ON "acc_cheques" USING btree ("company_id","direction","status","cheque_date");--> statement-breakpoint
CREATE INDEX "acc_cheques_ledger_idx" ON "acc_cheques" USING btree ("ledger_entry_id");--> statement-breakpoint
-- An issued cheque number is used once per bank account (a spoiled leaf counts as used).
CREATE UNIQUE INDEX "acc_cheques_issued_no_uq" ON "acc_cheques" USING btree ("bank_account_id","cheque_no") WHERE "direction" = 'issued' and "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "acc_bank_statements" (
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
	"bank_account_id" uuid NOT NULL REFERENCES "acc_bank_accounts"("id") ON DELETE restrict,
	"file_name" text,
	"statement_from" date NOT NULL,
	"statement_to" date NOT NULL,
	"closing_balance" numeric(18, 2),
	"line_count" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "acc_bank_statements" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_bank_statements" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_bank_statements_bank_idx" ON "acc_bank_statements" USING btree ("bank_account_id","statement_to");--> statement-breakpoint

CREATE TABLE "acc_bank_statement_lines" (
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
	"statement_id" uuid NOT NULL REFERENCES "acc_bank_statements"("id") ON DELETE restrict,
	"bank_account_id" uuid NOT NULL REFERENCES "acc_bank_accounts"("id") ON DELETE restrict,
	"line_no" integer NOT NULL,
	"txn_date" date NOT NULL,
	"description" text,
	"reference" text,
	"withdrawal" numeric(18, 2) DEFAULT 0 NOT NULL,
	"deposit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"balance" numeric(18, 2),
	CONSTRAINT "acc_bank_statement_lines_amount_check" CHECK ("withdrawal" >= 0 and "deposit" >= 0 and ("withdrawal" = 0 or "deposit" = 0))
);
--> statement-breakpoint
ALTER TABLE "acc_bank_statement_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_bank_statement_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "acc_bank_statement_lines_bank_idx" ON "acc_bank_statement_lines" USING btree ("bank_account_id","txn_date");--> statement-breakpoint

CREATE TABLE "acc_bank_reconciliations" (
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
	"bank_account_id" uuid NOT NULL REFERENCES "acc_bank_accounts"("id") ON DELETE restrict,
	"ledger_entry_id" uuid NOT NULL REFERENCES "acc_ledger_entries"("id") ON DELETE restrict,
	"statement_line_id" uuid REFERENCES "acc_bank_statement_lines"("id") ON DELETE restrict,
	"cleared_on" date NOT NULL
);
--> statement-breakpoint
ALTER TABLE "acc_bank_reconciliations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "acc_bank_reconciliations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "acc_bank_reconciliations_entry_uq" ON "acc_bank_reconciliations" USING btree ("ledger_entry_id") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "acc_bank_reconciliations_line_uq" ON "acc_bank_reconciliations" USING btree ("statement_line_id") WHERE "statement_line_id" is not null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "acc_bank_reconciliations_bank_idx" ON "acc_bank_reconciliations" USING btree ("bank_account_id","cleared_on");
