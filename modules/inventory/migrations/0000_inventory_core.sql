-- inventory 0000 (P6-01, P6-02): units of measure, item categories and items (tenant-wide
-- catalogue, like parties) with per-item unit conversions; warehouses and project sites (per
-- company; each has a cost centre — a site its project's, a store its own — because the
-- inventory account is kept per cost centre); the immutable stock move ledger with
-- weighted-average values, the balances it maintains in the same transaction, and opening stock
-- documents. Quantities numeric(18,4) in the item's base unit, values numeric(18,2).
CREATE TABLE "inv_uoms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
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
	"whole_only" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
ALTER TABLE "inv_uoms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_uoms" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_uoms_code_uq" ON "inv_uoms" USING btree ("tenant_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "inv_item_categories" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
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
	"parent_id" uuid REFERENCES "inv_item_categories"("id") ON DELETE restrict,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "inv_item_categories_parent_check" CHECK ("parent_id" IS NULL OR "parent_id" <> "id")
);
--> statement-breakpoint
ALTER TABLE "inv_item_categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_item_categories" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_item_categories_code_uq" ON "inv_item_categories" USING btree ("tenant_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "inv_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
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
	"category_id" uuid REFERENCES "inv_item_categories"("id") ON DELETE restrict,
	"item_type" text DEFAULT 'stock' NOT NULL,
	"base_uom_id" uuid NOT NULL REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"reorder_level" numeric(18, 4),
	"reorder_qty" numeric(18, 4),
	"specification" text,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "inv_items_type_check" CHECK ("item_type" in ('stock','non_stock','service')),
	CONSTRAINT "inv_items_reorder_check" CHECK (("reorder_level" IS NULL OR "reorder_level" >= 0) AND ("reorder_qty" IS NULL OR "reorder_qty" >= 0))
);
--> statement-breakpoint
ALTER TABLE "inv_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_items" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_items_code_uq" ON "inv_items" USING btree ("tenant_id","code") WHERE "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "inv_items_category_idx" ON "inv_items" USING btree ("category_id");--> statement-breakpoint

-- Other units an item is bought or issued in: `factor` base units per one of this unit
-- (1 bag of cement = 50 kg). Stock is always kept in the base unit.
CREATE TABLE "inv_item_uoms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL REFERENCES "public"."tenants"("id") ON DELETE restrict,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"cf" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE cascade,
	"uom_id" uuid NOT NULL REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"factor" numeric(18, 6) NOT NULL,
	CONSTRAINT "inv_item_uoms_factor_check" CHECK ("factor" > 0)
);
--> statement-breakpoint
ALTER TABLE "inv_item_uoms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_item_uoms" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_item_uoms_uq" ON "inv_item_uoms" USING btree ("item_id","uom_id") WHERE "deleted_at" is null;--> statement-breakpoint

CREATE TABLE "inv_warehouses" (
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
	"kind" text DEFAULT 'warehouse' NOT NULL,
	"cost_center_id" uuid NOT NULL REFERENCES "cost_centers"("id") ON DELETE restrict,
	"address" text,
	"keeper_id" uuid REFERENCES "parties"("id") ON DELETE restrict,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "inv_warehouses_kind_check" CHECK ("kind" in ('warehouse','site'))
);
--> statement-breakpoint
ALTER TABLE "inv_warehouses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_warehouses" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_warehouses_code_uq" ON "inv_warehouses" USING btree ("company_id","code") WHERE "deleted_at" is null;--> statement-breakpoint

