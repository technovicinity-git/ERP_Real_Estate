# Module: Real Estate (`real_estate`)

The flagship module. Depends on: `core_admin`, `accounting`, `crm` (optional), `payments_sslcommerz` (optional), `inventory` (optional). Optional = soft references only, no FKs (06 §1).

## 1. Sub-features (feature flags)
| Flag | Description |
|---|---|
| `real_estate.apartment` | Buildings/floors/flats |
| `real_estate.plot` | Land plots / plot layout |
| `real_estate.commercial` | Shops/offices/parking |
| `real_estate.landowner` | Joint-venture landowner agreements and share allocation |
| `real_estate.land_acquisition` | Land parcels (mouza/dag/khatian), deeds, mutation, purchase cost |
| `real_estate.construction` | Construction budget, progress, cost tracking per project |
| `real_estate.agents` | Agents/brokers and commissions |
| `real_estate.rental` | Lease contracts and rent billing |
| `real_estate.online_payment` | SSLCommerz payment links for installments |
| `real_estate.customer_portal` | Customer login to see statement — uses the same member portal area as group housing (group-housing §13): customers are users of kind `member`, data scope `self` |

## 2. Master data
### 2.1 Project (`re_projects`)
`delivery_model[developer|group]` (default `developer`): `group` projects are run by the Group Housing module (`08-MODULES/group-housing.md`); everything below applies to both.
`code, name, name_bn, type[apartment|plot|commercial|mixed], company_id, cost_center_id (auto-created), address/location (division, district, upazila, mouza), land_area_katha, land_area_decimal, approval_no (RAJUK/CDA/etc.), approval_date, storeys, basements, total_units, launch_date, expected_handover_date, status[planning|launched|under_construction|completed|handed_over|closed], project_manager_id, description, images, documents`.

### 2.2 Land (`re_land_parcels`) — flag `land_acquisition`
`project_id, mouza, jl_no, khatian_cs/sa/rs/bs, dag_no, area_decimal, deed_no, deed_date, seller_party_id, purchase_price, registration_cost, mutation_status, mutation_no, porcha_file, status[negotiating|purchased|mutated|disputed]`.

### 2.3 Landowner agreement (`re_landowner_agreements`) — flag `landowner`
`project_id, landowner_party_ids (multi), agreement_date, ratio_developer, ratio_landowner (e.g. 60:40), signing_money, monthly_rent_to_landowner, rent_until, allocated_units (list of unit ids → landowner share), poa_no (power of attorney), documents`.
Units allocated to landowners get `ownership = landowner` and are excluded from sale inventory (or sold on behalf with separate rules).

### 2.4 Building / Floor / Unit
- `re_buildings`: project_id, code, name, floors_count.
- `re_floors`: building_id, level (−2..N), label.
- `re_units` (key entity):
  `project_id, building_id, floor_id, code (e.g. A-5), unit_type[flat|duplex|penthouse|plot|shop|office|parking|storage], size_sft, size_katha (plot), bedrooms, bathrooms, balconies, facing[north|south|east|west|...], view, ownership[developer|landowner], base_rate_per_sft, base_price, parking_included, parking_price, utility_charge, other_charges jsonb, total_price (formula), status, plot_road_width, corner_plot bool, images, floor_plan_file`.
- **Unit status machine**: `available → held → booked → sold`, then `registered` and `handed_over` in **either order** (in BD, handover often comes before registration); the sale tracks `registration_status` and `handover_status` separately and is closed when both are done. Also `blocked` (management), `not_for_sale` (landowner). Transitions only via services (never manual PATCH of status).

### 2.5 Price lists (`re_unit_price_lists`)
Effective-dated rate per sft per project/building/floor/facing; premium rules (floor premium, corner premium, south-facing premium) as rule rows. Booking captures price snapshot.

