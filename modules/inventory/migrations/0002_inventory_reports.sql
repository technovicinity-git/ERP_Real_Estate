-- inventory 0002 (P6-07): report views (security_invoker, so row-level security and the report
-- engine's tenant / company scope apply as for the tables).
--   - rpt_inv_project_consumption: stock issued to projects / cost centres — posted issues only, so a
--     cancelled issue (reversed in the ledger) drops out and the figures are net of cancels;
--   - rpt_inv_reorder: stock items with a reorder level whose total on hand in the company (every
--     warehouse and site) is at or below it — items with nothing on hand included;
--   - rpt_inv_valuation: the ledger's signed quantities and values per warehouse and item, summed by
--     the report up to an "as of" date (the balance at any date is the sum of the moves up to it).
CREATE VIEW "rpt_inv_project_consumption" WITH (security_invoker = true) AS
SELECT l.id, s.tenant_id, s.company_id, s.id AS issue_id, s.doc_no, s.issue_date,
       s.cost_center_id, cc.code AS cost_center_code, cc.name AS cost_center_name,
       s.warehouse_id, w.code AS warehouse_code,
       l.item_id, i.code AS item_code, i.name AS item_name, c.name AS category_name, u.code AS uom,
       coalesce(l.base_qty, l.qty) AS qty, coalesce(l.value, 0) AS value
  FROM inv_stock_issue_lines l
  JOIN inv_stock_issues s ON s.id = l.issue_id
  JOIN inv_warehouses w ON w.id = s.warehouse_id
  JOIN inv_items i ON i.id = l.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
  LEFT JOIN inv_item_categories c ON c.id = i.category_id
  LEFT JOIN cost_centers cc ON cc.id = s.cost_center_id
 WHERE l.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status = 'posted';
--> statement-breakpoint
CREATE VIEW "rpt_inv_reorder" WITH (security_invoker = true) AS
SELECT co.tenant_id, co.id AS company_id, i.id AS item_id, i.code AS item_code, i.name AS item_name,
       c.name AS category_name, u.code AS uom, i.reorder_level, i.reorder_qty,
       coalesce(sum(b.qty), 0) AS on_hand,
       i.reorder_level - coalesce(sum(b.qty), 0) AS shortfall,
       count(b.id) FILTER (WHERE b.qty > 0) AS places_holding
  FROM inv_items i
  JOIN companies co ON co.tenant_id = i.tenant_id AND co.deleted_at IS NULL
  JOIN inv_uoms u ON u.id = i.base_uom_id
  LEFT JOIN inv_item_categories c ON c.id = i.category_id
  LEFT JOIN inv_stock_balances b ON b.item_id = i.id AND b.company_id = co.id AND b.deleted_at IS NULL
 WHERE i.deleted_at IS NULL AND i.active AND i.item_type = 'stock' AND i.reorder_level IS NOT NULL
   AND EXISTS (SELECT 1 FROM inv_warehouses w WHERE w.company_id = co.id AND w.deleted_at IS NULL)
 GROUP BY co.tenant_id, co.id, i.id, i.code, i.name, c.name, u.code, i.reorder_level, i.reorder_qty
HAVING coalesce(sum(b.qty), 0) <= i.reorder_level;
--> statement-breakpoint
CREATE VIEW "rpt_inv_valuation" WITH (security_invoker = true) AS
SELECT m.id, m.tenant_id, m.company_id, m.move_date, m.warehouse_id, w.code AS warehouse_code,
       w.name AS warehouse_name, m.item_id, i.code AS item_code, i.name AS item_name, i.category_id,
       coalesce(c.name, '') AS category_name, u.code AS uom, m.qty, m.value
  FROM inv_stock_moves m
  JOIN inv_warehouses w ON w.id = m.warehouse_id
  JOIN inv_items i ON i.id = m.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
  LEFT JOIN inv_item_categories c ON c.id = i.category_id;
--> statement-breakpoint
GRANT SELECT ON "rpt_inv_project_consumption", "rpt_inv_reorder", "rpt_inv_valuation" TO "nexus_app";
