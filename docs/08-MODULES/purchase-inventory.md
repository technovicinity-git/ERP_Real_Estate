# Modules: Purchase (`purchase`) & Inventory (`inventory`)

Focused on **construction material procurement** for projects, but generic.

## Purchase
### Flow
`Requisition (site) → Approval → RFQ/Quotations (optional) → Comparative statement → Purchase Order → Approval → GRN (goods receipt at site/warehouse) → Supplier Bill → Payment (accounting)`
Direct purchase (cash purchase) shortcut for small amounts (setting threshold).

### Entities
- `pur_requisitions(+lines)`: project/cost center, required date, items, qty, purpose, requested by.
- `pur_quotations`: supplier, items, rates, validity; **comparative statement** screen to select winner per line.
- `pur_orders(+lines)`: supplier, delivery location (warehouse/site), terms, items, rate, VAT/AIT, discount, delivery schedule; status `draft → approved → partially_received → received → closed | cancelled`.
- `pur_grns(+lines)`: received qty, rejected qty, challan no, vehicle, quality note → creates stock moves.
- `pur_bills(+lines)`: matched to PO/GRN (2- or 3-way match, tolerance %), VDS/TDS deduction (BD compliance), posts AP.
- Work orders for **contractors/subcontractors** (labour contracts): BOQ items, running bills, retention %, security money, advance adjustment — flag `purchase.work_orders`.

### Accounting
GRN: Dr Inventory (or Project WIP if direct-to-site setting), Cr GRN Clearing. Bill: Dr GRN Clearing (+ VAT input), Cr Supplier Payable (− VDS/TDS payable).

### Reports
Requisition status, PO register, pending deliveries, supplier ledger (via accounting), price history by item, contractor bill summary.

### Built so far (P6-03)
- Requisition from a warehouse or site with lines in any item unit (base quantity kept), estimated rate and purpose; submitted for approval (`pur.requisition.approve`, never by the requester), short-closed with a comment or cancelled while nothing is in a statement or ordered.
- Supplier quotations per requisition (one per supplier, parties of type supplier/contractor, active): lines refer to requisition lines, a blank rate means not quoted, validity date; locked once used by a submitted statement.
- Comparative statement: matrix of requisition lines × quotations with landed rate (rate + VAT), lowest offer marked (ties all lowest, expired quotations excluded); one offer picked per line, a reason required when not the lowest; approved through the inbox (`pur.comparison.approve`).
- Purchase orders: from an approved statement (one draft per chosen supplier, expected date from delivery days) or straight from a requisition without quotations; discount and VAT per line, totals in decimal. Approval by amount from settings: none up to `purchase.order_auto_approve_limit`, `pur.order.approve` above it and also `pur.order.approve_high` above `purchase.order_high_value_limit`. Approval reserves the requisition quantities (never over-ordered, checked under a row lock); cancel and short-close give them back. Purchase order print EN/BN.
- Screens: requisition tab "Quotations and orders" (progress, order without quotations), statement screen (choose, reasons, make orders). GRN, bills and VDS/TDS come in P6-04.