### 2.6 Payment plan templates (`re_payment_plans`)
Reusable: e.g. "Booking 10% + Down 20% + 60% over 36 monthly + 10% on handover".
```json
{ "name": "Standard 36M",
  "items": [
    {"type":"booking_money","basis":"percent","value":10,"dueOffsetDays":0},
    {"type":"down_payment","basis":"percent","value":20,"dueOffsetDays":30},
    {"type":"installment","basis":"percent","value":60,"count":36,"frequency":"monthly","startOffsetDays":60},
    {"type":"milestone","basis":"percent","value":10,"milestone":"handover"},
    {"type":"charge","chargeKey":"utility","basis":"fixed","value":250000,"milestone":"handover"},
    {"type":"charge","chargeKey":"registration","basis":"actual","milestone":"registration"}
  ],
  "rounding":"nearest_100", "remainderTo":"last" }
```

## 3. Sales pipeline
```
Lead (CRM) → Site visit → Hold (time-limited) → Booking → Sale Agreement → Schedule → Collections
   → (Transfer | Cancellation/Refund) → Final payment → Registration ⇄ Handover (either order) → Closed
```

### 3.1 Hold (`re_holds`)
Unit + customer/lead + expires_at (configurable default 48h) + hold money (optional). Auto-release job when expired. A unit can have only one active hold (DB partial unique index).

### 3.2 Booking (`re_bookings`)
`doc_no, booking_date, unit_id, applicants (primary + co-applicants via re_sale_applicants), agent_id, price snapshot (rate, size, base, parking, charges, discount, discount approval), total_price, booking_money, payment_plan_id, status[draft|pending_approval|confirmed|converted|cancelled]`.
- Discount above configured threshold → approval workflow.
- Confirm: unit → `booked`; booking money collection required (configurable).

### 3.3 Sale (`re_sales`)
Created from booking (or directly). Holds agreement data: `agreement_no, agreement_date, applicants, nominees (name, relation, share %), total_price, schedule, status[active|completed|cancelled|transferred]`, `registration status`, `handover status`, `outstanding` (computed).
Applicant data: name EN/BN, father/mother/spouse, NID/passport, TIN, DOB, profession, addresses (present/permanent), phone, email, photo, signature, NRB flag (non-resident Bangladeshi).

### 3.4 Schedule (`re_schedules`)
One row per due: `sale_id, seq, due_type[booking_money|down_payment|installment|milestone|charge|late_fee|transfer_fee], description, due_date (null for milestone until triggered), amount, paid_amount, waived_amount, status[upcoming|due|partial|paid|waived|overdue]`.
- Generate from plan; edit manually with approval ("reschedule" creates new version; old kept in history).
- Milestone dues become due when a project event fires (e.g. `construction.milestone.reached`, `handover.ready`).

### 3.5 Collection (`re_collections`) — money receipt
`doc_no (MR series), receipt_date, sale_id, payer, amount, mode[cash|cheque|pay_order|bank_transfer|mobile_banking|online], bank, cheque_no, cheque_date, deposit_account_id, status[draft|received|cleared|bounced|cancelled], remarks`.
- Allocation (`re_collection_allocations`): auto (oldest due first, late fee first/last per setting) or manual.
- Cheque: received → cleared (posts) or bounced (reverses allocation, adds bounce charge if configured).
- Advance: excess amount held as customer advance, auto-applied to next dues.
- Print money receipt (EN/BN, amount in words).
- Accounting: Dr Cash/Bank (or Cheque-in-hand), Cr Customer A/R (or Customer Advance — choose revenue recognition policy, see §6).

### 3.6 Late fee
Settings: grace days, method (`percent_per_month` on overdue amount | `fixed_per_day` | `none`), cap, waiver approval. Daily job computes accrual; posting either as separate due rows (`late_fee`) monthly or at collection time (setting).

### 3.7 Cancellation & refund (`re_cancellations`)
Request → approval → computation: total paid − deductions (forfeiture % / fixed, admin fee, discounts reversed) = refundable. Refund paid in one or several installments (payable schedule). Unit → `available` (or `blocked`). Accounting reversal entries.

### 3.8 Transfer (`re_transfers`)
Change of applicants/ownership before registration. Transfer fee (due row), new agreement, history kept.

### 3.9 Registration (`re_registrations`)
Deed type (saf kabala), deed no/date, sub-registry office, registration cost (paid by customer or company), stamp duty, gain tax, mutation, documents. Unit → `registered`.

### 3.10 Handover (`re_handovers`)
Pre-condition: dues cleared (or approved exception). Checklist (keys, utilities, fittings), handover date, letter print. Unit → `handed_over`.