-- The stock ledger: one row per item and warehouse movement, never changed or deleted
-- (corrections are reversing moves). `qty` is signed (in > 0, out < 0) in the base unit,
-- `value` signed money; `qty_after`/`value_after` are the warehouse balance after the move.
CREATE TABLE "inv_stock_moves" (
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
	"seq" bigint GENERATED ALWAYS AS IDENTITY,
	"move_date" date NOT NULL,
	"kind" text NOT NULL,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"value" numeric(18, 2) NOT NULL,
	"qty_after" numeric(18, 4) NOT NULL,
	"value_after" numeric(18, 2) NOT NULL,
	"cost_center_id" uuid REFERENCES "cost_centers"("id") ON DELETE restrict,
	"source_entity" text NOT NULL,
	"source_id" uuid NOT NULL,
	"source_line_id" uuid,
	"source_no" text,
	"reverses_id" uuid REFERENCES "inv_stock_moves"("id") ON DELETE restrict,
	"note" text,
	CONSTRAINT "inv_stock_moves_kind_check" CHECK ("kind" in ('opening','receipt','issue','transfer_in','transfer_out','adjustment_in','adjustment_out','return_in','return_out')),
	CONSTRAINT "inv_stock_moves_qty_check" CHECK ("qty" <> 0),
	CONSTRAINT "inv_stock_moves_sign_check" CHECK (("qty" > 0 AND "value" >= 0) OR ("qty" < 0 AND "value" <= 0)),
	CONSTRAINT "inv_stock_moves_after_check" CHECK ("qty_after" >= 0 AND "value_after" >= 0 AND ("qty_after" > 0 OR "value_after" = 0))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_moves" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_moves" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "inv_stock_moves_item_idx" ON "inv_stock_moves" USING btree ("company_id","item_id","warehouse_id","seq");--> statement-breakpoint
CREATE INDEX "inv_stock_moves_source_idx" ON "inv_stock_moves" USING btree ("source_entity","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_moves_reverses_uq" ON "inv_stock_moves" USING btree ("reverses_id") WHERE "reverses_id" is not null;--> statement-breakpoint

CREATE FUNCTION inv_stock_moves_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'stock moves are immutable: post a reversing move'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'inv_stock_moves_immutable';
END $$;
--> statement-breakpoint
CREATE TRIGGER inv_stock_moves_immutable BEFORE UPDATE OR DELETE ON inv_stock_moves
  FOR EACH ROW EXECUTE FUNCTION inv_stock_moves_immutable();
--> statement-breakpoint

-- What each warehouse holds of each item now (kept with every move, row-locked).
CREATE TABLE "inv_stock_balances" (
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
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"qty" numeric(18, 4) DEFAULT '0' NOT NULL,
	"value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"last_move_date" date,
	CONSTRAINT "inv_stock_balances_check" CHECK ("qty" >= 0 AND "value" >= 0 AND ("qty" > 0 OR "value" = 0))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_balances" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_balances" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_balances_uq" ON "inv_stock_balances" USING btree ("warehouse_id","item_id");--> statement-breakpoint
CREATE INDEX "inv_stock_balances_item_idx" ON "inv_stock_balances" USING btree ("company_id","item_id");--> statement-breakpoint

-- Opening stock (go-live): lines of item, unit, quantity and rate into one warehouse; posting
-- makes the moves and one voucher (Dr inventory / Cr opening balance adjustment).
CREATE TABLE "inv_stock_openings" (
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
	"opening_date" date NOT NULL,
	"warehouse_id" uuid NOT NULL REFERENCES "inv_warehouses"("id") ON DELETE restrict,
	"note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"total_value" numeric(18, 2) DEFAULT '0' NOT NULL,
	"voucher_id" uuid,
	"posted_on" date,
	"cancelled_on" date,
	"cancel_reason" text,
	CONSTRAINT "inv_stock_openings_status_check" CHECK ("status" in ('draft','posted','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "inv_stock_openings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_openings" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE UNIQUE INDEX "inv_stock_openings_doc_uq" ON "inv_stock_openings" USING btree ("company_id","doc_no") WHERE "doc_no" is not null;--> statement-breakpoint

CREATE TABLE "inv_stock_opening_lines" (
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
	"opening_id" uuid NOT NULL REFERENCES "inv_stock_openings"("id") ON DELETE cascade,
	"item_id" uuid NOT NULL REFERENCES "inv_items"("id") ON DELETE restrict,
	"uom_id" uuid REFERENCES "inv_uoms"("id") ON DELETE restrict,
	"qty" numeric(18, 4) NOT NULL,
	"rate" numeric(18, 4) NOT NULL,
	"amount" numeric(18, 2),
	"base_qty" numeric(18, 4),
	CONSTRAINT "inv_stock_opening_lines_check" CHECK ("qty" > 0 AND "rate" >= 0)
);
--> statement-breakpoint
ALTER TABLE "inv_stock_opening_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "inv_stock_opening_lines" AS PERMISSIVE FOR ALL TO "nexus_app" USING ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE INDEX "inv_stock_opening_lines_opening_idx" ON "inv_stock_opening_lines" USING btree ("opening_id");--> statement-breakpoint

-- Report views (P6-02; the rest of the inventory reports come with P6-07).
CREATE VIEW "rpt_inv_stock_balance" WITH (security_invoker = true) AS
SELECT b.tenant_id, b.company_id, b.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name, w.kind AS warehouse_kind,
       b.item_id, i.code AS item_code, i.name AS item_name, c.name AS category_name, u.code AS uom,
       b.qty, b.value,
       CASE WHEN b.qty > 0 THEN round(b.value / b.qty, 4) ELSE 0 END AS avg_cost,
       i.reorder_level,
       CASE WHEN i.reorder_level IS NOT NULL AND b.qty <= i.reorder_level THEN 1 ELSE 0 END AS below_reorder,
       b.last_move_date
  FROM inv_stock_balances b
  JOIN inv_warehouses w ON w.id = b.warehouse_id
  JOIN inv_items i ON i.id = b.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
  LEFT JOIN inv_item_categories c ON c.id = i.category_id
 WHERE b.deleted_at IS NULL AND b.qty > 0;
--> statement-breakpoint
CREATE VIEW "rpt_inv_stock_ledger" WITH (security_invoker = true) AS
SELECT m.tenant_id, m.company_id, m.id, m.seq, m.move_date, m.kind, m.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
       m.item_id, i.code AS item_code, i.name AS item_name, u.code AS uom,
       CASE WHEN m.qty > 0 THEN m.qty ELSE 0 END AS qty_in,
       CASE WHEN m.qty < 0 THEN -m.qty ELSE 0 END AS qty_out,
       CASE WHEN m.value > 0 THEN m.value ELSE 0 END AS value_in,
       CASE WHEN m.value < 0 THEN -m.value ELSE 0 END AS value_out,
       round(abs(m.value) / abs(m.qty), 4) AS rate,
       m.qty_after, m.value_after,
       m.source_entity, m.source_no, m.note
  FROM inv_stock_moves m
  JOIN inv_warehouses w ON w.id = m.warehouse_id
  JOIN inv_items i ON i.id = m.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id;
--> statement-breakpoint
GRANT SELECT ON "rpt_inv_stock_balance", "rpt_inv_stock_ledger" TO "nexus_app";
