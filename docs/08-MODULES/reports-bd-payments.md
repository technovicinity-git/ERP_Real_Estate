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

### Built (P8-01, P8-03)
- **Rates are data**: *Tax setup* (menu Tax compliance) loads the standard Bangladesh rates on request — VAT 15 %, reduced 10 / 7.5 / 5 %, zero, exempt; property VAT apartment ≤ 1,100 sft 2 %, 1,101–1,600 sft 4.5 %, above 1,600 sft 4.5 %, developed plot 2 %, commercial 4.5 %; VDS by service code (construction 7.5 %, advertising 15 %, indenting 5 %, security 10 %, transport 10 %, rent 15 %, supply of goods 7.5 % — the goods default, other services 15 %); TDS contractors and suppliers (ITA 2023 s. 89, the default) stepped 3 / 5 / 7 % by the bill's amount, professional services (s. 90) 10 % or 15 % without a TIN, rent (s. 109) 5 %. **All to be checked against the law in force before go-live**; the client edits them, adds districts or dates, and loads again only adds missing codes.
- **Property VAT on top of the price** (company setting `bd_compliance.property_vat`, default `added`; `none` = no VAT): when a booking is confirmed its unit's rate (kind from the unit type, size, the project's district, the booking date) is fixed on the booking, and each price due (booking money, down payment, installments, milestone dues — not charges or penalties) gets a VAT due after it, same date or milestone, kept in step by reschedules. A receipt pays a VAT due like any due (after its price due on the same date); the VAT part posts Dr customer advance (or receivable once revenue is recognised) / Cr output VAT `re.vat_output` (2121). VAT is not part of the price (agreement, Sale 360° total, revenue) and carries no late fee; VAT paid is not refunded by a cancellation (it was owed to the government). **VAT is booked as received**, not when the flat is delivered — to be confirmed with the client's VAT adviser. "Included in the price" is not built (setting `added` | `none`).
- **VDS / TDS on suppliers' bills**: a supplier's *tax profile* names its VDS and TDS rates (or exempt); others take the default for goods or services; TDS steps by the bill's value before VAT and uses the no-TIN rate when the supplier has no TIN; a kind with no rate keeps purchase's settings. Contractors' running bills the same. Posting a bill writes what was withheld to the **register** (Tax compliance ▸ Deductions at source); cancelling it withdraws it — refused once the deduction is deposited or certified.
- **Challans** (`TCH`): a VDS or TDS challan for a period takes the open deductions (or chosen ones), needs the treasury / e-challan number and posts Dr VDS payable (2123) or TDS payable (2122) per supplier / Cr the bank or cash account; cancelled with a reason (reversed; deductions open again). TDS on salaries (payroll) is not in this register yet: deposit it with an accounting voucher.
- **Certificates** (`WHC`): to one supplier for a period, with each bill, value, rate, amount and the challan that deposited it; issued and printed (`bd_certificate`, EN / BN). The NBR Mushak-6.6 layout comes with P8-02.
- **Reports**: VDS and TDS register; VDS and TDS not yet deposited.
- Chart template mappings: `bd.vds_payable` 2123, `bd.tds_payable` 2122, `re.vat_output` 2121. Existing companies: add the mappings and the `TCH` / `WHC` number series, grant the new keys.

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

### Built (P8-04, P8-05)
- **Set-up** (Online payments ▸ Gateway set-up): sandbox or live store id and password (sealed, write-only), this ERP's address, the gateway clearing account (new chart account 1113, bank-type, mapping `pay.gateway_clearing`) and charges account (5401, `pay.gateway_charges`), link validity (default 7 days), on / off, *Test connection*, and the IPN address to register in the SSLCommerz merchant panel.
- **Payment links** (Online payments ▸ New payment link, or *Payment link* on Sale 360°): for a confirmed booking or active sale, asking for what is due when the customer pays or a fixed amount (not above what is owed); sent by SMS (message template `pay.link`, editable). The link is shown once — only its hash is kept; a lost link is cancelled and made again. A link is paid once.
- **Pay page** (`/pay/<token>`, no sign-in, EN / BN): the customer, unit, dues now owed and the amount; one online payment is 10 to 500,000 taka (SSLCommerz limits) — dues above that are paid up to the limit and the rest in another payment. *Pay online* opens the SSLCommerz page.
- **IPN + validation, auto-collection**: whatever arrives (IPN, the browser's return, or staff *Check with the gateway* on an online payment), the payment is confirmed with SSLCommerz's validation API for exactly the amount in BDT before a money receipt is made (mode online, into the clearing account, allocated to the dues like any receipt; the usual receipt SMS follows). A repeated IPN makes nothing twice. A different amount, another currency or a high-risk payment waits for review (no receipt).
- **Settlements** (Online payments ▸ Import settlement): the gateway's settlement report (CSV / Excel; columns guessed from SSLCommerz headers, else chosen) is matched to received payments — not received, already settled and duplicate rows are skipped — and posted on the bank date: Dr bank (net), Dr gateway charges (fee) / Cr gateway clearing (gross); cancelled with the voucher reversed.
- Not yet: refunds through the gateway, who-bears-charges (the company bears them), other gateways (bKash, Nagad: the adapter interface is ready), and online payment in the group-housing member portal (it still shows "pay at the office"). The sandbox E2E with a real SSLCommerz sandbox store waits for its store id and password; automated tests use a stand-in gateway.

### Settings
Store ID, store password (encrypted at rest), sandbox/live mode, clearing account mapping, who bears charges.

### Entities
`pay_gateways, pay_links, pay_transactions(tran_id unique, gateway, amount, status, val_id, raw jsonb, collection_id)`.
