-- real_estate 0005 (P5-15, P5-16): rental — leases of units to tenants, the rent invoices a daily
-- job raises month by month (plus the security deposit invoice on activation), rent receipts and
-- what they paid; and the standard real-estate report views (`rpt_re_*`, read by the report
-- engine with the caller's tenant, company and project scope).
CREATE TABLE "re_leases" (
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
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"tenant_party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"rent" numeric(18, 2) NOT NULL,
	"service_charge" numeric(18, 2) DEFAULT 0 NOT NULL,
	"security_deposit" numeric(18, 2) DEFAULT 0 NOT NULL,
	"escalation_percent" numeric(5, 2) DEFAULT 0 NOT NULL,
	"billing_day" smallint DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"activated_on" date,
	"invoiced_through" text,
	"ended_on" date,
	"end_reason" text,
	"note" text,
	CONSTRAINT "re_leases_status_check" CHECK ("status" in ('draft','active','ended')),
	CONSTRAINT "re_leases_dates_check" CHECK ("end_date" > "start_date"),
	CONSTRAINT "re_leases_money_check" CHECK ("rent" > 0 and "service_charge" >= 0 and "security_deposit" >= 0),
	CONSTRAINT "re_leases_escalation_check" CHECK ("escalation_percent" >= 0 and "escalation_percent" <= 100),
	CONSTRAINT "re_leases_billing_day_check" CHECK ("billing_day" between 1 and 28),
	CONSTRAINT "re_leases_period_check" CHECK ("invoiced_through" is null or "invoiced_through" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
ALTER TABLE "re_leases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_leases" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_leases_doc_no_uq" ON "re_leases" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint
-- One lease in force per unit.
CREATE UNIQUE INDEX "re_leases_unit_active_uq" ON "re_leases" USING btree ("unit_id") WHERE "status" = 'active' and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_leases_billing_idx" ON "re_leases" USING btree ("company_id","status") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "re_rent_invoices" (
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
	"lease_id" uuid NOT NULL REFERENCES "re_leases"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"tenant_party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"kind" text DEFAULT 'rent' NOT NULL,
	"period" text,
	"invoice_date" date NOT NULL,
	"due_date" date NOT NULL,
	"rent" numeric(18, 2) DEFAULT 0 NOT NULL,
	"service_charge" numeric(18, 2) DEFAULT 0 NOT NULL,
	"total" numeric(18, 2) NOT NULL,
	"paid" numeric(18, 2) DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"voucher_id" uuid,
	CONSTRAINT "re_rent_invoices_kind_check" CHECK ("kind" in ('rent','deposit')),
	CONSTRAINT "re_rent_invoices_period_check" CHECK (("kind" = 'rent') = ("period" is not null) and ("period" is null or "period" ~ '^\d{4}-(0[1-9]|1[0-2])$')),
	CONSTRAINT "re_rent_invoices_status_check" CHECK ("status" in ('open','partial','paid','cancelled')),
	CONSTRAINT "re_rent_invoices_amount_check" CHECK ("total" > 0 and "total" = "rent" + "service_charge" and "paid" >= 0 and "paid" <= "total")
);
--> statement-breakpoint
ALTER TABLE "re_rent_invoices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_rent_invoices" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_rent_invoices_doc_no_uq" ON "re_rent_invoices" USING btree ("company_id","doc_no");--> statement-breakpoint
-- A month is invoiced once per lease (the job is idempotent); one deposit invoice per lease.
CREATE UNIQUE INDEX "re_rent_invoices_period_uq" ON "re_rent_invoices" USING btree ("lease_id","period") WHERE "kind" = 'rent' and "deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "re_rent_invoices_deposit_uq" ON "re_rent_invoices" USING btree ("lease_id") WHERE "kind" = 'deposit' and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "re_rent_invoices_open_idx" ON "re_rent_invoices" USING btree ("lease_id","due_date") WHERE "status" in ('open','partial');--> statement-breakpoint

CREATE TABLE "re_rent_receipts" (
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
	"lease_id" uuid NOT NULL REFERENCES "re_leases"("id") ON DELETE restrict,
	"project_id" uuid NOT NULL REFERENCES "re_projects"("id") ON DELETE restrict,
	"unit_id" uuid NOT NULL REFERENCES "re_units"("id") ON DELETE restrict,
	"tenant_party_id" uuid NOT NULL REFERENCES "parties"("id") ON DELETE restrict,
	"receipt_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"mode" text NOT NULL,
	"account_id" uuid NOT NULL,
	"cheque_no" text,
	"reference_no" text,
	"remarks" text,
	"voucher_id" uuid,
	"status" text DEFAULT 'received' NOT NULL,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "re_rent_receipts_mode_check" CHECK ("mode" in ('cash','cheque','bank_transfer','mobile_banking')),
	CONSTRAINT "re_rent_receipts_status_check" CHECK ("status" in ('received','cancelled')),
	CONSTRAINT "re_rent_receipts_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "re_rent_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_rent_receipts" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "re_rent_receipts_doc_no_uq" ON "re_rent_receipts" USING btree ("company_id","doc_no");--> statement-breakpoint
CREATE INDEX "re_rent_receipts_lease_idx" ON "re_rent_receipts" USING btree ("lease_id","receipt_date");--> statement-breakpoint

CREATE TABLE "re_rent_allocations" (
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
	"receipt_id" uuid NOT NULL REFERENCES "re_rent_receipts"("id") ON DELETE restrict,
	"invoice_id" uuid NOT NULL REFERENCES "re_rent_invoices"("id") ON DELETE restrict,
	"amount" numeric(18, 2) NOT NULL,
	"reversed_at" timestamp with time zone,
	CONSTRAINT "re_rent_allocations_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
ALTER TABLE "re_rent_allocations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "re_rent_allocations" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "re_rent_allocations_receipt_idx" ON "re_rent_allocations" USING btree ("receipt_id");--> statement-breakpoint
CREATE INDEX "re_rent_allocations_invoice_idx" ON "re_rent_allocations" USING btree ("invoice_id") WHERE "reversed_at" is null;--> statement-breakpoint

-- ---------------------------------------------------------------- report views (P5-16)
-- Each view exposes tenant_id and company_id (always filtered) and project_id (the caller's
-- project scope); `security_invoker` keeps the tables' row-level security in force.

-- Units: availability summary.
CREATE VIEW "rpt_re_units" WITH (security_invoker = true) AS
SELECT u.id, u.tenant_id, u.company_id, u.project_id, p.name AS project_name,
       b.name AS building_name, u.code AS unit_code, u.unit_type, u.status, u.ownership,
       u.size_sft, u.total_price,
       CASE WHEN u.status = 'available' THEN 1 ELSE 0 END AS available,
       CASE WHEN u.status IN ('held','booked') THEN 1 ELSE 0 END AS on_hold_or_booked,
       CASE WHEN u.status IN ('sold','registered','handed_over') THEN 1 ELSE 0 END AS sold,
       CASE WHEN u.status IN ('blocked','not_for_sale') THEN 1 ELSE 0 END AS not_on_offer,
       CASE WHEN u.status = 'available' THEN u.total_price ELSE 0 END AS available_value
  FROM re_units u
  JOIN re_projects p ON p.id = u.project_id
  LEFT JOIN re_buildings b ON b.id = u.building_id
 WHERE u.deleted_at IS NULL;
--> statement-breakpoint

-- Bookings register.
CREATE VIEW "rpt_re_bookings" WITH (security_invoker = true) AS
SELECT bk.id, bk.tenant_id, bk.company_id, bk.project_id, p.name AS project_name,
       u.code AS unit_code, bk.doc_no, bk.booking_date, bk.status, c.name AS customer_name,
       c.phone AS customer_phone, ag.name AS agent_name, sp.full_name AS salesperson_name,
       bk.unit_price, bk.discount_amount, bk.amount, bk.booking_money
  FROM re_bookings bk
  JOIN re_projects p ON p.id = bk.project_id
  JOIN re_units u ON u.id = bk.unit_id
  LEFT JOIN parties c ON c.id = bk.party_id
  LEFT JOIN parties ag ON ag.id = bk.agent_id
  LEFT JOIN users sp ON sp.id = bk.salesperson_id
 WHERE bk.deleted_at IS NULL AND bk.status <> 'draft';
--> statement-breakpoint

-- Sales register (money held = receipts not cancelled/bounced, against the price).
CREATE VIEW "rpt_re_sales" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, s.project_id, p.name AS project_name,
       u.code AS unit_code, u.size_sft, s.doc_no, s.sale_date, to_char(s.sale_date, 'YYYY-MM') AS sale_month,
       s.status, c.name AS customer_name, c.phone AS customer_phone, ag.name AS agent_name,
       sp.full_name AS salesperson_name, s.total_price,
       coalesce(d.paid, 0) AS collected, coalesce(d.open, 0) AS outstanding,
       s.registration_status, s.handover_status
  FROM re_sales s
  JOIN re_projects p ON p.id = s.project_id
  JOIN re_units u ON u.id = s.unit_id
  JOIN parties c ON c.id = s.party_id
  LEFT JOIN parties ag ON ag.id = s.agent_id
  LEFT JOIN users sp ON sp.id = s.salesperson_id
  LEFT JOIN LATERAL (
    SELECT sum(sc.paid_amount) AS paid,
           sum(CASE WHEN sc.status = 'open' THEN sc.amount - sc.paid_amount - sc.waived_amount ELSE 0 END) AS open
      FROM re_schedules sc
     WHERE sc.booking_id = s.booking_id AND sc.deleted_at IS NULL AND sc.status <> 'cancelled'
  ) d ON true
 WHERE s.deleted_at IS NULL;
--> statement-breakpoint

-- Collections register (money receipts).
CREATE VIEW "rpt_re_collections" WITH (security_invoker = true) AS
SELECT r.id, r.tenant_id, r.company_id, r.project_id, p.name AS project_name,
       u.code AS unit_code, r.doc_no, r.receipt_date, to_char(r.receipt_date, 'YYYY-MM') AS receipt_month,
       r.mode, r.status, c.name AS payer_name, r.cheque_no, r.cheque_date, r.bank_name,
       o.full_name AS officer_name, r.created_by AS officer_id, s.doc_no AS sale_no,
       CASE WHEN r.status IN ('received','cleared') THEN r.amount ELSE 0 END AS amount,
       r.amount AS receipt_amount
  FROM re_collections r
  JOIN re_projects p ON p.id = r.project_id
  JOIN re_units u ON u.id = r.unit_id
  JOIN parties c ON c.id = r.payer_party_id
  LEFT JOIN re_sales s ON s.id = r.sale_id
  LEFT JOIN users o ON o.id = r.created_by
 WHERE r.deleted_at IS NULL;
--> statement-breakpoint

-- Open dues with their age (aging) and month (forecast). "Today" is the Dhaka business date.
CREATE VIEW "rpt_re_dues" WITH (security_invoker = true) AS
WITH d AS (
  SELECT sc.*, sc.amount - sc.paid_amount - sc.waived_amount AS outstanding,
         (now() AT TIME ZONE 'Asia/Dhaka')::date - sc.due_date AS days_overdue
    FROM re_schedules sc
   WHERE sc.deleted_at IS NULL AND sc.status = 'open'
)
SELECT d.id, d.tenant_id, d.company_id, d.project_id, p.name AS project_name,
       u.code AS unit_code, coalesce(s.doc_no, bk.doc_no) AS doc_no, c.name AS customer_name,
       c.phone AS customer_phone, d.due_type, d.label, d.due_date,
       to_char(d.due_date, 'YYYY-MM') AS due_month, d.outstanding,
       greatest(coalesce(d.days_overdue, 0), 0) AS days_overdue,
       CASE WHEN d.due_date IS NULL THEN 'undated'
            WHEN d.days_overdue <= 0 THEN 'not_due'
            WHEN d.days_overdue <= 30 THEN '0_30'
            WHEN d.days_overdue <= 60 THEN '31_60'
            WHEN d.days_overdue <= 90 THEN '61_90'
            ELSE '90_plus' END AS age_bucket,
       CASE WHEN d.days_overdue > 0 THEN d.outstanding ELSE 0 END AS overdue,
       CASE WHEN d.days_overdue BETWEEN 1 AND 30 THEN d.outstanding ELSE 0 END AS d0_30,
       CASE WHEN d.days_overdue BETWEEN 31 AND 60 THEN d.outstanding ELSE 0 END AS d31_60,
       CASE WHEN d.days_overdue BETWEEN 61 AND 90 THEN d.outstanding ELSE 0 END AS d61_90,
       CASE WHEN d.days_overdue > 90 THEN d.outstanding ELSE 0 END AS d90_plus
  FROM d
  JOIN re_bookings bk ON bk.id = d.booking_id
  JOIN re_projects p ON p.id = d.project_id
  JOIN re_units u ON u.id = bk.unit_id
  LEFT JOIN re_sales s ON s.id = d.sale_id
  LEFT JOIN parties c ON c.id = coalesce(s.party_id, bk.party_id)
 WHERE bk.status NOT IN ('cancelled','draft') AND d.outstanding > 0;
--> statement-breakpoint

-- Customer statement: dues (debit) and receipts (credit) of a booking/sale, by date.
CREATE VIEW "rpt_re_statement" WITH (security_invoker = true) AS
SELECT sc.id, sc.tenant_id, sc.company_id, sc.project_id, coalesce(s.doc_no, bk.doc_no) AS doc_no,
       bk.doc_no AS booking_no, s.doc_no AS sale_no, u.code AS unit_code, c.name AS customer_name,
       sc.due_date AS entry_date, 'due' AS entry_kind, coalesce(sc.label, sc.due_type) AS particulars,
       sc.amount - sc.waived_amount AS debit, 0::numeric(18,2) AS credit
  FROM re_schedules sc
  JOIN re_bookings bk ON bk.id = sc.booking_id
  JOIN re_units u ON u.id = bk.unit_id
  LEFT JOIN re_sales s ON s.id = sc.sale_id
  LEFT JOIN parties c ON c.id = coalesce(s.party_id, bk.party_id)
 WHERE sc.deleted_at IS NULL AND sc.status <> 'cancelled'
UNION ALL
SELECT r.id, r.tenant_id, r.company_id, r.project_id, coalesce(s.doc_no, bk.doc_no),
       bk.doc_no, s.doc_no, u.code, c.name, r.receipt_date, 'receipt',
       r.doc_no || ' · ' || r.mode, 0::numeric(18,2), r.amount
  FROM re_collections r
  JOIN re_bookings bk ON bk.id = r.booking_id
  JOIN re_units u ON u.id = r.unit_id
  LEFT JOIN re_sales s ON s.id = r.sale_id
  JOIN parties c ON c.id = r.payer_party_id
 WHERE r.deleted_at IS NULL AND r.status IN ('received','cleared');
--> statement-breakpoint

-- Project-wise sales vs collection.
CREATE VIEW "rpt_re_project_sales" WITH (security_invoker = true) AS
SELECT p.id, p.tenant_id, p.company_id, p.id AS project_id, p.name AS project_name,
       (SELECT count(*) FROM re_units u WHERE u.project_id = p.id AND u.deleted_at IS NULL) AS units,
       coalesce(sv.sold_units, 0) AS sold_units, coalesce(sv.sales_value, 0) AS sales_value,
       coalesce(cv.collected, 0) AS collected,
       coalesce(sv.sales_value, 0) - coalesce(cv.collected_on_sales, 0) AS receivable
  FROM re_projects p
  LEFT JOIN LATERAL (
    SELECT count(*) AS sold_units, sum(s.total_price) AS sales_value
      FROM re_sales s
     WHERE s.project_id = p.id AND s.deleted_at IS NULL AND s.status <> 'cancelled'
  ) sv ON true
  LEFT JOIN LATERAL (
    SELECT sum(r.amount) AS collected,
           sum(r.amount) FILTER (WHERE r.sale_id IS NOT NULL AND s2.status <> 'cancelled') AS collected_on_sales
      FROM re_collections r
      LEFT JOIN re_sales s2 ON s2.id = r.sale_id
     WHERE r.project_id = p.id AND r.deleted_at IS NULL AND r.status IN ('received','cleared')
  ) cv ON true
 WHERE p.deleted_at IS NULL;
--> statement-breakpoint

-- Cancellation register.
CREATE VIEW "rpt_re_cancellations" WITH (security_invoker = true) AS
SELECT x.id, x.tenant_id, x.company_id, x.project_id, p.name AS project_name, u.code AS unit_code,
       bk.doc_no AS booking_no, s.doc_no AS sale_no, c.name AS customer_name, x.request_date,
       x.executed_on, x.status, x.reason, x.paid_total, x.forfeiture_amount, x.admin_fee,
       x.other_deduction, x.refundable, x.refunded, x.refundable - x.refunded AS refund_due
  FROM re_cancellations x
  JOIN re_projects p ON p.id = x.project_id
  JOIN re_units u ON u.id = x.unit_id
  JOIN re_bookings bk ON bk.id = x.booking_id
  LEFT JOIN re_sales s ON s.id = x.sale_id
  JOIN parties c ON c.id = x.party_id
 WHERE x.deleted_at IS NULL;
--> statement-breakpoint

-- Commission payable (earned and not paid) by agent.
CREATE VIEW "rpt_re_commissions" WITH (security_invoker = true) AS
SELECT cm.id, cm.tenant_id, cm.company_id, cm.project_id, p.name AS project_name,
       u.code AS unit_code, a.name AS agent_name, bk.doc_no AS booking_no, s.doc_no AS sale_no,
       cm.status, cm.total, cm.earned, cm.paid, cm.earned - cm.paid AS payable,
       cm.total - cm.earned AS not_earned
  FROM re_commissions cm
  JOIN re_projects p ON p.id = cm.project_id
  JOIN re_units u ON u.id = cm.unit_id
  JOIN parties a ON a.id = cm.agent_id
  JOIN re_bookings bk ON bk.id = cm.booking_id
  LEFT JOIN re_sales s ON s.id = cm.sale_id
 WHERE cm.deleted_at IS NULL;
--> statement-breakpoint

-- Landowner allocation: the units of each agreement and who gets them.
CREATE VIEW "rpt_re_landowner" WITH (security_invoker = true) AS
SELECT al.id, al.tenant_id, al.company_id, ag.project_id, p.name AS project_name,
       ag.agreement_no, ag.agreement_date, ag.status AS agreement_status, ag.ratio_landowner,
       u.code AS unit_code, u.size_sft, u.status AS unit_status, o.name AS landowner_name, al.note
  FROM re_landowner_allocations al
  JOIN re_landowner_agreements ag ON ag.id = al.agreement_id
  JOIN re_projects p ON p.id = ag.project_id
  JOIN re_units u ON u.id = al.unit_id
  LEFT JOIN parties o ON o.id = al.party_id
 WHERE al.deleted_at IS NULL AND ag.deleted_at IS NULL;
--> statement-breakpoint

-- Construction budget vs actual (actual = posted debits less credits on the head's account with
-- the project's cost centre).
CREATE VIEW "rpt_re_budget" WITH (security_invoker = true) AS
SELECT bl.id, bl.tenant_id, bl.company_id, bl.project_id, p.name AS project_name, bl.cost_head,
       a.code AS account_code, a.name AS account_name, bl.amount AS budget,
       coalesce(act.actual, 0) AS actual, bl.amount - coalesce(act.actual, 0) AS variance
  FROM re_construction_budget_lines bl
  JOIN re_projects p ON p.id = bl.project_id
  JOIN acc_accounts a ON a.id = bl.account_id
  LEFT JOIN LATERAL (
    SELECT sum(le.base_debit - le.base_credit) AS actual
      FROM acc_ledger_entries le
     WHERE le.account_id = bl.account_id AND le.company_id = bl.company_id
       AND p.cost_center_id IS NOT NULL AND le.cost_center_id = p.cost_center_id
  ) act ON true
 WHERE bl.deleted_at IS NULL;
--> statement-breakpoint

-- Registration and handover status of the sales.
CREATE VIEW "rpt_re_after_sale" WITH (security_invoker = true) AS
SELECT s.id, s.tenant_id, s.company_id, s.project_id, p.name AS project_name, u.code AS unit_code,
       s.doc_no AS sale_no, c.name AS customer_name, s.status AS sale_status,
       s.registration_status, rg.deed_no, rg.deed_date, rg.completed_on AS registered_on,
       s.handover_status, ho.handover_date, ho.completed_on AS handed_over_on
  FROM re_sales s
  JOIN re_projects p ON p.id = s.project_id
  JOIN re_units u ON u.id = s.unit_id
  JOIN parties c ON c.id = s.party_id
  LEFT JOIN LATERAL (SELECT * FROM re_registrations r WHERE r.sale_id = s.id AND r.deleted_at IS NULL ORDER BY r.created_at DESC LIMIT 1) rg ON true
  LEFT JOIN LATERAL (SELECT * FROM re_handovers h WHERE h.sale_id = s.id AND h.deleted_at IS NULL ORDER BY h.created_at DESC LIMIT 1) ho ON true
 WHERE s.deleted_at IS NULL AND s.status <> 'cancelled';
--> statement-breakpoint

-- Customer cheques and pay orders on money receipts (received = pending clearance).
CREATE VIEW "rpt_re_cheques" WITH (security_invoker = true) AS
SELECT r.id, r.tenant_id, r.company_id, r.project_id, p.name AS project_name, u.code AS unit_code,
       r.doc_no, r.receipt_date, r.mode, r.cheque_no, r.cheque_date, r.bank_name, r.branch,
       c.name AS payer_name, r.amount,
       CASE r.status WHEN 'received' THEN 'pending' ELSE r.status END AS status,
       r.cleared_on, r.bounced_on
  FROM re_collections r
  JOIN re_projects p ON p.id = r.project_id
  JOIN re_units u ON u.id = r.unit_id
  JOIN parties c ON c.id = r.payer_party_id
 WHERE r.deleted_at IS NULL AND r.mode IN ('cheque','pay_order');
--> statement-breakpoint

-- Rent roll: leases with what is billed and owed.
CREATE VIEW "rpt_re_rent_roll" WITH (security_invoker = true) AS
SELECT l.id, l.tenant_id, l.company_id, l.project_id, p.name AS project_name, u.code AS unit_code,
       l.doc_no, t.name AS tenant_name, t.phone AS tenant_phone, l.status, l.start_date, l.end_date,
       l.rent AS base_rent, coalesce(last.rent, l.rent) AS current_rent, l.service_charge,
       l.security_deposit, l.invoiced_through, coalesce(inv.invoiced, 0) AS invoiced,
       coalesce(inv.paid, 0) AS paid, coalesce(inv.invoiced, 0) - coalesce(inv.paid, 0) AS outstanding
  FROM re_leases l
  JOIN re_projects p ON p.id = l.project_id
  JOIN re_units u ON u.id = l.unit_id
  JOIN parties t ON t.id = l.tenant_party_id
  LEFT JOIN LATERAL (
    SELECT sum(i.total) AS invoiced, sum(i.paid) AS paid
      FROM re_rent_invoices i
     WHERE i.lease_id = l.id AND i.deleted_at IS NULL AND i.status <> 'cancelled'
  ) inv ON true
  LEFT JOIN LATERAL (
    SELECT i.rent FROM re_rent_invoices i
     WHERE i.lease_id = l.id AND i.kind = 'rent' AND i.deleted_at IS NULL
     ORDER BY i.period DESC LIMIT 1
  ) last ON true
 WHERE l.deleted_at IS NULL AND l.status <> 'draft';
--> statement-breakpoint

-- Rent arrears: invoices past their due date and not paid in full.
CREATE VIEW "rpt_re_rent_arrears" WITH (security_invoker = true) AS
SELECT i.id, i.tenant_id, i.company_id, i.project_id, p.name AS project_name, u.code AS unit_code,
       l.doc_no AS lease_no, t.name AS tenant_name, t.phone AS tenant_phone, i.doc_no, i.kind,
       i.period, i.due_date, i.total, i.paid, i.total - i.paid AS outstanding,
       (now() AT TIME ZONE 'Asia/Dhaka')::date - i.due_date AS days_overdue
  FROM re_rent_invoices i
  JOIN re_leases l ON l.id = i.lease_id
  JOIN re_projects p ON p.id = i.project_id
  JOIN re_units u ON u.id = i.unit_id
  JOIN parties t ON t.id = i.tenant_party_id
 WHERE i.deleted_at IS NULL AND i.status IN ('open','partial')
   AND i.due_date < (now() AT TIME ZONE 'Asia/Dhaka')::date;
--> statement-breakpoint
GRANT SELECT ON "rpt_re_units", "rpt_re_bookings", "rpt_re_sales", "rpt_re_collections", "rpt_re_dues", "rpt_re_statement", "rpt_re_project_sales", "rpt_re_cancellations", "rpt_re_commissions", "rpt_re_landowner", "rpt_re_budget", "rpt_re_after_sale", "rpt_re_cheques", "rpt_re_rent_roll", "rpt_re_rent_arrears" TO "nexus_app";
