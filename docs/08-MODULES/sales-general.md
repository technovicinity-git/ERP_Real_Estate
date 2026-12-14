# Module: Sales — general (`sales`)

For non-property revenue (consultancy, interior work, service charges, scrap sales, etc.). Property sales live in Real Estate.

## Features
- Customers (shared `parties`), price lists (simple), sales invoices with lines (item/service, qty, rate, discount, VAT), credit notes, receipts against invoices (reuse collection/receipt patterns), customer statement.
- Optional quotation → invoice. The invoice's `quotation_id` is field group `quotations` of `sales.quotations` (P9-10), so it leaves with the feature.
- Accounting: Dr Customer, Cr Revenue, Cr VAT Output.
- Print templates: invoice, Mushak-6.3 (VAT challan) via BD compliance.

## Entities
`sal_quotations, sal_invoices, sal_invoice_lines, sal_credit_notes, sal_receipts, sal_receipt_allocations`.

## Reports
Sales register, receivables aging (via accounting), VAT output summary.

## Built (P7-06)
- **Price lists:** one default list plus customer lists; an invoice or quotation line left without a rate takes it from the customer's live list, then the default. Overlapping live lists for one customer are refused.
- **Quotations** (feature `sales.quotations`): send, accept, reject, cancel, or turn into a draft invoice.
- **Invoices:** lines are stocked items (from a warehouse) or free-text services; line discount % and VAT % (default from `sales.default_vat_pct`, 15). Post = Dr receivable (party) / Cr revenue 4106 / Cr VAT output 2121, and for stocked items Dr COGS 5109 / Cr inventory at the warehouse's average cost. Cancel reverses voucher and stock while nothing is received or credited.
- **Credit notes** against one invoice: lines from the invoice's still-uncredited quantities; approval by `sal.credit_note.approve`; on approval it reverses revenue and VAT, returns stock at the invoice cost when "return to stock" is on, and applies itself to the invoice; what's left can be allocated to the customer's other invoices.
- **Receipts:** cash, bank transfer, cheque or mobile into a cash/bank account; VDS and AIT withheld by the customer post to 1137 / 1136 and count toward settling the invoice. Allocations by hand or earliest due first; the invoice shows its payment status (unpaid / partial / paid).
- **Customer statement** (`/sales/statement`): opening balance, invoices, credit notes and receipts with the running balance, closing, aging and open invoices; printable.
- **Reports:** sales register, receivables aging, VAT output summary (`/sales/reports`). Mushak-6.3 stays with BD compliance (P8).
- Accounts added to the chart template: 4106 Sales of goods and services, 5109 Cost of goods sold. Existing companies: add these accounts and the mappings `sal.*`, the number series `QT`, `INV`, `SCN`, `SR`, and grant the new keys.