### Built so far (P6-04)
- Goods receipt (GRN) against an approved order, at the order's warehouse or site: lines are the order's (what is still to come), received / accepted / rejected with a reason. Posting refuses more than ordered (plus `purchase.receipt_tolerance_pct`) under row locks, values the accepted quantity at the order's net price (discount off, before VAT) as the cumulative share of the line — so a line's receipts add up to its net amount exactly — puts stock items into stock (receipt moves) and posts **Dr inventory `inv.stock` (stock items) / purchase expense `pur.purchase_expense` (non-stock items, services), on the place's cost centre; Cr GRN clearing `pur.grn_clearing` (supplier)**. Cancel (a reason) reverses stock and voucher, refused once billed. With `purchase.site_receipts_to_wip` on (P6-05), stock items received at a project site are charged straight to project WIP (`inv.project_wip`, the site's cost centre) and not kept in stock.
- Supplier bill against one order: **3-way** (bill ↔ order ↔ receipt) for stock items and anything received through a GRN, **2-way** (bill ↔ order) for non-stock items and services billed without a receipt. Billed rate (net of discount, before VAT) vs the order's: equal = matched, lower or higher within `purchase.bill_price_tolerance_pct` = within tolerance, higher beyond = mismatch → the bill also needs `pur.bill.approve_variance`. A supplier invoice number is entered once. VAT input; VDS (never above the VAT) and TDS as % of the value before VAT, suggested by a withholding provider — settings `purchase.vds_goods_pct`, `vds_services_pct`, `tds_goods_pct`, `tds_services_pct` by default, replaceable by BD compliance (P8-03, by service code).
- Bill posting (after approval) locks receipt and order lines, refuses billing past what was received / ordered, releases GRN clearing as the cumulative share of each receipt line and posts **Dr GRN clearing + price difference `pur.price_variance` (cost centre) | Dr purchase expense (2-way lines) · Dr VAT input `pur.vat_input` · Cr VDS payable `pur.vds_payable` · Cr TDS payable `pur.tds_payable` · Cr supplier payable `pur.supplier_payable` (contractors: `pur.contractor_payable`)**. GRN clearing for a fully billed order nets to zero. Cancel (a reason) reverses the voucher and gives the quantities back. Outbox events `purchase.bill.posted` / `cancelled` carry the withholding for certificates (P8-03).
- Order progress: `receipt_status` and `bill_status` beside the workflow status. Screens: order tab "Receipts and bills" (per line ordered / received / billed, receive goods, make a draft bill for the supplier's invoice), bill tab "Match and posting" (3-way / 2-way per line, price differences, totals, the journal it posts).
- Chart template (real_estate_bd): new 2108 Goods received not billed (GRN clearing), 5107 Purchase price difference; mappings to 1137 VAT current account, 2122 TDS payable, 2123 VDS payable, 2101 / 2102 payables, 5103 for purchases charged to expense.

## Inventory
### Features
- Items (code, name EN/BN, category, UoM + conversions, type stock/non-stock/service, reorder level, default accounts), categories.
- Warehouses & project sites (warehouse linked to project).
- Stock moves (immutable ledger): receipt, issue, transfer, adjustment, return.
- **Issue to project/work** (consumption) with cost center → Dr Project WIP, Cr Inventory.
- Valuation: **weighted average** (default) or FIFO (setting per company); `inv_stock_balances` maintained transactionally.
- Stock count / adjustment with approval.
- Batch/serial: not in V1.

### Reports
Stock balance (by warehouse/site), stock ledger per item, consumption by project, reorder report, valuation report.

### Built so far (P6-01, P6-02)
- **Masters (P6-01):** Inventory ▸ Units of measure (code, names, "whole units only" for pieces and bags), Item categories (with parent), Items and Warehouses & sites through the generic screens. Units, categories and items are one catalogue for the whole group of companies (like parties, tenant-wide); warehouses belong to a company. An item has a type (stock, non-stock, service), a **base unit** — stock is kept and valued in it — a reorder level and quantity, a specification and other units it is bought or issued in (`1 bag = 50 kg`; not the base unit, each listed once). Every warehouse has a **cost centre** (a site its project's, a store its own) because the inventory account 1141 is kept per cost centre. Once stock of an item has moved its base unit and type stay and it is not deleted (`item_in_use`, make it inactive); a warehouse with movements keeps its cost centre and is not deleted (`warehouse_in_use`); a unit an item is kept in is not deleted (`uom_in_use`).
- **Stock ledger and valuation (P6-02):** every movement is a row of the immutable stock ledger (`inv_stock_moves`; a trigger refuses changes, corrections are reversing moves) in the base unit with its value and the warehouse balance after it; `inv_stock_balances` is kept in the same transaction under a row lock taken in a fixed order (concurrent documents never deadlock or go negative). **Weighted average per item and warehouse:** a receipt adds quantity and value; an issue is valued at the average to the paisa and the last unit out takes the value that is left (no rounding drift); stock never goes below zero (`insufficient_stock`) and a movement may not be dated before the item's last movement in that warehouse (`backdated_move`), so running balances stay exact. A reversal undoes a movement at its own value — all that is left when it empties the balance — and is refused once the received stock has been used (`stock_used`). The stock service is inventory's public surface for purchase GRNs, issues to projects, transfers, adjustments and stock counts (P6-04, P6-05).
- **Opening stock (P6-02):** Inventory ▸ Opening stock — one warehouse, lines of item, unit (empty = base unit), quantity and rate; **Post** (workflow `stock_opening`) numbers it (`OS-…`), converts to the base unit (whole units stay whole), makes the opening movements and one voucher Dr Inventory 1141 (`inv.stock`, the warehouse's cost centre) / Cr Opening balance adjustment 3104 (`acc.opening_balance`). **Cancel** (with a reason) reverses the movements and the voucher. Only drafts are edited or deleted.
- **Stock card and reports (P6-02):** the item's Stock tab (`inv.ItemStock`) shows each warehouse's quantity, average cost and value, the total with "Reorder now" at or below the reorder level, and the latest movements. Inventory ▸ Stock reports: `inv.stock_balance` (items in stock by warehouse, with the reorder flag) and `inv.stock_ledger` (one item's movements in order with in/out, rate and balance; item required). Deferred: FIFO valuation (weighted average only), per-item/category default accounts (accounts come from mappings), the other reports (P6-07).

### Built so far (P6-05)
- **Issue to a project** (Inventory ▸ Issues to projects, `SI-…`): from a warehouse or site onto a project / cost centre (empty = the site's own), with who it was issued to and the work; lines of stock items in any unit. A draft shows the value at the current average; **Post** takes the stock out at the weighted average (`insufficient_stock` at the line) and posts **Dr project WIP `inv.project_wip` (1142, the project's cost centre) / Cr inventory `inv.stock` (the place's cost centre)**. **Cancel** (a reason) brings the stock back at the same value and reverses the voucher.
- **Transfer** (`ST-…`): between two warehouses or sites of the company in one step (no goods in transit) — out of one at its average, into the other at exactly that value, all balance rows locked first so opposite transfers never deadlock. **Dr inventory (to) / Cr inventory (from)** on their cost centres; no voucher when both are on the same cost centre. Cancel is refused once the stock was used at the destination (`stock_used`).
- **Adjustment** (`ADJ-…`, reason damaged / lost / expired / found / correction / other): lines in or out; out is always at the average (a rate is refused), in at the rate given or else the average (`rate_required` where nothing is held). Submitted for approval (`inv.adjustment.approve`); posted on the day it is approved — the document's date is when it happened — against the **stock adjustment account `inv.stock_adjustment` (5108 Stock shortage and excess, the warehouse's cost centre)**, in and out netted into one voucher.
- **Stock count** (`SC-…`): a warehouse (optionally one category) and the count date; **Load items** (`inv.CountLoad` card) adds every item held with what the system holds now; people enter the counted quantity (base unit), lines can be added for items found that the system doesn't hold. What the system held is never typed in. Submitting needs every line counted; on approval (`inv.count.approve`) the differences against the loaded quantities go in or out like an adjustment (excess at the line's rate or the average) on the day of approval.
- Chart template (real_estate_bd): new 5108 Stock shortage and excess (cost centre); mappings `inv.project_wip` → 1142 Construction work in progress, `inv.stock_adjustment` → 5108.
- Deferred: returns from a site to the store as their own document (cancel the issue or transfer it back), goods in transit between places, counting in units other than the base unit, the consumption-by-project, reorder and valuation reports (P6-07).
