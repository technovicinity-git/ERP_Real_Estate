# Modules: Reports & Dashboards, BD Compliance, Payments (SSLCommerz)

## A. Reports & Dashboards (`reports`)
**Always on** (cannot be deselected; the engine is core). Engine described in `03-CUSTOMIZATION-ENGINE.md §12`. This module provides the UI:
- Report catalog by category, favorites, recent.
- Report runner: parameter form (metadata), result grid (virtualized), group subtotals, chart, export XLSX/CSV/PDF, print with company letterhead.
- Pivot view (client-side for ≤ 50k rows).
- Scheduled reports (cron + recipients + format) via worker.
- Dashboards (access via `dashboard.<key>` permission): KPI cards, charts, lists; widget data from report definitions; refresh interval; date-range selector.
- Standard management dashboard (real estate): units available/booked/sold by project, bookings this month, collection this month vs target, overdue amount, cash & bank balance, top overdue customers, upcoming dues next 30 days.

## B. Bangladesh Compliance (`bd_compliance`)
All rates and forms are **data/settings** (updated by vendor via package when the law changes, e.g. each budget in June).
- **VAT**: VAT registration (BIN) per company; VAT rate tables (standard 15%, reduced rates; apartment sale VAT by size slab and location — configurable table); input/output VAT tracking from purchase/sales/real estate.
- **Mushak forms (print templates + data)**: 6.3 (tax invoice), 6.6 (VDS certificate), 6.1/6.2 (purchase/sales registers), 9.1 (monthly return working data export). Exact formats validated against current NBR forms during implementation.
- **VDS** (VAT deducted at source) and **TDS/AIT** (income tax deducted at source) on supplier/contractor bills by service code/rates; certificates; payable tracking and challan payment entries.
- **Payroll tax** support data for HR (tax slabs, exemptions, rebates).
- **Amount in words** BN/EN, Bangla date (Bangabda) optional on prints.

## C. Payments — SSLCommerz (`payments_sslcommerz`)
Gateway adapter pattern so others (bKash direct, Nagad, AamarPay, Stripe) can be added later.

```ts
interface PaymentGatewayAdapter {
  key: string;
  createSession(input: { amount: Decimal; currency: 'BDT'; tranId: string; customer: {...}; productName: string;
                         successUrl: string; failUrl: string; cancelUrl: string; ipnUrl: string }): Promise<{ redirectUrl: string; sessionKey: string }>;
  validate(payload: unknown): Promise<{ ok: boolean; tranId: string; valId: string; amount: Decimal; status: 'VALID'|'VALIDATED'|'FAILED'|'CANCELLED'; raw: unknown }>;
  refund?(...): Promise<...>;
}
```
### Flow
1. Collection officer (or automation) creates **payment link** for a sale's dues (`pay_links`: token, sale_id, amount or "all due", expiry). SMS sends link.
2. Customer opens `/public/pay/:token` → sees name, unit, dues → pays → redirect to SSLCommerz.
3. SSLCommerz IPN → `/public/payments/sslcommerz/ipn` → server calls SSLCommerz **validation API** (never trust redirect/IPN body alone), checks amount & tranId, idempotent by `tran_id`.
4. On VALID: create `re_collections` (mode `online`, status `received`, deposit account = gateway clearing account), allocate to dues, send SMS + email receipt.
5. Settlement: gateway settlement report import → Dr Bank, Cr Gateway Clearing, Dr Gateway Charges.

### Settings
Store ID, store password (encrypted at rest), sandbox/live mode, clearing account mapping, who bears charges.

### Entities
`pay_gateways, pay_links, pay_transactions(tran_id unique, gateway, amount, status, val_id, raw jsonb, collection_id)`.
