-- purchase 0003 (P6-07): report views (security_invoker, so row-level security and the report
-- engine's tenant / company scope apply as for the tables), and the receipt line's `to_wip` mark
-- (a site receipt charged straight to the project's work in progress keeps no stock, so the stock
-- ledger can't show it — the mark is set when the receipt is posted).
--   - rpt_pur_requisition_status: each requisition line requested / ordered / received (base unit);
--   - rpt_pur_order_register: each purchase order with its amounts, received and billed values;
--   - rpt_pur_pending_deliveries: approved order lines not yet fully received, overdue by the line's
--     delivery date (else the order's expected date);
--   - rpt_pur_price_history: approved order lines and posted bill lines, at the net rate per base
--     unit (discount off, before VAT);
--   - rpt_pur_contractor_bills: each work order's contract value, billed, deductions held and the
--     advance;
--   - rpt_pur_site_receipts: materials received at sites straight into a project's work in progress.
ALTER TABLE "pur_grn_lines" ADD COLUMN "to_wip" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE VIEW "rpt_pur_requisition_status" WITH (security_invoker = true) AS
SELECT l.id, r.tenant_id, r.company_id, r.id AS requisition_id, r.doc_no, r.requisition_date,
       r.required_by, r.status, r.order_status, r.warehouse_id, w.code AS warehouse_code,
       l.item_id, i.code AS item_code, i.name AS item_name, u.code AS uom,
       coalesce(l.base_qty, l.qty) AS requested_qty, l.ordered_qty,
       greatest(coalesce(l.base_qty, l.qty) - l.ordered_qty, 0) AS to_order_qty,
       coalesce(rec.received_qty, 0) AS received_qty
  FROM pur_requisition_lines l
  JOIN pur_requisitions r ON r.id = l.requisition_id
  JOIN inv_warehouses w ON w.id = r.warehouse_id
  JOIN inv_items i ON i.id = l.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
  LEFT JOIN (
    SELECT ol.requisition_line_id, sum(ol.received_qty) AS received_qty
      FROM pur_order_lines ol
      JOIN pur_orders o ON o.id = ol.order_id
     WHERE ol.deleted_at IS NULL AND o.deleted_at IS NULL AND o.status <> 'cancelled'
       AND ol.requisition_line_id IS NOT NULL
     GROUP BY ol.requisition_line_id
  ) rec ON rec.requisition_line_id = l.id
 WHERE l.deleted_at IS NULL AND r.deleted_at IS NULL AND r.status <> 'draft';
--> statement-breakpoint
CREATE VIEW "rpt_pur_order_register" WITH (security_invoker = true) AS
SELECT o.id, o.tenant_id, o.company_id, o.doc_no, o.order_date, o.expected_date, o.status,
       o.receipt_status, o.bill_status, o.supplier_id, p.code AS supplier_code, p.name AS supplier_name,
       o.warehouse_id, w.code AS warehouse_code, o.line_count, o.subtotal, o.discount_total,
       o.vat_total, o.total,
       coalesce(x.received_value, 0) AS received_value,
       coalesce(b.billed_total, 0) AS billed_total
  FROM pur_orders o
  JOIN parties p ON p.id = o.supplier_id
  JOIN inv_warehouses w ON w.id = o.warehouse_id
  LEFT JOIN (
    SELECT order_id, sum(received_value) AS received_value
      FROM pur_order_lines WHERE deleted_at IS NULL GROUP BY order_id
  ) x ON x.order_id = o.id
  LEFT JOIN (
    SELECT order_id, sum(total) AS billed_total
      FROM pur_bills WHERE deleted_at IS NULL AND status = 'posted' GROUP BY order_id
  ) b ON b.order_id = o.id
 WHERE o.deleted_at IS NULL AND o.status <> 'draft';
--> statement-breakpoint
CREATE VIEW "rpt_pur_pending_deliveries" WITH (security_invoker = true) AS
SELECT ol.id, o.tenant_id, o.company_id, o.id AS order_id, o.doc_no, o.order_date,
       coalesce(ol.delivery_date, o.expected_date) AS due_date,
       o.supplier_id, p.name AS supplier_name, o.warehouse_id, w.code AS warehouse_code,
       ol.item_id, i.code AS item_code, i.name AS item_name, u.code AS uom,
       coalesce(ol.base_qty, ol.qty) AS ordered_qty, ol.received_qty,
       coalesce(ol.base_qty, ol.qty) - ol.received_qty AS pending_qty,
       CASE WHEN coalesce(ol.delivery_date, o.expected_date) < (now() AT TIME ZONE 'Asia/Dhaka')::date
            THEN (now() AT TIME ZONE 'Asia/Dhaka')::date - coalesce(ol.delivery_date, o.expected_date)
            ELSE 0 END AS days_overdue,
       CASE WHEN coalesce(ol.delivery_date, o.expected_date) < (now() AT TIME ZONE 'Asia/Dhaka')::date
            THEN 1 ELSE 0 END AS overdue
  FROM pur_order_lines ol
  JOIN pur_orders o ON o.id = ol.order_id
  JOIN parties p ON p.id = o.supplier_id
  JOIN inv_warehouses w ON w.id = o.warehouse_id
  JOIN inv_items i ON i.id = ol.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
 WHERE ol.deleted_at IS NULL AND o.deleted_at IS NULL AND o.status IN ('approved', 'partially_received')
   AND i.item_type <> 'service'
   AND coalesce(ol.base_qty, ol.qty) > ol.received_qty;
--> statement-breakpoint
CREATE VIEW "rpt_pur_price_history" WITH (security_invoker = true) AS
SELECT ol.id, o.tenant_id, o.company_id, 'order' AS source, o.doc_no, o.order_date AS price_date,
       o.supplier_id, p.name AS supplier_name, ol.item_id, i.code AS item_code, i.name AS item_name,
       u.code AS uom, coalesce(ol.base_qty, ol.qty) AS qty,
       round(ol.qty * ol.rate * (100 - ol.discount_pct) / 100 / nullif(coalesce(ol.base_qty, ol.qty), 0), 4) AS rate
  FROM pur_order_lines ol
  JOIN pur_orders o ON o.id = ol.order_id
  JOIN parties p ON p.id = o.supplier_id
  JOIN inv_items i ON i.id = ol.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
 WHERE ol.deleted_at IS NULL AND o.deleted_at IS NULL AND o.approved_on IS NOT NULL
   AND o.status <> 'cancelled'
UNION ALL
SELECT bl.id, b.tenant_id, b.company_id, 'bill' AS source, b.doc_no, b.bill_date AS price_date,
       b.supplier_id, p.name AS supplier_name, bl.item_id, i.code AS item_code, i.name AS item_name,
       u.code AS uom, coalesce(bl.base_qty, bl.qty) AS qty,
       round(bl.qty * bl.rate / nullif(coalesce(bl.base_qty, bl.qty), 0), 4) AS rate
  FROM pur_bill_lines bl
  JOIN pur_bills b ON b.id = bl.bill_id
  JOIN parties p ON p.id = b.supplier_id
  JOIN inv_items i ON i.id = bl.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
 WHERE bl.deleted_at IS NULL AND b.deleted_at IS NULL AND b.status = 'posted';
--> statement-breakpoint
CREATE VIEW "rpt_pur_contractor_bills" WITH (security_invoker = true) AS
SELECT wo.id, wo.tenant_id, wo.company_id, wo.doc_no, wo.wo_date, wo.title, wo.status,
       wo.contractor_id, p.code AS contractor_code, p.name AS contractor_name,
       wo.cost_center_id, cc.code AS cost_center_code, cc.name AS cost_center_name,
       wo.total AS contract_value, wo.billed_total,
       CASE WHEN wo.total > 0 THEN round(wo.billed_total * 100 / wo.total, 2) ELSE 0 END AS billed_pct,
       wo.bill_count,
       coalesce(rb.retention, 0) AS retention_deducted, wo.retention_held,
       coalesce(rb.security, 0) AS security_deducted, wo.security_held,
       wo.advance_agreed, wo.advance_paid, wo.advance_recovered,
       wo.advance_paid - wo.advance_recovered AS advance_outstanding,
       coalesce(rb.vds, 0) + coalesce(rb.tds, 0) AS tax_withheld,
       coalesce(rb.net_payable, 0) AS net_payable
  FROM pur_work_orders wo
  JOIN parties p ON p.id = wo.contractor_id
  JOIN cost_centers cc ON cc.id = wo.cost_center_id
  LEFT JOIN (
    SELECT work_order_id, sum(retention) AS retention, sum(security) AS security, sum(vds) AS vds,
           sum(tds) AS tds, sum(net_payable) AS net_payable
      FROM pur_running_bills WHERE deleted_at IS NULL AND status = 'posted' GROUP BY work_order_id
  ) rb ON rb.work_order_id = wo.id
 WHERE wo.deleted_at IS NULL AND wo.status IN ('approved', 'completed', 'closed');
--> statement-breakpoint
CREATE VIEW "rpt_pur_site_receipts" WITH (security_invoker = true) AS
SELECT l.id, g.tenant_id, g.company_id, g.id AS grn_id, g.doc_no, g.grn_date,
       w.cost_center_id, cc.code AS cost_center_code, cc.name AS cost_center_name,
       g.warehouse_id, w.code AS warehouse_code, g.supplier_id, p.name AS supplier_name,
       l.item_id, i.code AS item_code, i.name AS item_name, u.code AS uom,
       coalesce(l.base_qty, l.accepted_qty) AS qty, coalesce(l.value, 0) AS value
  FROM pur_grn_lines l
  JOIN pur_grns g ON g.id = l.grn_id
  JOIN inv_warehouses w ON w.id = g.warehouse_id
  JOIN cost_centers cc ON cc.id = w.cost_center_id
  JOIN inv_items i ON i.id = l.item_id
  JOIN inv_uoms u ON u.id = i.base_uom_id
  LEFT JOIN parties p ON p.id = g.supplier_id
 WHERE l.deleted_at IS NULL AND g.deleted_at IS NULL AND g.status = 'posted' AND l.to_wip;
--> statement-breakpoint
GRANT SELECT ON "rpt_pur_requisition_status", "rpt_pur_order_register", "rpt_pur_pending_deliveries", "rpt_pur_price_history", "rpt_pur_contractor_bills", "rpt_pur_site_receipts" TO "nexus_app";
