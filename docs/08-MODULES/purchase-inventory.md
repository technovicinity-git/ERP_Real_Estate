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
