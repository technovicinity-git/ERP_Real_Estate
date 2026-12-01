# Module: Sales — general (`sales`)

For non-property revenue (consultancy, interior work, service charges, scrap sales, etc.). Property sales live in Real Estate.

## Features
- Customers (shared `parties`), price lists (simple), sales invoices with lines (item/service, qty, rate, discount, VAT), credit notes, receipts against invoices (reuse collection/receipt patterns), customer statement.
- Optional quotation → invoice.
- Accounting: Dr Customer, Cr Revenue, Cr VAT Output.
- Print templates: invoice, Mushak-6.3 (VAT challan) via BD compliance.

## Entities
`sal_quotations, sal_invoices, sal_invoice_lines, sal_credit_notes, sal_receipts, sal_receipt_allocations`.

## Reports
Sales register, receivables aging (via accounting), VAT output summary.