## 4. Agents & commission (`re_agents`, `re_commissions`) — flag `agents`
Agent = party with role agent. Commission rules: % of sale price or per-sft, payable on milestones (e.g. 50% on booking confirm, 50% after X% collection). Commission accrual entries; payout via accounting payment voucher.

## 5. Construction (flag `construction`)
- Project budget by cost heads (land, design/approval, civil, electrical, plumbing, lift, generator, finishing, marketing, admin) using `acc_budgets` + project cost center.
- Progress (`re_construction_progress`): % complete per building/floor/work package, photos, date. Triggers milestone dues.
- Material consumption via Inventory issues to project; purchases tagged with project cost center → actual vs budget report.

## 6. Accounting integration (configurable policies)
| Event | Default posting |
|---|---|
| Collection received | Dr Cash/Bank; Cr Customer Advance (liability) — **default for under-construction projects** |
| Sale revenue recognition | Policy setting: `on_handover` (Dr Customer Advance, Cr Sales Revenue) or `percentage_of_completion` or `on_registration`. Cost of sales from project cost allocation by area |
| Cheque received | Dr Cheques in Hand; on clearance Dr Bank, Cr Cheques in Hand |
| Cancellation | Reverse advance; forfeiture → Cr Other Income; Refund payable |
| Late fee | Dr Customer; Cr Delay Charge Income |
| Commission | Dr Commission Expense (project); Cr Agent Payable |
| Landowner signing money/rent | Dr Land Development Cost (project WIP); Cr Cash/Bank |
| VAT on sale | Per BD Compliance rates for apartment sizes (configurable table, rate by size slab) |
Account mappings are stored in `acc_account_mappings` (per company, per module key) and edited from the module's Settings screen, so each client can map to its own COA.

## 7. Screens (coded components inside metadata forms)
- **Availability grid**: building × floor matrix, colored by status; filters; click → unit card → hold/book.
- **Plot layout map**: (later) SVG layout with clickable plots.
- **Sale 360°**: applicants, schedule, collections, documents, statement, timeline, actions.
- **Collection entry**: search sale by unit/customer/phone, shows dues, quick allocation, print.
- **Due & overdue board**: by project/officer; bulk SMS reminders.
- **Customer statement**: printable ledger per sale.

## 8. Reports (standard)
Unit availability summary; sales register; booking register; collection register (by date/mode/officer); dues aging (0–30/31–60/61–90/90+); expected collection forecast (by month); customer statement; project-wise sales vs collection; cancellation register; commission payable; landowner allocation; construction budget vs actual; registration/handover status; cheque register (pending/bounced).

## 9. Automations (default, editable in Studio)
- SMS reminder N days before due date and on due date; overdue reminder weekly.
- SMS on collection (thank-you with MR no and amount).
- Notify sales manager on booking pending approval.
- Hold expiry release + notify salesperson.

## 10. Permissions (keys)
Declared in `modules/real-estate/src/manifest.ts` (P1-04). `re.project.*`, `re.unit.read|write|block|export`, `re.hold.create|release`, `re.booking.read|create|approve|cancel|print`, `re.sale.read|write|transfer|cancel|export|print`, `re.schedule.edit|reschedule|waive`, `re.collection.read|create|allocate|cancel|clear|bounce|export|print` (`allocate` = manual allocation override, wireframe re-receive-payment), `re.registration.*`, `re.handover.*`, `re.commission.*`, `re.lease.*`, `re.report.*`. Record scope by project (user ↔ project assignment).

## 11. Rental (flag `rental`) — basic V1
`re_leases`: unit, tenant party, start/end, rent, advance/security deposit, escalation % yearly, service charge, billing day. Monthly job generates `re_rent_invoices`; collection reuses collection screen (entity `rent_invoice`). Reports: rent roll, arrears.

## 12. Acceptance tests (must exist)
- Generating schedule from "Standard 36M" on 7,500,000 BDT produces amounts summing exactly to total with rounding rule.
- Partial collection allocates oldest-first and updates statuses correctly.
- Bounced cheque reverses allocations and accounting.
- Two users cannot hold/book the same unit concurrently (race test).
- Cancellation computes refund per policy and frees the unit.
- All postings balance; drill-down from GL to collection works.
